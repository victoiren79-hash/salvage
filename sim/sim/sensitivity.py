"""Sensitivity grid, misspecification test and value-of-model.

Three separate questions, three separate answers:
* sensitivity       what happens when one assumption moves and EVERY arm faces
                   the new world. This measures robustness, not model worth.
* misspecification  the world moves but the engine's beliefs stay nominal. This
                   is the "is the simulation rigged?" test.
* value of model    how many RWF the vision model itself is worth: no model,
                   the real confusion matrix, or an oracle.

All three are about the earlier design (see `simulate.simulated_design`): the
engine on the photo check's probabilities, with no vendor. The sentences these
functions write name it "the earlier design" and never "Salvage", which on the
Impact screen is the app.
"""

from __future__ import annotations

import dataclasses
from collections.abc import Callable

import numpy as np
from salvage_engine import Assumptions, Buyer, StageBelief

from .simulate import HORIZON_DAYS, WorldConfig, sample_stock, simulate_arm


def _gain(
    world: WorldConfig,
    assumptions: Assumptions,
    buyers: tuple[Buyer, ...],
    n_runs: int,
    *,
    actual_buyers: tuple[Buyer, ...] | None = None,
    classify: Callable | None = None,
    seed_offset: int = 0,
) -> float:
    """Mean revenue gain of Salvage over the sell-and-bin baseline, in percent.

    `buyers` are what the engine believes; `actual_buyers` (default: the same)
    are what the world pays.
    """
    stock = sample_stock(world, n_runs)
    baseline = simulate_arm("baseline", stock, world, assumptions, actual_buyers or buyers)
    salvage = simulate_arm(
        "salvage",
        stock,
        world,
        assumptions,
        buyers,
        world_buyers=actual_buyers,
        classify=classify,
        seed_offset=seed_offset,
    )
    base = np.mean([r.total_value for r in baseline])
    salv = np.mean([r.total_value for r in salvage])
    return float(100.0 * (salv - base) / max(base, 1.0))


def sensitivity(
    world: WorldConfig, assumptions: Assumptions, buyers: tuple[Buyer, ...], n_runs: int, classifier
) -> list[dict]:
    """One-factor grid. Every arm meets the same changed world, engine included.

    The world and the engine's config move together here: a slower-spoiling
    world is also what the engine is told to expect.
    """
    rows = []
    for factor in (0.6, 0.8, 1.0, 1.25, 1.5):
        changed_world = world.scaled(factor)
        changed_assumptions = _assumptions_with_dynamics(
            assumptions, changed_world.p_fresh_to_det, changed_world.p_det_to_severe
        )
        rows.append(
            {
                "parameter": "shelf_life_speed",
                "value": factor,
                "gain_pct": round(
                    _gain(changed_world, changed_assumptions, buyers, n_runs, classify=classifier.sample), 2
                ),
            }
        )
    for factor in (0.7, 0.85, 1.0, 1.15, 1.3):
        changed_world = dataclasses.replace(
            world,
            disc_boost={
                stage: {k: (1.0 if k == 0 else v * factor) for k, v in per_stage.items()}
                for stage, per_stage in world.disc_boost.items()
            },
        )
        sell = dataclasses.replace(
            assumptions.sell_through,
            discount_boost={
                stage: {k: (1.0 if k == 0 else v * factor) for k, v in per_stage.items()}
                for stage, per_stage in assumptions.sell_through.discount_boost.items()
            },
        )
        rows.append(
            {
                "parameter": "discount_boost",
                "value": factor,
                "gain_pct": round(
                    _gain(
                        changed_world,
                        dataclasses.replace(assumptions, sell_through=sell),
                        buyers,
                        n_runs,
                        classify=classifier.sample,
                    ),
                    2,
                ),
            }
        )
    for factor in (0.6, 0.8, 1.0, 1.2, 1.4):
        base_price = next(b for b in buyers if b.kind == "processor").price_rwf_per_kg
        priced = tuple(
            dataclasses.replace(b, price_rwf_per_kg=base_price * factor) if b.kind == "processor" else b
            for b in buyers
        )
        rows.append(
            {
                "parameter": "processor_price",
                "value": round(factor, 2),
                "gain_pct": round(_gain(world, assumptions, priced, n_runs, classify=classifier.sample), 2),
            }
        )
    return rows


_MISSPECIFIED = {
    "nominal": "nothing is misspecified",
    "world_25pct_faster": "produce spoils 25% faster than the engine assumes",
    "world_25pct_slower": "produce spoils 25% more slowly than the engine assumes",
    "processor_pays_25pct_less": "the processor pays 25% less than the engine assumes",
    "processor_pays_25pct_more": "the processor pays 25% more than the engine assumes",
}


