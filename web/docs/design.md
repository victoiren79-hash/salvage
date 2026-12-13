# SALVAGE — design audit and direction

Written before implementation. The functional layer is untouched by this
document; it records what the interface was, what is wrong with it, and what it
became.

## 1. What the product actually is

A vendor photographs a batch of tomatoes. A model estimates its condition. **The
vendor confirms the condition** — the estimate is advisory and nothing enters
stock until they have chosen. The Value Recovery Engine then prices the options
for that confirmed condition (full price, discounts, processor, feed, compost),
says what waiting costs, and names the point where the advice flips. The vendor
records one action. Impact reports the session's recorded actions, and separately
of the *simulated* benchmark of an earlier design with no vendor in it.

Six claims must never blur: the **estimate**, the **confirmed condition**, a
**manual entry**, the **recorded action**, the **estimated value**, and the
**verified outcome** — which the app never has. The design has to hold them
apart, and has to look good doing it.

## 2. What was wrong

Measured in the running app at 1440×900, 834×1112 and 390×844, and by reading
every route, component and state.

**Layout and structure**

1. **The desktop experience did not exist.** `TabShell` capped the whole
   application at `max-w-[480px]`. At 1440px that is a phone column in the middle
   of an empty field: roughly two-thirds of the viewport unused on every route.
   Stock — the screen most obviously helped by width — was still one card per row.
2. **One column for every job.** Scan, stock, recommendation and impact all used
   the same `flex flex-col gap-4`. Nothing about a layout said what the screen was
   for. Recommendation put the decision, the alternatives, the what-if sliders,
   the assumptions and the confirmation all in one vertical run of near-equal
   weight.
3. **Stock was a stack of cards, not an inventory.** Each batch was a bordered
   box with a link inside it and a `Remove` button hanging below the fold of the
   card. Comparing 30 kg fresh against 20 kg deteriorating meant reading two
   paragraphs; there was no table, no column, no scan path. Quantities, values and
   urgency were not vertically aligned anywhere.

**Typography and colour**

4. **Everything was one sans at 12/14/16/20/24/30px with `font-bold`.** Body,
   labels, money and headings shared a family, a weight scale and a rhythm. Money
   was `tabular` but sat in the same voice as the surrounding sentence, so a figure
   did not read as a figure.
5. **The palette was thin and misused.** Five colours plus paper; no second
   neutral, no rule colour, no tint ramp. `bg-card` (`#EEF0EC`, a cool grey) was
   the only raised surface and it fought the warm paper. Worse, **the sign-in error
   banner used `danger` — a token that does not exist**. Tailwind resolved nothing,
   so the one place an error appears on the auth screen rendered with no colour at
   all. That is a real bug, not a matter of taste.
6. **Status was a pill.** `StageChip` was a rounded-full pastel capsule with an
   icon. Condition — the most consequential field in the product — looked like an
   unread notification badge.

**Components and states**

7. **Rounded everything.** `rounded-card` (16px) on every panel, `rounded-control`
   (12px) on every button and input, `rounded-full` on every chip and bar. The
   result was the generic dashboard silhouette the brief warns about.
8. **Sheets were `fixed inset-0` with no focus trap, no Escape handling, and no
   scroll lock.** Three separate copies of the same markup existed in
   `RecommendationPage` and one in `StockPage`. They all slid to the bottom edge
   with `rounded-t-card`, which on a 1440px screen is a 480px-wide bar pinned to
   the bottom of a very large window.
9. **Bulk-action failures were listed by raw batch id.** `b_003 (Discount 20% and
   sell): already handled` — an internal identifier in a sentence meant for a
   vendor.
10. **Loading was one generic skeleton** (`h-8`, `h-24`, `h-16`, `h-16`) that did
    not match any screen's actual shape, so the page reflowed when data arrived.
11. **The empty state for Impact's ledger** and several error paths were a single
    grey sentence, visually indistinguishable from help text.
12. **Secondary actions competed with primary ones.** `Remove`, `Correct this
    batch`, `Assumptions used`, `Retake photo` and `Do this` were all bordered
    boxes of similar weight at similar size.

**Responsiveness and accessibility**

13. No horizontal overflow — that had been checked — but **no breakpoint work at
    all** in the application shell: no `md:` or `lg:` rule anywhere in `src/app`,
    and only one in the whole feature tree.
14. Focus styling was one global 2px outline with `border-radius: var(--radius-card)`
    applied to inputs and buttons alike, so a focused text field drew a 16px
    rounded ring around a 12px rounded box.
15. Sort order in Stock was described in prose (`{data.sort}.`) rather than shown
    as a column the eye can follow.

## 3. The direction: a paper ledger

The product is not a dashboard. It is the **record a produce trader keeps**: what
came in, what it is worth today, what was done with it. That metaphor decides
every visual question, and it is the honest one — the app already produces a
ledger (`session_ledger`), already values things in RWF, already stamps a
condition on a batch.

**Paper, not glass.** Warm off-white ground (`#F4EFE3`) with a faint fixed weave.
Surfaces are a slightly lighter paper (`#FBF7ED`), not floating cards. Structure
comes from **hairline rules** (`#D5CDBA`) and alignment, not from shadows and
8px-radius boxes. Radii drop to 2–7px; most panels are square-cornered and
rule-bounded.

**Two voices.** *Newsreader* (a serif, OFL) for display and for **every money and
quantity figure**; *Archivo* (a grotesque, OFL) for interface text. A serif figure
reads as an amount — it is the same reason a bank statement and a market board use
one. Both are self-hosted; only the latin subset loads.

**Forest ink.** `#14472C` is the brand and the colour of a recorded figure.
Condition reads as a **stamp**, not a pill: a small square block, a glyph, and the
word, in a ruled label — fresh, deteriorating, severely deteriorated — so it is
legible without colour.

**Structure per screen, not one column everywhere.**

- *Scan*: two panes on desktop — photograph and estimate on the left, the
  vendor's confirmation and quantity on the right, with the confirm action last
  in reading order. One column on mobile, in the same order.
- *Stock*: a **ledger table** on desktop (batch, condition, quantity, best move,
  value, cost of waiting) with a ruled header row and aligned numeric columns;
  the same data as a compact two-line row on mobile. Money-at-risk is a masthead
  figure, not a green box.
- *Recommendation*: the decision and its figure on the left, alternatives as a
  ruled comparison table, a sticky action rail on desktop; the confirmation is a
  centred dialog on desktop and a bottom sheet on mobile, from **one** component.
- *Impact*: an editorial reading column, wide enough for the tables to breathe,
  with the honesty distinctions set as **typed sections** rather than grey
  footnotes.

**Motion** is limited to: sheet enter (220ms rise), notice enter (160ms fade),
skeleton sweep, and hover/active colour. Nothing else moves.

## 4. What is preserved

Every API contract, the vendor scoping, the confirmation requirement, the
recommendation arithmetic, the action recording and conflict handling, the impact
calculation, the error codes and their messages, the honesty copy that tests pin,
and all 125 existing frontend tests. This is a design project: no route changes,
no new framework, no hardcoded data, no decorative control that does nothing.

## 5. Highest-impact changes, in order

1. A real responsive shell, so the product exists on a laptop as well as a phone.
2. Money and quantities set as figures; condition set as a stamp.
3. Stock as a comparison surface rather than a card list.
4. The recommendation screen arranged around the decision, with a single
   confirmation flow.
5. Every loading, empty, error and success state given the same attention as the
   happy path.
