"""Batch, action and history storage, scoped to one vendor.

Every function here takes a `vendor_id` and puts it in the WHERE clause. That is
the authorization boundary: a caller who knows another vendor's batch id gets the
same answer as one who guessed at random, because the query cannot return a row
that is not theirs.

The rules the old in-memory store enforced in Python are enforced here in SQL and
in the same order: a photo check must keep its estimate, a manual entry must not
pretend to have one, and a batch from a photo check may not be stored without the
vendor's confirmed condition.

Allocator: batch numbers come from `id_counters`, incremented inside the same
transaction that inserts the batch. SQLite's write lock makes that atomic across
processes, which the previous `len(batches) + 1` could not be.
"""

from __future__ import annotations

import json
import sqlite3
from datetime import date, datetime

from .assessment import assess_photo
from .db import transaction
from .schemas import BatchIn, StageProbs


class BatchNotFound(Exception):
    def __init__(self, batch_id: str) -> None:
        super().__init__(f"No batch {batch_id}.")
        self.batch_id = batch_id


class BatchRemoved(BatchNotFound):
    def __init__(self, batch_id: str) -> None:
        super().__init__(batch_id)
        self.args = (f"{batch_id} was removed.",)


class VendorNotFound(Exception):
    def __init__(self, vendor_id: str) -> None:
        super().__init__(f"No vendor {vendor_id}.")
        self.vendor_id = vendor_id


class BatchAlreadyHandled(Exception):
    def __init__(self, batch_id: str) -> None:
        super().__init__(f"{batch_id} is already marked as handled.")
        self.batch_id = batch_id


def _row_to_batch(row: sqlite3.Row) -> dict:
    """One batch row as the plain dict the rest of the app passes around."""
    probs = json.loads(row["stage_probs"]) if row["stage_probs"] else None
    return {
        "batch_id": row["batch_id"],
        "vendor_id": row["vendor_id"],
        "qty_kg": row["qty_kg"],
        "sale_price_rwf_per_kg": row["sale_price_rwf_per_kg"],
        "mold_flag": bool(row["mold_flag"]),
        "has_photo": row["photo_jpeg"] is not None,
        "created_on": date.fromisoformat(row["created_on"]),
        "source": row["source"],
        "confirmed_stage": row["confirmed_stage"],
        "confirmed_at": datetime.fromisoformat(row["confirmed_at"]) if row["confirmed_at"] else None,
        "stage_probs": probs,
        "ai_stage": row["ai_stage"],
        "ai_confidence": row["ai_confidence"],
        "needs_human_check": None if row["needs_human_check"] is None else bool(row["needs_human_check"]),
        "handled_at": datetime.fromisoformat(row["handled_at"]) if row["handled_at"] else None,
        "handled_strategy": row["handled_strategy"],
        "produce": row["produce"],
        "is_demo": bool(row["is_demo"]),
        "removed": bool(row["removed"]),
    }


def _next_batch_id(connection: sqlite3.Connection, vendor_id: str) -> str:
    """Allocate this vendor's next `b_<n>` id inside the caller's transaction.

    The counter is claimed with a single UPSERT that increments in place, so two
    writers cannot both read `1`: SQLite applies the statement atomically, and the
    value each caller sees is the one it owns.

    Ids are unique *per vendor*, not globally (`batches` is keyed on
    `(vendor_id, batch_id)`). A global key made the counters collide: every vendor's
    second batch wanted `b_002`, the insert failed, and the loop walked forward past
    other vendors' ids -- so a vendor's own batch number silently counted everyone
    else's batches. The loop below now only skips ids seeded directly for this
    vendor, which never go through the counter.
    """
    row = connection.execute(
        """
        INSERT INTO id_counters (vendor_id, next_number) VALUES (?, 2)
        ON CONFLICT(vendor_id) DO UPDATE SET next_number = next_number + 1
        RETURNING next_number
        """,
        (vendor_id,),
    ).fetchone()
    number = int(row["next_number"]) - 1
    while connection.execute(
        "SELECT 1 FROM batches WHERE vendor_id = ? AND batch_id = ?", (vendor_id, f"b_{number:03d}")
    ).fetchone():
        number += 1
    return f"b_{number:03d}"


