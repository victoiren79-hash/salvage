"""StageBelief, Batch, Buyer and Strategy naming."""

from __future__ import annotations

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from salvage_engine import Batch, Buyer, StageBelief, Strategy


class TestStageBelief:
    def test_one_hot(self):
        belief = StageBelief.one_hot("deteriorating")
        assert belief.as_dict() == {"fresh": 0.0, "deteriorating": 1.0, "severe": 0.0}

    def test_one_hot_rejects_unknown_stage(self):
        with pytest.raises(ValueError, match="unknown stage"):
            StageBelief.one_hot("bruised")

    def test_create_rescales_rounded_values(self):
        belief = StageBelief.create(0.499, 0.499, 0.003)
        assert belief.fresh + belief.deteriorating + belief.severe == pytest.approx(1.0)

    def test_create_rejects_values_that_do_not_sum_to_one(self):
        with pytest.raises(ValueError, match="sum to 1"):
            StageBelief.create(0.5, 0.5, 0.5)

    def test_create_rejects_out_of_range(self):
        with pytest.raises(ValueError, match="between 0 and 1"):
            StageBelief.create(1.2, -0.2, 0.0)

    def test_from_mapping(self):
        belief = StageBelief.from_mapping({"fresh": 0.2, "deteriorating": 0.5, "severe": 0.3})
        assert belief.deteriorating == pytest.approx(0.5)

    def test_from_mapping_reports_missing_stages(self):
        with pytest.raises(ValueError, match="missing stage probabilities: severe"):
            StageBelief.from_mapping({"fresh": 0.5, "deteriorating": 0.5})

    def test_top_goes_to_the_worse_stage_on_a_tie(self):
        assert StageBelief.create(0.5, 0.5, 0.0).top == "deteriorating"
        assert StageBelief.create(0.34, 0.33, 0.33).top == "fresh"
        assert StageBelief.create(0.2, 0.4, 0.4).top == "severe"

    def test_rejects_values_that_do_not_sum_to_one(self):
        with pytest.raises(ValueError, match="sum to 1"):
            StageBelief(0.6, 0.2, 0.1)

    def test_index_and_p_severe(self):
        belief = StageBelief.create(0.2, 0.3, 0.5)
        assert belief["severe"] == pytest.approx(0.5)
        assert belief.p_severe == pytest.approx(0.5)
        with pytest.raises(ValueError, match="unknown stage"):
            belief["rotten"]

    @settings(max_examples=200)
    @given(a=st.floats(0.0, 1.0, allow_nan=False), b=st.floats(0.0, 1.0, allow_nan=False))
    def test_property_components_always_sum_to_one(self, a, b):
        belief = StageBelief.create(a * b, a * (1 - b), 1 - a)
        assert belief.fresh + belief.deteriorating + belief.severe == pytest.approx(1.0, abs=1e-9)


class TestBatch:
    def test_rejects_zero_or_negative_qty(self):
        belief = StageBelief.one_hot("fresh")
        with pytest.raises(ValueError, match="qty_kg"):
            Batch(0.0, belief)
        with pytest.raises(ValueError, match="qty_kg"):
            Batch(-5.0, belief)

    def test_rejects_non_bool_mold_flag(self):
        with pytest.raises(TypeError, match="mold_flag"):
            Batch(10.0, StageBelief.one_hot("fresh"), mold_flag=1)

    def test_rejects_negative_days_since_scan(self):
        with pytest.raises(ValueError, match="days_since_scan"):
            Batch(10.0, StageBelief.one_hot("fresh"), days_since_scan=-1)

    def test_defaults(self):
        batch = Batch(12.5, StageBelief.one_hot("severe"))
        assert batch.mold_flag is False
        assert batch.days_since_scan == 0
        assert batch.batch_id is None


class TestBuyer:
    def test_processor_cannot_accept_severe(self):
        with pytest.raises(ValueError, match="severe"):
            Buyer(
                buyer_id="p1",
                kind="processor",
                name="Juice co",
                price_rwf_per_kg=500,
                min_kg=10,
                accepted_stages=("fresh", "severe"),
            )

    def test_compost_may_accept_severe(self):
        buyer = Buyer(
            buyer_id="c1", kind="compost", name="Site", price_rwf_per_kg=0, min_kg=0, accepted_stages=("severe",)
        )
        assert "severe" in buyer.accepted_stages

    def test_unknown_kind_rejected(self):
        with pytest.raises(ValueError, match="unknown type"):
            Buyer(
                buyer_id="x1", kind="export", name="?", price_rwf_per_kg=1, min_kg=0, accepted_stages=("fresh",)
            )

    def test_negative_values_rejected(self):
        with pytest.raises(ValueError, match="price_rwf_per_kg"):
            Buyer(
                buyer_id="p1", kind="processor", name="Juice co", price_rwf_per_kg=-1, min_kg=0,
                accepted_stages=("fresh",),
            )


class TestStrategyNames:
    def test_retail_naming_round_trip(self):
        assert Strategy.retail(0) == "full_price"
        assert Strategy.retail(20) == "discount_20"
        assert Strategy.discount_pct("full_price") == 0
        assert Strategy.discount_pct("discount_20") == 20
        assert Strategy.is_retail("discount_20")
        assert not Strategy.is_retail("processor")

    def test_discount_pct_of_non_retail_is_none(self):
        assert Strategy.discount_pct("processor") is None
        assert Strategy.discount_pct("discount_abc") is None
