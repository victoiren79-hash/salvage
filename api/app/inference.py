"""ONNX inference for POST /scan. Loaded once at startup; no torch at serving time.

Image handling is deliberately defensive. A vendor's phone photo arrives as
untrusted bytes, and decoding is the expensive step, so the limits are applied
before any pixels are allocated:

* a byte ceiling in the route (5 MB) and a pixel ceiling here;
* `PIL.Image.DecompressionBombError` converted to `InferenceError`, because it
  is a bare `Exception` subclass that the decoder raises while opening a
  header, not an `OSError` or `ValueError`;
* every decoder failure mapped to one `InferenceError`, so the route always
  answers with the documented `{detail: {code, message}}` body instead of a 500.
"""

from __future__ import annotations

import io
import json
import warnings
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps, UnidentifiedImageError

MAX_PIXELS = 40_000_000
"""Largest image the photo check will decode: about 6300x6300.

A 5 MB JPEG can legally describe a far larger canvas than any phone produces,
and decoding it costs seconds of CPU on a free-tier host. This is above every
consumer camera (a 48 MP phone is 48 Mpx, and we downscale to 224 px anyway) and
below Pillow's own decompression-bomb threshold, so the two limits agree.
"""

# Pillow's global bomb threshold defaults to ~178 MP. Setting it to our own
# ceiling means an oversized file raises Pillow's DecompressionBombError -- which
# is caught below -- instead of being decoded first and rejected afterwards.
Image.MAX_IMAGE_PIXELS = MAX_PIXELS


class InferenceError(Exception):
    """A photo could not be read, or the model is unavailable."""


class ImageTooLargeError(InferenceError):
    """The image decodes to more pixels than the photo check will process."""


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
        image = _decode(image_bytes)
        image = _resize_and_crop(image, self.size)
        pixels = np.asarray(image, dtype=np.float32) / 255.0
        tensor = ((pixels - self.mean) / self.std).transpose(2, 0, 1)[None, :, :, :].astype(np.float32)
        (probs,) = self.session.run([self.output_name], {self.input_name: tensor})
        return np.asarray(probs[0], dtype=np.float64)


def _decode(image_bytes: bytes) -> Image.Image:
    """Decode an upload, or raise `InferenceError` for anything unreadable or too large.

    The size is checked from the header (`Image.open` is lazy) before any pixel
    buffer is allocated, so a decompression bomb costs a header read, not a decode.

    **EXIF orientation is applied here, once.** A phone camera records the sensor
    image and notes in EXIF (tag 274) how it should be turned for display; a photo
    taken in portrait is usually stored landscape. Without `exif_transpose` the model
    scored a sideways photo and the stored thumbnail was sideways too. The audit
    found no handling at all, while 0 of 150 sampled training photos carried a
    non-trivial tag -- so the model has never been asked to recognise a rotated
    tomato.

    Both callers -- `POST /scan` and the thumbnail path -- go through this function,
    and no later step reads EXIF, so the correction cannot be applied twice. An
    image without the tag is returned untouched.
    """
    try:
        with warnings.catch_warnings():
            # Pillow warns above a quarter of MAX_IMAGE_PIXELS; the hard limit below
            # is the real guard, so the warning is not an error here.
            warnings.simplefilter("ignore", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(image_bytes)) as opened:
                width, height = opened.size
                if width * height > MAX_PIXELS:
                    raise ImageTooLargeError("That photo is too large. Try a smaller one.")
                opened.load()  # decode inside the handler, so a truncated file is caught here
                # Transpose before RGB conversion, so a format with an alpha or
                # palette channel is turned in its native mode.
                upright = ImageOps.exif_transpose(opened)
                if upright is not opened:
                    # `exif_transpose` returns a new image and keeps the original's
                    # EXIF; dropping it is what keeps metadata out of the thumbnail
                    # even if a later save were to copy it.
                    upright.info.pop("exif", None)
                return upright.convert("RGB")
    except (ImageTooLargeError, InferenceError):
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        # A bare Exception subclass: not caught by (UnidentifiedImageError, OSError, ValueError).
        raise ImageTooLargeError("That photo is too large. Try a smaller one.") from exc
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError) as exc:
        raise InferenceError("That file is not a readable photo.") from exc


def _resize_and_crop(image: Image.Image, size: int) -> Image.Image:
    """The exact evaluation transform: short side to `size + 32`, then centre-crop `size`.

    This mirrors `ml/train.py` and `ml/evaluate.py`, which both use

        transforms.Resize(SIZE + 32), transforms.CenterCrop(SIZE)

    with torchvision defaults: `Resize` with an int scales the **shorter** side and
    keeps the aspect ratio, and the interpolation is bilinear. The audit found the
    serving path scaling the *longer* side instead -- for an 800x600 photo that is
    257x224, a 16% vertical stretch of every non-square image the model ever saw.
    Square photos came out identical, which is why it went unnoticed.

    The crop cannot run off the edge: the short side is `size + 32`, so after
    scaling both dimensions are at least that and `CenterCrop` never pads. The
    offsets use `round`, as torchvision's centre crop does, so a tie rounds the
    same way here as during evaluation.
    """
    target_short = size + 32
    width, height = image.size
    short, long = (width, height) if width <= height else (height, width)
    scale = target_short / short
    new_short = target_short
    new_long = max(target_short, round(long * scale))
    if width <= height:
        resized = image.resize((new_short, new_long), Image.Resampling.BILINEAR)
    else:
        resized = image.resize((new_long, new_short), Image.Resampling.BILINEAR)

    left = int(round((resized.width - size) / 2.0))
    top = int(round((resized.height - size) / 2.0))
    return resized.crop((left, top, left + size, top + size))
