"""Application factory. ``uvicorn app.main:app`` serves it."""

from __future__ import annotations

import os
import sqlite3
from datetime import UTC, datetime
from pathlib import Path

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import __version__, auth, currency, db, repository
from .config import load_config
from .errors import (
    http_exception_handler,
    storage_exception_handler,
    validation_exception_handler,
)
from .inference import PhotoClassifier
from .ratelimit import BodySizeLimit
from .routes import account, batches, config, demo, health, impact, model_card, scan, simulate, vendors
from .seed_loader import load_seed

DEFAULT_CORS_ORIGINS = ("http://localhost:5173", "http://127.0.0.1:5173")

DESCRIPTION = """
Salvage looks at a vendor's produce photo, tells them how fresh it is, and
recommends the most profitable move before the produce loses its value.

Numbers to know before reading any response:

* Every aggregate saving comes from a **simulation** and is tagged `simulated`.
  It is never presented as a measured result from real vendors.
* Prices and buyers in `/config` are **example data**.
* The photo check is a **visual estimate**, not a food-safety assessment, and it
  never decides alone: a batch from it enters stock only with the vendor's
  confirmed condition (`confirmed_stage`). The engine is given that condition,
  never the estimate; an estimate without a confirmation is refused with
  `batch_unconfirmed`.
* Every failure has one body: `{"detail": {"code": ..., "message": ...}}`.

**Authentication.** Everything under `/batches` and `/impact` needs a vendor
token: register with `POST /vendors` and send `Authorization: Bearer <token>`.
A vendor can only reach its own batches; knowing another id does not help.
"""


def cors_origins() -> list[str]:
    raw = os.environ.get("SALVAGE_CORS_ORIGINS")
    if not raw:
        return list(DEFAULT_CORS_ORIGINS)
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


def _flags(value: str | None) -> bool:
    return (value or "").strip().lower() in {"1", "true", "yes", "on"}


def create_app(*, database: Path | None = None) -> FastAPI:
    app = FastAPI(title="Salvage API", version=__version__, description=DESCRIPTION)
    app.state.config = load_config()
    # One dated, published rate; the unit of record stays RWF. A missing or malformed
    # file stops the app at startup rather than silently serving unconverted figures.
    app.state.exchange_rate = currency.load_rate()

    db_path = database if database is not None else db.database_path()
    memory_uri = db.in_memory_uri() if str(db_path) == ":memory:" else None
    startup = db.connect(db_path, uri=memory_uri)
    db.migrate(startup)
    app.state.db_path = db_path
    app.state.db_uri = memory_uri

    # The starter stall carries the sample inventory and is opened by the web app
    # with no account. Anonymous access without that token is legacy and off.
    app.state.allow_anonymous = _flags(os.environ.get("SALVAGE_ALLOW_ANONYMOUS"))
    demo_token = auth.ensure_demo_vendor(startup)
    app.state.demo_token = demo_token
    app.state.demo_vendor_id = auth.DEMO_VENDOR_ID

    # The sample stock exists once, for the starter stall, and is never duplicated.
    seed_entries = [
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
    scanning = app.state.config.assumptions.scan
    if seed_entries:
        repository.seed_demo_batches(
            startup,
            auth.DEMO_VENDOR_ID,
            seed_entries,
            human_check_below=scanning.human_check_below_confidence,
            min_margin=scanning.min_margin,
            now=datetime.now(UTC),
        )

    artifacts = Path(__file__).resolve().parents[2] / "ml" / "artifacts"
    app.state.inference = PhotoClassifier.load(artifacts)
    app.state.human_check_below = scanning.human_check_below_confidence
    app.state.scan_min_margin = scanning.min_margin
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins(),
        allow_methods=["GET", "POST", "PATCH", "DELETE"],
        allow_headers=["*"],
    )
    # Above the routes and below CORS: an oversized body is refused before any
    # handler or image decoder sees it. The audit posted 30 MB to /batches and the
    # server read all of it; the largest legitimate request is a 12 MB data URL,
    # so `SALVAGE_MAX_BODY_BYTES` defaults just above that.
    app.add_middleware(BodySizeLimit)
    app.add_exception_handler(StarletteHTTPException, http_exception_handler)
    app.add_exception_handler(RequestValidationError, validation_exception_handler)
    app.add_exception_handler(sqlite3.Error, storage_exception_handler)
    for module in (health, config, vendors, account, scan, model_card, batches, impact, simulate, demo):
        app.include_router(module.router)
    # Kept open: a shared in-memory database exists only while a connection to it
    # does, so this is the anchor for the test runs that use `:memory:`.
    app.state.anchor = startup
    return app


app = create_app()
