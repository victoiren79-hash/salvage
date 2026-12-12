"""Concurrent requests must not overwrite each other's batches or duplicate an action.

The audit reproduced record loss in the store's id allocator: it derived the id
from `len(self.batches) + 1`, then inserted later, so two requests arriving
together could choose the same id and the second silently replaced the first.
Forty concurrent creates produced four distinct ids and overwrote thirty-six
records, while every caller was told 201.

These tests drive the real store and the real endpoints from many threads. The
first two are the audit's reproduction; the rest pin the surrounding contract.
"""

from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from app.schemas import BatchIn, StageProbs
from app.store import Store

MANUAL = {"stage_override": "fresh", "qty_kg": 5.0}


def concurrent(n: int, call) -> list:
    """Run `call(i)` on n threads that all start together, and return the results in order."""
    barrier = threading.Barrier(n)

    def run(index: int):
        barrier.wait()  # maximise overlap rather than letting threads drift apart
        return call(index)

    with ThreadPoolExecutor(max_workers=n) as pool:
        return list(pool.map(run, range(n)))


class TestIdentifiersAreUniqueUnderConcurrency:
    def test_a_slow_clock_cannot_make_two_requests_choose_the_same_id(self):
        """The audit's exact failure, forced rather than hoped for.

        The old allocator read `len(self.batches) + 1`, then called `self.now()` and
        only then inserted. Any context switch in that gap let the next request read
        the same length and choose the same id. Using a clock that sleeps inside the
        gap makes that switch happen every time, so a race-tolerant allocator is
        distinguished from a correct one deterministically: the old code returns one
        id for forty creates, this one returns forty.
        """
        ticks = iter(range(10_000))

        def slow_clock() -> datetime:
            # Widen the window the old allocator was vulnerable in.
            time.sleep(0.002)
            return datetime(2026, 12, 12, 9, 0, next(ticks), tzinfo=UTC)

        store = Store(human_check_below=0.6, clock=slow_clock)
        payload = BatchIn(**MANUAL)

        batches = concurrent(20, lambda _: store.create(payload))

        ids = [batch.batch_id for batch in batches]
        assert len(set(ids)) == 20, f"the allocator handed out duplicate ids: {sorted(ids)}"
        assert len(store.batches) == 3 + 20

    def test_many_simultaneous_creates_all_survive_with_distinct_ids(self, client):
        count = 40
        responses = concurrent(count, lambda _: client.post("/batches", json=MANUAL))

        assert [r.status_code for r in responses] == [201] * count
        ids = [r.json()["batch_id"] for r in responses]
        assert len(set(ids)) == count, f"duplicate ids handed out: {sorted(ids)}"

        # Every id the API returned must be retrievable: none was overwritten.
        for batch_id in ids:
            fetched = client.get(f"/batches/{batch_id}")
            assert fetched.status_code == 200, f"{batch_id} was returned by POST but is gone"
            assert fetched.json()["qty_kg"] == 5.0

        listed = client.get("/batches").json()["batches"]
        assert len(listed) == 3 + count  # three seed batches plus every creation
        assert len({b["batch_id"] for b in listed}) == 3 + count

    def test_the_store_allocates_distinct_ids_under_concurrency(self):
        store = Store(human_check_below=0.6)
        payload = BatchIn(**MANUAL)

        batches = concurrent(30, lambda _: store.create(payload))

        ids = [batch.batch_id for batch in batches]
        assert len(set(ids)) == 30, f"duplicate ids allocated: {sorted(ids)}"
        assert len(store.batches) == 3 + 30
        # Each returned object is the one actually stored, not a displaced one.
        for batch in batches:
            assert store.batches[batch.batch_id] is batch

    def test_an_id_is_never_reused_after_a_batch_is_removed(self):
        """A monotonic counter, so a stale link cannot resolve to a different batch."""
        store = Store(human_check_below=0.6)
        first = store.create(BatchIn(**MANUAL))
        assert first.batch_id == "b_004"
        del store.batches[first.batch_id]
        second = store.create(BatchIn(**MANUAL))
        assert second.batch_id != first.batch_id, "the freed id was handed out again"

    def test_allocation_starts_above_the_highest_seed_id(self):
        """Seed ids are not assumed to be 1..3; an allocated id must not land on one."""
        store = Store(human_check_below=0.6)
        # Pretend the seed used a high number.
        store.batches["b_050"] = store.batches["b_001"]
        store._next_number = store._highest_seed_number() + 1
        created = store.create(BatchIn(**MANUAL))
        assert created.batch_id == "b_051"


class TestOneActionPerBatchUnderConcurrency:
    def test_simultaneous_acts_on_one_batch_leave_exactly_one_ledger_entry(self, client):
        batch_id = "b_003"
        count = 12
        responses = concurrent(
            count, lambda _: client.post(f"/batches/{batch_id}/act", json={"strategy": "compost"})
        )

        statuses = sorted(r.status_code for r in responses)
        assert statuses.count(200) == 1, f"expected exactly one success, got {statuses}"
        assert statuses.count(409) == count - 1, f"the losers must be told 409, got {statuses}"
        for response in responses:
            if response.status_code == 409:
                assert response.json()["detail"]["code"] == "batch_already_handled"

        ledger = client.get("/impact").json()["session_ledger"]
        assert [entry["batch_id"] for entry in ledger] == [batch_id]

    def test_the_store_refuses_a_second_action_on_the_same_batch(self):
        from app.store import BatchAlreadyHandled

        store = Store(human_check_below=0.6)
        batch = store.batches["b_002"]
        store.mark_handled(batch, "discount_20", "Discount 20% and sell", 100.0)
        with pytest.raises(BatchAlreadyHandled):
            store.mark_handled(batch, "compost", "Compost", 10.0)
        assert len(store.ledger) == 1


class TestTheContractStillHolds:
    def test_ids_keep_the_documented_prefix_and_padding(self, client):
        created = client.post("/batches", json=MANUAL).json()
        assert created["batch_id"] == "b_004"

    def test_a_created_batch_is_listed_in_the_same_request_that_made_it(self, client):
        created = client.post("/batches", json=MANUAL).json()
        listed = {b["batch_id"] for b in client.get("/batches").json()["batches"]}
        assert created["batch_id"] in listed

    def test_reset_restores_the_seed_and_restarts_allocation(self, client, demo_headers):
        client.post("/batches", json=MANUAL)
        assert client.post("/demo/reset", headers=demo_headers).json() == {"batches": 3}
        # The seed batches are all back; the order is by money at risk, not by id.
        assert sorted(b["batch_id"] for b in client.get("/batches").json()["batches"]) == [
            "b_001",
            "b_002",
            "b_003",
        ]
        assert client.post("/batches", json=MANUAL).json()["batch_id"] == "b_004"
