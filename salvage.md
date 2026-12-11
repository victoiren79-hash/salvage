# Salvage

**Tagline:** Turn tomorrow's waste into today's income.

Arbiter Hacks V1 · Theme Track: Rethinking Waste · Deadline Dec 21, 2026 (7:00am GMT+2)

## 1. One-sentence pitch

Salvage is a mobile web app that looks at a vendor's produce photo, tells them how fresh it is, and recommends the most profitable move (sell, discount, sell to a processor, animal feed, or compost) before the produce loses its value.

## 2. The problem

Small produce vendors lose money every day because fruit and vegetables go bad faster than they sell. The loss is not only the rotten produce. It is the value that disappears while the vendor waits and does not know what to do.

Vendors usually don't know:

- Which batch needs attention first.
- When discounting beats waiting.
- Whether a processor, feed buyer, or composter would pay more than binning it.
- How much money they are losing to waste.

Salvage turns this from "my tomatoes are going bad" into "here is the best decision for these tomatoes right now, and here is what it earns."

## 3. Target users

- **Primary:** small market vendors and street traders selling tomatoes and other fresh produce.
- **Secondary:** small juice makers, drying businesses, and feed users who could buy produce that won't sell fresh.

## 4. Scope (what we build vs. what we only describe)

**Built for the hackathon (MVP):**

- Tomatoes only.
- Photo scan with a 3-stage freshness result and a confidence score.
- Inventory list sorted by urgency.
- Value Recovery Engine (custom scoring logic, not an LLM guess).
- Impact dashboard with a baseline vs. Salvage comparison.
- Replay view showing the simulation behind the numbers.

**Not built, listed under "what we'd do next":**

- Recovery marketplace with real buyers.
- More produce types, local languages, maps.
- Learning from real vendor outcomes.
- Accounts and login.

## 5. Honesty rules (important for judges)

1. The photo result is a **visual assessment**, not a food-safety guarantee. The app says so on the scan screen.
2. All savings numbers come from a **simulation** and are labeled "Simulated" on screen. We never present them as measured results from real vendors.
3. Prices and buyer offers in the app are **example data** based on Kigali market prices we record, labeled as such.
4. When the model is not confident, the app says "Needs a human check" instead of guessing.
5. Severely deteriorated produce is never recommended for food or feed.

## 6. How it works (user flow)

1. **Scan:** vendor photographs a tomato batch and enters the quantity in kg.
2. **Assess:** the model returns one of three stages with a confidence level: Fresh, Deteriorating, Severely deteriorated.
3. **Prioritize:** the batch appears in the inventory list ranked by urgency.
4. **Recommend:** the Value Recovery Engine ranks the options by estimated recovered money and explains why in one line.
5. **Act:** vendor taps the recommended option and confirms. The batch is marked as handled.
6. **Measure:** the impact dashboard updates (kg recovered, money recovered, waste avoided).

## 7. Core feature: Value Recovery Engine

This is where most engineering effort goes. It answers: **what is the best decision for this batch right now?**

### Inputs

- Produce type (tomato)
- Stage from the model (fresh / deteriorating / severely deteriorated) and confidence
- Quantity (kg)
- Normal selling price (RWF/kg)
- Example buyer list (processor, feed buyer, composter) with prices, minimum quantity, and accepted stages
- Simple cost inputs (transport, handling)

### Strategies evaluated

| Strategy | Allowed when | Value estimate |
| --- | --- | --- |
| Sell at normal price | Fresh | qty × price × chance of selling before it deteriorates |
| Discount (10%, 20%, 30%) | Fresh or Deteriorating | qty × discounted price × higher chance of selling |
| Sell to processor | Fresh or Deteriorating, qty above buyer minimum | qty × processor price − transport/handling |
| Animal feed | Deteriorating only, no visible mold | qty × feed price − transport |
| Compost | Any stage; the only option for Severely deteriorated | small or zero revenue, avoids disposal cost |

