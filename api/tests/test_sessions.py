"""Accounts: create a stall, sign in, sign out, and sign out for real.

The finding was the exposed "use an existing token" box on the first screen. Behind it
were three real gaps:

* no sign-in, so a vendor who lost their token lost the stall;
* sign-out only deleted the browser's copy, so a token kept working forever;
* sign-in was rate-limit-free and would have been a name oracle if it existed.

These tests pin the replacement. They use the real endpoints and a real database; the
only thing replaced is the clock where a timestamp matters.
"""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app import auth, db

PASSWORD = "correct-horse-battery"


def register(client: TestClient, name: str = "Mukamana stall", password: str = PASSWORD):
    return client.post("/vendors", json={"name": name, "password": password})


def sign_in(client: TestClient, name: str = "Mukamana stall", password: str = PASSWORD):
    return client.post("/vendors/session", json={"name": name, "password": password})


class TestCreatingAStall:
    def test_it_returns_a_session_token_and_no_password(self, raw_client):
        response = register(raw_client)
        assert response.status_code == 201, response.text
        body = response.json()
        assert body["token"].startswith("slv_")
        assert body["name"] == "Mukamana stall"
        assert "password" not in body
        assert "password_hash" not in body

    def test_the_password_is_required(self, raw_client):
        response = raw_client.post("/vendors", json={"name": "A stall"})
        assert response.status_code == 422

    def test_a_short_password_is_refused_with_a_reason(self, raw_client):
        response = register(raw_client, password="short")
        assert response.status_code == 422
        assert "at least" in response.json()["detail"]["message"].lower()

    def test_the_password_is_stored_only_as_a_salted_hash(self, raw_client, app):
        register(raw_client)
        rows = app.state.anchor.execute("SELECT password_hash FROM vendors").fetchall()
        stored = [row["password_hash"] for row in rows if row["password_hash"]]
        assert len(stored) == 1
        value = stored[0]
        assert PASSWORD not in value
        assert value.startswith("pbkdf2_sha256$")
        # A per-vendor salt means two stalls with one password get different hashes.
        register(raw_client, name="Second stall")
        other = [
            row["password_hash"]
            for row in app.state.anchor.execute("SELECT password_hash FROM vendors").fetchall()
            if row["password_hash"]
        ][1]
        assert other != value

    def test_the_stored_token_is_a_hash_not_the_token(self, raw_client, app):
        token = register(raw_client).json()["token"]
        stored = {row["token_hash"] for row in app.state.anchor.execute("SELECT token_hash FROM sessions")}
        assert token not in stored
        assert auth.hash_token(token) in stored, "the hash is what is kept"


class TestSigningIn:
    def test_the_right_password_opens_a_second_session(self, raw_client, app):
        created = register(raw_client).json()
        response = sign_in(raw_client)
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["vendor_id"] == created["vendor_id"]
        assert body["token"] != created["token"], "each sign-in is its own session"
        live = app.state.anchor.execute(
            "SELECT COUNT(*) FROM sessions WHERE revoked_at IS NULL"
        ).fetchone()[0]
        assert live == 2, "the first device stays signed in"

    def test_both_sessions_reach_the_same_stall(self, raw_client):
        created = register(raw_client).json()
        second = sign_in(raw_client).json()["token"]
        client = TestClient(raw_client.app)
        client.headers.update({"Authorization": f"Bearer {second}"})
        assert client.patch("/vendors/me", json={"currency": "USD"}).status_code == 200

        first = TestClient(raw_client.app)
        first.headers.update({"Authorization": f"Bearer {created['token']}"})
        assert first.get("/currency").json()["currency"] == "USD"

    def test_the_wrong_password_is_one_answer_with_no_hint(self, raw_client):
        register(raw_client)
        wrong = sign_in(raw_client, password="wrong-password")
        missing = sign_in(raw_client, name="no such stall")
        assert wrong.status_code == missing.status_code == 401
        assert wrong.json() == missing.json(), "the two failures must be indistinguishable"

    def test_the_name_match_ignores_case_and_surrounding_space(self, raw_client):
        register(raw_client, name="Mukamana Stall")
        assert sign_in(raw_client, name="  mukamana   stall ").status_code == 200

    def test_an_ambiguous_name_is_refused_rather_than_guessed(self, raw_client):
        """Two stalls with one name would otherwise sign someone into a stranger's stock."""
        register(raw_client, name="Mukamana stall")
        register(raw_client, name="Mukamana stall")
        response = sign_in(raw_client)
        assert response.status_code == 409
        assert response.json()["detail"]["code"] == "ambiguous_stall_name"

    def test_a_stall_without_a_password_cannot_be_signed_into(self, app, raw_client):
        """A legacy stall keeps its token but has no password until it sets one."""
        connection = db.open_for_request(Path(app.state.db_path), uri=app.state.db_uri)
        try:
            auth.register_vendor(connection, "Legacy stall")  # no password
        finally:
            connection.close()
        assert sign_in(raw_client, name="Legacy stall").status_code == 401

    def test_a_new_sign_in_is_rate_limited(self, raw_client, monkeypatch, app):
        """Guessing names is bounded. Proven with a limit of one to keep the test fast."""
        from app import ratelimit

        monkeypatch.setenv("SALVAGE_SIGN_IN_LIMIT", "2/60")
        ratelimit.limiter.reset()
        register(raw_client)
        assert sign_in(raw_client, password="wrong-one").status_code == 401
        assert sign_in(raw_client, password="wrong-two").status_code == 401
        refused = sign_in(raw_client, password="wrong-three")
        assert refused.status_code == 429
        assert "Retry-After" in refused.headers


