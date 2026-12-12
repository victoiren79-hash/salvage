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
   Decide which condition you will confirm: the demo adds nothing until you tap
   one, and the recommendation follows your confirmation, not the photo check.
4. Check the API is awake: the "Waking up the server" note must be gone.

## Shot list

| Time | Screen | Do | Say |
|---|---|---|---|
| 0:00–0:15 | Title (Stock, blurred behind) | — | "Small vendors lose money twice: to rot, and to waiting without knowing the best move. Salvage fixes the second one." |
| 0:15–0:40 | **Scan** | Upload the photo, set quantity 20 kg, no mold | "Photograph a batch. The photo check gives an estimate: fresh, deteriorating, severely deteriorated, and how sure it is." |
| 0:40–0:55 | **Scan** result | Point at the estimate and the confidence bar, then tap a condition | "It is only an estimate, not a food-safety check. Nothing is added until the vendor confirms the condition. If they disagree, their choice is what the app uses, and the estimate stays on record." |
| 0:55–1:05 | **Stock** | Confirm, land on Stock | "Stock is sorted by one number: the money at risk from waiting one day. This header is the total — here, about 5,200 RWF. Each batch says what the photo check estimated and what the vendor confirmed." |
| 1:05–1:25 | **Recommendation** (fresh batch) | Open the 30 kg batch | "For this fresh batch, selling at full price earns about 16,450 RWF, a little more than the processor after transport. The number is the biggest thing on screen on purpose." |
| 1:25–1:40 | **Recommendation** | Scroll to *What waiting costs* | "Waiting a day costs about 2,800 RWF. Waiting two, about 8,100. That is the urgency a vendor feels, in money." |
| 1:40–1:55 | **Recommendation** | Scroll to the break-even line | "The decision is transparent: selling at full price stays best unless the processor pays 648 RWF per kilo or more." |
| 1:55–2:10 | **Recommendation** | Drag the processor-price slider up to ~700 | "Drag it up and the decision flips live to the processor, because it is recomputed, not written." |
| 2:10–2:25 | **Recommendation** | Tap **Do this** → **Confirm** | "One tap. Marked as handled, 16,454 RWF expected." |
| 2:25–2:40 | **Impact** | Open Impact, top half | "This page is a benchmark of an earlier design, where the engine acted on the photo check's estimate alone. The app you just saw asks the vendor to confirm the condition; that has not been simulated. In that earlier design, across 1,000 simulated runs, each one vendor for 14 days: about 10% more income and 32% less produce binned than selling and binning. Against a vendor who just discounts soft produce, about 3% more income and 22% less binned. This is simulated from stated assumptions, not measured." |
| 2:40–2:50 | **Impact** | Scroll to *Does the earlier design's gain hold up?* and *What the engine was told* | "We show where it breaks. If the processor paid a quarter less than assumed, that design would lose 5% against selling and binning. And told the true condition every time, the engine did not earn more than with the photo check's estimate, which tells us the decision rules are the next thing to fix." |
| 2:50–3:00 | Logo + tagline | — | "In that earlier design the photo check was worth about 13,600 RWF per vendor over 14 days. Turn tomorrow's waste into today's income." |

## Numbers to have ready (from the committed data)

| Where | Value |
|---|---|
| Money at risk tomorrow (seed) | 5,183 RWF |
| Act on all urgent | 2 urgent (20,275 RWF) |
| Fresh 30 kg: full price | 16,454 RWF |
| Fresh 30 kg: processor | 16,236 RWF (after transport) |
| Fresh 30 kg: waiting 1 day | 13,673 RWF (2,782 less) |
| Fresh 30 kg: waiting 2 days | 8,398 RWF |
| Break-even, processor price | 648 RWF/kg (current 640): full price stays best below it |
| Gain vs sell-and-bin | +9.6% on average (5th–95th percentile: −18.15% to +43.28%) |
| Same gain, between the two averages | +6.9% (what the bars give) |
| Binned reduction | 31.8% (110 vs 161 kg) |
| vs discount-by-feel | +2.8% income, 21.7% less binned |
| Photo check worth vs no photo check | 13,569 RWF per vendor over 14 days (60 runs) |
| True condition vs the photo check's probabilities | −3,831 RWF per vendor over 14 days |
| Misspecification worst case | −5.3% (processor pays 25% less) |

From "Gain vs sell-and-bin" down these are simulated results for the earlier
design, in which the engine acted on the photo check's probabilities. None is a
result for the app's workflow, where the vendor confirms the condition.

## Rehearsal checklist

- [ ] Every click lands on the first try; no scroll-into-place surprises.
- [ ] The Scan screen adds nothing until you tap a condition, and the button
      stays off until then.
- [ ] The confirm sheet opens and the success state is readable.
- [ ] The Impact screen renders from static JSON **before** the API answers.
- [ ] The recording shows no dev console, no error toast, no "Waking up" note.
- [ ] Total runtime under 3:00. If over, cut the slider shot, not the Impact numbers.
- [ ] Captions or on-screen text for the four headline numbers, so they read
      even with sound off.

## What not to say

- Do not call the savings "measured" or "real". Say **simulated, based on stated
  assumptions**, every time the aggregate number appears.
- Do not present the simulated figures as what the app does. They simulate an
  earlier design, in which the engine acted on the photo check's estimate alone.
  The app's workflow, where the vendor confirms the condition, has not been
  simulated. The screen says so at the top; say it too.
- Do not say the gain survives misspecification. It does not: say what the
  *Does the earlier design's gain hold up?* card says.
- Do not say a better model would earn more. In this simulation, told the true
  condition every time, the engine earned less than with the photo check's
  estimate.
- Do not call the photo check a safety test. It is a visual estimate.
- Do not say the AI decides anything, or that the vendor can skip the
  confirmation. The vendor confirms every condition before a batch enters stock.
- The Recommendation figures are for the 30 kg batch confirmed as fresh. They
  were 15,357 RWF (processor) before the engine was given the confirmed condition
  instead of the photo check's probabilities; do not mix the two sets.
- Do not quote accuracy without its caveat: 44.8% on a held-out batch of
  different tomatoes, versus a 13.6% baseline.
- Do not call a run a week. Each simulated run is one vendor for 14 days, so
  every RWF figure is for a fortnight.
- Do not say the three arms get the same luck. They sell the same stock, but
  each draws its own sales and spoilage.
- Do not read the session ledger's figure as money made. It is the engine's
  estimate of what the actions you recorded are worth, on example batches and
  for the condition the vendor confirmed.
- When quoting the income gain, say which one. +9.6% is the average of each
  run's own gain; the two averages differ by +6.9%. Both are on the card.
