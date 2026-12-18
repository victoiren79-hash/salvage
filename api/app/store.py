"""The store the routes use: one vendor's batches, backed by SQLite.

This module used to be a Python dict, so a restart lost everything and every
caller shared one vendor's stock. It is now a thin facade over `repository`, with
two properties the routes rely on:

* **One vendor per store.** The store is constructed per request from the
  authenticated vendor, and every repository call is scoped by that vendor id, so
  a batch id alone grants nothing.
* **Same shape as before.** `create`, `list_sorted`, `unconfirmed`,
  `mark_handled`, `update`, `remove`, `history` keep their names, so the routes and
  services did not have to be rewritten around the database.

The photo check's estimate and the vendor's confirmation are still two separate
fields, and the checks that keep them apart moved into SQL columns rather than
dataclass `__post_init__`.
"""

from __future__ import annotations

import sqlite3
import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import cast

from . import currency, pricing, repository
from .assessment import assess_photo
from .schemas import ActOut, BatchIn, BatchOut, BatchSource, StageName, StageProbs, StrategyId

AI_SCAN: BatchSource = "ai_scan"
MANUAL: BatchSource = "manual"


@dataclass
class Batch:
    """One row of `batches`, as the routes and services read it.

    A plain view over the repository's dict: `out()` is the only place that turns
    it into the API's schema, so the storage shape stays in one module.
    """

    batch_id: str
    qty_kg: float
    sale_price_rwf_per_kg: float | None
    mold_flag: bool
    has_photo: bool
    created_on: date
    source: BatchSource
    confirmed_stage: StageName | None
    stage_probs: StageProbs | None
    ai_stage: StageName | None
    ai_confidence: float | None
    needs_human_check: bool | None
    produce: str | None = None
    confirmed_at: datetime | None = None
    handled_at: datetime | None = None
    handled_strategy: str | None = None
    is_demo: bool = False
    removed: bool = False

    @property
    def handled(self) -> bool:
        return self.handled_at is not None

    @property
    def confirmed(self) -> bool:
        return self.confirmed_stage is not None

    def out(self, today: date, price: pricing.ResolvedPrice) -> BatchOut:
        return BatchOut(
            batch_id=self.batch_id,
            qty_kg=self.qty_kg,
            sale_price_rwf_per_kg=self.sale_price_rwf_per_kg,
            effective_sale_price_rwf_per_kg=price.per_kg,
            sale_price_source=price.source,
            produce=self.produce,  # type: ignore[arg-type]  # stored from ProduceName or null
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
            # The column is plain TEXT; every value written to it comes from
            # `StrategyId`-typed request models or `service.strategy_label`'s fixed
            # set, so this narrows a storage type rather than an unchecked value.
            handled_strategy=cast(StrategyId | None, self.handled_strategy),
            is_demo=self.is_demo,
            has_photo=self.has_photo,
        )


def _to_batch(record: dict) -> Batch:
    probs = record["stage_probs"]
    return Batch(
        batch_id=record["batch_id"],
        qty_kg=record["qty_kg"],
        sale_price_rwf_per_kg=record["sale_price_rwf_per_kg"],
        mold_flag=record["mold_flag"],
        has_photo=record["has_photo"],
        created_on=record["created_on"],
        source=record["source"],
        confirmed_stage=record["confirmed_stage"],
        stage_probs=StageProbs(**probs) if probs is not None else None,
        ai_stage=record["ai_stage"],
        ai_confidence=record["ai_confidence"],
        needs_human_check=record["needs_human_check"],
        produce=record["produce"],
        confirmed_at=record["confirmed_at"],
        handled_at=record["handled_at"],
        handled_strategy=record["handled_strategy"],
        is_demo=record["is_demo"],
        removed=record["removed"],
    )