def misspecification(
    world: WorldConfig, assumptions: Assumptions, buyers: tuple[Buyer, ...], n_runs: int, classifier
) -> dict:
    """The world moves; the engine keeps the nominal config. Does the gain survive?"""
    cases = {
        "nominal": _gain(world, assumptions, buyers, n_runs, classify=classifier.sample),
        "world_25pct_faster": _gain(world.scaled(1.25), assumptions, buyers, n_runs, classify=classifier.sample),
        "world_25pct_slower": _gain(world.scaled(0.75), assumptions, buyers, n_runs, classify=classifier.sample),
    }
    base_price = next(b for b in buyers if b.kind == "processor").price_rwf_per_kg
    cheap = tuple(
        dataclasses.replace(b, price_rwf_per_kg=base_price * 0.75) if b.kind == "processor" else b for b in buyers
    )
    dear = tuple(
        dataclasses.replace(b, price_rwf_per_kg=base_price * 1.25) if b.kind == "processor" else b for b in buyers
    )
    cases["processor_pays_25pct_less"] = _gain(
        world, assumptions, buyers, n_runs, actual_buyers=cheap, classify=classifier.sample
    )
    cases["processor_pays_25pct_more"] = _gain(
        world, assumptions, buyers, n_runs, actual_buyers=dear, classify=classifier.sample
    )
    worst_name = min(cases, key=cases.get)
    worst = cases[worst_name]
    if worst > 0:
        # One decimal: a small gain must not round to "recovered 0% more".
        headline = (
            f"Even when the engine's assumptions are wrong by 25%, the earlier design still recovered "
            f"{worst:.1f}% more than selling and binning."
        )
    else:
        # Never dress a loss up as a gain: say which error broke it and by how much.
        headline = (
            f"The gain does not survive every 25% error: when {_MISSPECIFIED[worst_name]}, "
            f"the earlier design recovered {abs(worst):.1f}% less than selling and binning."
        )
    return {
        "cases": {name: round(value, 2) for name, value in cases.items()},
        "worst_case_gain_pct": round(worst, 2),
        "headline": headline,
    }


def value_of_model(
    world: WorldConfig, assumptions: Assumptions, buyers: tuple[Buyer, ...], n_runs: int, classifier
) -> dict:
    """What the vision model is worth in RWF, against no model and a perfect one."""
    stock = sample_stock(world, n_runs)
    baseline = np.mean([r.total_value for r in simulate_arm("baseline", stock, world, assumptions, buyers)])
    arms = {
        "no_model": simulate_arm(
            "salvage", stock, world, assumptions, buyers, classify=lambda rng, stage: _deteriorating(), seed_offset=1
        ),
        "real_model": simulate_arm(
            "salvage", stock, world, assumptions, buyers, classify=classifier.sample, seed_offset=2
        ),
        "oracle": simulate_arm(
            "salvage", stock, world, assumptions, buyers, classify=lambda rng, stage: _one_hot(stage), seed_offset=3
        ),
    }
    values = {}
    for name, runs in arms.items():
        mean = float(np.mean([r.total_value for r in runs]))
        values[name] = {
            "revenue_mean": round(mean, 2),
            "binned_mean": round(float(np.mean([r.binned_kg for r in runs])), 2),
            "gain_vs_baseline_pct": round(float(100.0 * (mean - baseline) / baseline), 2),
        }
    values["model_worth_rwf_vs_no_model"] = round(
        values["real_model"]["revenue_mean"] - values["no_model"]["revenue_mean"], 2
    )
    # Both differences are reported with their sign. A perfect classifier can earn
    # less than the real one in this world, and the sentence has to say so.
    # The period is named because a run is one vendor for HORIZON_DAYS, not a week.
    # The sentence names the earlier design, because "the classifier is worth" would
    # read as a claim about the app, whose engine now runs on the vendor's confirmation.
    worth = values["model_worth_rwf_vs_no_model"]
    perfect_edge = values["oracle"]["revenue_mean"] - values["real_model"]["revenue_mean"]
    scope = f"across {n_runs} simulated vendors, each followed for {HORIZON_DAYS} days"
    if worth >= 0:
        lead = (
            f"In the earlier design, {scope}, giving the engine the photo check's probabilities "
            f"was worth {worth:,.0f} RWF per vendor over assuming every batch is deteriorating"
        )
    else:
        lead = (
            f"In the earlier design, {scope}, giving the engine the photo check's probabilities "
            f"did not pay off: {-worth:,.0f} RWF per vendor less than assuming every batch is deteriorating"
        )
    if perfect_edge >= 0:
        tail = f"and telling it the true condition every time was worth {perfect_edge:,.0f} RWF more."
    else:
        tail = (
            "and telling it the true condition every time did not earn more: "
            f"it made {-perfect_edge:,.0f} RWF less in this simulation."
        )
    values["headline"] = f"{lead}, {tail}"
    return values


def _assumptions_with_dynamics(assumptions: Assumptions, p_fresh: float, p_det: float) -> Assumptions:
    return dataclasses.replace(
        assumptions,
        stage_dynamics=dataclasses.replace(
            assumptions.stage_dynamics,
            p_fresh_to_deteriorating=p_fresh,
            p_deteriorating_to_severe=p_det,
        ),
    )


def _one_hot(stage: str) -> StageBelief:
    return StageBelief.one_hot(stage)


def _deteriorating() -> StageBelief:
    return _one_hot("deteriorating")
