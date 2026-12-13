"""The photo check names a stage only when its probabilities support one.

The vendor's report was concrete: a photograph of a crate of fresh, intact red
tomatoes came back "Severely deteriorated, 44% confident, AI unsure". The model was
right to be unsure. What was wrong was the screen and the stored record: both
presented a stage as the app's reading when the model was near a toss-up, and the
reading was phrased as an observation about the produce.

These tests pin the corrected behaviour at the unit that decides it
(`assess_photo`) and at the endpoints that carry its answer. None of them adjusts a
probability to make a particular photograph pass: they use the real model output
for that photograph, recorded in `THE_REPORTED_PHOTO`, and assert only that the
app declines to name a stage.

The measured accuracy is not restated here as a claim. `ml/artifacts/eval.json` is
the measurement, and `test_the_api_states_its_measured_limits` checks that the
number the API publishes is read from that file rather than typed by hand.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from app.assessment import INCONCLUSIVE, READING, assess_photo
from app.schemas import StageProbs

ARTIFACTS = Path(__file__).resolve().parents[2] / "ml" / "artifacts"

#: The model's calibrated output for the photograph the vendor reported, read from
#: the shipped `model.onnx` by `ml/artifacts`' own preprocessing. It is the real
#: output for a real photograph, kept here so the regression cannot silently
#: disappear when the test photo does.
THE_REPORTED_PHOTO = StageProbs(fresh=0.2480, deteriorating=0.2918, severe=0.4602)


def probs(fresh: float, deteriorating: float, severe: float) -> StageProbs:
    return StageProbs(fresh=fresh, deteriorating=deteriorating, severe=severe)


class TestTheReportedPhotograph:
    def test_it_is_not_given_a_stage(self):
        """46% for severe against 29% for deteriorating is not a reading."""
        result = assess_photo(THE_REPORTED_PHOTO, human_check_below=0.6, min_margin=0.2)
        assert result.stage is None
        assert result.reading == INCONCLUSIVE
        assert result.needs_human_check is True

    def test_the_vendor_is_told_the_app_cannot_tell(self):
        result = assess_photo(THE_REPORTED_PHOTO, human_check_below=0.6, min_margin=0.2)
        assert result.note.startswith("Unable to assess confidently")
        assert "Severely" not in result.note
        assert "deteriorated" not in result.note.lower()

    def test_the_confidence_is_not_printed_as_a_label_confidence(self):
        """The share is kept as evidence, and it is the top stage's share, not an accuracy."""
        result = assess_photo(THE_REPORTED_PHOTO, human_check_below=0.6, min_margin=0.2)
        assert result.confidence == pytest.approx(0.4602)
        assert result.stage is None


class TestWhenAStageIsNamed:
    def test_a_confident_clear_lead_is_read(self):
        result = assess_photo(probs(0.82, 0.12, 0.06), human_check_below=0.6, min_margin=0.2)
        assert result.reading == READING
        assert result.stage == "fresh"
        assert result.needs_human_check is False
        assert result.note.startswith("Looks fresh")

    def test_the_margin_test_is_independent_of_the_threshold(self):
        """At a 0.45 cut-off a 0.50/0.38 split clears the threshold and fails the margin.

        At the configured 0.6 cut-off the margin cannot bind: on three stages a top
        share of 0.6 implies a lead of at least 0.2. It is kept for a future
        threshold, and this test is what proves it still works if one is lowered --
        not the claim that it filtered the reported photograph (the confidence test
        did that).
        """
        assert assess_photo(probs(0.50, 0.38, 0.12), human_check_below=0.45, min_margin=0.2).stage is None
        assert assess_photo(probs(0.50, 0.38, 0.12), human_check_below=0.45, min_margin=0.1).stage == "fresh"

    def test_the_margin_boundary_is_exact(self):
        """A lead of exactly the margin passes; a hair less does not.

        The vectors are legal: 0.55 + 0.35 + 0.10 sums to 1, and the lead is 0.20.
        On three stages a 0.55 top cannot lead by more than 0.45, so 0.20 is a
        meaningful test of the comparison rather than of arithmetic.
        """
        assert assess_photo(probs(0.55, 0.35, 0.10), 0.5, min_margin=0.20).stage == "fresh"
        assert assess_photo(probs(0.55, 0.36, 0.09), 0.5, min_margin=0.20).stage is None

    def test_an_exact_tie_is_not_read(self):
        result = assess_photo(probs(0.5, 0.5, 0.0), human_check_below=0.6, min_margin=0.0)
        assert result.stage is None

    def test_the_worse_stage_is_never_chosen_by_a_tiebreak_to_force_a_label(self):
        """A tie does not become 'severe' merely because the engine breaks ties that way."""
        for tie in (probs(0.0, 0.5, 0.5), probs(0.5, 0.0, 0.5), probs(0.34, 0.33, 0.33)):
            assert assess_photo(tie, human_check_below=0.6, min_margin=0.2).stage is None

    def test_a_clear_lead_below_the_threshold_is_not_read(self):
        result = assess_photo(probs(0.55, 0.15, 0.30), human_check_below=0.6, min_margin=0.2)
        assert result.stage is None


