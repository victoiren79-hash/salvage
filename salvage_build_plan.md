# Salvage: Build Plan (thin but polished)

Arbiter Hacks V1, Theme Track "Rethinking Waste". Deadline Dec 21, 2026 07:00 GMT+2. Internal target: submit Dec 20.
Plan written Dec 9. Remaining build window: Dec 9 to Dec 20.

---

## 0. Strategy in one page

**Freshness detection is a commodity. The product is the profitability decision.**
Everything we build is judged by one question: *does it make the money decision better, clearer, or more trustworthy?*

**Thin** means 3 tabs, 1 produce (tomato), 5 strategies, no login, no marketplace.
**Polished** means every screen has empty, loading, error and low-confidence states, one big number per screen, and honest "Simulated" and "Assumption" labels.

### The differentiators (build these hard)

| # | Feature | Why it wins |
|---|---------|-------------|
| D1 | **Uncertainty-aware economics.** The classifier's full probability vector (not just the top class) flows into the engine as a belief over stages. Expected value is computed over that belief. | ML confidence changes the *money*, which is a stronger ML-usage story than a plain accuracy number. |
| D2 | **Cost of waiting.** Every recommendation shows "Act today: X RWF. Wait 1 day: Y. Wait 2 days: Z." | Turns an abstract "freshness" label into urgency a vendor feels in RWF. |
| D3 | **Break-even explanations.** "Discount 20% wins unless the processor pays above 410 RWF/kg." Computed by bisection, not by an LLM. | The decision becomes transparent and auditable. Judges can trust it. |
| D4 | **Simulation that can lose.** Three arms (sell-and-bin, rule-of-thumb vendor, Salvage), the real classifier confusion bootstrapped in, and a **misspecification test** where the simulated world differs from the engine's assumptions. | Pre-empts "your simulation is rigged". If the gain survives a wrong engine, the claim is credible. |
| D5 | **Safety gating.** Feed, processor and food options are removed when P(severe) is above a threshold or mold is flagged. | Honest, and a visible reason the engine is not a naive price optimizer. |

### Explicit non-goals (do not build)
Marketplace, accounts, maps, multiple produce types, Kinyarwanda/French UI, offline mode, a separate Replay tab with a play-head. The 14-day timeline lives inside Impact as a static chart.

### Cut order if time runs short
1. Dark mode → 2. PWA install → 3. Rule-of-thumb arm in the sim → 4. Misspecification sliders (keep the single precomputed table) → 5. Haptics/count-up animations.
**Never cut:** Scan, engine, Recommendation screen, Impact numbers, README, demo video.

---

## 1. Repo layout

```
salvage/
  README.md
  BUILD_PLAN.md
  config/
    assumptions.json        # stage hazards, sell-through, thresholds (single source of truth)
    buyers.json             # example buyers (placeholder data, labeled)
    prices.json             # Kigali tomato price record (placeholder until Dec 18)
  engine/                   # pure Python, ZERO web/ML deps. Imported by api and sim.
    salvage_engine/
      __init__.py
      models.py             # dataclasses: StageBelief, Batch, Buyer, Strategy, Recommendation
      stages.py             # transition matrix, advance(belief, days)
      sellthrough.py        # daily sell-through given stage belief + discount
      strategies.py         # value functions per strategy
      recommend.py          # rank, gate, explain, cost_of_waiting, breakeven
      explain.py            # templates only
    tests/
  sim/
    simulate.py             # vectorized numpy, seeded
    scenarios.py            # baseline arms, vendor schedule generator
    sensitivity.py          # grid runs + misspecification runs
    run_all.py              # writes sim/out/*.json
    out/                    # committed precomputed results (fast demo, no cold-start risk)
  ml/
    prepare_data.py         # extract tomato subset, item-aware split
    train.py                # fine-tune
    evaluate.py             # accuracy, confusion, baseline, coverage curve, calibration
    export_onnx.py
    artifacts/              # model.onnx, labels.json, eval.json, confusion.json, val_probs.npy
  api/
    app/
      main.py  routes/  schemas.py  store.py  inference.py
    seed/                   # demo vendor, batches, sample photos
    openapi.json            # generated and committed (frontend contract)
  web/
    src/ ...                # see section 7
  docs/
    writeup.md  theme-paragraph.md  eval-report.md  screenshots/
```

