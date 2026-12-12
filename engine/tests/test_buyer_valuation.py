"""How a buyer's offer is valued, and when a buyer is allowed to see the batch.

Two defects from the audit, both in the same corner of the engine:

1. **Pricing.** `processor_value` multiplied the buyer's flat price by the stall's
   `price_factor` for the batch's *aged* belief. A batch certain to be
   deteriorating, offered at 640 RWF/kg, was valued at `0.51 x 640` -- 326 RWF/kg
   -- because the belief had also aged a day and the severe share was priced at
   zero. `buyers.json` gives each buyer one price, and `feed_value` already
   treated its buyer's price as flat.

2. **Eligibility.** The processor's gate compared the *lag-aged* forecast against
   the severe limit before checking the condition, so a confirmed-deteriorating
   batch read 40% severe after one day and was refused at every quantity, while
   `buyers.json` says the processor accepts `fresh` and `deteriorating`.

These tests pin the corrected semantics at their boundaries.
"""

from __future__ import annotations

import json
from dataclasses import replace
from pathlib import Path

import pytest

from salvage_engine import (
    Batch,
    Context,
    StageBelief,
    parse_assumptions,
    parse_buyers,
    parse_prices,
    recommend,
    value_lost_if_wait,
)
from salvage_engine.strategies import feed_value, processor_value

REPO_ROOT = Path(__file__).resolve().parents[2]


def load_context() -> Context:
    raw_a = json.loads((REPO_ROOT / "config" / "assumptions.json").read_text(encoding="utf-8"))
    raw_b = json.loads((REPO_ROOT / "config" / "buyers.json").read_text(encoding="utf-8"))
    raw_p = json.loads((REPO_ROOT / "config" / "prices.json").read_text(encoding="utf-8"))
    assumptions = parse_assumptions(raw_a)
    return Context(
        normal_price_rwf_per_kg=parse_prices(raw_p).normal_price_rwf_per_kg,
        buyers=parse_buyers(raw_b, assumptions),
        assumptions=assumptions,
    )


CONTEXT = load_context()
PROCESSOR = next(b for b in CONTEXT.buyers if b.kind == "processor")
FEED = next(b for b in CONTEXT.buyers if b.kind == "feed")


def option_of(recommendation, strategy: str):
    return next(o for o in recommendation.options if o.strategy == strategy)


def processor(batch: Batch, buyer=PROCESSOR) -> float:
    """The processor's value for a batch, at the configured price and assumptions."""
    return processor_value(batch, buyer, CONTEXT.normal_price_rwf_per_kg, CONTEXT.assumptions)


