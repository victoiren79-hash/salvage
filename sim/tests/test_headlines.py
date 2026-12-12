"""The sentences the simulation writes for the Impact screen stay truthful
whichever way the numbers fall: a loss may never read as a gain.

The generators used to assume their result ("still recovered X% more", "a perfect
model would be worth X RWF more"). Once the lifecycle bug was fixed those
assumptions stopped holding and both sentences turned false, so they now follow
the sign of the number and these tests pin that.
"""

from __future__ import annotations

import functools
import json
import types
from pathlib import Path

import pytest
from salvage_engine import Assumptions, Buyer, parse_assumptions, parse_buyers

import sim.sensitivity as sensitivity
from sim.simulate import RunResult, WorldConfig, world_from_assumptions

REPO_ROOT = Path(__file__).resolve().parents[2]
_STAND_IN_CLASSIFIER = types.SimpleNamespace(sample=None)  # never called: the arms are replaced


@functools.cache
def committed() -> tuple[WorldConfig, Assumptions, tuple[Buyer, ...]]:
    """The committed config as the analyses receive it."""
    raw_a = json.loads((REPO_ROOT / "config" / "assumptions.json").read_text(encoding="utf-8"))
    raw_b = json.loads((REPO_ROOT / "config" / "buyers.json").read_text(encoding="utf-8"))
    assumptions = parse_assumptions(raw_a)
    return world_from_assumptions(assumptions), assumptions, parse_buyers(raw_b, assumptions)


def misspecification_with(monkeypatch, gains):
    """misspecification() with its five simulated gains replaced by fixed numbers.

    Call order: nominal, world 25% faster, world 25% slower, processor pays 25% less,
    processor pays 25% more.
    """
    ordered = iter(gains)
    monkeypatch.setattr(sensitivity, "_gain", lambda *args, **kwargs: next(ordered))
    world, assumptions, buyers = committed()
    return sensitivity.misspecification(world, assumptions, buyers, 5, classifier=_STAND_IN_CLASSIFIER)


def value_of_model_with(monkeypatch, totals):
    """value_of_model() with each arm's total per run replaced by a fixed number.

    `totals` is keyed by the seed offset simulate_arm is called with:
    0 baseline, 1 no model, 2 real model, 3 oracle.
    """
    monkeypatch.setattr(sensitivity, "sample_stock", lambda world, n_runs: [[] for _ in range(n_runs)])

    def fake_arm(arm, stock, world, assumptions, buyers, *, world_buyers=None, classify=None, seed_offset=0):
        return [
            RunResult(
                revenue=totals[seed_offset], routed_value=0.0, binned_kg=10.0, recovered_kg=0.0, starting_kg=100.0
            )
            for _ in stock
        ]

    monkeypatch.setattr(sensitivity, "simulate_arm", fake_arm)
    world, assumptions, buyers = committed()
    return sensitivity.value_of_model(world, assumptions, buyers, 5, classifier=_STAND_IN_CLASSIFIER)


class TestMisspecificationSentence:
    def test_a_gain_that_survives_is_reported_as_surviving(self, monkeypatch):
        result = misspecification_with(monkeypatch, [5.63, 5.7, 1.4, 3.0, 16.58])
        assert result["worst_case_gain_pct"] == 1.4
        assert result["headline"] == (
            "Even when the engine's assumptions are wrong by 25%, the earlier design still recovered "
            "1.4% more than selling and binning."
        )

    def test_a_small_gain_is_not_rounded_to_zero(self, monkeypatch):
        result = misspecification_with(monkeypatch, [5.63, 5.7, 0.28, 3.0, 16.58])
        assert "0.3% more than selling and binning" in result["headline"]
        assert "0% more" not in result["headline"]

    def test_a_gain_that_does_not_survive_says_so_and_names_the_error(self, monkeypatch):
        result = misspecification_with(monkeypatch, [5.63, 5.7, 0.28, -5.32, 16.58])
        assert result["worst_case_gain_pct"] == -5.32
        assert result["headline"] == (
            "The gain does not survive every 25% error: when the processor pays 25% less "
            "than the engine assumes, the earlier design recovered 5.3% less than selling and binning."
        )

    def test_a_slower_world_can_be_the_error_that_breaks_it(self, monkeypatch):
        result = misspecification_with(monkeypatch, [5.63, 5.7, -2.0, 1.0, 16.58])
        assert "produce spoils 25% more slowly than the engine assumes" in result["headline"]
        assert "2.0% less" in result["headline"]

    @pytest.mark.parametrize(
        "gains",
        [[-3.34, 3.89, 5.63, 4.64, 7.94], [5.63, 5.7, 0.28, -5.32, 16.58], [1.0, 2.0, 3.0, 4.0, 5.0]],
    )
    def test_the_word_more_is_only_used_for_a_gain(self, monkeypatch, gains):
        result = misspecification_with(monkeypatch, gains)
        if result["worst_case_gain_pct"] <= 0:
            assert "more than selling" not in result["headline"]
            assert "still recovered" not in result["headline"]
        else:
            assert "less than selling" not in result["headline"]


