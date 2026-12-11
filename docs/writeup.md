# Salvage — writeup

## The problem

A small tomato vendor in Kigali buys a few crates at dawn and hopes to sell them
before they soften. Every day the stock sits, value leaks: a tomato that sells
at full price on Monday sells at a discount on Wednesday and is binned on
Thursday. The loss is not only the rotten fruit. It is the **value that
disappears while the vendor waits and does not know which batch needs attention
or what the best move is.**

Existing tools mostly stop at "is this fresh?". That label does not tell a vendor
to discount *this* batch 20% now, sell *that* one to a processor, and compost the
third. The decision is the hard part, and it is where we put the engineering.

## What we built

A mobile-first web app with three tabs:

1. **Scan** — photograph a batch, get a freshness **belief** (three
   probabilities), a confidence bar, a one-line observation, and a manual
   override. Low confidence says *Needs a human check* instead of guessing.
2. **Stock** — every batch, sorted by **money at risk from waiting one day**,
   with its best move and expected RWF. The header is the total at risk tomorrow.
3. **Recommendation** — the hero screen: the recommended move and its expected
   value as the largest number, a plain explanation, a **cost-of-waiting** strip,
   the alternative options (with *why not?* on the gated ones), the **break-even**
   sentence, what-if sliders, and the assumptions used. One tap marks it handled.
4. **Impact** — the simulation behind the numbers, always tagged *Simulated*:
   baseline vs Salvage, the value of the AI in RWF, a sensitivity table, a
   misspecification test and a 14-day timeline.

## The decision engine (the core)

The engine is pure Python with **no I/O and no web or ML imports**. The API and
the simulator call the same functions, so the numbers on screen are the numbers
the simulation used.

For each batch it evaluates:

- **Retail** at full price or a discount, rolling the stage belief forward over a
  3-day window: each day a share of what is left sells, at a price that depends
  on how fresh the rest still is.
- **Processor**, valued at the buyer's price times the expected price factor
  *after the pickup lag*, minus transport and handling.
- **Feed**, at the buyer's flat price, only when the fruit is soft but not
  severely spoiled and there is no visible mold.
- **Compost**, which always exists and avoids the disposal cost.

Safety gates remove feed and processor options when the probability of severe
spoilage is too high, and a batch whose P(severe) is at least 0.5 gets **only**
Compost. Gated options are still returned with a reason, so the UI can show *why*
an option disappeared.

Three things make the decision better than a label:

- **Uncertainty-aware economics.** The classifier's full probability vector is the
  belief. Expected value is computed over it, so a confident reading and an unsure
  one produce different money.
- **Cost of waiting.** The engine reruns the whole decision with the belief aged
  by one and two days and reports the best value at each point. That is what the
  Stock list sorts by.
- **Break-even.** For the top option against the runner-up, the engine bisects on
  the parameter that actually drives the pair (the processor's price, or the
  discount sell-through response) and reports where the ranking flips. The
  sentence on screen comes from that computation, not from a generative model.

Every explanation sentence is a template filled from computed values; a test
parses every RWF amount in the sentence back to the option data, so it cannot
invent a number.

## The model

A MobileNetV3-Small fine-tuned on the tomato subset of AgriFreshNET (CC BY 4.0).
The dataset is **longitudinal** — the same tomatoes photographed day after day as
they age — so we split by **batch**, not by image: the January batch is the test
set, the last days of the November batch are validation, and the leakage audit
confirms no test original is within 4 perceptual-hash bits of any training image.

We temperature-scale on validation (expected calibration error 0.41 → 0.16),
threshold the top probability for abstention, and export to ONNX so the API needs
no PyTorch at serving time. On the held-out January batch the model reaches 44.8%
accuracy against a 13.6% colour-histogram baseline, with per-class recall of 81% /
52% / 35% on fresh / deteriorating / severe. That is modest, and we say so. It is
enough to be useful because the engine consumes a belief and the product is built
to work when the model is wrong: manual override, the human-check path, and safety
gates that never let severe produce into food or feed.

## The simulation (why the numbers are believable)

All savings are simulated from stated assumptions, and the simulation is designed
to be argued with:

- **Three arms** on the same stock with common random numbers: sell-and-bin, a
  rule-of-thumb vendor who discounts by feel, and Salvage.
- **The classifier's real confusion matrix** drives the belief Salvage sees, so the
  gain already includes the model's mistakes. A separate analysis compares no
  model / this model / an oracle, and shows the model is worth about
  **26,838 RWF per vendor-week** over assuming every batch is deteriorating.
- **Misspecification test**: the world moves by ±25% while the engine keeps its
  nominal assumptions. The worst case still recovers **+19.8%** more than selling
  and binning.
- **Sensitivity table**: shelf-life speed, discount sell-through and processor
  price each swept, with every arm meeting the changed world.

Headline: across 1,000 simulated vendor-weeks, Salvage recovers **+34.4%**
revenue (5th–95th percentile +1.5% to +78.2%) and bins **24.9%** less than
sell-and-bin, and beats the discount-by-feel vendor by **+28.0%**.

One result is worth calling out because it changed the design. Our first
simulation run had Salvage *underperform* a no-model baseline. The cause was the
build plan's placeholder sell-through table: its discount boost was the same for
every freshness stage, so the engine concluded that discounting always beats full
price, even for fresh produce. That made freshness irrelevant to the decision and
the model worthless. We changed the assumption to a **per-stage** discount
response — a discount moves little extra volume on fresh produce, a lot on soft
produce — and the engine's advice now matches the plan's own worked example
(fresh: keep full price; soft: discount about 20%). We are reporting this because
it is exactly the kind of thing a simulation is for: it punished a wrong
assumption instead of hiding it.

## Honesty

- The Scan screen says it is a visual check, not a food-safety test.
- Every aggregate is tagged *Simulated*, and prices and buyers are example data.
- Low confidence says *Needs a human check*.
- Severe produce gets only Compost.
- The assumptions shown in the app come from the same JSON the engine uses.
- The evaluation reports per-class numbers and a coverage curve, not one
  flattering accuracy figure.

## What we would do next

- Pilot with real vendors and replace the simulation with measured sales and
  waste; recalibrate the sell-through table from their records.
- Collect a few hundred real market photos to close the lab-to-market gap, and
  fine-tune on them.
- Learn from recorded outcomes: when a discount or a processor sale was actually
  taken, feed the realised price back into the value functions.
- A real recovery marketplace (processors, feed buyers, composters) with
  condition-based eligibility and human verification.
- More produce types, Kinyarwanda and French, and offline support.
