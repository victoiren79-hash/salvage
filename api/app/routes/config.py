from fastapi import APIRouter, Depends, Request

from ..config import Config
from ..schemas import ConfigOut

router = APIRouter(tags=["config"])


def config_for(request: Request) -> Config:
    """The loaded config from app state. Distinct from the route handler below.

    These two used to share the name `get_config`, one shadowing the other: the
    dependency resolved to the handler, which happened to work because both return
    the same value, and mypy reported the redefinition. The names are now separate.
    """
    return request.app.state.config


@router.get(
    "/config",
    response_model=ConfigOut,
    operation_id="get_config",
    summary="The assumptions, buyers and prices the engine uses, exactly as configured.",
)
def get_config(config: Config = Depends(config_for)) -> ConfigOut:
    return ConfigOut(**config.raw)
