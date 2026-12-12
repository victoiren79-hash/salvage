"""A vendor can correct a mistake, and the history says what was changed.

The audit found no way to edit a batch, correct a confirmed condition, remove an
accidental entry, or undo a recorded action: a mis-tap on an alternative option
was permanent for the session. That is not a polish gap. A vendor who scans 20 kg
as 200 kg, or who confirms "severe" on a batch that was only soft, needs a way to
say so, and the record needs to show both the mistake and the correction.

The rules these tests pin:

* correcting a batch appends a `corrected` event carrying the old and new value;
* the photo check's estimate is evidence and is never editable;
* removing a batch keeps its history, withdraws its action from the session
  ledger, and records the withdrawal rather than deleting the action;
* a removed batch is 410, not 404, so the vendor knows it was removed;
* nothing here rewrites history in place.
"""

from __future__ import annotations

import pytest


def create(client, **fields):
    body = {"stage_override": "deteriorating", "qty_kg": 20, **fields}
    response = client.post("/batches", json=body)
    assert response.status_code == 201, response.text
    return response.json()


def history(client, batch_id: str) -> list[dict]:
    response = client.get(f"/batches/{batch_id}/history")
    assert response.status_code == 200, response.text
    return response.json()["events"]


class TestCorrectingABatch:
    def test_the_weight_can_be_corrected(self, client):
        batch = create(client, qty_kg=200)  # a scan that should have said 20
        response = client.patch(f"/batches/{batch['batch_id']}", json={"qty_kg": 20})
        assert response.status_code == 200, response.text
        assert response.json()["qty_kg"] == 20
        assert client.get(f"/batches/{batch['batch_id']}").json()["qty_kg"] == 20

    def test_the_confirmed_condition_can_be_corrected(self, client):
        batch = create(client, stage_override="severe")
        response = client.patch(f"/batches/{batch['batch_id']}", json={"confirmed_stage": "deteriorating"})
        assert response.status_code == 200
        assert response.json()["confirmed_stage"] == "deteriorating"
        # The best move is recomputed for the corrected condition.
        assert response.json()["best_move"]["strategy"] != "compost"

    def test_a_scan_keeps_its_estimate_when_the_confirmation_is_corrected(self, client):
        created = client.post(
            "/batches",
            json={
                "stage_probs": {"fresh": 0.7, "deteriorating": 0.2, "severe": 0.1},
                "confirmed_stage": "severe",
                "qty_kg": 10,
            },
        ).json()
        corrected = client.patch(f"/batches/{created['batch_id']}", json={"confirmed_stage": "fresh"}).json()
        # The estimate is evidence: it is exactly what the photo check said.
        assert corrected["ai_stage"] == "fresh"
        assert corrected["ai_confidence"] == pytest.approx(0.7)
        assert corrected["stage_probs"] == {"fresh": 0.7, "deteriorating": 0.2, "severe": 0.1}
        assert corrected["confirmed_stage"] == "fresh"

    def test_the_correction_is_recorded_with_the_value_it_replaced(self, client):
        batch = create(client, qty_kg=200)
        client.patch(f"/batches/{batch['batch_id']}", json={"qty_kg": 20})

        events = history(client, batch["batch_id"])
        assert [event["kind"] for event in events] == ["created", "corrected"]
        change = events[-1]["detail"]["qty_kg"]
        assert change == {"from": 200.0, "to": 20.0}

    def test_correcting_a_condition_records_both_values(self, client):
        batch = create(client, stage_override="severe")
        client.patch(f"/batches/{batch['batch_id']}", json={"confirmed_stage": "deteriorating"})
        change = history(client, batch["batch_id"])[-1]["detail"]["confirmed_stage"]
        assert change == {"from": "severe", "to": "deteriorating"}

    def test_a_no_op_correction_adds_no_event(self, client):
        batch = create(client, qty_kg=20)
        client.patch(f"/batches/{batch['batch_id']}", json={"qty_kg": 20})
        assert [event["kind"] for event in history(client, batch["batch_id"])] == ["created"]

    def test_both_fields_at_once(self, client):
        batch = create(client, qty_kg=200, stage_override="severe")
        corrected = client.patch(
            f"/batches/{batch['batch_id']}", json={"qty_kg": 25, "confirmed_stage": "fresh"}
        ).json()
        assert (corrected["qty_kg"], corrected["confirmed_stage"]) == (25, "fresh")

    def test_an_empty_correction_is_refused(self, client):
        batch = create(client)
        response = client.patch(f"/batches/{batch['batch_id']}", json={})
        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "invalid_request"

    def test_an_out_of_range_weight_is_refused(self, client):
        batch = create(client)
        assert client.patch(f"/batches/{batch['batch_id']}", json={"qty_kg": 0}).status_code == 422
        assert client.patch(f"/batches/{batch['batch_id']}", json={"qty_kg": 10001}).status_code == 422

    def test_a_handled_batch_can_still_be_corrected_and_keeps_its_action_value(self, client):
        batch = create(client, qty_kg=20)
        recorded = client.post(f"/batches/{batch['batch_id']}/act", json={"strategy": "compost"}).json()
        corrected = client.patch(f"/batches/{batch['batch_id']}", json={"confirmed_stage": "fresh"})
        assert corrected.status_code == 200
        # The action's value is what it was recorded at, not a number recomputed later.
        ledger = client.get("/impact").json()["session_ledger"]
        assert [entry["net_value"] for entry in ledger] == [recorded["net_value"]]


