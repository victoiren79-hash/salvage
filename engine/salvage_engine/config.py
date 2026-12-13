"""Turning raw configuration (the parsed JSON files) into validated engine types.

The engine never reads files. Callers load the JSON and hand the dictionaries to
these parsers, which reject anything malformed or internally inconsistent.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from types import MappingProxyType
from typing import Any

from ._validation import count, non_negative, number, text
from .models import STAGES, Buyer, ConfigError, stage

SUPPORTED_SCHEMA_VERSION = 1


@dataclass(frozen=True, slots=True)
class StageDynamics:
    """Daily chance of moving one stage further."""

    p_fresh_to_deteriorating: float
    p_deteriorating_to_severe: float


@dataclass(frozen=True, slots=True)
class SellThrough:
    """Share of the remaining stock that sells per day, and the price it sells at.

    `discount_boost[stage][discount]` is the multiplier a discount applies to
    that stage's base rate: a discount moves little extra volume on fresh
    produce and a lot on soft produce, which is what makes stage matter.
    """

    base_rate: Mapping[str, float]
    discount_boost: Mapping[str, Mapping[int, float]]
    rate_cap: float
    price_factor: Mapping[str, float]

    def boost(self, stage: str, discount_pct: int) -> float:
        return self.discount_boost[stage][discount_pct]


@dataclass(frozen=True, slots=True)
class Retail:
    """The window over which selling at the stall is valued."""

    horizon_days: int
    discounts_pct: tuple[int, ...]


@dataclass(frozen=True, slots=True)
class Gates:
    """Safety thresholds on the probability that a batch is severely spoiled."""

    processor_max_p_severe: float
    feed_max_p_severe: float
    severe_only_compost_p_severe: float


@dataclass(frozen=True, slots=True)
class Compost:
    avoided_disposal_rwf_per_kg: float


@dataclass(frozen=True, slots=True)
class Costs:
    handling_rwf_per_kg: float


@dataclass(frozen=True, slots=True)
class Scanning:
    """How sure the photo check must be before it names a stage.

    Two tests, both required: the top probability at least `human_check_below_confidence`,
    and the top leading the runner-up by at least `min_margin`. The second is what
    stops a near-tie -- 0.35 against 0.34 -- from being read as a label just
    because the top happened to clear the first test.
    """

    human_check_below_confidence: float
    min_margin: float


@dataclass(frozen=True, slots=True)
class Assumptions:
    schema_version: int
    stage_dynamics: StageDynamics
    sell_through: SellThrough
    retail: Retail
    gates: Gates
    processor_pickup_lag_days: int
    costs: Costs
    compost: Compost
    scan: Scanning


@dataclass(frozen=True, slots=True)
class PriceRecord:
    """The normal selling price of one kilogram at the vendor's stall."""

    normal_price_rwf_per_kg: float
    recorded_on: str | None
    source: str
    label: str


def _section(raw: Mapping[str, Any], where: str, key: str) -> Mapping[str, Any]:
    value = raw.get(key)
    if not isinstance(value, Mapping):
        raise ConfigError(f"{where}: missing section {key!r}")
    return value


def _value(where: str, raw: Mapping[str, Any], key: str) -> float:
    if key not in raw:
        raise ConfigError(f"{where}: missing {key!r}")
    try:
        return number(f"{where}.{key}", raw[key])
    except (TypeError, ValueError) as exc:
        raise ConfigError(str(exc)) from exc


def _probability(where: str, raw: Mapping[str, Any], key: str, *, above_zero: bool = False) -> float:
    value = _value(where, raw, key)
    if above_zero:
        if value <= 0.0 or value > 1.0:
            raise ConfigError(f"{where}.{key} must be a probability above 0 and at most 1, got {value!r}")
    elif value < 0.0 or value > 1.0:
        raise ConfigError(f"{where}.{key} must be between 0 and 1, got {value!r}")
    return value


def _non_negative_value(where: str, raw: Mapping[str, Any], key: str) -> float:
    value = _value(where, raw, key)
    if value < 0.0:
        raise ConfigError(f"{where}.{key} must not be negative, got {value!r}")
    return value


def _count_value(where: str, raw: Mapping[str, Any], key: str) -> int:
    if key not in raw:
        raise ConfigError(f"{where}: missing {key!r}")
    try:
        return count(f"{where}.{key}", raw[key])
    except (TypeError, ValueError) as exc:
        raise ConfigError(str(exc)) from exc


def _mapping(where: str, raw: Mapping[str, Any], key: str) -> Mapping[str, Any]:
    value = raw.get(key)
    if not isinstance(value, Mapping):
        raise ConfigError(f"{where}: missing table {key!r}")
    return value