class Store:
    """One vendor's stock.

    In production the store is constructed per request from the authenticated
    vendor, on that request's connection. The constructor also accepts a
    connection factory and opens a *per-thread* connection when given one, which is
    what lets callers drive one store from many threads the way separate requests
    would.
    """

    def __init__(
        self,
        connection: sqlite3.Connection,
        vendor_id: str,
        *,
        human_check_below: float,
        scan_min_margin: float,
        example_price_rwf_per_kg: float,
        exchange_rate: currency.ExchangeRate | None = None,
        clock: Callable[[], datetime] | None = None,
        connection_factory: Callable[[], sqlite3.Connection] | None = None,
    ) -> None:
        self._shared = connection
        self._factory = connection_factory
        self._local = threading.local()
        self.vendor_id = vendor_id
        self._human_check_below = human_check_below
        self._scan_min_margin = scan_min_margin
        self._example_price = example_price_rwf_per_kg
        # The rate recorded with each action, so a USD figure is reproducible later.
        self._exchange_rate = exchange_rate
        self._clock = clock or (lambda: datetime.now(UTC))

    @property
    def _connection(self) -> sqlite3.Connection:
        """This thread's connection: the shared one, or one opened for the thread."""
        if self._factory is None:
            return self._shared
        existing = getattr(self._local, "connection", None)
        if existing is None:
            existing = self._factory()
            self._local.connection = existing
        return existing

    def close(self) -> None:
        opened = getattr(self._local, "connection", None)
        if opened is not None:
            opened.close()
            self._local.connection = None

    def now(self) -> datetime:
        return self._clock()

    @property
    def exchange_rate(self) -> currency.ExchangeRate | None:
        return self._exchange_rate

    def currency(self) -> str:
        """This vendor's display currency, from their own account row."""
        return str(repository.vendor_profile(self._connection, self.vendor_id)["currency"])

    def vendor_default_price(self) -> float | None:
        """The vendor's saved price per kilogram, or None when they have not set one."""
        return repository.vendor_profile(self._connection, self.vendor_id)["default_sale_price_rwf_per_kg"]

    def price_for(self, batch: Batch) -> pricing.ResolvedPrice:
        """This batch's price and its source. One call, so every read agrees."""
        return pricing.resolve(
            batch.sale_price_rwf_per_kg,
            self.vendor_default_price(),
            self._example_price,
        )

    def price_for_entry(self, entered: float | None) -> pricing.ResolvedPrice:
        """The price a batch being added will be valued at."""
        return pricing.resolve_for_new_batch(entered, self.vendor_default_price(), self._example_price)

    # --- reads -----------------------------------------------------------------

    def out(self, batch: Batch) -> BatchOut:
        """The API shape of one batch, with its price and where that price came from."""
        return batch.out(self.now().date(), self.price_for(batch))

    def get(self, batch_id: str) -> Batch | None:
        """The vendor's batch, or None. Raises `repository.BatchRemoved` if removed."""
        try:
            return _to_batch(repository.get_batch(self._connection, self.vendor_id, batch_id))
        except repository.BatchNotFound as exc:
            if isinstance(exc, repository.BatchRemoved):
                raise
            return None

    def get_including_removed(self, batch_id: str) -> Batch | None:
        try:
            return _to_batch(repository.get_batch_including_removed(self._connection, self.vendor_id, batch_id))
        except repository.BatchNotFound:
            return None

    def list_sorted(self) -> list[Batch]:
        """The vendor's live batches, unhandled first. The route orders them by money at risk."""
        found = (_to_batch(record) for record in repository.list_batches(self._connection, self.vendor_id))
        return sorted((batch for batch in found if batch.confirmed), key=lambda b: (b.handled, b.batch_id))

    def unconfirmed(self) -> list[Batch]:
        """Batches whose condition nobody confirmed. Never recommended, never valued."""
        found = (_to_batch(record) for record in repository.list_batches(self._connection, self.vendor_id))
        return sorted((batch for batch in found if not batch.confirmed), key=lambda b: b.batch_id)

    def ledger(self) -> list[ActOut]:
        return [ActOut(**entry) for entry in repository.list_actions(self._connection, self.vendor_id)]

    def history(self, batch_id: str) -> list[dict]:
        return repository.history(self._connection, self.vendor_id, batch_id)

    def clear_demo_ledger(self) -> None:
        """Withdraw the actions recorded on this vendor's sample stock."""
        repository.clear_demo_ledger(self._connection, self.vendor_id)

    # --- writes ----------------------------------------------------------------

    def create(self, payload: BatchIn, *, photo_jpeg: bytes | None = None) -> Batch:
        record = repository.create_batch(
            self._connection,
            self.vendor_id,
            payload,
            human_check_below=self._human_check_below,
            min_margin=self._scan_min_margin,
            now=self.now(),
            photo_jpeg=photo_jpeg,
        )
        return _to_batch(record)

    def photo(self, batch_id: str) -> bytes | None:
        return repository.photo(self._connection, self.vendor_id, batch_id)

    def update(
        self,
        batch: Batch,
        *,
        qty_kg: float | None,
        confirmed_stage: str | None,
        sale_price_rwf_per_kg: float | None = None,
    ) -> Batch:
        record = repository.update_batch(
            self._connection,
            self.vendor_id,
            batch.batch_id,
            qty_kg=qty_kg,
            confirmed_stage=confirmed_stage,
            sale_price_rwf_per_kg=sale_price_rwf_per_kg,
            now=self.now(),
        )
        return _to_batch(record)

    def remove(self, batch: Batch, *, reason: str) -> None:
        repository.remove_batch(
            self._connection, self.vendor_id, batch.batch_id, reason=reason, now=self.now()
        )

    def remove_all(self, *, reason: str) -> int:
        """Remove every live batch, including handled and unconfirmed ones, and return how many."""
        live = [*self.list_sorted(), *self.unconfirmed()]
        for batch in live:
            self.remove(batch, reason=reason)
        return len(live)

    def mark_handled(
        self,
        batch: Batch,
        strategy: str,
        label: str | None,
        net_value: float | None,
        *,
        qty_kg: float,
        sale_price_rwf_per_kg: float,
        loss_if_wait_1d_rwf: float | None = None,
        assumptions: dict[str, float | int | str | None] | None = None,
        what_if: bool = False,
    ) -> ActOut:
        try:
            entry = repository.record_action(
                self._connection,
                self.vendor_id,
                batch.batch_id,
                strategy=strategy,
                label=label,
                net_value=net_value if net_value is not None else 0.0,
                qty_kg=qty_kg,
                sale_price_rwf_per_kg=sale_price_rwf_per_kg,
                loss_if_wait_1d_rwf=loss_if_wait_1d_rwf,
                exchange_rate=self._exchange_rate.rwf_per_usd if self._exchange_rate else None,
                assumptions=dict(assumptions or {}),
                what_if=what_if,
                now=self.now(),
            )
        except repository.BatchAlreadyHandled as exc:
            raise BatchAlreadyHandled(batch.batch_id) from exc
        batch.handled_at = datetime.fromisoformat(entry["handled_at"])
        batch.handled_strategy = strategy
        return ActOut(**entry)


BatchAlreadyHandled = repository.BatchAlreadyHandled
BatchNotFound = repository.BatchNotFound
BatchRemoved = repository.BatchRemoved


def assessment_note(probs: StageProbs, human_check_below: float, min_margin: float) -> str:
    """The one-line observation `assess_photo` produces, for callers that need it alone."""
    return assess_photo(probs, human_check_below, min_margin=min_margin).note
