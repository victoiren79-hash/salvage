"""The vendor simulation behind the Impact numbers.

One vendor, 14 days per run, many runs, all seeded. The arms sell the same
arriving stock but do not share random draws (each arm has its own seed offset),
so the numbers on the Impact screen are exactly the numbers these runs produce.

The three arms
--------------
* baseline       full price every day; bin whatever turns severe
* rule_of_thumb  discount 20% from the day after a batch *looks* soft (its true
                 stage becomes deteriorating, noticed one day late); bin at severe
* salvage        each morning the vendor gets a *belief* (classifier bootstrap,
                 or oracle / no-model) and follows the engine's top option:
                 sell at the stall at the engine's discount, or reroute the whole
                 remaining batch to the processor, feed buyer or compost

The lifecycle
-------------
Every batch follows the same lifecycle in all three arms. It joins the stall on
its arrival day and is offered again on every later day with whatever is left,
so sell-through compounds over days instead of stopping after one. It leaves the
stall only when it is resolved: it sells out, it turns severe and is binned, or
(Salvage) it is rerouted. Whatever is still open when the horizon ends is binned.

A reroute is a physical sale of the remaining kg, valued at the buyer's flat price
minus transport. Compost pays nothing; it only avoids the disposal fee.

Which workflow the `salvage` arm models
---------------------------------------
The earlier design of the product: the engine is driven by the photo check's
probabilities, re-drawn every morning, and no vendor confirms anything. The app
now asks the vendor to confirm the condition and gives the engine that instead.
That workflow is not simulated here, because how often a vendor confirms
correctly has never been measured. Every file this package writes says which one
it is (`design`), and the Impact screen reads that rather than assume it.
"""

from __future__ import annotations

import dataclasses
from collections.abc import Callable
from dataclasses import dataclass, field

import numpy as np
from salvage_engine import (
    STAGES,
    Assumptions,
    Batch,
    Buyer,
    Context,
    StageBelief,
    advance,
    recommend,
)
from salvage_engine.config import StageDynamics
from salvage_engine.models import Strategy

HORIZON_DAYS = 14
RULE_DISCOUNT = 20
WORLD_DEFAULT_SEED = 20261209

SIMULATED_DESIGN_ID = "engine_on_photo_check_probabilities"
"""The workflow every result describes: the engine on the photo check's probabilities, with no vendor."""


def simulated_design() -> dict:
    """What every result file says about the workflow it simulates."""
    return {
        "id": SIMULATED_DESIGN_ID,
        "label": "Earlier design",
        "description": (
            "The engine used the photo check's probabilities directly, with no vendor confirmation. "
            "The app now asks the vendor to confirm the condition and gives the engine that instead."
        ),
    }


@dataclass(frozen=True)
class WorldConfig:
    """How the simulated world actually behaves, which may differ from what the engine assumes."""

    p_fresh_to_det: float
    p_det_to_severe: float
    base_rate: dict[str, float]
    disc_boost: dict[str, dict[int, float]]
    price_factor: dict[str, float]
    rate_cap: float
    normal_price_rwf_per_kg: float = 1000.0
    mean_batches_per_week: float = 5.0
    min_kg: float = 10.0
    max_kg: float = 50.0
    price_jitter: float = 0.15
    seed: int = WORLD_DEFAULT_SEED

    def scaled(self, factor: float) -> WorldConfig:
        """The same world with the daily stage transitions sped up or slowed down by `factor`."""
        return dataclasses.replace(
            self,
            p_fresh_to_det=min(0.95, self.p_fresh_to_det * factor),
            p_det_to_severe=min(0.95, self.p_det_to_severe * factor),
        )


def world_from_assumptions(assumptions: Assumptions, *, seed: int = 20261209) -> WorldConfig:
    sell = assumptions.sell_through
    return WorldConfig(
        p_fresh_to_det=assumptions.stage_dynamics.p_fresh_to_deteriorating,
        p_det_to_severe=assumptions.stage_dynamics.p_deteriorating_to_severe,
        base_rate=dict(sell.base_rate),
        disc_boost={stage: dict(values) for stage, values in sell.discount_boost.items()},
        price_factor=dict(sell.price_factor),
        rate_cap=sell.rate_cap,
        normal_price_rwf_per_kg=1000.0,
        seed=seed,
    )


