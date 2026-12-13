"""Pydantic schemas for the Salvage API: the contract in api/openapi.json.

Numbers follow the build plan's section 6. Fields that depend on the engine's
`recommend()` (Dec 10) are nullable today and become populated once it is
wired; the shape does not change.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, model_validator
from pydantic_core import PydanticCustomError

StageName = Literal["fresh", "deteriorating", "severe"]

BatchSource = Literal["ai_scan", "manual"]
"""Where a batch's condition came from: a photo check the vendor then confirmed, or the vendor's own entry."""

StrategyId = Literal[
    "full_price", "discount_10", "discount_20", "discount_30", "processor", "feed", "compost"
]


class VendorIn(BaseModel):
    """Register a vendor. The name is for display; the token is what authenticates."""

    name: str = Field(min_length=1, max_length=120, description="Display name, e.g. 'Mukamana stall'.")


class VendorOut(BaseModel):
    vendor_id: str
    name: str
    token: str = Field(
        description=(
            "Bearer token, shown once. Store it on the device: only its hash is kept, "
            "so it cannot be recovered if lost."
        )
    )


class HealthOut(BaseModel):
    """Readiness, not just liveness: does the model load, and can the database answer."""

    status: Literal["ok"] = "ok"
    version: str
    model_loaded: bool
    storage_ready: bool = Field(
        description="False when the database cannot answer a query, even if the process is up."
    )


class StageProbs(BaseModel):
    """Probability that a batch is in each stage. Sums to 1 (within 0.01)."""

    fresh: float = Field(ge=0, le=1)
    deteriorating: float = Field(ge=0, le=1)
    severe: float = Field(ge=0, le=1)

    @model_validator(mode="after")
    def _sums_to_one(self) -> StageProbs:
        total = self.fresh + self.deteriorating + self.severe
        if abs(total - 1.0) > 0.01:
            raise ValueError(f"stage probabilities must sum to 1, got {total:.3f}")
        return self


class ScanOut(BaseModel):
    """What the photo check saw. A belief over stages, and a reading only when it can defend one."""

    stage_probs: StageProbs
    top_stage: StageName | None = Field(
        description=(
            "The stage the photo check names, or null when it cannot assess the produce "
            "confidently. Null is not an error: the vendor chooses the condition either way, "
            "and the screen says 'Unable to assess confidently' rather than guessing."
        )
    )
    reading: Literal["reading", "inconclusive"] = Field(
        description=(
            "'reading': the model is confident and one stage clearly leads, so `top_stage` is "
            "named (still an estimate). 'inconclusive': no stage is named, `top_stage` is null, "
            "and the vendor must decide from looking at the produce."
        )
    )
    confidence: float = Field(
        description=(
            "Probability of the most likely stage, 0 to 1. Reported with an inconclusive "
            "reading too, where it explains why no reading was given; it is never shown as "
            "the confidence of a named stage."
        )
    )
    needs_human_check: bool = Field(
        description=(
            "True when the photo check cannot name a stage confidently: either the top "
            "probability is below the configured threshold or it does not lead the runner-up "
            "by the configured margin. Never a guess."
        )
    )
    note: str = Field(description="One-line observation, in the vendor's words.")
    model_version: str | None = None


class BatchIn(BaseModel):
    """Add a batch to stock: from a photo check plus the vendor's confirmation, or from the vendor's own choice.

    The photo check's estimate and the vendor's confirmation are two fields, and
    neither is ever filled in from the other.
    """

    stage_probs: StageProbs | None = Field(
        default=None,
        description=(
            "The photo check's estimate, as POST /scan returned it. The estimate alone: "
            "it enters stock only together with confirmed_stage."
        ),
    )
    stage_override: StageName | None = Field(
        default=None,
        description="Manual entry, when there was no photo check: the vendor's own stage choice.",
    )
    confirmed_stage: StageName | None = Field(
        default=None,
        description=(
            "The condition the vendor explicitly confirmed after looking at the produce "
            "and at the photo check's estimate. Required with stage_probs. The engine is "
            "given this stage, never the estimate."
        ),
    )
    qty_kg: float = Field(gt=0, le=10000, description="Quantity in kilograms.")
    mold_flag: bool = Field(default=False, description="Visible mold on any fruit.")
    photo_thumb: str | None = Field(
        default=None,
        max_length=8_000_000,
        description=(
            "Optional JPEG data URL of the batch. The server decodes it with the same "
            "limits as the photo check, re-encodes a 256px thumbnail (dropping EXIF), "
            "stores only that, and never returns the bytes here: see `has_photo`."
        ),
    )

    @model_validator(mode="after")
    def _exactly_one_stage_source(self) -> BatchIn:
        if (self.stage_probs is None) == (self.stage_override is None):
            raise ValueError("provide exactly one of stage_probs or stage_override")
        return self

    @model_validator(mode="after")
    def _photo_check_needs_confirmation(self) -> BatchIn:
        if self.stage_probs is not None and self.confirmed_stage is None:
            raise PydanticCustomError(
                "batch_unconfirmed",
                "confirm the condition: a batch from the photo check needs confirmed_stage, "
                "the condition the vendor chose",
            )
        if self.stage_override is not None and self.confirmed_stage is not None:
            raise ValueError("confirmed_stage goes with stage_probs; a manual entry needs none")
        return self


class OptionOut(BaseModel):
    strategy: StrategyId
    label: str = Field(description="Display name, e.g. 'Discount 20% and sell'.")
    net_value: float = Field(description="Expected net value in RWF. May be 0 for compost.")
    allowed: bool
    reason: str | None = Field(
        default=None,
        description="Why the option is not allowed, or a caveat worth showing when it is.",
    )
    buyer_id: str | None = None


class BatchOut(BaseModel):
    batch_id: str
    qty_kg: float
    source: BatchSource = Field(
        description=(
            "'ai_scan': a photo check, then the vendor confirmed a condition. "
            "'manual': the vendor entered the condition; there was no photo check."
        ),
    )
    confirmed_stage: StageName | None = Field(
        description=(
            "The condition the vendor confirmed. Every recommendation uses this one. "
            "Null when it was never confirmed: such a batch is listed under `unconfirmed` "
            "and gets no recommendation and no value."
        ),
    )
    confirmed_at: datetime | None = Field(description="When the vendor confirmed the condition.")
    stage_probs: StageProbs | None = Field(
        default=None,
        description="The photo check's probabilities, kept as they were. Null for a manual entry.",
    )
    ai_stage: StageName | None = Field(
        default=None, description="The stage the photo check named. Null for a manual entry."
    )
    ai_confidence: float | None = Field(
        default=None,
        description=(
            "The photo check's confidence in ai_stage, 0 to 1. Null for a manual entry: "
            "no estimate was made, so none is recorded."
        ),
    )
    needs_human_check: bool | None = Field(
        default=None,
        description=(
            "True when the photo check's confidence was below the configured threshold. "
            "Null for a manual entry."
        ),
    )
    mold_flag: bool
    days_since_scan: int
    handled: bool
    handled_strategy: StrategyId | None = None
    is_demo: bool = Field(
        default=False,
        description="Seeded sample inventory: not the vendor's own produce. Removable via POST /demo/reset.",
    )
    has_photo: bool = Field(
        default=False,
        description=(
            "True when a thumbnail is stored for this batch. Fetch it with "
            "GET /batches/{batch_id}/photo, which is scoped to the same vendor. The "
            "bytes are not inlined in this response."
        ),
    )
    best_move: OptionOut | None = Field(
        default=None,
        description=(
            "The engine's recommendation for the confirmed condition. "
            "Null when the condition was never confirmed."
        ),
    )
    loss_if_wait_1d_rwf: float | None = Field(
        default=None,
        description=(
            "Expected value lost by waiting one day. Null when the condition was never confirmed."
        ),
    )


class BatchListOut(BaseModel):
    """Batches sorted by urgency, most urgent first. Every one has a vendor-confirmed condition."""

    batches: list[BatchOut]
    unconfirmed: list[BatchOut] = Field(
        default_factory=list,
        description=(
            "Scanned batches whose condition nobody confirmed. They hold the photo check's "
            "estimate and nothing else: no recommendation, no value at risk, not in any total. "
            "Only records written before confirmation was required can be here."
        ),
    )
    money_at_risk_tomorrow_rwf: float | None = Field(
        default=None,
        description="Sum over unhandled batches of what waiting one day loses.",
    )
    sort: str = Field(description="What the order means, shown to the vendor as-is.")
    urgent_count: int = Field(
        default=0,
        description="Open batches whose best value falls by at least the urgent threshold when waiting a day.",
    )
    urgent_value_rwf: float = Field(
        default=0.0, description="Total expected value of acting now on those urgent batches."
    )


class CostOfWaitingOut(BaseModel):
    today: float
    wait_1d: float
    wait_2d: float
    best_strategy: dict[Literal["today", "wait_1d", "wait_2d"], StrategyId] | None = None


class BreakevenOut(BaseModel):
    parameter: str
    current: float
    flip_at: float
    sentence: str


class RecommendationOut(BaseModel):
    batch_id: str
    top: OptionOut
    explanation: str
    options: list[OptionOut]
    cost_of_waiting: CostOfWaitingOut
    breakeven: BreakevenOut | None
    assumptions_used: dict[str, float | int | str | None]
    tags: list[str]


class WhatIf(BaseModel):
    """The two parameters the Recommendation screen's sliders change.

    They are part of the *decision*, not a display detail: the screen shows the
    recommendation computed at these values, so the action recorded against it
    must be valued at the same values. `None` means the configured nominal value.
    """

    processor_price_rwf_per_kg: float | None = Field(
        default=None, ge=0, le=100000, description="Override the price of every processor buyer."
    )
    sell_through_boost: float | None = Field(
        default=None, gt=0, le=5, description="Multiply the sell-through boost of every discount."
    )

    def is_nominal(self) -> bool:
        return self.processor_price_rwf_per_kg is None and self.sell_through_boost is None


class ActIn(BaseModel):
    """Record what the vendor did.

    The what-if parameters the screen was showing travel with the action, so the
    value recorded is the value the vendor saw. `expected_net_value` is the figure
    the screen displayed: if the server's recomputation at those parameters
    disagrees, the action is refused with `recommendation_changed` rather than
    recording a number the vendor never saw.
    """

    strategy: StrategyId
    processor_price_rwf_per_kg: float | None = Field(
        default=None, ge=0, le=100000, description="The processor price the vendor was shown."
    )
    sell_through_boost: float | None = Field(
        default=None, gt=0, le=5, description="The discount-boost multiplier the vendor was shown."
    )
    expected_net_value: float | None = Field(
        default=None,
        description=(
            "The expected value the screen displayed for this option. When given, the server "
            "refuses the action if its own recomputation differs, so a stale screen cannot "
            "record a figure the vendor did not see."
        ),
    )

    def what_if(self) -> WhatIf:
        return WhatIf(
            processor_price_rwf_per_kg=self.processor_price_rwf_per_kg,
            sell_through_boost=self.sell_through_boost,
        )


class ActOut(BaseModel):
    batch_id: str
    strategy: StrategyId
    label: str | None = None
    net_value: float | None = Field(
        default=None,
        description=(
            "Expected net value of the chosen option in RWF, computed at the assumptions "
            "recorded beside it. This is the figure the vendor saw when they acted."
        ),
    )
    qty_kg: float | None = Field(
        default=None,
        description=(
            "The batch's weight when the action was recorded. Stored with the action so a "
            "later correction to the batch cannot restate what this figure was computed for. "
            "Null only for actions recorded before schema v3."
        ),
    )
    handled_at: datetime
    assumptions_used: dict[str, float | int | str | None] = Field(
        default_factory=dict,
        description=(
            "The economic parameters this action was valued at. `what_if` is true when they "
            "differ from the configured nominal values, so the ledger never hides that an "
            "action was recorded against a hypothetical price."
        ),
    )
    what_if: bool = Field(
        default=False, description="True when the action was recorded at non-nominal parameters."
    )


class BatchUpdateIn(BaseModel):
    """Correct a batch's quantity or confirmed condition.

    Only the fields the vendor can be wrong about. The photo check's estimate is
    evidence and is never edited; the correction is recorded beside it. Both
    fields are optional, but at least one must be present.
    """

    qty_kg: float | None = Field(default=None, gt=0, le=10000, description="Corrected weight.")
    confirmed_stage: StageName | None = Field(
        default=None, description="Corrected condition. The estimate stays as it was recorded."
    )

    @model_validator(mode="after")
    def _something_to_change(self) -> BatchUpdateIn:
        if self.qty_kg is None and self.confirmed_stage is None:
            raise ValueError("give qty_kg or confirmed_stage to change")
        return self


class BatchEventOut(BaseModel):
    """One thing that happened to a batch, in order.

    Corrections append a `batch_corrected` event carrying what changed and why;
    the previous value is in the event, so the history reads without diffing
    snapshots. An action is never deleted: a corrected action appends a reversal.
    """

    at: datetime
    kind: Literal[
        "created", "confirmed", "corrected", "removed", "action_recorded", "action_reversed"
    ]
    detail: dict[str, Any] = Field(default_factory=dict)


class BatchHistoryOut(BaseModel):
    batch_id: str
    events: list[BatchEventOut]


class ImpactTotals(BaseModel):
    batches_handled: int
    kg_handled: float = Field(
        description=(
            "Kilograms covered by the recorded actions, using the quantity each action was "
            "recorded at. A later correction to the batch does not change it."
        )
    )
    expected_recovered_rwf: float | None = Field(
        default=None, description="Sum of the chosen options' expected net values."
    )
    actions_without_recorded_quantity: int = Field(
        default=0,
        description=(
            "Actions recorded before their quantity was stored (schema v3). They are counted "
            "here rather than added to `kg_handled` from today's weight, which is not what "
            "they were valued at."
        ),
    )


class ImpactOut(BaseModel):
    simulated: Literal[True] = True
    headline: dict[str, Any] | None = Field(
        default=None,
        description="The committed simulation headline (sim/out). Null until the simulation lands.",
    )
    totals: ImpactTotals
    session_ledger: list[ActOut]


class SimulateIn(BaseModel):
    """What-if overrides for the simulation. Defaults are the committed assumptions."""

    shelf_life_speed: float = Field(
        default=1.0, gt=0, le=5, description="Multiplies the daily chance of moving a stage."
    )
    discount_boost: float = Field(
        default=1.0, gt=0, le=5, description="Multiplies the sell-through boost of every discount."
    )
    processor_price_rwf_per_kg: float | None = Field(default=None, ge=0, le=100000)
    n_runs: int = Field(
        default=200,
        ge=1,
        le=400,
        description=(
            "How many vendor-days to simulate. Capped at 400 (app.throttle.MAX_N_RUNS): one run "
            "already costs seconds of a core, and /simulate needs no credential."
        ),
    )


class SimulateOut(BaseModel):
    """Simulation result. The summary and timeline shapes are finalised with the simulation."""

    simulated: Literal[True] = True
    n_runs: int
    summary: dict[str, Any]
    timeline: list[dict[str, Any]]


class ConfigOut(BaseModel):
    """The exact config files the engine uses, unmodified."""

    assumptions: dict[str, Any]
    buyers: dict[str, Any]
    prices: dict[str, Any]


class DemoResetOut(BaseModel):
    batches: int = Field(description="Number of seeded batches after the reset.")


class ErrorDetail(BaseModel):
    code: str = Field(
        description=(
            "Machine-readable code: not_implemented, batch_not_found, batch_already_handled, "
            "batch_unconfirmed, invalid_request, model_unavailable, photo_unreadable, "
            "photo_too_large, unsupported_image_type, rate_limited, request_too_large."
        )
    )
    message: str


class ErrorOut(BaseModel):
    detail: ErrorDetail


class StagePerformance(BaseModel):
    """One stage's measured performance on the held-out photographs."""

    support: int = Field(description="Photographs of this stage in the held-out batch.")
    precision: float = Field(description="Share of this stage's predictions that were right.")
    recall: float = Field(description="Share of this stage's photographs that were recognised.")


class ConfidenceTest(BaseModel):
    """What the configured abstention threshold buys, as measured.

    The figures are the nearest measured cut-off in `ml/artifacts/eval.json`, not an
    interpolation: `threshold` is the cut-off they were measured at.
    """

    threshold: float = Field(description="The measured cut-off these figures are for.")
    coverage: float = Field(description="Share of photographs the check names a stage for.")
    accuracy_on_covered: float | None = Field(
        default=None, description="Accuracy among the photographs it does name a stage for."
    )


class ModelCardOut(BaseModel):
    """What the photo check can do, and what it is not. Every figure is a measurement."""

    model_version: str
    test_images: int = Field(description="Held-out photographs the measurement was taken on.")
    accuracy: float = Field(description="Share of held-out photographs read correctly, all stages.")
    per_class: dict[str, StagePerformance]
    confidence_test: ConfidenceTest
    thresholds: dict[str, float] = Field(
        description="The two abstention tests in force: the top probability and the lead over the runner-up."
    )
    statement: str = Field(description="What the photo check is not, in the vendor's words.")
    split: str = Field(description="Which photographs were held out, in the evaluation's own words.")
    note: str = Field(default="", description="The evaluation's own caveat about how to read the numbers.")
