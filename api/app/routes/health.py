from fastapi import APIRouter, Request

from .. import __version__, db
from ..schemas import HealthOut

router = APIRouter(tags=["health"])


@router.get(
    "/health",
    response_model=HealthOut,
    operation_id="health",
    summary="Warm-up ping and readiness check. Call on app load so a sleeping free-tier backend wakes early.",
)
def health(request: Request) -> HealthOut:
    """Liveness *and* storage readiness.

    `storage_ready` is the part that matters: a process can be up while its
    database is missing, corrupt, or from a newer build, and the app would then
    answer every stock read with an error. A deploy should check this field
    rather than treating a 200 as "ready".
    """
    return HealthOut(
        version=__version__,
        model_loaded=getattr(request.app.state, "inference", None) is not None,
        storage_ready=db.is_reachable(request.app.state.db_path, uri=request.app.state.db_uri),
    )
