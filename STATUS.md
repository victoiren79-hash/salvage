# STATUS

## Current state (2026-12-16)

Release shape, not a demo. The app opens straight into a working stall; there is
no sign-up, no settings dialog, and no user-facing "demo" language. The stall
starts **empty** — a first-time visitor sees only produce they add — with the
three sample batches available on request from Stock. The current suite is **149
engine, 46 simulation, 485 API and 143 web** tests, with mypy, TypeScript and the
production build clean.

The dated entries below are historical. `README.md` is the current description
wherever they differ.

Last updated: 2026-12-16 (empty first run and optional samples; the ledger
redesign; settings, currency and the batch-details dialog removed).

## 2026-12-16 — the stall opens empty and asks before it shows samples

- **Empty first run.** Startup no longer seeds the starter stall. A visitor who
  has done nothing sees an empty Stock screen, not three batches they never
  added. `SALVAGE_SEED_STOCK=1` loads the samples at startup only for a local
  run; the API suite sets it so its existing seeded-stock tests still describe
  the same rows.
- **Samples on request.** The empty Stock screen offers **Or load 3 sample
  batches**, which calls the new authenticated `POST /stall/sample`. It is
  idempotent and refuses any stall except the starter one, so a real account
  cannot fill its ledger with sample produce. The three rows can be removed one
  at a time like any other batch.
- **No settings, no currency switch.** The settings dialog and the account
  dialog are gone from the shell. RWF is the unit of record and the only
  currency the app shows; the server-side conversion and its tests remain, but
  no screen offers a choice.
- **Weight and price on Scan.** The batch-details dialog is gone. Condition,
  weight, price and the mold flag are on the Scan screen itself, with the CTA
  beneath them. The success path still lands directly on the recommendation.
- **Ledger redesign.** Warm paper, two self-hosted typefaces, hairline rules and
  a single green action replace the earlier card-and-shadow layout. The photo is
  the recognition aid in Stock and the batch header; the best move and its value
  are the largest type on the decision screen. Tests were rewritten to the new
  labels and structure, including a new Stock test that proves the samples are
  not shown until the button is pressed.

## 2026-12-16 — no sign-up, rebuilt UI, simulation moved to /method

- **The front door.** `POST /stall/session` returns a token for the starter stall
  that owns the sample inventory. It takes no caller input, so it cannot reach
  another stall. `SALVAGE_STARTER_STALL=0` closes it for deployments that use the
  optional account API. The SignIn page and its tests are gone.
- **The shell.** One navigation landmark: a bottom tab bar and top bar on phones,
  a left rail on desktop. The old signed-in banner, sign-out button and split
  layouts are gone. The wordmark and settings dialog are the only chrome.
- **Scan.** A photo card with **Try a sample** (a real ONNX run on a bundled
  photograph), the estimate and confidence bar, three condition rows, and the
  batch details in a sheet. The vendor still confirms every condition; the
  estimate is still never a choice. The success path opens the recommendation
  directly — the best move is the next thing the vendor sees, not a stop in Stock.
- **Stock.** One grouped list, a row per batch, rather than a six-column table:
  photograph, condition, best move and value, with a single urgent action.
- **Recommendation.** One decision card: best move and money, the next step, the
  waiting strip, the alternatives, and the engine's working folded away.
- **Impact.** Three figures and the actions behind them, plus one line saying
  they are estimates, not verified revenue. No simulation and no wall of caveats.
- **How SALVAGE works** (`/method`). The model's measured 45% accuracy, the
  decision rule, and the simulation's committed headline (+22.5% income, 61.2%
  less binned), explicitly labelled a benchmark of the earlier design.
- **Tests rewritten to the shipped screens**, including new coverage for
  `/method`, the no-sign-up bootstrap, stall retry, and token-expiry recovery.
  The removed sign-in and simulation-on-Impact tests describe screens that no
  longer exist; their honesty properties moved to the new tests.
- **Docs.** README, deploy notes, data-ownership and writeup describe the new
  front door and page split. The video script is now `docs/walkthrough.md`.


## Done

- **Repo and config.** `config/assumptions.json`, `buyers.json`, `prices.json`
  are the single source of truth; the engine, API, UI assumptions sheet and
  simulation all read the same values.
- **Engine** (`engine/`, 148 tests, mypy strict, ruff clean): stage dynamics,
  sell-through, retail/processor/feed/compost value functions, safety gating,
  ranking, template-only explanations, cost of waiting, break-even bisection.
  Pure stdlib; a test asserts no web/ML/numeric imports.
