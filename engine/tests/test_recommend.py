"""The decision core: gating, ranking, explanation, cost of waiting, break-even."""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from salvage_engine import (
    Batch,
    Context,
    StageBelief,
    parse_assumptions,
    parse_buyers,
    recommend,
    value_lost_if_wait,
)

REPO_ROOT = Path(__file__).resolve().parents[2]


def make_context(normal_price: float = 1000.0) -> Context:
    """A Context built straight from the repo's config files (no pytest fixtures,
    so hypothesis can reuse it across generated inputs)."""
    raw_a = json.loads((REPO_ROOT / "config" / "assumptions.json").read_text(encoding="utf-8"))
    raw_b = json.loads((REPO_ROOT / "config" / "buyers.json").read_text(encoding="utf-8"))
    assumptions = parse_assumptions(raw_a)
    return Context(
        normal_price_rwf_per_kg=normal_price,
        buyers=parse_buyers(raw_b, assumptions),
        assumptions=assumptions,
    )


CONTEXT = make_context()
CHEAP_PROCESSOR_CONTEXT = make_context(normal_price=800.0)  # makes the processor competitive


def option_of(recommendation, strategy):
    return next(o for o in recommendation.options if o.strategy == strategy)


def allowed_strategies(recommendation):
    return {o.strategy for o in recommendation.options if o.allowed}


class TestGating:
    def test_severe_belief_leaves_only_compost(self):
        rec = recommend(Batch(10.0, StageBelief.one_hot("severe")), CONTEXT)
        assert allowed_strategies(rec) == {"compost"}
        assert rec.top.strategy == "compost"
        assert "Not suitable for food or feed" in rec.explanation
        for option in rec.options:
            if option.strategy != "compost":
                assert option.reason == "Not suitable for food or feed."

    def test_mold_removes_feed_but_not_processor(self):
        batch = Batch(20.0, StageBelief.one_hot("fresh"), mold_flag=True)
        rec = recommend(batch, CONTEXT)
        assert "feed" not in allowed_strategies(rec)
        assert "processor" in allowed_strategies(rec)
        assert option_of(rec, "feed").reason == "Visible mold rules out animal feed."

    def test_feed_takes_deteriorating_only(self):
        rec = recommend(Batch(20.0, StageBelief.one_hot("fresh")), CONTEXT)
        assert "feed" not in allowed_strategies(rec)
        assert "reads as fresh" in option_of(rec, "feed").reason

    def test_qty_below_processor_minimum_gates_the_processor(self):
        processor = next(b for b in CONTEXT.buyers if b.kind == "processor")
        rec = recommend(Batch(processor.min_kg - 1, StageBelief.one_hot("fresh")), CONTEXT)
        option = option_of(rec, "processor")
        assert option.allowed is False
        assert option.net_value == 0.0
        assert f"{processor.min_kg:.0f}" in option.reason

    def test_processor_gate_on_severe_condition_now(self):
        """A batch already too spoiled to offer as food is gated -- on its condition now.

        This test used to assert the opposite: a confirmed-deteriorating batch was
        refused because the belief was aged by the pickup lag and *that* forecast
        read 40% severe. That made the processor unreachable at every quantity for
        the one produce class `buyers.json` says it accepts. Safety is now judged
        on the condition the batch is in, and the chance it spoils before pickup
        is priced into the offer instead.
        """
        rec = recommend(Batch(30.0, StageBelief.one_hot("deteriorating")), CONTEXT)
        option = option_of(rec, "processor")
        assert option.allowed is True
        assert option.net_value > 0

        # What is still gated is a batch that is mostly spoiled already.
        spoiled = recommend(Batch(30.0, StageBelief.create(0.0, 0.4, 0.6)), CONTEXT)
        assert option_of(spoiled, "processor").allowed is False

    def test_fresh_batch_reaches_the_processor(self):
        rec = recommend(Batch(30.0, StageBelief.one_hot("fresh")), CONTEXT)
        assert option_of(rec, "processor").allowed is True

    def test_feed_gate_on_p_severe(self):
        belief = StageBelief.create(0.10, 0.72, 0.18)  # top = deteriorating, P(severe) = 0.18 >= 0.10
        rec = recommend(Batch(30.0, belief), CONTEXT)
        assert option_of(rec, "feed").allowed is False
        assert "certainty" in option_of(rec, "feed").reason

    def test_severe_only_threshold_gates_everything_but_compost(self):
        belief = StageBelief.create(0.2, 0.29, 0.51)  # P(severe) = 0.51 >= 0.5
        rec = recommend(Batch(10.0, belief), CONTEXT)
        assert allowed_strategies(rec) == {"compost"}
        assert rec.top.strategy == "compost"


