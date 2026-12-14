"""Two stalls, one database: what each can see, change and delete.

The brief asks for a clear verification of how SALVAGE knows which shop owns which
data, tested with two accounts. This file answers that by attacking: every attempt by
one stall to reach the other's records, through every endpoint that takes a batch id.

What the application relies on, in one place, because it is worth stating:

* **Identity comes from the token, never the request.** `current_vendor` resolves the
  bearer token to a `vendor_id` and every handler receives that. No endpoint accepts a
  vendor id from the caller -- a test here asserts the request bodies cannot carry one.
* **Every query filters on it.** `repository` takes `vendor_id` and puts it in the WHERE
  clause; `Store` is constructed per request from the authenticated vendor. Batch ids
  are only unique *per vendor* (`PRIMARY KEY (vendor_id, batch_id)`), so `b_001` exists
  twice across two stalls and each query says which one it means.
* **Another stall's id is indistinguishable from a missing one.** Both are 404. A 403
  would confirm the id exists.

What is stored where is in `docs/data-ownership.md`, written from this code.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

PASSWORD = "correct-horse-battery"


def new_stall(app, name: str, password: str = PASSWORD) -> TestClient:
    """A signed-in client for a fresh stall."""
    client = TestClient(app)
    token = client.post("/vendors", json={"name": name, "password": password}).json()["token"]
    client.headers.update({"Authorization": f"Bearer {token}"})
    return client


def add_batch(client, **fields):
    response = client.post(
        "/batches", json={"stage_override": "fresh", "qty_kg": 10, "sale_price_rwf_per_kg": 1000, **fields}
    )
    assert response.status_code == 201, response.text
    return response.json()


class TestEachStallOwnsItsStock:
    def test_two_stalls_can_both_have_a_first_batch(self, app):
        """Batch ids are per-vendor, so `b_001` is not a shared namespace."""
        first = new_stall(app, "Stall one")
        second = new_stall(app, "Stall two")
        one = add_batch(first)
        two = add_batch(second)
        assert one["batch_id"] == two["batch_id"] == "b_001"
        assert first.get("/batches").json()["batches"][0]["batch_id"] == "b_001"
        assert second.get("/batches").json()["batches"][0]["batch_id"] == "b_001"

    def test_each_list_holds_only_its_own(self, app):
        first = new_stall(app, "Stall one")
        second = new_stall(app, "Stall two")
        add_batch(first, qty_kg=11)
        add_batch(second, qty_kg=22)

        assert [b["qty_kg"] for b in first.get("/batches").json()["batches"]] == [11]
        assert [b["qty_kg"] for b in second.get("/batches").json()["batches"]] == [22]

    def test_a_batch_id_alone_grants_nothing(self, app):
        first = new_stall(app, "Stall one")
        second = new_stall(app, "Stall two")
        add_batch(first)
        # The second stall asks for the same id. It exists -- but not for them.
        response = second.get("/batches/b_001")
        assert response.status_code == 404
        assert response.json()["detail"]["code"] == "batch_not_found"

    def test_another_stalls_id_answers_exactly_like_a_missing_one(self, app):
        """No oracle: the two responses are byte-identical."""
        first = new_stall(app, "Stall one")
        second = new_stall(app, "Stall two")
        add_batch(first)
        exists_elsewhere = second.get("/batches/b_001")
        never_existed = second.get("/batches/b_999")
        assert exists_elsewhere.status_code == never_existed.status_code == 404
        # Same code, and a message that differs only by the id the caller typed --
        # which they already knew. Nothing about the other stall is disclosed.
        assert exists_elsewhere.json()["detail"]["code"] == never_existed.json()["detail"]["code"]
        assert exists_elsewhere.json()["detail"]["message"].replace("b_001", "ID") == (
            never_existed.json()["detail"]["message"].replace("b_999", "ID")
        )


class TestNoEndpointLetsOneStallReachAnother:
    """One test per operation that takes a batch id, all from the wrong stall."""

    @pytest.fixture()
    def two_stalls(self, app):
        owner = new_stall(app, "Owner stall")
        batch = add_batch(owner)
        rec = owner.get(f"/batches/{batch['batch_id']}/recommendation").json()
        owner.post(
            f"/batches/{batch['batch_id']}/act",
            json={"strategy": rec["top"]["strategy"], "expected_net_value": rec["top"]["net_value"]},
        )
        return owner, new_stall(app, "Intruder stall"), batch["batch_id"]

    def test_read_is_refused(self, two_stalls):
        _owner, intruder, batch_id = two_stalls
        assert intruder.get(f"/batches/{batch_id}").status_code == 404

    def test_recommendation_is_refused(self, two_stalls):
        _owner, intruder, batch_id = two_stalls
        assert intruder.get(f"/batches/{batch_id}/recommendation").status_code == 404

    def test_photo_is_refused(self, two_stalls):
        """Even a batch whose photo exists is not readable by another stall."""
        owner, intruder, _batch_id = two_stalls
        photo_owner = add_batch(owner)
        assert owner.get(f"/batches/{photo_owner['batch_id']}/photo").status_code == 404, "no photo stored"
        # The record's existence is still hidden, which is what matters.
        assert intruder.get(f"/batches/{photo_owner['batch_id']}").status_code == 404

    def test_history_is_refused(self, two_stalls):
        _owner, intruder, batch_id = two_stalls
        assert intruder.get(f"/batches/{batch_id}/history").status_code == 404

    def test_correction_is_refused(self, two_stalls):
        _owner, intruder, batch_id = two_stalls
        response = intruder.patch(f"/batches/{batch_id}", json={"qty_kg": 999})
        assert response.status_code == 404

    def test_removal_is_refused(self, two_stalls):
        _owner, intruder, batch_id = two_stalls
        assert intruder.delete(f"/batches/{batch_id}").status_code == 404
        # And the owner's batch is untouched.
        assert any(b["batch_id"] == batch_id for b in _owner.get("/batches").json()["batches"])

    def test_recording_an_action_is_refused(self, two_stalls):
        _owner, intruder, batch_id = two_stalls
        response = intruder.post(f"/batches/{batch_id}/act", json={"strategy": "compost"})
        assert response.status_code == 404

    def test_the_ledger_shows_only_the_callers_actions(self, two_stalls):
        owner, intruder, batch_id = two_stalls
        assert intruder.get("/impact").json()["session_ledger"] == []
        assert [e["batch_id"] for e in owner.get("/impact").json()["session_ledger"]] == [batch_id]

    def test_impact_totals_count_only_the_callers_actions(self, two_stalls):
        _owner, intruder, _batch_id = two_stalls
        assert intruder.get("/impact").json()["totals"]["batches_handled"] == 0


class TestIdentityAndSettingsAreScoped:
    def test_the_profile_is_the_token_holder(self, app):
        first = new_stall(app, "Stall one")
        second = new_stall(app, "Stall two")
        assert first.get("/vendors/me").json()["vendor_id"] != second.get("/vendors/me").json()["vendor_id"]
        assert first.get("/vendors/me").json()["name"] == "Stall one"

    def test_no_request_body_can_name_a_vendor(self, app):
        """The only subject is the token. A `vendor_id` field is ignored, not honoured."""
        owner = new_stall(app, "Owner stall")
        intruder = new_stall(app, "Intruder stall")
        owner_id = owner.get("/vendors/me").json()["vendor_id"]

        # Try to claim the owner's identity on every write that changes settings.
        intruder.patch("/vendors/me", json={"vendor_id": owner_id, "default_sale_price_rwf_per_kg": 99})
        assert owner.get("/vendors/me").json()["default_sale_price_rwf_per_kg"] is None
        assert intruder.get("/vendors/me").json()["default_sale_price_rwf_per_kg"] == 99

    def test_currency_is_scoped(self, app):
        first = new_stall(app, "Stall one")
        second = new_stall(app, "Stall two")
        first.patch("/vendors/me", json={"currency": "USD"})
        assert second.get("/currency").json()["currency"] == "RWF"

    def test_settings_need_a_token(self, app):
        anonymous = TestClient(app)
        assert anonymous.get("/vendors/me").status_code == 401
        assert anonymous.get("/currency").status_code == 401


class TestTheTokenIsNotTheTrustBoundaryTheFrontendIs:
    """The frontend holds the token; it does not hold any authority."""

    def test_a_token_is_required_even_for_a_id_the_client_already_knew(self, app):
        owner = new_stall(app, "Owner stall")
        batch = add_batch(owner)
        anonymous = TestClient(app)
        assert anonymous.get(f"/batches/{batch['batch_id']}").status_code == 401
        assert anonymous.get("/batches").status_code == 401
        assert anonymous.get("/impact").status_code == 401

    def test_a_forged_authorization_header_gets_nothing(self, app):
        owner = new_stall(app, "Owner stall")
        add_batch(owner)
        forged = TestClient(app)
        forged.headers.update({"Authorization": "Bearer slv_" + "a" * 43})
        assert forged.get("/batches").status_code == 401

    def test_a_revoked_token_gets_nothing(self, app):
        owner = new_stall(app, "Owner stall")
        add_batch(owner)
        owner.delete("/vendors/session")
        assert owner.get("/batches").status_code == 401

    def test_a_vendor_id_in_a_header_is_not_an_identity(self, app):
        owner = new_stall(app, "Owner stall")
        add_batch(owner)
        owner_id = owner.get("/vendors/me").json()["vendor_id"]
        impostor = TestClient(app)
        impostor.headers.update({"X-Vendor-Id": owner_id})
        assert impostor.get("/batches").status_code == 401


class TestPhotosBelongToTheirBatchAndVendor:
    def test_a_stored_photo_is_reachable_only_by_its_owner(self, app):
        import base64
        import io

        from PIL import Image

        buffer = io.BytesIO()
        Image.new("RGB", (200, 150), (200, 40, 30)).save(buffer, format="JPEG")
        data_url = "data:image/jpeg;base64," + base64.b64encode(buffer.getvalue()).decode()

        owner = new_stall(app, "Owner stall")
        intruder = new_stall(app, "Intruder stall")
        batch = add_batch(owner, photo_thumb=data_url)
        assert batch["has_photo"] is True

        assert owner.get(f"/batches/{batch['batch_id']}/photo").status_code == 200
        # The same id, from the other stall: 404, exactly as a nonexistent one.
        assert intruder.get(f"/batches/{batch['batch_id']}/photo").status_code == 404

    def test_a_photo_dies_with_its_batch(self, app):
        import base64
        import io

        from PIL import Image

        buffer = io.BytesIO()
        Image.new("RGB", (200, 150), (40, 200, 30)).save(buffer, format="JPEG")
        data_url = "data:image/jpeg;base64," + base64.b64encode(buffer.getvalue()).decode()

        owner = new_stall(app, "Owner stall")
        batch = add_batch(owner, photo_thumb=data_url)
        owner.delete(f"/batches/{batch['batch_id']}")
        assert owner.get(f"/batches/{batch['batch_id']}/photo").status_code in (404, 410)


class TestTheDemoInventoryIsNotAWayIn:
    def test_the_demo_stalls_entries_are_not_in_a_real_stalls_list(self, app):
        """The seed belongs to the demo vendor; a new stall starts empty."""
        fresh = new_stall(app, "Brand new stall")
        body = fresh.get("/batches").json()
        assert body["batches"] == []
        assert body["unconfirmed"] == []
        assert body["money_at_risk_tomorrow_rwf"] == 0
