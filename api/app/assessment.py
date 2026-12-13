"""What the photo check's numbers mean: a reading, a confidence, and whether a person must decide.

`POST /scan` and the stored batch record both read probabilities through
`assess_photo`, so the reading a vendor sees on the Scan screen is exactly the
reading kept with the batch.

**The reading is withheld when the model cannot support one.** The vendor's test
photo of fresh, intact tomatoes came back "Severely deteriorated, 44%" -- a
verdict phrased as a fact, at a confidence the model does not have. The fault was
not the threshold: on the held-out January batch this build reaches 44.8% accuracy,
and at the configured 0.6 confidence cut it is right on only 52% of the photos it
claims to be sure about. Nor was the fault the reading's wording alone: the screen
stamped a condition in the same visual language as the vendor's own choice, so the
stamp, not the footnote, was what a vendor read.

So the honest output has two shapes, and which one is used is a property of the
probabilities, not of the vendor's confirmation:

* **A reading**, when the model is confident and the probability mass is clearly
  behind one stage. It is still labelled an estimate; the vendor still confirms.
* **"Unable to assess confidently"**, when either test fails. No stage is named,
  no confidence percentage is printed, no stamp is drawn. The probabilities are
  returned so the batch record keeps the evidence, but the interface is told there
  is no label -- and the server refuses to treat this reading as a confirmation.

That second shape is what the vendor should have seen. Naming *Severely
deteriorated* at 46% was the product asserting something neither the model nor the
screen could defend.

What this is not: a food-safety assessment, a shelf-life estimate, or a claim that
a confident reading is correct. `ml/artifacts/eval.json` carries the measured
accuracy, and `SCANNER_LIMITS` gives the API's own statement of it.
"""

from __future__ import annotations

from dataclasses import dataclass

from salvage_engine import StageBelief

from .schemas import StageProbs

READING = "reading"
"""The model supports naming a stage."""

INCONCLUSIVE = "inconclusive"
"""The model cannot name a stage. Nothing is asserted."""


@dataclass(frozen=True)
class PhotoAssessment:
    """The photo check's estimate of one batch. An estimate: the vendor still confirms the condition.

    `stage` is None exactly when `reading` is `INCONCLUSIVE`: there is no label to
    stamp, seed a default, or show as a suggestion. A caller that needs a stage for
    a stored batch takes the vendor's `confirmed_stage`, never this field.
    """

    reading: str
    stage: str | None
    confidence: float
    needs_human_check: bool
    note: str

    @property
    def conclusive(self) -> bool:
        return self.reading == READING


def stage_note(stage: str, *, inconclusive: bool) -> str:
    """The one-line observation for a reading, in the vendor's words.

    Nothing here diagnoses safety or predicts shelf life. Each sentence describes
    what the photo appears to show, and the inconclusive form says plainly that
    the app cannot tell -- the one place a vendor most needs a straight answer.
    """
    notes = {
        "fresh": "Looks fresh: firm, even colour, no soft spots visible.",
        "deteriorating": "May be deteriorating: soft spots or wrinkled skin visible.",
        "severe": "Looks severely deteriorated: discoloured, collapsed or mouldy.",
    }
    if inconclusive:
        return "Unable to assess confidently. Look at the produce and choose its condition yourself."
    return notes[stage]


def assess_photo(
    probs: StageProbs, human_check_below: float, *, min_margin: float | None = None
) -> PhotoAssessment:
    """Read one set of photo-check probabilities.

    `human_check_below` is `scan.human_check_below_confidence` from the config: the
    top probability below which the model is not confident enough to be read.
    `min_margin` is `scan.min_margin`: how far ahead of the runner-up the top stage
    must be. Both tests must pass for a reading to be given.

    The margin test is not decoration. When the top two stages hold nearly equal
    mass the label is a coin toss between them, and the threshold alone cannot see
    that; a photo of 0.35/0.34/0.31 is "confident" at 0.35 by the old rule. The
    margin makes the *distance from the runner-up* part of the verdict.

    A tie for the top goes to the worse stage, as the engine reads a tie, but an
    exact tie is also a margin of zero and therefore never a reading.
    """
    belief = StageBelief.create(probs.fresh, probs.deteriorating, probs.severe)
    confidence = max(probs.fresh, probs.deteriorating, probs.severe)
    top = belief.top
    # The runner-up is the largest probability that is not the top. Taken from the
    # vector rather than a stage ordering, so the test reads the same wherever the
    # top stage falls.
    others = [value for name, value in belief.as_dict().items() if name != top]
    runner_up = max(others) if others else 0.0
    margin = confidence - runner_up
    if min_margin is None:
        min_margin = 0.0
    inconclusive = confidence < human_check_below or margin < min_margin
    return PhotoAssessment(
        reading=INCONCLUSIVE if inconclusive else READING,
        stage=None if inconclusive else top,
        confidence=round(confidence, 4),
        needs_human_check=inconclusive,
        note=stage_note(top, inconclusive=inconclusive),
    )