### Scoring

For each allowed strategy:

`net_value = expected_revenue − costs`

The engine ranks strategies by `net_value`, shows the top one as the recommendation, and shows the others as alternatives. Chance-of-selling values are explicit assumptions stored in a config file, shown in the app, and labeled as assumptions.

### Explanation line

Every recommendation has one plain sentence generated from the numbers, for example: "Discount 20%. Expected to recover about 15,400 RWF, which is 2,600 RWF more than selling to the processor after transport." The sentence comes from a template filled with computed values, so it can't invent facts.

### Illustrative example (figures are placeholders until we record real Kigali prices)

Batch: 20 kg tomatoes, stage Deteriorating, normal price 1,000 RWF/kg.

| Strategy | Net value |
| --- | --- |
| Discount 20% and sell | highest in this example |
| Sell to processor | second |
| Keep selling at full price | lower, because chance of selling drops |
| Compost | lowest |

## 8. The AI model

- **Task:** classify a tomato photo into Fresh / Semi-fresh (shown to users as Deteriorating) / Rotten (shown as Severely deteriorated).
- **Dataset:** AgriFreshNET (14,500 images, 24 classes, three freshness stages), tomato subset. Check the dataset licence on its Mendeley page before use and credit it in the writeup.
- **Approach:** a small pretrained image model (for example MobileNet or EfficientNet) fine-tuned on the tomato subset. Fast enough for a free-tier backend.
- **Confidence handling:** if the top class probability is below a threshold (start at 0.6, tune on validation), the app shows "Needs a human check".
- **Evaluation we report in the writeup:**
  - Accuracy and per-class precision/recall.
  - Confusion matrix.
  - A comparison against a simple baseline (for example a plain color-histogram classifier) to show the model adds value.
  - How accuracy changes with the confidence threshold (coverage vs. accuracy).
- **Split rule:** keep the train/validation/test split clean, and if the dataset contains multiple photos of the same item, split by item so test photos are never near-duplicates of training photos.
- **Known limitation:** dataset photos differ from phone photos at a market (lighting, backgrounds). We state this in the writeup and test on a few real phone photos if we can get them.

## 9. The simulation behind the numbers

We have no real vendor data, so the headline number comes from a transparent, seeded simulation.

### Setup

- A simulated vendor receives tomato batches over a 14-day period (batch sizes, arrival days, and normal prices are parameters).
- Each batch moves through the stages over time using assumed days-per-stage ranges for tomatoes (stored in a config file, labeled as assumptions).
- Daily demand is modeled with a simple sell-through rate that drops as produce deteriorates.

### Two strategies on the same stock

- **Baseline:** sell at full price, bin whatever becomes severely deteriorated.
- **Salvage:** at each daily check, the model's stage feeds the Value Recovery Engine, and the batch is discounted or rerouted accordingly.

### Output

- Run many seeded simulations (for example 1,000 vendor-weeks) and report the **average gain and the range**, not one lucky run.
- Headline format: "Across 1,000 simulated vendor-weeks, Salvage recovered X% more revenue and binned Y% less produce than selling and binning. Simulated, based on stated assumptions."
- A sensitivity table shows how the result changes when key assumptions change (shelf-life days, discount sell-through, processor price). If the gain survives pessimistic assumptions, that is a strong feasibility argument.

## 10. Impact metrics

| Metric | Meaning |
| --- | --- |
| Produce recovered (kg) | Kg sold at a discount or redirected instead of binned |
| Waste avoided (kg) | Kg that baseline would have binned and Salvage did not |
| Revenue recovered (RWF) | Extra money vs. baseline |
| Recovery rate | Share of at-risk produce successfully recovered |
| Model accuracy | Test-set accuracy and coverage at the chosen confidence threshold |

All values on the dashboard show a "Simulated" tag.

## 11. Technical architecture

