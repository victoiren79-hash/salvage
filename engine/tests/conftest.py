"""Shared fixtures: the repo's real config files, parsed through the engine."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from salvage_engine import Buyer, Context, parse_assumptions, parse_buyers, parse_prices

REPO_ROOT = Path(__file__).resolve().parents[2]
CONFIG_DIR = REPO_ROOT / "config"


@pytest.fixture()
def assumptions_raw() -> dict:
    return json.loads((CONFIG_DIR / "assumptions.json").read_text(encoding="utf-8"))


@pytest.fixture()
def buyers_raw() -> dict:
    return json.loads((CONFIG_DIR / "buyers.json").read_text(encoding="utf-8"))


@pytest.fixture()
def prices_raw() -> dict:
    return json.loads((CONFIG_DIR / "prices.json").read_text(encoding="utf-8"))


@pytest.fixture()
def assumptions(assumptions_raw):
    return parse_assumptions(assumptions_raw)


@pytest.fixture()
def buyers(buyers_raw, assumptions) -> tuple[Buyer, ...]:
    return parse_buyers(buyers_raw, assumptions)


@pytest.fixture()
def context(assumptions, buyers, prices_raw) -> Context:
    prices = parse_prices(prices_raw)
    return Context(
        normal_price_rwf_per_kg=prices.normal_price_rwf_per_kg, buyers=buyers, assumptions=assumptions
    )
