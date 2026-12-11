"""Evaluate the trained model on the frozen split, calibrate it, and export artifacts.

Writes, into ml/artifacts/:
  eval.json        accuracy, per-class precision/recall, coverage-vs-accuracy curve,
                   ECE before and after temperature scaling, baseline comparison
  confusion.json   row-normalised validation confusion + per-class confidence pairs
  val_probs.npy    validation softmax outputs (calibrated) + true labels
  model.onnx       the calibrated model, for the API (no torch at serving time)
  labels.json      class order and preprocessing constants

The test split is used exactly once: this script. Run from the repo root:
    .venv/Scripts/python.exe -m ml.evaluate --checkpoint ml/runs/best.pt
"""

from __future__ import annotations

import argparse
import csv
import json
import time
from pathlib import Path

import numpy as np
import torch
from PIL import Image
from torch import nn
from torch.utils.data import DataLoader, Dataset
from torchvision import transforms
from torchvision.models import mobilenet_v3_small

REPO_ROOT = Path(__file__).resolve().parents[1]
RAW = REPO_ROOT / "data" / "raw" / "agrifreshnet" / "extracted"
ARTIFACTS = REPO_ROOT / "ml" / "artifacts"
MANIFEST = ARTIFACTS / "tomato_split_manifest.csv"
STAGES = ("fresh", "deteriorating", "severe")
SIZE = 224
IMAGE_MEAN = [0.485, 0.456, 0.406]
IMAGE_STD = [0.229, 0.224, 0.225]


class EvalDataset(Dataset):
    def __init__(self, rows: list[dict[str, str]]) -> None:
        self.rows = rows
        self.transform = transforms.Compose(
            [
                transforms.Resize(SIZE + 32),
                transforms.CenterCrop(SIZE),
                transforms.ToTensor(),
                transforms.Normalize(IMAGE_MEAN, IMAGE_STD),
            ]
        )

    def __len__(self) -> int:
        return len(self.rows)

    def __getitem__(self, index: int):
        row = self.rows[index]
        with Image.open(RAW / row["path"]) as image:
            image = image.convert("RGB")
        return self.transform(image), STAGES.index(row["stage"])


def load_model(checkpoint: Path) -> nn.Module:
    model = mobilenet_v3_small()
    model.classifier[3] = nn.Linear(model.classifier[3].in_features, len(STAGES))
    model.load_state_dict(torch.load(checkpoint, map_location="cpu"))
    model.eval()
    return model


@torch.no_grad()
def logits_for(model: nn.Module, rows: list[dict[str, str]], batch_size: int = 32) -> tuple[np.ndarray, np.ndarray]:
    loader = DataLoader(EvalDataset(rows), batch_size=batch_size)
    logits, labels = [], []
    for images, batch_labels in loader:
        logits.append(model(images).numpy())
        labels.append(batch_labels.numpy())
    return np.concatenate(logits), np.concatenate(labels)


def softmax(logits: np.ndarray) -> np.ndarray:
    shifted = logits - logits.max(axis=1, keepdims=True)
    exp = np.exp(shifted)
    return exp / exp.sum(axis=1, keepdims=True)


def fit_temperature(logits: np.ndarray, labels: np.ndarray) -> float:
    """Temperature scaling: one parameter, fitted on validation by NLL."""
    temperatures = np.exp(np.linspace(np.log(0.5), np.log(5.0), 200))
    best_t, best_nll = 1.0, np.inf
    for temperature in temperatures:
        probs = softmax(logits / temperature)
        nll = -np.log(np.maximum(probs[np.arange(len(labels)), labels], 1e-12)).mean()
        if nll < best_nll:
            best_t, best_nll = float(temperature), float(nll)
    return best_t


def expected_calibration_error(probs: np.ndarray, labels: np.ndarray, bins: int = 10) -> float:
    confidence = probs.max(axis=1)
    correct = probs.argmax(axis=1) == labels
    edges = np.linspace(0.0, 1.0, bins + 1)
    ece = 0.0
    for low, high in zip(edges[:-1], edges[1:], strict=False):
        mask = (confidence > low) & (confidence <= high)
        if not mask.any():
            continue
        ece += mask.mean() * abs(correct[mask].mean() - confidence[mask].mean())
    return float(ece)


