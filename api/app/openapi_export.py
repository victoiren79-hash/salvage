"""Regenerate api/openapi.json from the app.

From the api/ directory:

    python -m app.openapi_export

The committed file is the contract the frontend's generated types are written
against. Regenerate it whenever routes or schemas change so those types cannot
silently drift from the real API.
"""

from __future__ import annotations

import json
from pathlib import Path

OPENAPI_PATH = Path(__file__).resolve().parents[1] / "openapi.json"


def render_openapi() -> str:
    from .main import create_app

    return json.dumps(create_app().openapi(), indent=2, ensure_ascii=False, sort_keys=True) + "\n"


if __name__ == "__main__":
    with OPENAPI_PATH.open("w", encoding="utf-8", newline="\n") as handle:
        handle.write(render_openapi())
    print(f"wrote {OPENAPI_PATH}")
