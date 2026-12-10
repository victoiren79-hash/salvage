from fastapi import APIRouter

from ..errors import api_error
from ..schemas import SimulateIn, SimulateOut
from . import error_responses

router = APIRouter(tags=["simulate"])


@router.post(
    "/simulate",
    response_model=SimulateOut,
    operation_id="run_simulation",
    summary="Run the vendor simulation with what-if overrides. The committed full-size results are the fallback.",
    responses=error_responses(422, 501),
)
def run_simulation(payload: SimulateIn) -> SimulateOut:
    api_error(501, "not_implemented", "The simulation endpoint arrives with the simulation.")
