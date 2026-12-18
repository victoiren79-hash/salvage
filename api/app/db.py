"""SQLite storage: schema, migrations, and connection handling.

The audit found the store was a Python dict: restarting the API lost every batch
and every recorded action, and a second worker saw a different set of records.
This module replaces that with a file-backed database, using only the standard
library's `sqlite3` (no new dependency).

Three things it is careful about:

* **Durability.** WAL journalling and `synchronous=FULL` mean a committed write
  survives a restart, and a reader never sees a half-written transaction.
* **Concurrency.** One connection per request, with a busy timeout, so two
  simultaneous writers queue instead of failing. The single-writer lock SQLite
  takes is what makes the id allocator safe now that it is in the database.
* **Migrations.** `schema_version` records what has been applied, and each step
  runs in its own transaction. A database from an older build is brought forward
  rather than read as if it were current, and an unknown newer version is refused
  instead of being silently misread.
"""

from __future__ import annotations

import os
import sqlite3
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

SCHEMA_VERSION = 9
"""Bumped whenever a migration is added to `_MIGRATIONS`."""

DEFAULT_DATA_DIR = Path(__file__).resolve().parents[2] / "data"


def data_dir() -> Path:
    return Path(os.environ.get("SALVAGE_DATA_DIR", DEFAULT_DATA_DIR))


def database_path() -> Path:
    """The SQLite file, or `:memory:` when the caller asked for no persistence.

    `SALVAGE_DB_PATH=:memory:` is what the tests use by default: each app gets a
    fresh schema and nothing touches the developer's data directory.
    """
    explicit = os.environ.get("SALVAGE_DB_PATH")
    if explicit:
        return Path(explicit)
    return data_dir() / "salvage.db"


