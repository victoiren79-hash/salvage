"""Train the produce-aware freshness classifier and export the served artifacts.

The model is MobileNetV3-Small fine-tuned on the manifest built by
`ml/prepare_produce.py`. It has the same three stages as before, but it now sees
tomatoes, apples, bananas, strawberries, avocados and a small set of other
produce. The extra produce is a regulariser: a tomato-only model reads a fresh
apple or avocado through tomato colours and calls it rotten.

Evaluation is held out by source: the tomato January batch, the ripeness
dataset's session split, and whole source photographs for avocado/strawberry.
Temperature scaling is fitted on the validation rows and folded into ONNX.

Run from the repo root:
    .venv/Scripts/python.exe -m ml.train_produce --epochs 8
"""

from __future__ import annotations

import argparse
import csv
import json
import random
import time
from collections import Counter
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageChops, ImageEnhance, ImageOps
from torch import nn
from torch.utils.data import DataLoader, Dataset
from torchvision import transforms
from torchvision.models import MobileNet_V3_Small_Weights, mobilenet_v3_small

from ml.evaluate import (
    IMAGE_MEAN,
    IMAGE_STD,
    SIZE,
    STAGES,
    coverage_curve,
    expected_calibration_error,
    export_onnx,
    fit_temperature,
    per_class,
    softmax,
)

REPO_ROOT = Path(__file__).resolve().parents[1]
MANIFEST = REPO_ROOT / "ml" / "artifacts" / "produce_manifest.csv"
ARTIFACTS = REPO_ROOT / "ml" / "artifacts"
RUNS = REPO_ROOT / "ml" / "runs"
MODEL_VERSION = "mobilenet_v3_small-produce-v2"
SUPPORTED = ("tomato", "apple", "banana", "strawberry", "avocado")
STAGE_INDEX = {stage: index for index, stage in enumerate(STAGES)}


def set_seed(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)


def read_manifest() -> list[dict[str, str]]:
    with MANIFEST.open(encoding="utf-8") as handle:
        return list(csv.DictReader(handle))


def _normalize_exposure(image: Image.Image, target: float = 0.8) -> Image.Image:
    """Serve the same brightness normalization the API applies. Keep in step.

    Uses the brightest channel's histogram in C (as `app.inference` does) rather
    than a float copy of every pixel: a 12 MP phone photo is common here and the
    numpy version cost ~70 ms per image on every training epoch.
    """
    red, green, blue = image.split()
    brightest = ImageChops.lighter(ImageChops.lighter(red, green), blue)
    histogram = brightest.histogram()
    total = sum(histogram)
    if total == 0:
        return image
    luminance = sum(value * count for value, count in enumerate(histogram)) / total / 255.0
    if luminance <= 0.01:
        return image
    factor = min(max(target / luminance, 0.5), 2.5)
    if abs(factor - 1.0) < 0.02:
        return image
    return ImageEnhance.Brightness(image).enhance(factor)


class RandomSolidPad:
    """Pad the frame with a random solid colour so the model does not learn one background.

    Serving sees market photos on tables, cloth, crates and dark shelves, while
    the dataset crops were mostly shot against foliage and soil. A solid-colour
    border (white studio, dark shelf, warm cloth) is a cheap way to break the
    background shortcut without changing the fruit.
    """

    def __init__(self, p: float = 0.35, max_pad: float = 0.28) -> None:
        self.p = p
        self.max_pad = max_pad

    def __call__(self, image: Image.Image) -> Image.Image:
        if random.random() > self.p:
            return image
        width, height = image.size
        pad = max(1, int(max(width, height) * random.uniform(0.04, self.max_pad)))
        palette = [
            (250, 250, 248),
            (238, 235, 228),
            (20, 21, 22),
            (38, 30, 24),
            (128, 118, 104),
            (196, 184, 160),
        ]
        if random.random() < 0.5:
            colour = random.choice(palette)
        else:
            colour = (random.randint(0, 255), random.randint(0, 255), random.randint(0, 255))
        canvas = Image.new("RGB", (width + 2 * pad, height + 2 * pad), colour)
        canvas.paste(image, (pad, pad))
        return canvas


class ProduceDataset(Dataset):
    """Dataset that applies the same exposure normalisation as the API before augmenting.

    Training used to see the raw dark phone photos and the evaluator saw the
    normalized versions, so the two paths disagreed. Both now go through
    `_normalize_exposure`, matching `app.inference`.
    """

    def __init__(
        self,
        rows: list[dict[str, str]],
        transform,
        exposure: bool = True,
        resize_max: int | None = None,
    ) -> None:
        self.rows = rows
        self.transform = transform
        self.exposure = exposure
        self.resize_max = resize_max

    def __len__(self) -> int:
        return len(self.rows)

    def __getitem__(self, index: int):
        row = self.rows[index]
        with Image.open(REPO_ROOT / row["path"]) as image:
            if self.resize_max and image.format == "JPEG":
                # Decode at a reduced DCT scale (fast, same picture) instead of
                # loading a 12 MP frame only to crop 224 px from it.
                image.draft("RGB", (self.resize_max, self.resize_max))
            image = ImageOps.exif_transpose(image).convert("RGB")
            if self.exposure:
                image = _normalize_exposure(image)
            if self.resize_max:
                image.thumbnail((self.resize_max, self.resize_max), Image.Resampling.BILINEAR)
        return self.transform(image), STAGE_INDEX[row["stage"]]


