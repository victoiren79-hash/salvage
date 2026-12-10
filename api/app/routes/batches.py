from fastapi import APIRouter, Depends, Query, Request

from ..errors import api_error
from ..schemas import ActIn, ActOut, BatchIn, BatchListOut, BatchOut, RecommendationOut
from ..store import Batch, Store
from . import error_responses

router = APIRouter(prefix="/batches", tags=["batches"])

SORT_DESCRIPTION = "Most likely to be severely spoiled first"


def get_store(request: Request) -> Store:
    return request.app.state.store


def batch_or_404(store: Store, batch_id: str) -> Batch:
    batch = store.batches.get(batch_id)
    if batch is None:
        api_error(404, "batch_not_found", f"No batch {batch_id}.")
    return batch


@router.get(
    "",
    response_model=BatchListOut,
    operation_id="list_batches",
    summary="Stock, most urgent first.",
)
def list_batches(store: Store = Depends(get_store)) -> BatchListOut:
    today = store.now().date()
    return BatchListOut(
        batches=[batch.out(today) for batch in store.list_sorted()],
        money_at_risk_tomorrow_rwf=None,
        sort=SORT_DESCRIPTION,
    )


@router.post(
    "",
    response_model=BatchOut,
    status_code=201,
    operation_id="create_batch",
    summary="Add a scanned batch to stock.",
    responses=error_responses(422),
)
def create_batch(payload: BatchIn, store: Store = Depends(get_store)) -> BatchOut:
    return store.create(payload).out(store.now().date())


@router.get(
    "/{batch_id}",
    response_model=BatchOut,
    operation_id="get_batch",
    responses=error_responses(404, 422),
)
def get_batch(batch_id: str, store: Store = Depends(get_store)) -> BatchOut:
    return batch_or_404(store, batch_id).out(store.now().date())


@router.get(
    "/{batch_id}/recommendation",
    response_model=RecommendationOut,
    operation_id="get_recommendation",
    summary="Ranked options, the recommended one, why, what waiting costs, and where the answer flips.",
    responses=error_responses(404, 422, 501),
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
) -> RecommendationOut:
    batch_or_404(store, batch_id)
    api_error(501, "not_implemented", "Recommendations arrive once the engine is wired to the API.")


@router.post(
    "/{batch_id}/act",
    response_model=ActOut,
    operation_id="act_on_batch",
    summary="Record what the vendor did. Marks the batch handled and updates the session ledger.",
    responses=error_responses(404, 409, 422, 501),
)
def act_on_batch(batch_id: str, payload: ActIn, store: Store = Depends(get_store)) -> ActOut:
    batch = batch_or_404(store, batch_id)
    if batch.handled:
        api_error(409, "batch_already_handled", f"{batch_id} is already marked as handled.")
    return store.mark_handled(batch, payload.strategy, label=None, net_value=None)