@dataclass
class RunResult:
    revenue: float
    routed_value: float
    binned_kg: float
    recovered_kg: float
    starting_kg: float
    day_revenue: np.ndarray = field(default_factory=lambda: np.zeros(HORIZON_DAYS))

    @property
    def total_value(self) -> float:
        return self.revenue + self.routed_value


@dataclass
class StockItem:
    item_id: str
    arrival_day: int
    qty: float
    price_rwf_per_kg: float
    stage: str
    remaining: float
    soft_since: int | None = None
    stalls: list[dict] = field(default_factory=list)
    """One entry per day: {day, stage, discount, sold_kg}."""
    ending: str = "open"


def sample_stock(world: WorldConfig, n_runs: int) -> list[list[StockItem]]:
    """Arrivals and their true starting stages. Identical across arms by construction."""
    rng = np.random.default_rng(world.seed)
    dynamics = StageDynamics(world.p_fresh_to_det, world.p_det_to_severe)
    runs: list[list[StockItem]] = []
    for run in range(n_runs):
        items: list[StockItem] = []
        for day in range(HORIZON_DAYS):
            for _ in range(int(rng.poisson(world.mean_batches_per_week / 7.0))):
                kg = float(rng.uniform(world.min_kg, world.max_kg))
                jittered = world.normal_price_rwf_per_kg * world.price_jitter
                price = max(100.0, float(rng.normal(world.normal_price_rwf_per_kg, jittered)))
                age = int(rng.integers(0, 4))
                belief = advance(StageBelief.one_hot("fresh"), age, dynamics)
                probs = np.array([belief[name] for name in STAGES])
                stage = STAGES[int(rng.choice(3, p=probs))]
                items.append(
                    StockItem(
                        item_id=f"r{run}_{len(items)}",
                        arrival_day=day,
                        qty=kg,
                        price_rwf_per_kg=price,
                        stage=stage,
                        remaining=kg,
                    )
                )
        runs.append(items)
    return runs


def simulate_arm(
    arm: str,
    stock_runs: list[list[StockItem]],
    world: WorldConfig,
    assumptions: Assumptions,
    buyers: tuple[Buyer, ...],
    *,
    world_buyers: tuple[Buyer, ...] | None = None,
    classify: Callable[[np.random.Generator, str], StageBelief] | None = None,
    seed_offset: int = 0,
) -> list[RunResult]:
    """Run one arm over every run's stock. Randomness is reseeded per (arm, run).

    `buyers` is what the engine believes; `world_buyers` (default: the same) is
    what the world actually pays. Separating them is what the misspecification
    test needs.
    """
    context = Context(world.normal_price_rwf_per_kg, buyers, assumptions)
    actual = Context(world.normal_price_rwf_per_kg, world_buyers or buyers, assumptions)
    results: list[RunResult] = []
    for run_index, template in enumerate(stock_runs):
        rng = np.random.default_rng(world.seed * 31 + run_index * 17 + seed_offset)
        stock = [
            StockItem(
                item_id=item.item_id,
                arrival_day=item.arrival_day,
                qty=item.qty,
                price_rwf_per_kg=item.price_rwf_per_kg,
                stage=item.stage,
                remaining=item.remaining,
            )
            for item in template
        ]
        results.append(_run(arm, stock, world, assumptions, context, actual, rng, classify))
    return results


def _still_open(item: StockItem, day: int) -> bool:
    """Whether a batch is still the vendor's to offer on `day`.

    A batch joins the stall on its arrival day and stays there, offered again every
    day with whatever is left, until something resolves it: it sells out, turns
    severe and is binned, or is rerouted to a buyer.
    """
    return item.arrival_day <= day and item.ending == "open"