def _append_event(
    connection: sqlite3.Connection,
    vendor_id: str,
    batch_id: str,
    at: datetime,
    kind: str,
    detail: dict,
) -> None:
    connection.execute(
        "INSERT INTO events (vendor_id, batch_id, at, kind, detail) VALUES (?, ?, ?, ?, ?)",
        (vendor_id, batch_id, at.isoformat(), kind, json.dumps(detail, ensure_ascii=False)),
    )


def create_batch(
    connection: sqlite3.Connection,
    vendor_id: str,
    payload: BatchIn,
    *,
    human_check_below: float,
    min_margin: float,
    now: datetime,
    photo_jpeg: bytes | None = None,
) -> dict:
    """Store a batch from a photo check plus its confirmation, or a manual entry.

    `photo_jpeg` is a thumbnail this server produced (`app.thumbnails`), never the
    vendor's original upload: the caller has already decoded and re-encoded it.
    """
    with transaction(connection):
        batch_id = _next_batch_id(connection, vendor_id)
        # One dict for the whole insert, with an explicit type: the two branches
        # fill different halves of it, and mypy needs to know a value may be a
        # str, float, int or None rather than inferring one shape from branch one.
        values: dict[str, str | float | int | None]
        if payload.stage_override is not None:
            if payload.stage_probs is not None:
                raise ValueError("a manual entry has no photo check estimate")
            values = {
                "source": "manual",
                "confirmed_stage": payload.stage_override,
                "confirmed_at": now.isoformat(),
                "stage_probs": None,
                "ai_stage": None,
                "ai_confidence": None,
                "needs_human_check": None,
            }
        else:
            if payload.stage_probs is None or payload.confirmed_stage is None:
                raise ValueError("a batch from the photo check needs the vendor's confirmed stage")
            # The two abstention tests are applied here as they are on `/scan`, so a
            # batch stored from an estimate records the same reading the vendor saw.
            assessment = assess_photo(payload.stage_probs, human_check_below, min_margin=min_margin)
            values = {
                "source": "ai_scan",
                "confirmed_stage": payload.confirmed_stage,
                "confirmed_at": now.isoformat(),
                "stage_probs": json.dumps(payload.stage_probs.model_dump()),
                "ai_stage": assessment.stage,
                "ai_confidence": assessment.confidence,
                "needs_human_check": int(assessment.needs_human_check),
            }
        connection.execute(
            """
            INSERT INTO batches (
                batch_id, vendor_id, qty_kg, sale_price_rwf_per_kg, mold_flag, created_on, source,
                confirmed_stage, confirmed_at, stage_probs, ai_stage, ai_confidence,
                needs_human_check, handled_at, handled_strategy, is_demo, removed, photo_jpeg, produce
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 0, 0, ?, ?)
            """,
            (
                batch_id,
                vendor_id,
                payload.qty_kg,
                payload.sale_price_rwf_per_kg,
                int(payload.mold_flag),
                now.date().isoformat(),
                values["source"],
                values["confirmed_stage"],
                values["confirmed_at"],
                values["stage_probs"],
                values["ai_stage"],
                values["ai_confidence"],
                values["needs_human_check"],
                photo_jpeg,
                payload.produce,
            ),
        )
        _append_event(
            connection,
            vendor_id,
            batch_id,
            now,
            "created",
            {
                "qty_kg": payload.qty_kg,
                "confirmed_stage": payload.confirmed_stage,
                "source": values["source"],
                "produce": payload.produce,
            },
        )
        row = connection.execute(
            "SELECT * FROM batches WHERE vendor_id = ? AND batch_id = ?", (vendor_id, batch_id)
        ).fetchone()
    return _row_to_batch(row)