- **Frontend:** React + TypeScript + Vite + Tailwind, built as a mobile-first web app (installable as a PWA if time allows).
- **Backend:** Python FastAPI with endpoints for image classification, recommendations, and simulation runs.
- **Model serving:** the fine-tuned model loaded inside the FastAPI service.
- **Data:** a seeded JSON or SQLite file with the demo vendor, tomato batches, example buyers, and price config. No login.
- **Config files:** `assumptions.json` (days per stage, sell-through rates, thresholds) and `buyers.json` (example buyers and prices). The UI reads the same files so the numbers shown always match the logic.
- **Hosting:** free-tier hosting for the frontend and backend, with a public GitHub repo (required).

### Main endpoints

| Endpoint | Purpose |
| --- | --- |
| `POST /scan` | Upload photo, return stage, confidence, and flag if human check needed |
| `GET /batches` | List inventory sorted by urgency |
| `POST /batches` | Create a batch from a scan result and quantity |
| `GET /batches/{id}/recommendations` | Ranked strategies with net values and explanation |
| `POST /batches/{id}/act` | Record the chosen strategy |
| `GET /impact` | Dashboard totals |
| `POST /simulate` | Run the replay with given parameters, return results and per-day timeline |

## 12. UI/UX design

### Design principles

1. **One decision per screen.** A vendor in a busy market should know what to do in seconds.
2. **Mobile first.** Designed for a phone held in one hand. Large tap targets (at least 48px).
3. **Plain words.** "Sell now", "Discount 20%", "Sell to processor". No jargon.
4. **Never rely on color alone.** Every status has color, an icon, and a text label.
5. **Show the money.** Each recommendation shows the expected RWF amount first.
6. **Be honest on screen.** Confidence and "Simulated" tags are always visible.

### Visual style

- **Mood:** fresh, clean, trustworthy, a little warm.
- **Colors:**
  - Primary green `#1F6F43` (actions, success)
  - Tomato red `#D64933` (urgent, severely deteriorated)
  - Amber `#E8A21A` (deteriorating, warning)
  - Off-white background `#FAF8F3`
  - Ink text `#1B1F1D`
  - Light gray cards `#EEF0EC`
- **Typography:** Inter (or the system font) with large, bold numbers for money and kg.
- **Components:** rounded cards (12–16px radius), pill status chips, one big primary button per screen, a bottom tab bar.
- **Dark mode:** follow the device setting, with the same palette adjusted for contrast.

### Navigation

Bottom tab bar with four tabs: **Scan**, **Stock**, **Impact**, **Replay**.

### Screen 1: Scan

```
[ Salvage ]                         

  Scan your tomatoes
  +--------------------------+
  |   (camera / upload area) |
  |                          |
  +--------------------------+
  [ Take photo ]  [ Upload ]

  Quantity (kg):  [ 20 ]

  Tip: good light, one batch per photo.
  This is a visual check, not a food-safety test.
```

- After the photo, show a result card: the photo with a stage chip (for example amber "Deteriorating"), a confidence bar, and a short line such as "Soft spots and wrinkled skin visible."
- If confidence is low, the chip says "Needs a human check" and the primary button changes to "Retake photo".
- Primary button: **Add to stock**.
- States: empty (no photo yet), analyzing (skeleton with "Checking your tomatoes..."), result, low confidence, upload error.

### Screen 2: Stock (inventory by urgency)

```
 Stock                       Total at risk: 52 kg

 [!] Batch C   20 kg   Deteriorating    URGENT
     Best move: Discount 20%  ->  ~15,400 RWF
 [>] Batch A   30 kg   Fresh           OK
     Best move: Sell at normal price
 [x] Batch B    5 kg   Severely det.   Compost
```

- Cards sorted with the most urgent first, each showing stage chip, kg, and the best move with expected RWF.
- Tap a card to open the recommendation screen.
- Empty state: "No batches yet. Scan your first batch." with a button to the Scan tab.