# Each migration is (version, [statements]). Applied in order, in one transaction each.
_MIGRATIONS: list[tuple[int, list[str]]] = [
    (
        1,
        [
            """
            CREATE TABLE vendors (
                vendor_id   TEXT PRIMARY KEY,
                name        TEXT NOT NULL,
                token_hash  TEXT NOT NULL UNIQUE,
                created_at  TEXT NOT NULL
            )
            """,
            """
            CREATE TABLE batches (
                batch_id        TEXT NOT NULL,
                vendor_id       TEXT NOT NULL REFERENCES vendors(vendor_id) ON DELETE CASCADE,
                qty_kg          REAL NOT NULL CHECK (qty_kg > 0),
                mold_flag       INTEGER NOT NULL,
                photo_key       TEXT,
                created_on      TEXT NOT NULL,
                source          TEXT NOT NULL CHECK (source IN ('ai_scan', 'manual')),
                confirmed_stage TEXT,
                confirmed_at    TEXT,
                stage_probs     TEXT,
                ai_stage        TEXT,
                ai_confidence   REAL,
                needs_human_check INTEGER,
                handled_at      TEXT,
                handled_strategy TEXT,
                is_demo         INTEGER NOT NULL DEFAULT 0,
                removed         INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (vendor_id, batch_id)
            )
            """,
            "CREATE INDEX batches_by_vendor ON batches(vendor_id, removed)",
            """
            CREATE TABLE events (
                id        INTEGER PRIMARY KEY AUTOINCREMENT,
                vendor_id TEXT NOT NULL,
                batch_id  TEXT NOT NULL,
                at        TEXT NOT NULL,
                kind      TEXT NOT NULL,
                detail    TEXT NOT NULL,
                FOREIGN KEY (vendor_id, batch_id) REFERENCES batches(vendor_id, batch_id) ON DELETE CASCADE
            )
            """,
            "CREATE INDEX events_by_batch ON events(vendor_id, batch_id, id)",
            """
            CREATE TABLE actions (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                batch_id    TEXT NOT NULL,
                vendor_id   TEXT NOT NULL,
                strategy    TEXT NOT NULL,
                label       TEXT,
                net_value   REAL,
                handled_at  TEXT NOT NULL,
                assumptions TEXT NOT NULL,
                what_if     INTEGER NOT NULL DEFAULT 0,
                reversed    INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY (vendor_id, batch_id) REFERENCES batches(vendor_id, batch_id) ON DELETE CASCADE
            )
            """,
            "CREATE INDEX actions_by_vendor ON actions(vendor_id, reversed)",
            """
            CREATE TABLE id_counters (
                vendor_id   TEXT PRIMARY KEY,
                next_number INTEGER NOT NULL
            )
            """,
        ],
    ),
    (
        2,
        # A batch can now carry the thumbnail the vendor photographed. It lives in
        # the row, not on the filesystem, so ownership, deletion and backup stay one
        # operation: there is no separate file that can outlive its batch or be
        # fetched by guessing a path.
        #
        # `photo_key` from v1 was always NULL (the store dropped the upload), so no
        # data is lost by dropping it.
        [
            "ALTER TABLE batches DROP COLUMN photo_key",
            "ALTER TABLE batches ADD COLUMN photo_jpeg BLOB",
        ],
    ),
    (
        3,
        # The kilograms an action was recorded against.
        #
        # Impact used to sum `kg_handled` from each batch's *current* quantity while
        # the money came from the action. Correct a handled batch and the two
        # disagreed: 40 kg handled at 13 060 RWF, corrected to 10 kg, showed "10 kg
        # handled, 13 060 RWF". Each figure was defensible alone and the pair was
        # nonsense. An action now carries the quantity it was valued at, and a later
        # correction changes neither.
        #
        # NULL for rows written before this migration. Those actions cannot be
        # repaired honestly -- the quantity at the time was not recorded -- so they
        # stay NULL and the Impact totals say how many they are instead of silently
        # counting today's weight.
        ["ALTER TABLE actions ADD COLUMN qty_kg REAL"],
    ),
    (
        4,
        # The vendor's own selling price, and the price each action was valued at.
        #
        # Until now every vendor's produce was valued at `config/prices.json`:
        # 1 000 RWF/kg, labelled example data. A recommendation built on a price the
        # vendor does not charge is not advice about their business. A batch now
        # carries `sale_price_rwf_per_kg`, entered when the batch is added and
        # editable afterwards, and the engine is given it as `normal_price`.
        #
        # Two columns, because they answer different questions:
        #
        # * `batches.sale_price_rwf_per_kg` is nullable on purpose. NULL means "the
        #   vendor has not named a price for this batch", and the API falls back to
        #   the configured example price *and says so*. Defaulting to the example
        #   would make an assumption indistinguishable from a vendor's figure.
        # * `actions.sale_price_rwf_per_kg` is the price the action was valued at,
        #   copied at the moment of the action. Editing the batch price afterwards
        #   must not restate history: the vendor was shown a figure computed at this
        #   price and recorded it.
        #
        # A vendor's default price lives on the vendor row so a returning vendor does
        # not retype it for every batch. NULL there means no default, and a new batch
        # then asks.
        [
            "ALTER TABLE vendors ADD COLUMN default_sale_price_rwf_per_kg REAL",
            "ALTER TABLE batches ADD COLUMN sale_price_rwf_per_kg REAL",
            "ALTER TABLE actions ADD COLUMN sale_price_rwf_per_kg REAL",
        ],
    ),
    (
        5,
        # The vendor's display currency, and the rate each action was recorded under.
        #
        # **Currency is a display preference, not a storage unit.** Every money column
        # in this database -- batch prices, action values, default prices -- stays in
        # RWF, which is the unit the engine and the config files work in. A vendor who
        # chooses USD gets every figure *converted for display*, from one dated rate
        # in `config/currency.json`. Storing a USD figure would make the data depend on
        # the rate of the day it was written and make two rows incomparable.
        #
        # `vendors.currency` is therefore a preference with a database-level check, and
        # the default is RWF: every vendor created before this migration is an RWF
        # vendor, which is what the app showed them.
        #
        # `actions.exchange_rate` is the rate in force when the action was recorded, so
        # a historical USD figure can be reproduced exactly even after the rate file is
        # updated. NULL means the action predates currency choice; those are shown in
        # RWF only, which is the unit they were computed and stored in.
        [
            "ALTER TABLE vendors ADD COLUMN currency TEXT NOT NULL DEFAULT 'RWF' "
            "CHECK (currency IN ('RWF', 'USD'))",
            "ALTER TABLE actions ADD COLUMN exchange_rate REAL",
        ],
    ),
    (
        6,
        # A sign-in credential, and sessions that can be ended.
        #
        # The audit's finding was that the first screen exposed a "use an existing
        # token" box: a developer escape hatch in a vendor's face, duplicating account
        # creation. The deeper problem was that there was nothing to sign *in* with --
        # registration was the only path, a lost token meant a lost stall, and "sign
        # out" only deleted the local copy while the credential stayed valid forever.
        #
        # So two things arrive together:
        #
        # * `vendors.password_hash` -- a PBKDF2-HMAC-SHA256 hash with a per-vendor
        #   salt, iterated to make an offline guess expensive. Nullable on purpose:
        #   every vendor created before this migration has no password, and their
        #   existing token keeps working. They can set one from the account sheet, and
        #   that is the only way an existing stall gains a password (nobody can set one
        #   for them, because that would be account takeover).
        # * `sessions` -- one row per signed-in device, holding the token's hash, so a
        #   session can be **revoked** on sign-out. The old design kept a single token
        #   hash on the vendor row and could not revoke anything without disabling the
        #   account.
        #
        # The legacy `vendors.token_hash` is kept and still accepted, so a token issued
        # before this migration does not stop working. `auth.current_vendor` checks the
        # sessions table first and falls back to that column.
        [
            "ALTER TABLE vendors ADD COLUMN password_hash TEXT",
            """
            CREATE TABLE sessions (
                token_hash TEXT PRIMARY KEY,
                vendor_id  TEXT NOT NULL REFERENCES vendors(vendor_id) ON DELETE CASCADE,
                created_at TEXT NOT NULL,
                last_seen  TEXT NOT NULL,
                revoked_at TEXT
            )
            """,
            "CREATE INDEX sessions_by_vendor ON sessions(vendor_id, revoked_at)",
        ],
    ),
    (
        7,
        # What waiting one more day was expected to cost on this batch at the moment
        # the vendor acted. Impact reports "estimated value lost through waiting" for
        # the stall, and that figure must not be recomputed later: the batch is
        # handled, its price may have been corrected since, and its age moves on. It
        # is copied inside the same transaction as the action, like `qty_kg` and
        # `sale_price_rwf_per_kg`.
        #
        # Null on an action recorded before this column existed: the number was never
        # stored, and computing one from today's batch would be a guess presented as a
        # record. Impact counts those actions separately rather than adding them in.
        [
            "ALTER TABLE actions ADD COLUMN loss_if_wait_1d_rwf REAL",
        ],
    ),
    (
        8,
        # The stall used to open with three sample batches already in it. A new
        # visitor saw produce they had never added and could not tell whether it was
        # theirs. The app now starts empty; the sample photograph is a "Try a sample"
        # action on Scan, and sample batches are written only when explicitly loaded.
        #
        # Existing databases still hold the old seed rows. Remove those once, here,
        # rather than deleting them on every start: a vendor who explicitly loads the
        # tour afterwards keeps it until they remove it. Actions and events cascade
        # with their batch.
        [
            "DELETE FROM batches WHERE is_demo = 1",
        ],
    ),
    (
        9,
        # Which produce the photo check recognised: tomato, apple, banana,
        # strawberry or avocado. Null for batches written before the recogniser
        # existed and for manual entries; the screens fall back to generic
        # "produce" rather than guessing.
        [
            "ALTER TABLE batches ADD COLUMN produce TEXT",
        ],
    ),
]


