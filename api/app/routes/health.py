from fastapi import APIRouter, Request

from .. import __version__
from ..schemas import HealthOut

router = APIRouter(tags=["health"])


@router.get(
    "/health",
    response_model=HealthOut,
    operation_id="health",
    summary="Warm-up ping. Call on app load so a sleeping free-tier backend wakes early.",
)
def health(request: Request) -> HealthOut:
    return HealthOut(version=__version__, model_loaded=getattr(request.app.state, "inference", None) is not None)
