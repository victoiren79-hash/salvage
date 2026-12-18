"""Train the produce recogniser: tomato, apple, banana, strawberry, avocado.

The freshness model answers *how fresh*; this model answers *what produce*.
It shares the serving preprocessing (exposure normalization, short-side resize,
centre crop, ImageNet normalization) and the MobileNetV3-Small backbone, but only
the 576-dimensional pooled features are cached and a linear head is trained on
them. That makes the run a few minutes on CPU instead of another full fine-tune.

The dataset training rows are shown through strong market-style augmentation
(random crops, mirrors, rotations, colour jitter, blur and solid-colour borders)
so the head cannot rely on the datasets' source backgrounds. A small set of
curated field photos in `ml/feedback/` is mixed in with extra weight: those
phone photographs cover views the source datasets do not (a bunch of overripe
bananas on a plain background, a basket of mouldy tomatoes, and fresh apples
in a crate) and are what the product needs to recognise outside the datasets.

Artifacts:
    ml/artifacts/produce.onnx           the recogniser, probability layout
    ml/artifacts/produce_labels.json    ordered produce names and preprocessing
    ml/artifacts/produce_eval.json      held-out per-produce recall and curated checks

Run from the repo root:
    .venv/Scripts/python.exe -m ml.train_produce_type
"""

from __future__ import annotations

import csv
import json
import random
import time
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageOps
from torch import nn
from torchvision import transforms
from torchvision.models import MobileNet_V3_Small_Weights, mobilenet_v3_small

from ml.train_produce import _normalize_exposure

REPO_ROOT = Path(__file__).resolve().parents[1]
MANIFEST = REPO_ROOT / "ml" / "artifacts" / "produce_manifest.csv"
FEEDBACK_MANIFEST = REPO_ROOT / "ml" / "feedback" / "manifest.csv"
ARTIFACTS = REPO_ROOT / "ml" / "artifacts"
SIZE = 224
IMAGE_MEAN = [0.485, 0.456, 0.406]
IMAGE_STD = [0.229, 0.224, 0.225]
PRODUCE = ("tomato", "apple", "banana", "strawberry", "avocado")
PRODUCE_INDEX = {name: index for index, name in enumerate(PRODUCE)}
AUG_VIEWS = 4
CURATED_VIEWS = 20
CURATED_WEIGHT = 3.0
HEAD_C = 0.01
SEED = 42


def seed_all(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)


class SolidPad:
    """Pad or frame a photo with a random solid colour so background cannot identify produce."""

    def __init__(self, p: float = 1.0, max_pad: float = 0.30) -> None:
        self.p = p
        self.max_pad = max_pad

    def __call__(self, image: Image.Image) -> Image.Image:
        if random.random() > self.p:
            return image
        width, height = image.size
        pad = max(1, int(max(width, height) * random.uniform(0.03, self.max_pad)))
        palette = [
            (250, 250, 248),
            (238, 235, 228),
            (20, 21, 22),
            (38, 30, 24),
            (128, 118, 104),
            (196, 184, 160),
        ]
        colour = (
            random.choice(palette)
            if random.random() < 0.6
            else tuple(random.randint(0, 255) for _ in range(3))
        )
        canvas = Image.new("RGB", (width + 2 * pad, height + 2 * pad), colour)
        canvas.paste(image, (pad, pad))
        return canvas


def eval_transform():
    return transforms.Compose(
        [
            transforms.Resize(SIZE + 32),
            transforms.CenterCrop(SIZE),
            transforms.ToTensor(),
            transforms.Normalize(IMAGE_MEAN, IMAGE_STD),
        ]
    )


def train_transform():
    return transforms.Compose(
        [
            transforms.RandomResizedCrop(SIZE, scale=(0.5, 1.0), ratio=(0.78, 1.28)),
            transforms.RandomHorizontalFlip(),
            transforms.RandomApply(
                [transforms.RandomAffine(degrees=18, translate=(0.07, 0.07), shear=4)], p=0.5
            ),
            transforms.ColorJitter(brightness=0.3, contrast=0.3, saturation=0.25, hue=0.04),
            transforms.RandomApply([transforms.GaussianBlur(3, sigma=(0.1, 1.4))], p=0.2),
            transforms.ToTensor(),
            transforms.Normalize(IMAGE_MEAN, IMAGE_STD),
        ]
    )