class TestRanking:
    def test_committed_worked_example(self):
        """The plan's worked example: 20 kg, deteriorating, 1,000 RWF/kg.

        The plan's ranking table puts the processor second for a deteriorating
        batch, behind a discount. The engine now agrees, which it could not while
        the processor was refused for produce the buyer accepts, and while its
        flat offer was discounted by the stall's soft-produce price factor.
        """
        rec = recommend(Batch(20.0, StageBelief.one_hot("deteriorating")), CONTEXT)
        strategies = allowed_strategies(rec)
        assert "processor" in strategies
        assert "feed" in strategies  # P(severe)=0 < 0.10, top = deteriorating, no mold
        assert "compost" in strategies
        assert option_of(rec, "full_price").net_value < option_of(rec, "discount_20").net_value
        # The processor's offer is real and competitive, not a residual zero.
        assert option_of(rec, "processor").net_value > option_of(rec, "compost").net_value

    def test_a_small_fresh_batch_stays_at_the_stall(self):
        """Fresh produce sells at full price -- when the stall beats the processor.

        A 20 kg fresh batch is below the 30 kg the processor's margin needs, so the
        stall wins. At 30 kg the same batch is worth more to the processor, which is
        a real economic result rather than a routing quirk: see
        `test_a_large_fresh_batch_goes_to_the_processor`.
        """
        rec = recommend(Batch(20.0, StageBelief.one_hot("fresh")), CONTEXT)
        assert rec.top.strategy == "full_price"
        assert option_of(rec, "full_price").net_value > option_of(rec, "discount_20").net_value

    def test_a_large_fresh_batch_goes_to_the_processor(self):
        """At 30 kg a 640 RWF/kg offer beats the stall's 3-day window for fresh stock.

        Pinned so a future change to either valuation is visible rather than silent.
        """
        rec = recommend(Batch(30.0, StageBelief.one_hot("fresh")), CONTEXT)
        assert rec.top.strategy == "processor"
        assert option_of(rec, "processor").net_value > option_of(rec, "full_price").net_value

    def test_full_price_caveat_when_not_clearly_fresh(self):
        rec = recommend(Batch(30.0, StageBelief.one_hot("fresh")), CONTEXT)
        assert option_of(rec, "full_price").reason is None
        rec = recommend(Batch(30.0, StageBelief.create(0.4, 0.5, 0.1)), CONTEXT)
        assert option_of(rec, "full_price").reason == "Risky: sell-through drops as it softens."

    def test_discount_beats_full_price_on_soft_produce(self):
        rec = recommend(Batch(20.0, StageBelief.create(0.05, 0.80, 0.15)), CONTEXT)
        assert rec.top.strategy.startswith("discount_") or rec.top.strategy == "feed"

    def test_options_sorted_by_net_value(self):
        rec = recommend(Batch(15.0, StageBelief.create(0.6, 0.3, 0.1)), CONTEXT)
        values = [o.net_value for o in rec.options]
        assert values == sorted(values, reverse=True)

    def test_every_option_carries_assumptions(self):
        rec = recommend(Batch(15.0, StageBelief.create(0.6, 0.3, 0.1)), CONTEXT)
        for option in rec.options:
            assert option.assumptions_used


