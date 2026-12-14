from __future__ import annotations

import json
from pathlib import Path

import pytest

from app.openapi_export import render_openapi

API_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = API_DIR.parent
FRONTEND_ORIGIN = "http://localhost:5173"


def error_code(response) -> str:
    return response.json()["detail"]["code"]


class TestHealthAndConfig:
    def test_health_reports_version_and_model_state(self, client):
        body = client.get("/health").json()
        assert body["status"] == "ok"
        # The ONNX model ships in ml/artifacts; without it the endpoint degrades to manual entry.
        assert body["model_loaded"] is True
        assert body["version"]

    def test_config_is_exactly_the_config_files(self, client):
        body = client.get("/config").json()
        for name in ("assumptions", "buyers", "prices"):
            on_disk = json.loads((REPO_ROOT / "config" / f"{name}.json").read_text(encoding="utf-8"))
            assert body[name] == on_disk

    def test_frontend_origin_is_allowed(self, client):
        response = client.get("/health", headers={"Origin": FRONTEND_ORIGIN})
        assert response.headers["access-control-allow-origin"] == FRONTEND_ORIGIN

    def test_unknown_origin_is_not_allowed(self, client):
        response = client.get("/health", headers={"Origin": "https://example.com"})
        assert "access-control-allow-origin" not in response.headers


class TestBatches:
    def test_seeded_stock_is_sorted_by_money_at_risk(self, client):
        body = client.get("/batches").json()
        assert body["sort"] == "Most money at risk from waiting one day, highest first"
        # The order is the money, not the batch number or the freshness label: the
        # 20 kg deteriorating batch loses more per day than the 30 kg fresh one.
        losses = [b["loss_if_wait_1d_rwf"] for b in body["batches"]]
        assert losses == sorted(losses, reverse=True)
        assert [b["batch_id"] for b in body["batches"]] == ["b_002", "b_001", "b_003"]
        assert body["money_at_risk_tomorrow_rwf"] == pytest.approx(sum(losses))
        assert all(b["best_move"] is not None for b in body["batches"])
        # Urgency is a money threshold, not a label.
        urgent = [b for b in body["batches"] if not b["handled"] and b["loss_if_wait_1d_rwf"] >= 1000]
        assert body["urgent_count"] == len(urgent)
        assert body["urgent_value_rwf"] == pytest.approx(sum(b["best_move"]["net_value"] for b in urgent))

    def test_create_from_scan_probabilities(self, client):
        response = client.post(
            "/batches",
            json={
                "stage_probs": {"fresh": 0.7, "deteriorating": 0.2, "severe": 0.1},
                "confirmed_stage": "fresh",
                "qty_kg": 12.5,
            },
        )
        assert response.status_code == 201
        body = response.json()
        assert body["batch_id"] == "b_004"
        assert body["confirmed_stage"] == "fresh"
        assert body["handled"] is False

    def test_a_tie_is_not_a_reading(self, client):
        """0.50 against 0.50 names no stage: an exact tie leads by nothing.

        The old rule broke a tie toward the worse stage and stored it as the AI's
        stage. That reads a coin toss as a finding, which is what put *Severely
        deteriorated, 44%* on a photo of fresh tomatoes. A tie is now stored as
        evidence (`stage_probs`, `ai_confidence`) with no stage named, and it is
        flagged for the vendor to decide.
        """
        response = client.post(
            "/batches",
            json={
                "stage_probs": {"fresh": 0.5, "deteriorating": 0.5, "severe": 0.0},
                "confirmed_stage": "fresh",
                "qty_kg": 5,
            },
        )
        assert response.status_code == 201
        body = response.json()
        assert body["ai_stage"] is None
        assert body["needs_human_check"] is True
        assert body["ai_confidence"] == pytest.approx(0.5)
        # The vendor's own confirmation is what the recommendation uses, and it is kept.
        assert body["confirmed_stage"] == "fresh"

    def test_a_clear_lead_is_stored_as_the_reading(self, client):
        response = client.post(
            "/batches",
            json={
                "stage_probs": {"fresh": 0.7, "deteriorating": 0.2, "severe": 0.1},
                "confirmed_stage": "fresh",
                "qty_kg": 5,
            },
        )
        body = response.json()
        assert body["ai_stage"] == "fresh"
        assert body["needs_human_check"] is False

    def test_manual_entry_records_no_photo_check(self, client):
        response = client.post("/batches", json={"stage_override": "severe", "qty_kg": 5, "mold_flag": True})
        assert response.status_code == 201
        body = response.json()
        # Nothing was estimated, so nothing is reported as if it had been.
        assert body["stage_probs"] is None
        assert body["ai_stage"] is None
        assert body["ai_confidence"] is None
        assert body["needs_human_check"] is None
        assert body["source"] == "manual"
        assert body["confirmed_stage"] == "severe"
        assert body["mold_flag"] is True

    @pytest.mark.parametrize(
        "payload",
        [
            {"qty_kg": 5},
            {
                "stage_probs": {"fresh": 1.0, "deteriorating": 0.0, "severe": 0.0},
                "stage_override": "fresh",
                "qty_kg": 5,
            },
            {"stage_override": "fresh", "qty_kg": 0},
            {"stage_override": "fresh", "qty_kg": -3},
            {"stage_probs": {"fresh": 0.9, "deteriorating": 0.9, "severe": 0.0}, "qty_kg": 5},
            {"stage_probs": {"fresh": 1.5, "deteriorating": 0.0, "severe": 0.0}, "qty_kg": 5},
            {"stage_override": "bruised", "qty_kg": 5},
            {"stage_override": "fresh", "confirmed_stage": "fresh", "qty_kg": 5},
            {
                "stage_probs": {"fresh": 0.7, "deteriorating": 0.2, "severe": 0.1},
                "confirmed_stage": "bruised",
                "qty_kg": 5,
            },
        ],
    )
    def test_invalid_batch_is_rejected_with_one_error_shape(self, client, payload):
        response = client.post("/batches", json=payload)
        assert response.status_code == 422
        detail = response.json()["detail"]
        assert detail["code"] == "invalid_request"
        assert detail["message"]

    def test_unknown_batch_is_404(self, client):
        response = client.get("/batches/b_999")
        assert response.status_code == 404
        assert error_code(response) == "batch_not_found"

    def test_unknown_route_keeps_the_error_shape(self, client):
        response = client.get("/nope")
        assert response.status_code == 404
        assert set(response.json()["detail"]) == {"code", "message"}


