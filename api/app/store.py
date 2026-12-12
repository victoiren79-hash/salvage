"""In-memory store, seeded with the demo vendor's batches.

Enough for the demo. SQLite only if persistence between restarts is needed.

A batch keeps two things apart: what the photo check estimated, and the
condition the vendor confirmed. Only the second is ever recommended or valued.

Seed entries say which is which (``source`` and ``confirmed_stage``). An entry
written before confirmation existed has neither, only probabilities. It is a
photo check that nobody confirmed, so it loads as unconfirmed: it is kept, and
it is never recommended or valued. Its probabilities are never read as the
vendor's confirmation.
"""

from __future__ import annotations

import re
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime

from .assessment import assess_photo
from .schemas import ActOut, BatchIn, BatchOut, BatchSource, StageName, StageProbs
from .seed_loader import load_seed

AI_SCAN: BatchSource = "ai_scan"
MANUAL: BatchSource = "manual"

BATCH_ID_PATTERN = re.compile(r"^b_(\d+)$")
"""Allocated ids look like `b_001`. Seed entries may use other prefixes and are left as written."""


@dataclass
class Batch:
    batch_id: str
    qty_kg: float
    mold_flag: bool
    photo_thumb: str | None
    created_on: date
    source: BatchSource
    confirmed_stage: StageName | None
    """The condition the vendor confirmed. None until they do."""
    # The photo check's estimate, kept as it was. All four are None for a manual entry.
    stage_probs: StageProbs | None
    ai_stage: StageName | None
    ai_confidence: float | None
    needs_human_check: bool | None
    confirmed_at: datetime | None = None
    handled_at: datetime | None = None
    handled_strategy: str | None = None
    is_demo: bool = False
    """True for the seeded sample inventory. The vendor can remove it without losing their own."""
    removed: bool = False
    """Soft delete. A removed batch keeps its history and is never listed or valued."""
    history: list[dict] = field(default_factory=list)
    """Append-only. Every correction and action goes here with the value it replaced."""

    def __post_init__(self) -> None:
        estimate = (self.stage_probs, self.ai_stage, self.ai_confidence, self.needs_human_check)
        if self.source == AI_SCAN and any(value is None for value in estimate):
            raise ValueError(f"batch {self.batch_id} is a photo check and must keep its estimate")
        if self.source == MANUAL and any(value is not None for value in estimate):
            # Nothing was estimated for a manual entry, so nothing may be recorded as if it were.
            raise ValueError(f"batch {self.batch_id} was entered by hand and has no photo check estimate")
        if self.source == MANUAL and self.confirmed_stage is None:
            raise ValueError(f"batch {self.batch_id} was entered by hand: the vendor's choice is its condition")

    @classmethod
    def manual(
        cls,
        *,
        batch_id: str,
        qty_kg: float,
        stage: StageName,
        mold_flag: bool,
        photo_thumb: str | None,
        created_on: date,
        confirmed_at: datetime,
    ) -> Batch:
        """The vendor's own entry. There was no photo check, so no estimate is recorded."""
        return cls(
            batch_id=batch_id,
            qty_kg=qty_kg,
            mold_flag=mold_flag,
            photo_thumb=photo_thumb,
            created_on=created_on,
            source=MANUAL,
            confirmed_stage=stage,
            confirmed_at=confirmed_at,
            stage_probs=None,
            ai_stage=None,
            ai_confidence=None,
            needs_human_check=None,
        )

    @classmethod
    def scanned(
        cls,
        *,
        batch_id: str,
        qty_kg: float,
        probs: StageProbs,
        confirmed_stage: StageName | None,
        human_check_below: float,
        mold_flag: bool,
        photo_thumb: str | None,
        created_on: date,
        confirmed_at: datetime | None,
    ) -> Batch:
        """A photo check's estimate, and the condition the vendor confirmed (none yet, if `confirmed_stage` is None).

        The two never overwrite each other: the vendor may confirm a different stage.
        """
        assessment = assess_photo(probs, human_check_below)
        return cls(
            batch_id=batch_id,
            qty_kg=qty_kg,
            mold_flag=mold_flag,
            photo_thumb=photo_thumb,
            created_on=created_on,
            source=AI_SCAN,
            confirmed_stage=confirmed_stage,
            confirmed_at=confirmed_at if confirmed_stage is not None else None,
            stage_probs=probs,
            ai_stage=assessment.stage,  # type: ignore[arg-type]
            ai_confidence=assessment.confidence,
            needs_human_check=assessment.needs_human_check,
        )

    @property
    def handled(self) -> bool:
        return self.handled_at is not None

    @property
    def confirmed(self) -> bool:
        return self.confirmed_stage is not None

    def out(self, today: date) -> BatchOut:
        return BatchOut(
            batch_id=self.batch_id,
            qty_kg=self.qty_kg,
            source=self.source,
            confirmed_stage=self.confirmed_stage,
            confirmed_at=self.confirmed_at,
            stage_probs=self.stage_probs,
            ai_stage=self.ai_stage,
            ai_confidence=self.ai_confidence,
            needs_human_check=self.needs_human_check,
            mold_flag=self.mold_flag,
            days_since_scan=max(0, (today - self.created_on).days),
            handled=self.handled,
            handled_strategy=self.handled_strategy,
            is_demo=self.is_demo,
            photo_thumb=self.photo_thumb,
        )


