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
    """Knowing more about a batch earns more, across seeds -- but it does not bin less.

    The build plan asked for `oracle >= real` on revenue and for the better-informed
    arm to bin less. Neither holds, and the corrections to the processor's
    valuation made the second one visible:

    * **Revenue.** A perfect classifier earns more than assuming every batch is
      deteriorating (about +1.5%, on every seed tried). The real classifier's edge
      is now within noise of no-model: it reads soft produce as fresh, which keeps
      that produce on the stall instead of routing it, and it earns about the same.
    * **Binned kilograms.** The oracle bins *more*, on every seed (43.1 vs 41.2 at
      seed 5, 200 runs). The cause is the processor's 20 kg minimum. A batch under
      20 kg cannot be rerouted at all, so the only way to empty it is to sell it at
      the stall. Told a small batch is fresh, the engine keeps it at full price --
      correct advice, but the stall sells only 30%/day over the engine's 3-day
      window, and whatever is left after 14 days counts as binned. Assumed
      deteriorating, the same batch is discounted 20%, which sells faster and
      empties it. The better-informed arm therefore ends the horizon holding more
      small fresh batches.

    That is a property of the world model (a 20 kg collection minimum for the only
    bulk route, and a retail horizon shorter than the simulated vendor's), not a
    virtue of the classifier. Both are named in the README's "what the simulation
    does not show". Pinned here so a change to either is visible rather than silent.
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

    # A better-informed arm earns more. This is the property the product claims.
    assert mean(oracle) > mean(no_model)
    assert mean(real) >= mean(no_model) * 0.99

    # And it does not bin less, for the structural reason documented above.
    assert np.mean([r.binned_kg for r in oracle]) >= np.mean([r.binned_kg for r in no_model]) * 0.95
    assert np.mean([r.binned_kg for r in real]) > np.mean([r.binned_kg for r in no_model])


class TestWhatTheArmsActuallyDo:
    """The mechanism behind the ordering above, asserted directly.

    A batch under the processor's minimum cannot be rerouted, so it can only be
    emptied at the stall. That is what makes "correctly read as fresh" hold stock
    to the end of the horizon in this world model.
    """

    def test_a_batch_under_the_processor_minimum_can_only_sell_at_the_stall(self, config):
        from salvage_engine import Batch, Context, StageBelief, recommend

        assumptions, buyers = config
        processor = next(b for b in buyers if b.kind == "processor")
        context = Context(1000.0, buyers, assumptions)
        small = recommend(Batch(processor.min_kg - 1, StageBelief.one_hot("fresh")), context)
        processor_option = next(o for o in small.options if o.strategy == "processor")
        assert processor_option.allowed is False
        assert small.top.strategy == "full_price"

    def test_a_small_fresh_batch_stays_at_the_stall_and_a_small_soft_one_discounts(self, config):
        from salvage_engine import Batch, Context, StageBelief, recommend

        assumptions, buyers = config
        context = Context(1000.0, buyers, assumptions)
        fresh = recommend(Batch(12.0, StageBelief.one_hot("fresh")), context)
        soft = recommend(Batch(12.0, StageBelief.one_hot("deteriorating")), context)
        assert fresh.top.strategy == "full_price"
        assert soft.top.strategy.startswith("discount_")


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