def train_transform():
    return transforms.Compose(
        [
            RandomSolidPad(p=0.35),
            transforms.RandomResizedCrop(SIZE, scale=(0.5, 1.0), ratio=(0.78, 1.28)),
            transforms.RandomHorizontalFlip(),
            transforms.RandomApply(
                [transforms.RandomAffine(degrees=15, translate=(0.06, 0.06), shear=4)], p=0.4
            ),
            transforms.ColorJitter(brightness=0.35, contrast=0.35, saturation=0.25, hue=0.04),
            transforms.RandomApply(
                [transforms.GaussianBlur(kernel_size=3, sigma=(0.1, 1.4))], p=0.25
            ),
            transforms.ToTensor(),
            transforms.Normalize(IMAGE_MEAN, IMAGE_STD),
            transforms.RandomErasing(p=0.15, scale=(0.02, 0.1), ratio=(0.3, 3.0), value=0.0),
        ]
    )


def eval_transform():
    return transforms.Compose(
        [
            transforms.Resize(SIZE + 32),
            transforms.CenterCrop(SIZE),
            transforms.ToTensor(),
            transforms.Normalize(IMAGE_MEAN, IMAGE_STD),
        ]
    )


def class_weights(rows: list[dict[str, str]]) -> torch.Tensor:
    counts = Counter(row["stage"] for row in rows)
    total = sum(counts.values())
    return torch.tensor(
        [total / (len(STAGES) * counts[stage]) for stage in STAGES], dtype=torch.float32
    )


def macro_f1(predicted: np.ndarray, labels: np.ndarray) -> float:
    scores = []
    for index in range(len(STAGES)):
        tp = int(((predicted == index) & (labels == index)).sum())
        fp = int(((predicted == index) & (labels != index)).sum())
        fn = int(((predicted != index) & (labels == index)).sum())
        scores.append(2 * tp / (2 * tp + fp + fn) if tp or fp or fn else 0.0)
    return float(np.mean(scores))


def evaluate(model: nn.Module, rows: list[dict[str, str]], batch_size: int = 32) -> tuple[np.ndarray, np.ndarray]:
    loader = DataLoader(
        ProduceDataset(rows, eval_transform(), exposure=True), batch_size=batch_size
    )
    logits, labels = [], []
    model.eval()
    with torch.no_grad():
        for images, batch_labels in loader:
            logits.append(model(images).numpy())
            labels.append(batch_labels.numpy())
    return np.concatenate(logits), np.concatenate(labels)


