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
| 2:25–2:50 | **Impact** | Open Impact, scroll slowly | "Across 1,000 simulated vendor-weeks: 34% more revenue, 25% less produce binned, and 28% more than a vendor who just discounts by feel. The gain survives even when our own assumptions are 25% wrong. All simulated, from stated assumptions." |
| 2:50–3:00 | Logo + tagline | — | "The AI here is worth about 27,000 RWF a week to one vendor. Turn tomorrow's waste into today's income." |

## Numbers to have ready (from the committed data)

| Where | Value |
|---|---|
| Money at risk tomorrow (seed) | 5,915 RWF |
| Fresh 30 kg: processor | 15,357 RWF |
| Fresh 30 kg: full price | 15,076 RWF |
| Fresh 30 kg: waiting 1 day | 11,156 RWF |
| Break-even, processor | 630 RWF/kg (current 640) |
| Gain vs sell-and-bin | +34.4% (5–95%: +1.5% to +78.2%) |
| Binned reduction | 24.9% (152 vs 203 kg) |
| vs discount-by-feel | +28.0% |
| Model worth vs no model | 26,838 RWF per vendor-week |
| Misspecification worst case | +19.8% |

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
- Do not call the photo check a safety test. It is a visual assessment.
- Do not quote accuracy without its caveat: 44.8% on a held-out batch of
  different tomatoes, versus a 13.6% baseline.
