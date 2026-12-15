"""Impact totals must describe one quantity, not two.

The audit's example, reproduced below as a test: a batch handled at 40 kg with an
expected value of 13 060 RWF, then corrected to 10 kg, was reported as

    10 kg handled    13 060 RWF

Each number was true about a different thing -- today's weight and the action's
value -- and together they claimed an action at 10 kg was worth 13 060. The fix is
to store the weight on the action when it is recorded and total from the actions,
never from the current batch row.

Corrected *current inventory* still uses its latest weight. Only history is frozen.
"""

from __future__ import annotations

import sqlite3

import pytest
from fastapi.testclient import TestClient

from app import db
from app.main import create_app


@pytest.fixture()
def client(monkeypatch):
    monkeypatch.setenv("SALVAGE_DB_PATH", ":memory:")
    monkeypatch.setenv("SALVAGE_RATE_LIMIT", "off")
    from app import ratelimit

    ratelimit.limiter.reset()
    app = create_app()
    test_client = TestClient(app)
    token = test_client.post("/vendors", json={"name": "Totals stall", "password": "test-password"}).json()["token"]
    test_client.headers.update({"Authorization": f"Bearer {token}"})
    return test_client


def make_batch(client, qty: float, stage: str = "deteriorating") -> str:
    response = client.post("/batches", json={"stage_override": stage, "qty_kg": qty})
    assert response.status_code == 201, response.text
    return response.json()["batch_id"]


def handle(client, batch_id: str) -> dict:
    recommendation = client.get(f"/batches/{batch_id}/recommendation").json()
    top = recommendation["top"]
    response = client.post(
        f"/batches/{batch_id}/act",
        json={"strategy": top["strategy"], "expected_net_value": top["net_value"]},
    )
    assert response.status_code == 200, response.text
    return response.json()


def totals(client) -> dict:
    return client.get("/impact").json()["totals"]


class TestTheAuditScenario:
    def test_a_correction_does_not_restate_a_recorded_action(self, client):
        """40 kg handled, corrected to 10 kg: Impact still describes the 40 kg action."""
        batch_id = make_batch(client, 40)
        entry = handle(client, batch_id)
        assert entry["qty_kg"] == 40
        recorded_value = entry["net_value"]
        assert totals(client) == {
            "batches_handled": 1,
            "kg_handled": 40.0,
            "expected_recovered_rwf": recorded_value,
            "actions_without_recorded_quantity": 0,
            # Waiting one day on a 40 kg deteriorating batch was expected to cost this
            # much when it was handled. Stored with the action from schema v7.
            "estimated_value_lost_waiting_rwf": entry["loss_if_wait_1d_rwf"],
            "actions_without_recorded_waiting_loss": 0,
        }
        assert entry["loss_if_wait_1d_rwf"] is not None
        assert entry["loss_if_wait_1d_rwf"] > 0, "one more day on a deteriorating batch costs money"

        corrected = client.patch(f"/batches/{batch_id}", json={"qty_kg": 10})
        assert corrected.status_code == 200
        assert corrected.json()["qty_kg"] == 10.0

        after = totals(client)
        assert after["kg_handled"] == 40.0, "the action was valued at 40 kg and stays 40 kg"
        assert after["expected_recovered_rwf"] == recorded_value
        # The ledger entry carries the quantity it was recorded at, too.
        ledger = client.get("/impact").json()["session_ledger"]
        assert ledger[0]["qty_kg"] == 40.0

    def test_the_batch_itself_does_use_its_corrected_weight(self, client):
        """Current inventory is not frozen: only the recorded action is."""
        batch_id = make_batch(client, 40)
        handle(client, batch_id)
        client.patch(f"/batches/{batch_id}", json={"qty_kg": 10})
        assert client.get(f"/batches/{batch_id}").json()["qty_kg"] == 10.0

    def test_a_corrected_condition_also_leaves_the_action_alone(self, client):
        batch_id = make_batch(client, 20, "deteriorating")
        entry = handle(client, batch_id)
        client.patch(f"/batches/{batch_id}", json={"confirmed_stage": "fresh", "qty_kg": 20})
        after = totals(client)
        assert after["expected_recovered_rwf"] == entry["net_value"]
        assert after["kg_handled"] == 20.0


