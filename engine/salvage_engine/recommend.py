"""The decision core: evaluate every strategy, gate unsafe ones, rank, explain.

`recommend` is the only entry point the API and the simulator call, so the
numbers on screen are the numbers the simulation used.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from types import MappingProxyType

from .config import Assumptions
from .explain import breakeven_sentence, recommendation_sentence
from .models import (
    Batch,
    Breakeven,
    Buyer,
    Context,
    CostOfWaiting,
    Option,
    Recommendation,
    StageBelief,
    Strategy,
    WaitPoint,
)
from .stages import advance, current_belief
from .strategies import compost_value, feed_value, processor_value, retail_options, retail_value

WAIT_POINTS = (1, 2)
"""The cost-of-waiting horizons: what acting tomorrow or the day after is worth."""

BISECT_ITERATIONS = 20


@dataclass(frozen=True)
class _Ranked:
    options: tuple[Option, ...]
    top: Option | None
    runner_up: Option | None
    severe_only: bool


def _buyer_of(context: Context, kind: str) -> Buyer | None:
    return next((buyer for buyer in context.buyers if buyer.kind == kind), None)


def _gate_reasons(
    batch: Batch, belief: StageBelief, buyer: Buyer, a: Assumptions
) -> tuple[bool, str | None]:
    """The safety and eligibility gates for a buyer. Returns (allowed, reason).

    Two different questions, kept apart:

    * **Eligibility** -- does this buyer take produce in this condition at all?
      Answered on `belief.top`, the condition we believe the batch is in now.
      `buyers.json` says the processor takes `fresh` and `deteriorating`; a batch
      confirmed deteriorating passes. The audit found the opposite: the gate
      aged the belief by the pickup lag and then compared *that* against the
      severe limit, so a confirmed-deteriorating batch read 40% severe after one
      day and was refused at every quantity -- the configured offer was
      unreachable for exactly the produce class it was written for.
    * **Safety** -- has this batch already gone too far to be offered as food?
      Also answered on the condition now, not a forecast of it. A batch that is
      deteriorating today is still food today; offering it and letting the
      processor inspect at pickup is what the offer means, and `processor_value`
      prices the chance the batch spoils before then.

    The mold check comes first for feed: it is the most actionable rejection.
    """
    if buyer.kind == "feed" and batch.mold_flag:
        return False, "Visible mold rules out animal feed."
    if belief.top not in buyer.accepted_stages:
        accepted = " or ".join(sorted(buyer.accepted_stages))
        return False, (
            f"{buyer.kind.capitalize()} buyers take {accepted} produce, "
            f"and this batch reads as {belief.top}."
        )
    if buyer.kind == "processor":
        gate = a.gates.processor_max_p_severe
        if (p_severe := belief["severe"]) >= gate:
            return False, (
                f"Too much of this batch is severely spoiled to offer as food "
                f"({p_severe:.0%} vs a {gate:.0%} limit)."
            )
    if buyer.kind == "feed":
        gate = a.gates.feed_max_p_severe
        if (p_severe := belief["severe"]) >= gate:
            return False, "Needs more certainty that fruit is not severely spoiled."
    if batch.qty_kg < buyer.min_kg:
        return False, f"A {buyer.kind} collection needs at least {buyer.min_kg:.0f} kg."
    return True, None


def _retail_assumptions(discount: int, a: Assumptions) -> dict[str, object]:
    return {
        "discount_pct": discount,
        "horizon_days": a.retail.horizon_days,
        "sell_through_boost": {
            stage: a.sell_through.boost(stage, discount) for stage in ("fresh", "deteriorating", "severe")
        },
    }


def evaluate(batch: Batch, context: Context) -> _Ranked:
    a = context.assumptions
    belief = current_belief(batch, a.stage_dynamics)
    severe_only = belief["severe"] >= a.gates.severe_only_compost_p_severe

    options: list[Option] = []

    for strategy, discount, value in retail_options(batch, context.normal_price_rwf_per_kg, a):
        allowed = not severe_only
        reason = "Not suitable for food or feed." if severe_only else None
        if allowed and discount == 0 and belief.top != "fresh":
            reason = "Risky: sell-through drops as it softens."
        options.append(
            Option(
                strategy=strategy,
                label="Sell at full price" if discount == 0 else f"Discount {discount}% and sell",
                net_value=value,
                allowed=allowed,
                reason=reason,
                assumptions_used=_retail_assumptions(discount, a),
            )
        )

    for kind, value_of in (("processor", _processor_option), ("feed", _feed_option)):
        buyer = _buyer_of(context, kind)
        if buyer is None:
            continue
        allowed, reason = _gate_reasons(batch, belief, buyer, a)
        if severe_only:
            allowed, reason = False, "Not suitable for food or feed."
        options.append(value_of(batch, buyer, context, allowed, reason))

    compost = _buyer_of(context, "compost")
    options.append(
        Option(
            strategy=Strategy.COMPOST,
            label="Compost",
            net_value=compost_value(batch, a),
            allowed=True,
            buyer_id=compost.buyer_id if compost else None,
            assumptions_used={
                "avoided_disposal_rwf_per_kg": a.compost.avoided_disposal_rwf_per_kg,
            },
        )
    )

    ranked = sorted(options, key=lambda option: (-option.net_value, option.strategy))
    allowed_options = [option for option in ranked if option.allowed]
    return _Ranked(
        options=tuple(ranked),
        top=allowed_options[0] if allowed_options else None,
        runner_up=allowed_options[1] if len(allowed_options) > 1 else None,
        severe_only=severe_only,
    )


def _processor_option(batch: Batch, buyer: Buyer, context: Context, allowed: bool, reason: str | None) -> Option:
    a = context.assumptions
    return Option(
        strategy=Strategy.PROCESSOR,
        label="Sell to the processor",
        net_value=processor_value(batch, buyer, context.normal_price_rwf_per_kg, a) if allowed else 0.0,
        allowed=allowed,
        reason=reason,
        buyer_id=buyer.buyer_id,
        assumptions_used={
            "price_rwf_per_kg": buyer.price_rwf_per_kg,
            "min_kg": buyer.min_kg,
            "pickup_lag_days": buyer.pickup_lag_days,
            "transport_rwf": buyer.transport_rwf,
            "handling_rwf_per_kg": a.costs.handling_rwf_per_kg,
        },
    )


def _feed_option(batch: Batch, buyer: Buyer, context: Context, allowed: bool, reason: str | None) -> Option:
    return Option(
        strategy=Strategy.FEED,
        label="Sell to the feed buyer",
        net_value=feed_value(batch, buyer, context.assumptions) if allowed else 0.0,
        allowed=allowed,
        reason=reason,
        buyer_id=buyer.buyer_id,
        assumptions_used={
            "price_rwf_per_kg": buyer.price_rwf_per_kg,
            "min_kg": buyer.min_kg,
            "transport_rwf": buyer.transport_rwf,
        },
    )


def cost_of_waiting(batch: Batch, context: Context) -> CostOfWaiting:
    """What acting today is worth against acting tomorrow or the day after.

    The belief ages; the assumptions do not. A vendor who waits loses the
    freshest options first: that is the whole cost. Waiting can occasionally
    *raise* the best value (a gated option can open up as the belief shifts),
    which is why the loss is clamped at zero for the urgency sort.
    """
    a = context.assumptions
    points: list[WaitPoint] = []
    for days in (0, *WAIT_POINTS):
        aged = Batch(
            qty_kg=batch.qty_kg,
            stage_belief=advance(current_belief(batch, a.stage_dynamics), days, a.stage_dynamics),
            mold_flag=batch.mold_flag,
            days_since_scan=0,
            batch_id=batch.batch_id,
        )
        ranked = evaluate(aged, context)
        if ranked.top is None:  # unreachable: compost is always allowed
            raise AssertionError("every batch has at least one allowed option")
        points.append(WaitPoint(days=days, best_value=ranked.top.net_value, best_strategy=ranked.top.strategy))
    return CostOfWaiting(points=tuple(points))


def recommend(batch: Batch, context: Context) -> Recommendation:
    ranked = evaluate(batch, context)
    if ranked.top is None:  # unreachable: compost is always allowed
        raise AssertionError("every batch has at least one allowed option")
    waiting = cost_of_waiting(batch, context)
    explanation = recommendation_sentence(ranked.top, ranked.runner_up, severe_only=ranked.severe_only)
    processor = _buyer_of(context, "processor")
    assumptions_used: dict[str, object] = {
        "normal_price_rwf_per_kg": context.normal_price_rwf_per_kg,
        "processor_price_rwf_per_kg": processor.price_rwf_per_kg if processor else None,
        "retail_horizon_days": context.assumptions.retail.horizon_days,
        "processor_pickup_lag_days": context.assumptions.processor_pickup_lag_days,
        "handling_rwf_per_kg": context.assumptions.costs.handling_rwf_per_kg,
        "avoided_disposal_rwf_per_kg": context.assumptions.compost.avoided_disposal_rwf_per_kg,
        "gate_processor_max_p_severe": context.assumptions.gates.processor_max_p_severe,
        "gate_feed_max_p_severe": context.assumptions.gates.feed_max_p_severe,
    }
    return Recommendation(
        top=ranked.top,
        options=ranked.options,
        explanation=explanation,
        cost_of_waiting=waiting,
        breakeven=breakeven(batch, context, ranked),
        assumptions_used=MappingProxyType(assumptions_used),  # type: ignore[arg-type]
    )


def value_lost_if_wait(batch: Batch, context: Context, days: int = 1) -> float:
    """How much acting {days} day(s) later is expected to cost, floored at 0."""
    waiting = cost_of_waiting(batch, context)
    today = waiting.points[0].best_value
    later = waiting.points[min(days, len(waiting.points) - 1)].best_value
    return max(0.0, today - later)


def breakeven(batch: Batch, context: Context, ranked: _Ranked) -> Breakeven | None:
    """Where the ranking between the top option and the runner-up flips.

    Bisected on the parameter that actually drives the pair: the processor's
    price per kg when the processor is in the pair, otherwise the discount
    sell-through boost of whichever retail option is discounted. At most 20
    steps; None when no flip exists in the range, and the UI hides it then.
    """
    if ranked.top is None or ranked.runner_up is None:
        return None
    top, runner_up = ranked.top, ranked.runner_up
    normal_price = context.normal_price_rwf_per_kg

    if Strategy.PROCESSOR in (top.strategy, runner_up.strategy):
        buyer = _buyer_of(context, "processor")
        if buyer is None:
            return None
        high = max(4.0 * normal_price, 4.0 * buyer.price_rwf_per_kg)

        def margin(price: float) -> float:
            priced = _with_price(buyer, price)
            processor = processor_value(batch, priced, normal_price, context.assumptions)
            other = _option_value(top if runner_up.strategy == Strategy.PROCESSOR else runner_up, batch, context)
            return processor - other if top.strategy == Strategy.PROCESSOR else other - processor

        flip = _find_flip(margin, lo=0.0, hi=high)
        if flip is None:
            return None
        return Breakeven(
            parameter="processor_price",
            current=buyer.price_rwf_per_kg,
            flip_at=round(flip, 2),
            sentence=breakeven_sentence(top, flip, "processor_price"),
        )

    if Strategy.is_retail(top.strategy) and Strategy.is_retail(runner_up.strategy):
        return _retail_breakeven(batch, context, top, runner_up)

    return None


def _retail_breakeven(batch: Batch, context: Context, top: Option, runner_up: Option) -> Breakeven | None:
    """Flip point of the sell-through "softness response" behind whichever option is discounted.

    The boost is a multiplier on every stage's boost for that discount. The
    question: how much less responsive can soft produce get before the other
    option takes over?
    """
    a = context.assumptions
    top_discount = Strategy.discount_pct(top.strategy) or 0
    runner_discount = Strategy.discount_pct(runner_up.strategy) or 0
    top_is_discount = top_discount > 0
    if not top_is_discount and runner_discount == 0:
        return None
    discount = top_discount if top_is_discount else runner_discount

    cap = a.sell_through.rate_cap

    def boost_cap(stage: str) -> float:
        rate = a.sell_through.base_rate[stage]
        return cap / rate if rate > 0 else 8.0

    hi = min(8.0, max(boost_cap(stage) for stage in ("fresh", "deteriorating")))

    def margin(scale: float) -> float:
        warmed = _with_boost(a, discount, scale)
        top_value = (
            retail_value(batch, top_discount, context.normal_price_rwf_per_kg, warmed)
            if top_is_discount
            else _option_value(top, batch, context)
        )
        runner_value = (
            retail_value(batch, runner_discount, context.normal_price_rwf_per_kg, warmed)
            if runner_discount
            else _option_value(runner_up, batch, context)
        )
        return top_value - runner_value

    flip = _find_flip(margin, lo=1.0 / 2.0, hi=hi)
    if flip is None:
        return None
    direction = "MORE" if not top_is_discount else "LESS"
    return Breakeven(
        parameter="discount_boost",
        current=1.0,
        flip_at=round(flip, 4),
        sentence=_boost_sentence(top, flip, direction),
    )


def _boost_sentence(top: Option, flip: float, direction: str) -> str:
    if direction == "LESS":
        return f"{_lead(top)} stays best unless discounting moves less than {flip:.2f}x as much per day."
    return f"{_lead(top)} stays best unless discounting moves more than {flip:.2f}x as much per day."


def _lead(option: Option) -> str:
    return option.label.split(" and ")[0] if option.label else option.strategy


def _with_boost(a: Assumptions, discount: int, scale: float) -> Assumptions:
    """Assumptions with every stage's boost for this discount multiplied by `scale`."""
    from dataclasses import replace

    boosts = {
        stage: {
            level: (1.0 if level == 0 else value * scale) for level, value in per_stage.items()
        }
        for stage, per_stage in a.sell_through.discount_boost.items()
    }
    return replace(
        a,
        sell_through=replace(
            a.sell_through,
            discount_boost=MappingProxyType({stage: MappingProxyType(values) for stage, values in boosts.items()}),
        ),
    )


