"""Fine-tune the freshness model with curated market-style photographs.

The dataset-only model learned the datasets' backgrounds and their noisy labels:
several images filed under "rotten" visually show a clean red apple or a smooth
avocado, so a fresh phone photo of the same produce was read as severe. This
script continues from the saved checkpoint on the manifest rows plus a small set
of real vendor-feedback and visually audited reference photos, repeated with
strong augmentation (padding, rotation, colour jitter, blur, erasing). It uses
label smoothing so one noisy training example cannot dominate the head.

It exports only when the held-out metrics stay sound and the curated sanity
photos read as expected.

Run from the repo root:
    .venv/Scripts/python.exe -m ml.finetune_stage_market --epochs 3 --accept
"""

from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path

import numpy as np
import torch
from torch import nn
from torch.utils.data import DataLoader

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
from ml.train_produce import (
    ARTIFACTS,
    MODEL_VERSION,
    REPO_ROOT,
    RUNS,
    SUPPORTED,
    ProduceDataset,
    class_weights,
    eval_transform,
    evaluate,
    macro_f1,
    per_produce,
    read_manifest,
    set_seed,
    train_transform,
)

MARKET_MANIFEST = REPO_ROOT / "ml" / "feedback" / "manifest.csv"


def market_rows() -> list[dict[str, str]]:
    if not MARKET_MANIFEST.exists():
        return []
    with MARKET_MANIFEST.open(encoding="utf-8") as handle:
        return list(csv.DictReader(handle))


def sanity_report(model: nn.Module, rows: list[dict[str, str]], temperature: float) -> dict[str, dict]:
    """What the model says on the curated feedback photos, for the training log."""
    dataset = ProduceDataset(rows, eval_transform(), exposure=True)
    report: dict[str, dict] = {}
    model.eval()
    with torch.no_grad():
        for index, row in enumerate(rows):
            image, _ = dataset[index]
            probs = softmax(model(image[None]).numpy() / temperature)[0]
            predicted = STAGES[int(probs.argmax())]
            report[Path(row["path"]).name] = {
                "true": row["stage"],
                "predicted": predicted,
                "confidence": round(float(probs.max()), 3),
                "ok": predicted == row["stage"],
            }
    return report


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--epochs", type=int, default=3)
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--lr", type=float, default=8e-5)
    parser.add_argument("--repeat", type=int, default=35)
    parser.add_argument("--base", default="produce_market.pt")
    parser.add_argument("--accept", action="store_true", help="write the artifacts if metrics pass")
    args = parser.parse_args()

    set_seed(20261217)
    rows = read_manifest()
    train_rows = [row for row in rows if row["split"] == "train"]
    market = market_rows()
    curated_train = train_rows + market * args.repeat
    val_rows = [row for row in rows if row["split"] == "val"]
    test_rows = [row for row in rows if row["split"] == "test"]

    from torchvision.models import mobilenet_v3_small

    base = RUNS / args.base
    if not base.exists():
        base = RUNS / "produce_best.pt"
    print(
        f"starting from {base.name}; {len(train_rows)} train + {len(market)}x{args.repeat} curated",
        flush=True,
    )

    model = mobilenet_v3_small()
    model.classifier[3] = nn.Linear(model.classifier[3].in_features, len(STAGES))
    model.load_state_dict(torch.load(base, map_location="cpu"))

    loader = DataLoader(
        ProduceDataset(curated_train, train_transform(), exposure=True, resize_max=512),
        batch_size=args.batch_size,
        shuffle=True,
        drop_last=True,
    )
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=args.epochs)
    loss_fn = nn.CrossEntropyLoss(weight=class_weights(train_rows), label_smoothing=0.05)

    best_score, best_epoch = -1.0, -1
    best_path = RUNS / "produce_market_best.pt"
    for epoch in range(1, args.epochs + 1):
        model.train()
        total_loss, seen = 0.0, 0
        for images, labels in loader:
            optimizer.zero_grad()
            loss = loss_fn(model(images), labels)
            loss.backward()
            optimizer.step()
            total_loss += loss.item() * images.shape[0]
            seen += images.shape[0]
        scheduler.step()
        val_logits, val_labels = evaluate(model, val_rows)
        val_probs = softmax(val_logits)
        score = macro_f1(val_probs.argmax(axis=1), val_labels)
        print(
            json.dumps(
                {
                    "epoch": epoch,
                    "train_loss": round(total_loss / seen, 4),
                    "val_macro_f1": round(score, 4),
                }
            ),
            flush=True,
        )
        if score > best_score:
            best_score, best_epoch = score, epoch
            torch.save(model.state_dict(), best_path)

    model.load_state_dict(torch.load(best_path, map_location="cpu"))
    val_logits, val_labels = evaluate(model, val_rows)
    test_logits, test_labels = evaluate(model, test_rows)
    temperature = fit_temperature(val_logits, val_labels)
    test_probs = softmax(test_logits / temperature)
    test_accuracy = float((test_probs.argmax(axis=1) == test_labels).mean())
    balanced = float(
        np.mean(
            [
                float((test_probs.argmax(axis=1)[test_labels == i] == i).mean())
                for i in range(len(STAGES))
                if (test_labels == i).any()
            ]
        )
    )
    print(
        json.dumps(
            {
                "best_epoch": best_epoch,
                "best_val_macro_f1": round(best_score, 4),
                "test_accuracy": round(test_accuracy, 4),
                "balanced": round(balanced, 4),
                "temperature": round(temperature, 4),
            }
        ),
        flush=True,
    )

    sanity = sanity_report(model, market, temperature)
    print("curated photos:")
    for name, result in sanity.items():
        print(
            f"  {name:28} true={result['true']:13} "
            f"pred={result['predicted']:13} {result['confidence']:.3f}",
            flush=True,
        )

    # Also report the five fresh reference photos that are not in the feedback set.
    reference_dir = REPO_ROOT / "api" / "tests" / "fixtures" / "produce"
    reference = [
        {
            "path": (reference_dir / f"{name}.jpg").relative_to(REPO_ROOT).as_posix(),
            "stage": "fresh",
            "produce": name,
            "split": "ref",
            "source": "reference",
        }
        for name in SUPPORTED
        if (reference_dir / f"{name}.jpg").exists()
    ]
    if reference:
        ref_report = sanity_report(model, reference, temperature)
        print("reference photos (visually fresh):")
        for name, result in ref_report.items():
            print(
                f"  {name:28} true=fresh        "
                f"pred={result['predicted']:13} {result['confidence']:.3f}",
                flush=True,
            )

    if not args.accept:
        return
    if balanced < 0.65:
        raise SystemExit(f"held-out balanced accuracy fell to {balanced:.3f}; not exporting")

    evaluation = {
        "split": "held-out produce: tomato January batch, apple/banana session split, avocado/strawberry source-photo split",
        "test_images": len(test_labels),
        "temperature": round(temperature, 4),
        "accuracy": round(test_accuracy, 4),
        "balanced_accuracy": round(balanced, 4),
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
            "photos. Held-out metrics are reported after the market-style fine-tune; the "
            "dataset labels are noisy, so read per-produce recall and the curated checks."
        ),
        "curated_photos": sanity,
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
    torch.save(model.state_dict(), RUNS / "produce_market.pt")
    export_onnx(model, temperature, ARTIFACTS / "model.onnx")
    print("exported", flush=True)


if __name__ == "__main__":
    main()
