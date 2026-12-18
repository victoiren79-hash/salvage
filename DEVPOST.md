# Salvage — Devpost submission + demo video kit

**Tagline:** Turn tomorrow's waste into today's income.

**One-liner:** Salvage turns a phone photo of produce into the most profitable move before it loses value — sell, discount, route to a processor or feed buyer, or compost — with the costs, waiting penalty and break-even price shown.

**Theme track:** Rethinking Waste

> Copy the sections under **Inspiration** through **What's next for Salvage** directly into Devpost. The built-with tags, try-it-out links, screenshot shot list and demo-video script follow.

---

## Inspiration

A small produce vendor buys crates at dawn and hopes to sell them before they soften. The produce does not fail all at once — one crate turns first. Existing tools stop at the label: *"this looks spoiled."* The vendor already knows that. What they need is the next sentence: **which crate to act on first, what to do with it today, and what waiting until tomorrow costs in money.**

That is the gap Salvage was built for. For a vendor, waste is not a disposal problem; it is a timing and routing problem. Produce that sells at full price on Monday is discounted on Wednesday and binned on Thursday. Freshness detection is becoming a commodity. The decision — full price, a discount, a processor, feed, or compost — is where the value still leaks, and it is where we put the engineering.

## What it does

Salvage is a mobile-first web app for small produce vendors. It opens straight into a working stall with **no sign-up and no preloaded demo stock**. There are three tabs — **Scan**, **Stock** and **Impact** — plus a public **How SALVAGE works** page and a recommendation screen for each batch.

1. **Scan.** Photograph a batch, upload a photo, or tap one of three real sample photos (the samples go through the same `/scan` endpoint as an upload — they are not canned results). The photo check recognises **tomato, apple, banana, strawberry and avocado** and estimates one of three conditions: **fresh**, **deteriorating** or **severely deteriorated**. It shows its confidence; when it is unsure, it labels the top stage a **best guess**. The vendor confirms the condition in one tap or overrides it. Weight and selling price sit on the same screen.
2. **See the money decision.** For that crate the engine prices **full price, 10%, 20% and 30% discounts, processor, feed and compost**, after the buyer's costs and rules. Severely spoiled produce gets **Compost only** — it is never offered for food or feed. The screen shows expected net value for every option, what waiting 1 or 2 days costs, and the break-even price at which the advice flips.
3. **Record the move.** One tap records the chosen action and marks the batch handled. It is a record of the decision, not a claimed sale.
4. **Work the stall.** Stock is one list sorted by the money at risk from waiting, with the urgent total at the top. Impact is the stall's own record: expected recovery, actions recorded and waiting value protected, with every figure labelled as an estimate from recorded actions.
5. **Inspect the working.** The How SALVAGE works page publishes the measured model results, the decision rule and the simulation — clearly labelled as **Simulated** and clearly separated from what the app actually records.

Amounts are stored in Rwandan francs (RWF); a top-bar switch converts the display to USD at a dated, published rate.

## How we built it

We built Salvage as four small pieces with one source of truth for the numbers.

- **Decision engine (`engine/`).** Pure Python with no I/O, web or ML imports. It consumes a belief over the three freshness stages, prices each route from the configured prices, costs and buyer rules, applies food-safety and buyer gates, and finds the break-even point by bisection. Every explanation is generated from the computed option values — there is no language model in the decision path and no invented figure.
- **Models (`ml/`).** A curated manifest combines three CC BY 4.0 produce datasets, split by batch, photographic session or source photograph so one crate or photo cannot land on both sides. The held-out set is **712 images** across five produce types.
  - **Produce recogniser:** MobileNetV3-Small ImageNet features with a standardised linear head exported to ONNX; **97.6% accuracy** (98.0% balanced) on the held-out set.
  - **Condition model:** a produce-aware MobileNetV3-Small backbone with a refitted three-stage head, calibrated with temperature scaling. On the held-out set it reaches **74.7% accuracy** (69.9% balanced, **86.0% fresh recall**) with expected calibration error reduced from 0.153 to **0.046**.
  - Both models are exported to ONNX and run by the API with ONNX Runtime. The serving path shares its preprocessing with evaluation: EXIF rotation, image-size limits and exposure normalisation for dark phone photos. The browser compresses uploads to an 800px JPEG before posting, and we test that exact path too.
  - Training adds market-style augmentation — crops, flips, rotations, colour jitter, blur and solid-colour borders — plus weighted curated field photos, so the models do not rely on a dataset's background or a single studio view.