- **Data** (`ml/prepare_data.py`): licence verified (CC BY 4.0), archive SHA-256
  verified, tomato subset extracted, **batch-held-out** split (longitudinal
  dataset), deterministic and frozen. Leakage audit: test has no original within
  4 perceptual-hash bits of any train original.
- **Model** (`ml/train.py`, `ml/evaluate.py`): MobileNetV3-Small, phone-style
  augmentation, temperature calibration (ECE 0.41 → 0.16), abstention threshold,
  colour-histogram baseline, ONNX export (0.38 MB, verified against PyTorch).
  Test accuracy 44.8% vs 13.6% baseline on the held-out January batch; per-class
  recall 81% / 52% / 35%. Artifacts committed.
- **API** (`api/`, 361 tests, ruff and mypy clean): `/scan` (ONNX), `/batches` sorted by RWF at risk,
  `/recommendation` with what-if parameters, `/act`, `/impact`, `/config`,
  `/demo/reset`, live `/simulate`. One error shape; committed `openapi.json`
  with a drift test. `/batches` refuses a photo check's estimate that arrives
  without the vendor's `confirmed_stage` (422 `batch_unconfirmed`), and so do
  `/recommendation` and `/act` for a stored batch with no confirmation.
- **Simulation** (`sim/`, 46 tests): three arms on the same stock, classifier
  bootstrap from the real confusion matrix, sensitivity, misspecification,
  value-of-model. Every open batch is offered again each day. `sim/out/*.json`
  regenerated (a repeat run reproduces them byte for byte) and mirrored to
  `web/public/sim/` for the Impact screen. Every result file states which
  workflow it simulates (`design`): the earlier design, with the engine on the
  photo check's probabilities and no vendor. The generated sentences name that
  design, never the app.
- **Frontend** (`web/`, 125 tests, build and typecheck clean): Scan, Stock,
  Recommendation and Impact fully wired to the API, with empty, loading and error
  states, 48px targets, AA-safe palette, safe-area padding. The Impact screen's
  labels and figures are pinned by 31 tests that render it against the committed
  simulation files; 16 of them fail on the screen and files as they were before
  it said which workflow it describes. The Scan screen adds nothing until the
  vendor confirms a condition; 17 screen tests fail on the previous screens.
- **End-to-end verified in a browser** at 390×844 on the new flow: a real
  dataset photo of a spoiled tomato, which the photo check calls *Fresh, 61%* →
  the Scan screen shows the estimate, selects nothing and keeps its button off →
  confirm *Severely deteriorated* → Stock lists it as severely deteriorated,
  "The photo check said Fresh (61% sure). You confirmed Severely deteriorated
  instead", best move *Compost 1 000 RWF* → "Do this" → "Marked as handled,
  Compost, 1 000 RWF" → the session ledger on Impact shows "b_004: Compost,
  1 000 RWF". Before the change, the same photo was added with one tap as
  *Fresh — Sell at full price 6 342 RWF*. Also verified in the browser: the
  warning on a 57% photo, a batch entered by hand with no photo, and that the
  Stock header's "Act on all 2 urgent (20 275 RWF)" is the sum of the two urgent
  seed batches' best moves (16,454 and 3,821 RWF).
- **Polish and deploy prep.** All six routes audited in the running app at
  390×844: no tap target under 44px, no horizontal overflow. Dockerfile,
  render.yaml, vercel.json, CORS env, /health warm-up ping and `docs/deploy.md`.
- **Walkthrough script** with every number checked against the live app.
- **Post-audit reliability fixes** (2026-12-13). An independent audit reproduced
  nine defects; each is fixed with a regression test that fails against the code
  as it was:
  1. **Migrations are atomic.** `migrate` used `with connection:` on an autocommit
     connection, so migration 2's `DROP COLUMN` committed on its own. A failure
     before the `ADD COLUMN` left the database unusable on every later start.
  2. **A batch that cannot be read is an error, not a wait.** The recommendation
     screen showed its skeleton forever for a nonexistent or another stall's id.
  3. **Abuse limits.** Registration and scanning are rate-limited per client, and
     a request body over `SALVAGE_MAX_BODY_BYTES` is refused before parsing.
  4. **Inference is off the event loop.** One 39.7 MP photo held `/health` for
     543 ms; it now holds it for 19 ms.
  5. **Impact keeps one quantity per value.** An action stores the weight it was
     recorded at, so correcting a handled batch no longer reports 10 kg beside a
     value computed for 40 kg.
  6. **Serving preprocessing matches evaluation.** It scaled the long side where
     training scaled the short side, distorting every non-square photo.
  7. **EXIF orientation is applied**, once, for both the scanner and the
     thumbnail.
  8. **The warm-up banner clears** when the server returns, instead of latching.
  9. **Vendor names** are whitespace-normalised and refuse control characters and
     bidi overrides.
  Ruff and mypy are now clean on the API (mypy was reporting 17 errors, 7 of them
  a path configuration problem and 8 genuine).

