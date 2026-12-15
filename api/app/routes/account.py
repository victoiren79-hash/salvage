"""The vendor's own account: who they are, their saved price, and their currency.

Registration creates an identity and returns a token. This module is where that
identity is read and changed afterwards, and it is deliberately scoped: every
function takes the authenticated `vendor_id` from `current_vendor` and passes it to
a repository query that filters on it. There is no path here where a caller names
another vendor.

**Why the profile exists at all.** Before it, a vendor had a name and nothing else.
Their selling price had to be retyped on every batch. It is a property of the
stall, not of one batch, so it lives on the vendor row.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request

from .. import auth, currency, db, repository
from ..auth import Vendor, clean_name, current_vendor
from ..config import Config
from ..errors import api_error
from ..schemas import CurrencyOut, RateOut, VendorProfileOut, VendorSettingsIn
from . import error_responses

router = APIRouter(tags=["vendors"])


def profile_out(profile: dict, *, example_price: float) -> VendorProfileOut:
    """The account as the API reports it, with the example price beside it.

    `example_sale_price_rwf_per_kg` is included so a screen can show a fallback as a
    fallback. Without it, a vendor whose batch carries no price sees a number and
    has no way to know whose number it is.
    """
    return VendorProfileOut(
        vendor_id=profile["vendor_id"],
        name=profile["name"],
        currency=profile["currency"],
        default_sale_price_rwf_per_kg=profile["default_sale_price_rwf_per_kg"],
        example_sale_price_rwf_per_kg=example_price,
        created_at=profile["created_at"],
    )


@router.get(
    "/vendors/me",
    response_model=VendorProfileOut,
    operation_id="get_vendor_profile",
    summary="This vendor's account: display name and saved price per kilogram.",
    responses=error_responses(401),
)
def get_vendor_profile(
    request: Request, vendor: Vendor = Depends(current_vendor)
) -> VendorProfileOut:
    connection = db.open_for_request(request.app.state.db_path, uri=request.app.state.db_uri)
    try:
        profile = repository.vendor_profile(connection, vendor.vendor_id)
    finally:
        connection.close()
    config: Config = request.app.state.config
    return profile_out(profile, example_price=config.prices.normal_price_rwf_per_kg)


@router.patch(
    "/vendors/me",
    response_model=VendorProfileOut,
    operation_id="update_vendor_profile",
    summary=(
        "Change this vendor's display name or saved price per kilogram. A change never "
        "restates an existing batch or a recorded action."
    ),
    responses=error_responses(401, 422),
)
def update_vendor_profile(
    payload: VendorSettingsIn,
    request: Request,
    vendor: Vendor = Depends(current_vendor),
) -> VendorProfileOut:
    """Save the settings the vendor changed, and only those.

    The name is normalised with the same rules as registration, so an account cannot
    be renamed into something registration would have refused.
    """
    connection = db.open_for_request(request.app.state.db_path, uri=request.app.state.db_uri)
    try:
        name = None
        if payload.name is not None:
            try:
                name = clean_name(payload.name)
            except ValueError as exc:
                api_error(422, "invalid_request", str(exc))
        if payload.currency is not None:
            repository.set_vendor_currency(connection, vendor.vendor_id, payload.currency)
        if payload.new_password is not None:
            try:
                auth.set_password(
                    connection,
                    vendor.vendor_id,
                    payload.new_password,
                    current=payload.current_password,
                )
            except auth.PasswordError as exc:
                api_error(422, "invalid_password", str(exc))
        profile = repository.update_vendor(
            connection,
            vendor.vendor_id,
            name=name,
            default_sale_price_rwf_per_kg=payload.default_sale_price_rwf_per_kg,
        )
    finally:
        connection.close()
    config: Config = request.app.state.config
    return profile_out(profile, example_price=config.prices.normal_price_rwf_per_kg)


POLICY = (
    "Your records are kept in Rwandan francs, which is the currency every calculation uses. "
    "Choosing USD changes how amounts are shown, not what is stored. Dollars are worked out "
    "from a published rate, and each recorded action keeps the rate it was recorded at, so "
    "changing the rate never changes an old record."
)


@router.get(
    "/currency",
    response_model=CurrencyOut,
    operation_id="get_currency",
    summary=(
        "This vendor's display currency, the rate behind any conversion, and the date it "
        "was published. Public parts of the rate are the same for every vendor."
    ),
    responses=error_responses(401),
)
def get_currency(request: Request, vendor: Vendor = Depends(current_vendor)) -> CurrencyOut:
    """The currency settings, with the rate and its date.

    The rate is served with every conversion the API performs, so a screen can say
    "at 1 478.66 RWF per US$, published 14 Dec 2026" rather than presenting a
    dollar figure with no provenance.
    """
    connection = db.open_for_request(request.app.state.db_path, uri=request.app.state.db_uri)
    try:
        profile = repository.vendor_profile(connection, vendor.vendor_id)
    finally:
        connection.close()
    rate = request.app.state.exchange_rate
    return CurrencyOut(
        currency=profile["currency"],
        supported=list(currency.SUPPORTED),
        rate=RateOut(
            rwf_per_usd=rate.rwf_per_usd,
            retrieved_at=rate.retrieved_at,
            provider=rate.provider,
            source=rate.source,
        ),
        policy=POLICY,
    )
