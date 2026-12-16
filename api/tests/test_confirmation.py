"""A batch from the photo check enters actionable stock only with the vendor's confirmed condition.

Photo -> the photo check's estimate -> the vendor confirms a condition -> the batch
enters actionable stock -> the engine is given that condition -> the vendor
records one action -> the entry appears in the session ledger. The estimate and
the confirmation are two fields; neither is ever filled in from the other.

The last step is a record, not a sale: `POST /batches/{id}/act` marks the batch
handled and appends the engine's estimate of the chosen option for the confirmed
condition. The app does not check that the action was carried out and records no
sale. It is still valued on the confirmation, never on the estimate, so an
action recorded against a batch confirmed severe is worth nothing when the photo
check had called it fresh.

Every test here is one proof, taken at the boundary where it is enforced: the
request schema, the stored record, or the endpoint that asks the engine.
"""

from __future__ import annotations

import io
import json
from datetime import UTC, date, datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app import auth, db, repository
from app.main import create_app
from app.schemas import BatchIn, StageProbs
from app.service import to_engine_batch
from app.store import Batch, Store

MANUAL = "manual"


def new_store(*, clock=None, seed: bool = True) -> Store:
    """A store over a fresh in-memory database, for tests that bypass the API.

    The vendor row is created because `batches.vendor_id` is a foreign key: a store
    cannot own batches without an owner.
    """
    connection = db.connect(Path(":memory:"), uri=db.in_memory_uri())
    db.migrate(connection)
    vendor, _token = auth.register_vendor(connection, "Test stall")
    if seed:
        repository.seed_demo_batches(
            connection,
            vendor.vendor_id,
            json.loads(SEED_PATH.read_text(encoding="utf-8"))["batches"],
            human_check_below=0.6,
            min_margin=0.2,
            now=datetime(2026, 12, 11, tzinfo=UTC),
        )
    return Store(
        connection,
        vendor.vendor_id,
        human_check_below=0.6,
        scan_min_margin=0.2,
        example_price_rwf_per_kg=1000.0,
        clock=clock,
    )


class _StubPayload:
    """A payload built past the request schema, to reach the repository's own checks."""

    def __init__(self, **fields):
        self.stage_override = fields.get("stage_override")
        self.stage_probs = fields.get("stage_probs")
        self.confirmed_stage = fields.get("confirmed_stage")
        self.qty_kg = fields.get("qty_kg", 5.0)
        self.mold_flag = fields.get("mold_flag", False)
        self.photo_thumb = None

SEED_PATH = Path(__file__).resolve().parents[1] / "seed" / "seed.json"

PHOTO_CHECK_SAYS_FRESH = {"fresh": 0.7, "deteriorating": 0.2, "severe": 0.1}
PHOTO_CHECK_SAYS_SEVERE = {"fresh": 0.05, "deteriorating": 0.1, "severe": 0.85}
PHOTO_CHECK_IS_UNSURE = {"fresh": 0.45, "deteriorating": 0.35, "severe": 0.2}


def code(response) -> str:
    return response.json()["detail"]["code"]


def human_check_below(client: TestClient) -> float:
    return client.get("/config").json()["assumptions"]["scan"]["human_check_below_confidence"]


def scanned(client: TestClient, confirmed: str, probs: dict | None = None, qty: float = 5):
    """A photo check's estimate plus the vendor's confirmation, as the Scan screen sends it."""
    response = client.post(
        "/batches",
        json={"stage_probs": probs or PHOTO_CHECK_SAYS_FRESH, "confirmed_stage": confirmed, "qty_kg": qty},
    )
    assert response.status_code == 201, response.text
    return response.json()


def entered_by_hand(client: TestClient, stage: str, qty: float = 5):
    response = client.post("/batches", json={"stage_override": stage, "qty_kg": qty})
    assert response.status_code == 201, response.text
    return response.json()