**Rule:** the engine imports nothing from FastAPI, torch or onnxruntime. The simulator and API both call the same engine functions, so the numbers on screen are the numbers the sim used.

---

## 2. Workstreams and parallelism

Three independent streams, joined by a **contract-first** API (OpenAPI + fixtures).

- **Stream A, Engine + Sim** (critical path, biggest share of time). No dependency on the model. Develops against a fake classifier.
- **Stream B, Model** (time-boxed to about 4 to 5 hours total). Outputs `model.onnx`, `val_probs.npy`, `confusion.json`.
- **Stream C, Frontend.** Develops against fixtures generated from the OpenAPI schema (MSW or a local mock server).

Join points: Dec 12 (API wired to real engine), Dec 14 (real model in `/scan`), Dec 16 (sim results in Impact).

---

## 3. The engine (core deliverable)

### 3.1 Inputs

```
Batch:   qty_kg, stage_belief {fresh, deteriorating, severe} (sums to 1),
         mold_flag (bool, user toggle on scan screen), days_since_scan (default 0)
Context: normal_price_rwf_per_kg, buyers[], assumptions
```

### 3.2 Stage dynamics (assumptions.json, all labeled "Assumption")

Daily transition probabilities (placeholders, replace with tomato shelf-life notes you can cite):

```
p_fresh_to_det   = 0.30   # mean ~3.3 days in fresh at market conditions
p_det_to_severe  = 0.40   # mean ~2.5 days in deteriorating
```

`advance(belief, days)` applies the 3x3 transition matrix `days` times. Severe is absorbing.

### 3.3 Sell-through

Per-day fraction of remaining kg that sells, by stage and discount:

```
base_rate   = {fresh: 0.30, deteriorating: 0.12, severe: 0.00}
disc_boost  = {0: 1.0, 10: 1.25, 20: 1.6, 30: 2.0}
rate        = min(rate_cap(0.9), base_rate[stage] * disc_boost[d])
price_factor= {fresh: 1.0, deteriorating: 0.85, severe: 0.0}   # buyers pay less for soft fruit
```

### 3.4 Strategy value functions (expected value, deterministic roll-forward)

All values are `net_value = expected_revenue − costs`, computed in expectation over the stage belief.

**Retail (sell at normal price, or discount d in {10,20,30}).** Roll forward `H` days (default 3):
- remaining = 1.0; belief = current belief
- each day: `sold = remaining * E_stage[rate]`, `revenue += qty * sold * price * (1-d) * E_stage[price_factor]`, then `remaining -= sold`, `belief = advance(belief, 1)`
- leftover after H days is worth the compost value (about 0) minus disposal cost avoided = 0 for simplicity.

**Processor.** Allowed if `qty >= buyer.min_kg` and `P(severe after pickup lag) < gate`. Value = `qty * buyer.price * E[price_factor after lag] − transport − handling`. Pickup lag is a config field (default 1 day).

**Animal feed.** Allowed only if `mold_flag == false`, `P(severe) < gate_feed`, and the buyer accepts the stage. Value = `qty * feed_price − transport`. Cheap, but wins when the belief is mostly deteriorating and retail rate is poor.

**Compost.** Always allowed. Value = `qty * compost_credit (≈0) + avoided_disposal_cost`. This is the only option when P(severe) is high.

### 3.5 Safety gating (D5)

```
gate_processor: P(severe) < 0.15
gate_feed:      P(severe) < 0.10 and no mold
if P(severe) >= 0.5: only Compost is offered, with "Not suitable for food or feed."
```

Gated options are returned in the response with `allowed: false` and a `reason` string, so the UI can show *why* an option disappeared.

### 3.6 Ranking, explanation, extras

