# Salvage

**Turn tomorrow's waste into today's income.**

Salvage is a mobile web app for small produce vendors. You photograph a batch of
tomatoes; the app estimates how fresh it is, **you confirm the condition**, and it
tells you the most profitable move *before* the produce loses its value: sell at
full price, discount, sell to a processor or feed buyer, or compost. The number it
puts on each option is an expected value under stated assumptions, not a guess,
and every screen shows what waiting another day would cost in RWF.

> **Honesty first.** This is a hackathon prototype. The aggregate savings on the
> **How SALVAGE works** page come from a **seeded simulation** and are labelled
> *Simulated*. Prices and buyers are **example data**. The photo check is a
> **visual estimate**, not a food-safety assessment, and it never decides alone:
> the vendor confirms every batch's condition before it enters stock. The model
> is honest about when it is unsure. The app opens straight into a working stall;
> there is no sign-up.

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

# 2. Serve the API (needs ml/artifacts/model.onnx, which is committed)
#    No token or account is needed. The web app opens the starter stall on its
#    first request. The stall starts empty: the samples load only if you ask
#    for them from Stock.
cd api
SALVAGE_DATA_DIR=../data .venv/Scripts/python.exe -m uvicorn app.main:app --port 8000

# 3. Serve the web app
cd web
npm install
npm run dev          # http://localhost:5173
```

The SQLite file is created under `SALVAGE_DATA_DIR` on first start, so stock and
recorded decisions survive a restart. `SALVAGE_DB_PATH=:memory:` gives a
throwaway database instead (that is what the tests use).

The first request from the web app is `POST /stall/session`. It returns a token
for the starter stall. No name or password is involved, and the endpoint takes no
caller input, so it cannot be pointed at another stall. The stall opens **empty**:
a visitor sees only produce they added. The three sample batches are loaded only
when the empty Stock screen offers **Or load 3 sample batches**, which calls
`POST /stall/sample`; they can be removed one at a time like any other batch. On a
public deployment every visitor shares that starter stall, so stock loaded there
is public, and so are the actions recorded against it. `SALVAGE_SEED_STOCK=1`
loads the samples at startup for a local run. The account API still exists for a
deployment that needs private stalls; it is documented below and is not the app's
front door.

`api/requirements.txt` is the single runtime dependency list: the `Dockerfile`,
this step and the clean-environment test all read it, so a package the API
imports cannot be installed locally but missing in the image.

The **How SALVAGE works** page (`/method`) reads `web/public/sim/*.json`, so the
simulation figures render even when the API is asleep.

## Tests

```bash
cd engine && ../.venv/Scripts/python.exe -m pytest      # 149 tests
cd sim    && ../.venv/Scripts/python.exe -m pytest      #  46 tests
cd api    && ../.venv/Scripts/python.exe -m pytest      # 485 tests
cd web    && npm run test                                # 143 tests
```

The API suite needs `httpx` for Starlette's `TestClient`. It is a test-only
package and is deliberately not in `api/requirements.txt`, so the runtime image
does not install it; the local `.venv` above has it.

## Screens

Three tabs: **Scan**, **Stock**, **Impact**. There is no sign-in screen and no
settings screen: the app opens the starter stall and lands on Scan. Scan takes a
photo (or a bundled sample), runs the real model, and keeps the vendor's
confirmation, the weight and the selling price on the same screen — no dialog to
open for two numbers. Stock is one grouped list, a row per batch, sorted by the
money at risk from waiting, with the best move and what it is worth; it is empty
until the vendor adds something. Impact is the stall's own record and nothing
else: expected recovery, actions recorded, waiting value protected, and the
actions behind them. Every amount is in Rwandan francs; there is no display
currency to choose.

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

# evaluation and artifacts (uses the committed checkpoint)
.venv/Scripts/python.exe -m ml.evaluate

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
the **earlier design**, in which the engine used the photo check's
probabilities directly and no vendor took part. The app now gives the engine
the condition the vendor confirms, and no run simulates that, because how often
a vendor confirms correctly has never been measured. The results are kept as a
benchmark of the earlier design, and the How SALVAGE works page says so first.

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

## The vendor confirms every condition

A photo check's estimate never decides anything on its own:

```
Photo -> the photo check's estimate -> the vendor confirms a condition
       -> the batch enters actionable stock -> the engine recommends
       -> the vendor records the action -> it appears in the session ledger
```

The last step is a record, not a sale. Tapping an option on the Recommendation
screen, or on a batch in Stock, posts one action to `POST /batches/{id}/act`,
marks the batch handled, and adds an entry to the session ledger on Impact. The
entry carries the engine's estimate of what that option is worth for the
confirmed condition; the app does not check that the action was carried out and
records no sale. Nothing in the workflow is built on the photo check's estimate.

The Scan screen shows the estimate and how sure the photo check is, and explains
that it is a visual estimate, not a food-safety assessment. No condition is
preselected: nothing is added until the vendor taps one. If the vendor confirms
a different condition, both are kept: the estimate stays on the batch, and the
engine is given the vendor's choice. If the photo check is unavailable, the
vendor enters the condition by hand, and the batch is recorded as a manual entry
with no estimate attached.

This is enforced by the API, not only by the screen. `POST /batches` refuses a
photo check's estimate that arrives without `confirmed_stage` (422,
`batch_unconfirmed`). The engine is handed the confirmed condition and nothing
about the estimate. A stored batch that has no confirmation, which only a record
written before this rule existed can be, is refused by the recommendation and
action endpoints as well, and is left out of every total.

One consequence worth knowing: in the app the engine no longer hedges its advice
with the model's uncertainty. It answers for the condition the vendor confirmed,
so the advice is only as good as that confirmation.

## The model

A MobileNetV3-Small fine-tuned on the tomato subset of **AgriFreshNET**, with
temperature calibration (ECE 0.41 → 0.16) and a confidence threshold that turns
"not sure" into a clear warning (*"The AI is not sure. Look at the tomatoes and
choose the condition yourself"*) rather than a guess. On a held-out January
batch it reaches **44.8% accuracy** against a **13.6%** colour-histogram
baseline — modest, because the test batch is a different set of real tomatoes
months later. Read the per-class numbers and the coverage curve, not one
accuracy figure: [docs/eval-report.md](docs/eval-report.md).

The engine never consumes a bare label. In the **simulation** it consumes the
model's whole **probability vector**, so a soft or uncertain reading changes the
recommended action and its expected value, which is the honest way to use an
imperfect classifier. That is the earlier design, so the simulated results are
a benchmark of it and not a result for the app. In the **app** it is given the
condition the vendor confirmed, as described above; the model's probabilities
are kept on the batch for the record.

## Data credit

The tomato images come from the **AgriFreshNET Freshness and Shelf-Life Image
Dataset**:

> Risdin, F.; Salauddin, H.; Tufa, T. A.; Hossain, M. J. (2026), *AgriFreshNET
> Freshness and Shelf-Life Image Dataset*, Mendeley Data, V1,
> doi: 10.17632/42m5tb7yv9.1. Licence: **CC BY 4.0**.

The dataset is not vendored here; download it from
<https://data.mendeley.com/datasets/42m5tb7yv9/1>. `ml/prepare_data.py` verifies
the archive's SHA-256 before extracting anything.

`web/public/sample/tomatoes.jpg` is one photograph from this dataset, included
under the same CC BY 4.0 licence so **Try a sample** can run the real model
without asking a visitor for a file.

## Limitations (stated, not hidden)

- The model is trained on a small **longitudinal** dataset: the same tomatoes
  photographed over days. The split is held out by **batch** for that reason,
  and the test batch is a different set of tomatoes. Real market photos differ
  from the dataset's lighting and backgrounds. The app is built to work when the
  model is wrong: the vendor confirms every condition and may enter it by hand,
  and a wrong estimate stays on record beside the vendor's choice instead of
  being acted on.
- Prices, buyers, transport and handling costs are **example data**.
- All savings are **simulated** from stated assumptions, not measured from real
  vendors. They describe the earlier design, in which the engine used the photo
  check's probabilities directly. The app's workflow, where the vendor confirms
  the condition, has not been simulated: how often a vendor confirms correctly
  has not been measured, so any such run would rest on an invented number. The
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
- No marketplace, no multi-produce support, no offline mode, no payment or
  sale-confirmation flow: the app records an expected value, never what a buyer
  actually paid. Those are listed under what we would build next.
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
4. Low confidence says *The AI is not sure*, never a guess.
5. No batch enters stock on the photo check's estimate alone. The vendor
   confirms the condition, and only that reaches the engine.
6. Severely spoiled produce only ever gets **Compost**.
7. The assumptions sheet in the app reads the **same config files** the engine
   uses.

## Licence

MIT (see `LICENSE`). The dataset is CC BY 4.0 and is credited above.
