# Salvage

**Turn Produce Waste Into Financial Recovery.**

**Live app:** <https://salvage-sable.vercel.app> — no setup, no account, no local install needed.

**Built for Arbiter Hacks V1 — Theme Track: Rethinking Waste** (submission deadline Dec 21, 2026, 07:00 GMT+2).

At a produce stall, waste rarely starts as a bin full of rotten fruit. It starts as
one crate softening while the vendor is busy selling the rest. They already know
it is turning. What they don't know is **which crate to move first, whether to
hold price or discount it, who will still buy it, and what waiting one more day
will cost**. So the crate sits there. Full price on Monday becomes a discount on
Wednesday and a loss on Thursday. The produce is not waste yet when the decision
is missed — it becomes waste while the vendor waits.

**Salvage is the solution to that moment.** It turns a phone photo of a batch —
**tomato, apple, banana, strawberry or avocado** — into a clear recovery
decision: the app recognises the produce, estimates its condition, and prices
the best move before value disappears: **sell at full price, discount, sell to a
processor or feed buyer, or compost**. Every option is an expected net value
under stated assumptions, not a guess; severely spoiled produce is sent only to
compost; and every batch shows what waiting another day would cost in **RWF or
USD**. The product exists to answer one question a vendor can act on today:
*how do I turn this produce into money before it becomes waste?*

**At a glance**

