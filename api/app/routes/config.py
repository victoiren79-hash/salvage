from fastapi import APIRouter, Depends, Request

from ..config import Config
from ..schemas import ConfigOut

router = APIRouter(tags=["config"])


def get_config(request: Request) -> Config:
    return request.app.state.config


@router.get(
    "/config",
    response_model=ConfigOut,
    operation_id="get_config",
    summary="The assumptions, buyers and prices the engine uses, exactly as configured.",
)
def get_config(config: Config = Depends(get_config)) -> ConfigOut:
    return ConfigOut(**config.raw)
