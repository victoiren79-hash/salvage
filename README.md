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
cd sim    && ../.venv/Scripts/python.exe -m pytest      # 6 tests
cd api    && ../.venv/Scripts/python.exe -m pytest      # 32 tests
cd web    && npm run test                                # 4 tests
```

## Reproduce the numbers

```bash
# data: download + verify + split (deterministic; the test split is frozen)
.venv/Scripts/python.exe -m ml.prepare_data

# evaluation and artifacts (uses the committed checkpoint)
.venv/Scripts/python.exe -m ml.evaluate

# the simulation: 1,000 vendor-weeks, sensitivity, misspecification, model worth
.venv/Scripts/python.exe -m sim.run_all              # writes sim/out/*.json
```

## Headline results (all simulated, N = 1,000 vendor-weeks)

| | Baseline: sell and bin | Rule of thumb: discount by feel | **Salvage** |
|---|---|---|---|
| Revenue per vendor-week | 65,090 RWF | 68,011 RWF | **87,425 RWF** |
| Kg binned | 203 kg | 197 kg | **152 kg** |

- **+34.4%** revenue vs sell-and-bin (5th–95th percentile: +1.5% to +78.2%).
- **24.9%** less produce binned, and **25%** of the kg the baseline would have
  binned is kept in the food chain.
- **+28.0%** revenue vs a vendor who just discounts by feel.
- Gain survives **misspecification**: even when the engine's assumptions are
  wrong by 25%, the worst case is still **+19.8%** more recovered.
- **The model is worth 26,838 RWF per vendor-week** over assuming every batch is
  deteriorating; a perfect model would add 12,196 RWF more.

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
