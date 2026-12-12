"""Turn the raw arms into the headline and the timeline for the UI."""


from __future__ import annotations

import numpy as np

from .simulate import RunResult


def summarise(results: dict[str, list[RunResult]]) -> dict:
    """Mean and 5th-95th percentile of the gain, against both baselines."""
    by_arm = {arm: _array(runs) for arm, runs in results.items()}
    baseline = by_arm["baseline"]
    salvage = by_arm["salvage"]

    def gain_pct(other: np.ndarray) -> np.ndarray:
        return 100.0 * (salvage[:, 0] - other[:, 0]) / np.maximum(other[:, 0], 1.0)

    def binned_reduction_pct(other: np.ndarray) -> np.ndarray:
        return 100.0 * (other[:, 1] - salvage[:, 1]) / np.maximum(other[:, 1], 1.0)

    vs_baseline = gain_pct(baseline)
    summary = {
        "runs": len(baseline),
        "revenue_rwf": {arm: _stats(values[:, 0]) for arm, values in by_arm.items()},
        "binned_kg": {arm: _stats(values[:, 1]) for arm, values in by_arm.items()},
        "gain_vs_baseline": {
            "revenue_pct": _stats(vs_baseline),
            "binned_reduction_pct": _stats(binned_reduction_pct(baseline)),
        },
        # `at_risk_recovered_pct` used to sit here. It was the same arithmetic as
        # `binned_reduction_pct` under a name that suggested something different
        # ("rescued" is not "not binned"), so a reader could count one result twice.
        # The screen had already stopped showing it; the key is gone for the same
        # reason, so no future page can reintroduce it by accident.
        "share_sold_at_discount_pct": _stats(100.0 * salvage[:, 2] / np.maximum(salvage[:, 3], 1.0)),
    }
    if "rule_of_thumb" in by_arm:
        summary["gain_vs_rule_of_thumb"] = {
            "revenue_pct": _stats(gain_pct(by_arm["rule_of_thumb"])),
            "binned_reduction_pct": _stats(binned_reduction_pct(by_arm["rule_of_thumb"])),
        }
    return summary


def timeline(results: dict[str, list[RunResult]], run_index: int = 0) -> dict:
    """One representative run for the 14-day chart: income per day, both arms.

    Each day counts what the arm earned that day: stall sales, plus (Salvage) a
    bulk sale on the day it was made. The daily figures therefore add up to the
    arm's total for the run, the same quantity the headline averages.
    """
    baseline = results["baseline"][run_index]
    salvage = results["salvage"][run_index]
    return {
        "run": run_index,
        "days": [
            {
                "day": day + 1,
                "baseline_revenue_rwf": round(float(baseline.day_revenue[day]), 2),
                "salvage_revenue_rwf": round(float(salvage.day_revenue[day]), 2),
            }
            for day in range(len(baseline.day_revenue))
        ],
    }


def _array(runs: list[RunResult]) -> np.ndarray:
    """(total_value, binned_kg, recovered_kg, starting_kg) per run."""
    return np.column_stack(
        [
            np.array([run.total_value for run in runs]),
            np.array([run.binned_kg for run in runs]),
            np.array([run.recovered_kg for run in runs]),
            np.array([run.starting_kg for run in runs]),
        ]
    )


def _stats(values: np.ndarray) -> dict[str, float]:
    return {
        "mean": round(float(np.mean(values)), 2),
        "p05": round(float(np.percentile(values, 5)), 2),
        "p95": round(float(np.percentile(values, 95)), 2),
    }