def _load_rgb(path: Path, draft_size: int | None = None) -> Image.Image:
    """Open an image as the API does. Training rows may use a large draft; checks are full."""
    with Image.open(path) as image:
        if draft_size and image.format == "JPEG":
            image.draft("RGB", (draft_size, draft_size))
        return ImageOps.exif_transpose(image).convert("RGB")


def _features_for_tensors(model: nn.Module, tensors: list[torch.Tensor], batch: int = 64) -> np.ndarray:
    out = []
    with torch.no_grad():
        for start in range(0, len(tensors), batch):
            chunk = torch.stack(tensors[start : start + batch])
            pooled = model.avgpool(model.features(chunk)).flatten(1)
            out.append(pooled.numpy())
    return np.concatenate(out)


def load_rows(split: str) -> list[dict[str, str]]:
    with MANIFEST.open(encoding="utf-8") as handle:
        return [
            row
            for row in csv.DictReader(handle)
            if row["split"] == split and row["produce"] in PRODUCE_INDEX
        ]


def feedback_rows() -> list[dict[str, str]]:
    if not FEEDBACK_MANIFEST.exists():
        return []
    with FEEDBACK_MANIFEST.open(encoding="utf-8") as handle:
        return [row for row in csv.DictReader(handle) if row["produce"] in PRODUCE_INDEX]


def extract_augmented_features(
    model: nn.Module, rows: list[dict[str, str]], views: int, seed: int
) -> tuple[np.ndarray, np.ndarray]:
    """Clean serving view plus augmented market views, streamed in chunks to keep memory small."""
    random.seed(seed)
    torch.manual_seed(seed)
    transform = eval_transform()
    augment = train_transform()
    features: list[np.ndarray] = []
    labels: list[int] = []
    started = time.time()
    for start in range(0, len(rows), 64):
        chunk = rows[start : start + 64]
        images = [_normalize_exposure(_load_rgb(REPO_ROOT / row["path"])) for row in chunk]
        chunk_labels = [PRODUCE_INDEX[row["produce"]] for row in chunk]
        features.append(_features_for_tensors(model, [transform(image) for image in images]))
        labels.extend(chunk_labels)
        for _ in range(views):
            tensors = []
            for image in images:
                view = SolidPad()(image) if random.random() < 0.3 else image
                tensors.append(augment(view))
            features.append(_features_for_tensors(model, tensors))
            labels.extend(chunk_labels)
        if start % 640 == 0:
            print(
                f"  train features {start}/{len(rows)} ({time.time() - started:.0f}s)",
                flush=True,
            )
    return np.concatenate(features), np.array(labels)


def extract_eval_features(model: nn.Module, rows: list[dict[str, str]]) -> np.ndarray:
    transform = eval_transform()
    features: list[np.ndarray] = []
    for start in range(0, len(rows), 64):
        chunk = rows[start : start + 64]
        tensors = [
            transform(_normalize_exposure(_load_rgb(REPO_ROOT / row["path"]))) for row in chunk
        ]
        features.append(_features_for_tensors(model, tensors))
    return np.concatenate(features)


def extract_curated_features(
    model: nn.Module, rows: list[dict[str, str]], views: int = CURATED_VIEWS, seed: int = 123
) -> tuple[np.ndarray, np.ndarray, list[dict[str, str]]]:
    random.seed(seed)
    torch.manual_seed(seed)
    transform = eval_transform()
    augment = train_transform()
    features: list[np.ndarray] = []
    labels: list[int] = []
    for row in rows:
        base = _normalize_exposure(_load_rgb(REPO_ROOT / row["path"]))
        features.append(_features_for_tensors(model, [transform(base)]))
        labels.append(PRODUCE_INDEX[row["produce"]])
        for _ in range(views):
            view = SolidPad(0.5)(base) if random.random() < 0.4 else base
            features.append(_features_for_tensors(model, [augment(view)]))
            labels.append(PRODUCE_INDEX[row["produce"]])
    return np.concatenate(features), np.array(labels), rows


class _ProduceNet(nn.Module):
    def __init__(self, backbone: nn.Module, head: nn.Module) -> None:
        super().__init__()
        self.features = backbone.features
        self.avgpool = backbone.avgpool
        self.head = head

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        features = self.avgpool(self.features(x)).flatten(1)
        return torch.softmax(self.head(features), dim=1)


