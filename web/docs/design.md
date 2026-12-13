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

## 6. What was built

| Route | Shape |
|---|---|
| Sign-in | Editorial statement (three numbered steps) beside the two real sign-in paths; errors sit beside their control and are wired with `role="alert"`, `aria-invalid` and `aria-describedby`. An expired key shows a named notice instead of dropping the vendor at an unexplained form. |
| Scan | Two columns at `lg`: photo and the photo check's estimate on a sunken panel on the left, the vendor's confirmation and quantity on the right, action last. Condition is three ruled rows, each showing the stamp it will write. |
| Stock | A ledger. Desktop: ruled header row and aligned columns — batch + provenance, best move, value if sold, waiting cost, actions. Phone: compact rows with the same data and the same handlers. Money at risk is the masthead figure. |
| Recommendation | The decision leads: a brand rule, the largest type on the page, the figure in the display serif, the engine's explanation, then `Do this`. Alternatives are comparison rows showing how much less each is worth. A sticky rail carries the cost of waiting and the batch's facts. One dialog confirms every option. |
| Impact | An editorial document. The scope statement leads, sections are separated by rules, metrics are a bordered grid, tables keep labelled columns, and the session ledger is the only section marked as the vendor's own records. |
| 404 | One heading, one way out, in the product's voice. |

**Foundation.** `src/design/` holds the primitives: `Icon` (one family, one
grid), `Button`, `ConditionStamp`, `Dialog` (focus trap, Escape, scroll lock,
focus return), `Field`, `Type` and `Feedback`. The five components they replaced
(`StageChip`, `ConfidenceBar`, `WaitingStrip`, the old `Skeleton`, the old
`ErrorState`) were deleted.

**Audited, not assumed.** Every route was measured at 390×844, 834×1112 and
1440×900 for horizontal overflow, elements past the viewport edge, targets under
44px and text under 11px. What that found and what changed to fix it is in the
responsive commit; the audit is now clean at all fifteen combinations.

**Real defects found and fixed during the work**, beyond styling:

1. The sign-in error banner used a `danger` colour token that does not exist, so
   a failed sign-in rendered with no colour, border or icon.
2. An expired or rejected token left the app on a loading skeleton forever,
   because a disabled React Query reports pending indefinitely. A 401-with-token
   now ends the session and says why.
3. The condition rows' accessible name was `"FreshChoose"` — the hint text was
   inside the button and `textContent` folds it into the name even when
   `aria-hidden`.
4. The 404 had no `h1`.
5. Four hand-written modal sheets had no focus trap, no Escape handling, no
   scroll lock and no focus return.
6. Stock's Remove button was nested inside an anchor.
7. `fieldset`/`legend` pairs drew a rule through their own label, because a
   legend is laid out outside its fieldset's border box.

**Verified.** 125 frontend tests, 365 API tests, 148 engine tests and 46
simulation tests pass; `tsc -b` and the production build are clean. The
end-to-end journey was walked in a browser: recommendation → `Do this` →
`Confirm` → `Marked as handled` → Impact ledger showing `b_003: Compost (8 kg)`
→ `400 RWF` as an estimate, not a sale.