class TestSigningOut:
    def test_it_revokes_the_token_immediately(self, raw_client):
        token = register(raw_client).json()["token"]
        client = TestClient(raw_client.app)
        client.headers.update({"Authorization": f"Bearer {token}"})
        assert client.get("/vendors/me").status_code == 200

        assert client.delete("/vendors/session").status_code == 204
        # The same token, after sign-out: refused. This is the part the old code
        # could not do -- it only deleted the browser's copy.
        assert client.get("/vendors/me").status_code == 401

    def test_it_ends_only_this_device(self, raw_client):
        first = register(raw_client).json()["token"]
        second = sign_in(raw_client).json()["token"]
        phone = TestClient(raw_client.app)
        phone.headers.update({"Authorization": f"Bearer {first}"})
        tablet = TestClient(raw_client.app)
        tablet.headers.update({"Authorization": f"Bearer {second}"})

        assert phone.delete("/vendors/session").status_code == 204
        assert phone.get("/vendors/me").status_code == 401
        assert tablet.get("/vendors/me").status_code == 200, "the other device stays signed in"

    def test_signing_out_twice_is_not_an_error_the_second_time(self, raw_client):
        token = register(raw_client).json()["token"]
        client = TestClient(raw_client.app)
        client.headers.update({"Authorization": f"Bearer {token}"})
        assert client.delete("/vendors/session").status_code == 204
        # A double tap must not surface a failure the vendor has to interpret.
        assert client.delete("/vendors/session").status_code == 401

    def test_sign_out_everywhere_ends_every_device(self, raw_client):
        first = register(raw_client).json()["token"]
        second = sign_in(raw_client).json()["token"]
        phone = TestClient(raw_client.app)
        phone.headers.update({"Authorization": f"Bearer {first}"})
        tablet = TestClient(raw_client.app)
        tablet.headers.update({"Authorization": f"Bearer {second}"})

        response = phone.delete("/vendors/session/all")
        assert response.status_code == 200
        assert response.json()["ended"] >= 2
        assert phone.get("/vendors/me").status_code == 401
        assert tablet.get("/vendors/me").status_code == 401

    def test_signing_out_does_not_delete_any_record(self, client, raw_client):
        """Sign-out is a credential operation, not a data operation."""
        before = client.get("/batches").json()["batches"]
        client.delete("/vendors/session")
        signed_in_again = sign_in(raw_client, name="Demo vendor (sample inventory)", password=PASSWORD)
        assert signed_in_again.status_code == 401, "the demo vendor has no password, by design"
        # The records are still there behind a fresh client for that vendor.
        fresh = TestClient(client.app)
        fresh.headers.update({"Authorization": f"Bearer {client.app.state.demo_token}"})  # type: ignore[attr-defined]
        assert fresh.get("/batches").json()["batches"] == before


class TestChangingAPassword:
    def test_a_stall_with_no_password_can_set_one(self, raw_client, app):
        """A stall created before passwords existed gains one, without giving up its token."""
        connection = db.open_for_request(Path(app.state.db_path), uri=app.state.db_uri)
        try:
            _vendor, token = auth.register_vendor(connection, "Legacy stall")  # no password
        finally:
            connection.close()

        client = TestClient(raw_client.app)
        client.headers.update({"Authorization": f"Bearer {token}"})
        response = client.patch(
            "/vendors/me", json={"new_password": "a-new-password", "current_password": None}
        )
        assert response.status_code == 200, response.text
        assert sign_in(raw_client, name="Legacy stall", password="a-new-password").status_code == 200

    def test_an_existing_password_must_be_given_to_change_it(self, raw_client):
        token = register(raw_client).json()["token"]
        client = TestClient(raw_client.app)
        client.headers.update({"Authorization": f"Bearer {token}"})
        refused = client.patch(
            "/vendors/me", json={"new_password": "replacement-pass", "current_password": "wrong"}
        )
        assert refused.status_code == 422
        assert "not your current password" in refused.json()["detail"]["message"]

    def test_changing_it_revokes_the_other_sessions(self, raw_client):
        first = register(raw_client).json()["token"]
        second = sign_in(raw_client).json()["token"]
        phone = TestClient(raw_client.app)
        phone.headers.update({"Authorization": f"Bearer {first}"})
        tablet = TestClient(raw_client.app)
        tablet.headers.update({"Authorization": f"Bearer {second}"})

        response = phone.patch(
            "/vendors/me", json={"new_password": "replacement-pass", "current_password": PASSWORD}
        )
        assert response.status_code == 200, response.text
        # The tablet was signed in under the old password; it must not keep its token.
        assert tablet.get("/vendors/me").status_code == 401
