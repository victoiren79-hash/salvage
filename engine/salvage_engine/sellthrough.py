"""How much of a batch sells per day at the stall, and at what share of the normal price."""

from __future__ import annotations

from .config import SellThrough
from .models import STAGES, StageBelief


def daily_rate(stage: str, discount_pct: int, sell_through: SellThrough) -> float:
    """Share of the remaining kilograms that sells in one day, for a batch known to be in `stage`."""
    if stage not in sell_through.base_rate:
        raise ValueError(f"unknown stage {stage!r}")
    boosts = sell_through.discount_boost.get(stage)
    if boosts is None or discount_pct not in boosts:
        raise ValueError(f"no sell-through boost is configured for a {discount_pct}% discount on {stage}")
    return min(sell_through.rate_cap, sell_through.base_rate[stage] * boosts[discount_pct])


def expected_rate(belief: StageBelief, discount_pct: int, sell_through: SellThrough) -> float:
    """Share of the remaining kilograms that sells in one day, averaged over the belief."""
    return sum(belief[stage] * daily_rate(stage, discount_pct, sell_through) for stage in STAGES)


def expected_price_factor(belief: StageBelief, sell_through: SellThrough) -> float:
    """Share of the normal price that buyers pay, averaged over the belief."""
    return sum(belief[stage] * sell_through.price_factor[stage] for stage in STAGES)
