"""A batch photo is stored, is the server's own thumbnail, and is private.

The audit found photo handling was a claim: `BatchIn` accepted `photo_thumb`,
`create_batch` dropped it, `BatchOut` returned a `photo:<key>` string no client could
render, and the frontend sent a `blob:` URL that only existed until the page
reloaded. Nothing was ever stored.

These tests pin what is now true:

* real bytes are accepted and a thumbnail comes back out;
* the stored image is **this server's re-encode**, not the upload (no EXIF, bounded
  size), so a photo cannot smuggle metadata or a polyglot payload into storage;
* a photo is reachable only by the vendor that owns the batch;
* an unreadable or oversized image is refused with its own code, and the batch is
  not created -- silently dropping the picture would leave the vendor believing it
  was saved.
"""

from __future__ import annotations

import base64
import io

import pytest
from PIL import Image

from app import thumbnails


def jpeg(width: int = 1200, height: int = 900, colour=(190, 40, 30)) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), colour).save(buffer, format="JPEG", quality=90)
    return buffer.getvalue()


def data_url(data: bytes, mime: str = "image/jpeg") -> str:
    return f"data:{mime};base64,{base64.b64encode(data).decode()}"


def confirmed_payload(**extra):
    return {
        "stage_probs": {"fresh": 0.7, "deteriorating": 0.2, "severe": 0.1},
        "confirmed_stage": "deteriorating",
        "qty_kg": 12,
        **extra,
    }


