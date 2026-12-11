"""Sensitivity grid, misspecification test and value-of-model.

Three separate questions, three separate answers:
* sensitivity       what happens when one assumption moves and EVERY arm faces
                   the new world. This measures robustness, not model worth.
* misspecification  the world moves but the engine's beliefs stay nominal. This
                   is the "is the simulation rigged?" test.
* value of model    how many RWF the vision model itself is worth: no model,
                   the real confusion matrix, or an oracle.
"""

from __future__ import annotations

import dataclasses
from collections.abc import Callable

import numpy as np
from salvage_engine import Assumptions, Buyer, StageBelief

from .simulate import WorldConfig, sample_stock, simulate_arm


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
    worst = min(cases.values())
    return {
        "cases": {name: round(value, 2) for name, value in cases.items()},
        "worst_case_gain_pct": round(worst, 2),
        "headline": (
            f"Even when the engine's assumptions are wrong by 25%, Salvage still recovered "
            f"{worst:.0f}% more than selling and binning."
        ),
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
    values["headline"] = (
        f"Across {n_runs} simulated vendor-weeks the classifier is worth "
        f"{values['model_worth_rwf_vs_no_model']:,.0f} RWF per vendor-week over "
        f"assuming every batch is deteriorating, and a perfect model would be worth "
        f"{values['oracle']['revenue_mean'] - values['real_model']['revenue_mean']:,.0f} RWF more."
    )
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
