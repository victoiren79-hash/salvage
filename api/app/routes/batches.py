from __future__ import annotations

import hashlib
from collections.abc import Iterator

from fastapi import APIRouter, Depends, Query, Request, Response

from .. import db
from ..auth import Vendor, current_vendor
from ..config import Config
from ..errors import api_error
from ..inference import ImageTooLargeError, InferenceError
from ..schemas import (
    ActIn,
    ActOut,
    BatchClearOut,
    BatchEventOut,
    BatchHistoryOut,
    BatchIn,
    BatchListOut,
    BatchOut,
    BatchUpdateIn,
    RecommendationOut,
)
from ..service import (
    _option_out,
    money_at_risk,
    price_what_if,
    recommendation_out,
    strategy_label,
    value_at,
    waiting_loss_at,
)
from ..store import Batch, BatchAlreadyHandled, BatchNotFound, BatchRemoved, Store
from ..thumbnails import decode_data_url, make_thumbnail
from . import error_responses

router = APIRouter(prefix="/batches", tags=["batches"])

PRICE_TAG_EXAMPLE = "Example price: the vendor has not set a selling price"
"""Tag shown when every figure on a recommendation rests on the configured example."""

SORT_DESCRIPTION = "Most money at risk from waiting one day, highest first"
URGENT_LOSS_RWF = 1000.0
"""Waiting one more day on this batch costs at least this much."""

VALUE_TOLERANCE = 1.0
"""How far the screen's figure may drift from the server's before the action is refused.

One RWF: the amounts are whole-RWF on screen, and this is the rounding room, not a
licence for the number to have changed.
"""


def get_store(request: Request, vendor: Vendor = Depends(current_vendor)) -> Iterator[Store]:
    """This vendor's store, on a connection owned by this request.

    Every handler depends on this, so no path reads or writes a batch without the
    owner in the query. The connection is opened here and closed when the request
    ends: FastAPI runs sync handlers on a threadpool, so a shared connection would
    have to be thread-safe and could carry a half-finished transaction forward.
    """
    connection = db.open_for_request(request.app.state.db_path, uri=request.app.state.db_uri)
    try:
        yield Store(
            connection,
            vendor.vendor_id,
            human_check_below=request.app.state.human_check_below,
            scan_min_margin=request.app.state.scan_min_margin,
            example_price_rwf_per_kg=request.app.state.config.prices.normal_price_rwf_per_kg,
            exchange_rate=request.app.state.exchange_rate,
        )
    finally:
        connection.close()


def get_config(request: Request) -> Config:
    return request.app.state.config


def batch_or_404(store: Store, batch_id: str) -> Batch:
    """The vendor's batch. Someone else's is 404, not 403.

    A 403 would confirm the id exists; 404 gives a caller who guessed nothing. A
    removed batch is 410, because "removed" and "never existed" are different
    things to the vendor who removed it.
    """
    try:
        batch = store.get(batch_id)
    except BatchRemoved:
        api_error(410, "batch_removed", f"{batch_id} was removed. Its history is still available.")
    if batch is None:
        api_error(404, "batch_not_found", f"No batch {batch_id}.")
    return batch


def confirmed_or_422(store: Store, batch_id: str) -> Batch:
    """A batch the engine may be asked about: it exists, and the vendor confirmed its condition.

    This is the boundary for both the recommendation and recording an action. A
    batch whose condition nobody confirmed is refused here whatever the client asks for.
    """
    batch = batch_or_404(store, batch_id)
    if batch.confirmed_stage is None:
        api_error(
            422,
            "batch_unconfirmed",
            f"{batch_id} has no confirmed condition. The vendor confirms the condition "
            "before any recommendation is made.",
        )
    return batch


def _enriched(batch: Batch, store: Store, config: Config) -> BatchOut:
    """The batch with its best move and what waiting a day would cost.

    A batch whose condition nobody confirmed gets neither: the engine is not asked about it.
    """
    out = store.out(batch)
    if batch.confirmed_stage is None:
        return out
    from ..service import best_move

    top, loss = best_move(config, out)
    out.best_move = _option_out(top, out.effective_sale_price_rwf_per_kg) if top is not None else None
    out.loss_if_wait_1d_rwf = round(loss, 2) if loss is not None else None
    return out