class TestTheThumbnailItself:
    def test_a_photo_becomes_a_small_jpeg(self):
        original = jpeg(1600, 1200)
        thumb = thumbnails.make_thumbnail(original)
        assert len(thumb) < len(original)
        with Image.open(io.BytesIO(thumb)) as opened:
            assert opened.format == "JPEG"
            assert max(opened.size) <= thumbnails.THUMB_EDGE

    def test_the_aspect_ratio_is_kept(self):
        thumb = thumbnails.make_thumbnail(jpeg(1600, 800))
        with Image.open(io.BytesIO(thumb)) as opened:
            assert opened.size == (thumbnails.THUMB_EDGE, thumbnails.THUMB_EDGE // 2)

    def test_a_small_photo_is_not_upscaled(self):
        thumb = thumbnails.make_thumbnail(jpeg(80, 60))
        with Image.open(io.BytesIO(thumb)) as opened:
            assert opened.size == (80, 60)

    def test_exif_is_not_carried_into_the_stored_image(self):
        """A phone photo can carry GPS coordinates. Storage keeps pixels, not metadata."""
        buffer = io.BytesIO()
        image = Image.new("RGB", (400, 300), (10, 200, 10))
        exif = image.getexif()
        exif[0x010F] = "TestPhone"  # Make
        exif[0x0110] = "Model X"    # Model
        image.save(buffer, format="JPEG", exif=exif)

        thumb = thumbnails.make_thumbnail(buffer.getvalue())
        with Image.open(io.BytesIO(thumb)) as opened:
            assert len(opened.getexif()) == 0, "the re-encode must strip the camera's metadata"

    def test_an_unreadable_photo_is_refused(self):
        with pytest.raises(Exception) as caught:
            thumbnails.make_thumbnail(b"this is not a photo at all")
        assert type(caught.value).__name__ == "InferenceError"

    def test_an_enormous_pixel_count_is_refused_before_decoding(self):
        """Reuses the photo check's ceiling: storage accepts nothing the scanner refuses."""
        import zlib

        from PIL import Image as PillowImage

        buffer = io.BytesIO()
        # A tiny file that describes a canvas past the ceiling: the classic bomb.
        PillowImage.new("RGB", (1, 1)).save(buffer, format="PNG")
        data = buffer.getvalue()
        # IHDR is the first chunk: 8-byte signature, 4-byte length, 4-byte type,
        # then width and height. Rewrite the dimensions and re-check the chunk CRC,
        # or Pillow rejects the file as corrupt before it ever reads the size.
        patched = bytearray(data)
        patched[16:20] = (90_000).to_bytes(4, "big")
        patched[20:24] = (90_000).to_bytes(4, "big")
        patched[29:33] = zlib.crc32(bytes(patched[12:29])).to_bytes(4, "big")
        with pytest.raises(Exception) as caught:
            thumbnails.make_thumbnail(bytes(patched))
        assert type(caught.value).__name__ == "ImageTooLargeError"


class TestTheDataUrl:
    def test_a_jpeg_data_url_decodes(self):
        raw = jpeg(50, 50)
        assert thumbnails.decode_data_url(data_url(raw)) == raw

    def test_png_and_webp_are_accepted(self):
        for fmt, mime in (("PNG", "image/png"), ("WEBP", "image/webp")):
            buffer = io.BytesIO()
            Image.new("RGB", (40, 40), (1, 2, 3)).save(buffer, format=fmt)
            assert thumbnails.decode_data_url(data_url(buffer.getvalue(), mime))

    def test_svg_is_refused(self):
        """SVG is a scriptable document; it is never a vendor photograph."""
        svg = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
        with pytest.raises(ValueError):
            thumbnails.decode_data_url(data_url(svg, "image/svg+xml"))

    def test_a_non_image_data_url_is_refused(self):
        with pytest.raises(ValueError):
            thumbnails.decode_data_url("data:text/plain;base64,aGVsbG8=")

    def test_a_blob_url_is_refused(self):
        """The exact bug the audit found: a blob URL cannot be read by the server."""
        with pytest.raises(ValueError):
            thumbnails.decode_data_url("blob:http://localhost:5173/abc-123")

    def test_invalid_base64_is_refused(self):
        with pytest.raises(ValueError):
            thumbnails.decode_data_url("data:image/jpeg;base64,!!!!not base64!!!!")


class TestStoringAndFetching:
    def test_a_batch_stores_a_photo_and_says_so(self, fresh_vendor):
        response = fresh_vendor.post("/batches", json=confirmed_payload(photo_thumb=data_url(jpeg())))
        assert response.status_code == 201, response.text
        body = response.json()
        assert body["has_photo"] is True
        assert "photo_thumb" not in body, "the bytes are not inlined in the batch"

    def test_a_batch_without_a_photo_says_so(self, fresh_vendor):
        body = fresh_vendor.post("/batches", json=confirmed_payload()).json()
        assert body["has_photo"] is False

    def test_the_stored_photo_is_served_as_a_jpeg(self, fresh_vendor):
        batch = fresh_vendor.post("/batches", json=confirmed_payload(photo_thumb=data_url(jpeg()))).json()
        response = fresh_vendor.get(f"/batches/{batch['batch_id']}/photo")
        assert response.status_code == 200
        assert response.headers["content-type"] == "image/jpeg"
        assert response.headers["x-content-type-options"] == "nosniff"
        with Image.open(io.BytesIO(response.content)) as opened:
            assert opened.format == "JPEG"
            assert max(opened.size) <= thumbnails.THUMB_EDGE

    def test_the_served_photo_is_not_the_upload(self, fresh_vendor):
        """A 1600px original must not come back out: storage keeps the thumbnail."""
        original = jpeg(1600, 1200)
        batch = fresh_vendor.post("/batches", json=confirmed_payload(photo_thumb=data_url(original))).json()
        served = fresh_vendor.get(f"/batches/{batch['batch_id']}/photo").content
        assert served != original
        assert len(served) < len(original)

    def test_the_photo_is_private_to_its_vendor(self, app, fresh_vendor):
        """The whole Phase 5 boundary, applied to bytes as well as rows."""
        from fastapi.testclient import TestClient

        batch = fresh_vendor.post("/batches", json=confirmed_payload(photo_thumb=data_url(jpeg()))).json()
        other = TestClient(app)
        token = other.post("/vendors", json={"name": "Another stall", "password": "test-password"}).json()["token"]
        other.headers.update({"Authorization": f"Bearer {token}"})

        assert other.get(f"/batches/{batch['batch_id']}/photo").status_code == 404

    def test_a_photo_endpoint_without_a_token_is_401(self, raw_client, fresh_vendor):
        batch = fresh_vendor.post("/batches", json=confirmed_payload(photo_thumb=data_url(jpeg()))).json()
        assert raw_client.get(f"/batches/{batch['batch_id']}/photo").status_code == 401

    def test_a_batch_with_no_photo_answers_404_not_an_empty_image(self, fresh_vendor):
        batch = fresh_vendor.post("/batches", json=confirmed_payload()).json()
        response = fresh_vendor.get(f"/batches/{batch['batch_id']}/photo")
        assert response.status_code == 404
        assert response.json()["detail"]["code"] == "photo_not_found"

    def test_the_etag_lets_a_phone_reuse_its_copy(self, fresh_vendor):
        batch = fresh_vendor.post("/batches", json=confirmed_payload(photo_thumb=data_url(jpeg()))).json()
        first = fresh_vendor.get(f"/batches/{batch['batch_id']}/photo")
        etag = first.headers["etag"]
        again = fresh_vendor.get(f"/batches/{batch['batch_id']}/photo", headers={"If-None-Match": etag})
        assert again.status_code == 304
        assert again.content == b""

    def test_the_photo_survives_a_restart(self, monkeypatch, tmp_path):
        from fastapi.testclient import TestClient

        from app.main import create_app

        monkeypatch.setenv("SALVAGE_DB_PATH", str(tmp_path / "salvage.db"))
        first = TestClient(create_app())
        token = first.post("/vendors", json={"name": "A stall", "password": "test-password"}).json()["token"]
        first.headers.update({"Authorization": f"Bearer {token}"})
        batch = first.post("/batches", json=confirmed_payload(photo_thumb=data_url(jpeg()))).json()

        second = TestClient(create_app())
        second.headers.update({"Authorization": f"Bearer {token}"})
        response = second.get(f"/batches/{batch['batch_id']}/photo")
        assert response.status_code == 200
        with Image.open(io.BytesIO(response.content)) as opened:
            assert opened.format == "JPEG"


class TestARefusedPhotoDoesNotLeaveAHalfTruth:
    def test_unreadable_bytes_are_refused_and_no_batch_is_created(self, fresh_vendor):
        response = fresh_vendor.post(
            "/batches", json=confirmed_payload(photo_thumb=data_url(b"not a photo", "image/jpeg"))
        )
        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "photo_unreadable"
        assert fresh_vendor.get("/batches").json()["batches"] == []

    def test_a_blob_url_is_refused_rather_than_silently_dropped(self, fresh_vendor):
        """The audit's exact bug: the old code accepted this and stored nothing."""
        response = fresh_vendor.post(
            "/batches", json=confirmed_payload(photo_thumb="blob:http://localhost/abc")
        )
        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "photo_unreadable"

    def test_the_batch_can_be_added_without_the_photo_afterwards(self, fresh_vendor):
        """A refused picture must not block the record, and must not be pretend-saved."""
        fresh_vendor.post("/batches", json=confirmed_payload(photo_thumb="blob:nope"))
        response = fresh_vendor.post("/batches", json=confirmed_payload())
        assert response.status_code == 201
        assert response.json()["has_photo"] is False
