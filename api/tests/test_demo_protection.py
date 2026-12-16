"""The demo door and the destructive reset are both controlled.

The audit called `POST /demo/reset` with no credentials and it wiped every batch
and the ledger: a one-request denial of service on a public deployment. The fix
keeps the endpoint useful for whoever runs the demo while making the default
posture safe:

* with no `SALVAGE_DEMO_RESET_TOKEN` configured, the endpoint is disabled (503);
* with one configured, the `X-Demo-Token` header must match it (403 otherwise);
* the comparison is constant-time;
* a vendor never needs the reset to clear sample stock: the demo batches are
  marked and can be removed one at a time.

The app itself has no sign-up: `POST /stall/session` opens the starter stall so a
visitor can start at the product. It returns only the starter vendor's token,
never a caller-chosen account, and `SALVAGE_STARTER_STALL=0` closes it.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import create_app

DEV_TOKEN = "dev-test-token-not-a-secret"


def code(response) -> str:
    return response.json()["detail"]["code"]


def signed(app) -> TestClient:
    """A client for the demo vendor, so the stock can be read after a reset attempt."""
    client = TestClient(app)
    client.headers.update({"Authorization": f"Bearer {app.state.demo_token}"})
    return client


class TestTheStallStartsEmpty:
    """A first-time visitor sees their own work, not stock they never added."""

    def test_without_salvage_seed_stock_the_stall_has_no_stock(self, monkeypatch):
        monkeypatch.delenv("SALVAGE_SEED_STOCK", raising=False)
        app = create_app()
        client = TestClient(app)
        token = client.post("/stall/session").json()["token"]
        client.headers.update({"Authorization": f"Bearer {token}"})
        stock = client.get("/batches").json()
        assert stock["batches"] == []
        assert stock["money_at_risk_tomorrow_rwf"] == 0

    def test_the_sample_stock_is_loaded_only_when_asked_for(self, monkeypatch):
        monkeypatch.delenv("SALVAGE_SEED_STOCK", raising=False)
        app = create_app()
        client = TestClient(app)
        token = client.post("/stall/session").json()["token"]
        client.headers.update({"Authorization": f"Bearer {token}"})

        response = client.post("/stall/sample")
        assert response.status_code == 200
        assert response.json() == {"batches": 3}

        listed = client.get("/batches").json()["batches"]
        assert len(listed) == 3
        assert all(batch["is_demo"] for batch in listed)

    def test_loading_the_samples_twice_creates_nothing_new(self, client):
        assert client.post("/stall/sample").json() == {"batches": 0}
        assert len(client.get("/batches").json()["batches"]) == 3

    def test_removed_samples_come_back_when_loaded_again(self, client):
        for batch_id in ("b_001", "b_002", "b_003"):
            assert client.delete(f"/batches/{batch_id}").status_code == 204
        assert client.get("/batches").json()["batches"] == []

        assert client.post("/stall/sample").json() == {"batches": 3}
        assert len(client.get("/batches").json()["batches"]) == 3

    def test_a_real_vendor_cannot_load_the_samples(self, fresh_vendor):
        response = fresh_vendor.post("/stall/sample")
        assert response.status_code == 403
        assert code(response) == "sample_stock_unavailable"
        assert fresh_vendor.get("/batches").json()["batches"] == []


class TestTheStallOpensWithoutAnAccount:
    """A visitor opens the app and starts working; no sign-up stands in the way."""

    def test_it_returns_the_starter_stall_and_its_stock(self):
        app = create_app()
        client = TestClient(app)
        response = client.post("/stall/session")
        assert response.status_code == 200
        body = response.json()
        assert body["token"]
        assert body["vendor_id"] == app.state.demo_vendor_id

        client.headers.update({"Authorization": f"Bearer {body['token']}"})
        stock = client.get("/batches").json()
        assert len(stock["batches"]) == 3
        assert all(batch["is_demo"] for batch in stock["batches"])

    def test_it_cannot_be_pointed_at_another_vendor(self):
        # The endpoint takes no vendor input at all: the only identity it can
        # return is the one the server minted for the starter stall.
        app = create_app()
        first = TestClient(app).post("/stall/session").json()
        second = TestClient(app).post("/stall/session").json()
        assert first["vendor_id"] == second["vendor_id"]
        assert first["vendor_id"] == app.state.demo_vendor_id

    def test_it_can_be_closed_by_the_deployment(self, monkeypatch):
        monkeypatch.setenv("SALVAGE_STARTER_STALL", "0")
        client = TestClient(create_app())
        response = client.post("/stall/session")
        assert response.status_code == 403
        assert code(response) == "starter_stall_disabled"

    def test_a_rotated_startup_token_still_opens_the_stall(self):
        """A second process can refresh the stored hash; the door must not lock."""
        app = create_app()
        app.state.demo_token = "a-token-this-process-no-longer-owns"
        client = TestClient(app)
        response = client.post("/stall/session")
        assert response.status_code == 200

        client.headers.update({"Authorization": f"Bearer {response.json()['token']}"})
        assert client.get("/batches").status_code == 200
        assert client.get("/vendors/me").json()["vendor_id"] == app.state.demo_vendor_id


class TestTheResetIsDisabledByDefault:
    def test_without_a_configured_token_it_is_503(self, monkeypatch):
        monkeypatch.delenv("SALVAGE_DEMO_RESET_TOKEN", raising=False)
        app = create_app()
        client = signed(app)
        response = client.post("/demo/reset")
        assert response.status_code == 503
        assert code(response) == "demo_reset_disabled"
        # And nothing was reset: the seeded stock is untouched.
        assert len(client.get("/batches").json()["batches"]) == 3

    def test_a_header_does_not_help_when_the_endpoint_is_disabled(self, monkeypatch):
        monkeypatch.delenv("SALVAGE_DEMO_RESET_TOKEN", raising=False)
        client = signed(create_app())
        assert client.post("/demo/reset", headers={"X-Demo-Token": "anything"}).status_code == 503


class TestTheResetNeedsTheRightToken:
    @pytest.fixture()
    def client(self, monkeypatch) -> TestClient:
        monkeypatch.setenv("SALVAGE_DEMO_RESET_TOKEN", DEV_TOKEN)
        return signed(create_app())

    def test_no_token_is_403(self, client):
        response = client.post("/demo/reset")
        assert response.status_code == 403
        assert code(response) == "demo_reset_forbidden"

    def test_a_wrong_token_is_403(self, client):
        assert client.post("/demo/reset", headers={"X-Demo-Token": "wrong"}).status_code == 403

    def test_the_right_token_resets_the_demo_session(self, client):
        """The reset clears actions on sample stock; it does not delete the samples."""
        client.post("/batches/b_003/act", json={"strategy": "compost"})
        assert client.get("/impact").json()["session_ledger"]

        response = client.post("/demo/reset", headers={"X-Demo-Token": DEV_TOKEN})
        assert response.status_code == 200
        assert response.json() == {"batches": 3}
        # The sample batches remain; what was recorded against them is withdrawn.
        assert client.get("/batches").status_code == 200
        assert client.get("/impact").json()["session_ledger"] == []

    def test_the_token_is_compared_exactly(self, client):
        # A prefix or a longer string must not pass.
        for guess in (DEV_TOKEN[:-1], DEV_TOKEN + "x", ""):
            assert client.post("/demo/reset", headers={"X-Demo-Token": guess}).status_code in (403, 422)

    def test_a_forbidden_reset_leaves_the_ledger_alone(self, client):
        client.post("/batches/b_003/act", json={"strategy": "compost"})
        assert len(client.get("/impact").json()["session_ledger"]) == 1
        client.post("/demo/reset", headers={"X-Demo-Token": "wrong"})
        assert len(client.get("/impact").json()["session_ledger"]) == 1


class TestAVendorCanClearSampleStockWithoutTheReset:
    """The reason the reset does not need to be open."""

    def test_each_demo_batch_is_marked(self, client):
        seeded = client.get("/batches").json()["batches"]
        assert all(batch["is_demo"] for batch in seeded)

    def test_a_vendor_removes_the_sample_batches_one_at_a_time(self, client, demo_headers):
        # No reset token involved: ordinary deletes.
        for batch_id in ("b_001", "b_002", "b_003"):
            assert client.delete(f"/batches/{batch_id}").status_code == 204
        stock = client.get("/batches").json()
        assert stock["batches"] == []
        assert stock["money_at_risk_tomorrow_rwf"] == 0

    def test_a_vendors_own_batch_survives_clearing_the_samples(self, client):
        own = client.post("/batches", json={"stage_override": "fresh", "qty_kg": 12}).json()
        for batch_id in ("b_001", "b_002", "b_003"):
            client.delete(f"/batches/{batch_id}")
        listed = [b["batch_id"] for b in client.get("/batches").json()["batches"]]
        assert listed == [own["batch_id"]]
        assert client.get(f"/batches/{own['batch_id']}").json()["is_demo"] is False
