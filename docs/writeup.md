# Salvage — writeup

**Turn Produce Waste Into Financial Recovery.**

## The problem: value disappears while the vendor waits

A small produce vendor buys crates at dawn and hopes to sell them before they
soften. The produce does not fail all at once — one crate turns first. The vendor
already knows that crate is turning. What they do not know is **which batch to
act on first, whether to hold price or discount, who will still buy it, and what
waiting another day will cost**.

So the crate sits there while the vendor sells the rest. Produce that could
have sold at full price on Monday is discounted on Wednesday and binned on
Thursday. The loss is not only the rotten fruit at the bottom of the crate. It
is the **income that leaks away while nobody knows the next move**, and the
edible food that becomes waste because the decision arrived too late.

Existing tools mostly stop at "is this fresh?". That label does not tell a
vendor to discount *this* batch 20% now, sell *that* one to a processor, and
compost the third. The decision is the hard part, and it is where Salvage puts
the engineering. The product's purpose is in its tagline: **Turn Produce Waste
Into Financial Recovery.**

## The solution: a photo becomes a recovery decision

Salvage is a mobile-first web app for small produce vendors. It opens straight
into a working stall, with no sign-up and no preloaded demo stock. A vendor
photographs a batch; Salvage recognises the produce, estimates its condition,
and turns that reading into the most profitable recovery move before value is
lost — **sell at full price, discount, route to a processor or feed buyer, or
compost**.

It is not another freshness score. It is the next sentence after the score:

- **What should I do with this crate today?** The best move and its expected net
  value, with the alternatives and the costs behind them.
- **Which crate first?** Stock is sorted by the money at risk from waiting one
  day, with the urgent total at the top.
- **What does waiting cost?** Every recommendation shows the value at 0, 1 and 2
  days and the break-even price where the advice flips.
- **Is it safe to recover?** Severely spoiled produce gets **Compost only** — no
  discount, no feed, no processor. Safety gates come before margin.

There are three navigation tabs — **Scan**, **Stock** and **Impact** — plus a
recommendation screen opened from a batch in Stock, and a **How SALVAGE works**
page for the technical reader. The top-right switch shows every figure in RWF or
USD; RWF is the unit of record and USD is a display conversion at the API's
dated, published rate.

## What we built

1. **Scan** — photograph a batch (or pick one of three bundled sample photos
   that run through the same real photo check, or enter the condition by hand if
   the check is unavailable) and get the photo check's **reading**, the
   recognised produce, a confidence ring and a one-line observation. The model
   selects the condition: a confident reading uses its named stage, an unsure one
   uses the most likely stage and labels it a **best guess**. The vendor can
   override it before adding the crate; nothing is added automatically, and the
   estimate and the used condition are kept side by side.
2. **Recommendation** — the hero screen, opened from a batch in Stock. The
   recommended move and its expected value are the largest numbers, followed by
   a plain explanation, a **cost-of-waiting** strip, the alternative options
   (with *why not?* on the gated ones), the **break-even** sentence, what-if
   sliders and the assumptions used. One tap records the action and marks the
   batch handled.
3. **Stock** — one grouped list, a row per batch, sorted by **money at risk from
   waiting one day**, with its photograph, produce, best move and expected RWF.
   The header is the total at risk tomorrow, and **Clear stock** empties the
   stall and withdraws its actions from Impact.
4. **Impact** — the stall's own record and nothing else: expected recovery,
   actions recorded, waiting value protected and the actions behind them. One
   line says these are engine estimates, not verified revenue.
5. **How SALVAGE works** (`/method`) — publishes the model's measured accuracy,
   the decision rule and the benchmark of an earlier design (sell-and-bin
   against that design, sensitivity, misspecification). It is linked from Scan
   and Impact, never in the vendor's way, and says first that the simulation
   describes an earlier design, not the app's current workflow.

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

- **The photo check classifies; the vendor can override.** In the app the engine
  is given the stage the model selected after reading the photo — the named
  stage, or the closest match when unsure — and the probability vector stays on
  the batch for the record. The vendor can change the condition before adding
  the crate. In the simulation, where there is no vendor, the classifier's full
  probability vector is the belief and expected value is computed over it, so a
  confident reading and an unsure one produce different money. The simulation
  therefore describes an earlier design of the product, not the app's current
  workflow, and none of its figures is a result for the app.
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

A MobileNetV3-Small **produce-aware** classifier trained on a held-out manifest
built from AgriFreshNET tomatoes, Fruit Ripeness apple/banana crops (both CC BY
4.0), and Kamat et al. avocado/strawberry crops (CC BY 4.0). The splits hold out
whole tomato batches, photographic sessions and source photographs, so the same
fruit does not appear on both sides. It recognises **tomato, apple, banana,
strawberry and avocado** and estimates one of three freshness stages.

Several source images labelled *rotten* visually show a clean apple or smooth
avocado; that label noise made fresh phone photos read as severe. The stage head
was therefore refitted on the manifest training rows plus augmented
vendor-feedback and visually audited photos (the curated sanity table in
`ml/artifacts/eval.json` lists all 19). On the 712-image held-out produce split the
shipped model reaches **75.1% accuracy** (70.7% balanced; fresh recall 86.7%),
with ECE 0.008 after validation temperature scaling; the separate produce
recogniser reaches **97.8%** accuracy. All 19 curated photos read their true
condition and produce through the serving path, including fresh apples, spoiled
apples and deteriorating bananas. These are modest numbers, and we say so:
the confidence is shown, an abstention is labelled a best guess, and the vendor
can override the condition before the engine is asked. A wrong reading stays on
record beside the condition that was used, and safety gates never send produce
classified as severe to food or feed.

## The simulation (and what it does not show)

All savings are simulated from stated assumptions. They describe the earlier
design, in which the engine used the classifier's probabilities directly: there
is no vendor in the simulation, so the app's confirmation step is in none of
them. The simulation is designed to be argued with:

- **Three arms** on the same stock, one vendor over 14 days per run:
  sell-and-bin, a rule-of-thumb vendor who discounts by feel, and the earlier
  design. The arms do not share random draws, so the gap in any one run is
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
the build plan's placeholder sell-through table: its discount boost was the same
for every freshness stage, so the engine concluded that discounting always beats
full price, even for fresh produce. That made freshness irrelevant to the
decision and the model worthless. We changed the assumption to a **per-stage**
discount response — a discount moves little extra volume on fresh produce, a lot
on soft produce — and the engine's advice now matches the plan's own worked
example (fresh: keep full price; soft: discount about 20%). We are reporting
this because it is exactly the kind of thing a simulation is for: it punished a
wrong assumption instead of hiding it.

## Honesty

- The Scan screen says the photo check is a visual estimate, not a food-safety
  assessment.
- Every simulated aggregate is on **How SALVAGE works**, tagged *Simulated*, and
  prices and buyers are example data. Impact reports only recorded actions and
  calls their value an estimate, not verified revenue.
- When the photo check is unsure, it still selects the most likely stage and
  labels it a best guess.
- The photo check selects the condition; the vendor can override it before the
  crate is added.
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
