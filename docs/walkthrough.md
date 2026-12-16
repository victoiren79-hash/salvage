# Recording the 3-minute walkthrough

Recorded from a rehearsed run. Every number below is the one the app actually
shows on the starter stock — verify before recording, and if a number has
changed, update the script rather than the app.

## Before you press record

1. Start the API on a **fresh database**, so the stall starts empty and the
   ledger has no actions:

   ```bash
   SALVAGE_DB_PATH=../data/walkthrough.db .venv/Scripts/python.exe -m uvicorn app.main:app --port 8000
   ```

2. Open `http://localhost:5173/stock` at **390 × 844**. There is no sign-in; the
   app opens the starter stall by itself. The stall is empty: tap **Or load 3
   sample batches** once, then use those rows for the recording.
3. No photo file is needed: the Scan screen has **Try a sample**, which fetches a
   bundled tomato photograph and runs the real ONNX model on it.
4. Check the API is awake: the "Waking up the server" note must be gone.

## Shot list

| Time | Screen | Do | Say |
|---|---|---|---|
| 0:00–0:15 | Stock, blurred behind the title | — | "Small vendors lose money twice: to rot, and to waiting without knowing the best move. Salvage fixes the second one." |
| 0:15–0:30 | **Scan** | Tap **Try a sample**, wait for the estimate | "Open the link and you are already in a working stall. No account, no setup. Tap the sample: the app runs a local vision model on a real photograph and estimates the condition — here, fresh, 70% sure." |
| 0:30–0:50 | **Scan** | Point at the confidence bar, tap **Fresh**, tap **See the best move** | "It is an estimate, not a food-safety check. Nothing is added until the vendor confirms what they see. Their choice is what the engine uses; the estimate stays on record." |
| 0:50–1:05 | **Recommendation** (fresh 20 kg) | The scan lands directly on the answer | "And this is the point: the scan ends at the recommendation, not in a stock table. Sell at full price today, about 10,970 RWF expected." |
| 1:05–1:20 | **Stock** | Back to Stock, point at the header, open the deteriorating batch | "Stock is one list, sorted by the money at risk from waiting one day. The header is the total; each row is the move and what it is worth." |
| 1:20–1:38 | **Recommendation** (soft 20 kg) | Read the best move and the value | "This batch is soft. The best move is the processor, about 5,780 RWF — 1,959 more than discounting 20% at the stall. The number is the biggest thing on screen on purpose." |
| 1:38–1:50 | **Recommendation** | Scroll to **What if you wait?** | "Waiting a day costs about 4,360 RWF; two days, about 4,780. That is the urgency a vendor feels, in money." |
| 1:50–2:00 | **Recommendation** | Open **How this was worked out** | "The decision is transparent: the processor stays best unless it pays 477 RWF per kilo or less." |
| 2:00–2:15 | **Recommendation** | Drag the processor-price slider down to ~450 | "Drag it down and the decision flips live to a 20% discount, because it is recomputed, not written." |
| 2:15–2:28 | **Recommendation** | Put the slider back, **Do this** → **Confirm** | "One tap. Marked as handled, 5,780 RWF expected, recorded against the price the vendor actually saw." |
| 2:28–2:42 | **Impact** | Open Impact | "Impact is the stall's own record: expected recovery, actions recorded, waiting value protected. These are the engine's estimates for actions taken, not verified sales, and the page says so in one line." |
| 2:42–2:57 | **How SALVAGE works** | Open `/method` from the link | "The technical page is one tap away, not in the vendor's way. The photo check reaches 45% on held-out photographs and abstains when unsure. The simulation is a benchmark of an earlier design, not this workflow: 1,000 seeded vendor-runs show 22% more income and 61% less produce binned than sell-and-bin. It is simulated from stated assumptions, and it is shown with the cases where it breaks." |
| 2:57–3:02 | Logo + tagline | — | "Turn tomorrow's waste into today's income." |

## Numbers to have ready (from the committed seed)

| Where | Value |
|---|---|
| Money at risk tomorrow (three seeded batches) | 6,664 RWF |
| Act on all urgent | 2 urgent (22,880 RWF) |
| Sample photo check | Fresh, 70% sure |
| Deteriorating 20 kg: processor | 5,780 RWF (best move) |
| Deteriorating 20 kg: discount 20% | 3,821 RWF |
| Deteriorating 20 kg: waiting 1 day | 1,420 RWF (4,360 less) |
| Deteriorating 20 kg: break-even | processor price 477 RWF/kg (current 640) |
| Fresh 30 kg: processor | 17,100 RWF (best move) |
| Fresh 30 kg: full price | 16,454 RWF |
| Fresh 30 kg: break-even | processor price 619 RWF/kg |
| Gain vs sell-and-bin | +22.5% on average (5th–95th percentile: −10.68% to +74.80%) |
| Binned reduction | 61.2% (63 vs 161 kg) |
| vs discount-by-feel | +14.4% income, 56.0% less binned |
| Photo check worth vs no photo check | −343 RWF per vendor over 14 days (60 runs; not distinguishable from zero) |
| Misspecification worst case | −6.1% (processor pays 25% less) |

From "Gain vs sell-and-bin" down these are simulated results for the earlier
design, in which the engine acted on the photo check's probabilities. None is a
result for the app's workflow, where the vendor confirms the condition.

> Every figure above was re-verified on 2026-12-12 against the corrected engine.
> The processor is now reachable for deteriorating produce, and its offer is no
> longer discounted by the stall's soft-produce factor, so the best move for a
> soft batch is the processor rather than a discount. The "decision flips live"
> moment runs the other way: drag the processor price *down*.

## Rehearsal checklist

- [ ] The app opens on Scan with no sign-in form, on the first try.
- [ ] **Try a sample** runs the real model and shows a condition.
- [ ] The Scan screen adds nothing until a condition is tapped, and the button
      stays off until then.
- [ ] Every click lands on the first try; no scroll-into-place surprises.
- [ ] The confirm sheet opens and the success state is readable.
- [ ] The Impact screen reports only recorded actions and calls them estimates.
- [ ] The recording shows no dev console, no error toast, no "Waking up" note.
- [ ] Total runtime under 3:00. If over, cut the slider shot, not the simulation.

## What not to say

- Do not call the savings "measured" or "real". Say **simulated, based on stated
  assumptions**, every time an aggregate appears.
- Do not present the simulated figures as what the app does. They simulate an
  earlier design, in which the engine acted on the photo check's estimate alone.
  The app's workflow, where the vendor confirms the condition, has not been
  simulated. `/method` says so; say it too.
- Do not say the gain survives misspecification. If the processor paid a quarter
  less, the earlier design would lose 6.1% against selling and binning.
- Do not say a better model would earn much more. In this simulation a perfect
  condition earns about 1.7% more than the photo check's estimate, inside the
  sampling error: the engine's contribution is its routing and buyer prices, not
  its freshness estimate.
- Do not call the photo check a safety test. It is a visual estimate.
- Do not say the AI decides anything, or that the vendor can skip the
  confirmation. The vendor confirms every condition before a batch enters stock.
- Do not quote accuracy without its caveat: 44.8% on a held-out batch of
  different tomatoes, versus a 13.6% baseline.
- Do not call a run a week. Each simulated run is one vendor for 14 days, so
  every RWF figure is for a fortnight.
- Do not say the three arms get the same luck. They sell the same stock, but
  each draws its own sales and spoilage.
- Do not read Impact's recovery figure as money made. It is the engine's estimate
  of what the recorded actions are worth, not a sale.