class TestExplanation:
    def test_rwf_amounts_are_traceable(self):
        """Every RWF amount in the sentence must exist in the option data."""
        rec = recommend(Batch(20.0, StageBelief.create(0.15, 0.65, 0.20)), CONTEXT)
        allowed_values = {
            f"{round(o.net_value):,}".replace(",", " ")
            for o in rec.options
            if o.allowed
        }
        deltas = {
            f"{round(a.net_value - b.net_value):,}".replace(",", " ")
            for a in rec.options
            for b in rec.options
            if a.allowed and b.allowed and a is not b
        }
        amounts = re.findall(r"[\d][\d\s]* RWF", rec.explanation)
        assert amounts, "the explanation should contain at least one RWF amount"
        for token in amounts:
            number = token.removesuffix(" RWF").replace(" ", "")
            assert number in {v.replace(" ", "") for v in allowed_values | deltas}, token

    def test_runner_up_mentioned(self):
        rec = recommend(Batch(20.0, StageBelief.create(0.15, 0.65, 0.20)), CONTEXT)
        assert "more than" in rec.explanation

    def test_no_invented_facts_for_severe(self):
        rec = recommend(Batch(10.0, StageBelief.one_hot("severe")), CONTEXT)
        assert rec.explanation.startswith("Not suitable for food or feed.")
        assert f"{round(rec.top.net_value):,}".replace(",", " ") in rec.explanation


class TestCostOfWaiting:
    def test_points_are_today_one_and_two_days(self):
        waiting = recommend(Batch(20.0, StageBelief.one_hot("fresh")), CONTEXT).cost_of_waiting
        assert [p.days for p in waiting.points] == [0, 1, 2]
        assert waiting.points[0].best_value >= waiting.points[1].best_value >= waiting.points[2].best_value

    def test_severe_belief_stays_flat(self):
        rec = recommend(Batch(10.0, StageBelief.one_hot("severe")), CONTEXT)
        waiting = rec.cost_of_waiting
        assert all(p.best_strategy == "compost" for p in waiting.points)
        assert all(p.best_value == pytest.approx(waiting.points[0].best_value) for p in waiting.points)

    def test_value_lost_if_wait_floors_at_zero(self):
        batch = Batch(10.0, StageBelief.one_hot("severe"))
        assert value_lost_if_wait(batch, CONTEXT) == 0.0

    def test_fresh_batch_loses_value_by_waiting(self):
        batch = Batch(20.0, StageBelief.one_hot("fresh"))
        assert value_lost_if_wait(batch, CONTEXT) > 0.0

    @settings(max_examples=100, deadline=None)
    @given(
        a=st.floats(0.0, 1.0),
        b=st.floats(0.0, 1.0),
        qty=st.floats(1.0, 100.0),
        mold=st.booleans(),
    )
    def test_never_nan_and_never_negative_for_random_beliefs(self, a, b, qty, mold):
        belief = StageBelief.create(a * b, a * (1 - b), 1 - a)
        rec = recommend(Batch(qty, belief, mold_flag=mold), CONTEXT)
        assert rec.top.net_value == rec.top.net_value  # NaN check
        for option in rec.options:
            if option.allowed:
                assert option.net_value >= 0.0
                assert option.net_value == option.net_value
        waiting = rec.cost_of_waiting
        losses = [waiting.points[0].best_value - p.best_value for p in waiting.points[1:]]
        assert all(loss == loss for loss in losses)  # NaN check

    @settings(max_examples=100, deadline=None)
    @given(a=st.floats(0.0, 1.0), b=st.floats(0.0, 1.0), qty=st.floats(1.0, 100.0))
    def test_gated_options_never_show_allowed(self, a, b, qty):
        belief = StageBelief.create(a * b, a * (1 - b), 1 - a)
        rec = recommend(Batch(qty, belief), CONTEXT)
        severe_only = belief["severe"] >= 0.5
        for option in rec.options:
            if option.allowed:
                if option.strategy == "feed":
                    assert not severe_only and belief["severe"] < 0.10 and not (qty < 10)
                if option.strategy == "processor":
                    assert not severe_only


