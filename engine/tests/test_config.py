"""The config parsers reject malformed or contradictory assumptions, buyers and prices."""

from __future__ import annotations

import copy

import pytest

from salvage_engine import ConfigError, parse_assumptions, parse_buyers, parse_prices

REMOVE = object()
"""Sentinel for `mutate`: delete the key instead of setting a value."""

BASE_ASSUMPTIONS = {
    "schema_version": 1,
    "stage_dynamics": {"p_fresh_to_det": 0.3, "p_det_to_severe": 0.4},
    "sell_through": {
        "base_rate": {"fresh": 0.3, "deteriorating": 0.12, "severe": 0.0},
        "disc_boost": {
            "fresh": {"0": 1.0, "10": 1.06, "20": 1.15, "30": 1.22},
            "deteriorating": {"0": 1.0, "10": 1.30, "20": 1.70, "30": 1.90},
            "severe": {"0": 1.0, "10": 1.0, "20": 1.0, "30": 1.0},
        },
        "rate_cap": 0.9,
        "price_factor": {"fresh": 1.0, "deteriorating": 0.85, "severe": 0.0},
    },
    "retail": {"horizon_days": 3, "discounts_pct": [10, 20, 30]},
    "gates": {
        "processor_max_p_severe": 0.15,
        "feed_max_p_severe": 0.10,
        "severe_only_compost_p_severe": 0.5,
    },
    "processor": {"pickup_lag_days": 1},
    "costs": {"handling_rwf_per_kg": 20},
    "compost": {"avoided_disposal_rwf_per_kg": 50},
    "scan": {"human_check_below_confidence": 0.6, "min_margin": 0.2},
}

BASE_BUYERS = {
    "buyers": [
        {
            "id": "proc",
            "type": "processor",
            "name": "Processor",
            "price_rwf_per_kg": 640,
            "min_kg": 20,
            "accepted_stages": ["fresh", "deteriorating"],
            "transport_rwf": 1500,
        }
    ]
}


def mutate(base, **path_values):
    raw = copy.deepcopy(base)
    for dotted, value in path_values.items():
        keys = dotted.split(".")
        node = raw
        for key in keys[:-1]:
            node = node[int(key)] if isinstance(node, list) else node[key]
        last = keys[-1]
        if value is REMOVE:
            if isinstance(node, list):
                del node[int(last)]
            else:
                del node[last]
        elif isinstance(node, list):
            node[int(last)] = value
        else:
            node[last] = value
    return raw


def test_parse_assumptions_accepts_the_real_shape():
    parsed = parse_assumptions(BASE_ASSUMPTIONS)
    assert parsed.retail.discounts_pct == (10, 20, 30)
    assert parsed.sell_through.discount_boost["deteriorating"][20] == 1.70


@pytest.mark.parametrize(
    "mutation, message",
    [
        ({"schema_version": 2}, "schema_version"),
        ({"stage_dynamics.p_fresh_to_det": 1.2}, "between 0 and 1"),
        ({"stage_dynamics.p_det_to_severe": -0.1}, "between 0 and 1"),
        ({"stage_dynamics.p_fresh_to_det": REMOVE}, "missing"),
        ({"sell_through.base_rate.fresh": 1.5}, "between 0 and 1"),
        ({"sell_through.base_rate.severe": 0.05}, "severe"),
        ({"sell_through.price_factor.fresh": 0.8, "sell_through.price_factor.deteriorating": 0.9}, "not pay more"),
        ({"sell_through.disc_boost.fresh": {"0": 1.0, "10": 1.5, "20": 1.2, "30": 1.3}}, "more slowly"),
        ({"retail.discounts_pct": [10, 15]}, "no sell-through boost"),
        ({"sell_through.disc_boost.fresh": {"0": 0.8, "10": 1.06, "20": 1.15, "30": 1.22}}, "exactly 1"),
        ({"sell_through.disc_boost.fresh": {"0": 1.0, "10": -1.06, "20": 1.15, "30": 1.22}}, "above 0"),
        ({"sell_through.disc_boost.severe": {"0": 1.0, "10": 1.0}}, "no sell-through boost"),
        ({"sell_through.rate_cap": 1.2}, "above 0"),
        ({"retail.horizon_days": 0}, None),  # 0-day window is legal: nothing can sell
        ({"retail.horizon_days": -1}, "must not be negative"),
        ({"retail.discounts_pct": [10, 10, 20]}, "unique"),
        ({"retail.discounts_pct": [10.5]}, "whole percent"),
        ({"retail.discounts_pct": [150]}, "under 100"),
        ({"gates.processor_max_p_severe": 1.5}, "between 0 and 1"),
        ({"processor.pickup_lag_days": -1}, "must not be negative"),
        ({"costs.handling_rwf_per_kg": -1}, "must not be negative"),
        ({"compost.avoided_disposal_rwf_per_kg": -1}, "must not be negative"),
        ({"scan.human_check_below_confidence": 0.0}, "above 0"),
        ({"scan.min_margin": 1.5}, "between 0 and 1"),
    ],
)
def test_bad_assumptions_rejected(mutation, message):
    raw = mutate(BASE_ASSUMPTIONS, **mutation)
    if message is None:
        assert parse_assumptions(raw).retail.horizon_days == 0
    else:
        with pytest.raises(ConfigError, match=message):
            parse_assumptions(raw)