@router.get(
    "",
    response_model=BatchListOut,
    operation_id="list_batches",
    summary="Stock, most money at risk from waiting first. Every listed batch has a vendor-confirmed condition.",
)
def list_batches(
    store: Store = Depends(get_store), config: Config = Depends(get_config)
) -> BatchListOut:
    batches = [_enriched(batch, store, config) for batch in store.list_sorted()]
    # Sorting by RWF at stake, not by a freshness label, is the point of the screen.
    batches.sort(key=lambda b: (b.handled, -(b.loss_if_wait_1d_rwf or 0.0), b.batch_id))
    # "Urgent" is a money threshold, not a label: waiting a day costs at least
    # URGRENT_LOSS_RWF. A batch that loses little gets no urgency badge.
    urgent = [
        b for b in batches if not b.handled and (b.loss_if_wait_1d_rwf or 0.0) >= URGENT_LOSS_RWF
    ]
    return BatchListOut(
        batches=batches,
        # Kept and shown, so that nothing disappears; never recommended, never valued.
        unconfirmed=[_enriched(batch, store, config) for batch in store.unconfirmed()],
        money_at_risk_tomorrow_rwf=money_at_risk(config, batches),
        sort=SORT_DESCRIPTION,
        urgent_count=len(urgent),
        urgent_value_rwf=round(sum((b.best_move.net_value if b.best_move else 0.0) for b in urgent), 2),
    )


@router.post(
    "",
    response_model=BatchOut,
    status_code=201,
    operation_id="create_batch",
    summary=(
        "Add a batch to stock: a photo check's estimate plus the vendor's confirmed condition, "
        "or the vendor's own condition. An estimate without a confirmation is refused."
    ),
    responses=error_responses(413, 422),
)
def create_batch(
    payload: BatchIn, store: Store = Depends(get_store), config: Config = Depends(get_config)
) -> BatchOut:
    """Store the batch, and its thumbnail if there is one.

    The data URL is decoded here rather than in the store, because the rejection is
    an HTTP answer: a photo the decoder refuses must be a 422 on this endpoint, not
    an exception out of the repository.

    The photo is optional and never blocks the record. If it is refused, the vendor
    gets a specific error code and the batch is not created -- they can resubmit
    without it. Silently dropping the picture, as the old code did, would leave them
    believing it was saved.
    """
    photo_jpeg = None
    if payload.photo_thumb:
        try:
            image_bytes = decode_data_url(payload.photo_thumb)
        except ValueError:
            api_error(422, "photo_unreadable", "That photo is not a readable image.")
        try:
            photo_jpeg = make_thumbnail(image_bytes)
        except ImageTooLargeError:
            api_error(413, "photo_too_large", "That photo is too large. Try a smaller one.")
        except InferenceError:
            api_error(422, "photo_unreadable", "That photo could not be stored. Try a different one.")
    return _enriched(store.create(payload, photo_jpeg=photo_jpeg), store, config)


@router.delete(
    "",
    response_model=BatchClearOut,
    operation_id="clear_stock",
    summary="Remove every live batch in this stall. Recorded actions on them are reversed, so Impact clears too.",
)
def clear_stock(store: Store = Depends(get_store)) -> BatchClearOut:
    removed = store.remove_all(reason="stock cleared by the vendor")
    return BatchClearOut(removed=removed)


@router.get(
    "/{batch_id}",
    response_model=BatchOut,
    operation_id="get_batch",
    summary="One batch: what the photo check estimated, what the vendor confirmed, and the best move for that.",
    responses=error_responses(404, 422),
)
def get_batch(
    batch_id: str, store: Store = Depends(get_store), config: Config = Depends(get_config)
) -> BatchOut:
    return _enriched(batch_or_404(store, batch_id), store, config)


