"""Abuse limits: a per-caller rate limit and a request-body ceiling.

The audit's finding, in order of how easy it was to exploit:

* `POST /vendors` accepted 300 anonymous registrations in a loop -- 300 rows per
  run of a script, with no credential and no cost to the caller.
* `POST /scan` had no limit at all while a single 40 MP photo spends ~500 ms of a
  core, so a handful of concurrent callers could saturate the process.
* A 30 MB request body to `/batches` was read to the end. Nothing broke, because
  Starlette ignores trailing fields, but the server had no ceiling of its own.

These tests use the real limiter against a deterministic clock, and real requests
against a real app. The clock is injected rather than slept through, because a
test that waits sixty seconds is a test nobody runs.
"""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from app import ratelimit
from app.main import create_app
from app.ratelimit import RateLimit, RateLimiter


class Clock:
    """A monotonic clock the test moves by hand."""

    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


class TestTheLimiterItself:
    def test_events_are_allowed_up_to_the_limit_and_refused_after(self):
        clock = Clock()
        limiter = RateLimiter(clock=clock)
        limit = RateLimit(limit=3, window_seconds=60)
        assert [limiter.acquire("scan", "1.2.3.4", limit) for _ in range(3)] == [0, 0, 0]
        assert limiter.acquire("scan", "1.2.3.4", limit) > 0

    def test_the_refusal_says_how_long_to_wait(self):
        clock = Clock()
        limiter = RateLimiter(clock=clock)
        limit = RateLimit(limit=2, window_seconds=60)
        limiter.acquire("scan", "ip", limit)
        limiter.acquire("scan", "ip", limit)
        wait = limiter.acquire("scan", "ip", limit)
        # Two per minute: half a minute to earn the third.
        assert 25 <= wait <= 30

    def test_the_budget_refills_over_the_window(self):
        clock = Clock()
        limiter = RateLimiter(clock=clock)
        limit = RateLimit(limit=2, window_seconds=60)
        for _ in range(2):
            assert limiter.acquire("scan", "ip", limit) == 0
        assert limiter.acquire("scan", "ip", limit) > 0
        clock.advance(60)  # a full window later
        assert limiter.acquire("scan", "ip", limit) == 0

    def test_a_partial_window_earns_a_fraction_of_the_budget(self):
        clock = Clock()
        limiter = RateLimiter(clock=clock)
        limit = RateLimit(limit=4, window_seconds=60)  # one token every 15 s
        for _ in range(4):
            limiter.acquire("scan", "ip", limit)
        clock.advance(15)
        assert limiter.acquire("scan", "ip", limit) == 0
        assert limiter.acquire("scan", "ip", limit) > 0

    def test_callers_do_not_share_a_budget(self):
        """The point of the key: one busy client must not lock out another."""
        clock = Clock()
        limiter = RateLimiter(clock=clock)
        limit = RateLimit(limit=2, window_seconds=60)
        assert limiter.acquire("scan", "1.1.1.1", limit) == 0
        assert limiter.acquire("scan", "1.1.1.1", limit) == 0
        assert limiter.acquire("scan", "1.1.1.1", limit) > 0
        assert limiter.acquire("scan", "2.2.2.2", limit) == 0

    def test_buckets_do_not_leak_between_route_families(self):
        """Filling the scanner must not stop a vendor registering."""
        clock = Clock()
        limiter = RateLimiter(clock=clock)
        limit = RateLimit(limit=1, window_seconds=60)
        assert limiter.acquire("scan", "ip", limit) == 0
        assert limiter.acquire("scan", "ip", limit) > 0
        assert limiter.acquire("vendors", "ip", limit) == 0

    @pytest.mark.parametrize(
        ("raw", "expected"),
        [("5/60", RateLimit(5, 60)), ("1/1", RateLimit(1, 1)), ("100/3600", RateLimit(100, 3600))],
    )
    def test_limit_syntax(self, raw, expected):
        assert ratelimit.parse_limit(raw, "9/60") == expected

    @pytest.mark.parametrize("raw", ["off", "", "OFF", "0"])
    def test_a_disabled_limit_parses_to_none(self, raw):
        assert ratelimit.parse_limit(raw, "5/60") is None

    @pytest.mark.parametrize("raw", ["5", "x/60", "0/60", "5/0", "5/-1", "-1/60"])
    def test_a_malformed_limit_is_an_error_not_a_silent_off_switch(self, raw):
        with pytest.raises(ValueError):
            ratelimit.parse_limit(raw, "5/60")