class TestAFlatOfferIsValuedFlat:
    def test_a_certain_fresh_batch_earns_the_whole_offer(self):
        """Fresh produce survives the pickup lag, so nothing is lost to spoilage."""
        batch = Batch(30.0, StageBelief.one_hot("fresh"), batch_id="t")
        handling = CONTEXT.assumptions.costs.handling_rwf_per_kg
        expected = 30.0 * PROCESSOR.price_rwf_per_kg - PROCESSOR.transport_rwf - 30 * handling
        assert processor(batch) == pytest.approx(expected)

    def test_the_stalls_soft_produce_factor_is_not_applied(self):
        """The audit's number: 640/kg was being paid as 326/kg for deteriorating stock."""
        batch = Batch(100.0, StageBelief.one_hot("deteriorating"), batch_id="t")
        a = CONTEXT.assumptions
        value = processor_value(batch, PROCESSOR, CONTEXT.normal_price_rwf_per_kg, a)
        naive_flat = 100.0 * PROCESSOR.price_rwf_per_kg - PROCESSOR.transport_rwf - 100 * a.costs.handling_rwf_per_kg
        # Not the flat offer: the batch may spoil before pickup, so acceptance is priced.
        assert value < naive_flat
        # But decisively more than the old formula, which applied a 0.51 price factor.
        old = 100.0 * PROCESSOR.price_rwf_per_kg * 0.51 - PROCESSOR.transport_rwf - 100 * a.costs.handling_rwf_per_kg
        assert value > old

    def test_acceptance_falls_as_the_pickup_lag_grows(self):
        """The lag models inspection risk, so a longer lag is worth less, monotonically."""
        batch = Batch(50.0, StageBelief.one_hot("deteriorating"), batch_id="t")
        values = [
            processor(batch, replace(PROCESSOR, pickup_lag_days=days))
            for days in (0, 1, 2, 3)
        ]
        assert values == sorted(values, reverse=True)
        assert values[0] > values[-1]

    def test_a_zero_lag_pays_the_full_offer(self):
        batch = Batch(50.0, StageBelief.one_hot("deteriorating"), batch_id="t")
        a = CONTEXT.assumptions
        immediate = replace(PROCESSOR, pickup_lag_days=0)
        expected = 50.0 * immediate.price_rwf_per_kg - immediate.transport_rwf - 50 * a.costs.handling_rwf_per_kg
        assert processor(batch, immediate) == pytest.approx(expected)

    def test_a_buyer_that_accepts_more_stages_is_not_penalised_for_them(self):
        """Acceptance is read from the buyer's own stages, not hardcoded to 'not severe'.

        `Buyer` refuses severe produce for a food or feed buyer, so the widest a
        processor can be is fresh + deteriorating. A stricter buyer (fresh only)
        loses the deteriorating share at pickup and must be valued lower.
        """
        batch = Batch(40.0, StageBelief.create(0.2, 0.8, 0.0), batch_id="t", days_since_scan=0)
        wide = replace(PROCESSOR, accepted_stages=frozenset({"fresh", "deteriorating"}), pickup_lag_days=1)
        narrow = replace(PROCESSOR, accepted_stages=frozenset({"fresh"}), pickup_lag_days=1)
        wide_value = processor(batch, wide)
        narrow_value = processor(batch, narrow)
        assert wide_value > narrow_value

    def test_raising_the_price_never_lowers_the_value(self):
        batch = Batch(30.0, StageBelief.create(0.3, 0.5, 0.2), batch_id="t")
        values = [
            processor(batch, replace(PROCESSOR, price_rwf_per_kg=p))
            for p in (100, 400, 640, 900)
        ]
        assert values == sorted(values)

    def test_costs_are_still_deducted(self):
        batch = Batch(30.0, StageBelief.one_hot("fresh"), batch_id="t")
        a = CONTEXT.assumptions
        with_costs = processor_value(batch, PROCESSOR, CONTEXT.normal_price_rwf_per_kg, a)
        free = processor(batch, replace(PROCESSOR, transport_rwf=0))
        assert free - with_costs == pytest.approx(PROCESSOR.transport_rwf)

    def test_the_feed_buyer_keeps_its_flat_price(self):
        """The precedent the processor now follows."""
        batch = Batch(20.0, StageBelief.one_hot("deteriorating"), batch_id="t")
        expected = 20.0 * FEED.price_rwf_per_kg - FEED.transport_rwf
        assert feed_value(batch, FEED, CONTEXT.assumptions) == pytest.approx(expected)


