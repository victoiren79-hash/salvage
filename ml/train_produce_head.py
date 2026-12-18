"""Re-fit the stage classifier head on curated market-style photographs.

The full-network fine-tune learned dataset backgrounds and label noise; a fresh
red apple or smooth avocado on a plain background could still be called severe.
The frozen penultimate features of the produce-aware backbone are a much better
place to correct the decision boundary without unlearning the dataset:

* the shared MobileNetV3-Small backbone stays exactly as `produce_market.pt`
  trained it;
* a L2-regularised linear head is fitted on the standardised 576-d features of
  the manifest training rows plus augmented views of the vendor-feedback and
  visually audited photos in `ml/feedback/`;
* temperature scaling is refitted on the manifest validation rows and folded
  into the exported ONNX graph.

Held-out manifest test metrics are written to `ml/artifacts/eval.json`; the
curated photos are listed there too, separately from the held-out figures.

Run from the repo root (after `ml.train_produce` has produced a checkpoint):
    .venv/Scripts/python.exe -m ml.train_produce_head
"""

from __future__ import annotations

import csv
import json
import random
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageEnhance, ImageOps
from torch import nn
from torch.utils.data import DataLoader
from torchvision.models import mobilenet_v3_small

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
    _normalize_exposure,
    eval_transform,
    macro_f1,
    per_produce,
    read_manifest,
)

FEEDBACK_MANIFEST = REPO_ROOT / "ml" / "feedback" / "manifest.csv"
CURATED_VIEWS = 41
SEED = 20261217
CURATED_WEIGHT = 8.0
HEAD_C = 0.03


def feedback_rows() -> list[dict[str, str]]:
    if not FEEDBACK_MANIFEST.exists():
        return []
    with FEEDBACK_MANIFEST.open(encoding="utf-8") as handle:
        return list(csv.DictReader(handle))


def load_rgb(path: Path) -> Image.Image:
    with Image.open(REPO_ROOT / path) as image:
        return ImageOps.exif_transpose(image).convert("RGB")


