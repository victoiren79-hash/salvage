"""Vendor registration: the only endpoint that creates an identity.

A vendor registers once with a display name and receives a token. The token is
returned **once** and stored only as a hash, so it cannot be recovered later; a
vendor who loses it registers again, which is the honest trade for not storing a
recoverable secret.

Registration is deliberately open. This app has no invitation system and no admin,
and adding one would be a second thing to secure without a user who needs it. The
name is free text, length-bounded, and never used for authorization.
"""

from __future__ import annotations

from fastapi import APIRouter, Request

from .. import auth, db, ratelimit
from ..errors import api_error
from ..schemas import VendorIn, VendorOut

router = APIRouter(tags=["vendors"])


@router.post(
    "/vendors",
    response_model=VendorOut,
    status_code=201,
    operation_id="register_vendor",
    summary="Register a vendor and receive its bearer token. The token is shown once.",
    responses={
        422: {"description": "The name is missing or too long."},
        429: {"description": "Too many registrations from this client; see Retry-After."},
    },
)
def register_vendor(payload: VendorIn, request: Request) -> VendorOut:
    # Registration is open by design, so the only thing standing between a script
    # and 300 accounts was nothing at all. This is a per-client budget, not a
    # credential: a demo registers one stall and never notices it.
    limit = ratelimit.register_limit()
    if limit is not None:
        wait = ratelimit.limiter.acquire("vendors", ratelimit.client_ip(request.scope), limit)
        if wait:
            api_error(
                429,
                "rate_limited",
                f"Too many new stalls from this connection. Try again in {wait} "
                f"second{'s' if wait != 1 else ''}.",
            )
    connection = db.open_for_request(request.app.state.db_path, uri=request.app.state.db_uri)
    try:
        vendor, token = auth.register_vendor(connection, payload.name)
    except ValueError as exc:
        api_error(422, "invalid_request", str(exc))
    finally:
        connection.close()
    return VendorOut(vendor_id=vendor.vendor_id, name=vendor.name, token=token)
