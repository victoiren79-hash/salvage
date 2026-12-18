# Salvage

**Turn tomorrow's waste into today's income.**

Salvage is a mobile web app for small produce vendors. You photograph a batch of
produce — tomatoes, apples, bananas, strawberries or avocados; the app estimates
how fresh it is and recognises what it is, **you confirm the condition**, and it
tells you the most profitable move *before* the produce loses its value: sell at
full price, discount, sell to a processor or feed buyer, or compost. The number it
puts on each option is an expected value under stated assumptions, not a guess,
and every screen shows what waiting another day would cost in RWF.

> **Honesty first.** This is a hackathon prototype. The aggregate savings on the
> **How SALVAGE works** page come from a **seeded simulation** and are labelled
> *Simulated*. Prices and buyers are **example data**. The photo check is a
> **visual estimate**, not a food-safety assessment. SALVAGE's model selects each
> batch's condition; the vendor can override it before the batch enters stock.
> The app shows the confidence and whether the condition was a best guess. The
> app opens straight into a working stall; there is no sign-up.

## Why the decision matters more than the label

Freshness detection is common. What a vendor needs is the *money decision*:
which batch to act on first, what to do with it, and what waiting costs. Salvage
computes, for each batch:

- which of the options earns the most (retail at full price or a discount,
  processor, feed, compost), gated by food-safety and buyer rules;
- what the batch's condition implies for expected revenue. The engine works from
  a belief over the three stages, never a bare label: in the app that belief is
  the condition the vendor confirmed; in the simulation it is the model's whole
  **probability vector**;
