"""A storage failure must never look like an empty inventory.

The audit's data-integrity finding: the store was a dict in memory, so a restart
(or any failure) presented a vendor with no stock and no explanation. "You have
nothing" and "I could not read your records" are completely different messages, and
the whole point of moving to SQLite is that the app can tell them apart.

These tests break the database on purpose and assert the app says so.
"""

from __future__ import annotations

import sqlite3

import pytest
from fastapi.testclient import TestClient

from app import db
from app.main import create_app


def code(response) -> str:
    return response.json()["detail"]["code"]


class TestReadinessReporting:
    def test_health_says_storage_is_ready_when_it_is(self, raw_client):
        body = raw_client.get("/health").json()
        assert body["storage_ready"] is True

    def test_health_says_not_ready_for_a_database_that_cannot_answer(self, monkeypatch, tmp_path):
        """A file that is not a database at all must be reported, not assumed fine."""
        broken = tmp_path / "broken.db"
        broken.write_bytes(b"this is not a sqlite database, not even close" * 40)

        # Creating the app migrates, which fails loudly. The point of this test is
        # the *readiness probe*, so check it directly.
        assert db.is_reachable(broken) is False

    def test_health_reports_not_ready_when_the_storage_is_gone(self, monkeypatch, tmp_path):
        """The live probe: the process is up, the storage is not."""
        monkeypatch.setenv("SALVAGE_DB_PATH", str(tmp_path / "salvage.db"))
        app = create_app()
        client = TestClient(app)
        assert client.get("/health").json()["storage_ready"] is True

        app.state.db_path = tmp_path  # a directory cannot be a database
        assert client.get("/health").json()["storage_ready"] is False

    def test_is_reachable_on_a_missing_file_is_false(self, tmp_path):
        """`connect` is lazy: it would succeed and fail only at the first query."""
        assert db.is_reachable(tmp_path / "does-not-exist" / "salvage.db") is False

    def test_is_reachable_on_a_real_database_is_true(self, tmp_path):
        path = tmp_path / "ok.db"
        connection = db.connect(path)
        db.migrate(connection)
        connection.close()
        assert db.is_reachable(path) is True


class TestAStorageFailureIsAnErrorNotAnEmptyList:
    def test_listing_stock_with_unreachable_storage_is_503_not_an_empty_list(
        self, monkeypatch, tmp_path
    ):
        """The audit finding: a failed read used to be indistinguishable from no stock.

        The failure reproduced here is the one a deploy actually sees: the database
        path stops being usable (a volume that went away, a read-only mount, a path
        that is now a directory). Deleting the live file does not work on Windows
        while the app holds it open, and overwriting it under WAL does not break
        reads -- so the path is redirected instead, which fails the same way all of
        those would.
        """
        monkeypatch.setenv("SALVAGE_DB_PATH", str(tmp_path / "salvage.db"))
        app = create_app()
        client = TestClient(app)
        token = client.post("/vendors", json={"name": "A stall", "password": "test-password"}).json()["token"]
        client.headers.update({"Authorization": f"Bearer {token}"})

        app.state.db_path = tmp_path  # a directory cannot be opened as a database

        response = client.get("/batches")
        assert response.status_code == 503, "a storage failure must not be a 200 with []"
        assert code(response) == "storage_unavailable"
        assert "empty inventory" in response.json()["detail"]["message"]

    def test_the_message_does_not_leak_the_file_path(self, monkeypatch, tmp_path):
        monkeypatch.setenv("SALVAGE_DB_PATH", str(tmp_path / "salvage.db"))
        app = create_app()
        client = TestClient(app)
        token = client.post("/vendors", json={"name": "A stall", "password": "test-password"}).json()["token"]
        client.headers.update({"Authorization": f"Bearer {token}"})

        app.state.db_path = tmp_path
        message = client.get("/batches").json()["detail"]["message"]
        assert str(tmp_path) not in message
        assert "sqlite" not in message.lower()


class TestTheDatabaseCannotBeATimeBomb:
    def test_a_database_from_a_newer_build_is_refused_at_startup(self, tmp_path):
        """Silently misreading a newer schema would corrupt records; refuse instead."""
        path = tmp_path / "future.db"
        connection = db.connect(path)
        db.migrate(connection)
        connection.execute("UPDATE schema_version SET version = ?", (db.SCHEMA_VERSION + 5,))
        connection.close()

        with pytest.raises(RuntimeError, match="newer than this build"):
            create_app(database=path)

    def test_migrate_is_idempotent(self, tmp_path):
        """Two starts on one file must not re-run a migration."""
        path = tmp_path / "twice.db"
        first = db.connect(path)
        db.migrate(first)
        first.close()
        second = db.connect(path)
        db.migrate(second)  # must not raise "table already exists"
        row = second.execute("SELECT version FROM schema_version").fetchone()
        second.close()
        assert row["version"] == db.SCHEMA_VERSION

    def test_a_foreign_key_violation_is_refused_by_the_database(self, tmp_path):
        """The schema enforces ownership, not just the code."""
        path = tmp_path / "fk.db"
        connection = db.connect(path)
        db.migrate(connection)
        with pytest.raises(sqlite3.IntegrityError):
            connection.execute(
                "INSERT INTO batches (batch_id, vendor_id, qty_kg, mold_flag, created_on, source) "
                "VALUES ('b_001', 'v_nobody', 5, 0, '2026-12-12', 'manual')"
            )
        connection.close()
