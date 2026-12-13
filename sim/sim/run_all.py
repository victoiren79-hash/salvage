"""Run every analysis and write the committed results the UI reads.

From the repo root:
    .venv/Scripts/python.exe -m sim.run_all            # full size
    .venv/Scripts/python.exe -m sim.run_all --quick    # small N for a smoke check

Writes sim/out/*.json. Re-running with the same seed must reproduce the files
byte for byte; a test checks this on a small run.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from salvage_engine import parse_assumptions, parse_buyers

from .classifier_bootstrap import ClassifierBootstrap
from .scenarios import summarise, timeline
from .sensitivity import misspecification, sensitivity, value_of_model
from .simulate import (
    WORLD_DEFAULT_SEED,
    sample_stock,
    simulate_arm,
    simulated_design,
    world_from_assumptions,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
OUT = REPO_ROOT / "sim" / "out"


def _load_config():
    raw_a = json.loads((REPO_ROOT / "config" / "assumptions.json").read_text(encoding="utf-8"))
    raw_b = json.loads((REPO_ROOT / "config" / "buyers.json").read_text(encoding="utf-8"))
    assumptions = parse_assumptions(raw_a)
    return assumptions, parse_buyers(raw_b, assumptions)


def _write(name: str, payload: dict) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / name
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {path.relative_to(REPO_ROOT)}")


def run(n_runs: int, seed: int, *, quick: bool = False) -> None:
    assumptions, buyers = _load_config()
    world = world_from_assumptions(assumptions, seed=seed)
    classifier = ClassifierBootstrap.from_artifacts(seed=seed)
    # Every file says which workflow it simulates: the salvage arm below is the
    # engine on the classifier's probabilities, with no vendor (see simulate.py).
    design = simulated_design()

    stock = sample_stock(world, n_runs)
    arms = {
        "baseline": simulate_arm("baseline", stock, world, assumptions, buyers),
        "rule_of_thumb": simulate_arm("rule_of_thumb", stock, world, assumptions, buyers, seed_offset=1),
        "salvage": simulate_arm(
            "salvage", stock, world, assumptions, buyers, classify=classifier.sample, seed_offset=2
        ),
    }
    _write(
        "headline.json",
        {
            "simulated": True,
            "design": design,
            "n_runs": n_runs,
            "seed": seed,
            "notes": (
                "Simulated, based on stated assumptions. Prices and buyers are example data. "
                "No vendor took part."
            ),
            "summary": summarise(arms),
            "timeline": timeline(arms, run_index=0),
        },
    )

    small = max(20, min(60, n_runs // 8))
    _write(
        "sensitivity.json",
        {
            "simulated": True,
            "design": design,
            "n_runs": small,
            "rows": sensitivity(world, assumptions, buyers, small, classifier),
        },
    )
    _write(
        "misspecification.json",
        {
            "simulated": True,
            "design": design,
            "n_runs": small,
            **misspecification(world, assumptions, buyers, small, classifier),
        },
    )
    _write(
        "value_of_model.json",
        {
            "simulated": True,
            "design": design,
            "n_runs": small,
            **value_of_model(world, assumptions, buyers, small, classifier),
        },
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the Salvage vendor simulation.")
    parser.add_argument("--runs", type=int, default=1000)
    parser.add_argument("--seed", type=int, default=WORLD_DEFAULT_SEED)
    parser.add_argument("--quick", action="store_true", help="small runs for a smoke check")
    args = parser.parse_args()
    run(20 if args.quick else args.runs, args.seed, quick=args.quick)


if __name__ == "__main__":
    main()