def test_missing_section_rejected():
    raw = mutate(BASE_ASSUMPTIONS, **{"sell_through": REMOVE})
    with pytest.raises(ConfigError, match="missing section"):
        parse_assumptions(raw)


def test_buyers_parse_and_inherit_default_lag():
    assumptions = parse_assumptions(BASE_ASSUMPTIONS)
    (buyer,) = parse_buyers(BASE_BUYERS, assumptions)
    assert buyer.pickup_lag_days == 1
    assert buyer.accepted_stages == frozenset({"fresh", "deteriorating"})


def test_buyer_explicit_lag_overrides_default():
    raw = copy.deepcopy(BASE_BUYERS)
    raw["buyers"][0]["pickup_lag_days"] = 3
    (buyer,) = parse_buyers(raw, parse_assumptions(BASE_ASSUMPTIONS))
    assert buyer.pickup_lag_days == 3


@pytest.mark.parametrize(
    "mutation, message",
    [
        ({"buyers.0.type": "exporter"}, "unknown type"),
        ({"buyers.0.accepted_stages": ["severe"]}, "severe"),
        ({"buyers.0.accepted_stages": []}, "non-empty"),
        ({"buyers.0.price_rwf_per_kg": -5}, "must not be negative"),
        ({"buyers.0.min_kg": -1}, "must not be negative"),
        ({"buyers.0.id": ""}, "non-empty"),
        ({"buyers.0.pickup_lag_days": -2}, "must not be negative"),
    ],
)
def test_bad_buyers_rejected(mutation, message):
    raw = mutate(BASE_BUYERS, **mutation)
    with pytest.raises(ConfigError, match=message):
        parse_buyers(raw, parse_assumptions(BASE_ASSUMPTIONS))


def test_duplicate_buyer_ids_rejected():
    raw = copy.deepcopy(BASE_BUYERS)
    raw["buyers"].append(copy.deepcopy(raw["buyers"][0]))
    with pytest.raises(ConfigError, match="duplicate buyer id"):
        parse_buyers(raw, parse_assumptions(BASE_ASSUMPTIONS))


def test_empty_buyer_list_rejected():
    with pytest.raises(ConfigError, match="non-empty"):
        parse_buyers({"buyers": []}, parse_assumptions(BASE_ASSUMPTIONS))


def test_prices_parse():
    record = parse_prices(
        {
            "normal_price_rwf_per_kg": 1000,
            "recorded_on": "2026-12-18",
            "source": "recorded at a Kigali market",
            "label": "Measured",
        }
    )
    assert record.normal_price_rwf_per_kg == 1000
    assert record.recorded_on == "2026-12-18"


@pytest.mark.parametrize(
    "mutation, message",
    [
        ({"normal_price_rwf_per_kg": 0}, "above 0"),
        ({"normal_price_rwf_per_kg": -3}, "must not be negative"),
        ({"recorded_on": 18}, "date as text or null"),
        ({"source": ""}, "non-empty"),
        ({"label": None}, "non-empty"),
    ],
)
def test_bad_prices_rejected(mutation, message):
    raw = mutate(
        {
            "normal_price_rwf_per_kg": 1000,
            "recorded_on": None,
            "source": "placeholder",
            "label": "Example data",
        },
        **mutation,
    )
    with pytest.raises(ConfigError, match=message):
        parse_prices(raw)
