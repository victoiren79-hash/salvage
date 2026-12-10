from fastapi import APIRouter, Depends

from ..schemas import ActOut, ImpactOut, ImpactTotals
from ..store import Store
from .batches import get_store

router = APIRouter(tags=["impact"])


@router.get(
    "/impact",
    response_model=ImpactOut,
    operation_id="get_impact",
    summary="Simulated headline plus what the vendor actually acted on this session.",
)
def get_impact(store: Store = Depends(get_store)) -> ImpactOut:
    handled = [batch for batch in store.batches.values() if batch.handled]
    ledger: list[ActOut] = list(store.ledger)
    return ImpactOut(
        headline=None,
        totals=ImpactTotals(
            batches_handled=len(handled),
            kg_handled=sum(batch.qty_kg for batch in handled),
            expected_recovered_rwf=None,
        ),
        session_ledger=ledger,
    )
