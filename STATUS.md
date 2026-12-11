# STATUS

Last updated: 2026-12-11 (build session; the simulation was corrected and all
of its outputs regenerated the same day, and the Impact screen's labels were
audited against their calculations). This file records what is done, what is
blocked, and what is next, plus the decisions worth knowing.

## Done

- **Repo and config.** `config/assumptions.json`, `buyers.json`, `prices.json`
  are the single source of truth; the engine, API, UI assumptions sheet and
  simulation all read the same values.
- **Engine** (`engine/`, 129 tests, mypy strict, ruff clean): stage dynamics,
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
- **API** (`api/`, 32 tests): `/scan` (ONNX), `/batches` sorted by RWF at risk,
  `/recommendation` with what-if parameters, `/act`, `/impact`, `/config`,
  `/demo/reset`, live `/simulate`. One error shape; committed `openapi.json`
  with a drift test.
- **Simulation** (`sim/`, 34 tests): three arms on the same stock, classifier
  bootstrap from the real confusion matrix, sensitivity, misspecification,
  value-of-model. Every open batch is offered again each day. `sim/out/*.json`
  regenerated (a repeat run reproduces them byte for byte) and mirrored to
  `web/public/sim/` for the Impact screen.
- **Frontend** (`web/`, 22 tests, build and typecheck clean): Scan, Stock,
  Recommendation and Impact fully wired to the API, with empty, loading and error
  states, 48px targets, AA-safe palette, safe-area padding. The Impact screen's
  labels and figures are pinned by 18 tests that render it against the committed
  simulation files.
- **End-to-end verified in a browser** at 390×844: scan a real dataset photo →
  89.6% deteriorating → the batch lands first in Stock with its best move →
  "Do this" → "Marked as handled, 15,357 RWF" → the session ledger on Impact
  updates. Also verified: "Act on all 2 urgent (18,412 RWF)" marks both batches
  and drops money at risk to zero.
- **Polish and deploy prep.** All six routes audited in the running app at
  390×844: no tap target under 44px, no horizontal overflow. Dockerfile,
  render.yaml, vercel.json, CORS env, /health warm-up ping and `docs/deploy.md`.
- **Demo script** with every number checked against the live app.

## Decisions worth knowing

- **The simulation overstated every Salvage figure until 2026-12-11.** It
  offered each batch only on its arrival day, so unsold stock was written off
  as waste; and it counted binned kilograms after emptying the batch, so they
  were lost. Both are fixed in `sim/sim/simulate.py` (`_still_open`), with 15
  lifecycle regression tests, 10 of which fail on the old loop. Corrected
  headline against the old one: **+9.6%** income vs sell-and-bin (was +34.4%);
  **+2.8%** vs discount-by-feel (was +28.0%); **31.8%** less binned (was
  24.9%); misspecification worst case **−5.3%** (was +19.8%); model worth
  **13,569 RWF** per vendor-run of 14 days (was 26,838). All of it simulated,
  none of it measured. See "What the simulation does not show" in the README.
- **A perfect classifier does not out-earn the real one in this world model.**
  The real model's edge sits entirely on soft produce it misreads as fresh,
  which reaches a simulated processor that pays a flat price without inspecting
  it. The engine's 3-day retail window also biases it toward bulk routes (a
  40 kg batch known to be fresh goes to the processor by 209 RWF; over 14 days
  the stall pays 3,181 RWF more). Neither is changed: both are modelling
  decisions, listed under Next.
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
  screen shows that quantity once, as "Less binned". The field is still in
  `headline.json`, and a test pins the two as equal.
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
  untouched and is not committed.

## Blocked / not done

- **Deployment** is configured, not published (your choice): `Dockerfile`,
  `render.yaml`, `web/vercel.json` and `docs/deploy.md` are ready; no public URL
  exists yet. Everything runs locally (`uvicorn` on :8000, Vite on :5173).
- **Real-photo sanity check**: blocked on real photos. There are none on this
  machine; a *degraded-conditions* proxy is done instead
  (`ml/stress_test.py`, results in `docs/eval-report.md`) and is labelled as a
  proxy, not a substitute. This needs 15-30 photos taken at a market.
- **Demo video** is not recorded. The script is ready and rehearsable
  (`docs/demo-script.md`, all numbers verified against the live app).
- No accounts, marketplace, multi-produce, Kinyarwanda/French, or offline mode
  (deliberate non-goals from the plan).

## Next

1. Deploy the API to a free container host and the web app to a static host; add
   the `/health` warm-up call on app load.
2. Take 15–30 real market photos, run them through the model, record the results
   in `docs/eval-report.md` as an honest sanity check.
3. Record the 2–3 minute demo video from a rehearsed run.
4. Decide the two things the corrected simulation points at: make the simulated
   buyers inspect produce and pay by quality, and align the engine's retail
   window (`retail.horizon_days`, now 3) with how long a vendor actually sells.
   Then rerun `sim.run_all` and update these numbers again.
5. Consider raising the sample behind the sensitivity, misspecification and
   value-of-model figures (`small` in `sim/sim/run_all.py`, now 60 vendor-runs,
   about ±2 percentage points).
6. Two small decisions on the Impact screen: drop `at_risk_recovered_pct` from
   the simulation summary (it duplicates `binned_reduction_pct`; only the screen
   stopped showing it), and decide whether the dark outline on *Does it hold
   up?* is meant. It is the one card whose ring has no colour
   (`ring-1 border-line`), unlike every other card's `ring-1 ring-line`.