## Decisions worth knowing

- **A batch from the photo check enters stock only on the vendor's confirmed
  condition** (2026-12-11). Before, the Scan screen preselected the estimate and
  "Add to stock" sent it straight to the engine; a manual entry was stored as a
  100% confident reading of the model. Now the estimate and the confirmation are
  two fields on the batch (`ai_stage`, `ai_confidence`, `needs_human_check`
  beside `confirmed_stage`, `confirmed_at`, `source`), the API refuses an
  estimate without a confirmation, and the engine is handed the confirmed stage
  as certain. Two consequences:
  - **Demo figures changed, with the engine untouched.** The 30 kg fresh seed
    batch used to be sent to the processor (15,357 RWF, against 15,076 at full
    price) because the 92/6/2 estimate held back the stall; told the batch is
    fresh, the engine prefers full price (16,454 RWF against 16,236). Money at
    risk 5,915 → **5,183 RWF**; the two urgent seed batches 18,412 →
    **20,275 RWF**. The demo script and README examples say so.
  - **The app no longer hedges its advice with the model's uncertainty.** The
    engine answers for the condition the vendor confirmed, so a vendor who
    confirms *fresh* on partly spoiled produce gets advice for fresh produce.
    The simulation still runs on the model's probability vector, so the Impact
    figures describe the earlier behaviour; the screen and every document say
    so (next entry). What to do about it is listed under Next.
  - The seed file was migrated explicitly (`source` and `confirmed_stage` on
    every entry). A seed entry from before this rule, which has probabilities and
    nothing else, loads as unconfirmed: it is listed apart, never recommended,
    never valued, and its probabilities are never read as a confirmation.
- **The Impact screen says which workflow its numbers describe** (2026-12-11).
  Every simulated figure comes from an arm with no vendor in it: the engine is
  given the photo check's probabilities, drawn afresh each morning, and the top
  recommendation is carried out automatically. The app instead gives the engine
  the condition the vendor confirmed, once, and records one action per batch
  without carrying anything out. The screen used to call that arm "Salvage" and
  to introduce the simulated difference in binned kilograms as "Estimated waste
  prevented". Now:
  - Every result file carries a `design` block
    (`engine_on_photo_check_probabilities`, labelled *Earlier design*) with a
    one-sentence description, and the generated sentences name the earlier
    design. All 131 numbers in the four files are unchanged; only that block
    and three sentences differ.
  - The screen opens with "A benchmark of the earlier design, not a result of
    this app", takes the arm's name from the files, tags every simulated card,
    and refuses to show a result file that does not declare the earlier design.
  - "What the AI is worth" is "What the engine was told", with rows that say
    what each arm is given. The last row (the true condition, treated as
    certain) is the closest match to the app's engine input: +1.4% income vs
    sell-and-bin, against +4.0% for the photo check's probabilities. It assumes
    the condition is always right and the recommendation always followed, so
    the screen says it is not a result for the app.
  - The key's "Estimated waste prevented" is "Simulated difference in binned
    kilograms", with "It is not a measure of waste the app has prevented." The
    ledger total is "Estimated value of these actions", and its text says the
    app does not check that an action was carried out and records no sale.
  - **The existing simulation cannot represent the current workflow
    honestly.** That would take a rate at which vendors confirm correctly,
    which has never been measured, so no replacement result was manufactured.
    README, writeup, theme paragraph, demo script and evaluation report
    attribute the figures to the earlier design the same way.
  - Not changed: `POST /simulate`, which nothing in the UI calls, runs the
    same earlier-design arm, and its response does not carry the `design`
    block.
