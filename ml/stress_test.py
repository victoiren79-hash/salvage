"""Stress-test the shipped multi-produce classifier on degraded photos, honestly labelled.

Real market photos differ from the datasets: dim light, motion blur, a colour
cast, heavy compression, unusual framing. This script takes the held-out manifest
test rows, applies those degradations, and runs the **shipped ONNX model** (the
same preprocessing `/scan` uses) on each. It reports how often the top stage
survives and how often the model asks for a human check. It is a proxy for the
real-photo check, not a substitute.

Run from the repo root:
    .venv/Scripts/python.exe -m ml.stress_test
"""

from __future__ import annotations

import csv
import io
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageEnhance, ImageFilter, ImageOps

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "api"))

from app.inference import PhotoClassifier, _normalize_exposure, _resize_and_crop

ARTIFACTS = REPO_ROOT / "ml" / "artifacts"
MANIFEST = ARTIFACTS / "produce_manifest.csv"
STAGES = ("fresh", "deteriorating", "severe")
THRESHOLD = 0.6


def _recompress(image: Image.Image, quality: int) -> Image.Image:
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", quality=quality)
    buffer.seek(0)
    return Image.open(buffer).convert("RGB")


def _off_centre(image: Image.Image) -> Image.Image:
    width, height = image.size
    return image.crop((0, 0, int(width * 0.7), int(height * 0.7))).resize((width, height))


DEGRADATIONS = {
    "dim_light": lambda im: ImageEnhance.Brightness(im).enhance(0.35),
    "overcast_cast": lambda im: ImageEnhance.Color(ImageEnhance.Brightness(im).enhance(0.8)).enhance(0.6),
    "motion_blur": lambda im: im.filter(ImageFilter.GaussianBlur(radius=3)),
    "heavy_jpeg": lambda im: _recompress(im, quality=18),
    "off_centre_crop": _off_centre,
}


def _predict(classifier: PhotoClassifier, image: Image.Image) -> np.ndarray:
    image = _normalize_exposure(image)
    image = _resize_and_crop(image, classifier.size)
    pixels = np.asarray(image, dtype=np.float32) / 255.0
    tensor = ((pixels - classifier.mean) / classifier.std).transpose(2, 0, 1)[None].astype(np.float32)
    (probs,) = classifier.session.run(
        [classifier.output_name], {classifier.input_name: tensor}
    )
    return np.asarray(probs[0], dtype=np.float64)


def _run(classifier: PhotoClassifier, rows: list[dict[str, str]], degrade) -> dict:
    predicted, labels, confidence = [], [], []
    by_produce: dict[str, list[bool]] = {}
    for row in rows:
        with Image.open(REPO_ROOT / row["path"]) as opened:
            image = ImageOps.exif_transpose(opened).convert("RGB")
        probs = _predict(classifier, degrade(image))
        pred = int(probs.argmax())
        predicted.append(pred)
        labels.append(STAGES.index(row["stage"]))
        confidence.append(float(probs.max()))
        by_produce.setdefault(row["produce"], []).append(pred == STAGES.index(row["stage"]))
    predicted_array = np.array(predicted)
    labels_array = np.array(labels)
    confidence_array = np.array(confidence)
    covered = confidence_array >= THRESHOLD
    return {
        "n": len(labels),
        "accuracy": round(float((predicted_array == labels_array).mean()), 4),
        "accuracy_when_covered": (
            round(float((predicted_array[covered] == labels_array[covered]).mean()), 4)
            if covered.any()
            else None
        ),
        "coverage": round(float(covered.mean()), 4),
        "asks_for_human_check_pct": round(float((~covered).mean()) * 100, 1),
        "per_class_recall": {
            stage: (
                round(float((predicted_array[labels_array == index] == index).mean()), 4)
                if (labels_array == index).any()
                else None
            )
            for index, stage in enumerate(STAGES)
        },
        "per_produce_accuracy": {
            produce: round(float(np.mean(values)), 4) for produce, values in sorted(by_produce.items())
        },
    }


def main() -> None:
    classifier = PhotoClassifier.load(ARTIFACTS)
    if classifier is None:
        raise SystemExit("ml/artifacts/model.onnx is missing")
    rows = [
        row
        for row in csv.DictReader(MANIFEST.open(encoding="utf-8"))
        if row["split"] == "test"
    ]
    results: dict = {
        "threshold": THRESHOLD,
        "split": "produce manifest held-out test rows",
        "model_version": json.loads((ARTIFACTS / "labels.json").read_text(encoding="utf-8"))["model_version"],
        "degradations": {},
    }
    for name, degrade in DEGRADATIONS.items():
        results["degradations"][name] = _run(classifier, rows, degrade)
        print(name, json.dumps(results["degradations"][name]), flush=True)
    results["degradations"]["none_reference"] = _run(classifier, rows, lambda im: im)
    print("none_reference", json.dumps(results["degradations"]["none_reference"]), flush=True)
    (ARTIFACTS / "stress_test.json").write_text(
        json.dumps(results, indent=2) + "\n", encoding="utf-8", newline="\n"
    )
    print("wrote ml/artifacts/stress_test.json", flush=True)


if __name__ == "__main__":
    main()
