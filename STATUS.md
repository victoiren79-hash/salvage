# STATUS

Last updated: 2026-12-11 (build session). This file records what is done, what is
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
- **Simulation** (`sim/`, 6 tests): three arms, common random numbers, classifier
  bootstrap from the real confusion matrix, sensitivity, misspecification,
  value-of-model. `sim/out/*.json` committed and mirrored to
  `web/public/sim/` for the Impact screen.
- **Frontend** (`web/`, 4 tests, build and typecheck clean): Scan, Stock,
  Recommendation and Impact fully wired to the API, with empty, loading and error
  states, 48px targets, AA-safe palette, safe-area padding.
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

- **Sell-through is per stage.** The build plan's placeholder table had one
  discount boost for all stages; the simulation showed that makes discounting
  always beat full price and the freshness belief irrelevant. Changed to a
  per-stage table (fresh 1.06/1.15/1.22, deteriorating 1.30/1.70/1.90), which
  reproduces the plan's own worked example. Documented in `docs/writeup.md`.
- **The split is by batch, not by image.** The dataset is longitudinal; the same
  tomatoes recur across days and classes. See `ml/artifacts/tomato_split_summary.json`.
- **"Recovery rate" was redefined** as "at-risk rescued" (share of the kg the
  baseline would have binned) because dividing by all stock produced a number
  that contradicted the binned-kg figures.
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