- **The engine's processor model was wrong, and the audit fixed it
  (2026-12-12).** Two defects, both in `engine/salvage_engine/`:
  - `processor_value` multiplied the buyer's flat price by the stall's
    `price_factor` for the batch's *aged* belief, so a 640 RWF/kg offer was paid
    as 326 RWF/kg for a batch certain to be deteriorating. `buyers.json` gives
    each buyer one price, and `feed_value` already treated its price as flat.
    The price factor now applies only to the stall, where it means "the share of
    the normal price a market customer pays for soft produce". The pickup lag
    still matters, as acceptance odds: the buyer inspects at pickup and declines
    a batch that has gone severely spoiled.
  - The processor's eligibility gate aged the belief by the pickup lag and then
    compared *that* against the 15% severe limit, so a confirmed-deteriorating
    batch read 40% severe after one day and was refused at every quantity, while
    `buyers.json` says it accepts `fresh` and `deteriorating`. Eligibility and
    safety are now judged on the condition the batch is in; the forecast is
    priced, not gated on.
  - Consequence, regenerated from the corrected engine (still byte-identical on
    a rerun): **+22.5%** income vs sell-and-bin (was +9.6%); **61.2%** less
    binned (was 31.8%); **+14.4%** vs discount-by-feel (was +2.8%);
    misspecification worst case **−6.1%** (was −5.3%); the photo check's worth is
    now **not distinguishable from zero** (−343 RWF, was 13,569). The gain is
    larger because a configured buyer is reachable, not because the numbers
    flattered us; it collapses to a 6.1% loss if the processor pays a quarter
    less. Every doc, demo figure and the Impact screen's files were regenerated
    together.
- **Reading freshness is worth little in this world model; choosing the route is
  worth most of the gain.** With the processor reachable, the simulated arm
  routes 58% of batches to it. A perfect condition earns only about 1.7% more
  than the real model's probabilities, inside the sampling error of 60 runs.
  That is the corrected engine's honest answer and it is reported rather than
  hidden; what the engine contributes is the buyer prices and the routing, not
  the label.
- **The simulation overstated every Salvage figure until 2026-12-11.** It
  offered each batch only on its arrival day, so unsold stock was written off
  as waste; and it counted binned kilograms after emptying the batch, so they
  were lost. Both are fixed in `sim/sim/simulate.py` (`_still_open`), with 15
  lifecycle regression tests, 10 of which fail on the old loop. Corrected
  headline at the time: +9.6% income vs sell-and-bin (was +34.4%); +2.8% vs
  discount-by-feel (was +28.0%); 31.8% less binned (was 24.9%); misspecification
  worst case −5.3% (was +19.8%). All of it simulated, none of it measured. The
  2026-12-12 engine fix superseded these figures; the entry is kept because the
  sequence is the point.
- **A perfect condition still does not out-earn the real one by much.** The
  earlier explanation here — that the real model's edge was an artefact of a
  processor paying without inspecting produce — no longer applies, because the
  processor is now gated on the batch's condition and pays for the share it
  expects to accept at pickup. The corrected result is that all three arms
  (no model, the photo check, a perfect condition) land within about 2% of each
  other. The engine's 3-day retail window still biases it toward bulk routes,
  and a batch under the processor's 20 kg minimum can only be emptied at the
  stall, which is why a correctly-read *fresh* small batch can be left unsold at
  the horizon. Both are modelling decisions, listed under Next.
- **Sell-through is per stage.** The build plan's placeholder table had one
  discount boost for all stages; the simulation showed that makes discounting
  always beat full price and the freshness belief irrelevant. Changed to a
  per-stage table (fresh 1.06/1.15/1.22, deteriorating 1.30/1.70/1.90), which
  reproduces the plan's own worked example. Documented in `docs/writeup.md`.
- **The split is by batch, not by image.** The dataset is longitudinal; the same
  tomatoes recur across days and classes. See `ml/artifacts/tomato_split_summary.json`.
- **A simulation run is 14 days, not a week.** The Impact screen, the sentences
  the simulator generates and every document said "per vendor-week" for figures
  that are one vendor's over a 14-day horizon. That overstated every RWF rate
  twofold (the model's worth is 13,569 RWF per vendor-run, about 6,800 RWF a
  week). Corrected in the wording only: the regenerated outputs are byte-identical
  apart from one sentence. The build plan's own spec says "14-day horizon" and
  "vendor-runs"; its demo line said "vendor-weeks".
