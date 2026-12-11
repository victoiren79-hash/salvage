"""Regression tests for the batch lifecycle in the day loop.

The simulator once offered every batch only on the day it arrived
(`if item.arrival_day != day: continue`), so unsold inventory vanished from the
stall and was written off as waste at the horizon. It also counted binned
kilograms *after* ``_bin`` had emptied the batch, so binned_kg was always 0 for
batches that spoiled mid-week. These tests pin the corrected lifecycle:

- a batch is offered on its arrival day and every later day while it is open;
- unsold kilograms carry forward and later sales act on the carried amount;
- a resolved batch (sold out, binned, rerouted) is never offered again;
- daily sell-through compounds on the remaining stock;
- quantities never go negative, and no more kg is sold than arrived.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
from salvage_engine import parse_assumptions, parse_buyers

import sim.simulate as S
from sim.classifier_bootstrap import ClassifierBootstrap
from sim.simulate import StockItem, WorldConfig, _run

REPO_ROOT = Path(__file__).resolve().parents[2]


def make_config():
    raw_a = json.loads((REPO_ROOT / "config" / "assumptions.json").read_text(encoding="utf-8"))
    raw_b = json.loads((REPO_ROOT / "config" / "buyers.json").read_text(encoding="utf-8"))
    assumptions = parse_assumptions(raw_a)
    return assumptions, parse_buyers(raw_b, assumptions)


ASSUMPTIONS, BUYERS = make_config()
CONTEXT = S.Context(1000.0, BUYERS, ASSUMPTIONS)


def stable_world(**overrides) -> WorldConfig:
    """A world in which produce never spoils, so lifecycle behaviour is exact."""
    defaults = dict(
        p_fresh_to_det=0.0,
        p_det_to_severe=0.0,
        base_rate={"fresh": 0.3, "deteriorating": 0.3, "severe": 0.0},
        disc_boost={
            "fresh": {0: 1.0, 10: 1.06, 20: 1.15, 30: 1.22},
            "deteriorating": {0: 1.0, 10: 1.3, 20: 1.7, 30: 1.9},
            "severe": {0: 1.0, 10: 1.0, 20: 1.0, 30: 1.0},
        },
        price_factor={"fresh": 1.0, "deteriorating": 0.85, "severe": 0.0},
        rate_cap=0.9,
        seed=1,
    )
    defaults.update(overrides)
    return WorldConfig(**defaults)


def item(batch_id: str, arrival_day: int, qty: float, stage: str = "fresh") -> StockItem:
    return StockItem(
        item_id=batch_id,
        arrival_day=arrival_day,
        qty=qty,
        price_rwf_per_kg=1000.0,
        stage=stage,
        remaining=qty,
    )


def run_once(arm: str, items: list[StockItem], world: WorldConfig, classify=None, seed_offset: int = 0):
    """One run with simulate_arm's seeding, returning the result and the mutated batches."""
    rng = np.random.default_rng(world.seed * 31 + 0 * 17 + seed_offset)
    result = _run(arm, items, world, ASSUMPTIONS, CONTEXT, CONTEXT, rng, classify)
    return result, items


class TestBatchIsOfferedOnLaterDays:
    def test_a_batch_is_offered_every_day_from_arrival_while_open(self):
        """Regression: the old `arrival_day != day` guard offered a batch exactly once."""
        world = stable_world()
        stock = [item("one", 0, 100.0)]
        result, stock = run_once("baseline", stock, world)
        days = [entry["day"] for entry in stock[0].stalls]
        assert days == list(range(S.HORIZON_DAYS)), "an open batch must be offered every day"
        assert all(entry["sold_kg"] > 0 for entry in stock[0].stalls)
        assert stock[0].ending == "open"
        # Sell-through compounds: about 3% of 100 kg survives 14 days at 0.3/day.
        assert result.binned_kg == pytest.approx(100.0 * 0.7**14, rel=0.05)

    def test_a_batch_arriving_mid_horizon_is_offered_from_its_arrival_day(self):
        world = stable_world()
        stock = [item("late", 5, 100.0)]
        _, stock = run_once("baseline", stock, world)
        days = [entry["day"] for entry in stock[0].stalls]
        assert days == list(range(5, S.HORIZON_DAYS))
        assert days[0] == 5

    def test_batches_arriving_on_different_days_are_all_offered_in_the_same_run(self):
        world = stable_world()
        stock = [item("d0", 0, 100.0), item("d3", 3, 100.0), item("d10", 10, 100.0)]
        _, stock = run_once("baseline", stock, world)
        assert [e["day"] for e in stock[0].stalls] == list(range(S.HORIZON_DAYS))
        assert [e["day"] for e in stock[1].stalls] == list(range(3, S.HORIZON_DAYS))
        assert [e["day"] for e in stock[2].stalls] == list(range(10, S.HORIZON_DAYS))


