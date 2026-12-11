# Demo script (2–3 minutes)

Recorded from a rehearsed run. Every number below is the one the app actually
shows on the committed seed data — verify before recording, and if a number has
changed, update the script rather than the app.

## Before you press record

1. `POST /demo/reset` so Stock starts with the three seeded batches and an empty
   ledger. (`curl -X POST http://localhost:8000/demo/reset`)
2. Open `http://localhost:5173/stock` on a **390 px** phone-sized window.
3. Have one tomato photo ready to upload on the Scan screen (a dataset photo is
   fine for a local rehearsal; a real market photo is better if you have one).
4. Check the API is awake: the "Waking up the server" note must be gone.

## Shot list

| Time | Screen | Do | Say |
|---|---|---|---|
| 0:00–0:15 | Title (Stock, blurred behind) | — | "Small vendors lose money twice: to rot, and to waiting without knowing the best move. Salvage fixes the second one." |
| 0:15–0:40 | **Scan** | Upload the photo, set quantity 20 kg, no mold | "Photograph a batch. The model gives a belief, not just a label: fresh, deteriorating, severely deteriorated, with a confidence." |
| 0:40–0:55 | **Scan** result | Point at the confidence bar, tap a different stage chip | "If it is unsure it says *needs a human check*, and the vendor can override the stage by hand. The engine uses their choice." |
| 0:55–1:05 | **Stock** | Back to Stock | "Stock is sorted by one number: the money at risk from waiting one day. This header is the total — here, about 5,900 RWF." |
| 1:05–1:25 | **Recommendation** (fresh batch) | Open the 30 kg batch | "For this fresh batch, selling to the processor earns about 15,400 RWF, a little more than full price at the stall. The number is the biggest thing on screen on purpose." |
| 1:25–1:40 | **Recommendation** | Scroll to *What waiting costs* | "Waiting a day costs about 4,200 RWF. Waiting two, 7,900. That is the urgency a vendor feels, in money." |
| 1:40–1:55 | **Recommendation** | Scroll to the break-even line | "The decision is transparent: the processor stays best *unless* it pays under about 630 RWF per kilo." |
| 1:55–2:10 | **Recommendation** | Drag the processor-price slider down to ~500 | "Drag it down and the decision flips live, because it is recomputed, not written." |
| 2:10–2:25 | **Recommendation** | Tap **Do this** → **Confirm** | "One tap. Marked as handled, 15,357 RWF expected." |
| 2:25–2:40 | **Impact** | Open Impact, top half | "Across 1,000 simulated runs, each one vendor for 14 days: about 10% more income and 32% less produce binned than selling and binning. Against a vendor who just discounts soft produce, about 3% more income and 22% less binned. This is simulated from stated assumptions, not measured." |
| 2:40–2:50 | **Impact** | Scroll to *Does it hold up?* and *What the AI is worth* | "We show where it breaks. If the processor paid a quarter less than assumed, Salvage would lose 5% against selling and binning. And a perfect model did not out-earn ours here, which tells us the decision rules are the next thing to fix." |
| 2:50–3:00 | Logo + tagline | — | "In the simulation the model is worth about 13,600 RWF per vendor over 14 days. Turn tomorrow's waste into today's income." |

## Numbers to have ready (from the committed data)

| Where | Value |
|---|---|
| Money at risk tomorrow (seed) | 5,915 RWF |
| Fresh 30 kg: processor | 15,357 RWF |
| Fresh 30 kg: full price | 15,076 RWF |
| Fresh 30 kg: waiting 1 day | 11,156 RWF |
| Break-even, processor | 630 RWF/kg (current 640) |
| Gain vs sell-and-bin | +9.6% on average (5th–95th percentile: −18.15% to +43.28%) |
| Same gain, between the two averages | +6.9% (what the bars give) |
| Binned reduction | 31.8% (110 vs 161 kg) |
| vs discount-by-feel | +2.8% income, 21.7% less binned |
| Model worth vs no model | 13,569 RWF per vendor over 14 days (60 runs) |
| Perfect model vs this model | −3,831 RWF per vendor over 14 days |
| Misspecification worst case | −5.3% (processor pays 25% less) |

## Rehearsal checklist

- [ ] Every click lands on the first try; no scroll-into-place surprises.
- [ ] The confirm sheet opens and the success state is readable.
- [ ] The Impact screen renders from static JSON **before** the API answers.
- [ ] The recording shows no dev console, no error toast, no "Waking up" note.
- [ ] Total runtime under 3:00. If over, cut the slider shot, not the Impact numbers.
- [ ] Captions or on-screen text for the four headline numbers, so they read
      even with sound off.

## What not to say

- Do not call the savings "measured" or "real". Say **simulated, based on stated
  assumptions**, every time the aggregate number appears.
- Do not say the gain survives misspecification. It does not: say what the
  *Does it hold up?* card says.
- Do not say a better model would earn more. In this simulation a perfect model
  earned less than ours.
- Do not call the photo check a safety test. It is a visual assessment.
- Do not quote accuracy without its caveat: 44.8% on a held-out batch of
  different tomatoes, versus a 13.6% baseline.
- Do not call a run a week. Each simulated run is one vendor for 14 days, so
  every RWF figure is for a fortnight.
- Do not say the three arms get the same luck. They sell the same stock, but
  each draws its own sales and spoilage.
- Do not read the session ledger's figure as money made. It is the engine's
  estimate of what the actions you recorded are worth, on example batches.
- When quoting the income gain, say which one. +9.6% is the average of each
  run's own gain; the two averages differ by +6.9%. Both are on the card.
