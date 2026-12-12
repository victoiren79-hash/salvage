"""What each strategy is worth for a given batch.

All values are `net_value = expected_revenue - costs`, computed in expectation
over the batch's stage belief, rolling the belief forward where the plan says
to (retail window, processor pickup lag).
"""

from __future__ import annotations

from ._validation import non_negative
from .config import Assumptions
from .models import Batch, Buyer, Strategy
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


def retail_options(batch: Batch, normal_price_rwf_per_kg: float, a: Assumptions) -> list[tuple[str, int, float]]:
    """Every retail strategy with its discount and value: full price first, then discounts."""
    return [
        (Strategy.retail(discount), discount, retail_value(batch, discount, normal_price_rwf_per_kg, a))
        for discount in (0, *a.retail.discounts_pct)
    ]


def buyer_by_type(buyers: tuple[Buyer, ...], kind: str) -> Buyer | None:
    """The first buyer of this kind. The seed has exactly one per kind."""
    return next((buyer for buyer in buyers if buyer.kind == kind), None)


def processor_value(batch: Batch, buyer: Buyer, normal_price_rwf_per_kg: float, a: Assumptions) -> float:
    """Expected RWF from selling the whole batch to a processor.

    A processor's offer is one flat price per kilogram for produce that is still
    acceptable when it inspects at pickup. `buyers.json` gives each buyer a single
    `price_rwf_per_kg`, the same way it does for the feed buyer, whose valuation
    already treats the price as flat.

    Two things follow, and they are the two the audit found wrong:

    * The stall's `price_factor` table does not apply. That table is the share of
      the normal price a *market customer* pays for soft produce; charging it to
      a processor's flat offer discounted the same deterioration twice, and
      valued a 640 RWF/kg offer at 326 RWF/kg for a batch the buyer had agreed to
      take.
    * The pickup lag still matters, but as *acceptance odds*, not as a second
      price cut: the buyer inspects at pickup and rejects a batch that has gone
      severely spoiled, so the expected revenue is `qty * price * P(not severe at
      pickup)`. A batch that is certain to survive the lag earns the full offer.

    The food-safety question -- is this batch already too spoiled to offer as
    food at all -- is the eligibility gate's job (`recommend._gate_reasons`),
    and it is kept separate from this price.
    """
    belief_at_pickup = advance(
        current_belief(batch, a.stage_dynamics), buyer.pickup_lag_days, a.stage_dynamics
    )
    # The share of the batch the buyer is expected to still accept at pickup: the
    # probability mass in the stages this buyer takes. Read from its own
    # `accepted_stages`, so a buyer that also takes severe produce is not penalised
    # for it and a stricter one is.
    acceptance = sum(belief_at_pickup[name] for name in buyer.accepted_stages)
    revenue = batch.qty_kg * buyer.price_rwf_per_kg * acceptance
    costs = buyer.transport_rwf + a.costs.handling_rwf_per_kg * batch.qty_kg
    return revenue - costs


def feed_value(batch: Batch, buyer: Buyer, a: Assumptions) -> float:
    """Expected RWF from selling the whole batch to an animal-feed buyer.

    Feed is valued on the whole batch at the buyer's flat price: deterioration
    within the accepted range does not change what a feed buyer pays.
    """
    return batch.qty_kg * buyer.price_rwf_per_kg - buyer.transport_rwf


def compost_value(batch: Batch, a: Assumptions) -> float:
    """The value of composting: the disposal cost it avoids. The compost credit itself is 0."""
    return batch.qty_kg * a.compost.avoided_disposal_rwf_per_kg