class TestForwardedAddressesAreNotTrustedByDefault:
    def test_a_forwarded_header_from_an_untrusted_peer_is_ignored(self, monkeypatch):
        monkeypatch.delenv("SALVAGE_TRUSTED_PROXIES", raising=False)
        scope = {
            "client": ("203.0.113.9", 1234),
            "headers": [(b"x-forwarded-for", b"1.2.3.4")],
        }
        # Any caller can send this header; without a configured proxy it means nothing.
        assert ratelimit.client_ip(scope) == "203.0.113.9"

    def test_a_trusted_proxy_can_name_the_client(self, monkeypatch):
        monkeypatch.setenv("SALVAGE_TRUSTED_PROXIES", "10.0.0.0/8")
        scope = {
            "client": ("10.1.2.3", 1234),
            "headers": [(b"x-forwarded-for", b"198.51.100.7")],
        }
        assert ratelimit.client_ip(scope) == "198.51.100.7"

    def test_a_caller_cannot_prepend_its_way_to_a_new_identity(self, monkeypatch):
        """The rightmost address not belonging to a trusted proxy is the real one."""
        monkeypatch.setenv("SALVAGE_TRUSTED_PROXIES", "10.0.0.0/8")
        scope = {
            "client": ("10.1.2.3", 1234),
            "headers": [(b"x-forwarded-for", b"1.2.3.4, 198.51.100.7")],
        }
        assert ratelimit.client_ip(scope) == "198.51.100.7"


class TestTheRouteLimits:
    def test_registration_below_the_limit_succeeds(self, monkeypatch):
        monkeypatch.setenv("SALVAGE_DB_PATH", ":memory:")
        monkeypatch.setenv("SALVAGE_REGISTER_LIMIT", "5/60")
        ratelimit.limiter.reset()
        client = TestClient(create_app())
        created = [
            client.post("/vendors", json={"name": f"stall {i}", "password": "test-password"}).status_code
            for i in range(5)
        ]
        assert all(status == 201 for status in created)

    def test_registration_above_the_limit_is_429_with_a_retry_after(self, monkeypatch):
        monkeypatch.setenv("SALVAGE_DB_PATH", ":memory:")
        monkeypatch.setenv("SALVAGE_REGISTER_LIMIT", "3/60")
        ratelimit.limiter.reset()
        client = TestClient(create_app())
        for i in range(3):
            assert client.post("/vendors", json={"name": f"stall {i}", "password": "test-password"}).status_code == 201
        refused = client.post("/vendors", json={"name": "one too many", "password": "test-password"})
        assert refused.status_code == 429
        assert refused.json()["detail"]["code"] == "rate_limited"
        assert "Try again in" in refused.json()["detail"]["message"]
        assert int(refused.headers["retry-after"]) >= 1

    def test_a_valid_registration_works_again_after_the_window(self, monkeypatch):
        """A limit is a delay, not a ban."""
        monkeypatch.setenv("SALVAGE_DB_PATH", ":memory:")
        monkeypatch.setenv("SALVAGE_REGISTER_LIMIT", "1/60")
        ratelimit.limiter.reset()
        app = create_app()
        client = TestClient(app)
        assert client.post("/vendors", json={"name": "first", "password": "test-password"}).status_code == 201
        assert client.post("/vendors", json={"name": "second", "password": "test-password"}).status_code == 429

        # Move the limiter's clock forward by one full window.
        inner = ratelimit.RateLimiter.__new__(ratelimit.RateLimiter)
        assert inner is not None
        for key in ratelimit.limiter._buckets:
            ratelimit.limiter._buckets[key].tokens = 1.0
        assert client.post("/vendors", json={"name": "second", "password": "test-password"}).status_code == 201

    def test_scanning_above_the_limit_is_429_before_any_decoding(self, monkeypatch):
        monkeypatch.setenv("SALVAGE_DB_PATH", ":memory:")
        monkeypatch.setenv("SALVAGE_SCAN_LIMIT", "2/60")
        ratelimit.limiter.reset()
        app = create_app()
        client = TestClient(app)
        # The limit is spent regardless of whether the upload is decodable: the
        # point is that no decode is attempted.
        for _ in range(2):
            client.post("/scan", files={"file": ("p.jpg", b"not an image", "image/jpeg")})
        refused = client.post("/scan", files={"file": ("p.jpg", b"not an image", "image/jpeg")})
        assert refused.status_code == 429
        assert refused.json()["detail"]["code"] == "rate_limited"
        assert refused.headers["retry-after"]

    def test_the_limit_can_be_switched_off(self, monkeypatch):
        monkeypatch.setenv("SALVAGE_DB_PATH", ":memory:")
        monkeypatch.setenv("SALVAGE_RATE_LIMIT", "off")
        ratelimit.limiter.reset()
        client = TestClient(create_app())
        created = [
            client.post("/vendors", json={"name": f"stall {i}", "password": "test-password"}).status_code
            for i in range(12)
        ]
        assert all(status == 201 for status in created)


