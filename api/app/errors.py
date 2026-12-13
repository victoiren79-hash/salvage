"""One error shape for every failure: ``{"detail": {"code": ..., "message": ...}}``.

The frontend maps codes to friendly copy, so a new failure mode needs a new
code here and in `ErrorDetail`, never a new response shape.

`storage_unavailable` exists because of an audit finding: with the old in-memory
store, a database that could not be read looked exactly like a vendor with no
stock. An empty inventory is a legitimate answer, so a *failed read* must not be
able to produce it. It is a 503 with its own code, which the frontend renders as
an error, never as "you have nothing".
"""

from __future__ import annotations

import json
import re
import sqlite3
from typing import NoReturn

from fastapi import HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException


def api_error(status_code: int, code: str, message: str) -> NoReturn:
    raise HTTPException(status_code=status_code, detail={"code": code, "message": message})


def error_body(code: str, message: str) -> bytes:
    """The one error shape as bytes, for code that must answer without raising.

    `api_error` is the usual path, but the body-size middleware sits below the
    exception handlers and has to write the response itself. Sharing this builder
    means the middleware cannot invent a second shape.
    """
    return json.dumps({"detail": {"code": code, "message": message}}).encode("utf-8")


REQUEST_ERROR_CODES = frozenset({"batch_unconfirmed"})
"""Codes a request model raises for itself, kept in the error body instead of invalid_request."""


async def http_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    # Starlette's base class covers its own routing errors and FastAPI's subclass alike.
    assert isinstance(exc, StarletteHTTPException)
    # `detail` is whatever the raiser passed: our own {code, message} dict, or a
    # plain string from Starlette's routing (404, 405). Normalise both to the one
    # shape before it reaches the client.
    raw = exc.detail
    detail: dict[str, str] = (
        {"code": str(raw["code"]), "message": str(raw.get("message", ""))}
        if isinstance(raw, dict) and "code" in raw
        else {"code": "http_error", "message": str(raw)}
    )
    headers = dict(exc.headers or {})
    if exc.status_code == 429 and "retry-after" not in {key.lower() for key in headers}:
        # A client that is told to slow down should be told for how long. The message
        # already says it in words; the header is what a library reads.
        match = re.search(r"(\d+) second", detail["message"])
        headers["Retry-After"] = match.group(1) if match else "60"
    return JSONResponse(status_code=exc.status_code, content={"detail": detail}, headers=headers or None)


async def validation_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, RequestValidationError)
    first: dict = exc.errors()[0] if exc.errors() else {}
    where = ".".join(str(part) for part in first.get("loc", ()) if part != "body")
    message = str(first.get("msg", "Invalid request")).removeprefix("Value error, ")
    if where:
        message = f"{where}: {message}"
    # A request model may name its own code (PydanticCustomError); the rest are invalid_request.
    code = str(first.get("type")) if first.get("type") in REQUEST_ERROR_CODES else "invalid_request"
    return JSONResponse(status_code=422, content={"detail": {"code": code, "message": message}})


async def storage_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """A database failure is 503 with its own code, never an empty result.

    The message deliberately does not include the SQLite text: it can carry file
    paths, and it is of no use to a vendor. The server log has it.
    """
    assert isinstance(exc, sqlite3.Error)
    return JSONResponse(
        status_code=503,
        content={
            "detail": {
                "code": "storage_unavailable",
                "message": (
                    "The stock database could not be read, so nothing here can be trusted. "
                    "This is not an empty inventory. Try again shortly."
                ),
            }
        },
    )
