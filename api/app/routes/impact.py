from fastapi import APIRouter, Depends

from ..schemas import ActOut, ImpactOut, ImpactTotals
from ..store import Store
from .batches import get_store

router = APIRouter(tags=["impact"])


@router.get(
    "/impact",
    response_model=ImpactOut,
    operation_id="get_impact",
    summary=(
        "Simulated headline plus the actions recorded in this session. Each entry is the "
        "engine's estimate of the option the vendor marked as handled for the confirmed "
        "condition: the app does not check that the action was carried out and records no sale."
    ),
)
def get_impact(store: Store = Depends(get_store)) -> ImpactOut:
    # This vendor's live actions, plus the batches they were recorded on. Both are
    # scoped by the authenticated vendor, so the totals describe one vendor's work.
    handled = [batch for batch in store.list_sorted() if batch.handled]
    ledger: list[ActOut] = store.ledger()
    return ImpactOut(
        headline=None,
        totals=ImpactTotals(
            batches_handled=len(handled),
            kg_handled=round(sum(batch.qty_kg for batch in handled), 2),
            expected_recovered_rwf=round(
                sum(entry.net_value or 0.0 for entry in ledger), 2
            ),
        ),
        session_ledger=ledger,
    )