- **cost of waiting** at 0, 1 and 2 days;
- the **break-even** point where the answer flips ("Sell at full price stays best
  unless the processor pays 648 RWF/kg or more");
- a one-line explanation whose numbers are filled from the computed options only.

## What is in the repo

```
config/            assumptions, example buyers, prices  (single source of truth)
engine/            pure-Python decision engine (no I/O, no web, no ML imports)
sim/               the seeded vendor simulation behind the How SALVAGE works page
ml/                dataset prep, training, evaluation, ONNX export + artifacts
api/               FastAPI service (ONNX inference at /scan) and openapi.json
web/               React + TypeScript + Vite + Tailwind mobile web app
docs/              writeup, theme paragraph, evaluation report
```

## Run it

Requires Python 3.11 and Node 20+.

```bash
# 1. Python environment (engine + simulation + API)
py -3.11 -m venv .venv
.venv/Scripts/python.exe -m pip install -e ./engine -e ./sim
.venv/Scripts/python.exe -m pip install -r ./api/requirements.txt

# 2. Serve the API (needs ml/artifacts/model.onnx and produce.onnx, committed)
#    No token or account is needed. The web app opens the starter stall on its
#    first request. The stall starts empty; Scan offers three sample photos
#    that run through the real photo check.
cd api
SALVAGE_DATA_DIR=../data .venv/Scripts/python.exe -m uvicorn app.main:app --port 8000

# 3. Serve the web app
cd web
npm install
npm run dev          # http://localhost:5173
```

The SQLite file is created under `SALVAGE_DATA_DIR` on first start, so stock and
recorded decisions survive a restart. `SALVAGE_DB_PATH=:memory:` gives a
throwaway database instead.

The first request from the web app is `POST /stall/session`. It returns a token
for the starter stall. No name or password is involved, and the endpoint takes no
caller input, so it cannot be pointed at another stall. The stall opens **empty**:
a visitor sees only produce they added, and no screen offers sample or demo stock.
Scan does offer three bundled sample photographs (fresh, deteriorating, severely
deteriorated) which are fetched and posted to the real `/scan` endpoint, exactly
like an uploaded photo. `POST /stall/sample` remains an authenticated API fixture,
and `SALVAGE_SEED_STOCK=1` can seed a local database at startup, but the app calls
neither. On a public deployment every visitor shares that starter stall, so
whatever is added there is public, and so are the actions recorded against it.
The account API still exists for a deployment that needs private stalls; it is
documented below and is not the app's front door.

`api/requirements.txt` is the single runtime dependency list: the `Dockerfile`
and this step both read it, so a package the API imports cannot be installed
locally but missing in the image.

The **How SALVAGE works** page (`/method`) reads `web/public/sim/*.json`, so the
simulation figures render even when the API is asleep.

## Submission kit

[DEVPOST.md](DEVPOST.md) contains the ready-to-paste Devpost story, built-with
tags, try-it-out links, a 3-minute demo video script, and the screenshot shot
list.

## Screens

Three tabs: **Scan**, **Stock**, **Impact**. There is no sign-in screen and no
settings screen: the app opens the starter stall and lands on Scan. Scan takes a
photo (upload, camera, or one of three real sample photographs), or lets the
vendor enter the condition by hand, and keeps the confirmation, the weight and
the selling price on the same screen — no dialog to open for two numbers. Stock
is one grouped list, a row per batch, sorted by the money at risk from waiting,
with the best move and what it is worth; it is empty until the vendor adds
something, and **Clear stock** removes every batch and refreshes Impact too.
Impact is the stall's own record and nothing else: expected recovery, actions
recorded, waiting value protected, and the actions behind them. Every stored
amount is in Rwandan francs; the top-right switch shows those amounts in RWF or
converts them to USD at the dated, published rate the API serves. Discount and
full-price options carry the per-kg price computed by the engine from the
vendor's own selling price, not a fixed example figure.

The simulation is not on Impact. It lives on **How SALVAGE works** (`/method`),
linked from Scan and Impact, together with the model's measured accuracy and the
engine's decision rule. A vendor never has to scroll past a benchmark to see
their own numbers, and a judge who wants the working can ask for it. The page
states first that the simulation benchmarks an **earlier design**, in which the
engine acted on the photo check's probabilities directly; the app's
vendor-confirmed workflow has not been simulated.

There is no live **Run 1,000 simulations** button. The figures are a
**precomputed** sweep, committed with the results. The API can run a reduced
simulation on demand (`POST /simulate`, about twenty seconds at its default
size), but no screen calls it.

## Reproduce the numbers

```bash
# data: download + verify + split (deterministic; the test split is frozen)
.venv/Scripts/python.exe -m ml.prepare_data

# multi-produce manifest, stage model, produce recogniser and the re-fitted head
# (the external datasets live under data/external; see "Data credit")
.venv/Scripts/python.exe -m ml.prepare_produce --force
.venv/Scripts/python.exe -m ml.train_produce --epochs 8
.venv/Scripts/python.exe -m ml.finetune_stage_market --epochs 2 --accept
.venv/Scripts/python.exe -m ml.train_produce_type
.venv/Scripts/python.exe -m ml.train_produce_head

# the simulation: 1,000 vendor-runs, sensitivity, misspecification, model worth.
# About six minutes, because every open batch is decided again each day.
.venv/Scripts/python.exe -m sim.run_all              # writes sim/out/*.json

# the How SALVAGE works page reads its own copy of those files
cp sim/out/*.json web/public/sim/
```

## Headline results (simulated, N = 1,000 vendor-runs of 14 days each)

**Nothing in this section is measured.** No vendor has used the app. These are
outcomes of the seeded simulation under the placeholder assumptions in
`config/`, and they belong with
[what the simulation does not show](#what-the-simulation-does-not-show).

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

- **+22.5%** income vs sell-and-bin, averaged run by run. The
  spread is wide (5th–95th percentile: **−10.68% to +74.80%**), so the earlier
  design earns less than sell-and-bin in some runs. As a ratio of the two
  averages the gain is +18.0%.
- **61.2%** less produce binned than sell-and-bin (5th–95th percentile: +25.9%
  to +92.8%).
- **+14.4%** income vs a vendor who simply discounts soft produce by 20%
  (5th–95th percentile: −15.3% to +53.9%), with **56.0%** less binned.
- The gain does **not** survive every misspecification (60 vendor-runs): if the
  processor pays 25% less than assumed, the earlier design earns **6.1% less**
  than selling and binning. If produce spoils 40% faster in the simulated world
  than in the assumptions (+23.6%) or 40% slower (+4.1%), the gain shrinks but
  holds. See the sensitivity table in `sim/out/` and the headline on the
  **How SALVAGE works** page.
- In the earlier design the photo check is worth **about nothing** per vendor-run
  over assuming every batch is deteriorating (60 vendor-runs: **−343 RWF**,
  within noise). Told the **true** condition of every batch the engine earns
  more than either. This is the corrected result and it is not flattering: with
  the processor reachable and fairly priced, the engine's bulk routes carry the
  gain, and the freshness reading adds little. See
  [what the simulation does not show](#what-the-simulation-does-not-show).

> **These figures changed on 2026-12-12.** The audit found two defects in the
> engine's processor model: its flat offer was being discounted by the stall's
> soft-produce price factor, and a confirmed-deteriorating batch was refused the
> processor entirely because the gate aged the belief before comparing it. Both
> are fixed, and every number above is regenerated from the corrected engine
> (the run is still reproducible byte for byte). The earlier figures — +9.6%
> income, 31.8% less binned, a model worth 13,569 RWF — came from an engine that
> could barely use its only bulk buyer. The direction of the change is what the
> fix implies: with a reachable processor the simulated gain is larger and
> depends on the processor's price, which the sensitivity table shows.

### What the simulation does not show

An earlier version of this simulation offered each batch for sale only on its
arrival day. That wrote off most unsold stock as waste and inflated every Salvage
figure (it reported +34.4%). It is fixed. Four limits of the world model still
matter when reading the numbers above:

- **The gain is mostly a bulk-routing gain, not a freshness-reading gain.**
  With the processor reachable, the simulated arm sends 58% of batches to it and
  takes most of its income there. A perfect classifier earns about the same as
  the real one, and the real one is worth no more than assuming every batch is
  deteriorating. What the engine contributes is *where to send the produce*, and
  its buyer prices, not its freshness estimate.
- **It does not show that reading freshness adds income beyond a simple
  discount rule** beyond the +14.4% above, and most of that is the bulk route
  the rule of thumb never uses (the rule only discounts; it never reroutes).
- **The simulated processor inspects only through the pickup lag.** It pays its
  flat price for the share of the batch expected to still be acceptable after
  the lag, and it is gated on the batch's condition today. It does not model a
  buyer rejecting a specific load, haggling, or paying by quality grade.
- **The engine's retail window is shorter than the vendor's.** The engine values
  a stall sale over 3 days and counts whatever is unsold as nothing, but the
  simulated vendor sells for 14 days. That biases it toward bulk routes. It is
  also why a batch under the processor's 20 kg minimum, correctly read as fresh,
  can be left unsold at the horizon: the stall is the only route and 3 days of
  full-price selling may not clear it.

The arms share stock but not random draws, and the sensitivity, misspecification
and value-of-model figures come from 60 vendor-runs, so each of those carries a
standard error of roughly 2 percentage points.

The **How SALVAGE works** page says first that every simulated figure is a
benchmark of the earlier design and not a result of the app. **Impact** is the
only page with figures from the app itself: the actions recorded in this session
and the engine's estimate of their value. The prototype has no recorded vendor
revenue and no measured waste, and Impact says so in one line rather than a page
of caveats.

## The photo check decides; the vendor can override

```
Photo -> the photo check reads it and selects a condition
      -> the app fills the condition and adds the crate on one tap
      -> the batch enters actionable stock -> the engine recommends
      -> the vendor records the action -> it appears in the session ledger
```

The app does the classification. A confident photo check uses its named stage; an
unsure one uses the highest-probability stage and labels it a **best guess**. The
vendor does not choose from a list: the condition is already selected, with its
confidence and the model's reading on screen. They can change it before adding
the crate, and the estimate stays on the batch either way. If the photo check is
unavailable, the vendor can enter a condition by hand; that is the only manual
path.

The last step is a record, not a sale. Tapping an option on the Recommendation
screen, or on a batch in Stock, posts one action to `POST /batches/{id}/act`,
marks the batch handled, and adds an entry to the session ledger on Impact. The
entry carries the engine's estimate of what that option is worth for the
condition used; the app does not check that the action was carried out and
records no sale.

`POST /batches` still requires `confirmed_stage`; the app fills it from the photo
check's condition. The probabilities and the stage that was used are stored
separately, so the estimate remains on record. A stored batch that has no stage
at all, which only a record written before this rule existed can be, is refused
by the recommendation and action endpoints and is left out of every total.

One consequence worth knowing: the engine answers for the condition the photo
check selected, so the advice is only as good as the model's classification. The
app shows the confidence on the result and lets the vendor override a wrong
reading before it enters stock.

## The model

A MobileNetV3-Small **produce-aware** classifier, exported to ONNX and run by the
API. It recognises **tomato, apple, banana, strawberry and avocado** and estimates
one of three freshness stages for each (fresh, deteriorating, severely
deteriorated). The stage head was refitted on the held-out manifest training rows
plus augmented vendor-feedback and visually audited photos, because several source
images labelled *rotten* visually show a clean red apple or smooth avocado and
made fresh phone photos read as severe. On the 712-image held-out produce split
the shipped model reaches **74.7% accuracy** (69.9% balanced; fresh recall 86.0%)
with ECE 0.046 after temperature calibration. The separate produce recogniser
reaches **97.6%** accuracy on the same held-out rows. Read the per-produce numbers,
the noisy-label caveat, the curated sanity table and the coverage curve in
[docs/eval-report.md](docs/eval-report.md); one headline is not the claim.

The serving path normalizes a dark phone photo toward the training brightness
before resizing; a confidence and margin test marks an unsure reading as a
**best guess** rather than presenting it as certain. The app shows the recognised
produce and the confidence, and the vendor can override the condition before the
batch enters stock.

The engine never consumes a bare label. In the **simulation** it consumes the
model's whole **probability vector**, so a soft or uncertain reading changes the
recommended action and its expected value, which is the honest way to use an
imperfect classifier. That is the earlier design, so the simulated results are
a benchmark of it and not a result for the app. In the **app** it is given the
condition the vendor confirmed, as described above; the model's probabilities
are kept on the batch for the record.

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
- **Market feedback:** the small photos under `ml/feedback/` are vendor-supplied
  test photos, visually audited reference images from the datasets above, the
  three bundled sample photographs, and the three field scans reported on
  2026-12-18 (overripe banana, mouldy tomato basket, fresh red apples), used to
  correct the produce and stage heads. The curated sanity table in
  `ml/artifacts/eval.json` lists what the shipped model reads for each.

The external datasets are not vendored here (download steps are in the repo's
data scripts and docs). The three bundled samples (`web/public/sample/fresh.jpg`,
`deteriorating.jpg`, `severe.jpg`) are 1600px JPEG resizes of the field photos:
a basket of fresh tomatoes (Pexels photo by Izafi), the overripe banana bunch and
the mouldy tomato basket (also tracked in `ml/feedback/`). They replaced the
earlier 512px dataset crops. The Scan screen posts them to the real model through
the same upload path as a vendor photo.

## Limitations (stated, not hidden)

- The stage model is trained on several small, noisy datasets: the label *rotten*
  sometimes covers fruit that still photographs healthy (an apple with a few
  speckles, a dark ripe avocado). The split is held out by batch/session/source
  photograph, and the
  [evaluation report](docs/eval-report.md) reports per-produce recall rather than
  hiding the noise in one average. Real market photos differ from the datasets'
  lighting and backgrounds; the curated vendor-feedback photos are checked
  separately. The app is built to work when the model is wrong: it selects a
  condition, shows the confidence, labels an unsure reading a best guess, and
  lets the vendor override it before adding stock. A wrong reading stays on
  record beside the condition that was used. Produce outside the five supported
  types is not recognised reliably.
- Prices, buyers, transport and handling costs are **example data** and are not
  per-produce; the vendor's own selling price drives retail figures.
- All savings are **simulated** from stated assumptions, not measured from real
  vendors. They describe the earlier design, in which the engine used the photo
  check's probabilities directly. The app's workflow, where the photo check
  selects the condition and the vendor can override it, has not been simulated:
  how often a vendor overrides a wrong classification has not been measured, so
  any such run would rest on an invented number. The
  simulation, the sensitivity table and the misspecification test are all in
  `sim/` so anyone can rerun or challenge them.
- The simulation's world model is **lenient**: buyers pay flat prices without
  inspecting produce, and the engine's 3-day retail window is shorter than the
  fortnight the simulated vendor sells over. See
  [What the simulation does not show](#what-the-simulation-does-not-show).
- **The front door is a shared starter stall.** There is no sign-up, by design:
  a judge opens the app and uses it. `POST /stall/session` returns a token for
  the one starter stall that owns the sample inventory; it accepts no caller
  input, so it cannot be pointed at another stall. On a public deployment every
  visitor shares that stall and the actions recorded in it — that is fine for
  sample stock, and it is stated here rather than discovered. A deployment that
  needs private stalls can set `SALVAGE_STARTER_STALL=0` and use the account API.
- **The account API is optional, and its limits are real.** A vendor can register
  a stall name and a password (PBKDF2-HMAC-SHA256, 600,000 iterations) and get a
  session token; stock is scoped to that vendor, so one stall cannot read
  another's batches, photos, recommendations or actions. Sessions are revocable
  server-side, and changing the password revokes every other session. There is
  **no password reset** (no email or phone channel proves a stall is yours), no
  multi-device session manager, and the token lives in `localStorage`, so an XSS
  bug on the app's origin could read it. An httpOnly cookie would be safer and
  needs a same-origin deploy plus CSRF handling. Details in `docs/deploy.md`.
- No marketplace, no offline mode, no payment or sale-confirmation flow: the app
  records an expected value, never what a buyer actually paid. Those are listed
  under what we would build next.
- **Abuse limits are per process, not distributed.** Registration and scanning are
  rate-limited per client, and request bodies are capped, but the counters live in
  one process's memory. Run two API workers and the effective limit doubles; put a
  real limit at the reverse proxy for a public deployment. `X-Forwarded-For` is
  ignored unless `SALVAGE_TRUSTED_PROXIES` names your proxy. See `docs/deploy.md`.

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
