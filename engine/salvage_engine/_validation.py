"""Small validation helpers shared by the value types and the config parsers."""

from __future__ import annotations

import math


def number(name: str, value: object) -> float:
    """A real, finite number as a float. Booleans are not numbers here."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise TypeError(f"{name} must be a number, got {type(value).__name__}")
    value = float(value)
    if not math.isfinite(value):
        raise ValueError(f"{name} must be finite, got {value!r}")
    return value


def non_negative(name: str, value: object) -> float:
    value = number(name, value)
    if value < 0.0:
        raise ValueError(f"{name} must not be negative, got {value!r}")
    return value


def count(name: str, value: object) -> int:
    """A whole number that is zero or more."""
    if isinstance(value, bool) or not isinstance(value, int):
        raise TypeError(f"{name} must be a whole number, got {type(value).__name__}")
    if value < 0:
        raise ValueError(f"{name} must not be negative, got {value!r}")
    return value


def text(name: str, value: object) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{name} must be a non-empty string")
    return value
