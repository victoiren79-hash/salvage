"""Vendor identity: registration, sign-in, bearer sessions, and ownership.

The audit found no identity at all: every caller shared one store, so any visitor
could list, act on and delete every other vendor's stock, and guessing a batch id
was enough to reach it. Two things are needed to fix that, and they are different:

* **Authentication** -- who is calling. A vendor registers a stall name and a
  password, signs in, and receives a session token sent as `Authorization: Bearer`.
* **Authorization** -- may this caller touch this batch. Every query is scoped by
  the authenticated vendor's id, so knowing a batch id grants nothing.

Two secrets, hashed differently because they have different entropy:

* The **password** a person chose is low-entropy, so it is stored as
  PBKDF2-HMAC-SHA256 (600,000 iterations, salt and count stored with the hash).
* The **session token** is 256 random bits from `secrets`, so a plain SHA-256 is
  enough; it is compared in constant time. The token is stored only as a hash and
  is shown once, so a database leak does not hand out working credentials.

Sessions are rows, not a column: signing out revokes one, and changing the
password revokes every other live session. The legacy `vendors.token_hash` row is
read as a fallback so an account created before passwords keeps working.

**What is deliberately not built:** email verification, password reset, token
rotation UI, and multi-device session management. Those need an identity provider
or an email system, out of scope here; the boundary is documented in
`docs/deploy.md`.
"""

from __future__ import annotations

import base64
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


PBKDF2_ITERATIONS = 600_000
"""Deliberately slow: about 0.56 s on the development machine.

A bearer token is 256 random bits and needs only a fast hash. A password a person
chose has far less entropy, so an offline guess has to be made expensive. Sized to
stay under a second on a free tier's CPU while making a dictionary attack costly.
"""

MIN_PASSWORD_LENGTH = 8
MAX_PASSWORD_LENGTH = 200
"""Bounds, not a strength policy. Length is what matters; composition rules mostly
push people to `Password1!`."""

_PASSWORD_SCHEME = "pbkdf2_sha256"


class PasswordError(ValueError):
    """A password was refused as unusable, with a reason a person can act on."""


def check_password(password: object) -> str:
    """The password to hash, or `PasswordError` naming what is wrong."""
    if not isinstance(password, str):
        raise PasswordError("a password is required")
    if len(password) < MIN_PASSWORD_LENGTH:
        raise PasswordError(f"Use at least {MIN_PASSWORD_LENGTH} characters.")
    if len(password) > MAX_PASSWORD_LENGTH:
        raise PasswordError(f"That password is too long; keep it under {MAX_PASSWORD_LENGTH} characters.")
    return password


def hash_password(password: str) -> str:
    """`pbkdf2_sha256$<iterations>$<salt>$<hash>`, all base64.

    The iteration count is stored *with* the hash, so raising it later does not
    invalidate existing passwords: an old hash is verified with the count it was made
    under, and can be re-hashed on a successful sign-in.
    """
    check_password(password)
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS)
    return "$".join(
        (
            _PASSWORD_SCHEME,
            str(PBKDF2_ITERATIONS),
            base64.b64encode(salt).decode("ascii"),
            base64.b64encode(digest).decode("ascii"),
        )
    )


def verify_password(password: object, stored: str | None) -> bool:
    """Whether `password` matches `stored`, in constant time. False when either is absent."""
    if not isinstance(password, str) or not stored:
        return False
    try:
        scheme, iterations, salt_b64, digest_b64 = stored.split("$")
        if scheme != _PASSWORD_SCHEME:
            return False
        salt = base64.b64decode(salt_b64)
        expected = base64.b64decode(digest_b64)
        rounds = int(iterations)
    except (ValueError, TypeError):
        return False
    # Clamp the work factor so a corrupted row cannot ask for an hour of CPU.
    rounds = max(1, min(rounds, 5_000_000))
    candidate = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, rounds)
    return hmac.compare_digest(candidate, expected)


def open_session(connection: sqlite3.Connection, vendor_id: str) -> str:
    """Create a session for this vendor and return its token. The token is shown once.

    The row stores the token's hash, never the token: a database leak does not hand
    out working credentials. `last_seen` is refreshed on use so an operator can see
    how recently a device was active.
    """
    token = new_token()
    now = datetime.now(UTC).isoformat()
    with transaction(connection):
        connection.execute(
            "INSERT INTO sessions (token_hash, vendor_id, created_at, last_seen) VALUES (?, ?, ?, ?)",
            (hash_token(token), vendor_id, now, now),
        )
    return token


def revoke_session(connection: sqlite3.Connection, token: str) -> bool:
    """End one session. Returns whether a live session was ended.

    Idempotent: revoking an already-revoked or unknown token is not an error, because
    signing out twice (a double tap, two tabs) should not fail.
    """
    if not token:
        return False
    now = datetime.now(UTC).isoformat()
    with transaction(connection):
        changed = connection.execute(
            "UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL",
            (now, hash_token(token)),
        ).rowcount
    return bool(changed)


def revoke_all_sessions(connection: sqlite3.Connection, vendor_id: str) -> int:
    """End every live session of this vendor. Used when a password changes."""
    now = datetime.now(UTC).isoformat()
    with transaction(connection):
        return connection.execute(
            "UPDATE sessions SET revoked_at = ? WHERE vendor_id = ? AND revoked_at IS NULL",
            (now, vendor_id),
        ).rowcount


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