class TestActAndImpact:
    def test_act_marks_handled_and_appends_to_the_ledger(self, client):
        response = client.post("/batches/b_003/act", json={"strategy": "compost"})
        assert response.status_code == 200
        entry = response.json()
        assert entry["batch_id"] == "b_003"
        assert entry["strategy"] == "compost"
        assert entry["handled_at"]

        batches = {b["batch_id"]: b for b in client.get("/batches").json()["batches"]}
        assert batches["b_003"]["handled"] is True
        assert batches["b_003"]["handled_strategy"] == "compost"
        # handled batches sort after the open ones
        assert [b["batch_id"] for b in client.get("/batches").json()["batches"]][-1] == "b_003"

        impact = client.get("/impact").json()
        assert impact["simulated"] is True
        assert impact["session_ledger"] == [entry]
        assert impact["totals"]["batches_handled"] == 1
        assert impact["totals"]["kg_handled"] == 8.0
        # the chosen compost option's expected value is recorded
        assert impact["totals"]["expected_recovered_rwf"] == pytest.approx(entry["net_value"])

    def test_acting_twice_is_a_conflict(self, client):
        assert client.post("/batches/b_003/act", json={"strategy": "compost"}).status_code == 200
        again = client.post("/batches/b_003/act", json={"strategy": "compost"})
        assert again.status_code == 409
        assert error_code(again) == "batch_already_handled"

    def test_acting_on_an_unknown_batch_is_404(self, client):
        response = client.post("/batches/b_999/act", json={"strategy": "compost"})
        assert response.status_code == 404
        assert error_code(response) == "batch_not_found"

    def test_unknown_strategy_is_rejected(self, client):
        response = client.post("/batches/b_003/act", json={"strategy": "donate"})
        assert response.status_code == 422
        assert error_code(response) == "invalid_request"

    def test_each_app_starts_with_a_fresh_ledger(self, client):
        assert client.get("/impact").json()["session_ledger"] == []

    def test_demo_reset_restores_the_seed(self, client, demo_headers):
        client.post("/batches/b_003/act", json={"strategy": "compost"})
        client.post("/batches", json={"stage_override": "fresh", "qty_kg": 4})
        body = client.post("/demo/reset", headers=demo_headers).json()
        assert body["batches"] == 3
        assert client.get("/impact").json()["session_ledger"] == []
        stock = client.get("/batches").json()
        assert all(not b["handled"] for b in stock["batches"])
        assert stock["unconfirmed"] == []