`recommend(batch, ctx) -> Recommendation`
- `options[]`: each has `strategy`, `net_value`, `allowed`, `reason`, `assumptions_used`.
- `top`: the highest `net_value` among allowed options.
- `explanation`: template-only sentence built from computed values. Example template:
  `"{top} Expected to recover about {v} RWF, {delta} RWF more than {runner_up} after {cost_note}."`
  No free-form generation. Unit-test that every number in the sentence appears in the option data.
- **`cost_of_waiting`** (D2): rerun `recommend` with `belief = advance(belief, k)` for k in {1, 2}. Return `best_value_today`, `best_value_k1`, `best_value_k2` and the strategy at each point.
- **`breakeven`** (D3): for the top strategy vs the runner-up, bisect on the most relevant parameter (processor price per kg, or discount sell-through boost) until the ranking flips. Return `{parameter, current, flip_at, sentence}`. Cap at 20 iterations. If no flip within the range, return null and the UI hides it.

### 3.7 Engine tests (must be green before wiring the API)

- Fresh 20 kg at 1,000 RWF: expected value ordering matches hand-computed example (commit the hand calc in the test).
- Severe belief returns only Compost allowed.
- Mold flag removes feed.
- qty below processor minimum removes processor with a reason.
- Monotonicity: raising processor price never lowers the processor's value; raising a discount never lowers retail sell-through.
- `advance` conserves probability mass (sums to 1).
- Cost of waiting is non-increasing in k for a given belief (assert, or document exceptions).
- Explanation numbers are traceable to option values.
- Property tests (Hypothesis): random valid inputs never produce NaN, negative qty, or an allowed gated option.

---

## 4. The model (time-boxed, deliberately boring)

**Goal:** a calibrated 3-class tomato classifier, good enough to feed D1. Do not chase accuracy.

1. **Data.** Extract the tomato subset of AgriFreshNET. **Check the licence on the dataset's Mendeley page before use; credit it in README and writeup.** Map classes: Fresh → fresh, Semi-fresh → deteriorating, Rotten → severe.
2. **Split.** Item-aware if item IDs exist. If not, perceptual-hash near-duplicate grouping, then split by group. Seeded. Test set is touched once.
3. **Model.** Pretrained MobileNetV3-Small or EfficientNet-B0, fine-tuned with light augmentation, and **include phone-style augmentation** (brightness/contrast jitter, blur, random crop, background variation) to narrow the lab-to-market gap.
4. **Calibration.** Temperature scaling on the validation set. Report ECE before and after. This matters because the engine consumes probabilities.
5. **Abstention.** Threshold on max probability (start 0.6, tune on validation). Report the coverage vs accuracy curve.
6. **Baseline.** Color-histogram + logistic regression or small tree. Report side by side.
7. **Export.** ONNX for the backend so the free tier does not need torch. Verify ONNX outputs match PyTorch within tolerance.
8. **Artifacts for the sim.** Save `confusion.json` and `val_probs.npy` (validation softmax outputs with true labels). The simulator bootstraps from these.
9. **Real phone photos.** Take 15 to 30 tomato photos at a Kigali market or kitchen (each stage, varied light). Run them through the model, report the result in `eval-report.md` as a small honest sanity check, not a benchmark.

**Fallback if training stalls past the time box:** ship the best checkpoint so far with a clear limitation note. The product still works because of the manual override (below).

### Manual stage override (robustness feature)
On the scan result card, allow the vendor to tap a different stage chip. The belief becomes one-hot on their choice. This makes the demo unbreakable, makes the engine usable if the model is wrong, and shows the system is human-in-the-loop.

---

## 5. The simulation (D4)

### 5.1 World model
- 14-day horizon, 1 vendor, `N = 1000` vendor-runs, fixed seed, vectorized over runs.
- Batch arrivals: Poisson-ish schedule (params: mean batches/week, kg range 10 to 50, arrival price jitter). Initial stage age random so some arrive already soft.
- True stage evolves by sampled daily transitions.
- Daily demand: sampled sales (binomial at kg granularity or beta-noised rate) using the sell-through table.