def valued_as(client: TestClient, batch_id: str):
    """The engine's answer for one batch, as comparable data: every option, and what waiting costs."""
    recommendation = client.get(f"/batches/{batch_id}/recommendation").json()
    options = [(option["strategy"], option["net_value"], option["allowed"]) for option in recommendation["options"]]
    waiting = {days: recommendation["cost_of_waiting"][days] for days in ("today", "wait_1d", "wait_2d")}
    return recommendation["top"]["strategy"], options, waiting


def batch_in(**fields) -> Batch:
    """A stored record, built directly: for checks the API cannot reach. Defaults are a photo check."""
    defaults = dict(
        batch_id="b_900",
        qty_kg=5.0,
        mold_flag=False,
        photo_thumb=None,
        created_on=date(2026, 12, 11),
        source="ai_scan",
        confirmed_stage="fresh",
        stage_probs=StageProbs(fresh=0.7, deteriorating=0.2, severe=0.1),
        ai_stage="fresh",
        ai_confidence=0.7,
        needs_human_check=False,
    )
    return Batch(**{**defaults, **fields})


def _signed_in(app) -> TestClient:
    client = TestClient(app)
    token = client.post("/vendors", json={"name": "Test stall", "password": "test-password"}).json()["token"]
    client.headers.update({"Authorization": f"Bearer {token}"})
    return client


@pytest.fixture()
def legacy_client(monkeypatch) -> TestClient:
    """An app loading a seed file from before confirmation existed: probabilities, and nothing else.

    Such an entry has no `confirmed_stage`, so it is stored unconfirmed: it is kept
    and shown, never recommended or valued, and its probabilities are never read as
    the vendor's confirmation.
    """
    seed = json.loads(SEED_PATH.read_text(encoding="utf-8"))
    for entry in seed["batches"]:
        entry.pop("source")
        entry.pop("confirmed_stage")
    seed["batches"].append(
        {
            "batch_id": "b_900",
            "qty_kg": 25.0,
            "stage_probs": {"fresh": 0.62, "deteriorating": 0.3, "severe": 0.08},
            "mold_flag": False,
        }
    )
    monkeypatch.setattr("app.starter.load_seed", lambda: seed)
    # Anonymous access resolves to the demo vendor, which is the one the seed loads
    # into, so this client can see the legacy records.
    monkeypatch.setenv("SALVAGE_ALLOW_ANONYMOUS", "1")
    return TestClient(create_app())


class TestAnEstimateAloneCannotEnterStock:
    """Proof 1, and proof 4: a scanned batch, sure or unsure, needs the vendor's confirmation."""

    def test_the_estimate_by_itself_is_refused_and_nothing_is_stored(self, client):
        before = client.get("/batches").json()
        response = client.post("/batches", json={"stage_probs": PHOTO_CHECK_SAYS_FRESH, "qty_kg": 12.5})
        assert response.status_code == 422
        assert code(response) == "batch_unconfirmed"
        assert "confirmed_stage" in response.json()["detail"]["message"]

        after = client.get("/batches").json()
        assert after["batches"] == before["batches"]
        assert after["unconfirmed"] == []
        # Not stored quietly under the next id, either.
        assert client.get("/batches/b_004").status_code == 404
        assert client.get("/batches/b_004/recommendation").status_code == 404

    @pytest.mark.parametrize(
        "probs",
        [
            {"fresh": 0.45, "deteriorating": 0.35, "severe": 0.2},
            {"fresh": 0.34, "deteriorating": 0.33, "severe": 0.33},
            {"fresh": 0.1, "deteriorating": 0.45, "severe": 0.45},
            {"fresh": 0.26, "deteriorating": 0.37, "severe": 0.37},
            {"fresh": 0.59, "deteriorating": 0.21, "severe": 0.2},
            {"fresh": 0.4, "deteriorating": 0.3, "severe": 0.3},
        ],
    )
    def test_an_uncertain_estimate_is_refused_too(self, client, probs):
        response = client.post("/batches", json={"stage_probs": probs, "qty_kg": 6})
        assert response.status_code == 422
        assert code(response) == "batch_unconfirmed"
        assert client.get("/batches").json()["batches"][-1]["batch_id"] == "b_003"

    def test_saying_no_check_was_needed_does_not_help(self, client):
        # `needs_human_check` is not a field a client sets: the server works it out from the estimate.
        response = client.post(
            "/batches",
            json={"stage_probs": PHOTO_CHECK_IS_UNSURE, "qty_kg": 6, "needs_human_check": False, "confidence": 0.99},
        )
        assert response.status_code == 422
        assert code(response) == "batch_unconfirmed"

    def test_once_the_vendor_confirms_an_uncertain_batch_it_is_flagged_and_kept_apart(self, client):
        threshold = human_check_below(client)
        body = scanned(client, "deteriorating", PHOTO_CHECK_IS_UNSURE, qty=6)
        assert body["needs_human_check"] is True
        assert body["ai_confidence"] < threshold
        # An unsure estimate names no stage at all -- that is the point -- and the
        # vendor's confirmation is the one condition the record carries.
        assert body["ai_stage"] is None
        assert body["stage_probs"] == PHOTO_CHECK_IS_UNSURE
        assert body["confirmed_stage"] == "deteriorating"
        assert body["best_move"] is not None

    def test_a_sure_estimate_above_the_threshold_is_not_flagged(self, client):
        body = scanned(client, "fresh")
        assert body["needs_human_check"] is False
        just_under = round(human_check_below(client) - 0.01, 2)
        flagged = scanned(
            client,
            "fresh",
            probs={"fresh": just_under, "deteriorating": round(1 - just_under - 0.02, 2), "severe": 0.02},
        )
        assert flagged["needs_human_check"] is True


