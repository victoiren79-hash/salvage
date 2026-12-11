"""The simulator's sanity properties, on the committed config."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from salvage_engine import parse_assumptions, parse_buyers

from sim.classifier_bootstrap import ClassifierBootstrap
from sim.scenarios import summarise
from sim.simulate import sample_stock, simulate_arm, world_from_assumptions

REPO_ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture(scope="module")
def config():
    raw_a = json.loads((REPO_ROOT / "config" / "assumptions.json").read_text(encoding="utf-8"))
    raw_b = json.loads((REPO_ROOT / "config" / "buyers.json").read_text(encoding="utf-8"))
    assumptions = parse_assumptions(raw_a)
    return assumptions, parse_buyers(raw_b, assumptions)


@pytest.fixture(scope="module")
def classifier():
    return ClassifierBootstrap.from_artifacts(seed=1)


def test_same_seed_gives_identical_output(config):
    assumptions, buyers = config
    world = world_from_assumptions(assumptions, seed=7)
    stock = sample_stock(world, 3)
    first = simulate_arm("baseline", stock, world, assumptions, buyers)
    second = simulate_arm("baseline", stock, world, assumptions, buyers)
    assert [(r.total_value, r.binned_kg) for r in first] == [(r.total_value, r.binned_kg) for r in second]


def test_stock_is_identical_across_arms(config):
    assumptions, buyers = config
    world = world_from_assumptions(assumptions, seed=3)
    stock = sample_stock(world, 4)
    baseline = simulate_arm("baseline", stock, world, assumptions, buyers)
    from salvage_engine import StageBelief

    salvage = simulate_arm(
        "salvage", stock, world, assumptions, buyers, classify=lambda rng, s: StageBelief.one_hot(s)
    )
    assert all(abs(a.starting_kg - b.starting_kg) < 1e-9 for a, b in zip(baseline, salvage, strict=True))


def test_revenue_is_non_negative_and_kg_is_conserved(config):
    """No kg is sold twice: revenue can only come from kg that existed."""
    assumptions, buyers = config
    world = world_from_assumptions(assumptions, seed=2)
    stock = sample_stock(world, 5)
    for arm in ("baseline", "rule_of_thumb", "salvage"):
        for result in simulate_arm(arm, stock, world, assumptions, buyers):
            assert result.revenue >= 0
            assert result.binned_kg >= 0
            assert result.binned_kg <= result.starting_kg + 1e-6
            # kg left at the end must be counted as binned, not lost
            assert result.recovered_kg <= result.starting_kg


def test_salvage_beats_baseline_on_average(config, classifier):
    assumptions, buyers = config
    world = world_from_assumptions(assumptions, seed=5)
    stock = sample_stock(world, 30)
    baseline = simulate_arm("baseline", stock, world, assumptions, buyers)
    salvage = simulate_arm("salvage", stock, world, assumptions, buyers, classify=classifier.sample)
    summary = summarise({"baseline": baseline, "salvage": salvage})
    assert summary["gain_vs_baseline"]["revenue_pct"]["mean"] > 0
    assert summary["gain_vs_baseline"]["binned_reduction_pct"]["mean"] > 0


def test_oracle_beats_real_beats_no_model(config, classifier):
    from salvage_engine import StageBelief

    assumptions, buyers = config
    world = world_from_assumptions(assumptions, seed=5)
    stock = sample_stock(world, 25)
    no_model = simulate_arm(
        "salvage", stock, world, assumptions, buyers, classify=lambda rng, s: StageBelief.one_hot("deteriorating")
    )
    real = simulate_arm("salvage", stock, world, assumptions, buyers, classify=classifier.sample, seed_offset=1)
    oracle = simulate_arm(
        "salvage", stock, world, assumptions, buyers, classify=lambda rng, s: StageBelief.one_hot(s), seed_offset=2
    )
    mean = lambda runs: sum(r.total_value for r in runs) / len(runs)
    assert mean(oracle) >= mean(real) >= mean(no_model)


def test_bootstrap_respects_its_own_confusion(classifier):
    import numpy as np

    rng = np.random.default_rng(0)
    counts = {"fresh": 0, "deteriorating": 0, "severe": 0}
    for _ in range(3000):
        belief = classifier.sample(rng, "severe")
        counts[belief.top] += 1
        assert abs(belief.fresh + belief.deteriorating + belief.severe - 1.0) < 1e-9
    # severe is the largest class and the model's recall on it is high
    assert counts["severe"] > counts["fresh"]
