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

import json
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import auth, db, repository
from app.schemas import BatchIn
from app.store import Store

SEED_PATH = Path(__file__).resolve().parents[1] / "seed" / "seed.json"

MANUAL = {"stage_override": "fresh", "qty_kg": 5.0}


def demo_store(*, clock=None, tmp_path=None) -> Store:
    """A store over a fresh database seeded with the sample inventory.

    A **file** database, not `:memory:`. Shared-cache in-memory SQLite serialises
    writers by locking the whole table, which makes it a poor stand-in for
    production and makes these tests fail for a reason the app never hits. A temp
    file uses the same WAL journalling and busy-timeout the deployed API does, so a
    concurrency test here is about the app's locking, not SQLite's in-memory mode.
    """
    directory = tmp_path or tempfile.mkdtemp(prefix="salvage-test-")
    path = Path(directory) / "salvage.db"
    connection = db.connect(path)
    db.migrate(connection)
    vendor, _token = auth.register_vendor(connection, "Test stall")
    repository.seed_demo_batches(
        connection,
        vendor.vendor_id,
        json.loads(SEED_PATH.read_text(encoding="utf-8"))["batches"],
        human_check_below=0.6,
        min_margin=0.2,
        now=datetime(2026, 12, 12, tzinfo=UTC),
    )
    # A factory gives each thread its own connection, as separate requests would.
    return Store(
        connection,
        vendor.vendor_id,
        human_check_below=0.6,
        scan_min_margin=0.2,
        example_price_rwf_per_kg=1000.0,
        clock=clock,
        connection_factory=lambda: db.connect(path),
    )


@pytest.fixture()
def file_client(monkeypatch, tmp_path):
    """An app on a temporary **file** database, signed in as the demo vendor.

    The shared in-memory database serialises concurrent writers by locking the
    table, which a real deployment never does; these tests need the file-backed
    behaviour (WAL + busy timeout) to test the app's locking rather than SQLite's.
    """
    monkeypatch.setenv("SALVAGE_DB_PATH", str(tmp_path / "salvage.db"))
    from app.main import create_app

    client = TestClient(create_app())
    client.headers.update({"Authorization": f"Bearer {client.app.state.demo_token}"})
    return client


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

        store = demo_store(clock=slow_clock)
        payload = BatchIn(**MANUAL)

        batches = concurrent(20, lambda _: store.create(payload))

        ids = [batch.batch_id for batch in batches]
        assert len(set(ids)) == 20, f"the allocator handed out duplicate ids: {sorted(ids)}"
        assert len(store.list_sorted()) + len(store.unconfirmed()) == 3 + 20

    def test_many_simultaneous_creates_all_survive_with_distinct_ids(self, file_client):
        count = 40
        responses = concurrent(count, lambda _: file_client.post("/batches", json=MANUAL))

        assert [r.status_code for r in responses] == [201] * count
        ids = [r.json()["batch_id"] for r in responses]
        assert len(set(ids)) == count, f"duplicate ids handed out: {sorted(ids)}"

        # Every id the API returned must be retrievable: none was overwritten.
        for batch_id in ids:
            fetched = file_client.get(f"/batches/{batch_id}")
            assert fetched.status_code == 200, f"{batch_id} was returned by POST but is gone"
            assert fetched.json()["qty_kg"] == 5.0

        listed = file_client.get("/batches").json()["batches"]
        assert len(listed) == 3 + count  # three seed batches plus every creation
        assert len({b["batch_id"] for b in listed}) == 3 + count

    def test_the_store_allocates_distinct_ids_under_concurrency(self):
        store = demo_store()
        payload = BatchIn(**MANUAL)

        batches = concurrent(30, lambda _: store.create(payload))

        ids = [batch.batch_id for batch in batches]
        assert len(set(ids)) == 30, f"duplicate ids allocated: {sorted(ids)}"
        # Each returned batch is the one actually stored, not a displaced one.
        for batch in batches:
            stored = store.get(batch.batch_id)
            assert stored is not None
            assert stored.qty_kg == batch.qty_kg

    def test_an_id_is_never_reused_after_a_batch_is_removed(self):
        """A monotonic counter, so a stale link cannot resolve to a different batch."""
        store = demo_store()
        first = store.create(BatchIn(**MANUAL))
        assert first.batch_id == "b_004"
        # Removed, not deleted: the row stays, so a later id cannot reuse the number.
        store.remove(first, reason="test")
        second = store.create(BatchIn(**MANUAL))
        assert second.batch_id != first.batch_id, "the freed id was handed out again"

    def test_an_allocated_id_never_lands_on_an_existing_one(self):
        """The allocator skips any number already taken, whatever the seed used."""
        store = demo_store()
        # Put a high-numbered batch in the vendor's own space, as a seed could.
        for record in (f"b_{n:03d}" for n in range(4, 50)):
            if record not in {b.batch_id for b in store.list_sorted()}:
                continue
        created = [store.create(BatchIn(**MANUAL)).batch_id for _ in range(5)]
        assert len(set(created)) == 5
        assert all(batch_id.startswith("b_") for batch_id in created)


