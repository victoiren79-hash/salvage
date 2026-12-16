"""Starter inventory: the sample stock a visitor opens the app with.

The audit found `POST /demo/reset` unauthenticated and destructive: a single
request from anyone wiped every vendor's batch and ledger. On a public deployment
that is a denial of service with no upside.

The sample batches are marked (`is_demo` in the schema), so the useful part is
separable from the dangerous part:

* `POST /demo/reset` requires `SALVAGE_DEMO_RESET_TOKEN` to match the
  `X-Demo-Token` header. Without the variable set the endpoint is **disabled**, so
  a deployment that forgets to configure it is safe by default rather than open.
* A vendor who wants the sample stock gone does not need the reset at all: they
  remove the sample batches individually like any other batch. The reset exists
  for whoever runs the stall, not for the vendor.

Nothing here can widen what a vendor already controls: removing their own batch
is a normal operation and stays available. The old `demo` names are kept on the
wire so existing clients do not break; the app calls this stock “Sample”.
"""

from __future__ import annotations

import hmac
import os

from fastapi import APIRouter, Depends, Header, Request

from .. import auth, db, starter
from ..errors import api_error
from ..schemas import DemoResetOut, VendorSessionOut
from ..store import Store
from .batches import get_store

router = APIRouter(tags=["demo"])

RESET_TOKEN_ENV = "SALVAGE_DEMO_RESET_TOKEN"
SESSION_ENV = "SALVAGE_STARTER_STALL"


def _reset_token() -> str | None:
    token = os.environ.get(RESET_TOKEN_ENV)
    return token or None


def starter_stall_enabled() -> bool:
    """True unless the deployment explicitly turns the open stall off.

    SALVAGE opens in a working stall so a visitor can use the tool without an
    account. A deployment with real vendor accounts can set
    `SALVAGE_STARTER_STALL=0` and this door closes; registration and sign-in are
    untouched.
    """
    raw = os.environ.get(SESSION_ENV)
    if raw is None:
        return True
    return raw.strip().lower() not in {"0", "false", "no", "off"}


@router.post(
    "/stall/session",
    response_model=VendorSessionOut,
    operation_id="open_stall",
    summary="Open the starter stall. No account, name or password is required.",
    responses={
        403: {"description": "The open stall is disabled on this deployment."},
        503: {"description": "The starter stall is not available."},
    },
)
def open_stall(request: Request) -> VendorSessionOut:
    """Open the starter stall.

    The server mints a token for the starter vendor at startup and this endpoint
    hands it out. It can only ever resolve to that one vendor: no caller input is
    involved, so it cannot be pointed at someone else's records.

    If that startup token has been rotated out from under this process (a second
    process starting against the same file, for example), this mints a normal
    session for the same vendor instead of leaving every visitor at a 503. The
    result is still the starter stall, never a caller-chosen account. A deployment
    with real accounts sets `SALVAGE_STARTER_STALL=0`.
    """
    if not starter_stall_enabled():
        api_error(
            403,
            "starter_stall_disabled",
            "The open stall is disabled on this deployment. Create a stall to use the app.",
        )
    connection = db.open_for_request(request.app.state.db_path, uri=request.app.state.db_uri)
    try:
        token = request.app.state.demo_token
        vendor = auth.vendor_for_token(connection, token)
        if vendor is None:
            token = auth.open_session(connection, auth.DEMO_VENDOR_ID)
            vendor = auth.vendor_for_token(connection, token)
    finally:
        connection.close()
    if vendor is None:
        api_error(503, "starter_unavailable", "The stall is not available right now. Try again.")
    return VendorSessionOut(vendor_id=vendor.vendor_id, name=vendor.name, token=token)


@router.post(
    "/stall/sample",
    response_model=DemoResetOut,
    operation_id="load_sample_stock",
    summary="Load the sample batches into the starter stall, at the visitor's request.",
    responses={
        403: {"description": "Only the starter stall can load the samples."},
    },
)
def load_sample_stock(
    request: Request,
    vendor: auth.Vendor = Depends(auth.current_vendor),
) -> DemoResetOut:
    """Put the three sample batches into the stall.

    The app opens empty, so a first-time visitor sees only their own work. This is
    the explicit "show me how it works" action on that empty screen. It is
    idempotent, and it refuses any stall other than the starter one, so a real
    account cannot fill its ledger with sample produce by accident.
    """
    if vendor.vendor_id != auth.DEMO_VENDOR_ID:
        api_error(403, "sample_stock_unavailable", "Sample stock belongs to the starter stall only.")
    connection = db.open_for_request(request.app.state.db_path, uri=request.app.state.db_uri)
    try:
        created = starter.seed_starter_stock(connection, request.app.state.config)
    finally:
        connection.close()
    return DemoResetOut(batches=created)


def require_demo_token(x_demo_token: str | None = Header(default=None)) -> None:
    """Allow the reset only with the configured token. Unconfigured means disabled."""
    expected = _reset_token()
    if expected is None:
        api_error(
            503,
            "demo_reset_disabled",
            "The demo reset is disabled on this deployment. Set "
            f"{RESET_TOKEN_ENV} to enable it, or remove the sample batches individually.",
        )
    # Compare in constant time: the token is a shared secret.
    if x_demo_token is None or not hmac.compare_digest(x_demo_token, expected):
        api_error(403, "demo_reset_forbidden", "The demo reset needs the correct X-Demo-Token header.")


@router.post(
    "/demo/reset",
    response_model=DemoResetOut,
    operation_id="reset_demo",
    summary=(
        "Reload the starter stock and clear the session ledger. Requires "
        f"{RESET_TOKEN_ENV}; disabled when it is unset."
    ),
    dependencies=[Depends(require_demo_token)],
    responses={
        403: {"description": "Wrong or missing X-Demo-Token."},
        503: {"description": "The reset is disabled on this deployment."},
    },
)
def reset_demo(store: Store = Depends(get_store)) -> DemoResetOut:
    """Re-mark the sample stock unhandled and withdraw the actions recorded on it.

    The sample batches are no longer re-created (they are seeded once, at start), so
    this is the reset that matters: it clears the *session* the starter stock
    depends on without touching the vendor's own batches.
    """
    store.clear_demo_ledger()
    live = [batch for batch in store.list_sorted() if batch.is_demo]
    return DemoResetOut(batches=len(live))