def _with_price(buyer: Buyer, price: float) -> Buyer:
    from dataclasses import replace

    return replace(buyer, price_rwf_per_kg=price)


def _option_value(option: Option, batch: Batch, context: Context) -> float:
    """Recompute one known-allowed option's value from the config."""
    a = context.assumptions
    if option.strategy == Strategy.COMPOST:
        return compost_value(batch, a)
    if option.strategy == Strategy.FEED:
        buyer = _buyer_of(context, "feed")
        assert buyer is not None
        return feed_value(batch, buyer, a)
    if option.strategy == Strategy.PROCESSOR:
        buyer = _buyer_of(context, "processor")
        assert buyer is not None
        return processor_value(batch, buyer, context.normal_price_rwf_per_kg, a)
    discount = Strategy.discount_pct(option.strategy)
    assert discount is not None
    return retail_value(batch, discount, context.normal_price_rwf_per_kg, a)


def _find_flip(margin: Callable[[float], float], *, lo: float, hi: float) -> float | None:
    """Bisect a monotone margin for its sign change over [lo, hi]. 20 steps max."""
    at_lo, at_hi = margin(lo), margin(hi)
    if (at_lo > 0) == (at_hi > 0):
        return None  # no flip in the range
    low, high = lo, hi
    positive_at_low = at_lo > 0
    for _ in range(BISECT_ITERATIONS):
        mid = (low + high) / 2.0
        if (margin(mid) > 0) == positive_at_low:
            low = mid
        else:
            high = mid
        if high - low < 1e-4 * max(1.0, abs(hi - lo)):
            break
    return (low + high) / 2.0
