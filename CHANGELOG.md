# Changelog

## Unreleased

### Added
- Frontend: Scan, Stock, Recommendation and Impact screens wired to the live API.
- API: `/scan` served by the ONNX model; `/recommendation` with what-if query
  parameters; `/simulate` live three-arm run; `/batches` sorted by RWF at risk.
- Simulation: three arms, sensitivity grid, misspecification test, value-of-model.
- Model: MobileNetV3-Small, temperature calibration, ONNX export, evaluation
  artifacts (eval, confusion, val probabilities, labels).
- Data: batch-held-out split with a leakage audit, deterministic and frozen.
- Engine: processor/feed/compost value functions, safety gating, ranking,
  explanations, cost of waiting, break-even.
- Docs: README, writeup, theme paragraph, evaluation report, STATUS.

### Changed
- **Contract:** `SellThrough.discount_boost` is now per stage
  (`{stage: {discount: multiplier}}`) instead of one table for all stages. This is
  a breaking change to `config/assumptions.json` and to the `config` payload, made
  before any external consumer existed. Reason: the stage-independent table made
  the freshness belief irrelevant to the decision (the simulation exposed it).
- `GET /batches` now sorts by money at risk from waiting one day, not by P(severe).
- `RecommendationOut.assumptions_used` now includes `processor_price_rwf_per_kg`.
- Simulation summary replaces `recovery_rate` with `at_risk_recovered_pct` and
  adds `share_sold_at_discount_pct`.

### Fixed
- Engine validated `disc_boost` as a probability, rejecting legitimate
  multipliers above 1.
- Unknown routes returned a different error body from the rest of the API.
- The processor-price what-if slider started at the normal price instead of the
  buyer's price.
- `sim` was not importable from the API until it became an installed package.
