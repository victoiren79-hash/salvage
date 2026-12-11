"""The classifier as the simulator sees it: a belief, drawn from its real confusion matrix.

`ml/evaluate.py` writes `confusion.json` (rows = true stage, columns = predicted
stage, normalised per true class, on the frozen validation split). This module
samples a predicted stage from that matrix, then samples a *belief* around it
with the model's empirical confidence, so Salvage faces exactly the uncertainty a
vendor would: sometimes right and sure, sometimes wrong and unsure.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from salvage_engine import STAGES, StageBelief

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_CONFUSION = REPO_ROOT / "ml" / "artifacts" / "confusion.json"


@dataclass
class ClassifierBootstrap:
    confusion: np.ndarray
    """`confusion[i, j]` = P(predicted j | true i), rows sum to 1."""
    confidence: dict[str, np.ndarray]
    """Per predicted stage, empirical (confidence, correct) pairs as two arrays."""
    seed: int = 0

    @classmethod
    def from_artifacts(cls, confusion_path: Path = DEFAULT_CONFUSION, seed: int = 0) -> ClassifierBootstrap:
        payload = json.loads(confusion_path.read_text(encoding="utf-8"))
        matrix = np.array(payload["normalised_rows"], dtype=np.float64)
        confidence = {
            stage: np.array(payload["confidence_pairs"][stage], dtype=np.float64)
            for stage in STAGES
        }
        return cls(confusion=matrix, confidence=confidence, seed=seed)

    def sample(self, rng: np.random.Generator, true_stage: str) -> StageBelief:
        row = STAGES.index(true_stage)
        predicted = STAGES[int(rng.choice(3, p=self.confusion[row] / self.confusion[row].sum()))]
        pairs = self.confidence[predicted]
        if pairs.size == 0:
            return StageBelief.one_hot(predicted)
        # Draw one observed confidence for this predicted class (column 0 of the
        # [confidence, correct] pairs), then spread the leftover mass.
        observed = float(np.clip(pairs[int(rng.integers(len(pairs))), 0], 0.34, 0.99))
        others = [stage for stage in STAGES if stage != predicted]
        spread = (1.0 - observed) / 2.0
        values = {stage: spread for stage in others}
        values[predicted] = observed
        return StageBelief.create(values["fresh"], values["deteriorating"], values["severe"])

    def degraded(self, strength: float, seed: int = 0) -> ClassifierBootstrap:
        """A worse classifier: blend each confusion row toward uniform."""
        uniform = np.full((3, 3), 1.0 / 3.0)
        blended = (1.0 - strength) * self.confusion + strength * uniform
        return ClassifierBootstrap(confusion=blended, confidence=self.confidence, seed=seed)
