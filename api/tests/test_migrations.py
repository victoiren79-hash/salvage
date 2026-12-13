"""Migrations must be atomic: a failure halfway leaves the database untouched.

The audit reproduced this the hard way. The connection runs in autocommit mode, so
`with connection:` (which `migrate` used) committed each DDL statement as it ran.
Migration 2 is `DROP COLUMN photo_key` then `ADD COLUMN photo_jpeg`; a failure
between them left the first applied and the version still at 1, and every later
start died on `no such column: photo_key` -- a deploy-time crash loop with no way
back except manual surgery on the file.

Every test here uses a real temporary SQLite database. Nothing is mocked: a mocked
`migrate` would not have caught the bug in the first place.
"""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest

from app import db


def _table_columns(connection: sqlite3.Connection, table: str) -> set[str]:
    return {row["name"] for row in connection.execute(f"PRAGMA table_info({table})").fetchall()}


def _version(connection: sqlite3.Connection) -> int:
    row = connection.execute("SELECT version FROM schema_version").fetchone()
    return int(row["version"])


def _at_version_one(path: Path) -> None:
    """A real version-1 database: migration 1 applied, migration 2 not."""
    connection = db.connect(path)
    with db.transaction(connection):
        connection.execute("CREATE TABLE schema_version (version INTEGER NOT NULL)")
        connection.execute("INSERT INTO schema_version (version) VALUES (0)")
        for statement in db._MIGRATIONS[0][1]:
            connection.execute(statement)
        connection.execute("UPDATE schema_version SET version = 1")
    connection.close()


class TestFreshAndForwardMigrations:
    def test_a_fresh_database_reaches_the_current_version(self, tmp_path):
        connection = db.connect(tmp_path / "fresh.db")
        db.migrate(connection)
        assert _version(connection) == db.SCHEMA_VERSION
        assert {"batches", "vendors", "events", "actions", "id_counters"} <= {
            row["name"] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")
        }
        connection.close()

    def test_version_one_migrates_all_the_way_to_current(self, tmp_path):
        """The real upgrade path: photo_key goes, photo_jpeg arrives, actions gain a quantity."""
        path = tmp_path / "v1.db"
        _at_version_one(path)

        connection = db.connect(path)
        assert "photo_key" in _table_columns(connection, "batches")
        db.migrate(connection)
        assert _version(connection) == db.SCHEMA_VERSION
        columns = _table_columns(connection, "batches")
        assert "photo_key" not in columns
        assert "photo_jpeg" in columns
        assert "qty_kg" in _table_columns(connection, "actions")
        connection.close()

    def test_a_version_two_database_is_brought_forward(self, tmp_path):
        """A database deployed during the previous release must not need a rebuild."""
        path = tmp_path / "v2only.db"
        _at_version_one(path)
        # Apply migrations 1 and 2 only, as the previous release did.
        connection = db.connect(path)
        with db.transaction(connection):
            for statement in db._MIGRATIONS[1][1]:
                connection.execute(statement)
            connection.execute("UPDATE schema_version SET version = 2")
        assert _version(connection) == 2
        connection.close()

        upgraded = db.connect(path)
        db.migrate(upgraded)
        assert _version(upgraded) == db.SCHEMA_VERSION
        assert "qty_kg" in _table_columns(upgraded, "actions")
        # The old actions keep NULL: their weight at the time was never recorded.
        upgraded.close()

    def test_a_completed_migration_is_not_run_again(self, tmp_path):
        """A second startup must not re-run migration 2 and fail on the dropped column."""
        path = tmp_path / "twice.db"
        first = db.connect(path)
        db.migrate(first)
        first.close()

        second = db.connect(path)
        db.migrate(second)  # "DROP COLUMN photo_key" again would be an error
        assert _version(second) == db.SCHEMA_VERSION
        second.close()

    def test_an_existing_version_two_database_is_left_intact(self, tmp_path):
        path = tmp_path / "v2.db"
        seed = db.connect(path)
        db.migrate(seed)
        seed.execute(
            "INSERT INTO vendors (vendor_id, name, token_hash, created_at) VALUES ('v_1', 'kept', 'h', '2026-12-13')"
        )
        seed.close()

        again = db.connect(path)
        db.migrate(again)
        assert _version(again) == db.SCHEMA_VERSION
        assert again.execute("SELECT name FROM vendors WHERE vendor_id = 'v_1'").fetchone()["name"] == "kept"
        again.close()


