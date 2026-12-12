"""What the photo check's numbers mean: its stage, its confidence, and whether a person must decide.

`POST /scan` and the stored batch record both read probabilities through
`assess_photo`, so the stage a vendor sees on the Scan screen is exactly the
stage that is kept with the batch.
"""

from __future__ import annotations

from dataclasses import dataclass

from salvage_engine import StageBelief

from .schemas import StageProbs


@dataclass(frozen=True)
class PhotoAssessment:
    """The photo check's estimate of one batch. An estimate: the vendor still confirms the condition."""

    stage: str
    confidence: float
    needs_human_check: bool
    note: str


def stage_note(top_stage: str, confidence: float, threshold: float) -> tuple[bool, str]:
    """Needs-human-check flag and the one-line observation for a result."""
    notes = {
        "fresh": "Firm, even colour, no soft spots visible.",
        "deteriorating": "Soft spots or wrinkled skin visible.",
        "severe": "Clearly spoiled: discoloured, collapsed or mouldy.",
    }
    needs_check = confidence < threshold
    note = notes[top_stage]
    if needs_check:
        note = f"{note} The photo is not clear enough to be sure."
    return needs_check, note


def assess_photo(probs: StageProbs, human_check_below: float) -> PhotoAssessment:
    """Read one set of photo-check probabilities.

    `human_check_below` is `scan.human_check_below_confidence` from the config.
    The stage is the most probable one; a tie goes to the worse stage, as the
    engine reads it.
    """
    belief = StageBelief.create(probs.fresh, probs.deteriorating, probs.severe)
    confidence = max(probs.fresh, probs.deteriorating, probs.severe)
    needs_check, note = stage_note(belief.top, confidence, human_check_below)
    return PhotoAssessment(
        stage=belief.top,
        confidence=round(confidence, 4),
        needs_human_check=needs_check,
        note=note,
    )
