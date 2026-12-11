"""Route modules. `error_responses` documents the uniform error body in OpenAPI."""

from typing import Any

from ..schemas import ErrorOut  # noqa: F401  (re-exported for route modules)

__all__ = ["error_responses"]


def error_responses(*status_codes: int) -> dict[int | str, dict[str, Any]]:
    return {
        code: {"model": ErrorOut, "description": f"Error {code}: {{code, message}}"}
        for code in status_codes
    }