- **API (`api/`).** FastAPI, Pydantic and SQLite, with committed ONNX artifacts. It provides the starter-stall session, batches, recommendations, actions, impact totals, the public model card and optional account-based isolated stalls. It includes OpenAPI, image validation, rate limiting and a Dockerfile that installs only runtime dependencies.
- **Web (`web/`).** React 19, TypeScript, Vite, Tailwind CSS v4, TanStack Query and React Router. The UI keeps the estimate, the vendor's confirmed condition, the recorded action and the estimated value visibly separate; it never renders a hard-coded figure as data.
- **Simulation (`sim/`).** A seeded, vectorised vendor simulation follows 1,000 vendors for 14 days each, comparing sell-and-bin, discount-when-soft and the Salvage engine. It includes sensitivity and misspecification sweeps. Every aggregate is labelled **Simulated**, and the app's page says first that the committed results benchmark an earlier design (where the engine used the photo-check probabilities directly), not the current vendor-confirmed workflow.

All model artifacts, evaluation JSON, the simulation outputs and the scripts that regenerate them are committed. The evaluation report is in [`docs/eval-report.md`](docs/eval-report.md).

## Challenges we ran into

- **Real field photos exposed shortcuts in the first model.** A deteriorating banana bunch was read as *tomato / fresh*, a mouldy basket of tomatoes as *apple / deteriorating* (with discount advice where it needed compost), and a fresh tomato basket as *apple / severely deteriorated*. The causes were dataset backgrounds, noisy source labels and a middle freshness class with a fuzzy boundary. We rebuilt the produce recogniser with stronger market-style augmentation and weighted field photos, refitted the condition head with augmented views and curated photos, calibrated the probabilities, and re-tested through the exact browser-compressed serving path. The final checks: overripe banana → **banana / deteriorating**; mouldy tomato basket → **tomato / severe** with **Compost only**; fresh tomato basket → **tomato / fresh**. All 16 curated photos now read correctly, and the held-out produce recogniser reaches 97.6%. Those curated photos are sanity checks included in training, not held-out evidence — the 74.7% held-out result is the honest measure.
- **The model is not always right, and the product had to admit it.** Deteriorating recall is only **48%** on the noisy source data, and tomato fresh recall is 76%. Rather than hiding that in one average, we report per-class and per-produce numbers, show confidence on every scan, label low-confidence readings **best guess**, and let the vendor override before the batch enters stock. The vendor's confirmed condition is stored separately from the model's probabilities.
- **The simulation flattered us, and we corrected it.** The first simulation offered each batch for sale only on its arrival day and counted binned kilograms after the batch had been emptied, inflating the Salvage figures. We fixed both, and fixed two engine defects in the processor route (the flat offer was being discounted by the stall's soft-produce price factor, and confirmed-deteriorating produce was wrongly refused). The corrected 1,000-run result is **+22.5% income and 61.2% less produce binned** than sell-and-bin (14-day runs), but the gain does **not** survive every misspecification: if the processor pays 25% less than assumed, the earlier design earns **6.1% less** than selling and binning. We published that alongside the headline.
- **Keeping the claims straight.** It is easy to slide from "recorded action" to "sale", or from "simulation" to "measured impact". We made those separate concepts in the schema and UI: Impact shows only the stall's recorded actions and calls the value an estimate; the simulation is labelled as a benchmark of an earlier design; the photo check is a visual estimate, not a food-safety test; prices and buyers are labelled example data.
- **A local preview showed "the server might be waking up" forever.** The API's CORS defaults allowed only port 5173, so browsers on other local preview ports failed preflight even though the API was up. We expanded the allowed local origins (5173–5175 and 4173 on localhost and 127.0.0.1) and verified the session request from each.

## Accomplishments that we're proud of

- **The whole loop works in the browser.** Open the app, scan a photo, confirm the condition, read the best move, record it, and see the stall's record update — with no account, no canned results on the sample buttons and SQLite persistence across restarts.
- **The reported failures are fixed at the serving path.** Overripe banana is banana/deteriorating, mouldy tomato is tomato/severe with Compost-only advice, and fresh tomato is tomato/fresh (~0.82–0.91 condition confidence, 0.96–0.98 produce confidence, including the browser's compressed upload path). The held-out produce recogniser is **97.6%** accurate; all 16 curated photos read correctly; the condition model reaches **74.7%** accuracy, **86.0%** fresh recall and **0.046** calibration error.
- **A decision engine that shows its work.** Every recommended move has an expected net value from stated costs, a cost of waiting at 0, 1 and 2 days, a break-even point, and a one-line reason assembled only from the computed options. Safety gates stop bad advice — severely spoiled produce only gets compost.
- **An honest simulation with its limits attached.** 1,000 seeded 14-day vendor-runs report +22.5% income and 61.2% less binned than sell-and-bin for the earlier design, with sensitivity and misspecification tables, including the case where the gain turns negative. We report the model's own modest contribution rather than pretending the classifier is the hero.
- **Breadth that hangs together.** A pure engine, a reproducible ML pipeline with ONNX artifacts, a FastAPI + SQLite service with optional isolated accounts, a responsive React frontend, a deployment blueprint and an evaluation report — all wired into one story about a vendor's next move.

## What we learned

- **A label is not a decision.** The useful unit is expected money after costs, and the useful question is "what changes if I wait?". In the simulation, most of the value came from *where produce was routed* and the buyer prices, not from the freshness reading alone — a result that changed how we tell the story.
- **A 75%-accurate model can still be useful if the product is built for the other 25%.** Show confidence, name a best guess when unsure, make the vendor's confirmation explicit, and keep the model's estimate on the record beside the condition that was actually used.
- **Data splits and serving paths are product decisions.** Splitting by batch, session and source photo, reporting per-produce recall, and testing the exact browser-compressed path exposed problems that a single aggregate accuracy number would have hidden. Noisy labels are a property of the data, not something to average away.
- **If a measurement contradicts the pitch, follow the measurement.** When the corrected simulation showed the photo check was worth about nothing over assuming every batch is deteriorating, we put that in the app's method page and the README. Making uncertainty and estimates visible — and refusing to call an estimate a sale — is what makes the advice trustworthy enough for a vendor to act on.

## What's next for Salvage

- **Run a field pilot in Kigali.** Give vendors the app for several weeks, record overrides, actual sale prices and kilograms recovered or binned, and replace the simulation's stated assumptions with measured outcomes.
- **Close the feedback loop.** Use vendor overrides as labels, collect local market photos, and improve the weakest class — deteriorating recall (48%) — plus low-light and motion-blur cases. Expand beyond the five supported produce types only when real data supports it.
- **Connect real recovery routes.** Real processor, feed and compost prices and pickup constraints; SMS/WhatsApp or USSD access; offline/low-bandwidth use; Kinyarwanda and French localisation.
- **Turn estimates into verified outcomes.** Record the actual price paid and a simple receipt for each action, so Impact moves from estimated recovery to measured revenue and waste avoided.
- **Harden the public deployment.** Deploy the Render API and Vercel frontend from the committed configuration, use a same-origin httpOnly cookie for private accounts, move rate limiting to the edge, and add monitoring and backups.

## Built with

25 tags (Devpost allows up to 25):

FastAPI, Pydantic, Python, SQLite, ONNX Runtime, PyTorch, torchvision, scikit-learn, NumPy, Pillow, React, TypeScript, Vite, Tailwind CSS, TanStack Query, React Router, Docker, Render, Vercel, MobileNetV3-Small, Computer Vision, Image Classification, Food Waste, AgriTech, Decision Support Systems

## Try it out

- **Code and full setup:** [github.com/victoiren79-hash/salvage](https://github.com/victoiren79-hash/salvage) — start with [README.md](README.md) ("Run it"). Requires Python 3.11 and Node 20+.
- **Run locally (two terminals):**
  - API: install `engine`, `sim` and `api/requirements.txt`, then from `api/` run `uvicorn app.main:app --port 8000` with `SALVAGE_DATA_DIR=../data`.
  - Web: from `web/`, run `npm install` then `npm run dev` and open `http://localhost:5173`.
  - No account is needed. The app opens an empty starter stall; Scan offers three real sample photos that post to `/scan`.
- **Try the model and read the working:** [`docs/eval-report.md`](docs/eval-report.md), [`docs/writeup.md`](docs/writeup.md), and the in-app **How SALVAGE works** page (`/method`).
- **Deploy it yourself:** the repository includes `render.yaml` (API), `web/vercel.json` (frontend) and [`docs/deploy.md`](docs/deploy.md). No public live URL exists yet — after deploying with that config, paste the Vercel and Render URLs here before submitting the Devpost form.

## Project Media — screenshots to capture

Devpost accepts up to 15 images, JPG/PNG/GIF, **5 MB max each**, and recommends a **3:2 ratio**. Aim for **1500 × 1000 px** (or pad a 390 × 844 mobile capture onto a clean 3:2 canvas). Keep one consistent stall for all shots so the whole gallery tells one story.

Prepare the stall first: scan the **Fresh** sample (20 kg, 1,200 RWF/kg), the **Deteriorating** banana sample (20 kg), and the **Severely deteriorated** tomato sample (20 kg). Record one action so Impact has an entry. Use a fresh database and wait until the API is awake so no "Waking up the server" note appears.

| # | Screen / state | What must be visible | Suggested caption |
|---|---|---|---|
| 1 | **Scan — empty / hero** | Heading "Scan produce before it loses value", three sample photo choices, upload/camera entry, honest note that the photo check is a visual estimate | "Open the link and you are in a working stall — no account." |
| 2 | **Scan — Fresh tomato result** | Recognised **Tomato**, condition **Fresh**, confidence, vendor confirmation chips, 20 kg, 1,200 RWF/kg, primary button "See the best move for 20 kg" | "The photo check identifies the produce and estimates condition; the vendor confirms." |
| 3 | **Recommendation — Fresh tomato** | Large best-move verdict with expected net value, the "What if you wait?" cost of waiting, break-even sentence, "How this was worked out" and "Do this" | "Not just a label: the best move, what it earns, and what waiting costs." |
| 4 | **Scan — Deteriorating banana result** | **Banana / Deteriorating**, **Best guess** tag if confidence is below the gate, confidence shown, sample photo visible | "The scan that used to say tomato/fresh now says banana/deteriorating — and admits when it is guessing." |
| 5 | **Recommendation — severely deteriorated tomato** | Recognised **Tomato / Severely deteriorated**, then the verdict showing **Compost** only with its safety reason (no food or feed offers) | "When produce is spoiled, Salvage refuses to sell it: compost only." |
| 6 | **Stock — three batches** | Urgent strip with total, rows sorted by money at risk from waiting, each row showing best move and value, Clear stock visible | "One list, sorted by what waiting costs." |
| 7 | **Impact — session record** | Expected recovery, actions recorded, waiting value protected, and at least one ledger entry; note that values are estimates for recorded actions | "The stall's own record — estimates for actions recorded, never claimed sales." |
| 8 | **How SALVAGE works (`/method`)** | Model-accuracy card (74.7% held-out, 712 images, 97.6% produce recognition), simulation labelled **Simulated** and its "earlier design" note, sensitivity/misspecification caveat | "The working in public: what the model measures, what the simulation does not show." |

Optional extra shots: (9) a Recommendation with the **What if the numbers change?** slider open; (10) the full **Clear stock** confirmation; (11) a zoomed crop of the break-even/assumptions section. Do not use terminal screenshots, API docs, stale pre-redesign screens, or placeholder numbers as hero images.

## Demo video — script and shot list

**Target:** 2:45–3:00, 16:9, 1080p, voiceover with burned-in captions. Record the browser at 1440 × 900 or 1500 × 1000 at 100% zoom; do not show browser dev tools, bookmarks or error toasts. If you record at 390 × 844, place the phone capture on a clean 16:9 background.

### Before you press record

- Start the API on a **fresh database** (`SALVAGE_DB_PATH=../data/demo-video.db`) and the web app on `http://localhost:5173`; open `/scan`.
- Let the first request finish so the "Waking up the server" note is gone. Check that the three sample photos load.
- Close other tabs and notifications. Use one continuous session: Fresh tomato first, then severely deteriorated tomato, then deteriorating banana; record the banana action last so Impact has an entry.
- Rehearse the scan timing; each sample takes a moment while the real ONNX model runs.

### Shot list

| Time | Screen | Do | Say |
|---|---|---|---|
| 0:00–0:12 | **Scan** (landing) | Hold on the app opening straight into the stall | "A vendor doesn't need an app to tell them tomatoes are going soft. They need to know what to do before the margin disappears. Freshness tools stop at the label. Salvage turns a photo into a money decision." |
| 0:12–0:35 | **Scan** | Tap the **Fresh** sample. Point at **Tomato**, **Fresh**, confidence and the confirmation note. Keep 20 kg, type 1,200 RWF/kg | "One photo. The check recognises tomato, apple, banana, strawberry or avocado — and estimates fresh, deteriorating or severely deteriorated. It shows its confidence and lets the vendor confirm or overrule it before anything enters stock. These sample photos hit the real model, not a canned result." |
| 0:35–1:05 | **Recommendation** | Tap "See the best move for 20 kg". Point at the big verdict, expected value, "What if you wait?", break-even line. Open "How this was worked out" briefly | "This is the part a freshness label never gives you: the best move, what it is expected to earn after costs, what waiting one or two days costs, and the exact price where the advice changes. The engine prices full price, discounts, processor, feed and compost from stated assumptions — and it shows its arithmetic." |
| 1:05–1:25 | **Scan → Recommendation** | Back to Scan. Tap **Severely deteriorated** sample. Show **Tomato / Severe**, then add and show the **Compost**-only verdict | "And when produce is genuinely spoiled, it refuses to sell it. Severely deteriorated batches get compost only: no discount, no feed, no processor. Safety gates come before margin." |
| 1:25–1:45 | **Scan** | Back to Scan. Tap **Deteriorating** sample. Show **Banana / Deteriorating** and the **Best guess** tag; mention the confidence | "Early spoilage is harder, so the model says when it is unsure. This is a best guess, not a false certainty — and the vendor can change it. This is the exact scan that used to read 'tomato / fresh'." |
| 1:45–2:05 | **Recommendation → Stock** | Add the banana batch. On its Recommendation tap **Do this** → **Confirm**. Open **Stock** and point at the urgent strip and sorted rows | "One tap records the chosen move and marks the batch handled. Stock is one list sorted by the money at risk from waiting. That is a record of the decision — not a claimed sale." |
| 2:05–2:20 | **Impact** | Open Impact, pause on the totals and ledger entry | "Impact is the stall's own record: expected recovery, actions taken, waiting value protected. Every value is the engine's estimate for what was recorded — the app never pretends a buyer paid." |
| 2:20–2:40 | **How SALVAGE works** (`/method`) | Scroll to the model card and simulation table | "The working is public. On 712 held-out produce photos the condition model reaches 74.7% accuracy and 86% fresh recall; the produce recogniser reaches 97.6%. The simulation is seeded and labelled Simulated: 1,000 fourteen-day runs show 22.5% more income and 61.2% less produce binned than sell-and-bin, but it benchmarks an earlier design — and if the processor pays 25% less, the gain turns negative. We show that too." |
| 2:40–2:55 | Logo / tagline card (or Scan) | Fade or hold | "Salvage. Turn tomorrow's waste into today's income." |

### What not to say

- Do not call simulation results **measured**, **real**, or **what the app does**. They describe the earlier design, under stated assumptions; say "simulated" every time.
- Do not say the photo check is a **food-safety test** or always right. It is a visual estimate; the vendor confirms and can override it.
- Do not quote **74.7%** without the context: 712 held-out images across five produce types with noisy source labels, and 86.0% fresh recall.
- Do not call a recorded action a **sale**, or Impact's recovery figure **money made**.
- Do not claim the gain survives every assumption — it turns negative if the processor pays 25% less.
- Do not say the three arms got identical luck; they share stock but draw sales and spoilage independently.
- Do not mention a live deployment URL unless it is actually live.

## Framing notes — what the strongest reference submissions did

The standout projects in the reference list share a recognisable pattern. The writing below is deliberately built on it.

1. **Open on a concrete failure, not a mission statement.** Project Blackbox starts with an on-call engineer staring at a 93.3× revenue spike; Paracelsus starts with "the dose makes the poison"; Angel starts with a broken system for aid. Salvage opens with a crate turning before the vendor can sell it, then names the exact failures we repaired: banana read as tomato/fresh, mouldy tomato priced for discount instead of compost, fresh tomato called severely deteriorated.
2. **State the mechanism in one sentence.** Park Pal is "the Airbnb for parking"; Quên "knows what to forget". Salvage is *"a photo becomes the most profitable move before the produce loses value — with the waiting cost and break-even price shown."* Every section returns to that mechanism.
3. **Separate what is real from what is simulated or assumed.** The strongest submissions (Paracelsus, RIFT, Culprit) say plainly which data is real, which changes were staged, and which numbers are computed versus estimated. Salvage does the same on screen: estimate ≠ confirmed condition ≠ recorded action ≠ estimated value ≠ verified outcome; simulation ≠ measured impact; example prices ≠ market data. That discipline reads as confidence, not weakness.
4. **Prove claims with numbers, baselines and named failures.** Blackbox reports 32/32 invariants and revenue restored from 93.3× to 0.93×; Paracelsus reports 22 of 27 findings scoring exactly zero; Quên reports its wins and its losses on a frozen probe. Salvage reports held-out accuracy (74.7%, n = 712, fresh recall 86.0%), produce accuracy (97.6%), calibration error (0.046), the 16 curated checks, and the simulation's negative misspecification case. It also names the weakest number — deteriorating recall at 48% — instead of hiding it.
5. **Make challenges specific and a little uncomfortable.** The best "Challenges" sections read like real engineering diaries (a repair that would have deleted 87,693 rows; an error found by a stranger reproducing a result). Salvage's challenges are concrete bugs and data realities: field photos exposing dataset shortcuts, noisy labels, simulation defects that inflated our own result, a CORS mismatch that looked like a sleeping server. Each ends with the fix and the evidence.
6. **Show a refusal or guardrail people can remember.** Paracelsus can say "zero, no action"; Blackbox refuses a plausible-looking but destructive patch. Salvage's memorable guardrail is simple: **severely spoiled produce only ever gets Compost**, and when the model is unsure the UI says **Best guess** and lets the vendor override. Trust is built into the product, not just the copy.
7. **Make reproduction easy and links honest.** The strongest entries give a deterministic path that does not require trusting the demo. Salvage commits the ONNX artifacts, evaluation JSON, simulation outputs and regenerating scripts; the README has a two-terminal quickstart. List only links that actually work — the GitHub repository and local run today; add the deployed URL only after deploying.
8. **End with specific next steps tied to the evidence.** "What's next" is strongest when it names the exact gap the project measured: for Salvage that is a Kigali field pilot, measuring real override rates and actual sale prices, improving deteriorating recall from 48%, and replacing example buyer prices with real recovery routes.