@router.get(
    "/{batch_id}/photo",
    operation_id="get_batch_photo",
    summary="The batch's stored thumbnail. Scoped to the authenticated vendor like every other read.",
    responses={
        404: {"description": "No such batch for this vendor, or removed."},
        304: {"description": "The client's cached copy is still current."},
        **error_responses(422),
    },
    response_class=Response,
)
def get_batch_photo(
    batch_id: str, request: Request, store: Store = Depends(get_store)
) -> Response:
    """Serve the JPEG this server produced, or 404.

    Three things worth noting:

    * **Scoped.** `store.photo` goes through the same vendor-scoped query as every
      other read, so a guessed id returns 404 exactly as a nonexistent one does.
    * **Not a filesystem path.** The bytes are a column on the batch row, so there is
      no path to traverse and no file that can outlive its batch.
    * **Cacheable but revalidated.** The bytes for a given batch never change after
      creation, so an `ETag` lets the phone reuse its copy; a `404` is never cached,
      because a batch can gain its photo after creation.
    """
    batch_or_404(store, batch_id)  # raises the scoped 404/410 before touching the bytes
    data = store.photo(batch_id)
    if data is None:
        api_error(404, "photo_not_found", f"{batch_id} has no photo.")
    etag = '"' + hashlib.sha256(data).hexdigest()[:32] + '"'
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers={"ETag": etag})
    return Response(
        content=data,
        media_type="image/jpeg",
        headers={
            "ETag": etag,
            "Cache-Control": "private, max-age=0, must-revalidate",
            # These bytes are ours, not the vendor's upload: a sniffing browser must
            # not reinterpret the JPEG as anything else.
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": 'inline; filename="batch.jpg"',
        },
    )


@router.get(
    "/{batch_id}/recommendation",
    response_model=RecommendationOut,
    operation_id="get_recommendation",
    summary=(
        "Ranked options for the condition the vendor confirmed, the recommended one, why, "
        "what waiting costs, and where the answer flips."
    ),
    responses=error_responses(404, 422),
)
def get_recommendation(
    batch_id: str,
    processor_price_rwf_per_kg: float | None = Query(
        default=None, ge=0, le=100000, description="What-if: override the price of every processor buyer."
    ),
    sell_through_boost: float | None = Query(
        default=None, gt=0, le=5, description="What-if: multiply the sell-through boost of every discount."
    ),
    store: Store = Depends(get_store),
    config: Config = Depends(get_config),
) -> RecommendationOut:
    from salvage_engine import recommend

    from ..service import to_engine_batch

    batch = confirmed_or_422(store, batch_id)
    # The engine is given the confirmed condition and nothing about the photo check's estimate.
    engine_batch = to_engine_batch(
        batch.batch_id,
        batch.qty_kg,
        batch.confirmed_stage,
        batch.mold_flag,
        (store.now().date() - batch.created_on).days,
    )
    price = store.price_for(batch)
    context = price_what_if(
        config,
        processor_price_rwf_per_kg,
        sell_through_boost,
        normal_price=price.per_kg,
    )
    recommendation = recommend(engine_batch, context)
    return recommendation_out(
        batch_id,
        recommendation,
        tags=[PRICE_TAG_EXAMPLE] if not price.is_vendor_price else [],
        sale_price={"per_kg": price.per_kg, "source": price.source},
    )


