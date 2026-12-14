"""Abuse limits: a per-caller rate limit and a request-body ceiling.

The audit found two cheap ways to cost the deployment money. `POST /vendors`
created 300 accounts in a loop with no limit, and `POST /scan` had none either,
while a single 40 MP photo spends ~500 ms of a core. Neither endpoint needs a
credential, so both were amplifiers: registration writes rows, scanning burns CPU.

Two controls, both deliberately modest:

* **Rate limit** -- a token bucket per caller, keyed by vendor id where a token is
  present and by client IP otherwise. Registration and scanning have separate
  limits so filling one does not spend the other.
* **Body ceiling** -- a request whose body exceeds a configured size is rejected
  with 413 *before* it is parsed. It is bounded by reading at most `limit + 1`
  bytes, so a huge upload cannot be buffered to find out how huge it is.

**What this is not.** The counters live in this process's memory. Two workers have
two independent budgets, so the effective limit multiplies by the worker count;
this is a speed bump against a single script, not a distributed gate. Real
protection for a public deployment is a limit at the reverse proxy, which
`docs/deploy.md` states. Nothing here is presented as more than it is.

**Trusting forwarded headers.** `X-Forwarded-For` is caller-controlled. It is
ignored unless `SALVAGE_TRUSTED_PROXIES` names the proxies allowed to set it, and
even then the last hop that is *not* a trusted proxy is taken as the client. A
deployment behind no proxy therefore keys on the socket address, and a deployment
behind one gets the real client without letting any caller choose its own key.
"""

from __future__ import annotations

import ipaddress
import math
import os
import threading
import time
from dataclasses import dataclass, field

from starlette.types import ASGIApp, Message, Receive, Scope, Send

DISABLED_VALUES = frozenset({"", "0", "off", "false", "no"})

DEFAULT_REGISTER_LIMIT = "5/60"
"""Five registrations per minute per client. A demo needs one; a script wanted 300."""

DEFAULT_SCAN_LIMIT = "30/60"
"""Thirty photo checks per minute per caller. A vendor photographing stock needs far fewer."""

DEFAULT_SIGN_IN_LIMIT = "10/60"
"""Ten sign-in attempts per minute per client.

Sign-in is the one place a secret can be guessed, so it is budgeted separately from
registration. Ten a minute lets a person mistype twice and still get in, and makes
walking a name list impractical.
"""

DEFAULT_MAX_BODY_BYTES = 12_000_000
"""Largest request body accepted, a little over the largest legitimate one.

The two real limits inside the app are smaller: `POST /scan` refuses a file over
5 MB, and `BatchIn.photo_thumb` is capped at 8 000 000 characters (a base64 data
URL). Twelve megabytes therefore lets every valid request through with headroom,
while refusing a body that could only be an attempt to make the server read
something it will never use.
"""


@dataclass(frozen=True)
class RateLimit:
    """`limit` events per `window_seconds`, refilled continuously."""

    limit: int
    window_seconds: float

    @property
    def rate_per_second(self) -> float:
        return self.limit / self.window_seconds if self.window_seconds > 0 else float("inf")

    def retry_after(self, tokens: float) -> int:
        """Whole seconds until one more event is allowed (never zero)."""
        missing = 1.0 - tokens
        if missing <= 0:
            return 0
        return max(1, math.ceil(missing / self.rate_per_second))


def parse_limit(raw: str | None, default: str) -> RateLimit | None:
    """`"5/60"` -> five per sixty seconds. `"off"`/empty -> None (disabled)."""
    text = (raw if raw is not None else default).strip()
    if text.lower() in DISABLED_VALUES:
        return None
    try:
        count_text, window_text = text.split("/", 1)
        count, window = int(count_text), float(window_text)
    except (ValueError, AttributeError) as exc:
        raise ValueError(f"a rate limit looks like '5/60', got {text!r}") from exc
    if count < 1 or window <= 0:
        raise ValueError(f"a rate limit needs a positive count and window, got {text!r}")
    return RateLimit(limit=count, window_seconds=window)


def _limits_enabled() -> bool:
    return os.environ.get("SALVAGE_RATE_LIMIT", "on").strip().lower() not in DISABLED_VALUES


def register_limit() -> RateLimit | None:
    if not _limits_enabled():
        return None
    return parse_limit(os.environ.get("SALVAGE_REGISTER_LIMIT"), DEFAULT_REGISTER_LIMIT)


def scan_limit() -> RateLimit | None:
    if not _limits_enabled():
        return None
    return parse_limit(os.environ.get("SALVAGE_SCAN_LIMIT"), DEFAULT_SCAN_LIMIT)


def sign_in_limit() -> RateLimit | None:
    if not _limits_enabled():
        return None
    return parse_limit(os.environ.get("SALVAGE_SIGN_IN_LIMIT"), DEFAULT_SIGN_IN_LIMIT)


def max_body_bytes() -> int:
    raw = os.environ.get("SALVAGE_MAX_BODY_BYTES")
    if raw is None or raw.strip() == "":
        return DEFAULT_MAX_BODY_BYTES
    try:
        value = int(raw)
    except ValueError as exc:
        raise ValueError(f"SALVAGE_MAX_BODY_BYTES must be a whole number, got {raw!r}") from exc
    return max(1, value)


@dataclass
class _Bucket:
    tokens: float
    updated: float = field(default_factory=time.monotonic)


