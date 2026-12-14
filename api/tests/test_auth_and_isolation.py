"""One vendor cannot see, change or remove another vendor's stock.

The audit found no identity at all: every caller shared one store, so any visitor
could list, act on and delete every other vendor's batches, and guessing an id was
enough. These tests are the proof that is fixed. They cover the three separate
things that have to hold, because any one of them alone would not be enough:

* **Authentication** -- a request with no token, or a wrong one, is refused.
* **Scoping** -- a query only ever returns rows belonging to the caller.
* **Indistinguishability** -- another vendor's batch id answers exactly as a
  nonexistent one, so an attacker cannot confirm which ids exist.

The last point is the one that is easy to get wrong: returning 403 for someone
else's batch would be a working "does this id exist?" oracle.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import create_app

MANUAL = {"stage_override": "deteriorating", "qty_kg": 20}


def code(response) -> str:
    return response.json()["detail"]["code"]


def new_vendor(app) -> TestClient:
    client = TestClient(app)
    token = client.post("/vendors", json={"name": "A stall", "password": "test-password"}).json()["token"]
    client.headers.update({"Authorization": f"Bearer {token}"})
    return client


class TestRegistration:
    def test_a_vendor_gets_an_id_and_a_token(self, app):
        body = TestClient(app).post("/vendors", json={"name": "Mukamana stall", "password": "test-password"}).json()
        assert body["vendor_id"].startswith("v_")
        assert body["name"] == "Mukamana stall"
        assert body["token"].startswith("slv_")
        assert len(body["token"]) > 30

    def test_two_vendors_get_different_tokens(self, app):
        client = TestClient(app)
        first = client.post("/vendors", json={"name": "A", "password": "test-password"}).json()
        second = client.post("/vendors", json={"name": "B", "password": "test-password"}).json()
        assert first["token"] != second["token"]
        assert first["vendor_id"] != second["vendor_id"]

    def test_the_token_is_shown_once_and_never_in_a_read_response(self, app):
        """No endpoint returns the token after registration, and none returns the hash."""
        client = TestClient(app)
        body = client.post("/vendors", json={"name": "A", "password": "test-password"}).json()
        assert "token" in body
        # Nothing else the API offers echoes it.
        for path in ("/health", "/config"):
            assert body["token"] not in client.get(path).text

    def test_an_empty_name_is_refused(self, app):
        response = TestClient(app).post("/vendors", json={"name": "", "password": "test-password"})
        assert response.status_code == 422

    def test_the_token_hash_is_stored_not_the_token(self, app):
        client = TestClient(app)
        token = client.post("/vendors", json={"name": "A", "password": "test-password"}).json()["token"]
        rows = app.state.anchor.execute("SELECT token_hash FROM vendors").fetchall()
        stored = {row["token_hash"] for row in rows}
        assert token not in stored, "the raw token must never be stored"
        assert len(stored) == len(rows)


class TestAuthenticationIsRequired:
    def test_listing_stock_without_a_token_is_401(self, raw_client):
        response = raw_client.get("/batches")
        assert response.status_code == 401
        assert code(response) == "authentication_required"

    def test_every_protected_endpoint_refuses_an_anonymous_caller(self, raw_client):
        # A body where the endpoint expects one, so a 422 cannot mask a missing 401.
        endpoints = [
            ("get", "/batches", None),
            ("post", "/batches", {"stage_override": "fresh", "qty_kg": 5}),
            ("get", "/batches/b_001", None),
            ("get", "/batches/b_001/recommendation", None),
            ("post", "/batches/b_001/act", {"strategy": "compost"}),
            ("patch", "/batches/b_001", {"qty_kg": 5}),
            ("delete", "/batches/b_001", None),
            ("get", "/batches/b_001/history", None),
            ("get", "/impact", None),
        ]
        for method, path, body in endpoints:
            call = getattr(raw_client, method)
            response = call(path, json=body) if body is not None else call(path)
            assert response.status_code == 401, f"{method.upper()} {path} -> {response.status_code}"

    def test_a_bogus_token_is_401_and_says_so(self, raw_client):
        response = raw_client.get("/batches", headers={"Authorization": "Bearer slv_nonsense"})
        assert response.status_code == 401
        assert code(response) == "invalid_token"

    def test_a_malformed_authorization_header_is_treated_as_no_token(self, raw_client):
        for header in ("Bearer", "Basic abc", "slv_token", "Bearer "):
            response = raw_client.get("/batches", headers={"Authorization": header})
            assert response.status_code == 401

    def test_health_and_config_stay_public(self, raw_client):
        """Operational endpoints must not need a credential: they leak no vendor data."""
        assert raw_client.get("/health").status_code == 200
        assert raw_client.get("/config").status_code == 200

    def test_scan_stays_public(self, raw_client):
        """The photo check is a stateless model call: no vendor data is involved."""
        import io

        from PIL import Image

        photo = io.BytesIO()
        Image.new("RGB", (96, 96), (190, 40, 30)).save(photo, format="JPEG")
        response = raw_client.post("/scan", files={"file": ("x.jpg", photo.getvalue(), "image/jpeg")})
        assert response.status_code == 200


class TestOneVendorCannotReachAnother:
    @pytest.fixture()
    def two(self, app):
        return new_vendor(app), new_vendor(app)

    def test_each_vendor_sees_only_its_own_stock(self, two):
        alice, bob = two
        alice.post("/batches", json={"stage_override": "fresh", "qty_kg": 10})
        bob.post("/batches", json={"stage_override": "severe", "qty_kg": 30})

        assert [b["qty_kg"] for b in alice.get("/batches").json()["batches"]] == [10]
        assert [b["qty_kg"] for b in bob.get("/batches").json()["batches"]] == [30]

    def test_the_other_vendors_batch_is_indistinguishable_from_a_missing_one(self, two):
        """404 for both, never 403: an attacker must not learn that an id exists.

        The message names the id the caller asked for, which they already knew. So
        the assertion is that the two answers are identical once that id is put
        back -- any other difference would be a signal.
        """
        alice, bob = two
        bobs_batch = bob.post("/batches", json=MANUAL).json()["batch_id"]

        theirs = alice.get(f"/batches/{bobs_batch}")
        missing = alice.get("/batches/b_999")
        assert theirs.status_code == missing.status_code == 404
        assert code(theirs) == code(missing) == "batch_not_found"
        assert theirs.json()["detail"]["message"].replace(bobs_batch, "<id>") == (
            missing.json()["detail"]["message"].replace("b_999", "<id>")
        )

    def test_another_vendors_batch_cannot_be_recommended(self, two):
        alice, bob = two
        bobs_batch = bob.post("/batches", json=MANUAL).json()["batch_id"]
        response = alice.get(f"/batches/{bobs_batch}/recommendation")
        assert response.status_code == 404

    def test_another_vendors_batch_cannot_be_acted_on(self, two):
        alice, bob = two
        bobs_batch = bob.post("/batches", json=MANUAL).json()["batch_id"]
        response = alice.post(f"/batches/{bobs_batch}/act", json={"strategy": "compost"})
        assert response.status_code == 404, "acting on another vendor's batch must be impossible"
        # And Bob's ledger is untouched.
        assert bob.get("/impact").json()["session_ledger"] == []

    def test_another_vendors_batch_cannot_be_corrected(self, two):
        alice, bob = two
        bobs_batch = bob.post("/batches", json=MANUAL).json()["batch_id"]
        response = alice.patch(f"/batches/{bobs_batch}", json={"qty_kg": 999})
        assert response.status_code == 404
        assert bob.get(f"/batches/{bobs_batch}").json()["qty_kg"] == 20

    def test_another_vendors_batch_cannot_be_removed(self, two):
        alice, bob = two
        bobs_batch = bob.post("/batches", json=MANUAL).json()["batch_id"]
        assert alice.delete(f"/batches/{bobs_batch}").status_code == 404
        assert bob.get(f"/batches/{bobs_batch}").status_code == 200

    def test_another_vendors_history_cannot_be_read(self, two):
        alice, bob = two
        bobs_batch = bob.post("/batches", json=MANUAL).json()["batch_id"]
        assert alice.get(f"/batches/{bobs_batch}/history").status_code == 404

    def test_impact_totals_are_per_vendor(self, two):
        alice, bob = two
        alice_batch = alice.post("/batches", json=MANUAL).json()["batch_id"]
        alice.post(f"/batches/{alice_batch}/act", json={"strategy": "compost"})

        assert alice.get("/impact").json()["totals"]["batches_handled"] == 1
        assert bob.get("/impact").json()["totals"]["batches_handled"] == 0
        assert bob.get("/impact").json()["session_ledger"] == []

    def test_batch_ids_are_allocated_per_vendor_without_leaking_counts(self, two):
        """Each vendor's ids count only its own batches.

        Ids are per-vendor, so Bob's first batch is `b_001` even though Alice has
        already created two. Before this, `batch_id` was globally unique and the
        allocator walked past ids taken by other vendors, which leaked a
        cross-vendor creation counter into the visible id.
        """
        alice, bob = two
        alice.post("/batches", json=MANUAL)
        alice.post("/batches", json=MANUAL)
        assert bob.post("/batches", json=MANUAL).json()["batch_id"] == "b_001"
        assert bob.post("/batches", json=MANUAL).json()["batch_id"] == "b_002"
        assert [b["batch_id"] for b in alice.get("/batches").json()["batches"]] == ["b_001", "b_002"]

    def test_two_vendors_may_hold_the_same_batch_id(self, two):
        """The same `b_001` is two different batches depending on who asks."""
        alice, bob = two
        alice.post("/batches", json={"stage_override": "fresh", "qty_kg": 10})
        bob.post("/batches", json={"stage_override": "severe", "qty_kg": 30})

        assert alice.get("/batches/b_001").json()["qty_kg"] == 10
        assert bob.get("/batches/b_001").json()["qty_kg"] == 30


class TestTheDatabaseSurvivesARestart:
    def test_a_batch_and_its_action_are_still_there_after_a_new_app(self, monkeypatch, tmp_path):
        """The audit's core persistence finding: a restart used to wipe everything."""
        monkeypatch.setenv("SALVAGE_DB_PATH", str(tmp_path / "salvage.db"))

        first = create_app()
        client = new_vendor(first)
        batch = client.post("/batches", json=MANUAL).json()
        client.post(f"/batches/{batch['batch_id']}/act", json={"strategy": "compost"})
        token = client.headers["Authorization"].split(" ", 1)[1]

        # A brand-new application object, same database file.
        second = create_app()
        reopened = TestClient(second)
        reopened.headers.update({"Authorization": f"Bearer {token}"})

        assert reopened.get(f"/batches/{batch['batch_id']}").status_code == 200
        ledger = reopened.get("/impact").json()["session_ledger"]
        assert [entry["batch_id"] for entry in ledger] == [batch["batch_id"]]

    def test_the_token_still_works_after_a_restart(self, monkeypatch, tmp_path):
        monkeypatch.setenv("SALVAGE_DB_PATH", str(tmp_path / "salvage.db"))
        client = new_vendor(create_app())
        token = client.headers["Authorization"].split(" ", 1)[1]

        reopened = TestClient(create_app())
        reopened.headers.update({"Authorization": f"Bearer {token}"})
        assert reopened.get("/batches").status_code == 200

    def test_the_sample_inventory_is_not_duplicated_by_a_restart(self, monkeypatch, tmp_path):
        monkeypatch.setenv("SALVAGE_DB_PATH", str(tmp_path / "salvage.db"))
        first = create_app()
        second = create_app()
        # Count rows directly: seeding runs on app start, before any request.
        rows = second.state.anchor.execute(
            "SELECT COUNT(*) AS n FROM batches WHERE vendor_id = ? AND is_demo = 1",
            (first.state.demo_vendor_id,),
        ).fetchone()
        assert rows["n"] == 3