def _stage_table(where: str, raw: Mapping[str, Any], key: str) -> dict[str, float]:
    table = _mapping(where, raw, key)
    if set(table) != set(STAGES):
        raise ConfigError(f"{where}.{key} must have exactly the stages {', '.join(STAGES)}")
    return {name: _probability(f"{where}.{key}", table, name) for name in STAGES}


def _boost_table(where: str, raw: Mapping[str, Any], key: str) -> dict[str, dict[int, float]]:
    """Per-stage discount multipliers: {"fresh": {"0": 1.0, "10": 1.06, ...}, ...}."""
    table = _mapping(where, raw, key)
    if set(table) != set(STAGES):
        raise ConfigError(f"{where}.{key}: keys must be the stages {', '.join(STAGES)}")
    parsed: dict[str, dict[int, float]] = {}
    for stage_name in STAGES:
        per_stage = _mapping(f"{where}.{key}", table, stage_name)
        boosts: dict[int, float] = {}
        for discount, boost in per_stage.items():
            if not (isinstance(discount, str) and discount.isdigit()):
                raise ConfigError(
                    f"{where}.{key}.{stage_name}: keys must be discount percentages as text, got {discount!r}"
                )
            # A boost is a multiplier, not a probability: it may exceed 1.
            value = number(f"{where}.{key}.{stage_name}.{discount}", boost)
            if value <= 0.0:
                raise ConfigError(f"{where}.{key}.{stage_name}.{discount} must be above 0, got {value!r}")
            boosts[int(discount)] = value
        if boosts.get(0) != 1.0:
            raise ConfigError(f"{where}.{key}.{stage_name}: a 0% discount must have a boost of exactly 1")
        ordered = sorted(boosts.items())
        for discount_pct, boost in ordered:
            if boost < 1.0:
                raise ConfigError(
                    f"{where}.{key}.{stage_name}: a discount must not sell through more slowly, "
                    f"got {boost!r} at {discount_pct}%"
                )
        for (_, lower), (_, higher) in zip(ordered, ordered[1:], strict=False):
            if higher < lower:
                raise ConfigError(
                    f"{where}.{key}.{stage_name}: a bigger discount must not sell through more slowly"
                )
        parsed[stage_name] = dict(ordered)
    return parsed


def _sell_through(raw: Mapping[str, Any]) -> SellThrough:
    where = "sell_through"
    base_rate = _stage_table(where, raw, "base_rate")
    price_factor = _stage_table(where, raw, "price_factor")
    for name, table in (("base_rate", base_rate), ("price_factor", price_factor)):
        if table["severe"] != 0.0:
            raise ConfigError(f"{where}.{name}: severe produce cannot be sold, so 'severe' must be 0")
    for better, worse in zip(STAGES, STAGES[1:], strict=False):
        if price_factor[better] < price_factor[worse]:
            raise ConfigError(f"{where}.price_factor: buyers must not pay more as produce gets worse")
    return SellThrough(
        base_rate=MappingProxyType(base_rate),
        discount_boost=MappingProxyType(_boost_table(where, raw, "disc_boost")),
        rate_cap=_probability(where, raw, "rate_cap", above_zero=True),
        price_factor=MappingProxyType(price_factor),
    )


def _retail(raw: Mapping[str, Any], sell_through: SellThrough) -> Retail:
    where = "retail"
    discounts = raw.get("discounts_pct")
    if not isinstance(discounts, list):
        raise ConfigError(f"{where}: missing list 'discounts_pct'")
    for discount in discounts:
        if isinstance(discount, bool) or not isinstance(discount, int) or not 0 < discount < 100:
            raise ConfigError(
                f"{where}.discounts_pct: each discount must be a whole percent under 100, got {discount!r}"
            )
        for stage_name in STAGES:
            if discount not in sell_through.discount_boost[stage_name]:
                raise ConfigError(
                    f"{where}.discounts_pct: no sell-through boost is configured for "
                    f"{discount}% on {stage_name}"
                )
    if discounts != sorted(set(discounts)):
        raise ConfigError(f"{where}.discounts_pct: discounts must be unique and increasing")
    return Retail(horizon_days=_count_value(where, raw, "horizon_days"), discounts_pct=tuple(discounts))


def _scanning(raw: Mapping[str, Any]) -> Scanning:
    """The photo check's two abstention tests, both required to be probabilities."""
    where = "scan"
    return Scanning(
        human_check_below_confidence=_probability(where, raw, "human_check_below_confidence", above_zero=True),
        min_margin=_probability(where, raw, "min_margin"),
    )