class TestValueOfModelSentence:
    def test_a_perfect_model_that_earns_less_is_reported_as_earning_less(self, monkeypatch):
        result = value_of_model_with(monkeypatch, {0: 100_000.0, 1: 95_000.0, 2: 108_000.0, 3: 106_000.0})
        assert result["model_worth_rwf_vs_no_model"] == 13_000.0
        assert result["headline"] == (
            "In the earlier design, across 5 simulated vendors, each followed for 14 days, giving the engine "
            "the photo check's probabilities was worth 13,000 RWF per vendor over assuming every batch is "
            "deteriorating, and telling it the true condition every time did not earn more: "
            "it made 2,000 RWF less in this simulation."
        )

    def test_a_run_is_never_called_a_week(self, monkeypatch):
        """One run follows a vendor for the 14-day horizon, so a rate "per week"
        would overstate it twofold."""
        result = value_of_model_with(monkeypatch, {0: 100_000.0, 1: 95_000.0, 2: 108_000.0, 3: 106_000.0})
        assert "week" not in result["headline"].lower()
        assert "each followed for 14 days" in result["headline"]

    def test_a_perfect_model_that_earns_more_is_reported_as_earning_more(self, monkeypatch):
        result = value_of_model_with(monkeypatch, {0: 100_000.0, 1: 95_000.0, 2: 108_000.0, 3: 112_000.0})
        assert result["headline"].endswith("and telling it the true condition every time was worth 4,000 RWF more.")

    def test_a_classifier_that_loses_to_no_model_is_not_called_worth_something(self, monkeypatch):
        result = value_of_model_with(monkeypatch, {0: 100_000.0, 1: 95_000.0, 2: 93_000.0, 3: 100_000.0})
        assert result["model_worth_rwf_vs_no_model"] == -2_000.0
        assert "did not pay off: 2,000 RWF per vendor less" in result["headline"]
        assert "is worth" not in result["headline"]


class TestWhichWorkflowTheSentencesDescribe:
    """On the Impact screen "Salvage" is the app. The simulated arm is the earlier design,
    the engine on the photo check's probabilities, and every sentence has to say so."""

    @pytest.mark.parametrize("gains", [[5.63, 5.7, 1.4, 3.0, 16.58], [5.63, 5.7, 0.28, -5.32, 16.58]])
    def test_the_misspecification_sentence_names_the_earlier_design_and_never_salvage(self, monkeypatch, gains):
        headline = misspecification_with(monkeypatch, gains)["headline"]
        assert "the earlier design" in headline
        assert "salvage" not in headline.lower()

    @pytest.mark.parametrize(
        "totals",
        [
            {0: 100_000.0, 1: 95_000.0, 2: 108_000.0, 3: 106_000.0},
            {0: 100_000.0, 1: 95_000.0, 2: 108_000.0, 3: 112_000.0},
            {0: 100_000.0, 1: 95_000.0, 2: 93_000.0, 3: 100_000.0},
        ],
    )
    def test_the_value_sentence_names_the_earlier_design_and_never_salvage(self, monkeypatch, totals):
        headline = value_of_model_with(monkeypatch, totals)["headline"]
        assert headline.startswith("In the earlier design, across 5 simulated vendors")
        assert "salvage" not in headline.lower()
