"""Explanation sentences, built only from computed values.

A template fills in numbers that already exist in the recommendation data, so a
sentence cannot invent facts. A test pins that: every number in the sentence
must appear in the option data.
"""

from __future__ import annotations

from .models import Option, Strategy


def rwf(value: float) -> str:
    """Whole RWF with thin-space thousands separators, the only format in sentences."""
    return f"{round(value):,.0f}".replace(",", " ")


def recommendation_sentence(top: Option, runner_up: Option | None, *, severe_only: bool) -> str:
    if severe_only:
        return (
            "Not suitable for food or feed. "
            f"Composting avoids about {rwf(top.net_value)} RWF in disposal costs."
        )
    if runner_up is None:
        return f"{_verb(top)}. Expected to recover about {rwf(top.net_value)} RWF."
    delta = top.net_value - runner_up.net_value
    note = " after transport" if runner_up.buyer_id is not None and runner_up.net_value > 0 else ""
    return (
        f"{_verb(top)}. Expected to recover about {rwf(top.net_value)} RWF, "
        f"{rwf(delta)} RWF more than {_runner_phrase(runner_up)}{note}."
    )


def breakeven_sentence(top: Option, flip_at: float, parameter: str) -> str:
    if parameter == "processor_price":
        direction = "less" if top.strategy == Strategy.PROCESSOR else "more"
        return f"{_verb(top)} stays best unless the processor pays {rwf(flip_at)} RWF/kg or {direction}."
    return f"{_verb(top)} stays best unless discounting moves less than {flip_at:.2f}x as much per day."


def _verb(option: Option) -> str:
    return option.label.split(" and ")[0] if option.label else option.strategy


def _runner_phrase(runner_up: Option) -> str:
    if runner_up.strategy == Strategy.PROCESSOR:
        return "selling to the processor"
    if runner_up.strategy == Strategy.FEED:
        return "selling to the feed buyer"
    if runner_up.strategy == Strategy.COMPOST:
        return "composting"
    return runner_up.label.lower() if runner_up.label else runner_up.strategy