### 5.2 Arms
1. **Baseline:** full price, bin at severe.
2. **Rule-of-thumb vendor:** discount 20% as soon as a batch looks soft (true stage deteriorating, delayed 1 day), bin at severe. Never uses processor/feed.
3. **Salvage:** each day the *classifier's output* (bootstrapped from `val_probs.npy` conditioned on the true stage) goes into the engine, and the chosen action is executed.

Same stock, same random draws across arms (common random numbers) so differences are due to decisions, not luck.

### 5.3 Outputs (`sim/out/*.json`, committed)
- Headline: mean and 5th to 95th percentile of revenue gain %, binned-kg reduction %, recovery rate, vs both baselines.
- 14-day timeline for one representative run (batch stage bands + action markers).
- **Sensitivity table:** grid over shelf-life speed, discount sell-through boost, processor price, classifier accuracy (use the real confusion, a degraded one, and an oracle). Show gain per cell.
- **Misspecification test:** world parameters perturbed by ±25% while the engine keeps nominal ones. Report the gain distribution. Headline line: "Even when the engine's assumptions are wrong by 25%, Salvage still recovered X% more."
- **Value of the model:** Salvage with real classifier vs oracle stage vs no model (always assume deteriorating). Quantifies how much the vision model is worth *in RWF*. This is the bridge from crowded "freshness detection" to decision value.

### 5.4 Runtime
`POST /simulate` accepts a small set of overrides, runs a reduced N (200) live in under 2 seconds, and the UI also shows the committed full N=1000 headline. Precomputed JSON is the fallback if the live call fails.

### 5.5 Sim tests
- Same seed gives identical output.
- With discounting and processor disabled, Salvage equals baseline (sanity).
- Oracle ≥ real classifier ≥ no-model on average (assert, or investigate why not).
- Revenue conservation: no kg is sold twice.

---

## 6. API contract

FastAPI + Pydantic, in-memory store seeded from `api/seed/` (SQLite only if persistence between restarts is needed). CORS limited to the frontend origin. Generate and commit `openapi.json` on Dec 10 to freeze the contract.

| Endpoint | Purpose |
|---|---|
| `POST /scan` (multipart image) | `{stage_probs, top_stage, confidence, needs_human_check, note}` |
| `POST /batches` | Create from `{stage_probs | stage_override, qty_kg, mold_flag, photo_thumb}` |
| `GET /batches` | Sorted by urgency (see below) |
| `GET /batches/{id}/recommendation` | See shape below |
| `POST /batches/{id}/act` | `{strategy}` → marks handled, updates impact ledger |
| `GET /impact` | Simulated headline + session ledger |
| `POST /simulate` | Overrides in, summary + timeline out |
| `GET /config` | assumptions + buyers + prices (UI renders the exact same files the engine uses) |
| `GET /health` | For the warm-up ping |

**Urgency score** = `value_lost_if_wait_1_day` (from cost of waiting), ties broken by P(severe). Sorting by RWF at stake, not by freshness label, is itself on-message for the pitch.

### Recommendation response shape
```json
{
  "batch_id": "b_003",
  "top": {"strategy": "discount_20", "net_value": 15400, "label": "Discount 20% and sell"},
  "explanation": "Discount 20%. Expected to recover about 15,400 RWF, 2,600 RWF more than selling to the processor after transport.",
  "options": [
    {"strategy": "processor", "net_value": 12800, "allowed": true, "reason": null},
    {"strategy": "full_price", "net_value": 9000, "allowed": true, "reason": "Risky: sell-through drops as it softens."},
    {"strategy": "feed", "net_value": 0, "allowed": false, "reason": "Needs more certainty that fruit is not severely spoiled."},
    {"strategy": "compost", "net_value": 0, "allowed": true, "reason": null}
  ],
  "cost_of_waiting": {"today": 15400, "wait_1d": 12100, "wait_2d": 7800},
  "breakeven": {"parameter": "processor_price", "current": 640, "flip_at": 810, "sentence": "Discount 20% stays best unless the processor pays more than 810 RWF/kg."},
  "assumptions_used": {"sell_through": "...", "prices": "...", "transport_rwf": 1500},
  "tags": ["Simulated example data"]
}
```
(Numbers are placeholders.)