### Screen 3: Recommendation (the key screen)

```
 Batch C · 20 kg tomatoes · Deteriorating

 RECOMMENDED
 +----------------------------------------+
 | Discount 20% and sell                  |
 | Expected: ~15,400 RWF                  |
 | Why: Beats the processor offer by      |
 | 2,600 RWF after transport.             |
 | [ Do this ]                            |
 +----------------------------------------+

 Other options
  Sell to processor        ~12,800 RWF
  Keep full price          ~9,000 RWF  (risky)
  Compost                  0 RWF

 Assumptions used  >    Simulated example data
```

- The recommended card is large, with the money amount as the biggest text on the screen.
- Alternatives are a compact list, so the vendor can pick a different option.
- "Assumptions used" opens a bottom sheet listing the numbers behind the estimate (sell-through chance, prices, transport cost).
- Confirm step: tapping **Do this** shows a one-tap confirmation sheet, then a success state ("Marked as handled. +15,400 RWF expected").
- Safety message when relevant: severely deteriorated produce shows only "Compost" with the note "Not suitable for food or feed."

### Screen 4: Impact dashboard

```
 Impact            [ Simulated ]

  Without Salvage        With Salvage
  Loss: 31% of value     Loss: 12% of value

  Revenue recovered   +68,000 RWF
  Produce recovered   46 kg
  Waste avoided       38 kg
  Recovery rate       74%

  [ See how this was calculated ]
```

- The numbers above are placeholders; real ones come from the simulation.
- A two-column comparison at the top (baseline vs. Salvage) with big numbers and a bar for each.
- Metric cards below.
- The "Simulated" tag stays visible. The link opens the Replay tab.

### Screen 5: Replay

```
 Replay: 14-day vendor simulation

 Day  [ 1 ]----o--------------[ 14 ]   [ Play ]

            Baseline      Salvage
 Revenue    41,000        68,000
 Binned     22 kg         6 kg

 Batch timeline (colors = stage)
 A  ####====....
 B  ###===......

 Parameters   [ Run 1,000 simulations ]
 Result: +X% revenue (range A% to B%)
```

- A day slider with play/pause shows both strategies side by side as days pass.
- A simple timeline per batch showing stage changes and the action taken.
- A parameters panel (shelf-life days, discount sell-through, processor price) lets judges change assumptions and see the result update. This builds trust.
- The summary shows the average gain and the range across the simulation runs.

### Micro-interactions and polish

- Light haptic or checkmark animation when a batch is marked handled.
- Number count-up animation on the impact dashboard (short, skippable).
- Skeleton loaders instead of spinners.
- Friendly error messages ("Couldn't read that photo. Try again in better light.").

### Accessibility

- Contrast ratio of at least 4.5:1 for text.
- Status is shown by icon and label as well as color.
- Labels on all buttons and inputs, readable by screen readers.
- Works on small phones and low-bandwidth connections (compressed uploads).

## 13. Demo video script (2 to 3 minutes)

| Time | Show | Say |
| --- | --- | --- |
| 0:00–0:20 | A market scene or simple title slide | The problem: vendors lose money because produce goes bad before they know what to do. |
| 0:20–0:45 | Scan screen, upload tomato photo | Scan a batch. The AI says Deteriorating, with confidence. |
| 0:45–1:05 | Stock screen | The batch is flagged as urgent and ranked first. |
| 1:05–1:40 | Recommendation screen | Salvage compares discounting, processor, feed, and compost, and recommends the best one with the reason. |
| 1:40–2:00 | Tap Do this, success state | The vendor acts in one tap. |
| 2:00–2:30 | Impact and Replay screens | Across 1,000 simulated vendor-weeks, Salvage recovered X% more revenue and binned Y% less. All simulated, with stated assumptions. |
| 2:30–2:50 | Close on the logo and tagline | Turn tomorrow's waste into today's income. |

