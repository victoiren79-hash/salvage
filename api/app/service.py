"""Engine calls for the API: batch -> engine types, and engine -> API schemas."""

from __future__ import annotations

from dataclasses import replace

from salvage_engine import (
    Assumptions,
    Batch,
    Buyer,
    Context,
    Option,
    Recommendation,
    StageBelief,
    recommend,
    value_lost_if_wait,
)

from .config import Config
from .schemas import (
    BatchOut,
    BreakevenOut,
    CostOfWaitingOut,
    OptionOut,
    RecommendationOut,
    StageName,
    WhatIf,
)


def to_engine_batch(
    batch_id: str, qty_kg: float, confirmed_stage: StageName | None, mold_flag: bool, days_since_scan: int
) -> Batch:
    """The batch as the engine sees it: certain of the one condition the vendor confirmed.

    The photo check's probabilities never get this far. Without a confirmed
    condition there is nothing to value, so this raises rather than assume one.
    """
    if confirmed_stage is None:
        raise ValueError(f"batch {batch_id} has no vendor-confirmed condition to value")
    return Batch(
        qty_kg=qty_kg,
        stage_belief=StageBelief.one_hot(confirmed_stage),
        mold_flag=mold_flag,
        days_since_scan=days_since_scan,
        batch_id=batch_id,
    )


def context_for(
    config: Config,
    *,
    normal_price: float | None = None,
    buyers: tuple[Buyer, ...] | None = None,
    assumptions: Assumptions | None = None,
) -> Context:
    """The engine's context, at one price per kilogram.

    `normal_price` is the vendor's own price for this batch when one is known
    (`app.pricing` decides). Falling back to the configured example price is the
    caller's job, not this function's: passing `None` here would silently value a
    vendor's produce at a figure they never named.
    """
    if normal_price is None:
        normal_price = config.prices.normal_price_rwf_per_kg
    return Context(
        normal_price_rwf_per_kg=normal_price,
        buyers=buyers if buyers is not None else config.buyers,
        assumptions=assumptions if assumptions is not None else config.assumptions,
    )


def _option_out(option: Option, normal_price: float | None = None) -> OptionOut:
    unit_price = None
    assumptions = option.assumptions_used or {}
    if normal_price is not None and option.strategy.startswith(("full_price", "discount_")):
        raw_discount = assumptions.get("discount_pct")
        discount = float(raw_discount) if isinstance(raw_discount, (int, float)) else 0.0
        unit_price = round(normal_price * (1.0 - discount / 100.0), 2)
    return OptionOut(
        strategy=option.strategy,  # type: ignore[arg-type]  # engine ids are the API's literal values
        label=option.label or option.strategy,
        net_value=round(option.net_value, 2),
        allowed=option.allowed,
        reason=option.reason,
        unit_price_rwf_per_kg=unit_price,
        buyer_id=option.buyer_id,
    )


def recommendation_out(
    batch_id: str,
    recommendation: Recommendation,
    *,
    tags: list[str] | None = None,
    sale_price: dict[str, object] | None = None,
) -> RecommendationOut:
    by_day = {point.days: point for point in recommendation.cost_of_waiting.points}
    normal_price = None
    if sale_price:
        per_kg = sale_price.get("per_kg")
        if isinstance(per_kg, (int, float)):
            normal_price = float(per_kg)
    return RecommendationOut(
        batch_id=batch_id,
        top=_option_out(recommendation.top, normal_price),
        explanation=recommendation.explanation,
        options=[_option_out(option, normal_price) for option in recommendation.options],
        cost_of_waiting=CostOfWaitingOut(
            today=round(by_day[0].best_value, 2),
            wait_1d=round(by_day[1].best_value, 2),
            wait_2d=round(by_day[2].best_value, 2),
            best_strategy={
                "today": by_day[0].best_strategy,  # type: ignore[dict-item]
                "wait_1d": by_day[1].best_strategy,  # type: ignore[dict-item]
                "wait_2d": by_day[2].best_strategy,  # type: ignore[dict-item]
            },
        ),
        breakeven=(
            BreakevenOut(
                parameter=recommendation.breakeven.parameter,
                current=recommendation.breakeven.current,
                flip_at=recommendation.breakeven.flip_at,
                sentence=recommendation.breakeven.sentence,
            )
            if recommendation.breakeven is not None
            else None
        ),
        assumptions_used=dict(recommendation.assumptions_used),
        sale_price=sale_price,  # type: ignore[arg-type]  # built from ResolvedPrice, whose literal types match
        tags=tags or [],
    )