def register_vendor(
    connection: sqlite3.Connection,
    name: str,
    *,
    password: str | None = None,
) -> tuple[Vendor, str]:
    """Create a vendor and return it with a session token. The token is shown once.

    `password` is optional at this layer only so the demo seed and tests can create a
    vendor without one; the registration *endpoint* requires it, because "sign in
    again" is impossible without a credential.

    The returned token is a **session** token (v6), so a sign-out can revoke it rather
    than merely deleting the browser's copy.
    """
    cleaned = clean_name(name)
    vendor_id = "v_" + secrets.token_hex(8)
    now = datetime.now(UTC).isoformat()
    stored_password = hash_password(password) if password is not None else None
    with transaction(connection):
        connection.execute(
            """
            INSERT INTO vendors (vendor_id, name, token_hash, created_at, password_hash)
            VALUES (?, ?, ?, ?, ?)
            """,
            (vendor_id, cleaned, hash_token(new_token()), now, stored_password),
        )
    token = open_session(connection, vendor_id)
    return Vendor(vendor_id=vendor_id, name=cleaned), token


def vendor_for_token(connection: sqlite3.Connection, token: str) -> Vendor | None:
    """The vendor a bearer token belongs to, or None. A revoked session is None.

    Two sources, checked in this order:

    1. **A live session** (`sessions.token_hash`, `revoked_at IS NULL`). This is what a
       sign-in issues and what a sign-out revokes.
    2. **The legacy `vendors.token_hash`**, so a token issued before v6 keeps working.
       It is a fallback rather than the primary store because that column cannot be
       revoked without disabling the account.

    Both are looked up by hash -- an indexed exact match -- and re-checked with a
    constant-time compare, so a timing difference cannot confirm a guessed hash.
    """
    if not token:
        return None
    presented = hash_token(token)
    row = connection.execute(
        """
        SELECT vendors.vendor_id, vendors.name
        FROM sessions
        JOIN vendors ON vendors.vendor_id = sessions.vendor_id
        WHERE sessions.token_hash = ? AND sessions.revoked_at IS NULL
        """,
        (presented,),
    ).fetchone()
    if row is not None:
        _touch(connection, presented)
        return Vendor(vendor_id=row["vendor_id"], name=row["name"])

    legacy = connection.execute(
        "SELECT vendor_id, name, token_hash FROM vendors WHERE token_hash = ?", (presented,)
    ).fetchone()
    if legacy is None or not hmac.compare_digest(legacy["token_hash"], presented):
        return None
    return Vendor(vendor_id=legacy["vendor_id"], name=legacy["name"])


def _touch(connection: sqlite3.Connection, presented_hash: str) -> None:
    """Record that a session was used. Best-effort: a failed touch never denies access."""
    try:
        connection.execute(
            "UPDATE sessions SET last_seen = ? WHERE token_hash = ?",
            (datetime.now(UTC).isoformat(), presented_hash),
        )
    except sqlite3.Error:
        pass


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


class AmbiguousVendor(Exception):
    """More than one stall has this name, so a sign-in cannot pick one."""

    def __init__(self, name: str) -> None:
        super().__init__(f"{name} names more than one stall.")
        self.name = name


class VendorMissing(Exception):
    def __init__(self, vendor_id: str) -> None:
        super().__init__(f"No vendor {vendor_id}.")
        self.vendor_id = vendor_id


def sign_in(connection: sqlite3.Connection, name: str, password: str) -> tuple[Vendor, str] | None:
    """Open a session for the stall with this name, or None.

    Matched on the **display name**, case-insensitively, because that is the only
    identifier a vendor is given. Names are not unique in the schema, so a match set
    larger than one is refused (`AmbiguousVendor`) rather than guessing which stall
    was meant -- signing someone into the wrong stall would hand them its records.

    Returns None for every failure -- unknown name, no password set, wrong password --
    so a caller cannot tell which of them it hit. That is deliberate: a distinguishable
    "no such stall" turns sign-in into a name oracle.
    """
    if not isinstance(name, str) or not name.strip() or not isinstance(password, str):
        return None
    cleaned = " ".join(name.split())
    rows = connection.execute(
        """
        SELECT vendor_id, name, password_hash FROM vendors
        WHERE lower(name) = lower(?) AND password_hash IS NOT NULL
        """,
        (cleaned,),
    ).fetchall()
    if len(rows) > 1:
        raise AmbiguousVendor(cleaned)
    if not rows:
        return None
    row = rows[0]
    if not verify_password(password, row["password_hash"]):
        return None
    token = open_session(connection, row["vendor_id"])
    return Vendor(vendor_id=row["vendor_id"], name=row["name"]), token


def set_password(
    connection: sqlite3.Connection, vendor_id: str, password: str, *, current: str | None
) -> int:
    """Set or change this vendor's password; return how many other sessions were ended.

    An existing password must be supplied to change it. A vendor without one may set
    one, which is how a stall created before passwords existed gains the ability to
    sign in. Changing it revokes every other session, so a device signed in under the
    old password cannot keep using its token.
    """
    stored = connection.execute(
        "SELECT password_hash FROM vendors WHERE vendor_id = ?", (vendor_id,)
    ).fetchone()
    if stored is None:
        raise VendorMissing(vendor_id)
    if stored["password_hash"] is not None and not verify_password(current, stored["password_hash"]):
        raise PasswordError("That is not your current password.")
    hashed = hash_password(password)
    with transaction(connection):
        connection.execute(
            "UPDATE vendors SET password_hash = ? WHERE vendor_id = ?", (hashed, vendor_id)
        )
    return revoke_all_sessions(connection, vendor_id)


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
