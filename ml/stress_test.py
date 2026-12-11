"""Stress-test the classifier on degraded photos, honestly labelled.

Real market photos differ from the dataset: dim light, motion blur, a colour
cast, heavy compression, unusual framing. This script takes held-out **test**
originals and re-runs the model through those degradations, reporting how often
the top stage survives and how often the model asks for a human check. It is a
proxy for the real-photo check, not a substitute for one.

Run from the repo root:
    .venv/Scripts/python.exe -m ml.stress_test
"""

from __future__ import annotations

import csv
import io
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageEnhance, ImageFilter

from ml.evaluate import STAGES, load_model

REPO_ROOT = Path(__file__).resolve().parents[1]
RAW = REPO_ROOT / "data" / "raw" / "agrifreshnet" / "extracted"
ARTIFACTS = REPO_ROOT / "ml" / "artifacts"
TEMP = json.loads((ARTIFACTS / "labels.json").read_text(encoding="utf-8"))["temperature"]
THRESHOLD = 0.6

DEGRADATIONS = {
    "dim_light": lambda im: ImageEnhance.Brightness(im).enhance(0.35),
    "overcast_cast": lambda im: ImageEnhance.Color(ImageEnhance.Brightness(im).enhance(0.8)).enhance(0.6),
    "motion_blur": lambda im: im.filter(ImageFilter.GaussianBlur(radius=3)),
    "heavy_jpeg": lambda im: _recompress(im, quality=18),
    "off_centre_crop": lambda im: _off_centre(im),
}


def _recompress(image: Image.Image, quality: int) -> Image.Image:
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", quality=quality)
    buffer.seek(0)
    return Image.open(buffer).convert("RGB")


def _off_centre(image: Image.Image) -> Image.Image:
    width, height = image.size
    return image.crop((0, 0, int(width * 0.7), int(height * 0.7))).resize((width, height))


class Degraded:
    """A dataset of already-degraded copies, so the normal evaluation path is reused."""

    def __init__(self, rows: list[dict[str, str]], transform) -> None:
        self.rows = rows
        self.transform = transform

    def __len__(self) -> int:
        return len(self.rows)

    def __getitem__(self, index: int):
        from torchvision import transforms

        row = self.rows[index]
        with Image.open(RAW / row["path"]) as image:
            image = self.transform(image.convert("RGB"))
        resize = transforms.Compose(
            [
                transforms.Resize(256),
                transforms.CenterCrop(224),
                transforms.ToTensor(),
                transforms.Normalize([0.485, 0.456, 0.406], [0.229, 0.224, 0.225]),
            ]
        )
        return resize(image), STAGES.index(row["stage"])


def _run(model, rows: list[dict[str, str]], transform) -> dict:
    import torch
    from torch.utils.data import DataLoader

    loader = DataLoader(Degraded(rows, transform), batch_size=32)
    logits, labels = [], []
    with torch.no_grad():
        from ml.evaluate import softmax

        for images, batch_labels in loader:
            logits.append(softmax(model(images).numpy() / TEMP))
            labels.append(batch_labels.numpy())
    probs = np.concatenate(logits)
    labels = np.concatenate(labels)
    top = probs.argmax(axis=1)
    confidence = probs.max(axis=1)
    covered = confidence >= THRESHOLD
    return {
        "n": len(labels),
        "accuracy": round(float((top == labels).mean()), 4),
        "accuracy_when_covered": round(float((top[covered] == labels[covered]).mean()), 4) if covered.any() else None,
        "coverage": round(float(covered.mean()), 4),
        "asks_for_human_check_pct": round(float((~covered).mean()) * 100, 1),
        "per_class_recall": {
            stage: round(float((top[labels == index] == index).mean()), 4) if (labels == index).any() else None
            for index, stage in enumerate(STAGES)
        },
    }


def main() -> None:

    rows = [
        r
        for r in csv.DictReader((ARTIFACTS / "tomato_split_manifest.csv").open(encoding="utf-8"))
        if r["split"] == "test" and r["role"] == "original"
    ]
    model = load_model(REPO_ROOT / "ml" / "runs" / "best.pt")
    results = {"threshold": THRESHOLD, "split": "test originals (January batch)", "degradations": {}}
    for name, transform in DEGRADATIONS.items():
        results["degradations"][name] = _run(model, rows, transform)
        print(name, json.dumps(results["degradations"][name]))
    undegraded = _run(model, rows, lambda im: im)
    results["degradations"]["none_reference"] = undegraded
    (ARTIFACTS / "stress_test.json").write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8", newline="\n")
    print("wrote ml/artifacts/stress_test.json")


if __name__ == "__main__":
    main()