### Inference service
Load ONNX once at startup. Resize and normalize server-side. Reject files over 5 MB or non-image types. Client compresses to about 800 px long edge before upload. Return a friendly error code the UI maps to "Couldn't read that photo. Try again in better light."

---

## 7. Frontend

Stack: React + TypeScript + Vite + Tailwind. TanStack Query for data. Framer Motion for the few animations. Mobile-first, designed at 390 px width.

### Tabs (bottom bar, 3 tabs): **Scan · Stock · Impact**

```
web/src/
  app/ routes.tsx  theme.css (tokens)
  api/ client.ts  types.ts (generated from openapi)  mocks/
  components/ Money, StageChip, ConfidenceBar, OptionCard, WaitingStrip,
              AssumptionSheet, SimulatedTag, Skeleton, EmptyState, ErrorState, ConfirmSheet
  features/ scan/  stock/  recommend/  impact/
```

### Design tokens (from the spec)
Green `#1F6F43`, tomato `#D64933`, amber `#E8A21A`, off-white `#FAF8F3`, ink `#1B1F1D`, card `#EEF0EC`. Inter. 12 to 16 px radii. Min tap target 48 px. Contrast ≥ 4.5:1. **Every status = color + icon + text.**

### Screens

**1. Scan.** Camera/upload, quantity stepper (big +/- buttons, not a keyboard), mold toggle ("Any visible mold?"). Result card: photo, stage chip, confidence bar, one-line observation (from a fixed lookup per stage), stage-override chips, "Add to stock". Low confidence → chip "Needs a human check" and primary becomes "Retake photo" (override remains available). Persistent line: "Visual check, not a food-safety test."

**2. Stock.** Header "Money at risk tomorrow: X RWF" (sum of wait-1-day losses, the hero number). Cards sorted by urgency: stage chip, kg, best move, expected RWF, and a small "loses ~Y RWF/day" tag. Empty state with a button to Scan.

**3. Recommendation (the hero screen, spend the most polish here).**
- Top: batch summary.
- Recommended card: RWF is the largest text on the screen, plus the explanation sentence and **Do this**.
- **WaitingStrip:** three small bars, Today / +1 day / +2 days, showing best value at each. Caption: "Waiting 1 day costs about Y RWF."
- Other options: compact rows. Gated options greyed with the reason ("Why not?").
- Break-even line: one sentence, with an info icon.
- "Assumptions used" bottom sheet, and a **what-if panel** (two sliders: processor price, discount sell-through) that re-calls the endpoint so judges can see the decision flip live. Keep to two sliders only.
- Confirm sheet → success state (checkmark animation, "Marked as handled. +15,400 RWF expected").
- Severe: single "Compost" card with "Not suitable for food or feed."

**4. Impact.**
- `Simulated` tag always visible.
- Top: Without Salvage vs With Salvage (revenue, loss %) as two big columns with bars. Show the rule-of-thumb arm as a thin third marker ("vs a vendor who just discounts").
- Metric cards: revenue recovered, kg recovered, waste avoided, recovery rate. Count-up, skippable.
- **"What the AI is worth"** card: gain with no model vs real model vs perfect model.
- **"Does it hold up?"** section: sensitivity table (heat-colored cells, labeled) + the misspecification result line.
- 14-day timeline chart (static) of one representative run.
- Model card: accuracy, coverage at threshold, vs baseline, and a link to `eval-report.md`.
- Session ledger: what the vendor actually acted on during the demo.

### Polish checklist
Skeleton loaders (no spinners), friendly errors, haptic (`navigator.vibrate`) and checkmark on handled, `prefers-reduced-motion` respected, labeled inputs, PWA manifest if time allows, image compression client-side, lighthouse mobile pass.

