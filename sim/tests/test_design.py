"""Every simulation result says which workflow it describes, and the label matches the arm that runs.

The committed results are for the earlier design of the product: the engine on the photo
check's probabilities, with no vendor. The app now gives the engine the vendor's confirmed
condition. A reader of the Impact screen has to be able to tell which of the two a number
describes, so the files say so themselves and the screen reads it from them.
"""

from __future__ import annotations

import json
import types
from pathlib import Path

from salvage_engine import parse_assumptions, parse_buyers

import sim.run_all as run_all
import sim.sensitivity as sensitivity
from sim.classifier_bootstrap import ClassifierBootstrap
from sim.simulate import (
    SIMULATED_DESIGN_ID,
    RunResult,
    simulated_design,
    world_from_assumptions,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
OUT = REPO_ROOT / "sim" / "out"
FILES = ("headline.json", "sensitivity.json", "misspecification.json", "value_of_model.json")


def committed(name: str) -> dict:
    return json.loads((OUT / name).read_text(encoding="utf-8"))


def test_every_committed_result_declares_the_workflow_it_simulates():
    for name in FILES:
        payload = committed(name)
        assert payload["simulated"] is True, name
        assert payload["design"] == simulated_design(), name
        assert payload["design"]["id"] == SIMULATED_DESIGN_ID


def test_no_committed_sentence_calls_the_simulated_arm_salvage():
    """The sentences and notes are printed on the Impact screen, where "Salvage" is the app."""
    for name in FILES:
        payload = committed(name)
        sentences = [payload.get("notes", ""), payload.get("headline", ""), payload["design"]["description"]]
        for sentence in sentences:
            assert "salvage" not in sentence.lower(), (name, sentence)


def test_the_declared_design_is_the_earlier_one_with_no_vendor():
    design = simulated_design()
    assert design["label"] == "Earlier design"
    assert "no vendor confirmation" in design["description"]
    assert "confirm the condition" in design["description"]


def test_the_label_matches_the_arm_that_actually_runs(monkeypatch):
    """`run()` must label its files for what it simulates. The salvage arm behind the headline
    is given the classifier's probabilities; the arms it is compared with get no classifier."""
    calls: list[tuple[str, object]] = []
    written: dict[str, dict] = {}

    def stand_in_arm(arm, stock, world, assumptions, buyers, *, world_buyers=None, classify=None, seed_offset=0):
        calls.append((arm, classify))
        return [
            RunResult(revenue=100.0, routed_value=0.0, binned_kg=5.0, recovered_kg=0.0, starting_kg=20.0)
            for _ in stock
        ]

    monkeypatch.setattr(run_all, "simulate_arm", stand_in_arm)
    monkeypatch.setattr(sensitivity, "simulate_arm", stand_in_arm)
    # The files are only serialised by `_write`; keep what `run()` hands it instead of writing to disk.
    monkeypatch.setattr(run_all, "_write", lambda name, payload: written.__setitem__(name, payload))

    run_all.run(n_runs=2, seed=1, quick=True)

    salvage = [classify for arm, classify in calls if arm == "salvage"]
    # The first salvage call is the headline's arm.
    assert getattr(salvage[0], "__func__", None) is ClassifierBootstrap.sample
    assert all(classify is None for arm, classify in calls if arm in ("baseline", "rule_of_thumb"))
    assert sorted(written) == sorted(FILES)
    for payload in written.values():
        assert payload["design"] == simulated_design()


def test_the_committed_sentences_are_the_ones_the_generator_writes(monkeypatch):
    """Nothing in the committed text was edited by hand: fed the committed numbers, the
    generator reproduces the committed sentences word for word."""
    raw_a = json.loads((REPO_ROOT / "config" / "assumptions.json").read_text(encoding="utf-8"))
    raw_b = json.loads((REPO_ROOT / "config" / "buyers.json").read_text(encoding="utf-8"))
    assumptions = parse_assumptions(raw_a)
    buyers = parse_buyers(raw_b, assumptions)
    world = world_from_assumptions(assumptions)
    stand_in = types.SimpleNamespace(sample=None)  # never called: the arms are replaced

    missed = committed("misspecification.json")
    gains = iter(missed["cases"].values())  # the order misspecification() asks for them
    monkeypatch.setattr(sensitivity, "_gain", lambda *args, **kwargs: next(gains))
    regenerated = sensitivity.misspecification(world, assumptions, buyers, missed["n_runs"], classifier=stand_in)
    assert regenerated["headline"] == missed["headline"]
    assert regenerated["worst_case_gain_pct"] == missed["worst_case_gain_pct"]

    model = committed("value_of_model.json")
    means = {
        1: model["no_model"]["revenue_mean"],
        2: model["real_model"]["revenue_mean"],
        3: model["oracle"]["revenue_mean"],
    }
    # The baseline's mean is not in the file; it follows from any arm's gain against it.
    means[0] = model["no_model"]["revenue_mean"] / (1 + model["no_model"]["gain_vs_baseline_pct"] / 100)

    def arm(_arm, stock, _world, _assumptions, _buyers, *, world_buyers=None, classify=None, seed_offset=0):
        return [
            RunResult(revenue=means[seed_offset], routed_value=0.0, binned_kg=10.0, recovered_kg=0.0, starting_kg=100.0)
            for _ in stock
        ]

    monkeypatch.setattr(sensitivity, "sample_stock", lambda world, n_runs: [[] for _ in range(n_runs)])
    monkeypatch.setattr(sensitivity, "simulate_arm", arm)
    regenerated_model = sensitivity.value_of_model(world, assumptions, buyers, model["n_runs"], classifier=stand_in)
    assert regenerated_model["headline"] == model["headline"]
    assert regenerated_model["model_worth_rwf_vs_no_model"] == model["model_worth_rwf_vs_no_model"]