def _current_version(connection: sqlite3.Connection) -> int:
    row = connection.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_version'").fetchone()
    if row is None:
        return 0
    found = connection.execute("SELECT version FROM schema_version").fetchone()
    return int(found["version"]) if found else 0


def _columns(connection: sqlite3.Connection, table: str) -> set[str]:
    return {row[1] for row in connection.execute(f"PRAGMA table_info({table})").fetchall()}


def _repair_half_applied_migration_two(connection: sqlite3.Connection) -> None:
    """Finish migration 2 on a database the *old* code left broken.

    Atomicity stops new damage; it cannot undo damage already on disk. A database
    that ran the old `migrate` and was interrupted between migration 2's two
    statements has `photo_key` gone, `photo_jpeg` absent and version still 1, and
    the fixed `migrate` would then fail on `DROP COLUMN photo_key` -- the same
    crash loop, just one statement later. Tested with a real database: without this,
    the repair script exits non-zero.

    So the steps are made idempotent before they run. This is a targeted repair for
    one shipped migration, not a general migration framework: both statements are
    already conditional on what the table actually contains, and a database that
    never saw the bug takes exactly the path it did before.
    """
    columns = _columns(connection, "batches")
    if "photo_jpeg" in columns:
        return  # already applied; nothing to repair
    if "photo_key" in columns:
        connection.execute("ALTER TABLE batches DROP COLUMN photo_key")
    connection.execute("ALTER TABLE batches ADD COLUMN photo_jpeg BLOB")
    connection.execute("UPDATE schema_version SET version = 2")