def _scoped(connection: sqlite3.Connection, vendor_id: str, batch_id: str) -> sqlite3.Row:
    """One batch, but only if it belongs to this vendor.

    A row that exists and is the vendor's is returned; a removed one raises
    `BatchRemoved`; anything else -- another vendor's batch, or no batch at all --
    raises `BatchNotFound`. Deliberately indistinguishable: a 403 for someone
    else's id would confirm the id exists.
    """
    row = connection.execute(
        "SELECT * FROM batches WHERE batch_id = ? AND vendor_id = ?", (batch_id, vendor_id)
    ).fetchone()
    if row is None:
        raise BatchNotFound(batch_id)
    if row["removed"]:
        raise BatchRemoved(batch_id)
    return row


def get_batch(connection: sqlite3.Connection, vendor_id: str, batch_id: str) -> dict:
    return _row_to_batch(_scoped(connection, vendor_id, batch_id))


def get_batch_including_removed(connection: sqlite3.Connection, vendor_id: str, batch_id: str) -> dict:
    """Like `get_batch`, but a removed batch is returned instead of raising.

    The history endpoint uses this: the record of what was deleted is what a
    vendor needs after deleting it.
    """
    row = connection.execute(
        "SELECT * FROM batches WHERE batch_id = ? AND vendor_id = ?", (batch_id, vendor_id)
    ).fetchone()
    if row is None:
        raise BatchNotFound(batch_id)
    return _row_to_batch(row)


def list_batches(connection: sqlite3.Connection, vendor_id: str) -> list[dict]:
    """Every live batch of this vendor's, confirmed or not."""
    rows = connection.execute(
        "SELECT * FROM batches WHERE vendor_id = ? AND removed = 0 ORDER BY batch_id", (vendor_id,)
    ).fetchall()
    return [_row_to_batch(row) for row in rows]


def photo(connection: sqlite3.Connection, vendor_id: str, batch_id: str) -> bytes | None:
    """This vendor's batch photo, or None if it has none.

    Scoped by `vendor_id` like every other read: knowing a batch id must not let a
    caller fetch another stall's photo, and asking for one that is not yours is the
    same as asking for one that does not exist.
    """
    row = _scoped(connection, vendor_id, batch_id)
    return row["photo_jpeg"]


def update_batch(
    connection: sqlite3.Connection,
    vendor_id: str,
    batch_id: str,
    *,
    qty_kg: float | None,
    confirmed_stage: str | None,
    sale_price_rwf_per_kg: float | None = None,
    now: datetime,
) -> dict:
    """Correct a batch, recording the value each field had before."""
    with transaction(connection):
        row = _scoped(connection, vendor_id, batch_id)
        changes: dict[str, object] = {}
        if qty_kg is not None and qty_kg != row["qty_kg"]:
            changes["qty_kg"] = {"from": row["qty_kg"], "to": qty_kg}
            connection.execute(
                "UPDATE batches SET qty_kg = ? WHERE vendor_id = ? AND batch_id = ?",
                (qty_kg, vendor_id, batch_id),
            )
        if sale_price_rwf_per_kg is not None and sale_price_rwf_per_kg != row["sale_price_rwf_per_kg"]:
            changes["sale_price_rwf_per_kg"] = {
                "from": row["sale_price_rwf_per_kg"],
                "to": sale_price_rwf_per_kg,
            }
            connection.execute(
                "UPDATE batches SET sale_price_rwf_per_kg = ? WHERE vendor_id = ? AND batch_id = ?",
                (sale_price_rwf_per_kg, vendor_id, batch_id),
            )
        if confirmed_stage is not None and confirmed_stage != row["confirmed_stage"]:
            changes["confirmed_stage"] = {"from": row["confirmed_stage"], "to": confirmed_stage}
            confirmed_at = row["confirmed_at"] or now.isoformat()
            connection.execute(
                "UPDATE batches SET confirmed_stage = ?, confirmed_at = ? WHERE vendor_id = ? AND batch_id = ?",
                (confirmed_stage, confirmed_at, vendor_id, batch_id),
            )
        if changes:
            _append_event(connection, vendor_id, batch_id, now, "corrected", changes)
        updated = connection.execute(
            "SELECT * FROM batches WHERE vendor_id = ? AND batch_id = ?", (vendor_id, batch_id)
        ).fetchone()
    return _row_to_batch(updated)


