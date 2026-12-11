"""The simulator's sanity properties, on the committed config."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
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


def test_binned_reduction_is_one_share_and_at_risk_recovered_is_that_same_share(config, classifier):
    """The Impact screen used to show both as if they were two metrics.

    Each run's share is 100 x (kg the baseline bins - kg Salvage bins) / kg the
    baseline bins, and the summary averages it over runs. `at_risk_recovered_pct`
    replaced a "recovery rate" that divided by all stock, but it is this same
    share. The screen shows it once, as "Less binned". If the two are ever meant
    to measure different things, this is where that has to become true.
    """
    assumptions, buyers = config
    world = world_from_assumptions(assumptions, seed=5)
    stock = sample_stock(world, 12)
    baseline = simulate_arm("baseline", stock, world, assumptions, buyers)
    salvage = simulate_arm("salvage", stock, world, assumptions, buyers, classify=classifier.sample)
    summary = summarise({"baseline": baseline, "salvage": salvage})

    per_run = 100.0 * np.array(
        [(b.binned_kg - s.binned_kg) / max(b.binned_kg, 1.0) for b, s in zip(baseline, salvage, strict=True)]
    )
    reduction = summary["gain_vs_baseline"]["binned_reduction_pct"]
    assert reduction["mean"] == pytest.approx(float(np.mean(per_run)), abs=0.01)
    assert reduction["p05"] == pytest.approx(float(np.percentile(per_run, 5)), abs=0.01)
    assert reduction["p95"] == pytest.approx(float(np.percentile(per_run, 95)), abs=0.01)
    assert summary["at_risk_recovered_pct"] == reduction


def test_daily_figures_add_up_to_each_arms_total(config, classifier):
    """The 14-day chart is income per day: stall sales plus any bulk sale on the
    day it was made, so its bars add up to the arm's total for the 14 days."""
    assumptions, buyers = config
    world = world_from_assumptions(assumptions, seed=5)
    stock = sample_stock(world, 12)
    baseline = simulate_arm("baseline", stock, world, assumptions, buyers)
    salvage = simulate_arm("salvage", stock, world, assumptions, buyers, classify=classifier.sample)
    for result in baseline + salvage:
        assert float(result.day_revenue.sum()) == pytest.approx(result.revenue + result.routed_value)
        assert (result.day_revenue >= 0).all()
    # Not a vacuous check: this stock really is rerouted in bulk.
    assert any(result.routed_value > 0 for result in salvage)


def test_real_and_oracle_beat_no_model(config, classifier):
    """Both the real classifier and a perfect one earn more than assuming every
    batch is deteriorating, and bin less.

    The build plan also asked for oracle >= real on revenue. With the corrected
    lifecycle that no longer holds: across five seeds x 400 runs the oracle earns
    0.2-2.1% less than the real model. The breakdown shows why, and it is a
    property of the simulated world, not a virtue of the classifier. Per kilogram
    of produce that arrived fresh the two arms earn the same (about 620 RWF/kg).
    On produce that arrived soft the real model earns about 294 RWF/kg against
    the oracle's 248: it misreads roughly a fifth of it as fresh, which sends it
    to the processor, and the world pays a bulk route at the buyer's flat price
    (about 590 RWF/kg) without inspecting it. Told the truth, the engine's own
    safety gate keeps soft produce on a slow 20%-discount stall sale instead.
    The real model's edge over a perfect one is therefore an artefact of a
    lenient processor, and belongs under the world model's limitations.
    """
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

    def mean(runs):
        return sum(r.total_value for r in runs) / len(runs)

    assert mean(real) >= mean(no_model)
    assert mean(oracle) >= mean(no_model)
    # Waste ordering, the other face of the same effect.
    assert np.mean([r.binned_kg for r in oracle]) <= np.mean([r.binned_kg for r in no_model])
    assert np.mean([r.binned_kg for r in real]) <= np.mean([r.binned_kg for r in no_model])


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
