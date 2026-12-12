# Salvage

**Turn tomorrow's waste into today's income.**

Salvage is a mobile web app for small produce vendors. You photograph a batch of
tomatoes; the app estimates how fresh it is, **you confirm the condition**, and it
tells you the most profitable move *before* the produce loses its value: sell at
full price, discount, sell to a processor or feed buyer, or compost. The number it
puts on each option is an expected value under stated assumptions, not a guess,
and every screen shows what waiting another day would cost in RWF.

> **Honesty first.** This is a hackathon prototype. Every aggregate saving comes
> from a **seeded simulation** and is labelled *Simulated* in the app. Prices and
> buyers are **example data**. The photo check is a **visual estimate**, not a
> food-safety assessment, and it never decides alone: the vendor confirms every
> batch's condition before it enters stock. The model is honest about when it is
> unsure.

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
sim/               the seeded vendor simulation behind the Impact screen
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
cd api
SALVAGE_DATA_DIR=../data .venv/Scripts/python.exe -m uvicorn app.main:app --port 8000

# 3. Serve the web app
cd web
npm install
npm run dev          # http://localhost:5173
```

`api/requirements.txt` is the single runtime dependency list: the `Dockerfile`,
this step and the clean-environment test all read it, so a package the API
imports cannot be installed locally but missing in the image.

The Impact screen reads `web/public/sim/*.json`, so it renders even when the API
is asleep.

## Tests

```bash
cd engine && ../.venv/Scripts/python.exe -m pytest      # 129 tests
cd sim    && ../.venv/Scripts/python.exe -m pytest      #  44 tests
cd api    && ../.venv/Scripts/python.exe -m pytest      #  71 tests
cd web    && npm run test                                #  59 tests
```

## Reproduce the numbers

```bash
# data: download + verify + split (deterministic; the test split is frozen)
.venv/Scripts/python.exe -m ml.prepare_data

# evaluation and artifacts (uses the committed checkpoint)
.venv/Scripts/python.exe -m ml.evaluate

# the simulation: 1,000 vendor-runs, sensitivity, misspecification, model worth.
# About six minutes, because every open batch is decided again each day.
.venv/Scripts/python.exe -m sim.run_all              # writes sim/out/*.json

# the Impact screen reads its own copy of those files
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
benchmark of the earlier design, and the Impact screen says so first.

| | Baseline: sell and bin | Rule of thumb: discount when soft | **Earlier design** |
|---|---|---|---|
| Income per vendor over 14 days | 132,322 RWF | 139,864 RWF | **141,404 RWF** |
| Kg binned per vendor over 14 days | 161 kg | 142 kg | **110 kg** |

Income is stall sales plus bulk sales. Each run follows one vendor for 14 days,
so the RWF figures are for a fortnight, not a week.

- **+9.6%** income vs sell-and-bin, averaged run by run. The
  spread is wide (5th–95th percentile: **−18.15% to +43.28%**), so the earlier
  design earns less than sell-and-bin in more than one run in twenty. As a ratio
  of the two averages the gain is +6.9%.
- **31.8%** less produce binned than sell-and-bin (5th–95th percentile: +2.41%
  to +65.56%).
- Only **+2.8%** income vs a vendor who simply discounts soft produce by 20%
  (5th–95th percentile: −22.33% to +35.32%), with **21.7%** less binned. Most of
  what the earlier design adds over that simple rule is less produce binned,
  not more income.
- The gain does **not** survive every misspecification (60 vendor-runs): if the
  processor pays 25% less than assumed, the earlier design earns **5.3% less**
  than selling and binning; if produce spoils 25% more slowly than assumed, the
  gain nearly vanishes (+0.3%). Both hold on five other seeds at 200 vendor-runs
  each (−3.3% to −5.3%, and −0.1% to +2.3%).
- In the earlier design the photo check is worth **13,569 RWF per vendor-run**
  (14 days) over assuming every batch is deteriorating (60 vendor-runs;
  14,700–17,500 RWF on five other seeds at 200 vendor-runs each). Told the
  **true** condition of every batch, treated as certain, the engine did *not*
  earn more than with the real classifier in this simulation: it earned 3,831
  RWF less here and 2,600–4,400 RWF less on every other seed tried. That arm is
  the closest match in the simulation to the app, which gives the engine one
  condition, the vendor's. It assumes that condition is always right and the
  top recommendation is always followed, so it is not a result for the app.

### What the simulation does not show

An earlier version of this simulation offered each batch for sale only on its
arrival day. That wrote off most unsold stock as waste and inflated every Salvage
figure (it reported +34.4%). It is fixed, and the numbers above are the corrected
ones. Three limits of the world model still matter when reading them:

- **It does not show that reading freshness adds income beyond a simple
  discount rule.** With perfect information the same engine earned about 2–3%
  less than the rule of thumb (five seeds, 400 vendor-runs each).
- **The simulated processor never inspects produce.** It pays its flat price for
  any batch it is offered. The real classifier's edge over a perfect one comes
  entirely from soft produce it misreads as fresh: that produce reaches the
  processor at about 590 RWF/kg, where the engine, told the truth, would keep it
  on a slow discounted stall sale worth about 250 RWF/kg. That is leniency in
  the world model, not a virtue of the classifier.
- **The engine's retail window is shorter than the vendor's.** The engine values
  a stall sale over 3 days and counts whatever is unsold as nothing, but the
  simulated vendor sells for 14 days. That biases it toward bulk routes: a 40 kg
  batch known to be fresh is sent to the processor by a 209 RWF margin, and would
  stay on the stall for 3,181 RWF more if valued over the fortnight.

The arms share stock but not random draws, and the sensitivity, misspecification
and value-of-model figures come from 60 vendor-runs, so each of those carries a
standard error of roughly 2 percentage points.

The Impact screen says first that every simulated figure is a benchmark of the
earlier design and not a result of the app, and that the only figures from the
app are the actions recorded in the session. It then labels each figure for
what it is: simulated income (stall sales plus bulk sales) and simulated binned
kilograms, the engine's estimated value of the actions recorded in a demo
session, and, stated explicitly, that the prototype has no recorded vendor
revenue and no measured waste.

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
- No accounts, no marketplace, no multi-produce support, no offline mode. Those
  are listed under what we would build next.

## The honesty rules, in the build

1. The Scan screen always says the photo check is a visual estimate, not a
   food-safety assessment.
2. Every aggregate number is tagged *Simulated*, the headline says it is
   based on stated assumptions, and the screen says first that its figures are
   a benchmark of the earlier design, not a result of the app.
3. Prices and buyers are labelled example data, with their source shown.
4. Low confidence says *The AI is not sure*, never a guess.
5. No batch enters stock on the photo check's estimate alone. The vendor
   confirms the condition, and only that reaches the engine.
6. Severely spoiled produce only ever gets **Compost**.
7. The assumptions sheet in the app reads the **same config files** the engine
   uses.

## Licence

MIT (see `LICENSE`). The dataset is CC BY 4.0 and is credited above.