class TestRemovingABatch:
    def test_a_batch_can_be_removed(self, client):
        batch = create(client)
        assert client.delete(f"/batches/{batch['batch_id']}").status_code == 204
        listed = [b["batch_id"] for b in client.get("/batches").json()["batches"]]
        assert batch["batch_id"] not in listed

    def test_a_removed_batch_is_410_not_404(self, client):
        batch = create(client)
        client.delete(f"/batches/{batch['batch_id']}")
        reads = [
            client.get(f"/batches/{batch['batch_id']}"),
            client.get(f"/batches/{batch['batch_id']}/recommendation"),
            client.patch(f"/batches/{batch['batch_id']}", json={"qty_kg": 5}),
            client.post(f"/batches/{batch['batch_id']}/act", json={"strategy": "compost"}),
        ]
        for response in reads:
            assert response.status_code == 410, f"{response.request.url} -> {response.status_code}"
            assert response.json()["detail"]["code"] == "batch_removed"

    def test_removing_a_handled_batch_withdraws_its_action_from_the_ledger(self, client):
        batch = create(client, qty_kg=20)
        client.post(f"/batches/{batch['batch_id']}/act", json={"strategy": "compost"})
        assert len(client.get("/impact").json()["session_ledger"]) == 1

        client.delete(f"/batches/{batch['batch_id']}")

        impact = client.get("/impact").json()
        assert impact["session_ledger"] == []
        assert impact["totals"]["batches_handled"] == 0
        assert impact["totals"]["kg_handled"] == 0

    def test_the_withdrawal_is_recorded_with_the_value_it_took_out(self, client):
        batch = create(client, qty_kg=20)
        recorded = client.post(f"/batches/{batch['batch_id']}/act", json={"strategy": "compost"}).json()
        client.delete(f"/batches/{batch['batch_id']}")

        events = history_or_410(client, batch["batch_id"])
        # The action itself is not deleted from the history: it and its reversal are both there.
        kinds = [event["kind"] for event in events]
        assert "action_reversed" in kinds
        reversal = next(event for event in events if event["kind"] == "action_reversed")
        assert reversal["detail"]["reversed_net_value"] == recorded["net_value"]

    def test_removing_an_unhandled_batch_records_a_removal(self, client):
        batch = create(client)
        client.delete(f"/batches/{batch['batch_id']}")
        events = history_or_410(client, batch["batch_id"])
        assert events[-1]["kind"] == "removed"
        assert "reason" in events[-1]["detail"]

    def test_a_removed_batch_does_not_count_in_money_at_risk(self, client):
        before = client.get("/batches").json()["money_at_risk_tomorrow_rwf"]
        batch = create(client, qty_kg=200)
        with_batch = client.get("/batches").json()["money_at_risk_tomorrow_rwf"]
        assert with_batch > before
        client.delete(f"/batches/{batch['batch_id']}")
        assert client.get("/batches").json()["money_at_risk_tomorrow_rwf"] == pytest.approx(before)

    def test_the_id_of_a_removed_batch_is_never_reused(self, client):
        batch = create(client)
        client.delete(f"/batches/{batch['batch_id']}")
        assert create(client)["batch_id"] != batch["batch_id"]

    def test_removing_twice_is_not_an_error(self, client):
        batch = create(client)
        assert client.delete(f"/batches/{batch['batch_id']}").status_code == 204
        # The second attempt is a no-op for the store, but the batch is already gone
        # from addressable stock, so the route reports it as removed.
        assert client.delete(f"/batches/{batch['batch_id']}").status_code == 410


class TestDemoInventoryIsMarked:
    def test_seeded_batches_say_they_are_sample_data(self, client):
        seeded = client.get("/batches").json()["batches"]
        assert seeded, "the seed should provide sample batches"
        assert all(batch["is_demo"] is True for batch in seeded)

    def test_a_vendor_created_batch_is_not_demo(self, client):
        created = create(client)
        assert created["is_demo"] is False

    def test_a_seed_batch_can_be_removed_individually(self, client):
        """The vendor can clear one sample batch without resetting the whole demo."""
        assert client.delete("/batches/b_003").status_code == 204
        listed = [b["batch_id"] for b in client.get("/batches").json()["batches"]]
        assert "b_003" not in listed
        assert "b_001" in listed


def history_or_410(client, batch_id: str) -> list[dict]:
    """The history of a removed batch.

    Every other endpoint refuses a removed batch with 410; the history endpoint is
    the exception, because the record of what was deleted is exactly what the
    vendor needs after deleting it.
    """
    response = client.get(f"/batches/{batch_id}/history")
    assert response.status_code == 200, response.text
    return response.json()["events"]
