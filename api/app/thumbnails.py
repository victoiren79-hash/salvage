"""Turning an upload into a stored thumbnail.

The audit found photo handling was a claim rather than a feature: `BatchIn`
accepted `photo_thumb`, `create_batch` silently dropped it, and `BatchOut` returned
a `photo:<key>` string no client could render. The frontend sent a `blob:` URL that
is local to one page load, so nothing survived a refresh.

What this does:

* **Decodes with the same hardened reader as the photo check** (`inference._decode`),
  so a stored photo has passed the same pixel ceiling and the same rejection of
  corrupt files. Storage cannot accept bytes the scanner would refuse.
* **Re-encodes rather than storing the upload.** A thumbnail we produced is a JPEG
  we know the size of -- no EXIF (which can carry GPS coordinates and a camera
  serial), no embedded payload, no stored polyglot file. The vendor's original is
  not kept at all.
* **Bounds the result.** 256 px, JPEG quality 70, and a byte cap that is checked
  rather than assumed.

What it deliberately does not do: no image editing, no cropping UI, no animated
formats, no original-resolution archive. A thumbnail is for recognising which batch
is which, which is all the app needs.
"""

from __future__ import annotations

import base64
import binascii
import io
import re

from PIL import Image

from .inference import InferenceError, _decode

THUMB_EDGE = 256
THUMB_QUALITY = 70
MAX_THUMB_BYTES = 120_000
"""Reject a thumbnail we somehow produced that is larger than this. 256px JPEGs
are ~10-25 kB, so this is a safety net, not a working limit."""

_DATA_URL = re.compile(r"^data:image/(?:jpeg|jpg|png|webp);base64,(?P<data>[A-Za-z0-9+/=\s]+)$", re.IGNORECASE)

MAX_DATA_URL_BYTES = 8_000_000
"""The decoded byte ceiling. The request body is already bounded by the client's
compression step, but the server does not trust that."""


def decode_data_url(value: str) -> bytes:
    """The bytes of an `image/*` data URL, or raise `ValueError`.

    Only the four raster formats the app actually sends are accepted. `data:image/svg+xml`
    is deliberately excluded: SVG is a document that can carry script, and decoding
    it with Pillow would either fail confusingly or invite a parser problem for no
    benefit -- a vendor photographs tomatoes, not vector art.
    """
    match = _DATA_URL.match(value.strip())
    if match is None:
        raise ValueError("not an image data URL")
    try:
        data = base64.b64decode(match.group("data"), validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("not valid base64") from exc
    if not data:
        raise ValueError("empty image")
    if len(data) > MAX_DATA_URL_BYTES:
        raise ValueError("image too large")
    return data


def make_thumbnail(image_bytes: bytes) -> bytes:
    """A small JPEG for storage, or raise `InferenceError`.

    Raises the same exceptions as the photo check (`InferenceError`,
    `ImageTooLargeError`), so a route that already handles those handles this.
    """
    decoded = _decode(image_bytes)
    try:
        width, height = decoded.size
        scale = min(1.0, THUMB_EDGE / max(width, height))
        size = (max(1, round(width * scale)), max(1, round(height * scale)))
        # `thumbnail` keeps the aspect ratio and never upscales; the explicit resize
        # above is what bounds the long edge for a large source.
        thumb = decoded.resize(size, Image.Resampling.LANCZOS)
        # No EXIF block is written: `save` only includes one when asked, and this is a
        # fresh image, so the vendor's metadata never reaches storage.
        buffer = io.BytesIO()
        thumb.save(buffer, format="JPEG", quality=THUMB_QUALITY, optimize=True)
        data = buffer.getvalue()
    except (OSError, ValueError) as exc:
        raise InferenceError("That photo could not be prepared for storage.") from exc
    finally:
        decoded.close()
    if len(data) > MAX_THUMB_BYTES:
        raise InferenceError("That photo could not be prepared for storage.")
    return data
