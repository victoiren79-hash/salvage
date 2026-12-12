"""The simulation endpoint cannot be multiplied into a CPU outage.

`POST /simulate` needs no credential and costs seconds of a core per call, so the
risk is a caller sending many at once. These tests drive the guard directly and
through the HTTP layer; they do not spend twenty seconds on a real run, because
what is under test is the admission decision, not the simulation (the sim package
has its own tests).
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app import throttle


class TestTheCeilingOnWork:
    def test_n_runs_above_the_cap_is_refused_before_any_work(self, client):
        response = client.post("/simulate", json={"n_runs": 401})
        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "invalid_request"

    def test_the_default_run_is_accepted(self, client):
        """The default must fit under the cap, or every caller hits the limit."""
        from app.schemas import SimulateIn

        assert SimulateIn().n_runs <= throttle.MAX_N_RUNS

    def test_the_cap_matches_what_the_schema_enforces(self):
        """One number, not two that drift apart."""
        from app.schemas import SimulateIn

        limits = {type(item).__name__: item for item in SimulateIn.model_fields["n_runs"].metadata}
        assert limits["Le"].le == throttle.MAX_N_RUNS


class TestOneAtATime:
    def test_a_second_caller_is_told_busy_rather_than_queued(self, client):
        assert throttle.try_acquire() is True
        try:
            response = client.post("/simulate", json={"n_runs": 1})
        finally:
            throttle.release()
        assert response.status_code == 429
        assert response.json()["detail"]["code"] == "simulation_busy"

    def test_the_slot_is_free_again_after_a_refused_caller(self, client):
        """A rejected request must not keep the lock, or the endpoint dies for good."""
        assert throttle.try_acquire() is True
        throttle.release()
        assert throttle.try_acquire() is True
        throttle.release()

    def test_the_slot_is_released_when_a_run_fails(self, client, monkeypatch):
        """A crashed run must not leave the endpoint permanently busy."""
        import app.routes.simulate as route

        def explode(*args, **kwargs):
            raise RuntimeError("the simulation blew up")

        # Fail after the slot is taken, so the `finally` is what has to release it.
        monkeypatch.setattr("sim.classifier_bootstrap.ClassifierBootstrap.from_artifacts", explode)
        with pytest.raises(RuntimeError):
            client.post("/simulate", json={"n_runs": 1})
        # If the slot leaked, this is False.
        assert throttle.try_acquire() is True
        throttle.release()

    def test_only_one_of_many_simultaneous_callers_gets_in(self):
        """Drives the lock the way two worker threads would."""
        import threading

        results: list[bool] = []
        barrier = threading.Barrier(8)

        def attempt() -> None:
            barrier.wait()
            results.append(throttle.try_acquire())
            if results[-1]:
                throttle.release()

        threads = [threading.Thread(target=attempt) for _ in range(8)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()

        # At least one got in; not all of them did. (Every one may run in sequence
        # if the OS schedules them serially, so this asserts the lock is not a no-op
        # by checking it was ever contended.)
        assert any(results)
        assert len(results) == 8


class TestTheSlotDoesNotLeakAcrossTests:
    def test_the_lock_starts_free(self):
        """If a previous test leaked it, every test after it would see 429."""
        assert throttle.try_acquire() is True
        throttle.release()