def per_class(probs: np.ndarray, labels: np.ndarray) -> dict[str, dict[str, float]]:
    predicted = probs.argmax(axis=1)
    out = {}
    for index, stage in enumerate(STAGES):
        tp = int(((predicted == index) & (labels == index)).sum())
        fp = int(((predicted == index) & (labels != index)).sum())
        fn = int(((predicted != index) & (labels == index)).sum())
        out[stage] = {
            "support": int((labels == index).sum()),
            "precision": round(tp / (tp + fp), 4) if tp + fp else 0.0,
            "recall": round(tp / (tp + fn), 4) if tp + fn else 0.0,
            "f1": round(2 * tp / (2 * tp + fp + fn), 4) if tp or fp or fn else 0.0,
        }
    return out


def confusion_rows(probs: np.ndarray, labels: np.ndarray) -> list[list[float]]:
    matrix = np.zeros((len(STAGES), len(STAGES)), dtype=np.float64)
    predicted = probs.argmax(axis=1)
    for true, pred in zip(labels, predicted, strict=True):
        matrix[true, pred] += 1
    return (matrix / matrix.sum(axis=1, keepdims=True)).round(4).tolist()


def coverage_curve(probs: np.ndarray, labels: np.ndarray, thresholds: list[float]) -> list[dict]:
    """Accuracy among the covered share, at a range of max-confidence thresholds."""
    confidence = probs.max(axis=1)
    correct = probs.argmax(axis=1) == labels
    rows = []
    for threshold in thresholds:
        covered = confidence >= threshold
        rows.append(
            {
                "threshold": threshold,
                "coverage": round(float(covered.mean()), 4),
                "accuracy_on_covered": round(float(correct[covered].mean()), 4) if covered.any() else None,
            }
        )
    return rows


def confidence_pairs(probs: np.ndarray, labels: np.ndarray) -> dict[str, list[float]]:
    """For each *predicted* class: [confidence, was-correct] pairs, kept raw for the simulator."""
    predicted = probs.argmax(axis=1)
    confidence = probs.max(axis=1)
    correct = (predicted == labels).astype(np.float64)
    return {
        stage: np.column_stack([confidence[predicted == index], correct[predicted == index]]).tolist()
        for index, stage in enumerate(STAGES)
    }


def baseline_color_histogram(train_rows, eval_rows) -> dict:
    """A colour-histogram + logistic-regression baseline, trained on the train split only.

    Deliberately simple: the model has to beat it by a clear margin to justify
    its place in the pipeline.
    """
    from sklearn.linear_model import LogisticRegression

    def features(rows: list[dict[str, str]]) -> tuple[np.ndarray, np.ndarray]:
        X, y = [], []
        for row in rows:
            with Image.open(RAW / row["path"]) as image:
                image = image.convert("RGB").resize((64, 64))
                pixels = np.asarray(image, dtype=np.float32) / 255.0
            hist = np.concatenate(
                [np.histogram(pixels[:, :, channel], bins=16, range=(0, 1))[0] for channel in range(3)]
            ).astype(np.float32)
            X.append(hist / hist.sum())
            y.append(STAGES.index(row["stage"]))
        return np.stack(X), np.array(y)

    X_train, y_train = features(train_rows)
    X_eval, y_eval = features(eval_rows)
    model = LogisticRegression(max_iter=2000)
    model.fit(X_train, y_train)
    predictions = model.predict(X_eval)
    accuracy = float((predictions == y_eval).mean())
    return {"accuracy": round(accuracy, 4), "n_eval": int(len(y_eval))}


def export_onnx(model: nn.Module, temperature: float, path: Path) -> None:
    model = _frozen_with_temperature(model, temperature)
    dummy = torch.randn(1, 3, SIZE, SIZE)
    # Keep the weights inside the single .onnx file (no external .data
    # sidecar): the deployment artifact must be one small file.
    torch.onnx.export(
        model,
        dummy,
        path,
        input_names=["photo"],
        output_names=["logits"],
        dynamic_axes={"photo": {0: "batch"}, "logits": {0: "batch"}},
        opset_version=17,
        dynamo=False,
    )
    # Verify ONNX agrees with PyTorch on a few batches.
    import onnxruntime as ort

    session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    sample = torch.randn(4, 3, SIZE, SIZE)
    with torch.no_grad():
        expected = softmax(model(sample).numpy())
    actual = session.run(None, {"photo": sample.numpy()})[0]
    actual = softmax(actual)
    np.testing.assert_allclose(actual, expected, atol=1e-4)
    print("ONNX outputs match PyTorch within 1e-4")


