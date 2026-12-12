# Changelog

## Unreleased

### Added
- **Mandatory vendor confirmation for every scanned batch.** Photo → the photo
  check's estimate → the vendor confirms a condition → the batch enters
  actionable stock → the engine recommends → the vendor records the action →
  it appears in the session ledger. The estimate and the confirmation are two
  fields and neither is filled in from the other.
  - The last step is a record, not a sale. One tap on the Recommendation screen,
    or "Act on all N urgent" on Stock, posts to `POST /batches/{id}/act`, marks
    the batch handled, and appends to the session ledger on Impact. The entry
    holds the engine's estimate of that option for the confirmed condition; the
    app does not check that the action was carried out and records no sale.
  - API: `BatchIn.confirmed_stage`; `BatchOut` carries `source`
    (`ai_scan` or `manual`), `confirmed_stage`, `confirmed_at`, `ai_stage`,
    `ai_confidence`, `needs_human_check`; `BatchListOut.unconfirmed`; error code
    `batch_unconfirmed`.
  - `api/tests/test_confirmation.py`: 37 tests, one proof each (an estimate
    cannot enter stock alone, sure or unsure; the estimate survives a different
    confirmation; the confidence is stored; a manual entry is manual; the engine
    follows the confirmed stage; the recommendation and action endpoints refuse
    an unconfirmed record; old seed entries are not read as confirmations; the
    whole workflow still runs, from a real photo through the ledger). All 37
    fail on the previous code.
  - Web tests for the Scan screen (9), Stock (5), Recommendation (3) and the
    condition note (7). The 17 screen tests fail on the previous screens.
- **Every simulation result says which workflow it simulates.** The committed
  figures come from an arm with no vendor in it, in which the engine used the
  photo check's probabilities. Each of the four result files now carries a
  `design` block (`id: engine_on_photo_check_probabilities`, label *Earlier
  design*) with a one-sentence description, written by `sim/run_all.py`. The
  sentences the simulator generates name that design instead of the app.