class TestTheProcessorIsOfferedTheProduceItAccepts:
    def test_confirmed_deteriorating_can_reach_the_processor(self):
        """The audit's reproduction: refused at every quantity before this fix."""
        for qty in (20, 30, 50, 100):
            rec = recommend(Batch(float(qty), StageBelief.one_hot("deteriorating"), batch_id="t"), CONTEXT)
            option = option_of(rec, "processor")
            assert option.allowed is True, f"{qty} kg was refused: {option.reason}"
            assert option.net_value > 0

    def test_confirmed_fresh_can_reach_the_processor(self):
        rec = recommend(Batch(30.0, StageBelief.one_hot("fresh"), batch_id="t"), CONTEXT)
        assert option_of(rec, "processor").allowed is True

    def test_the_minimum_quantity_still_gates(self):
        below = PROCESSOR.min_kg - 1
        rec = recommend(Batch(below, StageBelief.one_hot("fresh"), batch_id="t"), CONTEXT)
        option = option_of(rec, "processor")
        assert option.allowed is False
        assert f"{PROCESSOR.min_kg:.0f}" in option.reason

    def test_severely_spoiled_stock_is_still_refused(self):
        """A batch that is mostly spoiled now is not food now, whatever the lag.

        At P(severe) >= 0.5 the engine takes the whole food path off the table and
        says so once, in the safety message, rather than per buyer.
        """
        rec = recommend(Batch(40.0, StageBelief.create(0.0, 0.4, 0.6), batch_id="t"), CONTEXT)
        assert option_of(rec, "processor").allowed is False
        assert option_of(rec, "processor").reason == "Not suitable for food or feed."

    def test_a_gated_processor_reports_the_configured_limit(self):
        """Below the 'only compost' line but above the processor limit: a per-buyer reason."""
        gate = CONTEXT.assumptions.gates.processor_max_p_severe
        belief = StageBelief.create(0.0, 1 - (gate + 0.05), gate + 0.05)
        rec = recommend(Batch(40.0, belief, batch_id="t"), CONTEXT)
        option = option_of(rec, "processor")
        assert option.allowed is False
        assert "severely spoiled" in option.reason

    def test_the_gate_boundary_matches_the_configured_limit(self):
        gate = CONTEXT.assumptions.gates.processor_max_p_severe
        just_under = StageBelief.create(0.0, 1 - (gate - 0.01), gate - 0.01)
        just_over = StageBelief.create(0.0, 1 - (gate + 0.01), gate + 0.01)
        assert option_of(recommend(Batch(30.0, just_under, batch_id="a"), CONTEXT), "processor").allowed is True
        assert option_of(recommend(Batch(30.0, just_over, batch_id="b"), CONTEXT), "processor").allowed is False

    def test_a_buyer_that_accepts_only_fresh_still_refuses_soft_stock(self):
        strict = replace(PROCESSOR, accepted_stages=frozenset({"fresh"}))
        others = [b for b in CONTEXT.buyers if b.kind != "processor"]
        context = Context(CONTEXT.normal_price_rwf_per_kg, (strict, *others), CONTEXT.assumptions)
        rec = recommend(Batch(40.0, StageBelief.one_hot("deteriorating"), batch_id="t"), context)
        option = option_of(rec, "processor")
        assert option.allowed is False
        assert "take fresh produce" in option.reason


class TestTheRankingFollowsTheConfiguredOffers:
    def test_a_deteriorating_batch_sees_a_competitive_processor_offer(self):
        rec = recommend(Batch(20.0, StageBelief.one_hot("deteriorating"), batch_id="t"), CONTEXT)
        processor = option_of(rec, "processor")
        compost = option_of(rec, "compost")
        assert processor.net_value > compost.net_value
        # The offer is not automatically the winner: a discount can still beat it.
        assert processor.net_value <= rec.top.net_value

    def test_cost_of_waiting_uses_the_same_economics(self):
        """The Stock list's urgency figure must agree with the recommendation screen."""
        batch = Batch(30.0, StageBelief.one_hot("fresh"), batch_id="t")
        loss = value_lost_if_wait(batch, CONTEXT)
        rec = recommend(batch, CONTEXT)
        points = rec.cost_of_waiting.points
        assert loss == pytest.approx(max(0.0, points[0].best_value - points[1].best_value))

    def test_severe_still_offers_only_compost(self):
        rec = recommend(Batch(8.0, StageBelief.one_hot("severe"), batch_id="t"), CONTEXT)
        assert rec.top.strategy == "compost"
        assert all(not o.allowed for o in rec.options if o.strategy != "compost")
