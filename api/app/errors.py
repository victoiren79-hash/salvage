"""One error shape for every failure: ``{"detail": {"code": ..., "message": ...}}``.

The frontend maps codes to friendly copy, so a new failure mode needs a new
code here and in `ErrorDetail`, never a new response shape.
"""

from __future__ import annotations

from typing import NoReturn

from fastapi import HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException


def api_error(status_code: int, code: str, message: str) -> NoReturn:
    raise HTTPException(status_code=status_code, detail={"code": code, "message": message})


async def http_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    # Starlette's base class covers its own routing errors and FastAPI's subclass alike.
    assert isinstance(exc, StarletteHTTPException)
    detail = exc.detail
    if not (isinstance(detail, dict) and "code" in detail):
        detail = {"code": "http_error", "message": str(detail)}
    return JSONResponse(status_code=exc.status_code, content={"detail": detail}, headers=exc.headers)


async def validation_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, RequestValidationError)
    first: dict = exc.errors()[0] if exc.errors() else {}
    where = ".".join(str(part) for part in first.get("loc", ()) if part != "body")
    message = str(first.get("msg", "Invalid request")).removeprefix("Value error, ")
    if where:
        message = f"{where}: {message}"
    return JSONResponse(
        status_code=422, content={"detail": {"code": "invalid_request", "message": message}}
    )
