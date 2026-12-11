"""Value types shared by every part of the engine.

Pure data and validation only: no I/O and no web or ML imports, so the API and
the simulator can both depend on the same definitions.
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from dataclasses import dataclass
from typing import TYPE_CHECKING

from ._validation import count, non_negative, number, text

if TYPE_CHECKING:
    from .config import Assumptions

STAGES: tuple[str, ...] = ("fresh", "deteriorating", "severe")
"""Stage names, best to worst. Vectors and matrices follow this order."""

SUM_TOLERANCE = 1e-6
"""How far the three stage probabilities may be from summing to 1."""

BUYER_TYPES: tuple[str, ...] = ("processor", "feed", "compost")


def stage(value: object) -> str:
    """A valid stage name, or `ValueError`."""
    if value not in STAGES:
        raise ValueError(f"unknown stage {value!r}; expected one of {', '.join(STAGES)}")
    return str(value)


class ConfigError(ValueError):
    """A configuration file is malformed or internally inconsistent."""


@dataclass(frozen=True, slots=True)
class StageBelief:
    """Probability that a batch is in each stage. The three values sum to 1."""

    fresh: float
    deteriorating: float
    severe: float

    def __post_init__(self) -> None:
        for name in STAGES:
            object.__setattr__(self, name, number(name, getattr(self, name)))
            if not 0.0 <= self[name] <= 1.0:
                raise ValueError(f"{name} must be a probability between 0 and 1, got {self[name]!r}")
        total = self.fresh + self.deteriorating + self.severe
        if abs(total - 1.0) > SUM_TOLERANCE:
            raise ValueError(f"stage probabilities must sum to 1, got {total!r}")

    @classmethod
    def create(
        cls, fresh: float, deteriorating: float, severe: float, *, tolerance: float = 0.01
    ) -> StageBelief:
        """Build a belief from values that may be rounded, rescaling them to sum to 1."""
        values = [number(name, value) for name, value in zip(STAGES, (fresh, deteriorating, severe), strict=True)]
        if any(value < 0.0 or value > 1.0 for value in values):
            raise ValueError(f"stage probabilities must each be between 0 and 1, got {values!r}")
        total = math.fsum(values)
        if total <= 0.0 or abs(total - 1.0) > tolerance:
            raise ValueError(f"stage probabilities must sum to 1, got {total!r}")
        return cls(*(value / total for value in values))

    @classmethod
    def from_mapping(cls, values: Mapping[str, float], *, tolerance: float = 0.01) -> StageBelief:
        """Build a belief from ``{stage: probability}``."""
        missing = [name for name in STAGES if name not in values]
        if missing:
            raise ValueError(f"missing stage probabilities: {', '.join(missing)}")
        return cls.create(*(values[name] for name in STAGES), tolerance=tolerance)

    @classmethod
    def one_hot(cls, stage_name: str) -> StageBelief:
        """Certainty about one stage, for example after the vendor's manual override."""
        stage(stage_name)
        return cls(*(1.0 if name == stage_name else 0.0 for name in STAGES))

    @property
    def p_severe(self) -> float:
        return self.severe

    @property
    def top(self) -> str:
        """Most likely stage. Ties go to the worse stage, the cautious reading."""
        best = STAGES[0]
        for name in STAGES[1:]:
            if self[name] >= self[best]:
                best = name
        return best

    def __getitem__(self, stage_name: str) -> float:
        stage(stage_name)
        if stage_name == "fresh":
            return self.fresh
        if stage_name == "deteriorating":
            return self.deteriorating
        return self.severe

    def as_dict(self) -> dict[str, float]:
        return {name: self[name] for name in STAGES}


@dataclass(frozen=True, slots=True)
class Batch:
    """One lot of produce the vendor is deciding about."""

    qty_kg: float
    stage_belief: StageBelief
    mold_flag: bool = False
    days_since_scan: int = 0
    batch_id: str | None = None

    def __post_init__(self) -> None:
        object.__setattr__(self, "qty_kg", number("qty_kg", self.qty_kg))
        if self.qty_kg <= 0.0:
            raise ValueError(f"qty_kg must be greater than 0, got {self.qty_kg!r}")
        if not isinstance(self.stage_belief, StageBelief):
            raise TypeError("stage_belief must be a StageBelief")
        if not isinstance(self.mold_flag, bool):
            raise TypeError("mold_flag must be a bool")
        object.__setattr__(self, "days_since_scan", count("days_since_scan", self.days_since_scan))