def migrate(connection: sqlite3.Connection) -> None:
    """Bring the database to `SCHEMA_VERSION`, or refuse a version it does not know.

    Each migration is one transaction: every statement in it, **including** the
    version bump, commits together or not at all.

    This is not decoration. The connection runs in autocommit mode
    (`isolation_level=None`), so `with connection:` commits each statement as it
    runs and provides no atomicity. Migration 2 is two statements; a failure
    between them (a crash, a full disk, a killed container) left `photo_key`
    dropped and `photo_jpeg` unadded while the version still said 1, and every
    later start then died on `no such column: photo_key`. `transaction()` issues
    an explicit `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK`, which SQLite treats
    as atomic for DDL.

    A database the old code already broke is repaired rather than refused; see
    `_repair_half_applied_migration_two`.
    """
    connection.row_factory = sqlite3.Row
    version = _current_version(connection)
    if version > SCHEMA_VERSION:
        raise RuntimeError(
            f"database schema is version {version}, newer than this build's {SCHEMA_VERSION}; "
            "run the matching application version"
        )
    if version == 0:
        with transaction(connection):
            connection.execute("CREATE TABLE schema_version (version INTEGER NOT NULL)")
            connection.execute("INSERT INTO schema_version (version) VALUES (0)")
        version = 0

    for target, statements in _MIGRATIONS:
        if target <= version:
            continue
        if target == 2:
            # Idempotent, so a half-applied migration 2 from the old build is
            # finished instead of crashing on the already-dropped column.
            with transaction(connection):
                _repair_half_applied_migration_two(connection)
            version = 2
            continue
        # The version bump is the last statement in the same transaction, so a
        # database can never claim a migration it only partly applied.
        with transaction(connection):
            for statement in statements:
                connection.execute(statement)
            connection.execute("UPDATE schema_version SET version = ?", (target,))
        version = target


def in_memory_uri() -> str:
    """A fresh shared-cache in-memory database name.

    Unique per app, because a fixed name would make two apps in one process share
    a database: rows would leak between them, and a second `create_app()` would
    see the first one's vendors.
    """
    return f"file:salvage-{uuid.uuid4().hex}?mode=memory&cache=shared"


def connect(path: Path | None = None, *, uri: str | None = None) -> sqlite3.Connection:
    """A configured connection.

    `:memory:` becomes a real URI (`file:...?mode=memory&cache=shared`) rather than
    the bare string, because a plain `:memory:` database belongs to one connection:
    each request's fresh connection would see an empty schema. The shared-cache form
    gives every connection to *this app* the same in-process database, which never
    touches disk.

    `check_same_thread=False` because FastAPI runs sync handlers in a worker
    threadpool. That is only safe because every write goes through `transaction()`,
    which takes SQLite's write lock, and each request has its own connection.
    """
    target = path or database_path()
    if uri is not None or str(target) == ":memory:":
        connection = sqlite3.connect(
            uri or in_memory_uri(), uri=True, timeout=15.0, isolation_level=None, check_same_thread=False
        )
    else:
        target.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(
            str(target), timeout=15.0, isolation_level=None, check_same_thread=False
        )
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    if str(target) != ":memory:" and uri is None:
        # WAL lets a reader run while a writer commits; FULL makes a commit durable.
        connection.execute("PRAGMA journal_mode = WAL")
        connection.execute("PRAGMA synchronous = FULL")
    connection.execute("PRAGMA busy_timeout = 15000")
    return connection


def open_for_request(path: str | Path, *, uri: str | None = None) -> sqlite3.Connection:
    """A connection for one request, closed by the caller.

    A pooled connection would be reused across threads; a fresh one per request is
    cheap for SQLite (microseconds) and cannot leak a half-finished transaction
    into the next request. `uri` carries the app's in-memory database name, so
    every request to a test app reaches the same in-process schema.
    """
    return connect(Path(path), uri=uri)


def is_reachable(path: str | Path, *, uri: str | None = None) -> bool:
    """Whether the database can actually answer a query right now.

    Opening a connection is not enough: SQLite connects lazily, so a missing or
    corrupt file only fails when a statement runs. This reads one row from the
    schema table, which is the smallest query that proves the file is a database
    this build understands.
    """
    try:
        connection = connect(Path(path), uri=uri)
    except sqlite3.Error:
        return False
    try:
        row = connection.execute("SELECT version FROM schema_version").fetchone()
        return row is not None
    except sqlite3.Error:
        return False
    finally:
        connection.close()


@contextmanager
def transaction(connection: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """Run a group of statements atomically, and re-entrantly.

    Explicit `BEGIN IMMEDIATE` takes the write lock up front, so a transaction that
    is going to write fails on contention at the start rather than partway through.

    Re-entrant because one repository function may call another: SQLite has no
    nested transactions, so an inner block joins the outer one, the outermost
    commit is the only commit, and an exception anywhere rolls all of it back.
    """
    if connection.in_transaction:
        yield connection
        return
    connection.execute("BEGIN IMMEDIATE")
    try:
        yield connection
    except BaseException:
        connection.execute("ROLLBACK")
        raise
    else:
        connection.execute("COMMIT")
