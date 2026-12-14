"""Vendor accounts: create a stall, sign in, sign out.

The audit found the first screen exposed a **"use an existing token"** box: a
developer escape hatch shown to vendors, duplicating account creation and asking them
to paste a credential they were never given. And behind it there was no sign-in at
all -- registration was the only path, so a vendor who lost their token lost the
stall, and "sign out" only deleted the browser's copy of a credential that stayed
valid forever.

So this module provides the three actions the product promises, and nothing a vendor
has to think about:

* **`POST /vendors`** creates the stall and opens a session. The token is the
  client's, not the vendor's concern: it is returned once and stored by the app.
* **`POST /vendors/session`** signs in with the stall name and password.
* **`DELETE /vendors/session`** signs out, **revoking** the session server-side so
  the credential stops working. That is the part the old code could not do.

Registration stays open by design and is rate-limited. It returns the display name a
vendor chose; it never returns a token hash, a password, or anything about another
vendor.
"""

from __future__ import annotations

from fastapi import APIRouter, Header, Request

from .. import auth, db, ratelimit
from ..errors import api_error
from ..schemas import SignInIn, VendorIn, VendorSessionOut
from . import error_responses

router = APIRouter(tags=["vendors"])


@router.post(
    "/vendors",
    response_model=VendorSessionOut,
    status_code=201,
    operation_id="register_vendor",
    summary="Create a stall and sign in. The token is the app's; the vendor needs only their name and password.",
    responses={
        422: {"description": "The name or password is missing, too long or unusable."},
        429: {"description": "Too many registrations from this client; see Retry-After."},
    },
)
def register_vendor(payload: VendorIn, request: Request) -> VendorSessionOut:
    # Registration is open by design, so the only thing between a script and 300
    # accounts was nothing at all. A per-client budget, not a credential.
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
        vendor, token = auth.register_vendor(
            connection, payload.name, password=payload.password
        )
    except auth.PasswordError as exc:
        api_error(422, "invalid_request", str(exc))
    except ValueError as exc:
        api_error(422, "invalid_request", str(exc))
    finally:
        connection.close()
    return VendorSessionOut(vendor_id=vendor.vendor_id, name=vendor.name, token=token)


@router.post(
    "/vendors/session",
    response_model=VendorSessionOut,
    operation_id="sign_in",
    summary="Sign in to an existing stall with its name and password.",
    responses={
        401: {"description": "The name and password do not match a stall."},
        409: {"description": "More than one stall has this name, so the sign-in is ambiguous."},
        429: {"description": "Too many attempts from this client; see Retry-After."},
    },
)
def sign_in(payload: SignInIn, request: Request) -> VendorSessionOut:
    """Check a name and password, and open a session.

    Failures are one answer. "No such stall" and "wrong password" are both
    `invalid_credentials`, because distinguishing them tells an attacker which stall
    names exist. The rate limit is what makes guessing names impractical.
    """
    limit = ratelimit.sign_in_limit()
    if limit is not None:
        wait = ratelimit.limiter.acquire("signin", ratelimit.client_ip(request.scope), limit)
        if wait:
            api_error(
                429,
                "rate_limited",
                f"Too many sign-in attempts. Try again in {wait} second{'s' if wait != 1 else ''}.",
            )
    connection = db.open_for_request(request.app.state.db_path, uri=request.app.state.db_uri)
    try:
        found = auth.sign_in(connection, payload.name, payload.password)
    except auth.AmbiguousVendor:
        api_error(
            409,
            "ambiguous_stall_name",
            "More than one stall uses that name. A sign-in cannot tell which is yours.",
        )
    finally:
        connection.close()
    if found is None:
        api_error(
            401,
            "invalid_credentials",
            "That stall name and password do not match. Check both and try again.",
        )
    vendor, token = found
    return VendorSessionOut(vendor_id=vendor.vendor_id, name=vendor.name, token=token)


@router.delete(
    "/vendors/session",
    status_code=204,
    operation_id="sign_out",
    summary=(
        "Sign out: revoke this session. The token stops working immediately, rather "
        "than only being deleted from the browser."
    ),
    responses={401: {"description": "The token is not recognised or was already revoked."}},
)
def sign_out(request: Request, authorization: str | None = Header(default=None)) -> None:
    """Revoke the caller's session.

    Deliberately not idempotent-with-200: a client that reaches here must have had a
    token, so a token that is unknown or already revoked is a 401 and the app clears
    its copy regardless. Deleting the session rather than the account is the point --
    a vendor keeps every record.
    """
    from ..auth import _bearer  # the same parse the dependency uses

    token = _bearer(authorization)
    if not token:
        api_error(401, "authentication_required", "Send the token you want to revoke.")
    connection = db.open_for_request(request.app.state.db_path, uri=request.app.state.db_uri)
    try:
        vendor = auth.vendor_for_token(connection, token)
        if vendor is None:
            api_error(401, "invalid_token", "That token is not recognised. Sign in again.")
        auth.revoke_session(connection, token)
    finally:
        connection.close()


@router.delete(
    "/vendors/session/all",
    status_code=200,
    operation_id="sign_out_everywhere",
    summary="End every session of this stall, on every device.",
    responses=error_responses(401),
)
def sign_out_everywhere(
    request: Request, authorization: str | None = Header(default=None)
) -> dict[str, int]:
    """Revoke all of this vendor's sessions. Requires a valid token to prove ownership."""
    from ..auth import _bearer

    token = _bearer(authorization)
    if not token:
        api_error(401, "authentication_required", "Sign in first.")
    connection = db.open_for_request(request.app.state.db_path, uri=request.app.state.db_uri)
    try:
        vendor = auth.vendor_for_token(connection, token)
        if vendor is None:
            api_error(401, "invalid_token", "That token is not recognised. Sign in again.")
        ended = auth.revoke_all_sessions(connection, vendor.vendor_id)
    finally:
        connection.close()
    return {"ended": ended}
