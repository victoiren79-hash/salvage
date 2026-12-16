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

A mobile-first web app with three navigation tabs — **Scan**, **Stock** and
**Impact** — plus a recommendation screen opened from a batch in Stock, and a
**How SALVAGE works** page for the technical reader. There is no sign-up: the app
opens a working stall on the first request. The stall starts empty, and a judge
who wants the three example batches loads them from Stock in one tap; scanning
the bundled photo is the other path to a real recommendation in two taps.

1. **Scan** — photograph a batch (or tap **Try a sample**, which runs the real
   model on a bundled photograph) and get the photo check's **estimate**, a
   confidence bar and a one-line observation. Nothing is added until the vendor
   confirms a condition; the estimate and the confirmation are kept side by side.
   Low confidence says *The AI is not sure* instead of guessing.
2. **Stock** — one grouped list, a row per batch, sorted by **money at risk from
   waiting one day**, with its photograph, best move and expected RWF. The header
   is the total at risk tomorrow.
3. **Impact** — the stall's own record and nothing else: expected recovery,
   actions recorded, waiting value protected, and the actions behind them. One
   line says these are engine estimates, not verified revenue.

**How SALVAGE works** (`/method`) is where the simulation lives: the model's
measured accuracy, the decision rule, and the benchmark of an earlier design
(sell-and-bin against that design, sensitivity, misspecification). It is linked
from Scan and Impact, never in the vendor's way. It says first that the
simulation describes an earlier design, not the app's current workflow.

The **Recommendation** screen is the route `/batch/:batchId`, opened from a batch
in Stock. It is the hero screen: the recommended move and its expected value as
the largest number, a plain explanation, a **cost-of-waiting** strip, the
alternative options (with *why not?* on the gated ones), the **break-even**
sentence, what-if sliders, and the assumptions used. One tap marks it handled,
which records the action in the session ledger that Impact shows.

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

- **A person confirms the condition.** In the app the engine is given the
  condition the vendor confirmed after seeing the photo check's estimate, never
  the estimate itself, which stays on the batch for the record. In the
  simulation, where there is no vendor, the classifier's full probability vector
  is the belief and expected value is computed over it, so a confident reading
  and an unsure one produce different money. So the simulation describes an
  earlier design of the product, not the app's current workflow, and none of
  its figures is a result for the app.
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
52% / 35% on fresh / deteriorating / severe. That is modest, and we say so. It
is modest enough that we do not let it decide: in the app the vendor confirms
every condition before the engine is asked, a wrong estimate stays on record
beside the vendor's choice, and safety gates never send produce confirmed as
severe to food or feed.

## The simulation (and what it does not show)

All savings are simulated from stated assumptions. They describe the earlier
design, in which the engine used the classifier's probabilities directly: there
is no vendor in the simulation, so the app's confirmation step is in none of
them. The simulation is designed to be argued with:

- **Three arms** on the same stock, one vendor over 14 days per run:
  sell-and-bin, a rule-of-thumb vendor who discounts by feel, and the earlier
  design. The arms do not share random draws, so the gap in any one run is part
  luck; read the averages.
- **The classifier's real confusion matrix** drives the belief the engine is
  given, so the result already includes the model's mistakes. A separate
  analysis on 60 vendor-runs compares no model / this model / an oracle: in
  that design the photo check is worth **nothing measurable** over assuming
  every batch is deteriorating (**−343 RWF** per vendor-run, inside the sampling
  error).
- **Misspecification test**: the world moves by ±25% while the engine keeps its
  nominal assumptions. The gain does **not** survive all of them: with the
  processor paying 25% less, the earlier design recovers **6.1% less** than
  selling and binning.
- **Sensitivity table**: how fast produce spoils, how much a discount lifts
  sales and the processor price are each swept, with every arm and the engine's
  own expectations meeting the changed world.

Headline, across 1,000 simulated vendor-runs: the earlier design earns
**+22.5%** more than sell-and-bin on average (5th–95th percentile −10.68% to
+74.80%) and bins **61.2%** less. Against the discount-by-feel vendor it is
**+14.4%** on income and **56.0%** less binned. These are simulation outcomes for
that design under placeholder prices, not measurements from vendors and not a
result for the app as it now works.

Two results are worth calling out because they are the opposite of flattering.

**The first published numbers were an artefact of a bug, and so were the
second.** The simulation used to offer each batch on its arrival day only, so
unsold stock was written off as waste and bulk routes looked far better than the
stall. It reported +34.4%. Fixing the lifecycle gave +9.6%. Then the functional
audit found two defects in the *engine's* processor model: its flat offer was
discounted by the stall's soft-produce price factor, and a batch confirmed
deteriorating was refused the processor entirely because the gate aged the
belief before comparing it. With both fixed the same simulation gives **+22.5%**.
The direction is what the fix implies — an engine that could barely use its only
bulk buyer understated by construction. The number is larger, but it is larger
because a configured buyer is now reachable, and the sensitivity table shows it
collapses to a **6.1% loss** if the processor pays a quarter less.

**Reading freshness is worth little; choosing the route is worth a lot.** Told
the true stage of every batch, the engine earns only about 1.7% more than with
the real classifier — inside the sampling error of 60 runs. The gain comes from
sending produce to the processor at its price rather than letting it rot at the
stall, and from the discount schedule, not from the label. That is an honest and
slightly uncomfortable finding: the vision model is the least valuable part of
the decision. It is reported here rather than buried, because the product's
claim is a better *decision*, and this is what the simulation says about where
the decision's value comes from.

A fourth result, from the same simulation, changed the design itself. Our first
simulation run had the engine *underperform* a no-model baseline. The cause was
the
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

- The Scan screen says the photo check is a visual estimate, not a food-safety
  assessment.
- Every simulated aggregate is on **How SALVAGE works**, tagged *Simulated*, and
  prices and buyers are example data. Impact reports only recorded actions and
  calls their value an estimate, not verified revenue.
- Low confidence says *The AI is not sure*.
- No batch enters stock on the photo check's estimate alone. The vendor confirms
  the condition, and the API refuses a batch that arrives any other way.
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
