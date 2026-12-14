"""A vendor's own selling price drives every figure, and history keeps the price it used.

Until v4 the engine was always given `config/prices.json`: 1 000 RWF/kg, labelled
example data, for every vendor and every batch. A recommendation computed at a price
the vendor does not charge is not advice about their business, so the whole chain now
takes the vendor's figure:

* the price entered when a batch is added (`BatchIn.sale_price_rwf_per_kg`),
* the vendor's saved default when the batch names none (`PATCH /vendors/me`),
* the configured example, only when the vendor has named no price at all -- and the
  response says so in `sale_price_source`, so a placeholder cannot pass for the
  vendor's own number.

Three properties are pinned here because each one was a way to get the money wrong:

1. **The price reaches the arithmetic.** Doubling it must double the retail value,
   not merely change a label.
2. **The alternative buyers are not derived from it.** A processor's offer is a
   configured price, not a percentage of the stall's. The tests check that changing
   the vendor's price does not move the processor's per-kg price and does move the
   ranking only through the retail revenue it competes against.
3. **History is frozen.** An action records the price it was valued at, so editing
   the batch price afterwards changes the recommendation and not the ledger.
"""

from __future__ import annotations

import pytest

MANUAL_FRESH = {"stage_override": "fresh", "qty_kg": 10}


def add(client, **fields):
    """Add a fresh 10 kg batch, with any extra fields the test needs."""
    response = client.post("/batches", json={**MANUAL_FRESH, **fields})
    assert response.status_code == 201, response.text
    return response.json()


def recommendation(client, batch_id: str, **params):
    query = "&".join(f"{k}={v}" for k, v in params.items())
    suffix = f"?{query}" if query else ""
    response = client.get(f"/batches/{batch_id}/recommendation{suffix}")
    assert response.status_code == 200, response.text
    return response.json()


def option(rec, strategy: str) -> dict:
    return next(item for item in rec["options"] if item["strategy"] == strategy)


class TestTheVendorPriceReachesTheEngine:
    def test_the_entered_price_is_the_price_used(self, fresh_vendor):
        body = add(fresh_vendor, sale_price_rwf_per_kg=1000)
        assert body["sale_price_rwf_per_kg"] == 1000
        assert body["effective_sale_price_rwf_per_kg"] == 1000
        assert body["sale_price_source"] == "vendor"

        rec = recommendation(fresh_vendor, body["batch_id"])
        assert rec["sale_price"] == {"per_kg": 1000, "source": "vendor"}
        assert rec["assumptions_used"]["normal_price_rwf_per_kg"] == 1000

    def test_doubling_the_price_doubles_the_retail_value(self, fresh_vendor):
        """The figure reaches the arithmetic, not just the label."""
        cheap = add(fresh_vendor, sale_price_rwf_per_kg=500)
        dear = add(fresh_vendor, sale_price_rwf_per_kg=1000)
        cheap_value = option(recommendation(fresh_vendor, cheap["batch_id"]), "full_price")["net_value"]
        dear_value = option(recommendation(fresh_vendor, dear["batch_id"]), "full_price")["net_value"]
        assert dear_value == pytest.approx(2 * cheap_value, rel=1e-6)

    def test_the_vendor_price_moves_the_ranking(self, fresh_vendor):
        """At a high enough price the stall beats the processor; at a low one it does not.

        The processor pays a configured price per kg, which does not move. Raising the
        stall's price therefore raises how much the vendor gives up by selling bulk.
        """
        low = add(fresh_vendor, sale_price_rwf_per_kg=200)
        high = add(fresh_vendor, sale_price_rwf_per_kg=4000)
        low_rec = recommendation(fresh_vendor, low["batch_id"])
        high_rec = recommendation(fresh_vendor, high["batch_id"])

        assert option(low_rec, "processor")["net_value"] < option(high_rec, "full_price")["net_value"]
        assert option(high_rec, "processor")["net_value"] == pytest.approx(
            option(low_rec, "processor")["net_value"]
        ), "the processor's offer is configured, not a share of the vendor's price"

    def test_a_batch_with_no_price_falls_back_and_says_so(self, fresh_vendor):
        body = add(fresh_vendor)
        assert body["sale_price_rwf_per_kg"] is None
        assert body["sale_price_source"] == "example"
        example = fresh_vendor.get("/vendors/me").json()["example_sale_price_rwf_per_kg"]
        assert body["effective_sale_price_rwf_per_kg"] == pytest.approx(example)

    def test_the_saved_default_is_used_when_the_batch_names_none(self, fresh_vendor):
        saved = fresh_vendor.patch("/vendors/me", json={"default_sale_price_rwf_per_kg": 1750})
        assert saved.status_code == 200, saved.text
        assert saved.json()["default_sale_price_rwf_per_kg"] == 1750

        body = add(fresh_vendor)
        assert body["sale_price_rwf_per_kg"] is None, "the batch records what the vendor entered"
        assert body["effective_sale_price_rwf_per_kg"] == 1750
        assert body["sale_price_source"] == "vendor_default"

    def test_a_batch_price_wins_over_the_saved_default(self, fresh_vendor):
        fresh_vendor.patch("/vendors/me", json={"default_sale_price_rwf_per_kg": 1750})
        body = add(fresh_vendor, sale_price_rwf_per_kg=900)
        assert body["effective_sale_price_rwf_per_kg"] == 900
        assert body["sale_price_source"] == "vendor"

    def test_the_what_if_panel_keeps_the_vendor_price(self, fresh_vendor):
        """The panel changes the processor price; it must not revert the base price."""
        body = add(fresh_vendor, sale_price_rwf_per_kg=1500)
        rec = recommendation(fresh_vendor, body["batch_id"], processor_price_rwf_per_kg=2500)
        assert rec["sale_price"] == {"per_kg": 1500, "source": "vendor"}
        assert rec["assumptions_used"]["normal_price_rwf_per_kg"] == 1500
        assert rec["assumptions_used"]["processor_price_rwf_per_kg"] == 2500

    def test_the_example_price_is_tagged(self, fresh_vendor):
        """A recommendation built on the example price says so, in a tag and a source."""
        body = add(fresh_vendor)
        rec = recommendation(fresh_vendor, body["batch_id"])
        assert rec["sale_price"]["source"] == "example"
        assert any("example" in tag.lower() for tag in rec["tags"])

    def test_a_zero_or_negative_price_is_refused(self, fresh_vendor):
        for bad in (0, -1):
            response = fresh_vendor.post("/batches", json={**MANUAL_FRESH, "sale_price_rwf_per_kg": bad})
            assert response.status_code == 422, bad

    def test_an_absurd_price_is_refused(self, fresh_vendor):
        response = fresh_vendor.post("/batches", json={**MANUAL_FRESH, "sale_price_rwf_per_kg": 10_000_001})
        assert response.status_code == 422