Keep it under 3 minutes and upload it to YouTube or Vimeo.

## 14. Submission checklist

- Public GitHub repo with a clear README (what it is, how to run it, model and data credits, the simulation assumptions).
- Demo video, 2 to 3 minutes, linked from the submission.
- Written description: what it does, how we built it, what we'd do next.
- **Theme Track paragraph** (required): the specific waste problem and how we'd measure success.
- Submit to the **Theme Track only**.
- Submit before the deadline: Dec 21, 2026, 7:00am GMT+2. Late submissions are not judged. Target Dec 20.

### Draft Theme paragraph

Salvage targets post-harvest food loss at the vendor level: fresh produce, starting with tomatoes, that loses value or is binned because small vendors can't tell which stock to act on first or what the best recovery option is. We would measure success with four numbers: kg of produce recovered instead of binned, extra revenue per vendor per week compared with a sell-and-bin baseline, recovery rate of at-risk stock, and the model's accuracy on held-out photos. In this prototype those numbers come from a seeded simulation with stated assumptions, labeled as simulated. In a real pilot we would measure them with vendors' recorded sales and waste over several weeks.

## 15. How this scores on the Theme rubric

| Criterion (weight) | How Salvage addresses it |
| --- | --- |
| Impact on waste problem (35) | Waste reduction is the whole product: every screen is about recovering produce and money. Metrics are kg and RWF, with a clear baseline comparison. |
| Technical execution (25) | Fine-tuned vision model with proper evaluation, custom recommendation engine, simulation with sensitivity analysis, clean API. |
| Feasibility (20) | Runs on a phone and a free-tier backend, uses simple inputs vendors already have, and the sensitivity table shows the result holds under pessimistic assumptions. |
| Presentation and demo clarity (20) | One continuous story: scan, prioritize, recommend, act, measure. |

Best ML Usage angle: evaluation against a baseline, confidence-based abstention, and coverage vs. accuracy.

## 16. Build plan (Dec 8 to Dec 20)

| Days | Tasks |
| --- | --- |
| Dec 8 | Create the repo. Download the dataset and extract the tomato subset. Set up FastAPI and the React app skeletons. |
| Dec 9–10 | Fine-tune the tomato classifier. Compute accuracy, confusion matrix, and baseline comparison. |
| Dec 10–12 | Build the Value Recovery Engine and config files. Build `/scan`, `/batches`, `/recommendations`. |
| Dec 12–14 | Build the Scan, Stock, and Recommendation screens. |
| Dec 14–16 | Build the simulation, Impact dashboard, and Replay screen. Run the 1,000-run simulation and the sensitivity table. |
| Dec 17 | Polish the UI, add loading, empty, and error states, test on a real phone. |
| Dec 18 | Deploy. Record real Kigali tomato prices and update the config. Write the README. |
| Dec 19 | Record and upload the demo video. Write the project description and the Theme paragraph. |
| Dec 20 | Final check against the checklist, then submit. |

## 17. Risks and fixes

| Risk | Fix |
| --- | --- |
| Model works on dataset photos but not on phone photos | State the limitation. Test on a few real phone photos. Use the "Needs a human check" path. |
| Simulation looks invented | Publish assumptions in a config file, show them in the UI, run many seeded simulations, show the range and a sensitivity table. |
| Not enough time | Cut in this order: Replay playback animation, dark mode, PWA install, extra strategies. Never cut the scan, engine, or impact screens. |
| Demo breaks live | Seed the demo data, keep sample photos ready, and record the video from a tested run. |

## 18. What we'd do next

- Pilot with real vendors and replace the simulation with measured sales and waste.
- Learn from recorded outcomes: if discounting beats processor sales for certain batches, the engine adjusts its recommendations.
- Add a real recovery marketplace connecting vendors with juice makers, drying businesses, feed users, and composters, with condition-based eligibility rules and human verification.
- Add more produce types, Kinyarwanda and French, and offline support.
