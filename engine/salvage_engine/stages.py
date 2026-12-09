"""How a batch moves between stages over time."""

from __future__ import annotations

from ._validation import count
from .config import StageDynamics
from .models import Batch, StageBelief


def transition_matrix(dynamics: StageDynamics) -> tuple[tuple[float, float, float], ...]:
    """Daily transition matrix. Row = stage today, column = stage tomorrow, in `STAGES` order."""
    to_deteriorating = dynamics.p_fresh_to_deteriorating
    to_severe = dynamics.p_deteriorating_to_severe
    return (
        (1.0 - to_deteriorating, to_deteriorating, 0.0),
        (0.0, 1.0 - to_severe, to_severe),
        (0.0, 0.0, 1.0),
    )


def advance(belief: StageBelief, days: int, dynamics: StageDynamics) -> StageBelief:
    """Apply the daily transition matrix `days` times. Severe is absorbing.

    The exact update keeps every component in [0, 1] and the total at 1; the
    clamp only removes floating-point drift at the boundaries.
    """
    to_deteriorating = dynamics.p_fresh_to_deteriorating
    to_severe = dynamics.p_deteriorating_to_severe
    fresh, deteriorating, severe = belief.fresh, belief.deteriorating, belief.severe
    for _ in range(count("days", days)):
        fresh, deteriorating, severe = (
            fresh * (1.0 - to_deteriorating),
            deteriorating * (1.0 - to_severe) + fresh * to_deteriorating,
            severe + deteriorating * to_severe,
        )
        fresh = min(1.0, max(0.0, fresh))
        deteriorating = min(1.0, max(0.0, deteriorating))
        severe = min(1.0, max(0.0, severe))
    return StageBelief(fresh, deteriorating, severe)


def current_belief(batch: Batch, dynamics: StageDynamics) -> StageBelief:
    """The belief about a batch today: its scan result, aged by the days since the scan."""
    return advance(batch.stage_belief, batch.days_since_scan, dynamics)