- **"At-risk rescued" was "less binned" twice.** It replaced a "recovery rate"
  that divided by all stock, but it is the same formula as `binned_reduction_pct`
  (the share of the kg the baseline bins that Salvage does not). The Impact
  screen shows that quantity once, as "Less binned". The field was also removed
  from `headline.json` and from `summarise()` itself (2026-12-13), so no page can
  reintroduce the duplicate; a sim test asserts the key is absent.
- **The Impact screen was audited sentence by sentence against its
  calculations** (2026-12-11). Corrected besides the two above: it claimed the
  arms used "the same random draws" (they share stock only; each arm draws its
  own); "Revenue" included bulk sales without saying so (now "income", defined);
  two of the three sensitivity rows sat under another row's column headers (each
  cell now carries its own factor); a tooltip read "-3.34% more revenue" for a
  loss; the first run was called "representative"; the ledger total was
  "Expected recovered"; and the footer called the ledger's engine estimates
  "simulated". The screen now separates simulated figures, the engine's estimate
  for actions recorded in a demo, and what the prototype does not measure at all.
- **The model is reported honestly.** 44.8% is not flattering; the writeup and
  eval report lead with per-class recall and the coverage curve, and the product
  is built to work when the model is wrong.
- `salvage_dump.txt` (2.9 MB, created 2026-12-09 before this session) was left
  untouched, but it **is** committed: commit 230bc59 (2026-12-11, the frontend
  wiring) picked it up by accident. It is a scratch dump, not an input to
  anything in the repo. Left in place rather than rewritten out of history;
  removing it in a later commit is safe and does not affect any code.

## Blocked / not done

- **Deployment** is configured, not published (your choice): `Dockerfile`,
  `render.yaml`, `web/vercel.json` and `docs/deploy.md` are ready; no public URL
  exists yet. Everything runs locally (`uvicorn` on :8000, Vite on :5173).
- **Real-photo sanity check**: blocked on real photos. There are none on this
  machine; a *degraded-conditions* proxy is done instead
  (`ml/stress_test.py`, results in `docs/eval-report.md`) and is labelled as a
  proxy, not a substitute. This needs 15-30 photos taken at a market.
- **Walkthrough video** is not recorded. The script is ready and rehearsable
  (`docs/walkthrough.md`, all numbers verified against the live app).
- No marketplace, multi-produce, Kinyarwanda/French, or offline mode
  (deliberate non-goals from the plan).

## Next

1. Deploy the API to a free container host and the web app to a static host; add
   the `/health` warm-up call on app load.
2. Take 15–30 real market photos, run them through the model, record the results
   in `docs/eval-report.md` as an honest sanity check.
3. Record the 2–3 minute walkthrough video from a rehearsed run.
4. Decide the two things the corrected simulation points at: make the simulated
   buyers inspect produce and pay by quality, and align the engine's retail
   window (`retail.horizon_days`, now 3) with how long a vendor actually sells.
   Then rerun `sim.run_all` and update these numbers again.
5. Consider raising the sample behind the sensitivity, misspecification and
   value-of-model figures (`small` in `sim/sim/run_all.py`, now 60 vendor-runs,
   about ±2 percentage points).
6. One small decision on the Impact screen: whether the dark outline on *Does it
   hold up?* is meant. It is the one card whose ring has no colour
   (`ring-1 border-line`), unlike every other card's `ring-1 ring-line`.
   (`at_risk_recovered_pct` was removed from the summary on 2026-12-13.)
7. Decide how the simulation should represent the app's workflow. Today the app
   treats the confirmed stage as certain, and the Impact screen shows only a
   benchmark of the earlier design (the engine on the model's probabilities). A
   simulation of the app needs a stated rate at which vendors confirm
   correctly, which has never been measured: any rate would be an assumption to
   declare, not a result. The alternative is an engine that accepts a confirmed
   stage with a stated uncertainty. Both are simulation or engine changes, so
   neither was made here.
8. There is no way to confirm or remove an unconfirmed record from Stock. None
   can be created through the app any more (only a pre-rule seed entry can
   produce one), so the gap only matters if such a seed file is loaded again.
9. `salvage_build_plan.md` and `salvage.md` still describe the earlier flow (an
   optional override, "Needs a human check", `POST /batches` without
   `confirmed_stage`). They were left as written; the README, the writeup, the
   evaluation report and `api/openapi.json` describe the current behaviour.
10. `POST /simulate` runs the same earlier-design arm as the committed files,
   and its response has no `design` block. Nothing in the UI calls it, so it
   was left alone; add the block if it gets a consumer.