class RateLimiter:
    """A token bucket per key, in this process's memory.

    Thread-safe because FastAPI runs sync handlers on a threadpool. `clock` is
    injectable so a test can advance time without sleeping.
    """

    def __init__(self, *, clock=time.monotonic) -> None:
        self._clock = clock
        self._buckets: dict[tuple[str, str], _Bucket] = {}
        self._lock = threading.Lock()
        self._max_buckets = 10_000

    def acquire(self, bucket: str, key: str, limit: RateLimit) -> int:
        """Spend one event from `key`'s budget.

        Returns 0 when allowed, or the number of seconds to wait when refused.
        """
        now = self._clock()
        with self._lock:
            self._prune(now, limit, bucket)
            entry = self._buckets.get((bucket, key))
            if entry is None:
                # A new key starts full, minus the event it is about to spend.
                entry = _Bucket(tokens=float(limit.limit), updated=now)
                self._buckets[(bucket, key)] = entry
            else:
                elapsed = max(0.0, now - entry.updated)
                entry.tokens = min(float(limit.limit), entry.tokens + elapsed * limit.rate_per_second)
                entry.updated = now
            if entry.tokens >= 1.0:
                entry.tokens -= 1.0
                return 0
            return limit.retry_after(entry.tokens)

    def reset(self) -> None:
        """Forget every bucket. For tests, and for a deliberate operator reset."""
        with self._lock:
            self._buckets.clear()

    def _prune(self, now: float, limit: RateLimit, bucket: str) -> None:
        """Drop buckets that have refilled completely, so memory stays bounded.

        A bucket at full capacity is indistinguishable from a missing one, so
        forgetting it changes no answer. Only when the table is large does this
        cost a scan, which keeps the common path O(1).
        """
        if len(self._buckets) < self._max_buckets:
            return
        idle_after = max(limit.window_seconds, 60.0)
        stale = [
            (name, key)
            for (name, key), entry in self._buckets.items()
            if now - entry.updated > idle_after
        ]
        for name_key in stale:
            self._buckets.pop(name_key, None)


limiter = RateLimiter()
"""The process-wide limiter the routes use. `reset()` exists for tests."""


def client_ip(scope: Scope) -> str:
    """The caller's address, trusting forwarded headers only from a known proxy.

    A bare `X-Forwarded-For` is a claim by the caller. It is used only when the
    socket peer is listed in `SALVAGE_TRUSTED_PROXIES`, and then the rightmost
    address that is not itself a trusted proxy is taken: a caller may prepend
    anything, but cannot remove the hop its own connection added.
    """
    client = scope.get("client")
    socket_host = client[0] if client else "unknown"
    trusted = _trusted_proxies()
    if not trusted or not _is_trusted(socket_host, trusted):
        return socket_host
    raw = _header(scope, b"x-forwarded-for")
    if not raw:
        return socket_host
    hops = [hop.strip() for hop in raw.split(",") if hop.strip()]
    for hop in reversed(hops):
        if not _is_trusted(hop, trusted):
            return hop
    return socket_host


def _header(scope: Scope, name: bytes) -> str | None:
    for key, value in scope.get("headers", ()):
        if key.lower() == name:
            return value.decode("latin-1")
    return None


def _trusted_proxies() -> tuple[ipaddress.IPv4Network | ipaddress.IPv6Network, ...]:
    raw = os.environ.get("SALVAGE_TRUSTED_PROXIES", "")
    networks = []
    for part in raw.split(","):
        part = part.strip()
        if not part:
            continue
        try:
            networks.append(ipaddress.ip_network(part, strict=False))
        except ValueError as exc:
            raise ValueError(f"SALVAGE_TRUSTED_PROXIES: {part!r} is not an address or block") from exc
    return tuple(networks)


def _is_trusted(host: str, networks) -> bool:
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return False
    return any(address in network for network in networks)


class BodySizeLimit:
    """Reject an oversized request body before the application parses it.

    Pure ASGI rather than a `BaseHTTPMiddleware`, so it can bound what it reads and
    then hand the app a fresh receive channel. At most `max_bytes + 1` bytes are
    held, whatever the caller claims: `Content-Length` is used to refuse early when
    it is present, and the stream is counted when it is not (chunked uploads).
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        limit = max_body_bytes()
        declared = _header(scope, b"content-length")
        if declared is not None:
            try:
                size = int(declared)
            except ValueError:
                await self._reject(send, "A request must carry a valid Content-Length.")
                return
            if size > limit:
                await self._reject(send, _too_large_message(limit))
                return

        body = bytearray()
        disconnected = False
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                disconnected = True
                break
            chunk = message.get("body", b"")
            if len(body) + len(chunk) > limit:
                await self._reject(send, _too_large_message(limit))
                return
            body += chunk
            if not message.get("more_body", False):
                break

        if disconnected:
            return  # the caller went away; there is nobody to answer

        replayed = False

        async def one_shot() -> Message:
            nonlocal replayed
            if not replayed:
                replayed = True
                return {"type": "http.request", "body": bytes(body), "more_body": False}
            # A second read means the app is waiting for something that will never
            # arrive; disconnecting is the honest answer.
            return {"type": "http.disconnect"}

        await self.app(scope, one_shot, send)

    @staticmethod
    async def _reject(send: Send, message: str) -> None:
        from .errors import error_body

        body = error_body("request_too_large", message)
        await send(
            {
                "type": "http.response.start",
                "status": 413,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode()),
                ],
            }
        )
        await send({"type": "http.response.body", "body": body})


def _too_large_message(limit: int) -> str:
    megabytes = limit / 1_000_000
    return (
        f"The request body is over {megabytes:.0f} MB, which is larger than this server accepts. "
        "Send a smaller photo, or add the batch without one."
    )
