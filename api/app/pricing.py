"""Which price the engine is given for a batch, and where that price came from.

The engine's `Context.normal_price_rwf_per_kg` is the vendor's normal selling
price: every retail option is a share of it, and the processor and feed offers are
compared against the revenue the stall would earn at it. Until v4 the API always
passed `config/prices.json` -- 1 000 RWF/kg, labelled example data -- for every
vendor and every batch. Advice computed at a price the vendor does not charge is
not advice about their business.

There are three sources, and the difference matters enough to be carried in the
API response rather than folded into one number:

* **vendor** -- the price entered on this batch. The authoritative case.
* **vendor_default** -- the vendor's saved default, used because this batch names
  no price. Still the vendor's own figure, just not entered for this batch.
* **example** -- `config/prices.json`. Not the vendor's figure at all. The API says
  so, and the screen must show it as an assumption.

**Where the alternative prices come from.** The processor, feed and compost prices
stay in `config/buyers.json` and are never derived from the vendor's retail price.
A processor pays for bulk produce to process, not a discount off a stall's price,
and inventing "the processor pays 64% of your price" would be a fabricated offer.
The vendor's price drives the *retail* revenue every other option is compared
against, which is exactly what the engine already does.

**Why nothing here converts between currencies.** The engine's arithmetic is
additive and multiplicative on one price, so it can run in any one currency,
provided the buyer prices are in that same unit. Currency conversion is decided
separately and recorded with each action; this module only answers "which number
is the vendor's price per kilogram".
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

PriceSource = Literal["vendor", "vendor_default", "example"]

VENDOR: PriceSource = "vendor"
VENDOR_DEFAULT: PriceSource = "vendor_default"
EXAMPLE: PriceSource = "example"


@dataclass(frozen=True)
class ResolvedPrice:
    """The per-kilogram price to value a batch at, and where it came from."""

    per_kg: float
    source: PriceSource

    @property
    def is_vendor_price(self) -> bool:
        """True when the figure is the vendor's own, not the configured example."""
        return self.source != EXAMPLE


def resolve(
    batch_price: float | None,
    vendor_default: float | None,
    example_price: float,
) -> ResolvedPrice:
    """The price for one batch, by the precedence above.

    `example_price` is required: there is no case where no price exists. It is the
    configured example, and the `source` field is what stops it being mistaken for
    the vendor's.
    """
    if batch_price is not None and batch_price > 0:
        return ResolvedPrice(per_kg=float(batch_price), source="vendor")
    if vendor_default is not None and vendor_default > 0:
        return ResolvedPrice(per_kg=float(vendor_default), source="vendor_default")
    return ResolvedPrice(per_kg=float(example_price), source="example")


def resolve_for_new_batch(
    entered: float | None,
    vendor_default: float | None,
    example_price: float,
) -> ResolvedPrice:
    """The price to store for a batch being added.

    The batch records `entered` exactly as given -- NULL when the vendor named
    none -- and this resolution decides what the response reports as effective.
    Storing the fallback on the row would make an example price indistinguishable
    from the vendor's own figure later, which is the confusion this module exists
    to prevent.
    """
    return resolve(entered, vendor_default, example_price)