def main() -> None:
    from sklearn.linear_model import LogisticRegression
    from sklearn.preprocessing import StandardScaler

    seed_all(SEED)
    started = time.time()
    model = mobilenet_v3_small(weights=MobileNet_V3_Small_Weights.IMAGENET1K_V1)
    model.eval()

    train_rows = load_rows("train")
    test_rows = load_rows("test")
    print(f"train {len(train_rows)}, test {len(test_rows)}", flush=True)
    train_x, train_y = extract_augmented_features(model, train_rows, views=AUG_VIEWS, seed=SEED)
    test_x = extract_eval_features(model, test_rows)
    test_y = np.array([PRODUCE_INDEX[row["produce"]] for row in test_rows])
    feedback = feedback_rows()
    if feedback:
        feedback_x, feedback_y, _ = extract_curated_features(model, feedback)
    else:
        feedback_x = np.empty((0, 576), dtype=np.float32)
        feedback_y = np.empty((0,), dtype=np.int64)
    print(
        f"features train={train_x.shape} curated={feedback_x.shape} test={test_x.shape} "
        f"({time.time() - started:.0f}s)",
        flush=True,
    )

    scaler = StandardScaler().fit(train_x)
    X_train = np.concatenate([scaler.transform(train_x), scaler.transform(feedback_x)])
    y_train = np.concatenate([train_y, feedback_y])
    sample_weight = np.concatenate(
        [np.ones(len(train_x)), np.full(len(feedback_x), CURATED_WEIGHT)]
    )
    classifier = LogisticRegression(C=HEAD_C, max_iter=2000).fit(
        X_train, y_train, sample_weight=sample_weight
    )

    predicted = classifier.predict(scaler.transform(test_x))
    per_produce = {}
    for index, name in enumerate(PRODUCE):
        mask = test_y == index
        per_produce[name] = {
            "n": int(mask.sum()),
            "recall": round(float((predicted[mask] == index).mean()), 4) if mask.any() else None,
        }
    accuracy = round(float((predicted == test_y).mean()), 4)
    balanced = round(
        float(np.mean([(predicted[test_y == i] == i).mean() for i in range(len(PRODUCE))])), 4
    )

    curated_check = {}
    views_per_row = CURATED_VIEWS + 1
    if feedback:
        base_x = feedback_x[::views_per_row]
        probs = classifier.predict_proba(scaler.transform(base_x))
        for row, row_probs in zip(feedback, probs, strict=True):
            index = int(row_probs.argmax())
            curated_check[Path(row["path"]).name] = {
                "true": row["produce"],
                "predicted": PRODUCE[index],
                "confidence": round(float(row_probs[index]), 3),
                "source": row.get("source", ""),
            }

    evaluation = {
        "accuracy": accuracy,
        "balanced_accuracy": balanced,
        "test_images": len(test_y),
        "per_produce": per_produce,
        "produce": list(PRODUCE),
        "feedback_photos": curated_check,
        "note": (
            "Held-out rows from the produce manifest: tomato January batch, apple/banana "
            "session split, avocado/strawberry source-photo split. Trained on strongly "
            "augmented manifest rows plus weighed curated field photos in ml/feedback/ "
            "(vendors, bundled samples and the reported failing scans)."
        ),
    }
    (ARTIFACTS / "produce_eval.json").write_text(
        json.dumps(evaluation, indent=2) + "\n", encoding="utf-8", newline="\n"
    )
    (ARTIFACTS / "produce_labels.json").write_text(
        json.dumps({"produce": list(PRODUCE), "size": SIZE, "mean": IMAGE_MEAN, "std": IMAGE_STD}, indent=2)
        + "\n",
        encoding="utf-8",
        newline="\n",
    )

    # Fold the standardiser + logistic regression into a linear ONNX head.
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

    export = _ProduceNet(model, linear).eval()
    dummy = torch.randn(1, 3, SIZE, SIZE)
    torch.onnx.export(
        export,
        dummy,
        ARTIFACTS / "produce.onnx",
        input_names=["photo"],
        output_names=["probs"],
        dynamic_axes={"photo": {0: "batch"}, "probs": {0: "batch"}},
        opset_version=17,
        dynamo=False,
    )
    print(json.dumps(evaluation, indent=2))
    print(f"done in {time.time() - started:.0f}s", flush=True)


if __name__ == "__main__":
    main()
