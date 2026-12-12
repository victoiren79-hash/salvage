"""Shared test fixtures.

Most tests get a `client` with the demo reset enabled and a known token, so they
exercise the real reset path rather than the disabled branch. The tests that are
*about* the reset's protection construct their own app with the environment set or
unset explicitly.
"""

import os

import pytest
from fastapi.testclient import TestClient

from app.main import create_app

DEMO_TOKEN = "test-demo-token"


@pytest.fixture()
def client(monkeypatch) -> TestClient:
    monkeypatch.setenv("SALVAGE_DEMO_RESET_TOKEN", DEMO_TOKEN)
    return TestClient(create_app())


@pytest.fixture()
def demo_headers() -> dict[str, str]:
    """The header `POST /demo/reset` needs when the token is configured."""
    return {"X-Demo-Token": DEMO_TOKEN}


@pytest.fixture()
def open_client() -> TestClient:
    """An app with no reset token: the default for a deployment that never sets one."""
    if "SALVAGE_DEMO_RESET_TOKEN" in os.environ:
        raise RuntimeError("SALVAGE_DEMO_RESET_TOKEN leaked into the environment; tests must not rely on it")
    return TestClient(create_app())