class TestTheEstimateAndTheConfirmationAreKeptApart:
    """Proofs 2 and 3: the vendor's choice never overwrites the estimate, and the confidence is stored."""

    def test_the_estimate_survives_a_different_confirmation(self, client):
        body = scanned(client, "severe")  # the photo check said fresh
        assert body["source"] == "ai_scan"
        assert body["ai_stage"] == "fresh"
        assert body["ai_confidence"] == pytest.approx(0.7)
        assert body["stage_probs"] == PHOTO_CHECK_SAYS_FRESH
        assert body["confirmed_stage"] == "severe"
        assert body["confirmed_at"]

        fetched = client.get(f"/batches/{body['batch_id']}").json()
        assert (fetched["ai_stage"], fetched["confirmed_stage"]) == ("fresh", "severe")
        listed = {b["batch_id"]: b for b in client.get("/batches").json()["batches"]}
        assert (listed[body["batch_id"]]["ai_stage"], listed[body["batch_id"]]["confirmed_stage"]) == (
            "fresh",
            "severe",
        )

    def test_a_matching_confirmation_leaves_the_estimate_untouched(self, client):
        body = scanned(client, "fresh")
        assert body["ai_stage"] == body["confirmed_stage"] == "fresh"
        assert body["ai_confidence"] == pytest.approx(0.7)
        assert body["stage_probs"] == PHOTO_CHECK_SAYS_FRESH

    def test_the_request_schema_refuses_an_estimate_without_a_confirmation(self):
        with pytest.raises(ValueError, match="confirm the condition"):
            BatchIn(stage_probs=StageProbs(**PHOTO_CHECK_SAYS_FRESH), qty_kg=5)
        accepted = BatchIn(stage_probs=StageProbs(**PHOTO_CHECK_SAYS_FRESH), confirmed_stage="severe", qty_kg=5)
        assert accepted.confirmed_stage == "severe"
        assert accepted.stage_probs.severe == pytest.approx(0.1)

    def test_the_confirmation_timestamp_is_the_moment_the_vendor_confirmed(self):
        now = datetime(2026, 12, 11, 9, 30, tzinfo=UTC)
        store = new_store(clock=lambda: now)
        payload = BatchIn(stage_probs=StageProbs(**PHOTO_CHECK_SAYS_FRESH), confirmed_stage="severe", qty_kg=5)
        batch = store.create(payload)
        assert batch.confirmed_at == now
        assert batch.confirmed_stage == "severe"
        assert batch.ai_stage == "fresh"