class TestTheStockListUsesEachBatchsPrice:
    def test_two_batches_are_valued_at_their_own_prices(self, fresh_vendor):
        cheap = add(fresh_vendor, sale_price_rwf_per_kg=500)
        dear = add(fresh_vendor, sale_price_rwf_per_kg=1000)
        listing = fresh_vendor.get("/batches").json()
        by_id = {b["batch_id"]: b for b in listing["batches"]}
        assert by_id[cheap["batch_id"]]["effective_sale_price_rwf_per_kg"] == 500
        assert by_id[dear["batch_id"]]["effective_sale_price_rwf_per_kg"] == 1000
        # The dearer batch's best move is worth more, and both are the same condition.
        assert by_id[dear["batch_id"]]["best_move"]["net_value"] > by_id[cheap["batch_id"]]["best_move"]["net_value"]

    def test_editing_the_price_changes_the_recommendation(self, fresh_vendor):
        body = add(fresh_vendor, sale_price_rwf_per_kg=500)
        before = recommendation(fresh_vendor, body["batch_id"])["top"]["net_value"]
        patched = fresh_vendor.patch(f"/batches/{body['batch_id']}", json={"sale_price_rwf_per_kg": 1000})
        assert patched.status_code == 200, patched.text
        after = recommendation(fresh_vendor, body["batch_id"])["top"]["net_value"]
        assert after > before
        assert patched.json()["sale_price_source"] == "vendor"

    def test_an_edited_price_is_recorded_in_the_batch_history(self, fresh_vendor):
        body = add(fresh_vendor, sale_price_rwf_per_kg=500)
        fresh_vendor.patch(f"/batches/{body['batch_id']}", json={"sale_price_rwf_per_kg": 1200})
        events = fresh_vendor.get(f"/batches/{body['batch_id']}/history").json()["events"]
        corrected = [e for e in events if e["kind"] == "corrected"]
        assert corrected, "a price change is a correction, and corrections are events"
        assert corrected[-1]["detail"]["sale_price_rwf_per_kg"] == {"from": 500, "to": 1200}


