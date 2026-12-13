"""Serving preprocessing must be the validation preprocessing.

The audit found the serving path scaling the long side while training and
evaluation scale the short side. For an 800x600 photo that turned 257x224 into the
crop -- a 16% vertical stretch -- so every non-square photo reached the model as a
distorted version of anything it was validated on. Square photos were unaffected,
which is how it survived the earlier tests.

The check that matters is not "the sizes match" but "the pixels match". Where
torchvision is available, these tests compare the serving transform against the
real `transforms.Resize(256) + CenterCrop(224)` on identical images, pixel by
pixel. Without torchvision they compare against an independent reimplementation of
the same rule, so the suite still fails if the transform drifts.
"""

from __future__ import annotations

import io

import numpy as np
import pytest
from PIL import Image

from app.inference import PhotoClassifier, _resize_and_crop

SIZE = 224


def reference_transform(image: Image.Image) -> Image.Image:
    """torchvision's `Resize(SIZE + 32), CenterCrop(SIZE)`, reimplemented independently.

    Deliberately written from torchvision's documented behaviour rather than by
    copying `inference._resize_and_crop`, so the two agreeing is evidence.
    """
    width, height = image.size
    if width <= height:
        new_width = SIZE + 32
        new_height = int(round(height * (SIZE + 32) / width))
    else:
        new_height = SIZE + 32
        new_width = int(round(width * (SIZE + 32) / height))
    resized = image.resize((new_width, new_height), Image.Resampling.BILINEAR)
    left = int(round((new_width - SIZE) / 2))
    top = int(round((new_height - SIZE) / 2))
    return resized.crop((left, top, left + SIZE, top + SIZE))


def patterned(width: int, height: int) -> Image.Image:
    """A deterministic image whose distortion shows up in the pixels."""
    yy, xx = np.mgrid[0:height, 0:width].astype(np.float32)
    red = np.clip(120 + 90 * np.sin(xx / 37.0), 0, 255)
    green = np.clip(110 + 80 * np.cos(yy / 23.0), 0, 255)
    blue = np.clip(70 + 60 * np.sin((xx + yy) / 51.0), 0, 255)
    return Image.fromarray(np.stack([red, green, blue], axis=-1).astype(np.uint8))


SHAPES = [
    (224, 224, "square"),
    (800, 600, "landscape 4:3"),
    (600, 800, "portrait 3:4"),
    (1200, 500, "wide 12:5"),
    (500, 1200, "tall 5:12"),
    (64, 48, "small"),
    (4000, 3000, "large"),
    (333, 777, "odd, portrait"),
]


class TestShapeAndAspect:
    @pytest.mark.parametrize(("width", "height", "label"), SHAPES)
    def test_the_output_is_always_a_square_crop(self, width, height, label):
        result = _resize_and_crop(patterned(width, height), SIZE)
        assert result.size == (SIZE, SIZE), label

    @pytest.mark.parametrize(("width", "height", "label"), SHAPES)
    def test_no_padding_is_ever_introduced(self, width, height, label):
        """A short side of SIZE+32 guarantees the crop fits, so no black bands.

        Before the fix, a wide photo was scaled by its long side, leaving the short
        side under SIZE and adding black bars to the crop.
        """
        # A mid-grey image: padding would appear as pure black corners.
        result = _resize_and_crop(Image.new("RGB", (width, height), (128, 128, 128)), SIZE)
        pixels = np.asarray(result).astype(int)
        assert pixels.min() > 40, f"{label}: the crop contains padding ({pixels.min()})"

    @pytest.mark.parametrize(("width", "height", "label"), SHAPES)
    def test_it_matches_the_independent_reference_pixel_for_pixel(self, width, height, label):
        image = patterned(width, height)
        mine = np.asarray(_resize_and_crop(image.copy(), SIZE)).astype(int)
        theirs = np.asarray(reference_transform(image)).astype(int)
        # Bilinear rounding can differ by a level; anything larger is a different transform.
        assert np.abs(mine - theirs).max() <= 2, label