def price_what_if(
    config: Config,
    processor_price: float | None,
    sell_through_boost: float | None,
    *,
    normal_price: float | None = None,
) -> Context:
    """The what-if panel: two parameters only, everything else nominal.

    `normal_price` is the batch's resolved price. It is threaded through so a
    what-if recomputation uses the same base price as the recommendation it is
    refining; without it the panel would quietly revert to the example price.
    """
    buyers = config.buyers
    if processor_price is not None:
        buyers = tuple(
            replace(buyer, price_rwf_per_kg=processor_price) if buyer.kind == "processor" else buyer
            for buyer in buyers
        )
    assumptions: Assumptions = config.assumptions
    if sell_through_boost is not None:
        from types import MappingProxyType

        # Scale every stage's boost for every discount; a 0% discount stays 1.0.
        boosts = {
            stage_name: {
                level: (1.0 if level == 0 else value * sell_through_boost)
                for level, value in per_stage.items()
            }
            for stage_name, per_stage in assumptions.sell_through.discount_boost.items()
        }
        assumptions = replace(
            assumptions,
            sell_through=replace(
                assumptions.sell_through,
                discount_boost=MappingProxyType(
                    {stage_name: MappingProxyType(values) for stage_name, values in boosts.items()}
                ),
            ),
        )
    return context_for(config, normal_price=normal_price, buyers=buyers, assumptions=assumptions)


def best_move(config: Config, batch: BatchOut) -> tuple[Option | None, float | None]:
    """The recommended option and the RWF lost by waiting one day, for the Stock list.

    For a batch with a confirmed condition only; the route keeps unconfirmed batches away.
    Each batch is valued at its own resolved price, so two batches in one list are
    never compared on different price bases.
    """
    engine_batch = to_engine_batch(
        batch.batch_id, batch.qty_kg, batch.confirmed_stage, batch.mold_flag, batch.days_since_scan
    )
    context = context_for(config, normal_price=batch.effective_sale_price_rwf_per_kg)
    rec = recommend(engine_batch, context)
    return rec.top, value_lost_if_wait(engine_batch, context)


def money_at_risk(config: Config, batches: list[BatchOut]) -> float:
    total = 0.0
    for batch in batches:
        if batch.handled or batch.confirmed_stage is None:
            continue
        engine_batch = to_engine_batch(
            batch.batch_id, batch.qty_kg, batch.confirmed_stage, batch.mold_flag, batch.days_since_scan
        )
        total += value_lost_if_wait(
            engine_batch, context_for(config, normal_price=batch.effective_sale_price_rwf_per_kg)
        )
    return round(total, 2)


def strategy_label(strategy: str) -> str:
    if strategy == "full_price":
        return "Sell at full price"
    if strategy.startswith("discount_"):
        return f"Discount {strategy.removeprefix('discount_')}% and sell"
    return {
        "processor": "Sell to the processor",
        "feed": "Sell to the feed buyer",
        "compost": "Compost",
    }.get(strategy, strategy)


def chosen_value(config: Config, batch: BatchOut, strategy: str) -> float:
    """The expected net value of the option the vendor picked (0 when not allowed)."""
    engine_batch = to_engine_batch(
        batch.batch_id, batch.qty_kg, batch.confirmed_stage, batch.mold_flag, batch.days_since_scan
    )
    context = context_for(config, normal_price=batch.effective_sale_price_rwf_per_kg)
    rec = recommend(engine_batch, context)
    match = next((option for option in rec.options if option.strategy == strategy), None)
    return round(match.net_value, 2) if match is not None and match.allowed else 0.0


def value_at(
    config: Config, batch: BatchOut, strategy: str, what_if: WhatIf
) -> tuple[float | None, dict[str, float | int | str | None]]:
    """Value one option at the what-if parameters the vendor was shown.

    Returns `(net_value, assumptions_used)`. `None` means the strategy is not an
    option for this batch at all (unknown id, or not allowed for the confirmed
    condition), which the route reports as a bad request rather than recording a
    zero the vendor never saw.

    This is the same `price_what_if` the recommendation endpoint uses, so the value
    recorded is computed by the same code path as the value displayed.
    """
    engine_batch = to_engine_batch(
        batch.batch_id, batch.qty_kg, batch.confirmed_stage, batch.mold_flag, batch.days_since_scan
    )
    context = price_what_if(
        config,
        what_if.processor_price_rwf_per_kg,
        what_if.sell_through_boost,
        normal_price=batch.effective_sale_price_rwf_per_kg,
    )
    rec = recommend(engine_batch, context)
    match = next((option for option in rec.options if option.strategy == strategy), None)
    if match is None or not match.allowed:
        return None, {}
    assumptions: dict[str, float | int | str | None] = dict(rec.assumptions_used)
    assumptions["what_if_processor_price_rwf_per_kg"] = what_if.processor_price_rwf_per_kg
    assumptions["what_if_sell_through_boost"] = what_if.sell_through_boost
    return round(match.net_value, 2), assumptions


def waiting_loss_at(config: Config, batch: BatchOut, what_if: WhatIf) -> float:
    """What one more day would have cost on this batch, at the parameters shown.

    Stored with the action so Impact can report it later without recomputing it: the
    batch will be handled by then, and it may have been corrected, so a later
    calculation would describe a batch the vendor never acted on.

    Valued with the same `price_what_if` context as `value_at`, so the loss and the
    recorded value describe one view of the batch.
    """
    engine_batch = to_engine_batch(
        batch.batch_id, batch.qty_kg, batch.confirmed_stage, batch.mold_flag, batch.days_since_scan
    )
    context = price_what_if(
        config,
        what_if.processor_price_rwf_per_kg,
        what_if.sell_through_boost,
        normal_price=batch.effective_sale_price_rwf_per_kg,
    )
    return round(value_lost_if_wait(engine_batch, context), 2)