- `sim/tests/test_design.py` (5 tests): every committed file declares the
  design; no committed sentence says "Salvage"; the declared design is the
  earlier one without a vendor; the label matches the arm that actually runs
  (the headline's arm is given `ClassifierBootstrap.sample`; the arms it is
  compared with get no classifier); and feeding the committed numbers back
  through the generators reproduces the committed sentences word for word.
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
  them fail on the previous screen, each on its own assertion. (The file now
  holds 31 tests; see "Every simulation result says which workflow it
  simulates" below.)

### Changed
- **A batch from the photo check enters stock only with the vendor's confirmed
  condition.** Before, the Scan screen preselected the estimate, "Add to stock"
  sent the estimate straight to the engine, and `POST /batches` accepted
  probabilities with no confirmation. Now:
  - `POST /batches` refuses a photo check's estimate without `confirmed_stage`
    (422, `batch_unconfirmed`). `GET /batches/{id}/recommendation` and
    `POST /batches/{id}/act` refuse a stored batch with no confirmation the same
    way, whatever the query or body says. This is the server's rule, not the
    button's.
  - The engine is handed the confirmed stage as certain (`StageBelief.one_hot`)
    and nothing about the estimate. Its calculations and routes are unchanged.
  - A record with no confirmation is never valued: no best move, no loss, not in
    money at risk or urgency. `GET /batches` lists such records separately
    under `unconfirmed`, so nothing disappears silently. None can be created
    through the API any more.
  - **Seed migration, explicit.** Every entry in `api/seed/seed.json` now states
    `source` and `confirmed_stage`; the committed seed confirms each estimate.
    An entry without them, which is what every entry looked like before, loads
    as unconfirmed and is never treated as if the vendor had agreed.
  - **Contract changes.** `BatchOut.stage_probs` is nullable and is the photo
    check's own probabilities (null for a manual entry). `BatchOut.top_stage` is
    removed; read `confirmed_stage` for the condition in use and `ai_stage` for
    the estimate.
  - **Demo figures moved, although the engine did not.** Told the 30 kg seed
    batch is fresh rather than 92% fresh, the engine prefers full price:
    16,454 RWF (was the processor at 15,357). Money at risk 5,915 → 5,183 RWF;
    the two urgent seed batches 18,412 → 20,275 RWF; the processor break-even
    moves from "under 630" to "648 RWF/kg or more". README, demo script and
    STATUS say so.
  - **The app no longer hedges its advice with the model's uncertainty.** The
    simulation still runs on the model's probabilities, so the Impact figures
    describe the earlier behaviour. The screen and every document say which
    workflow they describe; see "The Impact screen no longer presents the
    simulation as the app's measured performance" below.
- `/scan` and the stored estimate now read the probabilities through one
  function (`app/assessment.py`), so the stage shown on the Scan screen is the
  stage kept with the batch. On an exact tie `/scan` now names the worse stage,
  as the engine does; it used to name the first one in file order.
- Scan screen: the estimate is shown as an estimate ("Photo check: AI estimate")
  with its confidence and the line "It does not decide anything until you
  confirm the condition below"; no condition is preselected; the button reads
  "Confirm and add to stock" and stays off until a condition is chosen; an
  unsure photo check shows an amber warning ("The AI is not sure. Look at the
  tomatoes and choose the condition yourself"); the honesty line reads "The
  photo check is a visual estimate, not a food-safety assessment".
- Stock and Recommendation show where each condition came from, in plain words:
  "The photo check said Fresh (61% sure). You confirmed Severely deteriorated
  instead. Your choice is used." or "Condition entered by hand. No photo check
  was used.", and "The photo check was unsure." where that applies.
- README, writeup and evaluation report no longer say the app's engine consumes
  the model's probability vector; that is true of the simulation only.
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
  - The 14-day chart's caption said bar height was "income earned that day:
    stall sales plus bulk sales". The simulated arm can route a batch to
    compost, whose value in the run is the disposal fee avoided, so the caption
    now names that leg too: "stall sales, plus a bulk sale on the day it
    happens… and for compost the disposal fee it avoids". The drawn figures are
    unchanged; only the sentence describing them was wrong.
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
- **The Impact screen no longer presents the simulation as the app's measured
  performance.** It used to call the simulated arm "Salvage" and read as a
  result of the current product. That arm has no vendor in it: the engine is
  given the photo check's probabilities, redrawn every morning, and the top
  recommendation is carried out automatically. The app gives the engine the
  condition the vendor confirmed, once, and records an action without carrying
  it out. The screen now:
  - opens with "A benchmark of the earlier design, not a result of this app",
    prints the description from the files, and says no vendor has used either
    version;
  - takes the arm's name from the result files (bar labels, timeline legend,
    `aria-label`), and refuses to show files that do not declare the earlier
    design, since the words on the page would not describe them;
  - tags each simulated card *Simulated* and leaves the session ledger untagged;
  - retitles "What the AI is worth" as "What the engine was told", with rows
    saying what each arm is given: no photo check, the photo check's
    probabilities, the true condition treated as certain. The last row is the
    closest match to the app's engine input and is not a result for the app: it
    assumes the vendor's condition is always right and the recommendation is
    always followed, and how often a vendor confirms correctly has not been
    measured;
  - renames the key's "Estimated waste prevented" to "Simulated difference in
    binned kilograms" and says it is not a measure of waste the app has
    prevented;
  - calls the ledger total "Estimated value of these actions" and states that
    the app does not check that an action was carried out and records no sale.
  - The numbers did not change. All 131 values in `sim/out/*.json` are identical
    to before; only the `design` block, `headline.notes`, and one sentence each
    in `misspecification.json` and `value_of_model.json` differ. Nothing in the
    vendor-confirmation rule or the engine's calculations was touched.
  - `ImpactPage.test.tsx` grew to 30 tests (16 fail on the previous screen and
    files, each on its own assertion), covering: the scope statement comes
    first and prints no figure of its own; the arm's name is read from the
    files; a file without a `design` block (or with a different one) is refused;
    no simulated sentence calls the arm "Salvage"; the value table says which
    row resembles the app and that none is a result for it; recorded actions are
    never called revenue or income; a missing estimate prints a dash, not a
    figure; and "waste" appears only in the key that says it is not measured.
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
- **A batch entered by hand was stored and returned as a 100% confident reading
  of the model.** It is recorded as a manual entry now, with no estimate, no
  confidence and no needs-check flag; nothing is invented for it.
- **The condition chips were unreachable when the photo check failed.** The
  screen showed only the error, although its message said to pick the stage by
  hand below. The vendor can now enter the condition by hand when the photo
  check is unavailable or the photo unreadable, and without a photo at all.
- A new photo no longer inherits the vendor's earlier choice.
- The unsure warning used amber text on an amber tint (3.95:1). It takes ink
  text on the tint now (11.1:1), as the theme requires.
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
