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
    """This vendor's live actions, plus the totals they add up to.

    Both figures come from the **action rows**, not from today's batch rows. Each
    action keeps the kilograms and the expected value it was recorded at, so a
    later correction to the batch changes neither. The audit found the two halves
    disagreeing: a batch handled at 40 kg / 13 060 RWF, then corrected to 10 kg,
    was reported as "10 kg handled, 13 060 RWF" -- two true numbers about
    different things, presented as one.

    An action recorded before this was stored (schema v3) has no quantity. Those
    are counted separately rather than filled in from today's weight, because the
    weight at the time is not known and a guess would be indistinguishable from a
    record.
    """
    ledger: list[ActOut] = store.ledger()
    recorded_kg = sum(entry.qty_kg for entry in ledger if entry.qty_kg is not None)
    unrecorded = sum(1 for entry in ledger if entry.qty_kg is None)
    # The waiting cost stored with each action, summed. The actions that have no
    # stored figure are counted, not estimated: the batch is handled by now and its
    # age has moved on, so computing one today would describe something else.
    waiting = [entry.loss_if_wait_1d_rwf for entry in ledger if entry.loss_if_wait_1d_rwf is not None]
    return ImpactOut(
        headline=None,
        totals=ImpactTotals(
            batches_handled=len(ledger),
            kg_handled=round(recorded_kg, 2),
            expected_recovered_rwf=round(sum(entry.net_value or 0.0 for entry in ledger), 2),
            actions_without_recorded_quantity=unrecorded,
            estimated_value_lost_waiting_rwf=round(sum(waiting), 2) if waiting else None,
            actions_without_recorded_waiting_loss=len(ledger) - len(waiting),
        ),
        session_ledger=ledger,
    )
