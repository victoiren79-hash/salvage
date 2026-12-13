"""Uploaded photos must never crash the API or cost unbounded CPU.

The audit found `PIL.Image.DecompressionBombError` escaping the route: it is a
bare `Exception` subclass, so the old `except (UnidentifiedImageError, OSError,
ValueError)` did not catch it. A 438 KB PNG describing a 400-megapixel canvas
produced an unhandled exception -- HTTP 500 with no `{detail: {code, message}}`
body -- and the decode had already been attempted.

These tests pin the three behaviours that fix it:

1. a pixel ceiling is checked from the header, before any pixel buffer exists;
2. every unreadable upload answers with the documented error shape;
3. a normal phone-sized photo still works.
"""

from __future__ import annotations

import io
import zlib

import pytest
from PIL import Image

from app.inference import MAX_PIXELS, ImageTooLargeError, InferenceError, PhotoClassifier

ARTIFACTS = __file__.rsplit("tests", 1)[0] + "../ml/artifacts"


def jpeg_bytes(width: int = 640, height: int = 480, colour: tuple[int, int, int] = (190, 40, 30)) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), colour).save(buffer, format="JPEG")
    return buffer.getvalue()


def png_header_for_huge_canvas() -> bytes:
    """A small, valid PNG that *declares* a 400-megapixel canvas.

    Pillow reads the size from IHDR, so `Image.open` is cheap -- which is exactly
    why the size check must happen before `load()`. The IHDR CRC is recomputed so
    Pillow sees a well-formed file rather than a corrupt one: the point is the
    declared size, not a parse error.
    """
    width = height = 20_000  # 400 Mpx: over MAX_PIXELS and over Pillow's 178 Mpx bomb limit
    buffer = io.BytesIO()
    Image.new("L", (8, 8), 0).save(buffer, format="PNG")
    data = bytearray(buffer.getvalue())

    # IHDR layout: 8-byte signature, then length(4) type(4) data(13) crc(4).
    ihdr_data_start = 16
    ihdr_data_end = ihdr_data_start + 13
    data[ihdr_data_start : ihdr_data_start + 4] = width.to_bytes(4, "big")
    data[ihdr_data_start + 4 : ihdr_data_start + 8] = height.to_bytes(4, "big")
    # The CRC covers the chunk type and its data: "IHDR" + 13 bytes.
    crc = zlib.crc32(bytes(data[12:ihdr_data_end])) & 0xFFFFFFFF
    data[ihdr_data_end : ihdr_data_end + 4] = crc.to_bytes(4, "big")
    return bytes(data)


@pytest.fixture()
def classifier() -> PhotoClassifier:
    loaded = PhotoClassifier.load(__import__("pathlib").Path(ARTIFACTS))
    assert loaded is not None, "ml/artifacts/model.onnx must be committed"
    return loaded


class TestTheClassifierRejectsOversizedImages:
    def test_a_decompression_bomb_raises_the_typed_error(self, classifier):
        with pytest.raises(ImageTooLargeError):
            classifier.predict(png_header_for_huge_canvas())

    def test_the_pixel_limit_is_below_pillows_own_bomb_threshold(self):
        """So the message the vendor sees is ours, not Pillow's, in both paths."""
        import PIL.Image as pil_image

        assert MAX_PIXELS <= (pil_image.MAX_IMAGE_PIXELS or 0)

    def test_an_image_at_the_ceiling_is_still_accepted(self, classifier):
        """The limit must not reject a legitimate 48 MP phone photo."""
        # A solid PNG at 6000x6600 = 39.6 Mpx, just under the ceiling.
        buffer = io.BytesIO()
        Image.new("RGB", (6000, 6600), (180, 60, 40)).save(buffer, format="PNG")
        assert classifier.predict(buffer.getvalue()).shape == (3,)

    def test_garbage_bytes_raise_inference_error_not_a_crash(self, classifier):
        with pytest.raises(InferenceError) as raised:
            classifier.predict(b"this is not an image at all")
        assert not isinstance(raised.value, ImageTooLargeError)

    def test_a_truncated_jpeg_raises_inference_error(self, classifier):
        truncated = jpeg_bytes()[:200]
        with pytest.raises(InferenceError):
            classifier.predict(truncated)

    def test_a_normal_photo_still_works(self, classifier):
        probs = classifier.predict(jpeg_bytes())
        assert probs.shape == (3,)
        assert abs(float(probs.sum()) - 1.0) < 1e-6


class TestTheRouteReturnsTheDocumentedErrorShape:
    def test_an_oversized_image_is_a_413_with_the_standard_body(self, client):
        response = client.post(
            "/scan", files={"file": ("huge.png", png_header_for_huge_canvas(), "image/png")}
        )
        assert response.status_code == 413, response.text
        body = response.json()
        assert body["detail"]["code"] == "photo_too_large"
        assert isinstance(body["detail"]["message"], str) and body["detail"]["message"]

    def test_unreadable_bytes_are_a_422_with_the_standard_body(self, client):
        response = client.post("/scan", files={"file": ("x.jpg", b"garbage", "image/jpeg")})
        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "photo_unreadable"

    def test_unsupported_content_type_is_a_415(self, client):
        response = client.post("/scan", files={"file": ("x.heic", b"abc", "image/heic")})
        assert response.status_code == 415
        assert response.json()["detail"]["code"] == "unsupported_image_type"

    def test_an_upload_over_the_byte_limit_is_a_413(self, client):
        oversized = b"\xff\xd8\xff\xe0" + b"0" * (5 * 1024 * 1024 + 10)
        response = client.post("/scan", files={"file": ("big.jpg", oversized, "image/jpeg")})
        assert response.status_code == 413
        assert response.json()["detail"]["code"] == "photo_too_large"

    def test_a_normal_photo_is_analysed(self, client):
        response = client.post("/scan", files={"file": ("batch.jpg", jpeg_bytes(), "image/jpeg")})
        assert response.status_code == 200
        body = response.json()
        assert 0.0 <= body["confidence"] <= 1.0
        # A reading names a stage; an inconclusive one names none, and never both.
        assert body["reading"] in ("reading", "inconclusive")
        if body["reading"] == "reading":
            assert body["top_stage"] in ("fresh", "deteriorating", "severe")
            assert body["needs_human_check"] is False
        else:
            assert body["top_stage"] is None
            assert body["needs_human_check"] is True

    def test_the_route_never_returns_a_500_for_bad_input(self, client):
        """One documented body per failure, which is the whole point of errors.py."""
        payloads = [
            ("a.jpg", b"", "image/jpeg"),
            ("b.jpg", b"\xff\xd8\xff\xe0" + b"\x00" * 64, "image/jpeg"),
            ("c.png", b"\x89PNG\r\n\x1a\n" + b"\x00" * 30, "image/png"),
            ("d.webp", b"RIFF....WEBPVP8 ", "image/webp"),
        ]
        for name, data, content_type in payloads:
            response = client.post("/scan", files={"file": (name, data, content_type)})
            assert response.status_code < 500, f"{name} produced {response.status_code}: {response.text}"
            assert "code" in response.json()["detail"]