class TestAManualEntryIsAManualEntry:
    """Proof 5: entered by hand means entered by hand, with no invented confidence."""

    def test_a_batch_entered_by_hand_is_recorded_as_manual(self, client):
        body = entered_by_hand(client, "fresh")
        assert body["source"] == "manual"
        assert body["confirmed_stage"] == "fresh"
        assert body["confirmed_at"]
        assert body["stage_probs"] is None
        assert body["ai_stage"] is None
        assert body["ai_confidence"] is None
        assert body["needs_human_check"] is None
        fetched = client.get(f"/batches/{body['batch_id']}").json()
        assert fetched["source"] == "manual"
        assert fetched["ai_confidence"] is None
        assert fetched["best_move"] is not None

    def test_the_stored_record_refuses_an_estimate_on_a_manual_entry(self):
        """A manual entry carries no estimate, in the schema and in the insert."""
        with pytest.raises(ValueError, match="exactly one of stage_probs or stage_override"):
            BatchIn(stage_override="fresh", stage_probs=StageProbs(fresh=1.0, deteriorating=0.0, severe=0.0), qty_kg=5)
        # And the repository refuses the combination a caller could only build by hand.
        store = new_store()
        with pytest.raises(ValueError, match="a manual entry has no photo check estimate"):
            repository.create_batch(
                store._connection,
                store.vendor_id,
                _StubPayload(
        stage_override="fresh",
        stage_probs=StageProbs(fresh=1.0, deteriorating=0.0, severe=0.0),
        qty_kg=5,
    ),
                human_check_below=0.6,
                min_margin=0.2,
                now=datetime(2026, 12, 11, tzinfo=UTC),
            )

    def test_the_stored_record_refuses_a_manual_entry_with_no_choice(self):
        """A batch cannot be stored with neither an estimate nor a choice."""
        with pytest.raises(ValueError, match="exactly one of stage_probs or stage_override"):
            BatchIn(qty_kg=5)

    def test_a_manual_entry_cannot_also_claim_a_confirmation(self, client):
        response = client.post("/batches", json={"stage_override": "fresh", "confirmed_stage": "severe", "qty_kg": 5})
        assert response.status_code == 422
        assert code(response) == "invalid_request"


class TestTheEngineIsGivenTheConfirmedStage:
    """Proof 6: the engine's answer follows the vendor's confirmation, whatever the photo check said."""

    def test_confirmed_severe_is_compost_only_even_when_the_photo_check_said_fresh(self, client):
        by_scan = scanned(client, "severe")
        by_hand = entered_by_hand(client, "severe")
        top, options, waiting = valued_as(client, by_scan["batch_id"])
        assert top == "compost"
        assert all(not allowed for strategy, _, allowed in options if strategy != "compost")
        # Identical to the same condition entered by hand: the estimate played no part.
        assert (top, options, waiting) == valued_as(client, by_hand["batch_id"])
        assert by_scan["ai_stage"] == "fresh"

    def test_confirmed_fresh_is_sold_even_when_the_photo_check_said_severe(self, client):
        by_scan = scanned(client, "fresh", PHOTO_CHECK_SAYS_SEVERE)
        by_hand = entered_by_hand(client, "fresh")
        top, options, waiting = valued_as(client, by_scan["batch_id"])
        assert top != "compost"
        assert (top, options, waiting) == valued_as(client, by_hand["batch_id"])
        assert by_scan["ai_stage"] == "severe"
        assert by_scan["needs_human_check"] is False

    def test_the_stock_list_follows_the_confirmed_stage_as_well(self, client):
        by_scan = scanned(client, "severe", qty=8)
        by_hand = entered_by_hand(client, "severe", qty=8)
        listed = {b["batch_id"]: b for b in client.get("/batches").json()["batches"]}
        assert listed[by_scan["batch_id"]]["best_move"] == listed[by_hand["batch_id"]]["best_move"]
        assert listed[by_scan["batch_id"]]["loss_if_wait_1d_rwf"] == listed[by_hand["batch_id"]]["loss_if_wait_1d_rwf"]

    def test_the_engine_batch_is_certain_about_the_confirmed_stage(self):
        engine_batch = to_engine_batch("b_004", 5.0, "deteriorating", False, 0)
        assert engine_batch.stage_belief.as_dict() == {"fresh": 0.0, "deteriorating": 1.0, "severe": 0.0}

    def test_valuing_a_batch_with_no_confirmed_condition_raises(self):
        with pytest.raises(ValueError, match="no vendor-confirmed condition"):
            to_engine_batch("b_004", 5.0, None, False, 0)

    def test_the_recorded_action_is_valued_on_the_confirmed_stage(self, client):
        by_scan = scanned(client, "severe", qty=8)
        by_hand = entered_by_hand(client, "severe", qty=8)
        # The photo check said fresh at 70%, but the vendor confirmed severe, so
        # selling at full price is not an option. The API refuses it rather than
        # recording a zero: an entry saying "Sell at full price" on spoiled produce
        # would be a claim nobody made. Valued on the estimate alone, the vendor
        # would have been credited for selling it.
        acted = client.post(f"/batches/{by_scan['batch_id']}/act", json={"strategy": "full_price"})
        by_hand_act = client.post(f"/batches/{by_hand['batch_id']}/act", json={"strategy": "full_price"})
        assert acted.status_code == by_hand_act.status_code == 400
        assert code(acted) == "strategy_not_allowed"
        assert client.get("/impact").json()["session_ledger"] == []

        # The one permitted action, compost, is valued on the confirmed condition
        # and identically whether the condition came from a scan or from the vendor.
        scanned_compost = client.post(f"/batches/{by_scan['batch_id']}/act", json={"strategy": "compost"})
        by_hand_compost = client.post(f"/batches/{by_hand['batch_id']}/act", json={"strategy": "compost"})
        assert scanned_compost.status_code == by_hand_compost.status_code == 200
        assert scanned_compost.json()["net_value"] == by_hand_compost.json()["net_value"]


