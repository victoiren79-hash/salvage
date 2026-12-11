"""ONNX inference for POST /scan. Loaded once at startup; no torch at serving time."""

from __future__ import annotations

import io
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, UnidentifiedImageError


class InferenceError(Exception):
    """A photo could not be read, or the model is unavailable."""


class PhotoClassifier:
    """ONNX Runtime session plus the preprocessing the model was exported with."""

    def __init__(self, artifacts: Path) -> None:
        self.labels = json.loads((artifacts / "labels.json").read_text(encoding="utf-8"))
        self.session = ort.InferenceSession(str(artifacts / "model.onnx"), providers=["CPUExecutionProvider"])
        self.input_name = self.session.get_inputs()[0].name
        self.output_name = self.session.get_outputs()[0].name
        self.stages: list[str] = self.labels["stages"]
        self.size = int(self.labels["size"])
        self.mean = np.array(self.labels["mean"], dtype=np.float32)
        self.std = np.array(self.labels["std"], dtype=np.float32)

    @classmethod
    def load(cls, artifacts: Path) -> PhotoClassifier | None:
        if not (artifacts / "model.onnx").exists() or not (artifacts / "labels.json").exists():
            return None
        return cls(artifacts)

    def predict(self, image_bytes: bytes) -> np.ndarray:
        """Softmax over the three stages, in `stages` order."""
        try:
            with Image.open(io.BytesIO(image_bytes)) as image:
                image = image.convert("RGB")
                image = _resize_and_crop(image, self.size)
        except (UnidentifiedImageError, OSError, ValueError) as exc:
            raise InferenceError("That file is not a readable photo.") from exc
        pixels = np.asarray(image, dtype=np.float32) / 255.0
        tensor = ((pixels - self.mean) / self.std).transpose(2, 0, 1)[None, :, :, :].astype(np.float32)
        (probs,) = self.session.run([self.output_name], {self.input_name: tensor})
        return np.asarray(probs[0], dtype=np.float64)


def _resize_and_crop(image: Image.Image, size: int) -> Image.Image:
    """The evaluation transform: resize the short side, then centre-crop."""
    longer = int(size * 1.15)
    scale = longer / max(image.width, image.height)
    resized = image.resize((max(size, round(image.width * scale)), max(size, round(image.height * scale))))
    left = (resized.width - size) // 2
    top = (resized.height - size) // 2
    return resized.crop((left, top, left + size, top + size))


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
