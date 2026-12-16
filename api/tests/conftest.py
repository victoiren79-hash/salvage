"""Shared test fixtures.

The API now needs a vendor identity and a database, so the `client` fixture does
what a real phone does: registers a vendor and sends its token. Tests that are
*about* authentication use `open_client` (no anonymous demo access) or build their
own app.

Every app gets `:memory:` unless a test asks for a file, so one test can never see
another's rows.
"""

import pytest
from fastapi.testclient import TestClient

from app import ratelimit
from app.main import create_app

DEMO_TOKEN = "test-demo-token"


@pytest.fixture(autouse=True)
def _isolated_settings(monkeypatch):
    """A fresh in-memory database and no ambient auth settings for every test.

    `autouse` because a leaked `SALVAGE_DB_PATH` would make tests share a file, and
    a leaked `SALVAGE_ALLOW_ANONYMOUS` would make an auth test pass for the wrong
    reason.

    The rate limiter is emptied for the same reason. It is process-global by
    design, and every test calls from the same client address, so without this
    the seventh test to register a vendor in one run would be told it had
    registered too often. A test that is *about* the limit builds its own
    `RateLimiter` or raises the configured budget.
    """
    monkeypatch.setenv("SALVAGE_DB_PATH", ":memory:")
    monkeypatch.setenv("SALVAGE_DEMO_RESET_TOKEN", DEMO_TOKEN)
    # The app opens empty in real use; most tests here predate that and assert on
    # the sample inventory, so they ask for it the same way a local run can.
    monkeypatch.setenv("SALVAGE_SEED_STOCK", "1")
    monkeypatch.delenv("SALVAGE_ALLOW_ANONYMOUS", raising=False)
    monkeypatch.delenv("SALVAGE_RATE_LIMIT", raising=False)
    monkeypatch.delenv("SALVAGE_REGISTER_LIMIT", raising=False)
    monkeypatch.delenv("SALVAGE_SCAN_LIMIT", raising=False)
    monkeypatch.delenv("SALVAGE_SIGN_IN_LIMIT", raising=False)
    monkeypatch.delenv("SALVAGE_MAX_BODY_BYTES", raising=False)
    ratelimit.limiter.reset()
    yield
    ratelimit.limiter.reset()


@pytest.fixture()
def app():
    return create_app()


@pytest.fixture()
def client(app) -> TestClient:
    """A client authenticated as the vendor that owns the sample inventory.

    Most tests were written against the single-vendor demo and expect the seeded
    batches to be listed, so this is the demo vendor's own token. Tests about
    isolation register their own vendors with `fresh_vendor`.
    """
    client = TestClient(app)
    client.headers.update({"Authorization": f"Bearer {app.state.demo_token}"})
    return client


@pytest.fixture()
def fresh_vendor(app) -> TestClient:
    """A newly registered vendor: no sample inventory, only its own batches."""
    client = TestClient(app)
    token = client.post("/vendors", json={"name": "Test stall", "password": "test-password"}).json()["token"]
    client.headers.update({"Authorization": f"Bearer {token}"})
    return client


@pytest.fixture()
def raw_client(app) -> TestClient:
    """The same app with no credentials: for asserting what an anonymous caller sees."""
    return TestClient(app)


@pytest.fixture()
def demo_app(monkeypatch):
    """An app with anonymous demo access on, so the sample inventory is reachable."""
    monkeypatch.setenv("SALVAGE_ALLOW_ANONYMOUS", "1")
    return create_app()


@pytest.fixture()
def demo_client(demo_app) -> TestClient:
    """A client that resolves to the demo vendor, which owns the sample batches."""
    return TestClient(demo_app)


@pytest.fixture()
def demo_headers() -> dict[str, str]:
    """The header `POST /demo/reset` needs when the token is configured."""
    return {"X-Demo-Token": DEMO_TOKEN}
