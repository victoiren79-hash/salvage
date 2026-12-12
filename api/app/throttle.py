"""One simulation at a time, per process.

`POST /simulate` is stateless and writes nothing, so it was never a data risk. It
is a *compute* risk: one default run takes roughly 12-20 seconds of a core, and
nothing stopped a caller from sending many at once, or raising `n_runs` to the
ceiling on each. A public deployment would spend its CPU on that instead of on
vendors.

The fix is a cap, not a credential. Registration is open, so requiring a token
would only add a step to the same abuse. Instead:

* **Single flight** -- a non-blocking process-wide lock. A second caller is told
  `429 simulation_busy` immediately rather than queueing up another expensive run.
* **A lower ceiling** on `n_runs` (`MAX_N_RUNS`), so the worst case is bounded.

This is honest about what it does not do: it does not stop a caller from taking
the slot repeatedly, and it does not spread load across processes. It stops
*concurrent* multiplication, which is what turns one expensive endpoint into an
outage. Per-caller rate limiting belongs at the reverse proxy, and
`docs/deploy.md` says so.
"""

from __future__ import annotations

import threading

MAX_N_RUNS = 400
"""The highest `n_runs` accepted. Four times the default, and ~4x the work."""

_slot = threading.Lock()


class SimulationBusy(Exception):
    """A simulation is already running in this process."""


def try_acquire() -> bool:
    """Take the process's single simulation slot, or return False if it is taken.

    Non-blocking on purpose: a request that waited would still be an expensive
    request, just later, and it would tie up a worker thread while it waited.
    """
    return _slot.acquire(blocking=False)


def release() -> None:
    _slot.release()
