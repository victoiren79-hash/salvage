"""Single-project Vercel entrypoint for the Salvage API.

Vercel Services runs this file from the repository root and routes every
``/api/*`` request here; the Vite frontend is served on the same domain. The
mounted FastAPI app is the same one the local setup starts with
``uvicorn app.main:app``, so there is no second API implementation.

Vercel's Python filesystem is read-only except for ``/tmp``. The hosted demo
points SQLite at ``/tmp`` and, when a Vercel Blob store is connected, syncs a
snapshot of that database through ``vercel_state.BlobStateSync`` so sessions and
batches survive cold starts.
"""

from __future__ import annotations

import asyncio
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
for _entry in (ROOT / "api", ROOT / "engine", ROOT / "sim"):
    sys.path.insert(0, str(_entry))

os.environ.setdefault("SALVAGE_DATA_DIR", "/tmp")
os.environ.setdefault("SALVAGE_DB_PATH", str(Path(os.environ["SALVAGE_DATA_DIR"]) / "salvage.db"))
os.environ.setdefault("SALVAGE_CONFIG_DIR", str(ROOT / "config"))
os.environ.setdefault("SALVAGE_ARTIFACTS_DIR", str(ROOT / "ml" / "artifacts"))

from vercel_state import BlobStateSync

_STATE_PATH = Path(os.environ["SALVAGE_DB_PATH"])
_sync = (
    BlobStateSync(_STATE_PATH)
    if os.environ.get("BLOB_READ_WRITE_TOKEN") and os.environ.get("SALVAGE_BLOB_STATE", "1") != "0"
    else None
)
if _sync is not None:
    _sync.bootstrap()

from app.main import app as salvage_app
from fastapi import FastAPI

# Keep the OpenAPI docs on the mounted app (`/api/docs`); the bare parent app
# only exists to strip the /api prefix before the real FastAPI app sees it.
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.mount("/api", salvage_app)

_state_lock = asyncio.Lock()


@app.middleware("http")
async def sync_demo_state(request, call_next):
    """Pull the latest shared snapshot before a request and push after a write."""
    if _sync is None:
        return await call_next(request)
    async with _state_lock:
        await asyncio.to_thread(_sync.pull_if_changed, salvage_app)
        response = await call_next(request)
        if request.method not in {"GET", "HEAD", "OPTIONS"}:
            await asyncio.to_thread(_sync.push)
        return response