class TestStubs:
    """Endpoints whose engines land later return 501 with the contract already fixed."""


    def test_scan_rejects_non_images(self, client):
        response = client.post("/scan", files={"file": ("notes.txt", b"hello", "text/plain")})
        assert response.status_code == 415
        assert error_code(response) == "unsupported_image_type"

    def test_scan_rejects_files_over_5_mb(self, client):
        big = b"\xff\xd8" + b"\x00" * (5 * 1024 * 1024)
        response = client.post("/scan", files={"file": ("big.jpg", big, "image/jpeg")})
        assert response.status_code == 413
        assert error_code(response) == "photo_too_large"

    def test_recommendation_is_live_for_every_seeded_batch(self, client):
        for batch_id in ("b_001", "b_002", "b_003"):
            response = client.get(f"/batches/{batch_id}/recommendation")
            assert response.status_code == 200
            body = response.json()
            assert body["top"]["allowed"] is True
            assert body["explanation"]
            assert len(body["options"]) >= 4
            assert set(body["cost_of_waiting"]) >= {"today", "wait_1d", "wait_2d"}
            # The seeded inventory carries no vendor price, so the figures are built on
            # the configured example price and say so. See tests/test_pricing.py for the
            # case where the vendor's own price is used.
            assert body["sale_price"]["source"] == "example"
            assert any("Example price" in tag for tag in body["tags"])
        assert client.get("/batches/b_999/recommendation").status_code == 404

    def test_recommendation_what_if_changes_the_answer(self, client):
        nominal = client.get("/batches/b_001/recommendation").json()
        cheap = client.get(
            "/batches/b_001/recommendation", params={"processor_price_rwf_per_kg": 200}
        ).json()
        assert cheap["top"]["net_value"] <= nominal["top"]["net_value"]

    def test_severe_batch_gets_compost_only(self, client):
        body = client.get("/batches/b_003/recommendation").json()
        assert body["top"]["strategy"] == "compost"
        assert all(not o["allowed"] for o in body["options"] if o["strategy"] != "compost")
        assert "Not suitable for food or feed" in body["explanation"]

    def test_recommendation_what_if_parameters_are_validated(self, client):
        response = client.get("/batches/b_001/recommendation", params={"sell_through_boost": -1})
        assert response.status_code == 422
        assert error_code(response) == "invalid_request"

    def test_simulate_runs_live_with_the_requested_size(self, client):
        response = client.post("/simulate", json={"n_runs": 40})
        assert response.status_code == 200
        body = response.json()
        assert body["simulated"] is True
        assert body["n_runs"] == 40
        assert body["summary"]["runs"] == 40
        assert len(body["timeline"]) == 14

    def test_simulate_overrides_are_validated(self, client):
        bad = client.post("/simulate", json={"n_runs": 0})
        assert bad.status_code == 422
        assert error_code(bad) == "invalid_request"
        assert client.post("/simulate", json={"shelf_life_speed": -1}).status_code == 422


class TestOpenApiContract:
    def test_committed_openapi_matches_the_app(self):
        committed = (API_DIR / "openapi.json").read_text(encoding="utf-8")
        assert render_openapi().replace("\r\n", "\n") == committed.replace("\r\n", "\n"), (
            "api/openapi.json is out of date. Run `python -m app.openapi_export` from api/ and commit it."
        )
