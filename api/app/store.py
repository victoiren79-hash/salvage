"""In-memory store, seeded with the demo vendor's batches.

Enough for the demo. SQLite only if persistence between restarts is needed.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime

from salvage_engine import StageBelief

from .schemas import ActOut, BatchIn, BatchOut, StageProbs
from .seed_loader import load_seed

STAGES = ("fresh", "deteriorating", "severe")


@dataclass
class Batch:
    batch_id: str
    qty_kg: float
    stage_probs: StageProbs
    mold_flag: bool
    photo_thumb: str | None
    created_on: date
    handled_at: datetime | None = None
    handled_strategy: str | None = None

    @property
    def handled(self) -> bool:
        return self.handled_at is not None

    def out(self, today: date) -> BatchOut:
        belief = StageBelief.create(
            self.stage_probs.fresh, self.stage_probs.deteriorating, self.stage_probs.severe
        )
        return BatchOut(
            batch_id=self.batch_id,
            qty_kg=self.qty_kg,
            stage_probs=self.stage_probs,
            top_stage=belief.top,
            mold_flag=self.mold_flag,
            days_since_scan=max(0, (today - self.created_on).days),
            handled=self.handled,
            handled_strategy=self.handled_strategy,
            photo_thumb=self.photo_thumb,
        )


class Store:
    def __init__(self, clock: Callable[[], datetime] | None = None) -> None:
        self._clock = clock or (lambda: datetime.now(UTC))
        self.batches: dict[str, Batch] = {}
        self.ledger: list[ActOut] = []
        self.reset()

    def now(self) -> datetime:
        return self._clock()

    def reset(self) -> int:
        """Drop everything and load the demo seed again."""
        self.batches = {}
        self.ledger = []
        for entry in load_seed()["batches"]:
            self._add(
                entry["batch_id"],
                entry["qty_kg"],
                StageProbs(**entry["stage_probs"]),
                entry["mold_flag"],
                None,
            )
        return len(self.batches)

    def _add(
        self,
        batch_id: str,
        qty_kg: float,
        probs: StageProbs,
        mold_flag: bool,
        photo_thumb: str | None,
    ) -> Batch:
        batch = Batch(
            batch_id=batch_id,
            qty_kg=qty_kg,
            stage_probs=probs,
            mold_flag=mold_flag,
            photo_thumb=photo_thumb,
            created_on=self.now().date(),
        )
        self.batches[batch_id] = batch
        return batch

    def create(self, payload: BatchIn) -> Batch:
        if payload.stage_override is not None:
            override = payload.stage_override
            probs = StageProbs(**{stage: 1.0 if stage == override else 0.0 for stage in STAGES})
        else:
            assert payload.stage_probs is not None  # BatchIn guarantees one source
            probs = payload.stage_probs
        number = len(self.batches) + 1
        while f"b_{number:03d}" in self.batches:
            number += 1
        return self._add(f"b_{number:03d}", payload.qty_kg, probs, payload.mold_flag, payload.photo_thumb)

    def list_sorted(self) -> list[Batch]:
        """Unhandled batches first. Within that, P(severe) descending as a
        stand-in for urgency until the engine supplies RWF at risk."""
        return sorted(
            self.batches.values(), key=lambda b: (b.handled, -b.stage_probs.severe, b.batch_id)
        )

    def mark_handled(self, batch: Batch, strategy: str, label: str | None, net_value: float | None) -> ActOut:
        entry = ActOut(
            batch_id=batch.batch_id,
            strategy=strategy,
            label=label,
            net_value=net_value,
            handled_at=self.now(),
        )
        batch.handled_at = entry.handled_at
        batch.handled_strategy = strategy
        self.ledger.append(entry)
        return entry