class TestRecordsThatWereNeverConfirmed:
    """Proof 7, at the endpoint: a stored batch with no confirmation is refused, not valued on its estimate."""

    def test_old_probabilities_are_not_read_as_a_confirmation(self, legacy_client):
        stock = legacy_client.get("/batches").json()
        assert stock["batches"] == []
        assert [b["batch_id"] for b in stock["unconfirmed"]] == ["b_001", "b_002", "b_003", "b_900"]
        old = stock["unconfirmed"][-1]
        assert old["ai_stage"] == "fresh"
        assert old["ai_confidence"] == pytest.approx(0.62)
        assert old["confirmed_stage"] is None
        assert old["confirmed_at"] is None
        assert old["best_move"] is None
        assert old["loss_if_wait_1d_rwf"] is None
        # Nothing from them reaches the totals.
        assert stock["money_at_risk_tomorrow_rwf"] == 0.0
        assert stock["urgent_count"] == 0
        assert stock["urgent_value_rwf"] == 0.0

    def test_the_recommendation_endpoint_rejects_them(self, legacy_client):
        for batch_id in ("b_001", "b_002", "b_003", "b_900"):
            response = legacy_client.get(f"/batches/{batch_id}/recommendation")
            assert response.status_code == 422
            assert code(response) == "batch_unconfirmed"
            assert "confirm" in response.json()["detail"]["message"]

    def test_the_what_if_parameters_do_not_get_round_it(self, legacy_client):
        response = legacy_client.get(
            "/batches/b_900/recommendation", params={"processor_price_rwf_per_kg": 900, "sell_through_boost": 1.5}
        )
        assert response.status_code == 422
        assert code(response) == "batch_unconfirmed"

    def test_recording_an_action_on_them_is_rejected(self, legacy_client):
        response = legacy_client.post("/batches/b_900/act", json={"strategy": "full_price"})
        assert response.status_code == 422
        assert code(response) == "batch_unconfirmed"
        assert legacy_client.get("/impact").json()["session_ledger"] == []
        assert legacy_client.get("/impact").json()["totals"]["batches_handled"] == 0
        assert legacy_client.get("/batches/b_900").json()["handled"] is False

    def test_the_record_itself_can_still_be_read(self, legacy_client):
        response = legacy_client.get("/batches/b_900")
        assert response.status_code == 200
        body = response.json()
        assert body["ai_stage"] == "fresh"
        assert body["confirmed_stage"] is None
        assert body["best_move"] is None

    def test_a_confirmed_batch_is_valued_while_unconfirmed_ones_stay_out_of_the_totals(self, legacy_client):
        created = scanned(legacy_client, "fresh")
        stock = legacy_client.get("/batches").json()
        assert [b["batch_id"] for b in stock["batches"]] == [created["batch_id"]]
        # Money at risk is the confirmed batch's loss alone: none of the four old records adds to it.
        assert stock["money_at_risk_tomorrow_rwf"] == pytest.approx(created["loss_if_wait_1d_rwf"])
        assert stock["urgent_count"] == int(created["loss_if_wait_1d_rwf"] >= 1000)
        assert len(stock["unconfirmed"]) == 4
        assert all(b["best_move"] is None and b["loss_if_wait_1d_rwf"] is None for b in stock["unconfirmed"])