def _frozen_with_temperature(model: nn.Module, temperature: float) -> nn.Module:
    """Wrap the model so the exported graph outputs calibrated probabilities."""

    class Frozen(nn.Module):
        def __init__(self, inner: nn.Module, t: float) -> None:
            super().__init__()
            self.inner = inner
            self.log_t = float(np.log(t))

        def forward(self, x: torch.Tensor) -> torch.Tensor:
            return torch.softmax(self.inner(x) / torch.exp(torch.tensor(self.log_t)), dim=1)

    frozen = Frozen(model, temperature)
    frozen.eval()
    return frozen


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--checkpoint", type=Path, default=REPO_ROOT / "ml" / "runs" / "best.pt")
    args = parser.parse_args()
    started = time.time()

    rows = list(csv.DictReader(MANIFEST.open(encoding="utf-8")))
    train_rows = [r for r in rows if r["split"] == "train" and r["role"] == "original"]
    val_rows = [r for r in rows if r["split"] == "val" and r["role"] == "original"]
    test_rows = [r for r in rows if r["split"] == "test" and r["role"] == "original"]

    model = load_model(args.checkpoint)
    val_logits, val_labels = logits_for(model, val_rows)
    test_logits, test_labels = logits_for(model, test_rows)

    temperature = fit_temperature(val_logits, val_labels)
    val_probs = softmax(val_logits / temperature)
    test_probs = softmax(test_logits / temperature)

    accuracy = float((test_probs.argmax(axis=1) == test_labels).mean())
    eval_payload = {
        "split": "January batch (held out); originals only",
        "test_images": int(len(test_labels)),
        "temperature": round(temperature, 4),
        "accuracy": round(accuracy, 4),
        "per_class": per_class(test_probs, test_labels),
        "confusion_rows": confusion_rows(test_probs, test_labels),
        "ece_before_calibration": round(expected_calibration_error(softmax(test_logits), test_labels), 4),
        "ece_after_calibration": round(expected_calibration_error(test_probs, test_labels), 4),
        "coverage_curve": coverage_curve(test_probs, test_labels, [0.4, 0.5, 0.6, 0.7, 0.8, 0.9]),
        "baseline_color_histogram": baseline_color_histogram(train_rows, test_rows),
        "note": (
            "The test batch is severe-heavy. Read per-class recall, not just accuracy. "
            "The colour-histogram baseline is trained on the train split only."
        ),
        "elapsed_s": round(time.time() - started, 1),
    }
    (ARTIFACTS / "eval.json").write_text(json.dumps(eval_payload, indent=2) + "\n", encoding="utf-8", newline="\n")

    confusion_payload = {
        "stages": list(STAGES),
        "normalised_rows": confusion_rows(val_probs, val_labels),
        "confidence_pairs": confidence_pairs(val_probs, val_labels),
        "source": "validation split originals, calibrated probabilities",
    }
    (ARTIFACTS / "confusion.json").write_text(json.dumps(confusion_payload, indent=2) + "\n", encoding="utf-8", newline="\n")

    np.savez(
        ARTIFACTS / "val_probs.npz",
        probs=val_probs.astype(np.float32),
        labels=val_labels.astype(np.int64),
        paths=np.array([row["path"] for row in val_rows]),
    )
    (ARTIFACTS / "labels.json").write_text(
        json.dumps(
            {
                "stages": list(STAGES),
                "display": {"fresh": "Fresh", "deteriorating": "Deteriorating", "severe": "Severely deteriorated"},
                "size": SIZE,
                "mean": IMAGE_MEAN,
                "std": IMAGE_STD,
                "input_name": "photo",
                "output_name": "probs",
                "temperature": round(temperature, 4),
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
        newline="\n",
    )

    export_onnx(model, temperature, ARTIFACTS / "model.onnx")
    print(json.dumps({k: eval_payload[k] for k in ("accuracy", "temperature", "ece_before_calibration", "ece_after_calibration")}, indent=2))


if __name__ == "__main__":
    main()