class TestTheWordsAreTheVendors:
    """The four phrases the product is allowed to use about condition."""

    @pytest.mark.parametrize(
        ("vector", "expected"),
        [
            ((0.9, 0.06, 0.04), "Looks fresh"),
            ((0.06, 0.9, 0.04), "May be deteriorating"),
            ((0.04, 0.06, 0.9), "Looks severely deteriorated"),
        ],
    )
    def test_a_reading_uses_the_plain_phrase(self, vector, expected):
        result = assess_photo(probs(*vector), human_check_below=0.6, min_margin=0.2)
        assert result.note.startswith(expected)

    def test_no_phrase_claims_safety_or_shelf_life(self):
        """Not one of the four may assert food safety or a number of days left."""
        notes = [
            assess_photo(probs(0.9, 0.06, 0.04), 0.6, min_margin=0.2).note,
            assess_photo(probs(0.06, 0.9, 0.04), 0.6, min_margin=0.2).note,
            assess_photo(probs(0.04, 0.06, 0.9), 0.6, min_margin=0.2).note,
            assess_photo(THE_REPORTED_PHOTO, 0.6, min_margin=0.2).note,
        ]
        for note in notes:
            lowered = note.lower()
            for forbidden in ("safe", "safety", "edible", "days left", "shelf life", "will last"):
                assert forbidden not in lowered, f"{note!r} claims {forbidden!r}"


class TestWhatTheApiPublishesAboutTheModel:
    """The app states its measured accuracy where it states what the photo check is not."""

    def test_the_measured_limits_are_read_from_the_evaluation_file(self, client):
        body = client.get("/scan/model").json()
        recorded = json.loads((ARTIFACTS / "eval.json").read_text(encoding="utf-8"))

        assert body["test_images"] == recorded["test_images"]
        assert body["accuracy"] == pytest.approx(recorded["accuracy"])
        assert body["per_class"]["fresh"]["recall"] == pytest.approx(
            recorded["per_class"]["fresh"]["recall"]
        )
        assert body["confidence_test"]["threshold"] == pytest.approx(
            client.get("/config").json()["assumptions"]["scan"]["human_check_below_confidence"]
        )

    def test_it_says_what_it_is_not(self, client):
        body = client.get("/scan/model").json()
        statement = body["statement"].lower()
        assert "not a food-safety" in statement
        assert "does not predict how long it will keep" in statement

    def test_a_confident_reading_is_not_claimed_to_be_correct(self, client):
        """The published accuracy is a measurement, and it is not presented as a guarantee."""
        body = client.get("/scan/model").json()
        assert body["accuracy"] < 0.9, "if this ever passes, the wording must be revisited"
        assert body["confidence_test"]["accuracy_on_covered"] < 0.9
