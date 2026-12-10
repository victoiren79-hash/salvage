"""Loads config/*.json once at startup. GET /config serves these same files."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from salvage_engine import (
    Assumptions,
    Buyer,
    PriceRecord,
    parse_assumptions,
    parse_buyers,
    parse_prices,
)

DEFAULT_CONFIG_DIR = Path(__file__).resolve().parents[2] / "config"
CONFIG_FILES = ("assumptions", "buyers", "prices")


@dataclass(frozen=True)
class Config:
    raw: dict[str, Any]
    """File name -> parsed JSON, exactly as it is on disk."""
    assumptions: Assumptions
    buyers: tuple[Buyer, ...]
    prices: PriceRecord


def config_dir() -> Path:
    return Path(os.environ.get("SALVAGE_CONFIG_DIR", DEFAULT_CONFIG_DIR))


def load_config(directory: Path | None = None) -> Config:
    directory = directory or config_dir()
    raw = {
        name: json.loads((directory / f"{name}.json").read_text(encoding="utf-8"))
        for name in CONFIG_FILES
    }
    assumptions = parse_assumptions(raw["assumptions"])
    return Config(
        raw=raw,
        assumptions=assumptions,
        buyers=parse_buyers(raw["buyers"], assumptions),
        prices=parse_prices(raw["prices"]),
    )
