"""Optional shared SQLite state for the Vercel demo.

Vercel Functions have an ephemeral filesystem: a cold instance starts with an
empty ``/tmp``. The hosted demo keeps the stall usable across instances by
backing the SQLite database with a private Vercel Blob object:

* on a cold start the latest snapshot is downloaded before the FastAPI app is
  created;
* before each request the wrapper checks the blob's ETag and pulls a newer
  snapshot if another instance wrote one;
* after every mutating request a consistent SQLite backup (WAL included) is
  uploaded back.

This is a demo-sized bridge, not a multi-writer database: the web app already
documents that the public starter stall is shared, and demo traffic is low. The
real deployment path for private stalls is the account API with a normal SQLite
volume.
"""

from __future__ import annotations

import contextlib
import os
import sqlite3
import tempfile
from pathlib import Path
from typing import Any

BLOB_PATHNAME = "salvage-state.sqlite"
SQLITE_HEADER = b"SQLite format 3\x00"


class BlobStateSync:
    """Snapshot a SQLite file to one private Blob object and back."""

    def __init__(self, database_path: Path, blob_pathname: str = BLOB_PATHNAME) -> None:
        self.path = database_path
        self.blob_pathname = blob_pathname
        self.etag: str | None = None
        # A read-write token identifies its own store. If Vercel also injects an
        # OIDC token without BLOB_STORE_ID, drop it so the SDK does not try to
        # pair an incomplete OIDC credential set.
        if os.environ.get("BLOB_READ_WRITE_TOKEN") and not os.environ.get("BLOB_STORE_ID"):
            os.environ.pop("VERCEL_OIDC_TOKEN", None)

    @staticmethod
    def _blob() -> Any:
        from vercel.blob import sync as blob

        return blob

    def bootstrap(self) -> None:
        """Called once at cold start, before the FastAPI app opens the database."""
        try:
            blob = self._blob()
            head = blob.head_blob(self.blob_pathname)
            body = blob.get_blob(self.blob_pathname, access="private").body
            if not body.startswith(SQLITE_HEADER):
                return
            self._replace_file(body, close_anchor=None)
            self.etag = head.etag
            print(f"[salvage-state] restored {len(body)} bytes from Blob", flush=True)
        except FileNotFoundError:
            # First run: no snapshot yet; the app creates and migrates an empty DB.
            pass
        except Exception as error:  # noqa: BLE001 - the demo should still boot without sync
            print(f"[salvage-state] bootstrap skipped: {type(error).__name__}: {error}", flush=True)

    def pull_if_changed(self, app: Any) -> None:
        """Refresh the local DB when another function instance wrote a newer snapshot."""
        try:
            blob = self._blob()
            try:
                head = blob.head_blob(self.blob_pathname)
            except FileNotFoundError:
                return
            if self.etag is not None and head.etag == self.etag:
                return
            body = blob.get_blob(self.blob_pathname, access="private").body
            if not body.startswith(SQLITE_HEADER):
                return
            self._replace_file(body, close_anchor=getattr(app, "state", None).anchor if app else None)
            if app is not None:
                app.state.anchor = sqlite3.connect(
                    str(self.path), timeout=15.0, isolation_level=None, check_same_thread=False
                )
            self.etag = head.etag
            print(f"[salvage-state] pulled {len(body)} bytes from Blob", flush=True)
        except Exception as error:  # noqa: BLE001
            print(f"[salvage-state] pull skipped: {type(error).__name__}: {error}", flush=True)

    def push(self) -> None:
        """Upload a consistent snapshot after a mutating request."""
        snapshot: Path | None = None
        source: sqlite3.Connection | None = None
        target: sqlite3.Connection | None = None
        try:
            if not self.path.exists():
                return
            handle, name = tempfile.mkstemp(prefix="salvage-sync-", suffix=".sqlite", dir=str(self.path.parent))
            os.close(handle)
            snapshot = Path(name)
            source = sqlite3.connect(str(self.path), timeout=15.0, isolation_level=None)
            target = sqlite3.connect(str(snapshot), isolation_level=None)
            # SQLite's backup API copies committed rows from WAL too, so the
            # snapshot is complete even while the app keeps its connection open.
            source.backup(target)
            target.close()
            target = None
            source.close()
            source = None
            body = snapshot.read_bytes()
            result = self._blob().put_blob(
                self.blob_pathname,
                body,
                access="private",
                allow_overwrite=True,
                content_type="application/vnd.sqlite3",
                cache_control_max_age=0,
            )
            self.etag = result.etag
        except Exception as error:  # noqa: BLE001
            print(f"[salvage-state] push skipped: {type(error).__name__}: {error}", flush=True)
        finally:
            for connection in (target, source):
                if connection is not None:
                    with contextlib.suppress(Exception):
                        connection.close()
            if snapshot is not None:
                with contextlib.suppress(OSError):
                    snapshot.unlink(missing_ok=True)

    def _replace_file(self, body: bytes, close_anchor: sqlite3.Connection | None) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temp_path = self.path.with_name(f".{self.path.name}.pull")
        temp_path.write_bytes(body)
        if close_anchor is not None:
            with contextlib.suppress(Exception):
                close_anchor.close()
        os.replace(temp_path, self.path)
        for suffix in ("-wal", "-shm"):
            with contextlib.suppress(OSError):
                Path(str(self.path) + suffix).unlink(missing_ok=True)