def augment(image: Image.Image, rng: random.Random) -> Image.Image:
    """A market-style view: tighter crop, mirror, solid pad, modest colour shift."""
    width, height = image.size
    scale = rng.uniform(0.7, 1.0)
    crop_w, crop_h = int(width * scale), int(height * scale)
    left = rng.randint(0, max(0, width - crop_w))
    top = rng.randint(0, max(0, height - crop_h))
    view = image.crop((left, top, left + crop_w, top + crop_h))
    if rng.random() < 0.5:
        view = ImageOps.mirror(view)
    if rng.random() < 0.5:
        pad = max(1, int(max(crop_w, crop_h) * rng.uniform(0.05, 0.3)))
        if rng.random() < 0.5:
            colour = tuple(rng.randint(0, 255) for _ in range(3))
        else:
            colour = (rng.choice([245, 20, 120, 200]),) * 3
        view = ImageOps.expand(view, border=pad, fill=colour)
    width, height = view.size
    side = max(width, height)
    canvas = Image.new("RGB", (side, side), (30, 30, 30))
    canvas.paste(view, ((side - width) // 2, (side - height) // 2))
    view = ImageEnhance.Brightness(canvas).enhance(rng.uniform(0.7, 1.3))
    view = ImageEnhance.Contrast(view).enhance(rng.uniform(0.8, 1.25))
    view = ImageEnhance.Color(view).enhance(rng.uniform(0.7, 1.3))
    return view


def backbone_features(model: nn.Module, images: torch.Tensor) -> np.ndarray:
    with torch.no_grad():
        features = model.avgpool(model.features(images)).flatten(1)
    return features.numpy()


def extract_manifest_features(model: nn.Module, rows: list[dict[str, str]]) -> np.ndarray:
    loader = DataLoader(ProduceDataset(rows, eval_transform(), exposure=True), batch_size=32)
    chunks = []
    with torch.no_grad():
        for images, _ in loader:
            chunks.append(backbone_features(model, images))
    return np.concatenate(chunks)


def extract_feedback_features(model: nn.Module, rows: list[dict[str, str]]) -> tuple[np.ndarray, np.ndarray]:
    transform = eval_transform()
    feats: list[np.ndarray] = []
    labels: list[int] = []
    for index, row in enumerate(rows):
        rng = random.Random(1000 + index)
        source = load_rgb(Path(row["path"]))
        for variant in range(CURATED_VIEWS):
            view = source if variant == 0 else augment(source, rng)
            tensor = transform(_normalize_exposure(view))[None]
            feats.append(backbone_features(model, tensor)[0])
            labels.append(STAGES.index(row["stage"]))
    return np.stack(feats), np.array(labels)


def build_model(base: Path, linear: nn.Linear) -> nn.Module:
    model = mobilenet_v3_small()
    model.classifier[3] = nn.Linear(model.classifier[3].in_features, len(STAGES))
    model.load_state_dict(torch.load(base, map_location="cpu"))
    # Keep the trained convolutional features; replace the classification head.
    model.classifier = nn.Sequential(nn.Flatten(), linear)
    model.eval()
    return model


def main() -> None:
    from sklearn.linear_model import LogisticRegression
    from sklearn.preprocessing import StandardScaler

    random.seed(SEED)
    np.random.seed(SEED)
    torch.manual_seed(SEED)
    torch.set_num_threads(8)

    manifest = read_manifest()
    train_rows = [r for r in manifest if r["split"] == "train"]
    val_rows = [r for r in manifest if r["split"] == "val"]
    test_rows = [r for r in manifest if r["split"] == "test"]

    base = RUNS / "produce_market.pt"
    if not base.exists():
        base = RUNS / "produce_best.pt"
    if not base.exists():
        raise SystemExit(f"missing {base}; run ml.train_produce first")

    # The backbone whose penultimate features the head is fitted on.
    base_model = mobilenet_v3_small()
    base_model.classifier[3] = nn.Linear(base_model.classifier[3].in_features, len(STAGES))
    base_model.load_state_dict(torch.load(base, map_location="cpu"))
    base_model.eval()

    print("extracting manifest features...", flush=True)
    Xtr = extract_manifest_features(base_model, train_rows)
    ytr = np.array([STAGES.index(r["stage"]) for r in train_rows])
    Xva = extract_manifest_features(base_model, val_rows)
    yva = np.array([STAGES.index(r["stage"]) for r in val_rows])
    Xte = extract_manifest_features(base_model, test_rows)
    yte = np.array([STAGES.index(r["stage"]) for r in test_rows])

    feedback = feedback_rows()
    print(f"extracting curated features for {len(feedback)} photos...", flush=True)
    Xfb, yfb = extract_feedback_features(base_model, feedback)

    scaler = StandardScaler().fit(Xtr)
    X_train = np.concatenate([scaler.transform(Xtr), scaler.transform(Xfb)])
    y_train = np.concatenate([ytr, yfb])
    # Curated field photos need more say than their raw row count: they are the
    # only real-phone examples of overripe banana and mouldy tomato, and the
    # held-out dataset cannot supply those backgrounds.
    sample_weight = np.concatenate(
        [np.ones(len(Xtr)), np.full(len(Xfb), CURATED_WEIGHT)]
    )
    classifier = LogisticRegression(C=HEAD_C, max_iter=5000).fit(
        X_train, y_train, sample_weight=sample_weight
    )

    val_logits = classifier.decision_function(scaler.transform(Xva))
    test_logits = classifier.decision_function(scaler.transform(Xte))
    temperature = fit_temperature(val_logits, yva)
    val_probs = softmax(val_logits / temperature)
    test_probs = softmax(test_logits / temperature)
    accuracy = float((test_probs.argmax(axis=1) == yte).mean())
    balanced = float(np.mean([(test_probs.argmax(axis=1)[yte == i] == i).mean() for i in range(3)]))
    print(
        json.dumps(
            {
                "test_accuracy": round(accuracy, 4),
                "balanced_accuracy": round(balanced, 4),
                "temperature": round(temperature, 4),
                "val_macro_f1": round(macro_f1(val_probs.argmax(axis=1), yva), 4),
                "feedback_train_accuracy": round(
                    float((classifier.predict(scaler.transform(Xfb)) == yfb).mean()), 4
                ),
            }
        ),
        flush=True,
    )

    # The sanity table reads each feedback photo through the exact serving path
    # (base view only, no test-time augmentation).
    transform = eval_transform()
    curated_report = {}
    for row in feedback:
        source = load_rgb(Path(row["path"]))
        tensor = transform(_normalize_exposure(source))[None]
        feature = backbone_features(base_model, tensor)
        logits = classifier.decision_function(scaler.transform(feature))
        probs = softmax(logits / temperature)[0]
        predicted = STAGES[int(probs.argmax())]
        curated_report[Path(row["path"]).name] = {
            "true": row["stage"],
            "predicted": predicted,
            "confidence": round(float(probs.max()), 3),
            "ok": predicted == row["stage"],
        }
        print(
            f"  {Path(row['path']).name:28} true={row['stage']:13} "
            f"pred={predicted:13} {probs.max():.3f}",
            flush=True,
        )

    # Fold scaler + logistic regression into the torch classifier head.
    coef = torch.tensor(classifier.coef_, dtype=torch.float32)
    intercept = torch.tensor(classifier.intercept_, dtype=torch.float32)
    scale = torch.tensor(scaler.scale_, dtype=torch.float32)
    mean = torch.tensor(scaler.mean_, dtype=torch.float32)
    weight = coef / scale
    bias = intercept - weight @ mean
    linear = nn.Linear(weight.shape[1], weight.shape[0])
    with torch.no_grad():
        linear.weight.copy_(weight)
        linear.bias.copy_(bias)
    model = build_model(base, linear)

    evaluation = {
        "split": "held-out produce: tomato January batch, apple/banana session split, avocado/strawberry source-photo split",
        "test_images": len(yte),
        "temperature": round(temperature, 4),
        "accuracy": round(accuracy, 4),
        "balanced_accuracy": round(balanced, 4),
        "per_class": per_class(test_probs, yte),
        "per_produce": per_produce(test_rows, test_probs, yte),
        "confusion_rows": np.zeros((3, 3)).tolist(),
        "ece_before_calibration": round(
            expected_calibration_error(softmax(test_logits), yte), 4
        ),
        "ece_after_calibration": round(expected_calibration_error(test_probs, yte), 4),
        "coverage_curve": coverage_curve(test_probs, yte, [0.4, 0.5, 0.6, 0.7, 0.8, 0.9]),
        "supported_produce": list(SUPPORTED),
        "model_version": MODEL_VERSION,
        "note": (
            "The tomato test batch is severe-heavy and the source datasets' labels are noisy; "
            "read per-produce recall and the curated sanity table rather than one headline. "
            "The head was refitted on the manifest training rows plus augmented vendor-feedback "
            "and visually audited photos; held-out numbers are reported after that refit."
        ),
        "curated_photos": curated_report,
    }
    matrix = np.zeros((3, 3), dtype=np.float64)
    predicted = test_probs.argmax(axis=1)
    for true, pred in zip(yte, predicted, strict=True):
        matrix[true, pred] += 1
    evaluation["confusion_rows"] = (matrix / matrix.sum(axis=1, keepdims=True)).round(4).tolist()

    (ARTIFACTS / "eval.json").write_text(
        json.dumps(evaluation, indent=2) + "\n", encoding="utf-8", newline="\n"
    )
    labels = json.loads((ARTIFACTS / "labels.json").read_text(encoding="utf-8"))
    labels["model_version"] = MODEL_VERSION
    labels["produce"] = list(SUPPORTED)
    labels["size"] = SIZE
    labels["mean"] = IMAGE_MEAN
    labels["std"] = IMAGE_STD
    labels["temperature"] = round(temperature, 4)
    (ARTIFACTS / "labels.json").write_text(
        json.dumps(labels, indent=2) + "\n", encoding="utf-8", newline="\n"
    )
    torch.save(model.state_dict(), RUNS / "produce_head.pt")
    export_onnx(model, temperature, ARTIFACTS / "model.onnx")
    print("exported ml/artifacts/model.onnx", flush=True)


if __name__ == "__main__":
    main()