---

## 8. Honesty rules (carry into code and copy)

1. Scan screen states it is a visual assessment, not a safety guarantee.
2. Every aggregate number is tagged **Simulated**, and the headline sentence includes "based on stated assumptions".
3. Prices and buyers are example data, labeled; Kigali prices are recorded Dec 18 and the source and date are shown.
4. Low confidence says "Needs a human check", never a guess.
5. Severe produce never gets a food or feed recommendation.
6. Assumptions shown in-app come from the same JSON the engine uses (a test asserts the UI-rendered values equal the config).
7. The writeup states the model's lab-vs-phone gap and reports the small real-photo check.

---

## 9. Schedule (Dec 9 to Dec 20)

Times are targets, not promises. Buffer days are Dec 19 and 20.

| Date | Stream A (Engine/Sim) | Stream B (Model) | Stream C (Frontend/Infra) |
|---|---|---|---|
| **Dec 9 (today)** | Repo, config files, `models.py`, `stages.py`, sellthrough, retail value fn, first tests | Download data, check licence, extract tomato subset, item-aware split | Scaffold Vite app, tokens, tab shell, scaffold FastAPI, commit OpenAPI stub |
| **Dec 10** | Processor/feed/compost, gating, recommend, explain; **freeze OpenAPI** | Train, baseline, calibrate, ONNX export | Fixtures + mock server, component library (Money, StageChip, OptionCard) |
| **Dec 11** | cost_of_waiting, breakeven, property tests | Eval report, confusion, coverage curve, `val_probs.npy` | Scan screen (all states) |
| **Dec 12** | API wired to real engine (`/batches`, `/recommendation`, `/act`); **Join 1** | Real-phone-photo sanity set | Stock screen |
| **Dec 13** | Sim world model + arms (baseline, Salvage) | Hook ONNX into `/scan` | Recommendation screen part 1 (hero card, WaitingStrip) |
| **Dec 14** | Rule-of-thumb arm, bootstrap classifier; **Join 2** (real model live) | Buffer / retrain if needed | Recommendation part 2 (gated rows, break-even, assumptions sheet, what-if) |
| **Dec 15** | Sensitivity + misspecification + value-of-model runs | Model card content | Impact screen skeleton with real sim JSON |
| **Dec 16** | `run_all.py`, commit `sim/out`, `/simulate` live endpoint; **Join 3** | Writeup pieces: eval, limitations | Impact polish, charts, count-up |
| **Dec 17** | Bug bash on engine edge cases | | Full polish pass, all empty/error/loading states, a11y, real-phone test |
| **Dec 18** | Record real Kigali tomato prices, update `prices.json`/`buyers.json`; rerun sim | Final artifacts frozen | Deploy frontend + backend, warm-up ping, README |
| **Dec 19** | Demo video recorded from a tested run; writeup + Theme paragraph | | Fix list from the dry run |
| **Dec 20** | Final checklist, submit | | |

Fixed rule: **feature freeze on the end of Dec 17.** After that, only fixes.

---

## 10. Deployment

- Frontend: static host (Vercel, Netlify or Cloudflare Pages). Backend: a free-tier container host (Render, Fly, or a Hugging Face Space). Free-tier cold starts are real: add a `/health` warm-up call on app load, a visible "Waking up the server…" skeleton, and keep precomputed `sim/out` JSON served statically so Impact never depends on a cold backend.
- ONNX Runtime keeps the image small and starts fast.
- Public GitHub repo from day 1 (required). Never commit secrets (there should be none).
- Seed demo state on boot (demo vendor, 3 batches with sample photos) so the app is never empty for judges. Provide a "Reset demo" link in a footer.

---

## 11. Demo video (2 to 3 min, record Dec 19 from a rehearsed run)