@router.post(
    "/{batch_id}/act",
    response_model=ActOut,
    operation_id="act_on_batch",
    summary=(
        "Record what the vendor did, valued at the assumptions they were shown. "
        "Refused for a batch whose condition was never confirmed, for an option that is "
        "not allowed, and when the screen's figure no longer matches the server's."
    ),
    responses=error_responses(400, 404, 409, 422),
)
def act_on_batch(
    batch_id: str,
    payload: ActIn,
    store: Store = Depends(get_store),
    config: Config = Depends(get_config),
) -> ActOut:
    batch = confirmed_or_422(store, batch_id)
    if batch.handled:
        api_error(409, "batch_already_handled", f"{batch_id} is already marked as handled.")
    out = store.out(batch)
    value, assumptions = value_at(config, out, payload.strategy, payload.what_if())
    if value is None:
        api_error(
            400,
            "strategy_not_allowed",
            f"{payload.strategy} is not an available option for {batch_id}. "
            "Reload the recommendation and choose one of the options shown.",
        )
    if payload.expected_net_value is not None and abs(payload.expected_net_value - value) > VALUE_TOLERANCE:
        # The screen the vendor was looking at is out of date: the batch aged, a
        # parameter moved, or the price changed. Never record a figure they did not see.
        api_error(
            409,
            "recommendation_changed",
            f"The value of this option is now {round(value):,} RWF, not "
            f"{round(payload.expected_net_value):,} RWF. Reload the recommendation and check it again.",
        )
    try:
        return store.mark_handled(
            batch,
            payload.strategy,
            label=strategy_label(payload.strategy),
            net_value=value,
            # The weight the figure was computed for, copied here rather than read
            # back later. A correction afterwards must not restate this action.
            qty_kg=batch.qty_kg,
            sale_price_rwf_per_kg=out.effective_sale_price_rwf_per_kg,
            # What waiting one more day would have cost, at the same parameters the
            # value was computed at. Impact reports it, and must not recompute it once
            # the batch is handled and its price or weight may have been corrected.
            loss_if_wait_1d_rwf=waiting_loss_at(config, out, payload.what_if()),
            assumptions=assumptions,
            what_if=not payload.what_if().is_nominal(),
        )
    except BatchAlreadyHandled:
        # A concurrent request marked it between the check above and the write.
        api_error(409, "batch_already_handled", f"{batch_id} is already marked as handled.")


@router.patch(
    "/{batch_id}",
    response_model=BatchOut,
    operation_id="correct_batch",
    summary=(
        "Correct a batch's weight or confirmed condition. The photo check's estimate is never "
        "edited; the correction is recorded beside it, with the value it replaced."
    ),
    responses=error_responses(404, 410, 422),
)
def correct_batch(
    batch_id: str,
    payload: BatchUpdateIn,
    store: Store = Depends(get_store),
    config: Config = Depends(get_config),
) -> BatchOut:
    """Correct a batch, handled or not.

    A handled batch may be corrected: the vendor may have mis-tapped the condition
    before recording an action, and the honest fix is to correct the record, not to
    trap them with it. The recorded action keeps the value it was recorded at, and
    the history carries both events, so the correction is visible rather than a
    silent rewrite.
    """
    batch = batch_or_404(store, batch_id)
    updated = store.update(
        batch,
        qty_kg=payload.qty_kg,
        confirmed_stage=payload.confirmed_stage,
        sale_price_rwf_per_kg=payload.sale_price_rwf_per_kg,
    )
    return _enriched(updated, store, config)


@router.delete(
    "/{batch_id}",
    status_code=204,
    operation_id="remove_batch",
    summary=(
        "Remove a batch from stock. Its history is kept and the batch stops being listed, "
        "valued or counted; a recorded action on it is withdrawn from the session ledger "
        "and the withdrawal is recorded."
    ),
    responses=error_responses(404, 410),
)
def remove_batch(
    batch_id: str,
    reason: str = Query(default="removed by the vendor", max_length=200),
    store: Store = Depends(get_store),
) -> None:
    batch = batch_or_404(store, batch_id)
    store.remove(batch, reason=reason)


@router.get(
    "/{batch_id}/history",
    response_model=BatchHistoryOut,
    operation_id="get_batch_history",
    summary=(
        "Every recorded event for a batch, oldest first, including corrections and reversals. "
        "Unlike every other batch endpoint this one still answers for a removed batch: the "
        "history is what lets a vendor see what they deleted and what it had recorded."
    ),
    responses=error_responses(404),
)
def get_batch_history(batch_id: str, store: Store = Depends(get_store)) -> BatchHistoryOut:
    try:
        events = store.history(batch_id)
    except BatchNotFound:
        api_error(404, "batch_not_found", f"No batch {batch_id}.")
    return BatchHistoryOut(
        batch_id=batch_id,
        events=[
            BatchEventOut(at=event["at"], kind=event["kind"], detail=event.get("detail", {}))
            for event in events
        ],
    )
