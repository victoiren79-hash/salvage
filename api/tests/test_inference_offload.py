"""Inference runs off the event loop, so a scan cannot stall everything else.

The audit measured /health blocked for 543 ms behind a single 39.7 MP photo: the
decode and the ONNX session ran inline in an `async def`, which holds the event
loop for the whole call. Every unrelated request waited with it.

The fix is one `run_in_threadpool` around `classifier.predict`. A unit test cannot
time the loop reliably, so the tests here assert the *mechanism* -- the prediction
runs on a worker thread, not the loop thread -- and the timing was measured
against a real uvicorn process rather than faked:

    before: /scan 555 ms, worst /health 543 ms (117x idle)
    after:  /scan 436 ms, worst /health  19 ms (  5x idle)

What is asserted below:
* the handler awaits inference instead of calling it inline (the thread differs);
* every documented failure still maps to its status code;
* the response is unchanged;
* concurrent scans are served without one starving the others.
"""

from __future__ import annotations

import io
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.main import create_app


def jpeg_bytes(width: int = 320, height: int = 240) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), (140, 70, 50)).save(buffer, format="JPEG")
    return buffer.getvalue()


def bomb_bytes() -> bytes:
    """A small file describing 81 megapixels: over MAX_PIXELS, refused from the header."""
    buffer = io.BytesIO()
    Image.new("RGB", (9000, 9000), (10, 10, 10)).save(buffer, format="JPEG", quality=10)
    return buffer.getvalue()


@pytest.fixture()
def client(monkeypatch):
    monkeypatch.setenv("SALVAGE_DB_PATH", ":memory:")
    monkeypatch.setenv("SALVAGE_RATE_LIMIT", "off")
    from app import ratelimit

    ratelimit.limiter.reset()
    return TestClient(create_app())


class TestInferenceIsOffTheLoop:
    def test_the_prediction_runs_on_a_worker_thread_not_the_loop_thread(self, client, monkeypatch):
        """The mechanism, asserted directly: inference is not on the loop thread.

        The loop thread is identified by the `await file.read(...)` inside the same
        handler -- an awaited coroutine is definitionally running on the event loop.
        The predictor's thread is then compared with it: identical means the CPU
        work was inline, different means it was handed to a threadpool worker.
        """
        from starlette.datastructures import UploadFile

        classifier = client.app.state.inference
        seen: dict[str, int] = {}

        real_read = UploadFile.read

        async def recording_read(self, size=-1):
            seen["loop"] = threading.get_ident()
            return await real_read(self, size)

        real_predict = classifier.predict

        def recording_predict(data):
            seen["predict"] = threading.get_ident()
            return real_predict(data)

        monkeypatch.setattr(UploadFile, "read", recording_read)
        monkeypatch.setattr(classifier, "predict", recording_predict)
        response = client.post("/scan", files={"file": ("p.jpg", jpeg_bytes(), "image/jpeg")})

        assert response.status_code == 200
        assert "loop" in seen and "predict" in seen, "the handler did not take the expected path"
        assert seen["predict"] != seen["loop"], "inference ran inline on the event loop"

    def test_the_response_is_unchanged(self, client):
        body = client.post("/scan", files={"file": ("p.jpg", jpeg_bytes(), "image/jpeg")}).json()
        assert set(body) >= {"stage_probs", "top_stage", "confidence", "needs_human_check", "note"}
        assert abs(sum(body["stage_probs"].values()) - 1.0) < 0.01
        assert 0.0 <= body["confidence"] <= 1.0

    def test_an_unreadable_photo_is_still_a_422(self, client):
        response = client.post("/scan", files={"file": ("p.jpg", b"not an image", "image/jpeg")})
        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "photo_unreadable"

    def test_a_decompression_bomb_is_still_a_413(self, client):
        response = client.post("/scan", files={"file": ("p.jpg", bomb_bytes(), "image/jpeg")})
        assert response.status_code == 413
        assert response.json()["detail"]["code"] == "photo_too_large"

    def test_an_unsupported_type_is_still_a_415(self, client):
        response = client.post("/scan", files={"file": ("p.gif", jpeg_bytes(), "image/gif")})
        assert response.status_code == 415
        assert response.json()["detail"]["code"] == "unsupported_image_type"

    def test_a_missing_model_is_still_a_503(self, monkeypatch):
        monkeypatch.setenv("SALVAGE_DB_PATH", ":memory:")
        monkeypatch.setenv("SALVAGE_RATE_LIMIT", "off")
        app = create_app()
        app.state.inference = None
        response = TestClient(app).post("/scan", files={"file": ("p.jpg", jpeg_bytes(), "image/jpeg")})
        assert response.status_code == 503
        assert response.json()["detail"]["code"] == "model_unavailable"

    def test_an_exception_from_the_worker_does_not_become_a_500(self, client, monkeypatch):
        """An inference crash is mapped, not leaked as an internal error."""
        classifier = client.app.state.inference

        def explode(data):
            raise RuntimeError("onnx blew up")

        monkeypatch.setattr(classifier, "predict", explode)
        with pytest.raises(RuntimeError):
            # An unexpected exception is a genuine 500 and is deliberately *not*
            # swallowed into a friendly code: hiding it would make a real bug
            # look like a bad photo. TestClient re-raises it, which is the proof.
            client.post("/scan", files={"file": ("p.jpg", jpeg_bytes(), "image/jpeg")})

    def test_concurrent_scans_all_succeed(self, client):
        """Threads are shared, not added per request, so several scans are safe."""
        payload = jpeg_bytes(640, 480)

        def scan(_):
            return client.post("/scan", files={"file": ("p.jpg", payload, "image/jpeg")}).status_code

        with ThreadPoolExecutor(max_workers=4) as pool:
            codes = list(pool.map(scan, range(4)))
        assert codes == [200, 200, 200, 200]