class TestTheSeedSaysWhatWasConfirmed:
    def test_the_committed_seed_states_a_confirmation_for_every_batch(self, client):
        seed = json.loads(SEED_PATH.read_text(encoding="utf-8"))
        stated = {entry["batch_id"]: entry for entry in seed["batches"]}
        for entry in stated.values():
            assert entry["source"] == "ai_scan"
            assert entry["confirmed_stage"] in ("fresh", "deteriorating", "severe")
        stock = client.get("/batches").json()
        assert stock["unconfirmed"] == []
        assert sorted(b["batch_id"] for b in stock["batches"]) == sorted(stated)
        for batch in stock["batches"]:
            assert batch["source"] == "ai_scan"
            assert batch["confirmed_stage"] == stated[batch["batch_id"]]["confirmed_stage"]
            assert batch["confirmed_at"] is not None
            # The estimate is kept as the seed states it, and read the same way a live scan is.
            assert batch["stage_probs"] == stated[batch["batch_id"]]["stage_probs"]
            assert batch["ai_confidence"] == max(stated[batch["batch_id"]]["stage_probs"].values())
            assert batch["best_move"] is not None

    def test_a_seed_entry_may_be_entered_by_hand(self, monkeypatch):
        seed = {
            "batches": [
                {
                    "batch_id": "h_001",
                    "qty_kg": 4.0,
                    "source": "manual",
                    "confirmed_stage": "deteriorating",
                    "mold_flag": False,
                }
            ]
        }
        monkeypatch.setattr("app.starter.load_seed", lambda: seed)
        connection = db.connect(Path(":memory:"), uri=db.in_memory_uri())
        db.migrate(connection)
        vendor, _token = auth.register_vendor(connection, "Test stall")
        repository.seed_demo_batches(
            connection,
            vendor.vendor_id,
            seed["batches"],
            human_check_below=0.6,
            min_margin=0.2,
            now=datetime.now(UTC),
        )
        (batch,) = Store(
            connection,
            vendor.vendor_id,
            human_check_below=0.6,
            scan_min_margin=0.2,
            example_price_rwf_per_kg=1000.0,
        ).list_sorted()
        assert batch.source == "manual"
        assert batch.confirmed_stage == "deteriorating"
        assert batch.stage_probs is None
        assert batch.ai_confidence is None

    @pytest.mark.parametrize(
        "entry",
        [
            # entered by hand, yet carrying a photo check's estimate
            {
                "batch_id": "x",
                "qty_kg": 4.0,
                "source": "manual",
                "confirmed_stage": "fresh",
                "stage_probs": {"fresh": 0.9, "deteriorating": 0.1, "severe": 0.0},
                "mold_flag": False,
            },
            # entered by hand, with no condition
            {"batch_id": "x", "qty_kg": 4.0, "source": "manual", "mold_flag": False},
            # a photo check with no probabilities
            {"batch_id": "x", "qty_kg": 4.0, "source": "ai_scan", "confirmed_stage": "fresh", "mold_flag": False},
        ],
    )
    def test_a_seed_entry_that_contradicts_itself_is_refused(self, entry):
        """A seed row cannot claim an estimate it does not have, or one it may not have.

        The schema now rejects the two impossible shapes at the database: a manual
        entry with no condition, and a photo check with no probabilities.
        """
        connection = db.connect(Path(":memory:"), uri=db.in_memory_uri())
        db.migrate(connection)
        vendor, _token = auth.register_vendor(connection, "Test stall")
        with pytest.raises(ValueError, match="needs|no photo check|a condition"):
            repository.seed_demo_batches(
                connection,
                vendor.vendor_id,
                [entry],
                human_check_below=0.6,
                min_margin=0.2,
                now=datetime.now(UTC),
            )


