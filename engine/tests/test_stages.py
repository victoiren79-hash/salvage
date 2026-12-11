"""Stage transitions: conservation, composition, and the absorbing severe state."""

from __future__ import annotations

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from salvage_engine import StageBelief, advance, current_belief, transition_matrix
from salvage_engine.config import StageDynamics

DYNAMICS = StageDynamics(p_fresh_to_deteriorating=0.30, p_deteriorating_to_severe=0.40)


def components() -> st.SearchStrategy[tuple[float, float, float]]:
    a = st.floats(0.0, 1.0, allow_nan=False)
    b = st.floats(0.0, 1.0, allow_nan=False)
    return st.tuples(a, b).map(lambda ab: (ab[0] * ab[1], ab[0] * (1 - ab[1]), 1 - ab[0]))


class TestTransitionMatrix:
    def test_rows_sum_to_one(self):
        matrix = transition_matrix(DYNAMICS)
        for row in matrix:
            assert sum(row) == pytest.approx(1.0)

    def test_severe_is_absorbing(self):
        matrix = transition_matrix(DYNAMICS)
        assert matrix[2] == (0.0, 0.0, 1.0)

    def test_fresh_cannot_recover_from_deteriorating(self):
        matrix = transition_matrix(DYNAMICS)
        assert matrix[1][0] == 0.0
        assert matrix[2][0] == 0.0
        assert matrix[2][1] == 0.0


class TestAdvance:
    def test_zero_days_is_identity(self):
        belief = StageBelief.create(0.5, 0.3, 0.2)
        assert advance(belief, 0, DYNAMICS).as_dict() == pytest.approx(belief.as_dict())

    def test_severe_stays_severe(self):
        belief = StageBelief.one_hot("severe")
        assert advance(belief, 5, DYNAMICS).as_dict() == pytest.approx(
            {"fresh": 0.0, "deteriorating": 0.0, "severe": 1.0}
        )

    def test_two_days_equals_two_single_days(self):
        belief = StageBelief.create(0.8, 0.2, 0.0)
        once = advance(advance(belief, 1, DYNAMICS), 1, DYNAMICS)
        assert advance(belief, 2, DYNAMICS).as_dict() == pytest.approx(once.as_dict())

    def test_known_two_day_roll(self):
        # fresh 1.0: after day1 (0.7, 0.3, 0); after day2: fresh 0.49, det 0.3*0.6+0.7*0.3 = 0.39, severe 0.12
        belief = advance(StageBelief.one_hot("fresh"), 2, DYNAMICS)
        assert belief.as_dict() == pytest.approx({"fresh": 0.49, "deteriorating": 0.39, "severe": 0.12})

    def test_negative_days_rejected(self):
        with pytest.raises(ValueError, match="days"):
            advance(StageBelief.one_hot("fresh"), -1, DYNAMICS)

    @settings(max_examples=200)
    @given(parts=components(), days=st.integers(0, 60))
    def test_property_mass_is_conserved_and_stays_in_range(self, parts, days):
        belief = StageBelief(*parts)
        moved = advance(belief, days, DYNAMICS)
        total = moved.fresh + moved.deteriorating + moved.severe
        assert total == pytest.approx(1.0, abs=1e-9)
        assert all(0.0 <= moved[name] <= 1.0 for name in ("fresh", "deteriorating", "severe"))

    @settings(max_examples=100)
    @given(parts=components(), days=st.integers(0, 60))
    def test_property_severe_never_shrinks(self, parts, days):
        belief = StageBelief(*parts)
        moved = advance(belief, days, DYNAMICS)
        assert moved.severe >= belief.severe - 1e-12

    @settings(max_examples=100)
    @given(parts=components(), days=st.integers(0, 60))
    def test_property_fresh_never_grows(self, parts, days):
        belief = StageBelief(*parts)
        moved = advance(belief, days, DYNAMICS)
        assert moved.fresh <= belief.fresh + 1e-12


class TestCurrentBelief:
    def test_ages_by_days_since_scan(self):
        from salvage_engine import Batch

        batch = Batch(10.0, StageBelief.one_hot("fresh"), days_since_scan=1)
        assert current_belief(batch, DYNAMICS).as_dict() == pytest.approx(
            advance(StageBelief.one_hot("fresh"), 1, DYNAMICS).as_dict()
        )
