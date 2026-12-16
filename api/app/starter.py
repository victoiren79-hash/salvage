"""The starter stock.

The app opens empty: a first-time visitor should see their own work, not batches
they never added. The three sample batches exist for a quick tour and are loaded
only when someone asks for them from the empty Stock screen (or when a test sets
`SALVAGE_SEED_STOCK=1`).

One function owns the mapping from `seed/starter.json` to the repository call, so
startup and the explicit load cannot drift apart.
"""

from __future__ import annotations

import sqlite3
from datetime import UTC, datetime

from . import auth, repository
from .config import Config
from .seed_loader import load_seed


def seed_entries() -> list[dict]:
    """The sample batches, with just the fields the repository needs."""
    return [
        {
            "batch_id": entry["batch_id"],
            "qty_kg": entry["qty_kg"],
            "mold_flag": entry["mold_flag"],
            "source": entry.get("source", "ai_scan"),
            "stage_probs": entry.get("stage_probs"),
            "confirmed_stage": entry.get("confirmed_stage"),
        }
        for entry in load_seed().get("batches", [])
    ]


def seed_starter_stock(
    connection: sqlite3.Connection,
    config: Config,
    *,
    now: datetime | None = None,
) -> int:
    """Create the sample batches for the starter stall. Idempotent."""
    scanning = config.assumptions.scan
    return repository.seed_demo_batches(
        connection,
        auth.DEMO_VENDOR_ID,
        seed_entries(),
        human_check_below=scanning.human_check_below_confidence,
        min_margin=scanning.min_margin,
        now=now or datetime.now(UTC),
    )