def per_produce(
    rows: list[dict[str, str]], probs: np.ndarray, labels: np.ndarray
) -> dict[str, dict]:
    result = {}
    predicted = probs.argmax(axis=1)
    for produce in sorted({row["produce"] for row in rows}):
        mask = np.array([row["produce"] == produce for row in rows])
        if not mask.any():
            continue
        result[produce] = {
            "n": int(mask.sum()),
            "accuracy": round(float((predicted[mask] == labels[mask]).mean()), 4),
            "per_class": per_class(probs[mask], labels[mask]),
        }
    return result


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--epochs", type=int, default=8)
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--lr", type=float, default=3e-4)
    parser.add_argument("--seed", type=int, default=20261217)
    parser.add_argument("--workers", type=int, default=0)
    args = parser.parse_args()

    set_seed(args.seed)
    rows = read_manifest()
    train_rows = [row for row in rows if row["split"] == "train"]
    val_rows = [row for row in rows if row["split"] == "val"]
    test_rows = [row for row in rows if row["split"] == "test"]
    if not train_rows or not val_rows or not test_rows:
        raise SystemExit("the manifest must contain train, val and test rows")

    loaders = {
        "train": DataLoader(
            ProduceDataset(train_rows, train_transform(), resize_max=512),
            batch_size=args.batch_size,
            shuffle=True,
            num_workers=args.workers,
            drop_last=True,
        ),
        "val": DataLoader(
            ProduceDataset(val_rows, eval_transform(), exposure=True),
            batch_size=args.batch_size,
            num_workers=args.workers,
        ),
    }

    model = mobilenet_v3_small(weights=MobileNet_V3_Small_Weights.IMAGENET1K_V1)
    model.classifier[3] = nn.Linear(model.classifier[3].in_features, len(STAGES))
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=args.epochs)
    loss_fn = nn.CrossEntropyLoss(weight=class_weights(train_rows))

    RUNS.mkdir(parents=True, exist_ok=True)
    best_score, best_epoch, history = -1.0, -1, []
    started = time.time()
    for epoch in range(1, args.epochs + 1):
        model.train()
        total_loss, seen = 0.0, 0
        for images, labels in loaders["train"]:
            optimizer.zero_grad()
            loss = loss_fn(model(images), labels)
            loss.backward()
            optimizer.step()
            total_loss += loss.item() * images.shape[0]
            seen += images.shape[0]
   
        model.eval()
        val_logits, val_labels = [], []
        with torch.no_grad():
            for images, labels in loaders["val"]:
                val_logits.append(model(images).numpy())
                val_labels.append(labels.numpy())
        val_probs = softmax(np.concatenate(val_logits))
        val_labels = np.concatenate(val_labels)
        score = macro_f1(val_probs.argmax(axis=1), val_labels)
        scheduler.step()
        row = {
            "epoch": epoch,
            "train_loss": round(total_loss / seen, 4),
            "val_macro_f1": round(score, 4),
            "val_accuracy": round(float((val_probs.argmax(axis=1) == val_labels).mean()), 4),
            "elapsed_s": round(time.time() - started, 1),
        }
        history.append(row)
        print(json.dumps(row), flush=True)
        if score > best_score:
            best_score, best_epoch = score, epoch
            torch.save(model.state_dict(), RUNS / "produce_best.pt")

    model.load_state_dict(torch.load(RUNS / "produce_best.pt", map_location="cpu"))
    val_logits, val_labels = evaluate(model, val_rows)
    test_logits, test_labels = evaluate(model, test_rows)
    temperature = fit_temperature(val_logits, val_labels)
    test_probs = softmax(test_logits / temperature)

    evaluation = {
        "split": "held-out produce: tomato January batch, apple/banana session split, avocado/strawberry source-photo split",
        "test_images": len(test_labels),
        "temperature": round(temperature, 4),
        "accuracy": round(float((test_probs.argmax(axis=1) == test_labels).mean()), 4),
        "balanced_accuracy": round(
            float(
                np.mean(
                    [
                        float((test_probs.argmax(axis=1)[test_labels == i] == i).mean())
                        for i in range(len(STAGES))
                        if (test_labels == i).any()
                    ]
                )
            ),
            4,
        ),
        "per_class": per_class(test_probs, test_labels),
        "per_produce": per_produce(test_rows, test_probs, test_labels),
        "confusion_rows": np.zeros((3, 3)).tolist(),
        "ece_before_calibration": round(expected_calibration_error(softmax(test_logits), test_labels), 4),
        "ece_after_calibration": round(expected_calibration_error(test_probs, test_labels), 4),
        "coverage_curve": coverage_curve(test_probs, test_labels, [0.4, 0.5, 0.6, 0.7, 0.8, 0.9]),
        "supported_produce": list(SUPPORTED),
        "model_version": MODEL_VERSION,
        "note": (
            "The tomato test batch is severe-heavy; the apple and banana slices come from "
            "session-held-out crops, and the avocado/strawberry slices hold out whole source "
            "photos. Read per-produce accuracy and per-class recall, not one headline."
        ),
    }
    matrix = np.zeros((3, 3), dtype=np.float64)
    predicted = test_probs.argmax(axis=1)
    for true, pred in zip(test_labels, predicted, strict=True):
        matrix[true, pred] += 1
    evaluation["confusion_rows"] = (matrix / matrix.sum(axis=1, keepdims=True)).round(4).tolist()

    (ARTIFACTS / "eval.json").write_text(
        json.dumps(evaluation, indent=2) + "\n", encoding="utf-8", newline="\n"
    )
    labels = {
        "stages": list(STAGES),
        "display": {
            "fresh": "Fresh",
            "deteriorating": "Deteriorating",
            "severe": "Severely deteriorated",
        },
        "produce": list(SUPPORTED),
        "model_version": MODEL_VERSION,
        "size": SIZE,
        "mean": IMAGE_MEAN,
        "std": IMAGE_STD,
        "input_name": "photo",
        "output_name": "probs",
        "temperature": round(temperature, 4),
    }
    (ARTIFACTS / "labels.json").write_text(
        json.dumps(labels, indent=2) + "\n", encoding="utf-8", newline="\n"
    )
    (ARTIFACTS / "produce_train_history.json").write_text(
        json.dumps(
            {
                "epochs": args.epochs,
                "batch_size": args.batch_size,
                "lr": args.lr,
                "seed": args.seed,
                "best_epoch": best_epoch,
                "best_val_macro_f1": round(best_score, 4),
                "history": history,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
        newline="\n",
    )
    export_onnx(model, temperature, ARTIFACTS / "model.onnx")
    print(
        json.dumps(
            {
                "accuracy": evaluation["accuracy"],
                "balanced_accuracy": evaluation["balanced_accuracy"],
                "temperature": evaluation["temperature"],
                "best_val_macro_f1": round(best_score, 4),
                "per_produce": {
                    name: stats["accuracy"] for name, stats in evaluation["per_produce"].items()
                },
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