def parse_assumptions(raw: Mapping[str, Any]) -> Assumptions:
    """Validate the parsed `assumptions.json`."""
    where = "assumptions"
    version = raw.get("schema_version")
    if version != SUPPORTED_SCHEMA_VERSION:
        raise ConfigError(f"{where}: unsupported schema_version {version!r}, expected {SUPPORTED_SCHEMA_VERSION}")
    dynamics_raw = _section(raw, where, "stage_dynamics")
    sell_through = _sell_through(_section(raw, where, "sell_through"))
    gates_raw = _section(raw, where, "gates")
    return Assumptions(
        schema_version=version,
        stage_dynamics=StageDynamics(
            p_fresh_to_deteriorating=_probability("stage_dynamics", dynamics_raw, "p_fresh_to_det"),
            p_deteriorating_to_severe=_probability("stage_dynamics", dynamics_raw, "p_det_to_severe"),
        ),
        sell_through=sell_through,
        retail=_retail(_section(raw, where, "retail"), sell_through),
        gates=Gates(
            processor_max_p_severe=_probability("gates", gates_raw, "processor_max_p_severe"),
            feed_max_p_severe=_probability("gates", gates_raw, "feed_max_p_severe"),
            severe_only_compost_p_severe=_probability("gates", gates_raw, "severe_only_compost_p_severe"),
        ),
        processor_pickup_lag_days=_count_value("processor", _section(raw, where, "processor"), "pickup_lag_days"),
        costs=Costs(
            handling_rwf_per_kg=_non_negative_value("costs", _section(raw, where, "costs"), "handling_rwf_per_kg")
        ),
        compost=Compost(
            avoided_disposal_rwf_per_kg=_non_negative_value(
                "compost", _section(raw, where, "compost"), "avoided_disposal_rwf_per_kg"
            )
        ),
        scan=_scanning(_section(raw, where, "scan")),
    )


def parse_buyers(raw: Mapping[str, Any], assumptions: Assumptions) -> tuple[Buyer, ...]:
    """Validate the parsed `buyers.json`. Each buyer's pickup lag falls back to the configured default."""
    where = "buyers"
    entries = raw.get("buyers")
    if not isinstance(entries, list) or not entries:
        raise ConfigError(f"{where}: expected a non-empty list under 'buyers'")
    buyers: list[Buyer] = []
    seen: set[str] = set()
    for position, entry in enumerate(entries):
        item = f"{where}[{position}]"
        if not isinstance(entry, Mapping):
            raise ConfigError(f"{item}: expected an object")
        try:
            buyer = Buyer(
                buyer_id=text(f"{item}.id", entry.get("id")),
                kind=text(f"{item}.type", entry.get("type")),
                name=text(f"{item}.name", entry.get("name")),
                price_rwf_per_kg=entry.get("price_rwf_per_kg"),  # type: ignore[arg-type]
                min_kg=entry.get("min_kg"),  # type: ignore[arg-type]
                accepted_stages=frozenset(_accepted_stages(item, entry)),
                transport_rwf=non_negative(f"{item}.transport_rwf", entry.get("transport_rwf", 0)),
                pickup_lag_days=entry.get("pickup_lag_days", assumptions.processor_pickup_lag_days),
            )
        except ConfigError:
            raise
        except (TypeError, ValueError) as exc:
            raise ConfigError(str(exc)) from exc
        if buyer.buyer_id in seen:
            raise ConfigError(f"{item}: duplicate buyer id {buyer.buyer_id!r}")
        seen.add(buyer.buyer_id)
        buyers.append(buyer)
    return tuple(buyers)


def _accepted_stages(item: str, entry: Mapping[str, Any]) -> list[str]:
    stages = entry.get("accepted_stages")
    if not isinstance(stages, list) or not stages:
        raise ConfigError(f"{item}: 'accepted_stages' must be a non-empty list")
    return [stage(name) for name in stages]


def parse_prices(raw: Mapping[str, Any]) -> PriceRecord:
    """Validate the parsed `prices.json`."""
    where = "prices"
    recorded_on = raw.get("recorded_on")
    if recorded_on is not None and not isinstance(recorded_on, str):
        raise ConfigError(f"{where}: 'recorded_on' must be a date as text or null")
    try:
        source = text(f"{where}.source", raw.get("source"))
        label = text(f"{where}.label", raw.get("label"))
    except (TypeError, ValueError) as exc:
        raise ConfigError(str(exc)) from exc
    price = _non_negative_value(where, raw, "normal_price_rwf_per_kg")
    if price <= 0.0:
        raise ConfigError(f"{where}.normal_price_rwf_per_kg must be above 0, got {price!r}")
    return PriceRecord(normal_price_rwf_per_kg=price, recorded_on=recorded_on, source=source, label=label)
