from fastapi import APIRouter, Depends

from ..schemas import DemoResetOut
from ..store import Store
from .batches import get_store

router = APIRouter(tags=["demo"])


@router.post(
    "/demo/reset",
    response_model=DemoResetOut,
    operation_id="reset_demo",
    summary="Reload the seeded demo vendor and clear the session ledger.",
)
def reset_demo(store: Store = Depends(get_store)) -> DemoResetOut:
    return DemoResetOut(batches=store.reset())