| | |
|---|---|
| Supported produce | Tomato, apple, banana, strawberry, avocado |
| Freshness stages | Fresh, deteriorating, severely deteriorated |
| Moves priced | Full price, 10% / 20% / 30% discount, processor, feed, compost |
| Currency | **RWF** is the unit of record; the top-bar **RWF / USD** switch converts every displayed amount to USD at the API's dated, published rate. |
| Stack | FastAPI · ONNX Runtime · SQLite · React 19 · TypeScript · Vite · Tailwind CSS v4 |
| Demo | [salvage-sable.vercel.app](https://salvage-sable.vercel.app) — no sign-up; open it and scan a photo. |

> **Honesty first.** This is a hackathon prototype. The aggregate savings on the
> **How SALVAGE works** page come from a **seeded simulation** and are labelled
> *Simulated*. Prices and buyers are **example data**. The photo check is a
> **visual estimate**, not a food-safety assessment. SALVAGE's model selects each
> batch's condition; the vendor can confirm or override it before the batch
> enters stock. The app shows the confidence and flags an unsure reading as a
> **best guess**. The app opens straight into a working stall; there is no
> sign-up.

## Why a spoilage label does not save the crate

A freshness label tells a vendor what they already suspect: this produce is
turning. It does not tell them what to do before the margin is gone. Salvage is
built around the decision that follows the label — which batch to act on first,
what to do with it, and what waiting costs. For each batch it computes:

- which option earns the most (retail at full price or a discount, processor,
  feed, compost), gated by food-safety and buyer rules;
- what the batch's condition implies for expected revenue. The engine works from
  a belief over the three stages, never a bare label: in the app that belief is
  the condition the vendor confirmed; in the simulation it is the model's whole
  **probability vector**;
- **cost of waiting** at 0, 1 and 2 days;
- the **break-even** point where the answer flips ("Sell at full price stays best
  unless the processor pays 648 RWF/kg or more");
- a one-line explanation whose numbers are filled from the computed options only.

No language model decides the advice or invents a number. Every figure comes from
the decision engine and the files in `config/`.

## Verified on the field photos that failed before

The shipped models were checked on the exact photos that exposed the earlier
problems: the three bundled samples on **Scan**, the separate apple crate, and
three later field photos (fresh apples, spoiled apples and deteriorating
bananas). All were run through the browser-compressed 800px JPEG upload path a
vendor photo uses.

| Photo | Earlier result | Shipped result |
|---|---|---|
| `deteriorating.jpg` — overripe banana bunch | tomato / fresh | **banana / deteriorating**, flagged **Best guess** (800px upload: stage ≈ 0.59, produce ≈ 0.82) |
| `severe.jpg` — mouldy tomato basket | apple / deteriorating, with discount advice | **tomato / severe** (800px upload: stage ≈ 0.75, produce ≈ 0.98), **Compost only** |
| `fresh.jpg` — basket of fresh tomatoes | apple / severely deteriorated (96%) | **tomato / fresh** (800px upload: stage ≈ 0.84, produce ≈ 0.96) |
| `apple_fresh_basket.jpg` — fresh apple crate | checked separately | **apple / fresh** (800px upload: stage ≈ 0.96, produce ≈ 1.00) |
| `apple_fresh_market.jpg` — fresh apples field photo | apple / severely deteriorated (≈ 0.89) | **apple / fresh** (800px upload: stage ≈ 0.78, produce ≈ 1.00) |
| `apple_spoiled_market.jpg` — spoiled apples field photo | apple / fresh (top stage, 0.55) | **apple / severe** (800px upload: stage ≈ 0.70, produce ≈ 1.00), **Compost only** |
| `banana_deteriorating_market.jpg` — deteriorating bananas field photo | tomato / deteriorating (produce 0.96) | **banana / deteriorating** (800px upload: stage ≈ 0.97, produce ≈ 0.99) |

On the direct serving path (before browser compression) the three sample photos
read `deteriorating.jpg` 0.674, `severe.jpg` 0.761 and `fresh.jpg` 0.884 for the
stage. All **19 curated photos** in `ml/feedback/` read their true condition and
produce. They are included in training as sanity checks, not held-out evidence;
the held-out numbers are the evidence below.

The supported vocabulary is deliberately those five produce types. Produce
outside it is outside the recogniser's training and is not claimed.

## The models

Two ONNX models run in the API through ONNX Runtime; no PyTorch is needed at
runtime.

| Model | What it does | Held-out result (712 images) |
|---|---|---|
| `ml/artifacts/produce.onnx` | Produce recogniser: MobileNetV3-Small ImageNet features with a standardised linear head | **97.8% accuracy** (98.1% balanced); recall: tomato 1.00, apple 0.95, banana 0.99, strawberry 0.97, avocado 1.00 |
| `ml/artifacts/model.onnx` | Condition model: produce-aware MobileNetV3-Small backbone with a calibrated three-stage head | **75.1% accuracy**, **70.7% balanced**; fresh recall **86.7%**, severe 74.5%, deteriorating 51.0%; ECE **0.008** after temperature calibration |

The manifest combines five produce types from three CC BY 4.0 datasets, split
by **batch** (tomato January batch held out), **photographic session**
(apple/banana) and **source photograph** (avocado/strawberry), so related images
never land on both sides. Training uses market-style augmentation — random crops,
flips, rotations, colour jitter, blur and solid-colour borders — plus weighted
curated field photos in `ml/feedback/`, so the models do not rely on dataset
backgrounds. The condition head was refitted on the held-out manifest training
rows with those curated photos weighted in, and temperature scaling is folded
into the exported ONNX graph.

Serving and training share preprocessing: EXIF rotation, image-size limits,
exposure normalisation for dark phone photos, then short-side resize and centre
crop to 224px. The web client compresses uploads to an 800px JPEG before posting,
and the field checks above were run through that same path.

The held-out data has noisy source labels and a fuzzy deteriorating boundary;
read the per-produce and per-class numbers, the curated sanity table and the
stress test in [docs/eval-report.md](docs/eval-report.md) rather than one
headline. The app is designed to work when the model is wrong: it shows
confidence, marks low-confidence readings **best guess**, and lets the vendor
override the condition before the batch enters stock.

The engine never consumes a bare label. In the **simulation** it consumes the
model's whole **probability vector**, so an uncertain reading changes the
recommended action and its expected value. That is the earlier design, so the
simulated results benchmark it and are not a result for the app. In the **app**
the engine is given the condition the vendor confirmed; the model's probabilities
are kept on the batch for the record.

## Screens and flow

There are three tabs — **Scan**, **Stock** and **Impact** — plus a recommendation
screen for each batch and a public **How SALVAGE works** page (`/method`). There
is no sign-in or settings screen: the app opens the starter stall and lands on
Scan.

```
Photo -> the photo check reads it and selects a condition
      -> the app fills the condition and adds the crate on one tap
      -> the batch enters actionable stock -> the engine recommends
      -> the vendor records the action -> it appears in the session ledger
```

- **Scan** takes a photo upload, camera capture, or one of three bundled real
  sample photographs (Fresh tomato basket, Deteriorating banana bunch, Severely
  deteriorated tomato basket). The samples are fetched and posted to the real
  `/scan` endpoint; they are not canned results. The check recognises the produce
  and selects a stage; the vendor confirms or changes it. Weight and selling price
  sit on the same screen. If the photo check is unavailable, the vendor can enter
  the condition by hand.
- **Recommendation** leads with the best move, its expected net value, what
  waiting 1 or 2 days costs, and the break-even threshold. Severely spoiled
  produce only ever gets **Compost**. Opening **How this was worked out** shows
  the costs, assumptions and what-if controls. **Do this** records the action and
  marks the batch handled.
- **Stock** is one grouped list, a row per batch, sorted by the money at risk
  from waiting, with the urgent total at the top and the best move and its value
  on each row. It starts empty and **Clear stock** removes every batch and
  refreshes Impact too.
- **Impact** is the stall's own record and nothing else: expected recovery,
  actions recorded, waiting value protected and the actions behind them. Values
  are the engine's estimates for recorded actions — not verified sales.
- **How SALVAGE works** publishes the model measurements, the decision rule and
  the simulation. It says first that the simulation benchmarks an earlier design
  and that the vendor-confirmed workflow has not been simulated.

Every stored amount is in Rwandan francs (**RWF**), the unit of record. The
top-bar **RWF / USD** switch converts every displayed amount — expected net
values, waiting costs, break-even figures, stock totals and Impact — to **USD**
at the dated, published rate the API serves. Discount and full-price options
carry the per-kg price computed from the vendor's own selling price.

## What is in the repo

```
config/            assumptions, example buyers, prices  (single source of truth)
engine/            pure-Python decision engine (no I/O, no web, no ML imports)
sim/               seeded vendor simulation behind the How SALVAGE works page
ml/
  prepare_data.py          download, verify and split the tomato dataset
  prepare_produce.py       build the five-produce manifest from the source datasets
  train_produce.py         train the produce-aware condition backbone
  finetune_stage_market.py optional market-style fine-tune
  train_produce_type.py    train and export the produce recogniser (produce.onnx)
  train_produce_head.py    refit, calibrate and export the condition head (model.onnx)
  stress_test.py           degraded-conditions evaluation of the shipped ONNX model
  artifacts/               committed ONNX models, labels, evals, manifest, stress test
  feedback/                curated field/audit photos and manifest used in training
api/               FastAPI service (ONNX inference at /scan), SQLite, openapi.json
web/               React + TypeScript + Vite + Tailwind mobile web app
docs/              writeup, theme paragraph, evaluation report, deploy and data-ownership notes
vercel.json        one-project Vercel Services config (web + FastAPI)
vercel_app.py      Vercel ASGI entrypoint mounting the API under /api
vercel_state.py    private-Blob SQLite snapshot sync for the hosted demo
requirements.txt   Python dependencies for the Vercel API service
```

## Run it

Requires **Python 3.11** and **Node 20+**. No token, API key or account is needed.

**macOS / Linux**

```bash
# 1. Python environment (engine, simulation and API)
python3.11 -m venv .venv
.venv/bin/python -m pip install -e ./engine -e ./sim
.venv/bin/python -m pip install -r ./api/requirements.txt

# 2. Serve the API (from api/; ml/artifacts/model.onnx and produce.onnx are committed)
cd api
SALVAGE_DATA_DIR=../data ../.venv/bin/python -m uvicorn app.main:app --port 8000

# 3. Serve the web app (second terminal, from the repo root)
cd web
npm install
npm run dev          # http://localhost:5173
```

**Windows (PowerShell or Git Bash)** — use `.venv\Scripts\python.exe` instead of
`.venv/bin/python`, for example:

```powershell
py -3.11 -m venv .venv
.venv\Scripts\python.exe -m pip install -e .\engine -e .\sim
.venv\Scripts\python.exe -m pip install -r .\api\requirements.txt
cd api
$env:SALVAGE_DATA_DIR = "..\data"
..\.venv\Scripts\python.exe -m uvicorn app.main:app --port 8000
# second terminal (from the repo root):
cd web; npm install; npm run dev
```

The SQLite file is created under `SALVAGE_DATA_DIR` on first start, so stock and
recorded decisions survive a restart. `SALVAGE_DB_PATH=:memory:` gives a
throwaway database instead.

### The open door

The first request from the web app is `POST /stall/session`. It returns a token
for the starter stall. No name or password is involved, and the endpoint takes no
caller input, so it cannot be pointed at another stall. The stall opens **empty**:
a visitor sees only produce they added, and no screen offers sample or demo stock.
Scan's three sample photographs are fetched as static images and posted to the
real `/scan` endpoint, exactly like an uploaded photo. `POST /stall/sample`
remains an authenticated API fixture, and `SALVAGE_SEED_STOCK=1` can seed a local
database at startup, but the app calls neither.

On a public deployment every visitor shares that starter stall, so whatever is
added there is public, and so are the actions recorded against it. The account
API still exists for a deployment that needs private stalls; it is documented in
[`docs/deploy.md`](docs/deploy.md) and [`docs/data-ownership.md`](docs/data-ownership.md)
and is not the app's front door.

`api/requirements.txt` is the single runtime dependency list: the `Dockerfile`
and local setup both read it, so a package the API imports cannot be installed
locally but missing in the image. The **How SALVAGE works** page (`/method`)
reads `web/public/sim/*.json`, so simulation figures render even when the API is
asleep.

## Deploy

The app is live at **<https://salvage-sable.vercel.app>** as a single Vercel project using
[Vercel Services](https://vercel.com/docs/services):

- `web` service: the Vite frontend (`web/`), built by `npm run build`.
- `api` service: the FastAPI + ONNX API served through `vercel_app.py` and
  mounted at `/api` on the same domain; production builds use the relative
  `/api` base URL automatically.
- `vercel_state.py`: the hosted demo keeps SQLite in `/tmp`, which Vercel
  functions lose on a cold start, so a private Vercel Blob store keeps a
  consistent snapshot in sync across instances. The connected store is
  `salvage-state` (`BLOB_READ_WRITE_TOKEN` is set on the project).

The configuration is in `vercel.json` and the Python service dependencies are in
the root `requirements.txt`. After logging in to Vercel, redeploy from this
checkout with:

```bash
npx vercel deploy --prod --yes --project salvage
```

`render.yaml` and `web/vercel.json` remain for the split Render API + Vercel
frontend path described in [`docs/deploy.md`](docs/deploy.md). The single-project
Vercel demo is the path already published; no local configuration is needed to
use it.

## Why Salvage fits Arbiter Hacks V1 — Theme Track: Rethinking Waste

Salvage was built for **Arbiter Hacks V1** in the **Theme Track: Rethinking
Waste** because the product exists to stop edible produce from becoming waste —
and to recover its financial value before it is lost.

- **It targets the waste where it actually happens.** Post-harvest loss at a
  vendor stall is not only rotten fruit. It is produce that loses money every
  day nobody decides what to do with it. Salvage turns a photo and a confirmed
  condition into a ranked recovery decision — sell at full price, discount, route
  to a processor or feed buyer, or compost — instead of stopping at a freshness
  score the vendor cannot act on.
- **It makes recovery practical for a vendor with a phone.** No sign-up, no
  setup, no spreadsheet: one photo, one confirmed condition, the best move, what
  waiting costs, and the break-even point in RWF or USD. The live app is
  deployed and working at [salvage-sable.vercel.app](https://salvage-sable.vercel.app).
- **It refuses to trade safety for recovery.** Severely spoiled produce receives
  **Compost only** — never discount, feed or processor advice — and an unsure
  photo reading is labelled **Best guess** so the vendor stays in control.
- **It measures success on the theme's terms.** The target metrics are kilograms
  of produce recovered instead of binned, extra income per vendor against a
  sell-and-bin baseline, the share of at-risk stock kept in the food chain, and
  the photo check's accuracy and coverage. The prototype's current evidence is a
  seeded simulation of an earlier design: **+22.5% income and 61.2% less produce
  binned** than sell-and-bin across 1,000 simulated 14-day vendor-runs, labelled
  *Simulated* in the app; it also shows the gain turning into a **6.1% loss** if
  the processor pays 25% less. A field pilot would replace those assumptions with
  measured sales and waste.
- **It is reproducible and inspectable.** Real ONNX scans, a pure-Python decision
  engine, committed evaluation artifacts, and scripts that regenerate the
  simulation and models are all in this repository.

The required Theme Track paragraph stating the waste problem targeted and how
success would be measured is in
[`docs/theme-paragraph.md`](docs/theme-paragraph.md). The broader narrative is in
[`docs/writeup.md`](docs/writeup.md), and the live demo is
[**salvage-sable.vercel.app**](https://salvage-sable.vercel.app).

## Reproduce the numbers

```bash
# 1. Data: download, verify and split the tomato dataset (deterministic; the
#    held-out test split is frozen)
.venv/bin/python -m ml.prepare_data

# 2. Five-produce manifest, condition backbone, produce recogniser, calibrated head
#    (external datasets live under data/external; see "Data credit" below)
.venv/bin/python -m ml.prepare_produce --force
.venv/bin/python -m ml.train_produce --epochs 8
.venv/bin/python -m ml.finetune_stage_market --epochs 2 --accept
.venv/bin/python -m ml.train_produce_type
.venv/bin/python -m ml.train_produce_head
.venv/bin/python -m ml.stress_test

# 3. The simulation: 1,000 vendor-runs, sensitivity, misspecification, model worth.
#    About six minutes, because every open batch is decided again each day.
.venv/bin/python -m sim.run_all              # writes sim/out/*.json

# 4. The How SALVAGE works page reads its own copy of those files
cp sim/out/*.json web/public/sim/
```

On Windows, replace `.venv/bin/python` with `.venv\Scripts\python.exe`. The
evaluation artifacts are committed: `ml/artifacts/eval.json` (condition model),
`ml/artifacts/produce_eval.json` (produce recogniser) and
`ml/artifacts/stress_test.json` (degraded conditions); the readable summary is
[`docs/eval-report.md`](docs/eval-report.md).

## Headline results (simulated, N = 1,000 vendor-runs of 14 days each)

**Nothing in this section is measured.** No vendor has used the app. These are
outcomes of the seeded simulation under the placeholder assumptions in `config/`,
and they belong with what the simulation does not show. They are stated in **RWF**
(the unit of record); every figure in the live app can be viewed in **RWF or
USD** with the top-bar switch.

They are not a result for the app as it now works, either. The simulated arm is
the **earlier design**, in which the engine used the photo check's probability
vector directly and no vendor took part. The app now gives the engine the photo
check's chosen condition — the named stage, or the closest match when unsure — and
the vendor can override it. No run simulates that exact workflow: how often a
vendor overrides a wrong classification has never been measured. The results are
kept as a benchmark of the earlier design, and the How SALVAGE works page says so
first.

| | Baseline: sell and bin | Rule of thumb: discount when soft | **Earlier design** |
|---|---|---|---|
| Income per vendor over 14 days | 132,322 RWF | 139,864 RWF | **156,097 RWF** |
| Kg binned per vendor over 14 days | 161 kg | 142 kg | **63 kg** |

Income is stall sales plus bulk sales. Each run follows one vendor for 14 days,
so the RWF figures are for a fortnight, not a week.

- **+22.5%** income vs sell-and-bin, averaged run by run. The spread is wide
  (5th–95th percentile: **−10.68% to +74.80%**), so the earlier design earns less
  than sell-and-bin in some runs. As a ratio of the two averages the gain is +18.0%.
- **61.2%** less produce binned than sell-and-bin (5th–95th percentile: +25.9% to +92.8%).
- **+14.4%** income vs a vendor who simply discounts soft produce by 20%
  (5th–95th percentile: −15.3% to +53.9%), with **56.0%** less binned.
- The gain does **not** survive every misspecification (60 vendor-runs): if the
  processor pays 25% less than assumed, the earlier design earns **6.1% less**
  than selling and binning. If produce spoils 40% faster (+23.6%) or 40% slower
  (+4.1%), the gain shrinks but holds.
- In the earlier design the photo check is worth **about nothing** per vendor-run
  over assuming every batch is deteriorating (60 vendor-runs: **−343 RWF**,
  within noise). Told the **true** condition of every batch the engine earns
  more than either. This is the corrected result and it is not flattering: with
  the processor reachable and fairly priced, the engine's bulk routes carry the
  gain, and the freshness reading adds little.

> **These figures changed on 2026-12-12.** Two engine defects in the processor
> model were fixed: its flat offer was being discounted by the stall's
> soft-produce price factor, and a confirmed-deteriorating batch was refused the
> processor entirely. Both are fixed and every number above is regenerated from
> the corrected engine. The earlier figures — +9.6% income, 31.8% less binned, a
> model worth 13,569 RWF — came from an engine that could barely use its only
> bulk buyer.

### What the simulation does not show

An earlier version of this simulation offered each batch for sale only on its
arrival day. That wrote off most unsold stock as waste and inflated every Salvage
figure (it reported +34.4%). It is fixed. Four limits still matter when reading
the numbers above:

- **The gain is mostly a bulk-routing gain, not a freshness-reading gain.** With
  the processor reachable, the simulated arm sends 58% of batches to it and takes
  most of its income there. A perfect classifier earns about the same as the real
  one, and the real one is worth no more than assuming every batch is
  deteriorating. What the engine contributes is *where to send the produce*, and
  its buyer prices, not its freshness estimate.
- **It does not show that reading freshness adds income beyond a simple discount
  rule** beyond the +14.4% above, and most of that is the bulk route the rule of
  thumb never uses (the rule only discounts; it never reroutes).
- **The simulated processor inspects only through the pickup lag.** It pays its
  flat price for the share of the batch expected to still be acceptable after
  the lag, and it is gated on the batch's condition today. It does not model a
  buyer rejecting a specific load, haggling, or paying by quality grade.
- **The engine's retail window is shorter than the vendor's.** The engine values
  a stall sale over 3 days and counts whatever is unsold as nothing, but the
  simulated vendor sells for 14 days. That biases it toward bulk routes. It is
  also why a batch under the processor's 20 kg minimum, correctly read as fresh,
  can be left unsold at the horizon.

The arms share stock but not random draws, and the sensitivity, misspecification
and value-of-model figures come from 60 vendor-runs, so each of those carries a
standard error of roughly 2 percentage points.

The **How SALVAGE works** page says first that every simulated figure is a
benchmark of the earlier design and not a result of the app. **Impact** is the
only page with figures from the app itself: the actions recorded in this session
and the engine's estimate of their value. The prototype has no recorded vendor
revenue and no measured waste, and Impact says so.

## Data credit

- **Tomato:** the **AgriFreshNET Freshness and Shelf-Life Image Dataset** —
  Risdin, F.; Salauddin, H.; Tufa, T. A.; Hossain, M. J. (2026), Mendeley Data,
  V1, doi: 10.17632/42m5tb7yv9.1, **CC BY 4.0**. `ml/prepare_data.py` verifies
  the archive's SHA-256 before extracting anything.
- **Apple and banana:** the derived **Fruit Ripeness 12 clases** crops (from
  *Fruit Ripeness* by Muhammad's Workspace on Roboflow Universe, derived by
  Carlosmg23), **CC BY 4.0**.
- **Avocado and strawberry:** Kamat et al., *Data in Brief* 60 (2025) 111663,
  **CC BY 4.0**, bounding-box crops split by source photograph.
- **Market feedback:** the photos under `ml/feedback/` are vendor-supplied test
  photos, visually audited reference images from the datasets above, the three
  bundled sample photographs, and six field photos (overripe banana, mouldy
  tomato basket, fresh apple crate, fresh apples, spoiled apples and
  deteriorating bananas), used to correct the produce and stage heads. The
  curated sanity table in `ml/artifacts/eval.json` lists what the shipped model
  reads for each.

The external datasets are not vendored here (download steps are in the repo's
data scripts and docs). The three bundled samples (`web/public/sample/fresh.jpg`,
`deteriorating.jpg`, `severe.jpg`) are 1600px JPEG resizes of the field photos: a
basket of fresh tomatoes (Pexels photo by Izafi), the overripe banana bunch and
the mouldy tomato basket (also tracked in `ml/feedback/`). They replaced the
earlier 512px dataset crops. Scan posts them to the real model through the same
upload path as a vendor photo.

## Limitations (stated, not hidden)

- The stage model is trained on several small, noisy datasets: the label *rotten*
  sometimes covers fruit that still photographs healthy (an apple with a few
  speckles, a dark ripe avocado). The split is held out by batch/session/source
  photograph, and the [evaluation report](docs/eval-report.md) reports
  per-produce recall rather than hiding the noise in one average. Real market
  photos differ from the datasets' lighting and backgrounds; the curated
  vendor-feedback photos are checked separately. The app is built to work when
  the model is wrong: it selects a condition, shows the confidence, labels an
  unsure reading a best guess, and lets the vendor override it before adding
  stock. A wrong reading stays on record beside the condition that was used.
  Produce outside the five supported types is not recognised reliably.
- Prices, buyers, transport and handling costs are **example data** and are not
  per-produce; the vendor's own selling price drives retail figures.
- All savings are **simulated** from stated assumptions, not measured from real
  vendors. They describe the earlier design, in which the engine used the photo
  check's probabilities directly. The app's workflow, where the photo check
  selects the condition and the vendor can override it, has not been simulated:
  how often a vendor overrides a wrong classification has not been measured, so
  any such run would rest on an invented number. The simulation, the sensitivity
  table and the misspecification test are all in `sim/` so anyone can rerun or
  challenge them.
- The simulation's world model is **lenient**: buyers pay flat prices without
  inspecting produce, and the engine's 3-day retail window is shorter than the
  fortnight the simulated vendor sells over.
- **The front door is a shared starter stall.** There is no sign-up, by design:
  a judge opens the app and uses it. `POST /stall/session` returns a token for
  the one starter stall; it accepts no caller input, so it cannot be pointed at
  another stall. On a public deployment every visitor shares that stall and the
  actions recorded in it — that is fine for sample stock, and it is stated here
  rather than discovered. The hosted Vercel demo also syncs its SQLite snapshot
  to a private Blob object so sessions and batches survive function cold starts;
  that is a single shared demo store (last write wins under concurrent edits),
  not private per-vendor storage. A deployment that needs private stalls can set
  `SALVAGE_STARTER_STALL=0` and use the account API.
- **The account API is optional, and its limits are real.** A vendor can register
  a stall name and a password (PBKDF2-HMAC-SHA256, 600,000 iterations) and get a
  session token; stock is scoped to that vendor, so one stall cannot read
  another's batches, photos, recommendations or actions. Sessions are revocable
  server-side, and changing the password revokes every other session. There is
  **no password reset** (no email or phone channel proves a stall is yours), no
  multi-device session manager, and the token lives in `localStorage`, so an XSS
  bug on the app's origin could read it. An httpOnly cookie would be safer and
  needs a same-origin deploy plus CSRF handling. Details in
  [`docs/deploy.md`](docs/deploy.md).
- No marketplace, no offline mode, no payment or sale-confirmation flow: the app
  records an expected value, never what a buyer actually paid. Those are listed
  under what we would build next.
- **Abuse limits are per process, not distributed.** Registration and scanning are
  rate-limited per client, and request bodies are capped, but the counters live in
  one process's memory. Run two API workers and the effective limit doubles; put a
  real limit at the reverse proxy for a public deployment. `X-Forwarded-For` is
  ignored unless `SALVAGE_TRUSTED_PROXIES` names your proxy. See
  [`docs/deploy.md`](docs/deploy.md).

## The honesty rules, in the build

1. The Scan screen always says the photo check is a visual estimate, not a
   food-safety assessment.
2. Every simulated aggregate is on **How SALVAGE works**, tagged *Simulated*,
   and the page says first that its figures are a benchmark of the earlier
   design, not a result of the app. Impact carries only recorded actions and
   labels their value as an estimate, not verified revenue.
3. Prices and buyers are labelled example data, with their source shown.
4. When the photo check is unsure, it still selects the closest match and labels
   it a best guess, with its confidence shown.
5. The photo check selects the condition; the vendor can override it before the
   batch enters stock, and only the condition that is used reaches the engine.
6. Severely spoiled produce only ever gets **Compost**.
7. The assumptions sheet in the app reads the **same config files** the engine
   uses.

## Licence

MIT (see `LICENSE`). The dataset is CC BY 4.0 and is credited above.