class TestUnsoldInventoryCarriesForward:
    def test_each_day_sells_what_the_previous_day_left(self, monkeypatch):
        """A fixed 10 kg/day draw makes the carry-forward arithmetic exact: a 35 kg
        batch sells 10, 10, 10, then the last 5 kg — never 10 on a phantom full batch."""
        monkeypatch.setattr(S, "_sell", lambda rng, remaining, stage, discount, world: min(10.0, remaining))
        world = stable_world()
        stock = [item("carry", 0, 35.0)]
        result, stock = run_once("baseline", stock, world)
        sold = [entry["sold_kg"] for entry in stock[0].stalls]
        assert sold == [10.0, 10.0, 10.0, 5.0]
        assert [entry["day"] for entry in stock[0].stalls] == [0, 1, 2, 3]
        assert stock[0].ending == "sold out"
        assert stock[0].remaining == 0.0
        # Revenue is 35 kg at 1,000 RWF/kg, fresh price factor 1.0, no discount.
        assert result.revenue == pytest.approx(35_000.0)
        assert result.binned_kg == 0.0

    def test_leftover_kg_is_counted_as_binned_when_the_horizon_ends(self, monkeypatch):
        monkeypatch.setattr(S, "_sell", lambda rng, remaining, stage, discount, world: min(2.0, remaining))
        world = stable_world()
        stock = [item("leftover", 0, 50.0)]
        result, stock = run_once("baseline", stock, world)
        sold_total = sum(entry["sold_kg"] for entry in stock[0].stalls)
        assert stock[0].ending == "open"
        assert result.binned_kg == pytest.approx(50.0 - sold_total)
        assert result.binned_kg > 0  # 2 kg/day for 14 days cannot exhaust 50 kg


class TestResolvedBatchesAreNotOfferedAgain:
    def test_a_sold_out_batch_is_dropped_from_the_stall(self, monkeypatch):
        monkeypatch.setattr(S, "_sell", lambda rng, remaining, stage, discount, world: min(10.0, remaining))
        world = stable_world()
        stock = [item("sellout", 0, 25.0)]
        _, stock = run_once("baseline", stock, world)
        days = [entry["day"] for entry in stock[0].stalls]
        assert days == [0, 1, 2]  # 10 + 10 + 5 kg, then nothing
        assert stock[0].ending == "sold out"
        assert stock[0].remaining == 0.0

    def test_a_batch_that_turns_severe_is_binned_once_and_its_kg_counted(self):
        """Regression: binned kilograms were added after _bin() emptied the batch,
        so mid-week spoilage contributed 0 kg to binned_kg."""
        world = stable_world(
            p_det_to_severe=1.0,
            base_rate={"fresh": 0.3, "deteriorating": 0.5, "severe": 0.0},
        )
        stock = [item("spoils", 0, 100.0, stage="deteriorating")]
        result, stock = run_once("baseline", stock, world)
        assert len(stock[0].stalls) == 2, "one day on the stall, then the bin"
        assert stock[0].stalls[0]["stage"] == "deteriorating"
        assert stock[0].stalls[1]["stage"] == "severe"
        assert stock[0].stalls[1]["sold_kg"] == 0.0
        assert stock[0].ending == "binned"
        # The whole unsold remainder is binned on the day it turns severe.
        # (stalls round sold_kg to 2 dp; binned_kg keeps full precision)
        assert result.binned_kg == pytest.approx(100.0 - stock[0].stalls[0]["sold_kg"], abs=0.01)
        assert result.binned_kg > 40.0

    def test_a_batch_arriving_severe_is_binned_on_arrival_only(self):
        """Regression: with the old accumulation order this binned_kg was 0, not qty."""
        world = stable_world()
        stock = [item("rotten", 0, 30.0, stage="severe")]
        result, stock = run_once("baseline", stock, world)
        assert len(stock[0].stalls) == 1
        assert stock[0].ending == "binned"
        assert result.binned_kg == pytest.approx(30.0)
        assert result.revenue == 0.0

    def test_a_rerouted_batch_is_dropped_from_the_stall(self):
        """Salvage with a perfect belief routes a fresh batch to the processor on day 0;
        the batch must then never be offered again."""
        world = stable_world()
        stock = [item("route", 0, 100.0)]
        result, stock = run_once("salvage", stock, world, classify=None)
        assert len(stock[0].stalls) == 1
        assert stock[0].ending == "routed to processor"
        assert stock[0].remaining == 0.0
        # _route pays the buyer's flat price minus transport, for the whole batch.
        processor = next(b for b in BUYERS if b.kind == "processor")
        assert result.routed_value == pytest.approx(100.0 * processor.price_rwf_per_kg - processor.transport_rwf)
        assert result.revenue == 0.0
        assert result.binned_kg == 0.0