| Time | Show | Say |
|---|---|---|
| 0:00 to 0:20 | Market footage or title | Vendors lose money not just to rot but to waiting without knowing the best move. |
| 0:20 to 0:40 | Scan | The AI reads the tomatoes and gives a belief, not just a label. |
| 0:40 to 0:55 | Stock | The list is sorted by money at risk tomorrow. |
| 0:55 to 1:35 | **Recommendation** | Salvage weighs discount, processor, feed and compost. Here is the winner, why, what waiting costs, and the price at which the answer changes. Drag the processor price: the decision flips. |
| 1:35 to 1:50 | Do this → success | One tap. |
| 1:50 to 2:35 | Impact | Across 1,000 simulated vendor-weeks, X% more revenue and Y% less binned, vs both a sell-and-bin vendor and a discount-by-feel vendor. Gain holds when our assumptions are off by 25%. All simulated. |
| 2:35 to 2:50 | Logo + tagline | Turn tomorrow's waste into today's income. |

Lead the narration with the decision layer, mention vision accuracy only once.

---

## 12. Submission checklist

- [ ] Public repo with README: what it is, run instructions, data credit and licence note, model eval summary, simulation assumptions, limitations.
- [ ] Demo video 2 to 3 min on YouTube/Vimeo, link in submission.
- [ ] Written description: what it does, how built, what's next.
- [ ] **Theme Track paragraph** (draft in the spec; update after real sim numbers).
- [ ] Submit to **Theme Track only**.
- [ ] Live URL works on a phone, on mobile data, from a cold start.
- [ ] Submitted by Dec 20; hard deadline Dec 21 07:00 GMT+2.

### Theme rubric mapping (what each weight rewards in our build)
- **Impact on waste (35):** kg and RWF metrics against two baselines, cost-of-waiting framing.
- **Technical execution (25):** calibrated model with abstention, deterministic engine with tests, seeded sim with misspecification test and value-of-model analysis.
- **Feasibility (20):** phone-only inputs, free-tier hosting, robustness table.
- **Presentation (20):** one story: scan → prioritize → decide → act → measure.
- **Best ML usage angle:** probability vector drives economics, calibration, abstention, and a value-of-model result expressed in RWF.

---

## 13. Risks

| Risk | Mitigation |
|---|---|
| Sim looks self-fulfilling | Misspecification test, oracle/no-model arms, rule-of-thumb baseline, published config. |
| Model fails on phone photos | Phone-style augmentation, real-photo sanity set, stage override, "Needs a human check". |
| Free-tier cold start during judging | Warm-up ping, static precomputed sim JSON, README note. |
| Estimates feel arbitrary | Every assumption visible and editable in what-if; breakeven shows sensitivity. |
| Scope creep | Non-goals list above; feature freeze Dec 17. |
| Dataset licence issue | Check on Dec 9 before training; fall back to credited alternative or own photos for demo-only. |

---

## 14. Working agreements for the agent

1. Read this file fully before writing code. Treat sections 3, 5, 6 as specs.
2. Contract first: do not change API shapes after Dec 10 without noting it in `CHANGELOG.md` and updating fixtures.
3. Engine purity: no I/O, no web or ML imports in `engine/`. Tests before wiring.
4. All tunable numbers live in `config/*.json`. No magic numbers in code. All of them are labeled as assumptions in the UI.
5. Seed every random process. Re-running `sim/run_all.py` must reproduce committed outputs byte for byte.
6. Commit small and often with clear messages. Keep `main` deployable after Dec 12.
7. Every UI string that states a number must come from API data, never hard-coded.
8. At the end of each day, write a short status to `STATUS.md`: done, blocked, next.
9. When something is ambiguous and cheap to reverse, decide, note it in `STATUS.md`, and continue.

### Kickoff prompt (paste to the agent)
> Read `BUILD_PLAN.md`. Start with Dec 9 tasks: create the repo structure in section 1, write the config files with the placeholder assumptions from section 3, implement `stages.py`, `sellthrough.py` and the retail value function with tests, scaffold the FastAPI app and the Vite app, and begin the tomato data extraction (check the dataset licence first and report it). Do not build anything listed under non-goals. Write `STATUS.md` when done.