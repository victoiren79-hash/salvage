# Salvage

**Turn tomorrow's waste into today's income.**

Salvage is a mobile web app for small produce vendors. You photograph a batch of
tomatoes; the app reads how fresh it is and tells you the most profitable move
*before* the produce loses its value: sell at full price, discount, sell to a
processor or feed buyer, or compost. The number it puts on each option is a
belief-weighted expected value, not a guess, and every screen shows what waiting
another day would cost in RWF.

> **Honesty first.** This is a hackathon prototype. Every aggregate saving comes
> from a **seeded simulation** and is labelled *Simulated* in the app. Prices and
> buyers are **example data**. The photo check is a **visual assessment**, not a
> food-safety test. The model is honest about when it is unsure.

## Why the decision matters more than the label

Freshness detection is common. What a vendor needs is the *money decision*:
which batch to act on first, what to do with it, and what waiting costs. Salvage
computes, for each batch:

- which of the options earns the most (retail at full price or a discount,
  processor, feed, compost), gated by food-safety and buyer rules;
- what the batch's freshness **probability** (not just a label) implies for
  expected revenue;
- **cost of waiting** at 0, 1 and 2 days;
- the **break-even** point where the answer flips ("the processor stays best
  unless it pays under 630 RWF/kg");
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
.venv/Scripts/python.exe -m pip install fastapi "uvicorn[standard]" python-multipart onnxruntime numpy

# 2. Serve the API (needs ml/artifacts/model.onnx, which is committed)
cd api
../.venv/Scripts/python.exe -m uvicorn app.main:app --port 8000

# 3. Serve the web app
cd web
npm install
npm run dev          # http://localhost:5173
```

The Impact screen reads `web/public/sim/*.json`, so it renders even when the API
is asleep.

## Tests

```bash
cd engine && ../.venv/Scripts/python.exe -m pytest      # 129 tests
cd sim    && ../.venv/Scripts/python.exe -m pytest      # 34 tests
cd api    && ../.venv/Scripts/python.exe -m pytest      # 32 tests
cd web    && npm run test                                # 22 tests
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

| | Baseline: sell and bin | Rule of thumb: discount when soft | **Salvage** |
|---|---|---|---|
| Income per vendor over 14 days | 132,322 RWF | 139,864 RWF | **141,404 RWF** |
| Kg binned per vendor over 14 days | 161 kg | 142 kg | **110 kg** |

Income is stall sales plus bulk sales. Each run follows one vendor for 14 days,
so the RWF figures are for a fortnight, not a week.

- **+9.6%** income vs sell-and-bin, averaged run by run. The
  spread is wide (5th–95th percentile: **−18.15% to +43.28%**), so Salvage earns
  less than sell-and-bin in more than one run in twenty. As a ratio of
  the two averages the gain is +6.9%.
- **31.8%** less produce binned than sell-and-bin (5th–95th percentile: +2.41%
  to +65.56%).
- Only **+2.8%** income vs a vendor who simply discounts soft produce by 20%
  (5th–95th percentile: −22.33% to +35.32%), with **21.7%** less binned. Most of
  what Salvage adds over that simple rule is less waste, not more income.
- The gain does **not** survive every misspecification (60 vendor-runs): if the
  processor pays 25% less than assumed, Salvage earns **5.3% less** than selling
  and binning; if produce spoils 25% more slowly than assumed, the gain nearly
  vanishes (+0.3%). Both hold on five other seeds at 200 vendor-runs each
  (−3.3% to −5.3%, and −0.1% to +2.3%).
- The model is worth **13,569 RWF per vendor-run** (14 days) over assuming every
  batch is deteriorating (60 vendor-runs; 14,700–17,500 RWF on five other seeds
  at 200 vendor-runs each). A **perfect** classifier did *not* earn more than
  the real one in this simulation: it earned 3,831 RWF less here and 2,600–4,400
  RWF less on every other seed tried.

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

The Impact screen labels each figure for what it is: simulated income (stall
sales plus bulk sales) and simulated binned kilograms, the engine's estimated
value of the actions recorded in a demo session, and, stated explicitly, that
the prototype has no recorded vendor revenue and no measured waste.

## The model

A MobileNetV3-Small fine-tuned on the tomato subset of **AgriFreshNET**, with
temperature calibration (ECE 0.41 → 0.16) and a confidence threshold that turns
"not sure" into *"Needs a human check"* rather than a guess. On a held-out
January batch it reaches **44.8% accuracy** against a **13.6%** colour-histogram
baseline — modest, because the test batch is a different set of real tomatoes
months later. Read the per-class numbers and the coverage curve, not one
accuracy figure: [docs/eval-report.md](docs/eval-report.md).

The engine consumes the model's whole **probability vector**, not its top label,
so a soft or uncertain reading changes the recommended action and its expected
value — which is the honest way to use an imperfect classifier.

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
  from the dataset's lighting and backgrounds; the app is built to work when the
  model is wrong (manual stage override, human-check path).
- Prices, buyers, transport and handling costs are **example data**.
- All savings are **simulated** from stated assumptions, not measured from real
  vendors. The simulation, the sensitivity table and the misspecification test
  are all in `sim/` so anyone can rerun or challenge them.
- The simulation's world model is **lenient**: buyers pay flat prices without
  inspecting produce, and the engine's 3-day retail window is shorter than the
  fortnight the simulated vendor sells over. See
  [What the simulation does not show](#what-the-simulation-does-not-show).
- No accounts, no marketplace, no multi-produce support, no offline mode. Those
  are listed under what we would build next.

## The honesty rules, in the build

1. The Scan screen always says it is a visual check, not a food-safety test.
2. Every aggregate number is tagged *Simulated* and the headline says it is
   based on stated assumptions.
3. Prices and buyers are labelled example data, with their source shown.
4. Low confidence says *Needs a human check*, never a guess.
5. Severely spoiled produce only ever gets **Compost**.
6. The assumptions sheet in the app reads the **same config files** the engine
   uses.

## Licence

MIT (see `LICENSE`). The dataset is CC BY 4.0 and is credited above.