class TestSellThroughCompounds:
    @staticmethod
    def _exact_rate_sell(rng, remaining, stage, discount, world):
        """A deterministic stand-in for _sell with the same rate rule."""
        boost = world.disc_boost.get(stage, {}).get(discount, 1.0)
        return remaining * min(world.rate_cap, world.base_rate[stage] * boost)

    def test_undiscounted_sell_through_compounds_exactly(self, monkeypatch):
        """At 0.4/day each day sells exactly 40% of what is left: the remaining
        stock follows 100 · 0.6^d. A non-compounding implementation that sold
        40 kg every day would fail this on day 1."""
        monkeypatch.setattr(S, "_sell", self._exact_rate_sell)
        world = stable_world(base_rate={"fresh": 0.4, "deteriorating": 0.4, "severe": 0.0})
        stock = [item("compound", 0, 100.0)]
        result, stock = run_once("baseline", stock, world)
        remaining_expected = 100.0
        for day, entry in enumerate(stock[0].stalls):
            expected_sold = remaining_expected * 0.4
            assert entry["sold_kg"] == pytest.approx(expected_sold, abs=0.0051), (
                f"day {day}: sold {entry['sold_kg']:.2f} kg, compounding predicts {expected_sold:.3f} kg"
            )
            remaining_expected *= 0.6
        # The bin at the horizon uses the simulator's unrounded remainder.
        assert result.binned_kg == pytest.approx(100.0 * 0.6**S.HORIZON_DAYS, rel=1e-9)

    def test_discounted_sell_through_compounds_on_carryover(self, monkeypatch):
        """A batch that arrives soft is discounted from arrival; the boosted rate
        (0.3 × 1.7 = 0.51/day at the 20% discount) acts on the carried remainder."""
        monkeypatch.setattr(S, "_sell", self._exact_rate_sell)
        world = stable_world()
        stock = [item("rule", 0, 100.0, stage="deteriorating")]
        result, stock = run_once("rule_of_thumb", stock, world)
        assert all(entry["discount"] == 20 for entry in stock[0].stalls)
        remaining_expected = 100.0
        for day, entry in enumerate(stock[0].stalls):
            expected_sold = remaining_expected * 0.51
            assert entry["day"] == day and entry["sold_kg"] == pytest.approx(expected_sold, abs=0.0051)
            remaining_expected *= 0.49
        assert result.binned_kg == pytest.approx(100.0 * 0.49**S.HORIZON_DAYS, rel=1e-9)
        assert result.revenue == pytest.approx((100.0 - result.binned_kg) * 1000.0 * 0.8 * 0.85)

    def test_real_binomial_draws_compound_on_balance(self):
        """With the real stochastic `_sell`, 14 days at 0.4/day leave about
        100 · 0.6^14 ≈ 0.78 kg of a 100 kg batch, not the 60 kg that one day on
        the stall would leave: each day's draw acts on what the earlier days left."""
        world = stable_world(base_rate={"fresh": 0.4, "deteriorating": 0.4, "severe": 0.0})
        stock = [item("noisy", 0, 100.0)]
        result, stock = run_once("baseline", stock, world)
        days = [entry["day"] for entry in stock[0].stalls]
        assert days == list(range(S.HORIZON_DAYS))
        assert all(entry["sold_kg"] > 0 for entry in stock[0].stalls)
        assert result.binned_kg == pytest.approx(100.0 * 0.6**S.HORIZON_DAYS, rel=0.3)
        # Sales shrink day over day while the batch is large; the draw is
        # essentially deterministic at that scale (trials in the tens of thousands).
        early = [entry["sold_kg"] for entry in stock[0].stalls[:3]]
        assert early[0] > early[1] > early[2]
        assert early[1] == pytest.approx(early[0] * 0.6, rel=0.05)
        assert early[2] == pytest.approx(early[1] * 0.6, rel=0.05)


class TestNoNegativeInventory:
    @pytest.mark.parametrize("arm", ["baseline", "rule_of_thumb", "salvage"])
    def test_no_batch_oversells_or_goes_negative_over_full_runs(self, arm):
        classifier = ClassifierBootstrap.from_artifacts(seed=20261209)
        classify = classifier.sample if arm == "salvage" else None
        world = S.world_from_assumptions(ASSUMPTIONS, seed=11)
        stock_runs = S.sample_stock(world, 40)
        for template in stock_runs:
            template.append(item("tiny", 2, 0.2))  # sub-kg rounding edge in _sell
            template.append(item("latebig", 13, 55.0, stage="deteriorating"))
        for run_index, template in enumerate(stock_runs):
            copies = [
                StockItem(
                    item_id=t.item_id,
                    arrival_day=t.arrival_day,
                    qty=t.qty,
                    price_rwf_per_kg=t.price_rwf_per_kg,
                    stage=t.stage,
                    remaining=t.remaining,
                )
                for t in template
            ]
            rng = np.random.default_rng(world.seed * 31 + run_index * 17)
            result = _run(arm, copies, world, ASSUMPTIONS, CONTEXT, CONTEXT, rng, classify)
            for batch in copies:
                assert batch.remaining >= 0.0
                assert batch.qty > 0.0
                sold_total = sum(entry["sold_kg"] for entry in batch.stalls)
                # sold_kg is rounded per entry; allow a hair of rounding slack.
                assert sold_total <= batch.qty + 0.1
                assert result.binned_kg <= result.starting_kg + 1e-6
                assert result.revenue >= 0.0
