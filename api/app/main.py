"""Application factory. ``uvicorn app.main:app`` serves it."""

from __future__ import annotations

import os
from pathlib import Path

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import __version__
from .config import load_config
from .errors import http_exception_handler, validation_exception_handler
from .inference import PhotoClassifier
from .routes import batches, config, demo, health, impact, scan, simulate
from .store import Store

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
"""


def cors_origins() -> list[str]:
    raw = os.environ.get("SALVAGE_CORS_ORIGINS")
    if not raw:
        return list(DEFAULT_CORS_ORIGINS)
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


def create_app() -> FastAPI:
    app = FastAPI(title="Salvage API", version=__version__, description=DESCRIPTION)
    app.state.config = load_config()
    app.state.store = Store(human_check_below=app.state.config.assumptions.human_check_below_confidence)
    artifacts = Path(__file__).resolve().parents[2] / "ml" / "artifacts"
    app.state.inference = PhotoClassifier.load(artifacts)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins(),
        allow_methods=["GET", "POST"],
        allow_headers=["*"],
    )
    app.add_exception_handler(StarletteHTTPException, http_exception_handler)
    app.add_exception_handler(RequestValidationError, validation_exception_handler)
    for module in (health, config, scan, batches, impact, simulate, demo):
        app.include_router(module.router)
    return app


app = create_app()