class TestAnAlreadyBrokenDatabaseIsRepaired:
    """Atomicity stops new damage; it must also cope with damage already on disk.

    A deployment running the *old* code could already have left a database with
    `photo_key` dropped, `photo_jpeg` absent and version still 1. Making migrations
    atomic does not undo that, and the naive fix would fail on the second-start
    attempt to drop a column that is already gone -- the same crash loop, one
    statement later. This class reproduces that exact state.
    """

    @staticmethod
    def _damaged(tmp_path) -> Path:
        """A database as the old code left it: mig 1 applied, mig 2 half done, v1."""
        path = tmp_path / "damaged.db"
        connection = db.connect(path)
        with db.transaction(connection):
            connection.execute("CREATE TABLE schema_version (version INTEGER NOT NULL)")
            connection.execute("INSERT INTO schema_version (version) VALUES (0)")
            for statement in db._MIGRATIONS[0][1]:
                connection.execute(statement)
            # Only migration 2's *first* statement ran, as an interrupted old run did.
            connection.execute(db._MIGRATIONS[1][1][0])
            connection.execute("UPDATE schema_version SET version = 1")
        connection.close()
        return path

    def test_the_damage_is_what_the_audit_described(self, tmp_path):
        path = self._damaged(tmp_path)
        connection = db.connect(path)
        columns = _table_columns(connection, "batches")
        assert "photo_key" not in columns, "the old code dropped it before failing"
        assert "photo_jpeg" not in columns, "and never added the replacement"
        assert _version(connection) == 1, "while the version still claimed 1"
        connection.close()

    def test_migrate_repairs_it_instead_of_crashing(self, tmp_path):
        path = self._damaged(tmp_path)
        connection = db.connect(path)
        db.migrate(connection)  # the old build raised OperationalError here
        assert _version(connection) == db.SCHEMA_VERSION
        assert "photo_jpeg" in _table_columns(connection, "batches")
        connection.close()

    def test_a_second_start_after_the_repair_is_a_no_op(self, tmp_path):
        path = self._damaged(tmp_path)
        first = db.connect(path)
        db.migrate(first)
        first.close()
        second = db.connect(path)
        db.migrate(second)
        assert _version(second) == db.SCHEMA_VERSION
        second.close()

    def test_existing_rows_survive_the_repair(self, tmp_path):
        """The repair must not lose data while fixing the schema."""
        path = self._damaged(tmp_path)
        connection = db.connect(path)
        connection.execute(
            "INSERT INTO vendors (vendor_id, name, token_hash, created_at) VALUES ('v_1', 'kept', 'h', '2026-12-13')"
        )
        connection.execute(
            "INSERT INTO batches (batch_id, vendor_id, qty_kg, mold_flag, created_on, source) "
            "VALUES ('b_001', 'v_1', 5, 0, '2026-12-13', 'manual')"
        )
        connection.close()

        repaired = db.connect(path)
        db.migrate(repaired)
        assert repaired.execute("SELECT name FROM vendors WHERE vendor_id='v_1'").fetchone()["name"] == "kept"
        assert repaired.execute("SELECT qty_kg FROM batches WHERE batch_id='b_001'").fetchone()["qty_kg"] == 5
        repaired.close()


class TestAFailedMigrationChangesNothing:
    """A migration that fails partway must leave the database exactly as it was.

    The failure is injected through the real statement list, not by patching
    sqlite3 (whose Connection type is immutable): the second statement of a
    migration raises, after a first statement that already changed the schema.
    That is what the audit saw happen for real between the two statements of
    migration 2.
    """

    @staticmethod
    def _interrupted(tmp_path, monkeypatch, *, fail_after: str):
        """Run `migrate` with migration 2 failing right after `fail_after` has run.

        Migration 2 is now the idempotent repair function rather than two entries in
        `_MIGRATIONS`, so the failure is injected by wrapping that function: it runs
        the real first statement, then raises, exactly as an interrupted old run did.
        The statements are not mocked; a real database is left in the real
        intermediate state.
        """
        path = tmp_path / "interrupted.db"
        _at_version_one(path)
        real_repair = db._repair_half_applied_migration_two

        def interrupted(connection):
            connection.execute(fail_after)  # the statement that did commit before the crash
            raise sqlite3.OperationalError("simulated crash after the first statement")

        monkeypatch.setattr(db, "_repair_half_applied_migration_two", interrupted)
        connection = db.connect(path)
        with pytest.raises(sqlite3.OperationalError):
            db.migrate(connection)
        connection.close()
        monkeypatch.setattr(db, "_repair_half_applied_migration_two", real_repair)
        return path

    def test_failing_after_the_first_statement_rolls_the_whole_migration_back(self, tmp_path, monkeypatch):
        """The audit's exact shape: DROP succeeds, ADD never runs, and the DROP is undone.

        With per-statement autocommit the drop survived and the database was
        unusable afterwards.
        """
        drop = db._MIGRATIONS[1][1][0]
        assert "DROP COLUMN photo_key" in drop
        path = self._interrupted(tmp_path, monkeypatch, fail_after=drop)

        check = db.connect(path)
        assert _version(check) == 1, "the version must not claim a migration that did not finish"
        columns = _table_columns(check, "batches")
        assert "photo_key" in columns, "the drop was not rolled back"
        assert "photo_jpeg" not in columns
        check.close()

    def test_retrying_after_a_failure_succeeds(self, tmp_path, monkeypatch):
        """Rollback is only half the story: the next start must be able to finish."""
        path = self._interrupted(tmp_path, monkeypatch, fail_after=db._MIGRATIONS[1][1][0])

        retry = db.connect(path)
        db.migrate(retry)  # must not fail on a half-applied schema
        assert _version(retry) == db.SCHEMA_VERSION
        assert "photo_jpeg" in _table_columns(retry, "batches")
        retry.close()

    def test_a_connection_is_not_left_inside_a_transaction(self, tmp_path, monkeypatch):
        """A rolled-back migration must not poison the connection for later use."""
        path = tmp_path / "state.db"
        _at_version_one(path)
        real_repair = db._repair_half_applied_migration_two

        def interrupted(connection):
            connection.execute("ALTER TABLE batches DROP COLUMN photo_key")
            raise sqlite3.OperationalError("simulated crash")

        monkeypatch.setattr(db, "_repair_half_applied_migration_two", interrupted)
        connection = db.connect(path)
        with pytest.raises(sqlite3.OperationalError):
            db.migrate(connection)
        monkeypatch.setattr(db, "_repair_half_applied_migration_two", real_repair)
        assert not connection.in_transaction
        assert connection.execute("SELECT version FROM schema_version").fetchone()["version"] == 1
        connection.close()
