"""Sell-through rates and the retail roll-forward, checked against an exact hand calculation.

The expected values below were computed independently in exact rational
arithmetic (Python Fraction) directly from config/assumptions.json, then
embedded here as decimals. If the config changes, recompute them.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from salvage_engine import Batch, StageBelief, daily_rate, expected_price_factor, expected_rate, retail_value
from salvage_engine.config import parse_assumptions

REPO_ROOT = Path(__file__).resolve().parents[2]

# Exact hand-computed expected revenue (RWF) for a 20 kg batch at 1,000 RWF/kg
# over the 3-day window, p_fresh_to_det=0.30, p_det_to_severe=0.40.
HAND_CALC = {
    # exact values recomputed from config/assumptions.json (see the module docstring)
    ("fresh", 0): 10969.6059252,
    ("fresh", 10): 10478.663109042263,
    ("fresh", 20): 10042.01783141796,
    ("fresh", 30): 9196.616561861736,
    ("deteriorating", 0): 2902.17854976,
    ("deteriorating", 10): 3348.642706126848,
    ("deteriorating", 20): 3820.611314171904,
    ("deteriorating", 30): 3701.575880153088,
}


@pytest.fixture(scope="module")
def a():
    raw = json.loads((REPO_ROOT / "config" / "assumptions.json").read_text(encoding="utf-8"))
    return parse_assumptions(raw)


class TestHandCalc:
    """The committed hand calculation: the retail value function must reproduce it."""

    @pytest.mark.parametrize(("stage", "discount"), sorted(HAND_CALC))
    def test_matches_exact_arithmetic(self, a, stage, discount):
        batch = Batch(20.0, StageBelief.one_hot(stage))
        value = retail_value(batch, discount, 1000.0, a)
        assert value == pytest.approx(HAND_CALC[(stage, discount)], abs=1e-6)

    def test_fresh_ordering_matches_the_worked_example(self, a):
        """Fresh 20 kg: full price is the top retail option, as the plan's example says."""
        batch = Batch(20.0, StageBelief.one_hot("fresh"))
        values = {d: retail_value(batch, d, 1000.0, a) for d in (0, 10, 20, 30)}
        assert max(values, key=values.get) == 0
        assert values[0] > values[10] > values[20] > values[30]

    def test_deteriorating_ordering(self, a):
        """Deteriorating 20 kg: discount 20% is the top retail option."""
        batch = Batch(20.0, StageBelief.one_hot("deteriorating"))
        values = {d: retail_value(batch, d, 1000.0, a) for d in (0, 10, 20, 30)}
        assert max(values, key=values.get) == 20
        assert values[0] < values[10] < values[20] > values[30]


class TestScaling:
    def test_linear_in_quantity(self, a):
        batch_10 = Batch(10.0, StageBelief.one_hot("deteriorating"))
        batch_40 = Batch(40.0, StageBelief.one_hot("deteriorating"))
        assert retail_value(batch_40, 20, 1000.0, a) == pytest.approx(
            4 * retail_value(batch_10, 20, 1000.0, a), rel=1e-9
        )

    def test_linear_in_price(self, a):
        batch = Batch(15.0, StageBelief.create(0.2, 0.6, 0.2))
        assert retail_value(batch, 10, 2000.0, a) == pytest.approx(2 * retail_value(batch, 10, 1000.0, a), rel=1e-9)

    def test_ignores_mold_flag(self, a):
        batch = Batch(9.0, StageBelief.one_hot("deteriorating"))
        assert retail_value(batch, 20, 1000.0, a) == pytest.approx(
            retail_value(Batch(9.0, StageBelief.one_hot("deteriorating"), mold_flag=True), 20, 1000.0, a)
        )

    def test_days_since_scan_ages_the_belief_first(self, a):
        from salvage_engine.stages import advance

        aged = Batch(20.0, StageBelief.one_hot("fresh"), days_since_scan=1)
        pre_aged = Batch(20.0, advance(StageBelief.one_hot("fresh"), 1, a.stage_dynamics))
        assert retail_value(aged, 20, 1000.0, a) == pytest.approx(retail_value(pre_aged, 20, 1000.0, a), rel=1e-9)

    def test_zero_price_is_worth_zero(self, a):
        batch = Batch(30.0, StageBelief.one_hot("fresh"))
        assert retail_value(batch, 20, 0.0, a) == 0.0

    def test_negative_price_rejected(self, a):
        with pytest.raises(ValueError, match="normal_price"):
            retail_value(Batch(5.0, StageBelief.one_hot("fresh")), 20, -1.0, a)


class TestSellThrough:
    def test_daily_rate_capped(self, a):
        # deteriorating at 30%: 0.12 * 1.90 = 0.228; the cap only binds above 0.9
        assert daily_rate("deteriorating", 30, a.sell_through) == pytest.approx(0.228)

    def test_unknown_stage_rejected(self, a):
        with pytest.raises(ValueError, match="unknown stage"):
            daily_rate("rotten", 10, a.sell_through)

    def test_unknown_discount_rejected(self, a):
        with pytest.raises(ValueError, match="boost"):
            daily_rate("fresh", 15, a.sell_through)

    def test_expected_rate_averages_over_belief(self, a):
        belief = StageBelief.create(0.5, 0.5, 0.0)
        fresh_rate = daily_rate("fresh", 0, a.sell_through)
        det_rate = daily_rate("deteriorating", 0, a.sell_through)
        assert expected_rate(belief, 0, a.sell_through) == pytest.approx(0.5 * fresh_rate + 0.5 * det_rate)

    def test_expected_price_factor_severe_belief_is_zero(self, a):
        assert expected_price_factor(StageBelief.one_hot("severe"), a.sell_through) == 0.0

    def test_rate_never_exceeds_cap_for_any_configured_discount(self, a):
        for stage in ("fresh", "deteriorating", "severe"):
            for discount in a.retail.discounts_pct:
                assert daily_rate(stage, discount, a.sell_through) <= a.sell_through.rate_cap


class TestConfigConsistency:
    def test_placeholder_config_matches_the_build_plan(self, a):
        """The Dec 9 config is the plan's section 3 placeholder set, verbatim."""
        assert a.stage_dynamics.p_fresh_to_deteriorating == 0.30
        assert a.stage_dynamics.p_deteriorating_to_severe == 0.40
        assert dict(a.sell_through.base_rate) == {"fresh": 0.30, "deteriorating": 0.12, "severe": 0.0}
        assert dict(a.sell_through.discount_boost["deteriorating"]) == {0: 1.0, 10: 1.30, 20: 1.70, 30: 1.90}
        assert a.sell_through.rate_cap == 0.9
        assert dict(a.sell_through.price_factor) == {"fresh": 1.0, "deteriorating": 0.85, "severe": 0.0}
        assert a.retail.horizon_days == 3
        assert a.retail.discounts_pct == (10, 20, 30)
        assert a.gates.processor_max_p_severe == 0.15
        assert a.gates.feed_max_p_severe == 0.10
        assert a.gates.severe_only_compost_p_severe == 0.5
        assert a.processor_pickup_lag_days == 1