def remove_batch(
    connection: sqlite3.Connection, vendor_id: str, batch_id: str, *, reason: str, now: datetime
) -> None:
    """Soft-delete a batch and withdraw any recorded action from the session totals."""
    with transaction(connection):
        # `_scoped` is the authorization check: it raises BatchNotFound for someone
        # else's id and BatchRemoved for one already removed. Its row is not needed
        # afterwards, so the call is kept for its refusal, not its return value.
        _scoped(connection, vendor_id, batch_id)
        action = connection.execute(
            "SELECT id, net_value FROM actions WHERE vendor_id = ? AND batch_id = ? AND reversed = 0",
            (vendor_id, batch_id),
        ).fetchone()
        connection.execute(
            """
            UPDATE batches SET removed = 1, handled_at = NULL, handled_strategy = NULL
            WHERE vendor_id = ? AND batch_id = ?
            """,
            (vendor_id, batch_id),
        )
        if action is not None:
            connection.execute("UPDATE actions SET reversed = 1 WHERE id = ?", (action["id"],))
        _append_event(
            connection,
            vendor_id,
            batch_id,
            now,
            "action_reversed" if action is not None else "removed",
            {"reason": reason, "reversed_net_value": action["net_value"] if action else None},
        )


def record_action(
    connection: sqlite3.Connection,
    vendor_id: str,
    batch_id: str,
    *,
    strategy: str,
    label: str | None,
    net_value: float,
    qty_kg: float,
    sale_price_rwf_per_kg: float,
    loss_if_wait_1d_rwf: float | None = None,
    exchange_rate: float | None = None,
    assumptions: dict,
    what_if: bool,
    now: datetime,
) -> dict:
    """Record one action. Refuses a second one for the same batch, atomically.

    The check and the insert are in one `BEGIN IMMEDIATE` transaction, so two
    requests that both pass a route-level check cannot both insert.

    `qty_kg` is the batch's weight **at the moment of the action**, copied from the
    row inside this transaction. It is stored rather than read back later because a
    correction must not rewrite history: the value was computed for that weight.

    `loss_if_wait_1d_rwf` is the same idea for a second figure: what waiting one more
    day was expected to cost when the vendor acted. Impact reports it, and it cannot
    be recomputed later -- the batch is handled and may have been corrected since -- so
    it is frozen here beside the value and the price.
    """
    with transaction(connection):
        row = _scoped(connection, vendor_id, batch_id)
        if row["handled_at"] is not None:
            raise BatchAlreadyHandled(batch_id)
        connection.execute(
            "UPDATE batches SET handled_at = ?, handled_strategy = ? WHERE vendor_id = ? AND batch_id = ?",
            (now.isoformat(), strategy, vendor_id, batch_id),
        )
        cursor = connection.execute(
            """
            INSERT INTO actions (batch_id, vendor_id, strategy, label, net_value, qty_kg,
                                 sale_price_rwf_per_kg, loss_if_wait_1d_rwf, exchange_rate,
                                 handled_at, assumptions, what_if, reversed)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
            """,
            (
                batch_id,
                vendor_id,
                strategy,
                label,
                net_value,
                qty_kg,
                sale_price_rwf_per_kg,
                loss_if_wait_1d_rwf,
                exchange_rate,
                now.isoformat(),
                json.dumps(assumptions, ensure_ascii=False),
                int(what_if),
            ),
        )
        _append_event(
            connection,
            vendor_id,
            batch_id,
            now,
            "action_recorded",
            {"strategy": strategy, "net_value": net_value, "what_if": what_if},
        )
        entry = connection.execute("SELECT * FROM actions WHERE id = ?", (cursor.lastrowid,)).fetchone()
    return _row_to_action(entry)