@dataclass(frozen=True, slots=True)
class Buyer:
    """A business that could take a batch off the vendor's hands."""

    buyer_id: str
    kind: str
    name: str
    price_rwf_per_kg: float
    min_kg: float
    accepted_stages: frozenset[str]
    transport_rwf: float = 0.0
    pickup_lag_days: int = 0

    def __post_init__(self) -> None:
        text("buyer_id", self.buyer_id)
        text("name", self.name)
        if self.kind not in BUYER_TYPES:
            raise ValueError(
                f"buyer {self.buyer_id!r} has unknown type {self.kind!r}; "
                f"expected one of {', '.join(BUYER_TYPES)}"
            )
        stages = frozenset(stage(name) for name in self.accepted_stages)
        if not stages:
            raise ValueError(f"buyer {self.buyer_id!r} accepts no stage")
        if self.kind in ("processor", "feed") and "severe" in stages:
            raise ValueError(f"buyer {self.buyer_id!r} takes food or feed, so it cannot accept severe produce")
        object.__setattr__(self, "accepted_stages", stages)
        object.__setattr__(self, "price_rwf_per_kg", non_negative("price_rwf_per_kg", self.price_rwf_per_kg))
        object.__setattr__(self, "min_kg", non_negative("min_kg", self.min_kg))
        object.__setattr__(self, "transport_rwf", non_negative("transport_rwf", self.transport_rwf))
        object.__setattr__(self, "pickup_lag_days", count("pickup_lag_days", self.pickup_lag_days))


class Strategy:
    """Identifiers of the options the engine evaluates.

    Discount levels are not fixed here: they come from the configuration, and
    each becomes ``discount_<percent>``. Selling at full price is a discount of 0.
    """

    FULL_PRICE = "full_price"
    PROCESSOR = "processor"
    FEED = "feed"
    COMPOST = "compost"

    @staticmethod
    def retail(discount_pct: int) -> str:
        """The strategy that sells at the stall with this discount."""
        return Strategy.FULL_PRICE if discount_pct == 0 else f"discount_{discount_pct}"

    @staticmethod
    def discount_pct(strategy: str) -> int | None:
        """The discount behind a retail strategy, or None for the other strategies."""
        if strategy == Strategy.FULL_PRICE:
            return 0
        if strategy.startswith("discount_"):
            try:
                return int(strategy.removeprefix("discount_"))
            except ValueError:
                return None
        return None

    @staticmethod
    def is_retail(strategy: str) -> bool:
        return Strategy.discount_pct(strategy) is not None


@dataclass(frozen=True, slots=True)
class Context:
    """Everything the engine needs besides the batch itself."""

    normal_price_rwf_per_kg: float
    buyers: tuple[Buyer, ...]
    assumptions: Assumptions

    def __post_init__(self) -> None:
        object.__setattr__(
            self,
            "normal_price_rwf_per_kg",
            non_negative("normal_price_rwf_per_kg", self.normal_price_rwf_per_kg),
        )
        object.__setattr__(self, "buyers", tuple(self.buyers))


@dataclass(frozen=True, slots=True)
class Option:
    """One strategy, valued for one batch."""

    strategy: str
    net_value: float
    allowed: bool
    label: str = ""
    """Display name, e.g. "Discount 20% and sell"."""
    reason: str | None = None
    """Why the option is not allowed, or a caveat worth showing when it is."""
    buyer_id: str | None = None
    assumptions_used: Mapping[str, object] | None = None
    """The exact config values behind this option's number, for the assumptions sheet."""


@dataclass(frozen=True, slots=True)
class WaitPoint:
    """The best option if the vendor starts acting `days` from now."""

    days: int
    best_value: float
    best_strategy: str


@dataclass(frozen=True, slots=True)
class CostOfWaiting:
    """Best value today and after waiting, at one constant set of assumptions."""

    points: tuple[WaitPoint, ...]


@dataclass(frozen=True, slots=True)
class Breakeven:
    """Where the ranking between the top option and the runner-up flips."""

    parameter: str
    current: float
    flip_at: float
    sentence: str


@dataclass(frozen=True, slots=True)
class Recommendation:
    """The engine's answer for one batch."""

    top: Option
    options: tuple[Option, ...]
    explanation: str
    cost_of_waiting: CostOfWaiting
    breakeven: Breakeven | None
    assumptions_used: Mapping[str, float | int | str]