class TestReversalAndAggregation:
    def test_reversing_an_action_removes_its_quantity_and_value(self, client):
        first = make_batch(client, 30)
        second = make_batch(client, 12)
        one = handle(client, first)
        two = handle(client, second)

        combined = totals(client)
        assert combined["batches_handled"] == 2
        assert combined["kg_handled"] == 42.0
        # The API rounds the total to 2 dp; the raw float sum may not.
        assert combined["expected_recovered_rwf"] == round(one["net_value"] + two["net_value"], 2)

        client.delete(f"/batches/{first}")
        remaining = totals(client)
        assert remaining["batches_handled"] == 1
        assert remaining["kg_handled"] == 12.0
        assert remaining["expected_recovered_rwf"] == round(two["net_value"], 2)

    def test_several_actions_add_up_exactly(self, client):
        expected_kg = 0.0
        expected_value = 0.0
        for qty in (5, 17.5, 100):
            batch_id = make_batch(client, qty)
            entry = handle(client, batch_id)
            expected_kg += qty
            expected_value += entry["net_value"]
        observed = totals(client)
        assert observed["batches_handled"] == 3
        assert observed["kg_handled"] == round(expected_kg, 2)
        assert observed["expected_recovered_rwf"] == round(expected_value, 2)

    def test_the_ledger_and_the_totals_agree(self, client):
        for qty in (8, 11):
            handle(client, make_batch(client, qty))
        body = client.get("/impact").json()
        assert body["totals"]["kg_handled"] == round(sum(e["qty_kg"] for e in body["session_ledger"]), 2)
        assert body["totals"]["batches_handled"] == len(body["session_ledger"])


class TestLegacyActionsWithoutAQuantity:
    def test_an_old_action_is_counted_separately_not_guessed(self, tmp_path, monkeypatch):
        """An action from before v3 has no weight; do not invent one from today's row."""
        path = tmp_path / "legacy.db"
        monkeypatch.setenv("SALVAGE_DB_PATH", str(path))
        monkeypatch.setenv("SALVAGE_RATE_LIMIT", "off")
        from app import ratelimit

        ratelimit.limiter.reset()
        app = create_app()
        client = TestClient(app)
        token = client.post("/vendors", json={"name": "Legacy stall", "password": "test-password"}).json()["token"]
        client.headers.update({"Authorization": f"Bearer {token}"})
        batch_id = make_batch(client, 40)
        client.get(f"/batches/{batch_id}/recommendation")

        # Write an action the way the previous release did: no qty_kg.
        connection = db.connect(path)
        connection.execute(
            """
            INSERT INTO actions (batch_id, vendor_id, strategy, label, net_value, handled_at,
                                 assumptions, what_if, reversed)
            SELECT batch_id, vendor_id, 'processor', 'Sell to the processor', 13060,
                   '2026-12-13T10:00:00+00:00', '{}', 0, 0 FROM batches WHERE batch_id = ?
            """,
            (batch_id,),
        )
        connection.close()

        body = client.get("/impact").json()
        assert body["totals"]["actions_without_recorded_quantity"] == 1
        assert body["totals"]["kg_handled"] == 0.0, "an unknown weight must not be filled in from today's"
        assert body["totals"]["expected_recovered_rwf"] == 13060.0
        assert body["session_ledger"][0]["qty_kg"] is None


class TestTheQuantityIsTakenAtTheMomentOfTheAction:
    def test_a_correction_that_invalidates_the_option_is_refused_before_the_value_check(self, client):
        """Re-checking the gates against the current batch, not the screen's copy.

        40 kg -> 10 kg drops the processor below its 20 kg minimum, so the option the
        screen showed is no longer available at all. The route answers
        `strategy_not_allowed` (400) rather than `recommendation_changed` (409): the
        gate is evaluated on the current row first, and the more specific reason wins.
        Either way nothing is recorded.
        """
        batch_id = make_batch(client, 40)
        shown = client.get(f"/batches/{batch_id}/recommendation").json()["top"]
        client.patch(f"/batches/{batch_id}", json={"qty_kg": 10})
        refused = client.post(
            f"/batches/{batch_id}/act",
            json={"strategy": shown["strategy"], "expected_net_value": shown["net_value"]},
        )
        assert refused.status_code == 400
        assert refused.json()["detail"]["code"] == "strategy_not_allowed"
        assert totals(client)["batches_handled"] == 0

    def test_a_correction_that_keeps_the_option_available_is_a_stale_figure(self, client):
        """The same option still exists, at a different value: that is 409, not 400."""
        batch_id = make_batch(client, 40)
        shown = client.get(f"/batches/{batch_id}/recommendation").json()["top"]
        client.patch(f"/batches/{batch_id}", json={"qty_kg": 60})
        refused = client.post(
            f"/batches/{batch_id}/act",
            json={"strategy": shown["strategy"], "expected_net_value": shown["net_value"]},
        )
        assert refused.status_code == 409
        assert refused.json()["detail"]["code"] == "recommendation_changed"
        assert totals(client)["batches_handled"] == 0

    def test_the_stored_quantity_is_the_one_the_value_was_computed_at(self, client):
        batch_id = make_batch(client, 33.5)
        entry = handle(client, batch_id)
        assert entry["qty_kg"] == 33.5
        ledger = client.get("/impact").json()["session_ledger"]
        assert ledger[0]["qty_kg"] == 33.5