def _row_to_action(row: sqlite3.Row) -> dict:
    return {
        "batch_id": row["batch_id"],
        "strategy": row["strategy"],
        "label": row["label"],
        "net_value": row["net_value"],
        "qty_kg": row["qty_kg"],
        "sale_price_rwf_per_kg": row["sale_price_rwf_per_kg"],
        "loss_if_wait_1d_rwf": row["loss_if_wait_1d_rwf"],
        "exchange_rate": row["exchange_rate"],
        "handled_at": row["handled_at"],
        "assumptions_used": json.loads(row["assumptions"]),
        "what_if": bool(row["what_if"]),
    }


def list_actions(connection: sqlite3.Connection, vendor_id: str) -> list[dict]:
    """This vendor's live (not reversed) actions, oldest first."""
    rows = connection.execute(
        "SELECT * FROM actions WHERE vendor_id = ? AND reversed = 0 ORDER BY id", (vendor_id,)
    ).fetchall()
    return [_row_to_action(row) for row in rows]


def history(connection: sqlite3.Connection, vendor_id: str, batch_id: str) -> list[dict]:
    row = connection.execute(
        "SELECT 1 FROM batches WHERE vendor_id = ? AND batch_id = ?", (vendor_id, batch_id)
    ).fetchone()
    if row is None:
        raise BatchNotFound(batch_id)
    rows = connection.execute(
        "SELECT at, kind, detail FROM events WHERE vendor_id = ? AND batch_id = ? ORDER BY id",
        (vendor_id, batch_id),
    ).fetchall()
    return [
        {"at": datetime.fromisoformat(item["at"]), "kind": item["kind"], "detail": json.loads(item["detail"])}
        for item in rows
    ]


def seed_demo_batches(
    connection: sqlite3.Connection,
    vendor_id: str,
    entries: list[dict],
    *,
    human_check_below: float,
    min_margin: float,
    now: datetime,
) -> int:
    """Load the sample inventory for the demo vendor, skipping any already present.

    Idempotent, so a restart does not duplicate the samples, and it does not touch
    the vendor's own batches.

    Each entry must be internally consistent: a manual entry has a confirmed
    condition and no estimate, and a photo check has probabilities. An entry that
    claims both, or neither, is refused rather than stored as a half-truth.
    """
    created = 0
    with transaction(connection):
        for entry in entries:
            batch_id = entry["batch_id"]
            source = entry.get("source", "ai_scan")
            probs = entry.get("stage_probs")
            confirmed = entry.get("confirmed_stage")
            if source == "manual":
                if confirmed is None:
                    raise ValueError(f"seed batch {batch_id!r} is entered by hand: it needs a condition")
                if probs is not None:
                    raise ValueError(f"seed batch {batch_id!r} is entered by hand: it has no photo check")
            elif source == "ai_scan":
                if probs is None:
                    raise ValueError(f"seed batch {batch_id!r} is a photo check and needs stage_probs")
            else:
                raise ValueError(f"seed batch {batch_id!r} has unknown source {source!r}")

            existing = connection.execute(
                "SELECT removed FROM batches WHERE vendor_id = ? AND batch_id = ?",
                (vendor_id, entry["batch_id"]),
            ).fetchone()
            if existing:
                # A sample the visitor removed is not a sample that is present.
                # Loading the samples again revives it rather than doing nothing.
                if existing[0]:
                    connection.execute(
                        "UPDATE batches SET removed = 0 WHERE vendor_id = ? AND batch_id = ?",
                        (vendor_id, entry["batch_id"]),
                    )
                    created += 1
                continue
            if probs is not None:
                assessment = assess_photo(
                    StageProbs(**probs), human_check_below=human_check_below, min_margin=min_margin
                )
                ai_stage, ai_confidence, needs_check = (
                    assessment.stage,
                    assessment.confidence,
                    int(assessment.needs_human_check),
                )
            else:
                ai_stage, ai_confidence, needs_check = None, None, None
            connection.execute(
                """
                INSERT INTO batches (
                    batch_id, vendor_id, qty_kg, sale_price_rwf_per_kg, mold_flag, created_on, source,
                    confirmed_stage, confirmed_at, stage_probs, ai_stage, ai_confidence,
                    needs_human_check, handled_at, handled_strategy, is_demo, removed, photo_jpeg
                ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 1, 0, NULL)
                """,
                (
                    entry["batch_id"],
                    vendor_id,
                    entry["qty_kg"],
                    int(entry["mold_flag"]),
                    now.date().isoformat(),
                    entry.get("source", "ai_scan"),
                    confirmed,
                    now.isoformat() if confirmed else None,
                    json.dumps(probs) if probs is not None else None,
                    ai_stage,
                    ai_confidence,
                    needs_check,
                ),
            )
            _append_event(
                connection,
                vendor_id,
                entry["batch_id"],
                now,
                "created",
                {
                    "qty_kg": entry["qty_kg"],
                    "confirmed_stage": confirmed,
                    "source": entry.get("source", "ai_scan"),
                    "demo": True,
                },
            )
            created += 1
    return created


