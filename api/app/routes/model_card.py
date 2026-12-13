"""What the photo check can and cannot do, published where the app claims it.

The app tells a vendor that the photo check is a visual estimate, not a food-safety
assessment. That sentence needs to be backed by a number the vendor could check,
and by an honest statement of what the number means.

`GET /scan/model` serves three things, all read from files that already exist:

* the measured evaluation (`ml/artifacts/eval.json`), unaltered;
* the two abstention thresholds in force (`config/assumptions.json`);
* one sentence saying what the photo check is not.

Nothing here is typed by hand except the sentence. A test compares every figure to
the file it came from, so the endpoint cannot drift into advertising an accuracy
the measurement does not support. The endpoint is deliberately public: the accuracy
of a model that a vendor is being asked to trust is not a secret.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, Request

from ..config import Config
from ..errors import api_error
from ..schemas import ConfidenceTest, ModelCardOut, StagePerformance

router = APIRouter(tags=["scan"])

ARTIFACTS = Path(__file__).resolve().parents[3] / "ml" / "artifacts"

STATEMENT = (
    "The photo check is a visual estimate, not a food-safety assessment: it does not "
    "establish whether the produce is safe to eat, and it does not predict how long it "
    "will keep. It names a stage only when its confidence is high enough; otherwise it "
    "says it cannot assess the produce and asks you to decide. Either way, you confirm "
    "the condition of every batch before it enters stock."
)


@dataclass(frozen=True)
class ModelCard:
    """The measured performance of the shipped model, plus the rule for naming a stage."""

    evaluation: dict[str, Any]
    thresholds: dict[str, float]
    model_version: str


def load_evaluation(artifacts: Path = ARTIFACTS) -> dict[str, Any]:
    """The committed evaluation, or a 503 with a reason rather than a guess."""
    path = artifacts / "eval.json"
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise RuntimeError(f"the model's evaluation file is unreadable: {path}") from exc


def _confidence_test(evaluation: dict[str, Any], threshold: float) -> ConfidenceTest:
    """The row of the coverage curve for the threshold actually in force.

    The curve is measured at fixed cut-offs (0.4, 0.5, ...). A configured threshold
    that is not one of them has no measured row, and inventing one by interpolation
    would publish a number nobody measured. The nearest measured row is returned
    with its own threshold attached, so the caller can see which cut-off it is.
    """
    rows = evaluation.get("coverage_curve") or []
    if not rows:
        raise RuntimeError("the model's evaluation has no coverage curve")
    nearest = min(rows, key=lambda row: abs(float(row["threshold"]) - threshold))
    return ConfidenceTest(
        threshold=float(nearest["threshold"]),
        coverage=float(nearest["coverage"]),
        accuracy_on_covered=nearest.get("accuracy_on_covered"),
    )


def card_for(config: Config) -> ModelCard:
    scanning = config.assumptions.scan
    return ModelCard(
        evaluation=load_evaluation(),
        thresholds={
            "human_check_below_confidence": scanning.human_check_below_confidence,
            "min_margin": scanning.min_margin,
        },
        model_version="mobilenet_v3_small-tomato-v1",
    )


def config_for(request: Request) -> Config:
    return request.app.state.config


@router.get(
    "/scan/model",
    response_model=ModelCardOut,
    operation_id="get_model_card",
    summary=(
        "What the photo check can do, measured on held-out photographs: accuracy, per-stage "
        "recall, and the rule for naming a stage. Public, because the number backs a claim."
    ),
    responses={503: {"description": "The model's evaluation file is unreadable."}},
)
def get_model_card(config: Config = Depends(config_for)) -> ModelCardOut:
    try:
        card = card_for(config)
    except RuntimeError:
        api_error(
            503,
            "model_card_unavailable",
            "The photo check's measurements are not available on this deployment.",
        )
    evaluation = card.evaluation
    return ModelCardOut(
        model_version=card.model_version,
        test_images=evaluation["test_images"],
        accuracy=evaluation["accuracy"],
        per_class={
            stage: StagePerformance(
                support=stats["support"],
                precision=stats["precision"],
                recall=stats["recall"],
            )
            for stage, stats in evaluation["per_class"].items()
        },
        confidence_test=_confidence_test(evaluation, card.thresholds["human_check_below_confidence"]),
        thresholds=card.thresholds,
        statement=STATEMENT,
        split=evaluation.get("split", ""),
        note=evaluation.get("note", ""),
    )