class TestTheWorkflowStillWorks:
    """Proof 8: photo -> estimate -> confirmation -> stock -> recommendation -> action -> ledger.

    The last two steps are the vendor recording what they did: one call marks the batch
    handled and appends the engine's estimate of that option to the session ledger. Nothing
    checks that it was carried out, and no sale is recorded.
    """

    def test_from_photo_to_ledger(self, client):
        # A plain image through the real model. The model is not under test here, only the plumbing.
        photo = io.BytesIO()
        Image.new("RGB", (96, 96), (190, 40, 30)).save(photo, format="JPEG")
        scan = client.post("/scan", files={"file": ("batch.jpg", photo.getvalue(), "image/jpeg")})
        assert scan.status_code == 200
        estimate = scan.json()

        refused = client.post("/batches", json={"stage_probs": estimate["stage_probs"], "qty_kg": 9})
        assert refused.status_code == 422
        assert code(refused) == "batch_unconfirmed"

        created = client.post(
            "/batches",
            json={
                "stage_probs": estimate["stage_probs"],
                "confirmed_stage": "deteriorating",
                "qty_kg": 9,
                "mold_flag": False,
            },
        )
        assert created.status_code == 201
        batch = created.json()
        # What is stored is exactly what the Scan screen showed.
        assert batch["ai_stage"] == estimate["top_stage"]
        assert batch["ai_confidence"] == estimate["confidence"]
        assert batch["needs_human_check"] == estimate["needs_human_check"]
        assert batch["stage_probs"] == estimate["stage_probs"]
        assert batch["confirmed_stage"] == "deteriorating"
        assert batch["best_move"] is not None

        listed = {b["batch_id"]: b for b in client.get("/batches").json()["batches"]}
        assert listed[batch["batch_id"]]["confirmed_stage"] == "deteriorating"

        same_by_hand = entered_by_hand(client, "deteriorating", qty=9)
        assert valued_as(client, batch["batch_id"]) == valued_as(client, same_by_hand["batch_id"])

        # The final step of the workflow: the vendor records one action. It is marked
        # handled and appended to the ledger as the engine's estimate, not as a sale.
        acted = client.post(f"/batches/{batch['batch_id']}/act", json={"strategy": "compost"})
        assert acted.status_code == 200
        assert acted.json()["net_value"] is not None
        impact = client.get("/impact").json()
        assert [entry["batch_id"] for entry in impact["session_ledger"]] == [batch["batch_id"]]
        assert [entry["strategy"] for entry in impact["session_ledger"]] == ["compost"]
        assert impact["totals"]["batches_handled"] == 1
        assert impact["totals"]["kg_handled"] == 9.0

    def test_manual_entry_still_flows_through_stock_and_the_ledger(self, client):
        batch = entered_by_hand(client, "deteriorating", qty=7)
        listed = {b["batch_id"]: b for b in client.get("/batches").json()["batches"]}
        assert listed[batch["batch_id"]]["source"] == "manual"
        assert listed[batch["batch_id"]]["best_move"] is not None
        recommendation = client.get(f"/batches/{batch['batch_id']}/recommendation")
        assert recommendation.status_code == 200
        acted = client.post(
            f"/batches/{batch['batch_id']}/act", json={"strategy": recommendation.json()["top"]["strategy"]}
        )
        assert acted.status_code == 200
        assert len(client.get("/impact").json()["session_ledger"]) == 1
