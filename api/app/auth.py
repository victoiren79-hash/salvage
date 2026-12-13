"""Vendor identity: registration, bearer tokens, and ownership.

The audit found no identity at all: every caller shared one store, so any visitor
could list, act on and delete every other vendor's stock, and guessing a batch id
was enough to reach it. Two things are needed to fix that, and they are different:

* **Authentication** -- who is calling. A vendor registers once and gets a token.
  The token is a secret the client holds and sends as `Authorization: Bearer`.
* **Authorization** -- may this caller touch this batch. Every query is scoped by
  the authenticated vendor's id, so knowing a batch id grants nothing.

The token is stored as a SHA-256 hash, never in the clear, and compared in
constant time. It is 32 random bytes from `secrets`, so it is not guessable. There
is no password: a bearer token is the simplest thing that is actually sound for a
single-vendor mobile app, and it avoids storing a credential a vendor has to
choose badly.

**What is deliberately not built:** email verification, password reset, token
rotation UI, and multi-device session management. Those need an identity provider
or an email system, which is out of scope here; the boundary is documented in
`docs/deploy.md` and the token can be revoked by deleting the vendor row.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
import sqlite3
import unicodedata
from dataclasses import dataclass
from datetime import UTC, datetime

from fastapi import Header, Request

from . import db
from .db import transaction
from .errors import api_error

TOKEN_PREFIX = "slv_"
"""Marks the token so it is recognisable in a log or a support request."""

DEMO_VENDOR_ID = "v_demo"
"""The fixed id of the vendor that owns the sample inventory."""


def hash_token(token: str) -> str:
    """The stored form of a token: a plain SHA-256, which is right for a random secret.

    A slow KDF is for low-entropy human passwords. This token is 256 bits of
    `secrets.token_urlsafe`, so a fast hash loses nothing and keeps each request
    cheap.
    """
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def new_token() -> str:
    return TOKEN_PREFIX + secrets.token_urlsafe(32)


@dataclass(frozen=True)
class Vendor:
    vendor_id: str
    name: str


MAX_NAME_LENGTH = 120

#: Characters a stall name may not contain.
#:
#: The audit registered accounts called `"a\x00b\x1bc"` and `"stall\nGET /health
#: 200"`. React escapes on render so neither was an injection, but a control
#: character in a stored name breaks logs, exports and CSV, and a newline is how a
#: forged log line gets made. Format characters (zero-width joiners, RTL overrides)
#: are included because they make a name that renders differently from what was
#: sent.
_FORBIDDEN_CATEGORIES = frozenset({"Cc", "Cf", "Cs", "Co", "Cn"})
#: Bidirectional overrides: a name is not a place to reorder its neighbours' text.
_BIDI_OVERRIDES = frozenset({"\u202a", "\u202b", "\u202c", "\u202d", "\u202e", "\u2066", "\u2067", "\u2068", "\u2069"})


def clean_name(raw: str) -> str:
    """The display name to store, or `ValueError` with a reason a vendor can act on.

    Ordinary Unicode is welcome -- a Kigali stall may be named in Kinyarwanda, and
    emoji and punctuation are fine. What is refused is text that cannot be shown or
    logged faithfully: control characters, unpaired surrogates and bidi overrides.

    Whitespace is normalised first, and that is deliberate: a newline or tab *is*
    whitespace, so `"Mukamana\\nstall"` becomes `"Mukamana stall"` rather than being
    rejected. A pasted name from a spreadsheet should work. Everything else in the
    control range -- NUL, escape, delete, vertical tab, form feed -- is not
    whitespace and is refused, because it has no display meaning and corrupts a
    log line. Whitespace-only input is refused as empty.

    Leading and trailing whitespace is trimmed *before* the length check, so 5 000
    spaces do not turn a one-character name into an over-long one.
    """
    if not isinstance(raw, str):
        raise ValueError("a vendor needs a name")
    cleaned = " ".join(raw.split())
    if not cleaned:
        raise ValueError("a vendor needs a name")
    if len(cleaned) > MAX_NAME_LENGTH:
        raise ValueError(f"that name is too long; keep it to {MAX_NAME_LENGTH} characters")

    for char in cleaned:
        if char in _BIDI_OVERRIDES or unicodedata.category(char) in _FORBIDDEN_CATEGORIES:
            raise ValueError(
                "that name contains a character that cannot be displayed; "
                "use ordinary letters, numbers and punctuation"
            )
    return cleaned


def register_vendor(connection: sqlite3.Connection, name: str) -> tuple[Vendor, str]:
    """Create a vendor and return it with its token. The token is shown once.

    The id is derived from a random suffix, not from a counter: a sequential id
    would let one vendor infer how many others exist. It is not a secret (the
    token is), but there is no reason to leak it.
    """
    cleaned = clean_name(name)
    vendor_id = "v_" + secrets.token_hex(8)
    token = new_token()
    now = datetime.now(UTC).isoformat()
    with transaction(connection):
        connection.execute(
            "INSERT INTO vendors (vendor_id, name, token_hash, created_at) VALUES (?, ?, ?, ?)",
            (vendor_id, cleaned, hash_token(token), now),
        )
    return Vendor(vendor_id=vendor_id, name=cleaned), token


def vendor_for_token(connection: sqlite3.Connection, token: str) -> Vendor | None:
    """The vendor a bearer token belongs to, or None.

    The lookup is by hash, which is an indexed exact match, and the result is
    re-checked with a constant-time compare so a timing difference cannot confirm
    a guessed hash.
    """
    if not token:
        return None
    presented = hash_token(token)
    row = connection.execute(
        "SELECT vendor_id, name, token_hash FROM vendors WHERE token_hash = ?", (presented,)
    ).fetchone()
    if row is None or not hmac.compare_digest(row["token_hash"], presented):
        return None
    return Vendor(vendor_id=row["vendor_id"], name=row["name"])


def _bearer(authorization: str | None) -> str | None:
    if not authorization:
        return None
    scheme, _, value = authorization.partition(" ")
    if scheme.lower() != "bearer" or not value.strip():
        return None
    return value.strip()


def current_vendor(
    request: Request, authorization: str | None = Header(default=None)
) -> Vendor:
    """FastAPI dependency: the authenticated vendor, or 401.

    A demo mode exists for the single-vendor hackathon demo and is **off** unless
    `SALVAGE_ALLOW_ANONYMOUS=1`; it resolves to the seeded demo vendor so the
    existing sample inventory stays reachable. It is opt-in, not the default,
    because the whole point of this change is that a public deployment is not open.
    """
    token = _bearer(authorization)
    connection = db.open_for_request(request.app.state.db_path, uri=request.app.state.db_uri)
    try:
        if token:
            vendor = vendor_for_token(connection, token)
            if vendor is None:
                api_error(401, "invalid_token", "That token is not recognised. Sign in again.")
            return vendor
        if request.app.state.allow_anonymous:
            demo = vendor_for_token(connection, request.app.state.demo_token)
            if demo is not None:
                return demo
    finally:
        connection.close()
    api_error(
        401,
        "authentication_required",
        "Send an Authorization: Bearer <token> header. Register with POST /vendors to get one.",
    )


def ensure_demo_vendor(connection: sqlite3.Connection) -> str:
    """Create the demo vendor on first start and return a token for it.

    The token is generated here and returned to `app.state` only. It is not written
    to disk in the clear (the row keeps the hash), and it is not sent to any client:
    it exists so the anonymous demo path has an identity to resolve to. A real
    deployment leaves `SALVAGE_ALLOW_ANONYMOUS` unset, so no request ever uses it.
    """
    now = datetime.now(UTC).isoformat()
    token = new_token()
    # Upsert: the row is created on first start and its hash refreshed on every
    # restart, so the anonymous demo path always resolves to the row this process
    # minted a token for.
    with transaction(connection):
        connection.execute(
            """
            INSERT INTO vendors (vendor_id, name, token_hash, created_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(vendor_id) DO UPDATE SET token_hash = excluded.token_hash
            """,
            (DEMO_VENDOR_ID, "Demo vendor (sample inventory)", hash_token(token), now),
        )
    return token