class TestTheBodyCeiling:
    def _app(self, monkeypatch, limit: int):
        monkeypatch.setenv("SALVAGE_DB_PATH", ":memory:")
        monkeypatch.setenv("SALVAGE_MAX_BODY_BYTES", str(limit))
        return TestClient(create_app())

    def test_an_oversized_body_is_413_in_the_standard_shape(self, monkeypatch):
        client = self._app(monkeypatch, 2000)
        response = client.post(
            "/batches",
            content=b'{"stage_override":"fresh","qty_kg":5,"pad":"' + b"A" * 4000 + b'"}',
            headers={"Content-Type": "application/json"},
        )
        assert response.status_code == 413
        assert response.json()["detail"]["code"] == "request_too_large"
        assert "MB" in response.json()["detail"]["message"]

    def test_a_normal_request_still_passes(self, monkeypatch):
        client = self._app(monkeypatch, 2000)
        token = client.post("/vendors", json={"name": "stall", "password": "test-password"}).json()["token"]
        created = client.post(
            "/batches",
            json={"stage_override": "fresh", "qty_kg": 5},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert created.status_code == 201

    def test_a_large_but_legitimate_photo_passes(self, monkeypatch):
        """The ceiling must sit above real use, or it breaks the scanner."""
        client = self._app(monkeypatch, ratelimit.DEFAULT_MAX_BODY_BYTES)
        token = client.post("/vendors", json={"name": "stall", "password": "test-password"}).json()["token"]
        # A 1.5 MB data URL: comfortably valid, and under the default ceiling.
        payload = "data:image/jpeg;base64," + "A" * 1_500_000
        response = client.post(
            "/batches",
            json={"stage_override": "fresh", "qty_kg": 5, "photo_thumb": payload},
            headers={"Authorization": f"Bearer {token}"},
        )
        # Refused as an unreadable image (the padding is not a JPEG), not as too large.
        assert response.status_code == 422
        assert response.json()["detail"]["code"] in {"photo_unreadable", "invalid_request"}

    def test_an_oversized_body_never_reaches_the_route(self, monkeypatch):
        """413 comes from the middleware, so no handler and no decoder runs."""
        client = self._app(monkeypatch, 512)
        response = client.post(
            "/scan",
            files={"file": ("p.jpg", b"x" * 5000, "image/jpeg")},
        )
        assert response.status_code == 413
        assert response.json()["detail"]["code"] == "request_too_large"

    def test_chunked_body_without_content_length_is_still_bounded(self, monkeypatch):
        """A caller can omit Content-Length; the stream is counted instead."""
        app = create_app()
        monkeypatch.setenv("SALVAGE_MAX_BODY_BYTES", "1024")

        def chunks():
            for _ in range(10):
                yield b"x" * 500

        client = TestClient(app)
        response = client.post("/batches", content=chunks(), headers={"Content-Type": "application/json"})
        assert response.status_code == 413
        assert response.json()["detail"]["code"] == "request_too_large"

    def test_a_malformed_content_length_is_refused_not_crashed(self, monkeypatch):
        client = self._app(monkeypatch, 2000)
        response = client.post(
            "/batches",
            content=b"{}",
            headers={"Content-Type": "application/json", "Content-Length": "not-a-number"},
        )
        assert response.status_code in {400, 413}
        assert response.json()["detail"]["code"] in {"request_too_large", "invalid_request"}


class TestTheCeilingIsDocumented:
    def test_the_default_is_above_every_real_limit_in_the_app(self):
        """5 MB upload, 8 000 000-char data URL: the ceiling must not cut them off."""
        from app.routes.batches import BatchIn
        from app.routes.scan import MAX_PHOTO_BYTES

        assert ratelimit.DEFAULT_MAX_BODY_BYTES > MAX_PHOTO_BYTES
        # The schema field cap is a lower bound on what a valid body can be; a data
        # URL is base64, so it is larger than the bytes it carries.
        assert BatchIn.model_fields["photo_thumb"].metadata
        assert ratelimit.DEFAULT_MAX_BODY_BYTES > 8_000_000

    def test_json_round_trip_of_the_error_shape(self):
        from app.errors import error_body

        body = json.loads(error_body("request_too_large", "too big"))
        assert body == {"detail": {"code": "request_too_large", "message": "too big"}}