def test_the_schema_carries_the_column(tmp_path):
    """A structural check, so a future migration cannot drop it silently."""
    connection = db.connect(tmp_path / "schema.db")
    db.migrate(connection)
    columns = {row["name"] for row in connection.execute("PRAGMA table_info(actions)")}
    connection.close()
    assert "qty_kg" in columns
    assert db.SCHEMA_VERSION >= 3


def test_a_version_one_database_still_upgrades(tmp_path):
    """The whole chain, from the oldest shipped schema, in one call."""
    path = tmp_path / "old.db"
    connection = db.connect(path)
    with db.transaction(connection):
        connection.execute("CREATE TABLE schema_version (version INTEGER NOT NULL)")
        connection.execute("INSERT INTO schema_version (version) VALUES (0)")
        for statement in db._MIGRATIONS[0][1]:
            connection.execute(statement)
        connection.execute("UPDATE schema_version SET version = 1")
    connection.close()

    upgraded = db.connect(path)
    db.migrate(upgraded)
    assert upgraded.execute("SELECT version FROM schema_version").fetchone()["version"] == db.SCHEMA_VERSION
    upgraded.close()


def test_a_batch_row_is_never_used_for_a_historic_total():
    """A guard on the source of the number, not just its value.

    If someone later reintroduces `sum(batch.qty_kg for handled batches)`, the
    audit scenario breaks again. This pins that the totals function does not read
    the batches table at all.
    """
    import inspect

    from app.routes import impact

    source = inspect.getsource(impact.get_impact)
    assert "list_sorted" not in source
    assert "batch.qty_kg" not in source
    assert "store.ledger()" in source
    assert not isinstance(sqlite3, type(None))  # sqlite3 is importable here, for the type used above


class TestTheWaitingCostIsAFrozenRecord:
    """What waiting would have cost, stored with the action and never recomputed.

    Impact reports "estimated value lost through waiting". The engine can compute it
    for a batch, but a handled batch is the wrong batch to compute it on: it is
    handled, its age has moved on, and its price or weight may have been corrected.
    So the figure is frozen when the vendor acts, exactly like the weight and price,
    and Impact totals the frozen figures.
    """

    def test_the_action_stores_the_waiting_cost_of_the_batch_it_acted_on(self, client):
        batch_id = make_batch(client, 40)
        recommendation = client.get(f"/batches/{batch_id}/recommendation").json()
        expected_loss = recommendation["cost_of_waiting"]["today"] - recommendation["cost_of_waiting"]["wait_1d"]
        entry = handle(client, batch_id)
        # The action's own figure is the one the recommendation screen was showing.
        assert entry["loss_if_wait_1d_rwf"] == pytest.approx(expected_loss, abs=1.0)
        assert entry["loss_if_wait_1d_rwf"] > 0

    def test_a_correction_afterwards_does_not_restate_it(self, client):
        batch_id = make_batch(client, 40)
        entry = handle(client, batch_id)
        recorded = entry["loss_if_wait_1d_rwf"]
        client.patch(f"/batches/{batch_id}", json={"qty_kg": 5, "sale_price_rwf_per_kg": 5000})
        assert totals(client)["estimated_value_lost_waiting_rwf"] == pytest.approx(recorded)
        ledger = client.get("/impact").json()["session_ledger"]
        assert ledger[0]["loss_if_wait_1d_rwf"] == pytest.approx(recorded)

    def test_the_totals_sum_every_action(self, client):
        first = handle(client, make_batch(client, 30))
        second = handle(client, make_batch(client, 12))
        body = totals(client)
        assert body["estimated_value_lost_waiting_rwf"] == pytest.approx(
            first["loss_if_wait_1d_rwf"] + second["loss_if_wait_1d_rwf"]
        )
        assert body["actions_without_recorded_waiting_loss"] == 0

    def test_an_action_without_the_figure_is_counted_not_guessed(self, client):
        """A pre-v7 action has no stored figure; it is reported as missing."""
        batch_id = make_batch(client, 10)
        handle(client, batch_id)
        vendor_id = client.get("/vendors/me").json()["vendor_id"]
        # The client's own app runs on an in-memory schema, so the write has to go
        # through its named URI: a fresh connection to the path would open a second,
        # empty database.
        state = client.app.state  # type: ignore[attr-defined]
        connection = db.open_for_request(state.db_path, uri=state.db_uri)
        try:
            cursor = connection.execute(
                "UPDATE actions SET loss_if_wait_1d_rwf = NULL WHERE vendor_id = ?", (vendor_id,)
            )
            assert cursor.rowcount == 1, f"updated {cursor.rowcount} rows"
            connection.commit()
        finally:
            connection.close()
        body = totals(client)
        assert body["estimated_value_lost_waiting_rwf"] is None
        assert body["actions_without_recorded_waiting_loss"] == 1