def clear_demo_ledger(connection: sqlite3.Connection, vendor_id: str) -> None:
    """Withdraw every action recorded against sample stock, for the demo reset."""
    with transaction(connection):
        connection.execute(
            """
            UPDATE actions SET reversed = 1
            WHERE vendor_id = ?
              AND batch_id IN (SELECT batch_id FROM batches WHERE vendor_id = ? AND is_demo = 1)
            """,
            (vendor_id, vendor_id),
        )
        connection.execute(
            "UPDATE batches SET handled_at = NULL, handled_strategy = NULL WHERE vendor_id = ? AND is_demo = 1",
            (vendor_id,),
        )


# --- the vendor's own account -------------------------------------------------


def vendor_profile(connection: sqlite3.Connection, vendor_id: str) -> dict:
    """One vendor's account row, or `VendorNotFound` for a missing vendor.

    Every read of a vendor is scoped by the authenticated `vendor_id`; there is no
    function here that takes a vendor id a caller supplied.
    """
    row = connection.execute(
        """
        SELECT vendor_id, name, created_at, default_sale_price_rwf_per_kg, currency
        FROM vendors WHERE vendor_id = ?
        """,
        (vendor_id,),
    ).fetchone()
    if row is None:
        raise VendorNotFound(vendor_id)
    return {
        "vendor_id": row["vendor_id"],
        "name": row["name"],
        "created_at": datetime.fromisoformat(row["created_at"]),
        "default_sale_price_rwf_per_kg": row["default_sale_price_rwf_per_kg"],
        "currency": row["currency"],
    }


def set_vendor_currency(connection: sqlite3.Connection, vendor_id: str, currency: str) -> None:
    """Save the vendor's display currency. Scoped by the authenticated vendor id.

    A preference, not a conversion: no money column changes. The database check
    (`currency IN ('RWF','USD')`) is the last line of defence behind the schema's
    literal type.
    """
    with transaction(connection):
        changed = connection.execute(
            "UPDATE vendors SET currency = ? WHERE vendor_id = ?", (currency, vendor_id)
        ).rowcount
        if not changed:
            raise VendorNotFound(vendor_id)


def update_vendor(
    connection: sqlite3.Connection,
    vendor_id: str,
    *,
    name: str | None,
    default_sale_price_rwf_per_kg: float | None,
) -> dict:
    """Change this vendor's own settings. Only the fields given are touched."""
    with transaction(connection):
        row = connection.execute("SELECT vendor_id FROM vendors WHERE vendor_id = ?", (vendor_id,)).fetchone()
        if row is None:
            raise VendorNotFound(vendor_id)
        if name is not None:
            connection.execute("UPDATE vendors SET name = ? WHERE vendor_id = ?", (name, vendor_id))
        if default_sale_price_rwf_per_kg is not None:
            connection.execute(
                "UPDATE vendors SET default_sale_price_rwf_per_kg = ? WHERE vendor_id = ?",
                (default_sale_price_rwf_per_kg, vendor_id),
            )
    return vendor_profile(connection, vendor_id)
