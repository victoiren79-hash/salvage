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
- Simulation tests: 15 lifecycle regression tests (`sim/tests/test_lifecycle.py`)
  and 11 tests that the generated Impact sentences follow the sign of their
  result and never call a 14-day run a week (`sim/tests/test_headlines.py`).
- Web tests for the Impact screen (18, `web/src/features/impact/ImpactPage.test.tsx`):
  they render it against the committed simulation files, not sample data, and
  pin the labels, the metric definitions and every printed figure. Fourteen of
  them fail on the previous screen, each on its own assertion.

### Changed
- **The Impact screen no longer calls a 14-day run a week.** It said "Revenue
  per simulated vendor-week" while each run follows one vendor for the 14-day
  horizon, which overstated every RWF rate twofold. It now says "Simulated
  income per vendor over 14 days"; the simulator's value-of-model sentence and
  the README, evaluation report, writeup, theme paragraph, demo script and
  STATUS say the same. Numbers unchanged: the regenerated outputs are
  byte-identical except for that one sentence.
- **Impact screen labels corrected** against their calculations:
  - "Same stock, same random draws" was false. The arms share arriving stock;
    each draws its own sales and spoilage.
  - "Revenue" included bulk sales without saying so. It is "income" now,
    defined as stall sales plus bulk sales to buyers after transport.
  - The sensitivity table had one set of column headers (`×0.6 ×0.8 nominal
    ×1.2 ×1.4`) above three rows, and they were wrong for two of them (the
    spoil-rate row sweeps ×1.25 and ×1.5; the discount row ×0.7 to ×1.3). Each
    cell now carries its own factor, read from the data.
  - A cell tooltip read "-3.34% more revenue" for a loss. Tooltips now follow
    the sign.
  - The 14-day chart was titled "one representative run". It is the first run.
  - The session ledger's total was "Expected recovered". It is the engine's
    expected value of the actions recorded in a demo, an estimate on example
    batches, and the screen says it is not compared with what the vendor would
    have earned anyway.
  - The footer said "All numbers on this screen are simulated", which swept the
    ledger's engine estimates in with the simulation. A key at the end now
    separates simulated income and binned kilograms, estimated waste prevented,
    the estimated value of recorded actions, and the two things the prototype
    does not have: recorded vendor revenue and measured waste prevented.
  - Two gain statistics were both presented as "vs baseline" without saying so:
    the cards average each run's own gain, the tables compare two averages.
    Each now says which it is, and each income card also gives the gap between
    the two averages shown as bars, which is smaller: **+6.9%** vs sell-and-bin
    and **+1.1%** vs discount-by-feel.
- "At-risk rescued" is no longer shown. It is `binned_reduction_pct` under
  another name (the same formula), so the screen shows that quantity once, as
  "Less binned". The cards now compare with discount-by-feel on binned kilograms
  as well as income. The field stays in `headline.json`, and a simulation test
  pins the two as equal.
- **Contract:** `SellThrough.discount_boost` is now per stage
  (`{stage: {discount: multiplier}}`) instead of one table for all stages. This is
  a breaking change to `config/assumptions.json` and to the `config` payload, made
  before any external consumer existed. Reason: the stage-independent table made
  the freshness belief irrelevant to the decision (the simulation exposed it).
- `GET /batches` now sorts by money at risk from waiting one day, not by P(severe).
- `RecommendationOut.assumptions_used` now includes `processor_price_rwf_per_kg`.
- Simulation summary replaces `recovery_rate` with `at_risk_recovered_pct` and
  adds `share_sold_at_discount_pct`.
- **Every simulation result changed** after the lifecycle fix below. Against
  sell-and-bin, Salvage's income gain went from +34.4% to **+9.6%** on average
  per vendor-run (5th–95th percentile −18.15% to +43.28%); against
  discount-by-feel from +28.0% to **+2.8%**; binned reduction from 24.9% to
  **31.8%**; the misspecification worst case from +19.8% to **−5.3%** (it does
  not survive the processor paying 25% less); the model's worth from 26,838 to
  **13,569 RWF** per vendor-run of 14 days. All simulated, none measured.
- The 14-day timeline now includes a bulk sale on the day it happens, so the
  daily bars add up to each arm's total. They used to leave bulk sales out,
  which made Salvage look like it earned less than it did.
- The misspecification and value-of-model sentences follow the sign of their
  result. They used to assume a gain and read "still recovered -5% more".
- `test_oracle_beats_real_beats_no_model` is now `test_real_and_oracle_beat_no_model`.
  With the corrected lifecycle a perfect classifier earns 0.2–2.1% less than the
  real one in this world model (five seeds, 400 vendor-runs each), because the
  simulated processor pays a flat price without inspecting produce.
- `POST /simulate` takes on the order of twenty seconds at its default size
  (N=200), not the two seconds its description promised. Description corrected;
  nothing in the UI calls it.

### Fixed
- **The simulation offered each batch for sale only on its arrival day.**
  Unsold stock was never offered again and was written off as waste at the end
  of the horizon, which inflated every Salvage figure. A batch is now offered
  every day from arrival until it sells out, is binned or is rerouted
  (`_still_open` in `sim/sim/simulate.py`).
- **Binned kilograms were counted after the batch had been emptied**, so they
  always added zero. Now counted first. This was mostly hidden by the bug above
  and would have erased most of the waste figure once that was fixed.
- Engine validated `disc_boost` as a probability, rejecting legitimate
  multipliers above 1.
- Unknown routes returned a different error body from the rest of the API.
- The processor-price what-if slider started at the normal price instead of the
  buyer's price.
- `sim` was not importable from the API until it became an installed package.
