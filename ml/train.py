"""Fine-tune a small tomato-freshness classifier on the frozen split.

Deliberately boring: MobileNetV3-Small, light augmentation plus phone-style
augmentation, class weights, early stopping on validation. Outputs checkpoints
and raw validation probabilities; calibration, evaluation, the baseline and the
ONNX export are separate scripts so each can be re-run cheaply.

Run from the repo root (inside the project venv):
    .venv/Scripts/python.exe -m ml.train --epochs 12
"""

from __future__ import annotations

import argparse
import csv
import json
import random
import time
from pathlib import Path

import numpy as np
import torch
from PIL import Image
from torch import nn
from torch.utils.data import DataLoader, Dataset
from torchvision import transforms
from torchvision.models import MobileNet_V3_Small_Weights, mobilenet_v3_small

REPO_ROOT = Path(__file__).resolve().parents[1]
RAW = REPO_ROOT / "data" / "raw" / "agrifreshnet" / "extracted"
ARTIFACTS = REPO_ROOT / "ml" / "artifacts"
RUNS = REPO_ROOT / "ml" / "runs"
MANIFEST = ARTIFACTS / "tomato_split_manifest.csv"

STAGES = ("fresh", "deteriorating", "severe")
STAGE_INDEX = {stage: index for index, stage in enumerate(STAGES)}


def set_seed(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)


def read_manifest() -> list[dict[str, str]]:
    with MANIFEST.open(encoding="utf-8") as handle:
        return list(csv.DictReader(handle))


class TomatoDataset(Dataset):
    def __init__(self, rows: list[dict[str, str]], transform) -> None:
        self.rows = rows
        self.transform = transform

    def __len__(self) -> int:
        return len(self.rows)

    def __getitem__(self, index: int):
        row = self.rows[index]
        with Image.open(RAW / row["path"]) as image:
            image = image.convert("RGB")
        return self.transform(image), STAGE_INDEX[row["stage"]]


def transforms_for(train: bool, size: int = 224):
    normalize = transforms.Normalize(mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225])
    if not train:
        return transforms.Compose(
            [transforms.Resize(size + 32), transforms.CenterCrop(size), transforms.ToTensor(), normalize]
        )
    # Light generalisation plus phone-style degradation: the dataset was shot
    # on phones already, and the market adds blur and colour casts.
    return transforms.Compose(
        [
            transforms.RandomResizedCrop(size, scale=(0.7, 1.0)),
            transforms.RandomHorizontalFlip(),
            transforms.RandomApply([transforms.RandomAffine(degrees=10, translate=(0.05, 0.05))], p=0.4),
            transforms.ColorJitter(brightness=0.25, contrast=0.25, saturation=0.15, hue=0.02),
            transforms.RandomApply([transforms.GaussianBlur(kernel_size=3, sigma=(0.1, 1.2))], p=0.25),
            transforms.ToTensor(),
            normalize,
        ]
    )


def class_weights(rows: list[dict[str, str]]) -> torch.Tensor:
    counts = np.zeros(len(STAGES), dtype=np.float64)
    for row in rows:
        counts[STAGE_INDEX[row["stage"]]] += 1
    weights = counts.sum() / (len(STAGES) * counts)
    return torch.tensor(weights, dtype=torch.float32)


def train(epochs: int, batch_size: int, lr: float, seed: int, workers: int) -> dict:
    set_seed(seed)
    rows = read_manifest()
    # Copies are training-only: a transformed view of a photo must never land
    # in an evaluation split (see ml/prepare_data.py).
    train_rows = [r for r in rows if r["split"] == "train" and r["role"] == "original"]
    copy_rows = [r for r in rows if r["split"] == "train" and r["role"] == "aug_copy"]
    val_rows = [r for r in rows if r["split"] == "val" and r["role"] == "original"]
    train_rows = train_rows + copy_rows  # only 640 copies; kept to keep every epoch comparable

    loaders = {
        "train": DataLoader(
            TomatoDataset(train_rows, transforms_for(True)),
            batch_size=batch_size,
            shuffle=True,
            num_workers=workers,
            persistent_workers=workers > 0,
            drop_last=True,
        ),
        "val": DataLoader(TomatoDataset(val_rows, transforms_for(False)), batch_size=batch_size, num_workers=workers),
    }

    weights = MobileNet_V3_Small_Weights.IMAGENET1K_V1
    model = mobilenet_v3_small(weights=weights)
    model.classifier[3] = nn.Linear(model.classifier[3].in_features, len(STAGES))
    optimizer = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs)
    loss_fn = nn.CrossEntropyLoss(weight=class_weights(train_rows))

    RUNS.mkdir(parents=True, exist_ok=True)
    best_acc, best_epoch, history = -1.0, -1, []
    started = time.time()
    for epoch in range(1, epochs + 1):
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
        correct, val_total, val_loss = 0, 0, 0.0
        with torch.no_grad():
            for images, labels in loaders["val"]:
                logits = model(images)
                val_loss += loss_fn(logits, labels).item() * images.shape[0]
                correct += int((logits.argmax(dim=1) == labels).sum())
                val_total += images.shape[0]
        scheduler.step()
        row = {
            "epoch": epoch,
            "train_loss": round(total_loss / seen, 4),
            "val_loss": round(val_loss / val_total, 4),
            "val_accuracy": round(correct / val_total, 4),
            "elapsed_s": round(time.time() - started, 1),
        }
        history.append(row)
        print(json.dumps(row), flush=True)
        if row["val_accuracy"] > best_acc or (row["val_accuracy"] == best_acc and epoch < best_epoch):
            best_acc, best_epoch = row["val_accuracy"], epoch
            torch.save(model.state_dict(), RUNS / "best.pt")
    print(f"best val accuracy {best_acc:.4f} at epoch {best_epoch}", flush=True)
    with (ARTIFACTS / "train_history.json").open("w", encoding="utf-8") as handle:
        json.dump({"epochs": epochs, "batch_size": batch_size, "lr": lr, "seed": seed, "history": history}, handle, indent=2)
    return {"best_val_accuracy": best_acc, "best_epoch": best_epoch}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--epochs", type=int, default=12)
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--lr", type=float, default=3e-4)
    parser.add_argument("--seed", type=int, default=20261209)
    parser.add_argument("--workers", type=int, default=0, help="Windows: keep 0; the loader is fast enough.")
    args = parser.parse_args()
    print(train(args.epochs, args.batch_size, args.lr, args.seed, args.workers))