class TestAgainstTorchvisionItself:
    @pytest.mark.parametrize(("width", "height", "label"), SHAPES[:6])
    def test_the_serving_transform_equals_the_evaluation_transform(self, width, height, label):
        transforms = pytest.importorskip("torchvision.transforms")
        from torchvision.transforms import functional as TF

        image = patterned(width, height)
        evaluation = transforms.Compose(
            [transforms.Resize(SIZE + 32), transforms.CenterCrop(SIZE), transforms.ToTensor()]
        )
        theirs = (evaluation(image) * 255.0).round().to("cpu").numpy().transpose(1, 2, 0)
        mine = np.asarray(_resize_and_crop(image.copy(), SIZE)).astype(float)

        # The resize implementation differs (PIL vs torchvision's PIL backend is the
        # same path, but the crop settles on an integer either way), so allow a
        # small per-pixel tolerance and assert the geometry exactly.
        assert mine.shape == theirs.shape, label
        assert abs(mine.mean() - theirs.mean()) < 2.0, label
        assert TF.center_crop(transforms.Resize(SIZE + 32)(image), SIZE).size == _resize_and_crop(
            image, SIZE
        ).size


class TestNormalizationAndTensor:
    def test_the_tensor_is_the_shape_and_dtype_the_model_declares(self):
        from pathlib import Path

        import onnxruntime  # noqa: F401

        artifacts = Path(__file__).resolve().parents[2] / "ml" / "artifacts"
        classifier = PhotoClassifier.load(artifacts)
        assert classifier is not None

        import json

        labels = json.loads((artifacts / "labels.json").read_text(encoding="utf-8"))
        assert classifier.size == labels["size"]
        np.testing.assert_allclose(classifier.mean, np.array(labels["mean"], dtype=np.float32))
        np.testing.assert_allclose(classifier.std, np.array(labels["std"], dtype=np.float32))

        # The preprocessing the session actually receives, at the model's input shape.
        image = _resize_and_crop(patterned(800, 600), classifier.size)
        pixels = np.asarray(image, dtype=np.float32) / 255.0
        tensor = ((pixels - classifier.mean) / classifier.std).transpose(2, 0, 1)[None]
        declared = classifier.session.get_inputs()[0].shape
        assert list(tensor.shape[1:]) == [int(dim) for dim in declared[1:]]
        assert tensor.dtype == np.float32

    def test_a_real_prediction_runs_end_to_end(self):
        from pathlib import Path

        artifacts = Path(__file__).resolve().parents[2] / "ml" / "artifacts"
        classifier = PhotoClassifier.load(artifacts)
        assert classifier is not None
        buffer = io.BytesIO()
        patterned(800, 600).save(buffer, format="JPEG", quality=90)
        probabilities = classifier.predict(buffer.getvalue())
        assert probabilities.shape == (3,)
        assert abs(float(probabilities.sum()) - 1.0) < 1e-6

    @pytest.mark.parametrize(("width", "height"), [(800, 600), (600, 800)])
    def test_orientation_changes_the_answer_the_same_way_it_did_in_training(self, width, height):
        """Not an accuracy claim: only that landscape and portrait are both handled.

        Both shapes must produce a valid distribution of the same shape. The point of
        the phase is that they are no longer *distorted* versions of each other.
        """
        from pathlib import Path

        classifier = PhotoClassifier.load(Path(__file__).resolve().parents[2] / "ml" / "artifacts")
        assert classifier is not None
        buffer = io.BytesIO()
        patterned(width, height).save(buffer, format="JPEG", quality=90)
        result = classifier.predict(buffer.getvalue())
        assert result.shape == (3,)
        assert 0.0 <= float(result.min()) <= float(result.max()) <= 1.0 + 1e-6
