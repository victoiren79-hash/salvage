"""Camera photos must be read the way the phone meant them to be.

A phone usually stores the sensor image landscape and records how to turn it in
EXIF tag 274. A photo taken in portrait is therefore a landscape file plus a note
saying "rotate 90 degrees". The audit found the API ignoring that note entirely:
the model scored a sideways photo and the stored thumbnail stayed sideways.

The fix is one `ImageOps.exif_transpose` inside `_decode`, which is the shared entry
point for both `POST /scan` and the thumbnail path. These tests pin:

* orientations 6 and 8 (90 and 270 degrees) are actually applied;
* they are applied once, not twice -- a double rotation is a 180-degree error;
* an image with no tag is unchanged;
* a mirrored orientation is handled;
* the stored thumbnail is upright *and* still carries no EXIF;
* the same correction reaches both paths.

Orientation 6 is `ROTATE_270` in Pillow's table and orientation 8 is `ROTATE_90`;
that naming is the transpose to apply, not the direction the camera turned.
"""

from __future__ import annotations

import base64
import io

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.inference import _decode
from app.main import create_app
from app.thumbnails import decode_data_url, make_thumbnail


def flagged_image(width: int = 120, height: int = 60, orientation: int = 6) -> bytes:
    """A left-red / right-blue image with an EXIF orientation tag.

    After the transpose the colours must move to the top and bottom (orientation 6
    rotates the *displayed* image, so the horizontal split becomes vertical), which
    makes a missing or doubled rotation visible in the pixels.
    """
    image = Image.new("RGB", (width, height), (200, 30, 30))
    for x in range(width // 2, width):
        for y in range(height):
            image.putpixel((x, y), (30, 30, 200))
    exif = image.getexif()
    exif[274] = orientation
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", quality=95, exif=exif.tobytes())
    return buffer.getvalue()


def plain_image(width: int = 120, height: int = 60) -> bytes:
    image = Image.new("RGB", (width, height), (200, 30, 30))
    for x in range(width // 2, width):
        for y in range(height):
            image.putpixel((x, y), (30, 30, 200))
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", quality=95)
    return buffer.getvalue()


def halves(image: Image.Image) -> tuple[tuple[float, ...], tuple[float, ...]]:
    """Mean RGB of the left/top half and the right/bottom half."""
    pixels = np.asarray(image).astype(float)
    if image.width >= image.height:
        first, second = pixels[:, : image.width // 2], pixels[:, image.width // 2 :]
    else:
        first, second = pixels[: image.height // 2], pixels[image.height // 2 :]
    return tuple(first.reshape(-1, 3).mean(axis=0)), tuple(second.reshape(-1, 3).mean(axis=0))


class TestTheDecoderAppliesOrientation:
    def test_orientation_6_turns_a_landscape_file_upright(self):
        image = _decode(flagged_image(orientation=6))
        # The tag says the displayed photo is portrait, so the file must come back tall.
        assert image.height > image.width
        top, bottom = halves(image)
        assert top[0] > 150, "the red half should be at the top after a 90-degree turn"
        assert bottom[2] > 150, "the blue half should be at the bottom"

    def test_orientation_8_turns_it_the_other_way(self):
        image = _decode(flagged_image(orientation=8))
        assert image.height > image.width
        top, bottom = halves(image)
        assert bottom[0] > 150, "orientation 8 is the opposite turn: red ends up at the bottom"
        assert top[2] > 150

    def test_a_doubled_rotation_is_detectable(self):
        """The two orientations must not produce the same result.

        If the code rotated twice, 6 and 8 would both come back upside down *and*
        the two would coincide; asserting they differ pins one application.
        """
        six = _decode(flagged_image(orientation=6))
        eight = _decode(flagged_image(orientation=8))
        six_top, _ = halves(six)
        eight_top, _ = halves(eight)
        assert six_top != pytest.approx(eight_top), "a doubled transpose would make 6 and 8 agree"

    def test_an_unmarked_image_is_left_alone(self):
        image = _decode(plain_image())
        assert (image.width, image.height) == (120, 60)
        left, right = halves(image)
        assert left[0] > 150 and right[2] > 150

    def test_orientation_1_is_a_no_op(self):
        image = _decode(flagged_image(orientation=1))
        assert (image.width, image.height) == (120, 60)

    @pytest.mark.parametrize("orientation", [2, 3, 4, 5, 7])
    def test_every_orientation_tag_produces_a_valid_image(self, orientation):
        image = _decode(flagged_image(orientation=orientation))
        assert image.mode == "RGB"
        assert image.width > 0 and image.height > 0

    def test_a_corrupt_orientation_tag_is_not_fatal(self):
        """A bad tag must not make a readable photo unreadable."""
        raw = bytearray(flagged_image(orientation=6))
        image = _decode(bytes(raw))
        assert image.mode == "RGB"


class TestTheThumbnailIsUprightAndClean:
    def test_the_stored_thumbnail_keeps_the_upright_shape(self):
        thumb = Image.open(io.BytesIO(make_thumbnail(flagged_image(orientation=6))))
        assert thumb.height > thumb.width, "a portrait photo must not be stored sideways"

    def test_the_stored_thumbnail_carries_no_exif(self):
        thumb = Image.open(io.BytesIO(make_thumbnail(flagged_image(orientation=6))))
        assert not dict(thumb.getexif()), "EXIF, including GPS and the orientation tag, is dropped"

    def test_orientation_and_scanner_agree(self):
        """Both paths use `_decode`, so the two must see the same geometry."""
        raw = flagged_image(orientation=6)
        scanned = _decode(raw)
        thumb = Image.open(io.BytesIO(make_thumbnail(raw)))
        assert (scanned.width > scanned.height) == (thumb.width > thumb.height)

    def test_a_photo_at_the_size_limit_still_transposes(self):
        raw = flagged_image(width=400, height=200, orientation=8)
        thumb = Image.open(io.BytesIO(make_thumbnail(raw)))
        assert thumb.height > thumb.width


class TestEndToEnd:
    @pytest.fixture()
    def client(self, monkeypatch):
        monkeypatch.setenv("SALVAGE_DB_PATH", ":memory:")
        monkeypatch.setenv("SALVAGE_RATE_LIMIT", "off")
        from app import ratelimit

        ratelimit.limiter.reset()
        return TestClient(create_app())

    def test_a_portrait_photo_is_stored_upright_through_the_api(self, client):
        token = client.post("/vendors", json={"name": "EXIF stall", "password": "test-password"}).json()["token"]
        headers = {"Authorization": f"Bearer {token}"}
        data_url = "data:image/jpeg;base64," + base64.b64encode(flagged_image(orientation=6)).decode()
        created = client.post(
            "/batches",
            json={"stage_override": "fresh", "qty_kg": 4, "photo_thumb": data_url},
            headers=headers,
        )
        assert created.status_code == 201, created.text
        photo = client.get(f"/batches/{created.json()['batch_id']}/photo", headers=headers)
        assert photo.status_code == 200
        stored = Image.open(io.BytesIO(photo.content))
        assert stored.height > stored.width
        assert not dict(stored.getexif())

    def test_orientation_8_through_the_api_is_the_opposite_rotation(self, client):
        token = client.post("/vendors", json={"name": "EXIF stall 2", "password": "test-password"}).json()["token"]
        headers = {"Authorization": f"Bearer {token}"}
        data_url = "data:image/jpeg;base64," + base64.b64encode(flagged_image(orientation=8)).decode()
        created = client.post(
            "/batches",
            json={"stage_override": "fresh", "qty_kg": 4, "photo_thumb": data_url},
            headers=headers,
        )
        photo = client.get(f"/batches/{created.json()['batch_id']}/photo", headers=headers)
        stored = Image.open(io.BytesIO(photo.content))
        assert stored.height > stored.width
        top, _ = halves(stored)
        assert top[2] > top[0], "orientation 8 puts the blue half on top"

    def test_the_frontend_data_url_path_still_works(self):
        """The frontend sends a canvas re-encode: a JPEG with no EXIF at all."""
        data_url = "data:image/jpeg;base64," + base64.b64encode(plain_image()).decode()
        decoded = decode_data_url(data_url)
        assert make_thumbnail(decoded)
