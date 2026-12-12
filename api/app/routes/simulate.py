import dataclasses

from fastapi import APIRouter, Depends, Request

from .. import throttle
from ..config import Config
from ..errors import api_error
from ..schemas import SimulateIn, SimulateOut
from . import error_responses
from .batches import get_config

router = APIRouter(tags=["simulate"])


@router.post(
    "/simulate",
    response_model=SimulateOut,
    operation_id="run_simulation",
    summary="Run the vendor simulation with what-if overrides. The committed full-size results are the fallback.",
    responses={
        **error_responses(422),
        429: {"description": "A simulation is already running in this process."},
    },
)
def run_simulation(
    payload: SimulateIn, request: Request, config: Config = Depends(get_config)
) -> SimulateOut:
    """A reduced live run (default N=200). All arms meet the changed world.

    Each open batch is decided again on every day of the horizon, so a
    default-size run takes on the order of twenty seconds, not the two seconds
    the build plan allowed for. That cost is why the endpoint is bounded: one run
    at a time per process, and `n_runs` capped (see `app/throttle.py`).
    """
    from sim.classifier_bootstrap import ClassifierBootstrap
    from sim.scenarios import summarise, timeline
    from sim.simulate import sample_stock, simulate_arm, world_from_assumptions

    if not throttle.try_acquire():
        api_error(
            429,
            "simulation_busy",
            "A simulation is already running. Try again when it finishes; the committed "
            "results on the Impact page need no run.",
        )
    try:
        classifier = ClassifierBootstrap.from_artifacts(seed=payload.n_runs)
        world = world_from_assumptions(config.assumptions, seed=20_261_209)
        world = world.scaled(payload.shelf_life_speed)
        if payload.discount_boost != 1.0:
            world = dataclasses.replace(
                world,
                disc_boost={
                    stage: {k: (1.0 if k == 0 else v * payload.discount_boost) for k, v in per_stage.items()}
                    for stage, per_stage in world.disc_boost.items()
                },
            )
        assumptions = config.assumptions
        if payload.shelf_life_speed != 1.0:
            assumptions = dataclasses.replace(
                assumptions,
                stage_dynamics=dataclasses.replace(
                    assumptions.stage_dynamics,
                    p_fresh_to_deteriorating=world.p_fresh_to_det,
                    p_deteriorating_to_severe=world.p_det_to_severe,
                ),
            )
        if payload.discount_boost != 1.0:
            assumptions = dataclasses.replace(
                assumptions,
                sell_through=dataclasses.replace(
                    assumptions.sell_through,
                    discount_boost={
                        stage: {k: (1.0 if k == 0 else v * payload.discount_boost) for k, v in per_stage.items()}
                        for stage, per_stage in assumptions.sell_through.discount_boost.items()
                    },
                ),
            )
        buyers = config.buyers
        if payload.processor_price_rwf_per_kg is not None:
            buyers = tuple(
                dataclasses.replace(b, price_rwf_per_kg=payload.processor_price_rwf_per_kg)
                if b.kind == "processor"
                else b
                for b in buyers
            )
        stock = sample_stock(world, payload.n_runs)
        arms = {
            "baseline": simulate_arm("baseline", stock, world, assumptions, buyers),
            "rule_of_thumb": simulate_arm(
                "rule_of_thumb", stock, world, assumptions, buyers, seed_offset=1
            ),
            "salvage": simulate_arm(
                "salvage", stock, world, assumptions, buyers, classify=classifier.sample, seed_offset=2
            ),
        }
        return SimulateOut(
            n_runs=payload.n_runs,
            summary=summarise(arms),
            timeline=timeline(arms, run_index=0)["days"],
        )
    finally:
        throttle.release()