class Store:
    def __init__(self, *, human_check_below: float, clock: Callable[[], datetime] | None = None) -> None:
        self._human_check_below = human_check_below
        self._clock = clock or (lambda: datetime.now(UTC))
        self.batches: dict[str, Batch] = {}
        self.ledger: list[ActOut] = []
        # Allocating an id and inserting the batch must be one step. The previous
        # `len(self.batches) + 1` read a shared counter and wrote later, so two
        # requests could choose the same id and the second silently replaced the
        # first. The lock makes allocation and insertion atomic; the counter is
        # monotonic, so a deleted batch's id is never handed out again.
        self._lock = threading.RLock()
        self._next_number = 1
        self.reset()

    def now(self) -> datetime:
        return self._clock()

    def reset(self) -> int:
        """Drop everything and load the demo seed again."""
        with self._lock:
            self.batches = {}
            self.ledger = []
            self._next_number = 1
            for entry in load_seed()["batches"]:
                batch = self._from_seed(entry)
                self.batches[batch.batch_id] = batch
            # Start above any numeric seed id, so an allocated id can never land on one.
            self._next_number = self._highest_seed_number() + 1
            return len(self.batches)

    def _highest_seed_number(self) -> int:
        highest = 0
        for batch_id in self.batches:
            match = BATCH_ID_PATTERN.match(batch_id)
            if match:
                highest = max(highest, int(match.group(1)))
        return highest

    def _allocate_id(self) -> str:
        """The next free `b_<number>` id. Caller must hold the lock."""
        while True:
            batch_id = f"b_{self._next_number:03d}"
            self._next_number += 1
            if batch_id not in self.batches:
                return batch_id

    def _from_seed(self, entry: dict) -> Batch:
        """One seed entry, read as it is written (see the module docstring for entries from before confirmation).

        Example batches enter the store on the clock's today: `created_on` and, when the entry is
        confirmed, `confirmed_at` are both the moment it is loaded. They are marked
        `is_demo`, so the screen can say which stock is sample data and the vendor
        can clear it without touching their own records.
        """
        batch_id = entry["batch_id"]
        source = entry.get("source", AI_SCAN)
        probs = StageProbs(**entry["stage_probs"]) if entry.get("stage_probs") is not None else None
        confirmed = entry.get("confirmed_stage")
        qty_kg, mold_flag = entry["qty_kg"], entry["mold_flag"]
        created_on, confirmed_at = self.now().date(), self.now()
        if source == AI_SCAN:
            if probs is None:
                raise ValueError(f"seed batch {batch_id!r} is a photo check and needs stage_probs")
            batch = Batch.scanned(
                batch_id=batch_id,
                qty_kg=qty_kg,
                probs=probs,
                confirmed_stage=confirmed,
                human_check_below=self._human_check_below,
                mold_flag=mold_flag,
                photo_thumb=None,
                created_on=created_on,
                confirmed_at=confirmed_at,
            )
        elif source == MANUAL:
            if confirmed is None or probs is not None:
                raise ValueError(
                    f"seed batch {batch_id!r} is entered by hand: it needs confirmed_stage and no stage_probs"
                )
            batch = Batch.manual(
                batch_id=batch_id,
                qty_kg=qty_kg,
                stage=confirmed,
                mold_flag=mold_flag,
                photo_thumb=None,
                created_on=created_on,
                confirmed_at=confirmed_at,
            )
        else:
            raise ValueError(f"seed batch {batch_id!r} has unknown source {source!r}")
        batch.is_demo = True
        batch.history.append(
            {
                "at": confirmed_at,
                "kind": "created",
                "detail": {"qty_kg": qty_kg, "confirmed_stage": confirmed, "source": source, "demo": True},
            }
        )
        return batch

    def create(self, payload: BatchIn) -> Batch:
        with self._lock:
            batch_id = self._allocate_id()
            now = self.now()
            if payload.stage_override is not None:
                # Entered by hand: the vendor's own choice, with no photo check behind it.
                batch = Batch.manual(
                    batch_id=batch_id,
                    qty_kg=payload.qty_kg,
                    stage=payload.stage_override,
                    mold_flag=payload.mold_flag,
                    photo_thumb=payload.photo_thumb,
                    created_on=now.date(),
                    confirmed_at=now,
                )
            elif payload.stage_probs is not None and payload.confirmed_stage is not None:
                batch = Batch.scanned(
                    batch_id=batch_id,
                    qty_kg=payload.qty_kg,
                    probs=payload.stage_probs,
                    confirmed_stage=payload.confirmed_stage,
                    human_check_below=self._human_check_below,
                    mold_flag=payload.mold_flag,
                    photo_thumb=payload.photo_thumb,
                    created_on=now.date(),
                    confirmed_at=now,
                )
            else:
                # BatchIn refuses this at the request boundary. Said again here, so that
                # no batch can be stored on the photo check's estimate alone.
                raise ValueError("a batch from the photo check needs the vendor's confirmed stage")
            batch.history.append(
                {
                    "at": now,
                    "kind": "created",
                    "detail": {
                        "qty_kg": batch.qty_kg,
                        "confirmed_stage": batch.confirmed_stage,
                        "source": batch.source,
                        "qty_kg_from_photo_check": payload.photo_thumb is not None,
                    },
                }
            )
            self.batches[batch_id] = batch
            return batch

    def get_live(self, batch_id: str) -> Batch | None:
        """A batch the vendor can still act on, or None if there is no such id.

        Raises `BatchRemoved` for a batch that existed and was removed, so the route
        can say "removed" rather than "not found": a vendor who deleted the wrong
        batch needs to know that is what happened.
        """
        with self._lock:
            found = self.batches.get(batch_id)
        if found is not None and found.removed:
            raise BatchRemoved(batch_id)
        return found

    def update(self, batch: Batch, *, qty_kg: float | None, confirmed_stage: str | None) -> Batch:
        """Correct a batch, recording what each field was before.

        The previous value is written into the history event rather than the
        batch, so a correction never looks like the original record. Handled
        batches are corrected too: changing the condition changes what the
        recorded action was worth, and the action's own event keeps its value.
        """
        with self._lock:
            if batch.removed:
                raise BatchRemoved(batch.batch_id)
            changes: dict[str, object] = {}
            if qty_kg is not None and qty_kg != batch.qty_kg:
                changes["qty_kg"] = {"from": batch.qty_kg, "to": qty_kg}
                batch.qty_kg = qty_kg
            if confirmed_stage is not None and confirmed_stage != batch.confirmed_stage:
                changes["confirmed_stage"] = {"from": batch.confirmed_stage, "to": confirmed_stage}
                batch.confirmed_stage = confirmed_stage  # type: ignore[assignment]
                if batch.confirmed_at is None:
                    batch.confirmed_at = self.now()
            if changes:
                batch.history.append({"at": self.now(), "kind": "corrected", "detail": changes})
            return batch

    def remove(self, batch: Batch, *, reason: str) -> None:
        """Mark a batch removed. Its history stays; it stops being listed or valued.

        Removing a handled batch also withdraws its action from the session ledger:
        the total must not keep counting produce the vendor says was not theirs.
        The withdrawal is appended as a `action_reversed` event carrying the value
        that was taken out, so the history shows both the action and its reversal
        rather than an action that silently disappeared.
        """
        with self._lock:
            if batch.removed:
                return
            was_handled = batch.handled
            reversed_value = next(
                (entry.net_value for entry in self.ledger if entry.batch_id == batch.batch_id), None
            )
            batch.removed = True
            if was_handled:
                batch.handled_at = None
                batch.handled_strategy = None
                self.ledger = [entry for entry in self.ledger if entry.batch_id != batch.batch_id]
            batch.history.append(
                {
                    "at": self.now(),
                    "kind": "action_reversed" if was_handled else "removed",
                    "detail": {"reason": reason, "reversed_net_value": reversed_value},
                }
            )

    def list_sorted(self) -> list[Batch]:
        """Batches with a confirmed condition, unhandled first. The route orders them by money at risk."""
        with self._lock:
            return sorted(
                (batch for batch in self.batches.values() if batch.confirmed and not batch.removed),
                key=lambda b: (b.handled, b.batch_id),
            )

    def unconfirmed(self) -> list[Batch]:
        """Batches whose condition nobody confirmed. They are never recommended and never valued."""
        with self._lock:
            return sorted(
                (batch for batch in self.batches.values() if not batch.confirmed and not batch.removed),
                key=lambda b: b.batch_id,
            )

    def mark_handled(
        self,
        batch: Batch,
        strategy: str,
        label: str | None,
        net_value: float | None,
        *,
        assumptions: dict[str, float | int | str | None] | None = None,
        what_if: bool = False,
    ) -> ActOut:
        """Record one action. Check-and-set on `handled` happens under the lock.

        The route's `if batch.handled: 409` check is a read followed by a write: two
        requests arriving together can both pass it. Re-checking here means the second
        one gets `BatchAlreadyHandled` instead of a duplicate ledger entry.

        `assumptions` and `what_if` travel with the entry so the ledger can say what
        price an action was valued at, not just what it was worth.
        """
        with self._lock:
            if batch.handled:
                raise BatchAlreadyHandled(batch.batch_id)
            entry = ActOut(
                batch_id=batch.batch_id,
                strategy=strategy,
                label=label,
                net_value=net_value,
                handled_at=self.now(),
                assumptions_used=dict(assumptions or {}),
                what_if=what_if,
            )
            batch.handled_at = entry.handled_at
            batch.handled_strategy = strategy
            self.ledger.append(entry)
            return entry


class BatchAlreadyHandled(Exception):
    """A batch was handled by a concurrent request between the route's check and the write."""

    def __init__(self, batch_id: str) -> None:
        super().__init__(f"{batch_id} is already marked as handled.")
        self.batch_id = batch_id


class BatchRemoved(Exception):
    """The batch was removed. Removed batches keep their history but are not addressable."""

    def __init__(self, batch_id: str) -> None:
        super().__init__(f"{batch_id} has been removed.")
        self.batch_id = batch_id