def _run(
    arm: str,
    stock: list[StockItem],
    world: WorldConfig,
    assumptions: Assumptions,
    context: Context,
    actual: Context,
    rng: np.random.Generator,
    classify,
) -> RunResult:
    revenue = routed = binned = recovered = 0.0
    starting_kg = sum(item.qty for item in stock)
    day_revenue = np.zeros(HORIZON_DAYS)

    for day in range(HORIZON_DAYS):
        for item in stock:
            if not _still_open(item, day):
                continue
            if item.stage == "severe":
                # Record the kilograms before binning: `_bin` empties the batch.
                binned += item.remaining
                _bin(item, day)
                continue
            if arm == "baseline":
                discount = 0
            elif arm == "rule_of_thumb":
                soft_now = item.stage == "deteriorating"
                if soft_now and item.soft_since is None:
                    item.soft_since = day
                discount = RULE_DISCOUNT if item.soft_since is not None else 0
            else:
                rec = recommend(_engine_batch(item, classify, rng), context)
                strategy = rec.top.strategy
                if strategy in (Strategy.PROCESSOR, Strategy.FEED, Strategy.COMPOST):
                    value = _route(item, strategy, day, actual)
                    if value is not None:
                        routed += value
                        # A bulk sale is income on the day it happens, so the daily
                        # chart shows what the arm actually earned.
                        day_revenue[day] += value
                    continue
                discount = 0 if strategy == Strategy.FULL_PRICE else (Strategy.discount_pct(strategy) or 0)
            sold = _sell(rng, item.remaining, item.stage, discount, world)
            revenue += sold * item.price_rwf_per_kg * (1 - discount / 100.0) * world.price_factor[item.stage]
            day_revenue[day] += sold * item.price_rwf_per_kg * (1 - discount / 100.0) * world.price_factor[item.stage]
            if discount > 0:
                recovered += sold
            item.remaining = max(0.0, item.remaining - sold)
            item.stalls.append({"day": day, "stage": item.stage, "discount": discount, "sold_kg": round(sold, 2)})
            if item.remaining <= 1e-9:
                item.ending = "sold out"
        # The unsold part ages overnight; softness is noticed next morning.
        for item in stock:
            if _still_open(item, day):
                item.stage = _next_stage(rng, item.stage, world)
    # Anything still open after the horizon is unsold waste: count as binned.
    for item in stock:
        if item.ending == "open":
            binned += item.remaining
    return RunResult(
        revenue=revenue,
        routed_value=routed,
        binned_kg=binned,
        recovered_kg=recovered,
        starting_kg=starting_kg,
        day_revenue=day_revenue,
    )


def _engine_batch(item: StockItem, classify, rng: np.random.Generator) -> Batch:
    if classify is not None:
        belief = classify(rng, item.stage)
    else:
        belief = StageBelief.one_hot(item.stage)  # oracle fallback
    return Batch(qty_kg=item.remaining, stage_belief=belief, mold_flag=False, batch_id=item.item_id)


def _route(item: StockItem, strategy: str, day: int, context: Context) -> float | None:
    """Sell the remaining batch in bulk. Returns the value, or None when it cannot be routed."""
    kind = {Strategy.PROCESSOR: "processor", Strategy.FEED: "feed", Strategy.COMPOST: "compost"}[strategy]
    buyer = next((b for b in context.buyers if b.kind == kind), None)
    if buyer is None:
        return None
    if strategy == Strategy.COMPOST:
        value = item.remaining * context.assumptions.compost.avoided_disposal_rwf_per_kg
    else:
        value = item.remaining * buyer.price_rwf_per_kg - buyer.transport_rwf
    item.ending = f"routed to {kind}"
    item.stalls.append({"day": day, "stage": item.stage, "discount": 0, "sold_kg": round(item.remaining, 2)})
    item.remaining = 0.0
    return max(0.0, value)


def _sell(rng: np.random.Generator, remaining: float, stage: str, discount: int, world: WorldConfig) -> float:
    boost = world.disc_boost.get(stage, {}).get(discount, 1.0)
    rate = min(world.rate_cap, world.base_rate[stage] * boost)
    if rate <= 0 or remaining <= 0:
        return 0.0
    sold = float(rng.binomial(round(remaining * 1000), rate)) / 1000.0
    return min(sold, remaining)


def _next_stage(rng: np.random.Generator, stage: str, world: WorldConfig) -> str:
    if stage == "fresh":
        return "deteriorating" if rng.random() < world.p_fresh_to_det else stage
    if stage == "deteriorating":
        return "severe" if rng.random() < world.p_det_to_severe else stage
    return stage


def _bin(item: StockItem, day: int) -> None:
    item.ending = "binned"
    item.stalls.append({"day": day, "stage": "severe", "discount": 0, "sold_kg": 0.0})
    item.remaining = 0.0