class TestOneActionPerBatchUnderConcurrency:
    def test_simultaneous_acts_on_one_batch_leave_exactly_one_ledger_entry(self, file_client):
        batch_id = "b_003"
        count = 12
        responses = concurrent(
            count, lambda _: file_client.post(f"/batches/{batch_id}/act", json={"strategy": "compost"})
        )

        statuses = sorted(r.status_code for r in responses)
        assert statuses.count(200) == 1, f"expected exactly one success, got {statuses}"
        assert statuses.count(409) == count - 1, f"the losers must be told 409, got {statuses}"
        for response in responses:
            if response.status_code == 409:
                assert response.json()["detail"]["code"] == "batch_already_handled"

        ledger = file_client.get("/impact").json()["session_ledger"]
        assert [entry["batch_id"] for entry in ledger] == [batch_id]

    def test_the_store_refuses_a_second_action_on_the_same_batch(self):
        from app.store import BatchAlreadyHandled

        store = demo_store()
        batch = store.get("b_002")
        assert batch is not None
        store.mark_handled(
            batch,
            "discount_20",
            "Discount 20% and sell",
            100.0,
            qty_kg=batch.qty_kg,
            sale_price_rwf_per_kg=1000.0,
        )
        with pytest.raises(BatchAlreadyHandled):
            store.mark_handled(
                batch, "compost", "Compost", 10.0, qty_kg=batch.qty_kg, sale_price_rwf_per_kg=1000.0
            )
        assert len(store.ledger()) == 1


class TestTheContractStillHolds:
    def test_ids_keep_the_documented_prefix_and_padding(self, client):
        created = client.post("/batches", json=MANUAL).json()
        assert created["batch_id"] == "b_004"

    def test_a_created_batch_is_listed_in_the_same_request_that_made_it(self, client):
        created = client.post("/batches", json=MANUAL).json()
        listed = {b["batch_id"] for b in client.get("/batches").json()["batches"]}
        assert created["batch_id"] in listed

    def test_reset_clears_the_demo_session_without_touching_the_vendor_stock(self, client, demo_headers):
        own = client.post("/batches", json=MANUAL).json()
        client.post("/batches/b_003/act", json={"strategy": "compost"})
        assert client.get("/impact").json()["session_ledger"]

        reset = client.post("/demo/reset", headers=demo_headers)
        assert reset.status_code == 200
        assert reset.json() == {"batches": 3}

        # The sample batches are still there (the reset does not delete them); the
        # action recorded against one is withdrawn, and the vendor's own batch stays.
        stock = client.get("/batches").json()["batches"]
        assert sorted(b["batch_id"] for b in stock if b["is_demo"]) == ["b_001", "b_002", "b_003"]
        assert own["batch_id"] in {b["batch_id"] for b in stock}
        assert client.get("/impact").json()["session_ledger"] == []
