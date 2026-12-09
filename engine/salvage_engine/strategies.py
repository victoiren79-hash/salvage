"""What each strategy is worth for a given batch."""

from __future__ import annotations

from ._validation import non_negative
from .config import Assumptions
from .models import Batch
from .sellthrough import expected_price_factor, expected_rate
from .stages import advance, current_belief


def retail_value(batch: Batch, discount_pct: int, normal_price_rwf_per_kg: float, a: Assumptions) -> float:
    """Expected RWF from selling the batch at the stall at one constant discount.

    Rolls forward over the configured window. Each day a share of what is left
    sells, at a price that depends on how fresh the remainder still is, and then
    the remainder ages by one day. Whatever is left at the end is worth nothing.
    """
    unit_price = non_negative("normal_price_rwf_per_kg", normal_price_rwf_per_kg) * (1.0 - discount_pct / 100.0)
    sell_through = a.sell_through
    belief = current_belief(batch, a.stage_dynamics)
    remaining = 1.0
    revenue = 0.0
    for _ in range(a.retail.horizon_days):
        sold = remaining * expected_rate(belief, discount_pct, sell_through)
        revenue += batch.qty_kg * sold * unit_price * expected_price_factor(belief, sell_through)
        remaining -= sold
        belief = advance(belief, 1, a.stage_dynamics)
    return revenue