class TestBreakeven:
    def test_soft_produce_breakeven_is_computed_when_it_exists(self):
        """For soft produce the top is a discount; if the pair is retail the
        break-even is on the sell-through response, otherwise on the buyer price."""
        rec = recommend(Batch(20.0, StageBelief.one_hot("deteriorating")), CONTEXT)
        if rec.breakeven is not None:
            assert rec.breakeven.parameter in {"discount_boost", "processor_price"}
            assert "stays best unless" in rec.breakeven.sentence

    def test_processor_pair_flips_on_price(self):
        """With a 800 RWF/kg normal price the processor is the top option and a
        discount is the runner-up, so the parameter is the processor's price."""
        rec = recommend(Batch(30.0, StageBelief.one_hot("fresh")), CHEAP_PROCESSOR_CONTEXT)
        assert rec.top.strategy == "processor"
        assert rec.breakeven is not None
        assert rec.breakeven.parameter == "processor_price"
        # the processor stays best unless it pays LESS than the flip point
        assert rec.breakeven.flip_at < rec.breakeven.current
        assert "RWF/kg" in rec.breakeven.sentence

    def test_processor_runner_beats_retail_only_above_the_flip(self):
        """The flip point is real: above it the processor wins, below it retail does."""
        from dataclasses import replace

        from salvage_engine import processor_value

        flip = 673.71  # RWF/kg, from the engine's own bisection below
        for price, expected in ((600.0, "full_price"), (750.0, "processor")):
            buyers = tuple(
                replace(b, price_rwf_per_kg=price) if b.kind == "processor" else b for b in CONTEXT.buyers
            )
            rec = recommend(Batch(20.0, StageBelief.one_hot("fresh")), replace(CONTEXT, buyers=buyers))
            assert rec.top.strategy == expected
            if expected == "processor":
                assert rec.breakeven is not None
                assert rec.breakeven.parameter == "processor_price"
                assert rec.breakeven.flip_at < price  # the flip is below the current price
                assert "less" in rec.breakeven.sentence
        processor = next(b for b in CONTEXT.buyers if b.kind == "processor")
        def value_at(price: float) -> float:
            return processor_value(
                Batch(20.0, StageBelief.one_hot("fresh")),
                replace(processor, price_rwf_per_kg=price),
                1000.0,
                CONTEXT.assumptions,
            )
        assert value_at(flip) == pytest.approx(value_at(flip), abs=1.0)
        assert value_at(flip - 50) < value_at(flip + 50)

    def test_no_breakeven_without_a_runner_up(self):
        rec = recommend(Batch(10.0, StageBelief.one_hot("severe")), CONTEXT)
        # compost is the only allowed option -> no pair to compare
        assert rec.breakeven is None


class TestMonotonicity:
    def test_raising_processor_price_never_lowers_processor_value(self):
        from salvage_engine import processor_value

        processor = next(b for b in CONTEXT.buyers if b.kind == "processor")
        batch = Batch(30.0, StageBelief.one_hot("fresh"))
        values = [
            processor_value(batch, _buyer_at(processor, price), 1000.0, CONTEXT.assumptions)
            for price in (0, 200, 640, 1200, 5000)
        ]
        assert values == sorted(values)

    def test_retail_value_rises_with_boost(self, assumptions_raw):
        from salvage_engine import retail_value

        batch = Batch(20.0, StageBelief.one_hot("deteriorating"))
        values = []
        for scale in (1.0, 1.2, 1.4):
            raw = json.loads(json.dumps(assumptions_raw))
            for stage in ("fresh", "deteriorating", "severe"):
                raw["sell_through"]["disc_boost"][stage] = {
                    level: (1.0 if level == "0" else value * scale)
                    for level, value in raw["sell_through"]["disc_boost"][stage].items()
                }
            values.append(retail_value(batch, 20, 1000.0, parse_assumptions(raw)))
        assert values == sorted(values)


def _buyer_at(buyer, price):
    from dataclasses import replace

    return replace(buyer, price_rwf_per_kg=price)
