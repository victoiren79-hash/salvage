"""Currency: one unit of record, one rate, and a presentation conversion that says so.

**The unit of record is RWF.** The engine, `config/prices.json`,
`config/buyers.json`, every money column in the database and every recorded action
are in Rwandan francs. That is not incidental: the engine's arithmetic compares a
stall's retail revenue against a processor's offer, both in one currency, and the
config files are written in RWF.

**USD is a display currency.** A vendor who chooses USD sees every figure converted
from the RWF it is stored as. Nothing is stored in dollars. Storing a USD value
would tie a row to the rate of the day it was written and make two batches
incomparable; converting on display keeps the record exact and the comparison
sound.

**The rate has one source and a date.** `config/currency.json` carries a published
rate, the provider, and the moment it was retrieved. It is a committed snapshot
rather than a live call, deliberately:

* a live feed would make one screen show two different figures on two loads;
* a report could not be reproduced;
* a demo would acquire a failure mode it does not need.

A converted figure is always shown with the retrieval date and the rate, so a stale
rate is visible rather than silent. Updating the file is a one-line commit.

**History is never re-converted.** An action stores the rate in force when it was
recorded (`actions.exchange_rate`). Its USD figure is that action's RWF value
divided by *that* rate, so it does not move when the file is updated. Money
recorded before the vendor chose a currency was recorded in RWF under the same
rate-free guarantee: it is shown in RWF, because that is the only unit that is
certainly true about it.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

Currency = Literal["RWF", "USD"]

SUPPORTED: tuple[Currency, ...] = ("RWF", "USD")
RWF: Currency = "RWF"
USD: Currency = "USD"
"""RWF is the unit of record; USD is a display conversion. See the module docstring."""

DEFAULT = RWF

CURRENCY_FILE = Path(__file__).resolve().parents[2] / "config" / "currency.json"

MINOR_UNITS: dict[str, int] = {"RWF": 0, "USD": 2}
"""Decimal places each currency is shown with. RWF has no subdivision in practice."""

SYMBOLS: dict[str, str] = {"RWF": "RWF", "USD": "US$"}


class CurrencyRateError(RuntimeError):
    """The committed rate file is missing or unreadable."""


@dataclass(frozen=True)
class ExchangeRate:
    """A dated RWF-per-USD rate, with the source that published it."""

    rwf_per_usd: float
    source: str
    retrieved_at: str
    provider: str

    def __post_init__(self) -> None:
        if not (self.rwf_per_usd > 0):
            raise CurrencyRateError("the exchange rate must be above 0")

    @property
    def usd_per_rwf(self) -> float:
        return 1.0 / self.rwf_per_usd

    def to_display(self, rwf: float, currency: str) -> float:
        """An RWF amount as the vendor's chosen currency, unrounded.

        RWF is returned untouched: it is the unit of record, so there is nothing to
        convert and nothing to lose in a round trip.
        """
        if currency == USD:
            return rwf * self.usd_per_rwf
        return rwf

    def from_display(self, amount: float, currency: str) -> float:
        """A displayed amount back to RWF, for the round trip a USD price entry needs.

        The API accepts prices in RWF today, so this is the definition a USD entry
        would use; having it here keeps the two directions in one place and testable
        against each other.
        """
        if currency == USD:
            return amount * self.rwf_per_usd
        return amount


def load_rate(path: Path | None = None) -> ExchangeRate:
    """The committed rate, or `CurrencyRateError` with the file named."""
    target = path or CURRENCY_FILE
    try:
        raw: dict[str, Any] = json.loads(target.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise CurrencyRateError(f"the exchange-rate file is unreadable: {target}") from exc
    try:
        return ExchangeRate(
            rwf_per_usd=float(raw["rwf_per_usd"]),
            source=str(raw["source"]),
            retrieved_at=str(raw["retrieved_at"]),
            provider=str(raw.get("provider", "")),
        )
    except (KeyError, TypeError, ValueError) as exc:
        raise CurrencyRateError(f"the exchange-rate file is missing a required field: {target}") from exc


def parse_currency(value: object) -> Currency:
    """A supported currency code, or `ValueError` naming the ones that are."""
    text = str(value).strip().upper()
    if text == "RWF":
        return RWF
    if text == "USD":
        return USD
    raise ValueError(f"unsupported currency {value!r}; expected one of {', '.join(SUPPORTED)}")


def format_money(amount_rwf: float, currency: str, rate: ExchangeRate) -> str:
    """An RWF amount as text in `currency`, the way the API reports it.

    The server formats nothing for display -- the web app does -- but the API does
    report the converted figure and the unit it is in, and this keeps the two ends
    from disagreeing about the rounding rule. RWF is whole francs; USD is cents.
    """
    shown = rate.to_display(amount_rwf, currency)
    places = MINOR_UNITS.get(currency, 0)
    rounded = round(shown, places)
    if places == 0:
        return f"{rounded:,.0f} RWF"
    return f"US$ {rounded:,.2f}"


@dataclass(frozen=True)
class MoneyIn:
    """One RWF figure and its display form, sent together so a screen cannot guess."""

    rwf: float
    display: float
    currency: str


def present(amount_rwf: float | None, currency: str, rate: ExchangeRate) -> MoneyIn | None:
    """Pair a stored RWF amount with its converted display value."""
    if amount_rwf is None:
        return None
    return MoneyIn(
        rwf=float(amount_rwf),
        display=round(rate.to_display(amount_rwf, currency), MINOR_UNITS.get(currency, 0)),
        currency=currency,
    )
