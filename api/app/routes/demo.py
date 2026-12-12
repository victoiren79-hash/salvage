"""Demo inventory: sample stock a vendor can clear without losing their own records.

The audit found `POST /demo/reset` unauthenticated and destructive: a single
request from anyone wiped every vendor's batch and ledger. On a public deployment
that is a denial of service with no upside.

The demo batches are now marked (`is_demo`), so the useful part is separable from
the dangerous part:

* `POST /demo/reset` requires `SALVAGE_DEMO_RESET_TOKEN` to match the
  `X-Demo-Token` header. Without the variable set the endpoint is **disabled**, so
  a deployment that forgets to configure it is safe by default rather than open.
* A vendor who wants the sample stock gone does not need the reset at all: they
  remove the demo batches individually like any other batch. The reset exists for
  whoever runs the demo, not for the vendor.

Nothing here can widen what a vendor already controls: removing their own batch
is a normal operation and stays available.
"""

from __future__ import annotations

import hmac
import os

from fastapi import APIRouter, Depends, Header

from ..errors import api_error
from ..schemas import DemoResetOut
from ..store import Store
from .batches import get_store

router = APIRouter(tags=["demo"])

RESET_TOKEN_ENV = "SALVAGE_DEMO_RESET_TOKEN"


def _reset_token() -> str | None:
    token = os.environ.get(RESET_TOKEN_ENV)
    return token or None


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
        "Reload the seeded demo vendor and clear the session ledger. Requires "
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

    The demo batches are no longer re-created (they are seeded once, at start), so
    this is the reset that matters: it clears the *session* the demo depends on
    without touching the vendor's own batches.
    """
    store.clear_demo_ledger()
    live = [batch for batch in store.list_sorted() if batch.is_demo]
    return DemoResetOut(batches=len(live))