class TestHistoryKeepsThePriceItUsed:
    def test_an_action_records_the_price_it_was_valued_at(self, fresh_vendor):
        body = add(fresh_vendor, sale_price_rwf_per_kg=1000)
        rec = recommendation(fresh_vendor, body["batch_id"])
        response = fresh_vendor.post(
            f"/batches/{body['batch_id']}/act",
            json={"strategy": rec["top"]["strategy"], "expected_net_value": rec["top"]["net_value"]},
        )
        assert response.status_code == 200, response.text
        assert response.json()["sale_price_rwf_per_kg"] == 1000

    def test_editing_the_price_afterwards_does_not_restate_the_record(self, fresh_vendor):
        body = add(fresh_vendor, sale_price_rwf_per_kg=1000)
        rec = recommendation(fresh_vendor, body["batch_id"])
        recorded = fresh_vendor.post(
            f"/batches/{body['batch_id']}/act",
            json={"strategy": rec["top"]["strategy"], "expected_net_value": rec["top"]["net_value"]},
        ).json()

        fresh_vendor.patch(f"/batches/{body['batch_id']}", json={"sale_price_rwf_per_kg": 300})

        ledger = fresh_vendor.get("/impact").json()["session_ledger"]
        entry = next(e for e in ledger if e["batch_id"] == body["batch_id"])
        assert entry["net_value"] == pytest.approx(recorded["net_value"])
        assert entry["sale_price_rwf_per_kg"] == 1000

    def test_a_stale_screen_at_a_changed_price_is_refused(self, fresh_vendor):
        """The same guard as any other parameter: never record a figure nobody saw."""
        body = add(fresh_vendor, sale_price_rwf_per_kg=1000)
        rec = recommendation(fresh_vendor, body["batch_id"])
        shown = rec["top"]["net_value"]
        fresh_vendor.patch(f"/batches/{body['batch_id']}", json={"sale_price_rwf_per_kg": 2000})
        response = fresh_vendor.post(
            f"/batches/{body['batch_id']}/act",
            json={"strategy": rec["top"]["strategy"], "expected_net_value": shown},
        )
        assert response.status_code == 409
        assert response.json()["detail"]["code"] == "recommendation_changed"


class TestTheVendorProfileIsScoped:
    def test_the_profile_is_the_authenticated_vendor(self, fresh_vendor, app):
        from fastapi.testclient import TestClient

        other = TestClient(app)
        token = other.post("/vendors", json={"name": "Other", "password": "test-password"}).json()["token"]
        other.headers.update({"Authorization": f"Bearer {token}"})
        mine = fresh_vendor.get("/vendors/me").json()
        theirs = other.get("/vendors/me").json()
        assert mine["vendor_id"] != theirs["vendor_id"]
        assert mine["name"] == "Test stall"
        assert theirs["name"] == "Other"

    def test_one_vendor_cannot_change_anothers_profile(self, fresh_vendor, app):
        """There is no endpoint that takes a vendor id: the only subject is the token."""
        from fastapi.testclient import TestClient

        other = TestClient(app)
        token = other.post("/vendors", json={"name": "Other", "password": "test-password"}).json()["token"]
        other.headers.update({"Authorization": f"Bearer {token}"})
        other.patch("/vendors/me", json={"default_sale_price_rwf_per_kg": 999})
        assert fresh_vendor.get("/vendors/me").json()["default_sale_price_rwf_per_kg"] is None

    def test_the_profile_needs_a_token(self, raw_client):
        assert raw_client.get("/vendors/me").status_code == 401

    def test_a_blank_name_is_refused(self, fresh_vendor):
        assert fresh_vendor.patch("/vendors/me", json={"name": "   ", "password": "test-password"}).status_code == 422

    def test_a_name_with_a_control_character_is_refused(self, fresh_vendor):
        """The same name rules as registration: a NUL cannot be shown or logged.

        A newline is deliberately *not* refused -- `clean_name` folds it to a space so
        a name pasted from a spreadsheet works. NUL is not whitespace and has no
        display meaning.
        """
        response = fresh_vendor.patch("/vendors/me", json={"name": "stall\u0000injected", "password": "test-password"})
        assert response.status_code == 422
        assert "cannot be displayed" in response.json()["detail"]["message"]

    def test_an_empty_patch_is_refused(self, fresh_vendor):
        assert fresh_vendor.patch("/vendors/me", json={}).status_code == 422
