import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router";
import { ApiError, apiGet, apiPatch, apiPost } from "../../api/client";
import type { Act, Batch, Recommendation, Stage, Strategy } from "../../api/types";
import { BatchPhoto } from "../../components/BatchPhoto";
import { ConditionNote } from "../../components/ConditionNote";
import { OptionRow, WaitingCost } from "../../components/OptionCard";
import { Button, TextAction } from "../../design/Button";
import { ConditionStamp, STAGE_TEXT } from "../../design/ConditionStamp";
import { Dialog } from "../../design/Dialog";
import { ErrorState, Loading, Tag } from "../../design/Feedback";
import { Choice, Field, Input } from "../../design/Field";
import { Icon, type IconName } from "../../design/Icon";
import { Figure, Note, SectionHead, Unit } from "../../design/Type";
import { useMoney } from "../../lib/currency";
import { kg, localizeRwf } from "../../lib/format";

/** The API's own weight bounds, mirrored from BatchUpdateIn (gt 0, le 10 000). */
function correctionValid(correction: { qty: string; price: string }): boolean {
  const value = Number(correction.qty.replace(",", "."));
  if (!Number.isFinite(value) || value <= 0 || value > 10000) return false;
  // The price is required here: this sheet is where a wrong price is fixed, and an
  // empty box would silently send nothing rather than correct it.
  const price = Number(correction.price.replace(",", "."));
  return Number.isFinite(price) && price > 0 && price <= 1_000_000;
}

const STRATEGY_GLYPH: Record<Strategy, IconName> = {
  full_price: "tag",
  discount_10: "tag",
  discount_20: "tag",
  discount_30: "tag",
  processor: "factory",
  feed: "feed",
  compost: "compost",
};

/**
 * What the recommended figure *is*, in the vendor's words.
 *
 * The engine returns `net_value`, which is expected revenue minus costs. Calling it
 * "expected back" for a discount is accurate; calling the compost credit "expected
 * back" is not, because composting is the disposal fee it avoids, not money coming
 * in. This names the money instead of repeating one phrase over every strategy.
 */
function valueLabel(strategy: Strategy): string {
  if (strategy === "compost") return "Saved in disposal fees";
  if (strategy === "processor" || strategy === "feed") return "Expected back after transport";
  return "Expected revenue";
}

/** The label of whichever option the engine names, so a strategy never leaks raw. */
function optionLabel(options: { strategy: Strategy; label: string }[], strategy: Strategy): string {
  return options.find((option) => option.strategy === strategy)?.label ?? "a discount";
}

/**
 * The engine's explanation, without repeating the safety line shown above it.
 *
 * When nothing is suitable for food or feed, the engine's own sentence opens with
 * exactly "Not suitable for food or feed." -- the same words the prominent callout
 * carries. Printing both put one sentence directly under its own copy. The words are
 * not changed: they are shown once, in the louder of the two places. Everything after
 * that opening, including the disposal figure, is the engine's text verbatim.
 */
function withoutDuplicatedSafety(explanation: string, severeOnly: boolean): string {
  const opener = "Not suitable for food or feed. ";
  if (severeOnly && explanation.startsWith(opener)) return explanation.slice(opener.length);
  return explanation;
}

/**
 * One sentence saying what the vendor would actually do to earn the best option.
 *
 * This is the "your next step" line. It stays a sentence about the stall's world --
 * load the crate, take it to the buyer, spread it on the compost -- rather than a
 * restatement of the option's name, and it never promises anything the app can
 * verify, because the app records the choice and not the sale.
 *
 * A discounted price is the vendor's own price less the percentage, computed from
 * the same figure the engine was given; it is not a separately invented number.
 */
function nextStep(
  strategy: Strategy,
  price: number | null | undefined,
  money: (value: number | null | undefined) => string,
): string {
  const withDiscount = (percent: number) => {
    if (price === null || price === undefined) return "the discounted price";
    const reduced = Math.round(price * (1 - percent / 100));
    return `${money(reduced)}/kg`;
  };
  switch (strategy) {
    case "full_price":
      return "Sell this batch at your full price today, before it softens further.";
    case "discount_10":
      return `Mark this batch down 10% and sell it today, at ${withDiscount(10)}.`;
    case "discount_20":
      return `Mark this batch down 20% and sell it today, at ${withDiscount(20)}.`;
    case "discount_30":
      return `Mark this batch down 30% and sell it today, at ${withDiscount(30)}.`;
    case "processor":
      return "Take this batch to the processor, who pays their price per kg after inspecting it at pickup.";
    case "feed":
      return "Take this batch to the animal-feed buyer, who pays a flat price per kg.";
    case "compost":
      return "Compost this batch. It is not suitable for food or feed, and composting avoids the disposal fee.";
  }
}

export function RecommendationPage() {
  const money = useMoney();
  const { batchId = "" } = useParams();
  const [processorPrice, setProcessorPrice] = useState<number | null>(null);
  const [boost, setBoost] = useState(1);
  const [sheetOpen, setSheetOpen] = useState(false);
  /**
   * The option the vendor is about to record, and the figure they were shown.
   *
   * Set by whichever entry point they used -- the big "Do this" button or a
   * "Choose" button on an alternative -- so every option goes through the same
   * confirmation sheet. The alternative used to act immediately, which made one
   * tap permanently handle a batch on the screen where the primary option asked
   * for confirmation.
   */
  const [pendingChoice, setPendingChoice] = useState<{ strategy: Strategy; label: string; value: number } | null>(
    null,
  );
  /**
   * The pending correction, or null when the sheet is closed.
   *
   * Kept as strings so a half-typed weight is not coerced, and validated with the
   * same bounds the Scan screen uses, so the two entry points agree.
   */
  const [correction, setCorrection] = useState<{ qty: string; stage: Stage; price: string } | null>(null);
  const [correctError, setCorrectError] = useState<string | null>(null);
  const [actError, setActError] = useState<string | null>(null);
  const [done, setDone] = useState<Act | null>(null);
  /**
   * Guards the window between a tap and React re-rendering the button as
   * disabled. Two POSTs would mean two attempts on a batch that accepts one, and
   * the second would surface as a 409 the vendor has to interpret. A ref is
   * synchronous; `act.isPending` is not updated until the next render.
   */
  const submitting = useRef(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const params = new URLSearchParams();
  if (processorPrice !== null) params.set("processor_price_rwf_per_kg", String(processorPrice));
  if (boost !== 1) params.set("sell_through_boost", String(boost));
  const queryString = params.toString();

  const batchQuery = useQuery({ queryKey: ["batch", batchId], queryFn: () => apiGet<Batch>(`/batches/${batchId}`) });
  const recQuery = useQuery({
    queryKey: ["recommendation", batchId, queryString],
    queryFn: () => apiGet<Recommendation>(`/batches/${batchId}/recommendation?${queryString}`),
    enabled: batchQuery.isSuccess,
  });

  /**
   * Record one action, at the parameters currently on screen.
   *
   * The query string above is what the screen fetched, so the same two parameters
   * and the figure the vendor is looking at travel with the action. The server
   * values the option at those parameters and refuses the action if its own
   * recomputation disagrees, which is what stops a stale screen recording a
   * number the vendor never saw.
   */
  const act = useMutation({
    mutationFn: ({ strategy, expectedValue }: { strategy: string; expectedValue: number }) =>
      apiPost<Act>(`/batches/${batchId}/act`, {
        strategy,
        processor_price_rwf_per_kg: processorPrice,
        sell_through_boost: boost === 1 ? null : boost,
        expected_net_value: expectedValue,
      }),
    onMutate: () => {
      submitting.current = true;
    },
    onSettled: () => {
      submitting.current = false;
    },
    onSuccess: async (entry) => {
      setDone(entry);
      setPendingChoice(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["batches"] }),
        queryClient.invalidateQueries({ queryKey: ["impact"] }),
      ]);
      if ("vibrate" in navigator) navigator.vibrate?.(60);
    },
    onError: (err) => {
      setPendingChoice(null);
      // The failures a vendor can actually hit, named instead of swallowed.
      if (err instanceof ApiError && err.code === "recommendation_changed") {
        setActError(err.message);
        void recQuery.refetch();
        return;
      }
      if (err instanceof ApiError && err.code === "strategy_not_allowed") {
        setActError("That option is no longer available for this batch. Reload and choose again.");
        void recQuery.refetch();
        return;
      }
      if (err instanceof ApiError && err.code === "batch_already_handled") {
        setActError("This batch was already marked as handled. It is in the ledger.");
        void batchQuery.refetch();
        return;
      }
      setActError("Couldn't record that action. Check your connection and try again.");
    },
  });

  const correct = useMutation({
    mutationFn: (fields: { qty_kg?: number; confirmed_stage?: Stage; sale_price_rwf_per_kg?: number }) =>
      apiPatch<Batch>(`/batches/${batchId}`, fields),
    onSuccess: async () => {
      setCorrection(null);
      setCorrectError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["batch", batchId] }),
        queryClient.invalidateQueries({ queryKey: ["recommendation", batchId] }),
        queryClient.invalidateQueries({ queryKey: ["batches"] }),
        queryClient.invalidateQueries({ queryKey: ["impact"] }),
      ]);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === "batch_removed") {
        setCorrectError("This batch was removed, so it cannot be corrected.");
        return;
      }
      setCorrectError("Couldn't save the correction. Check your connection and try again.");
    },
  });

  /**
   * A batch request that has finished and failed is a terminal state, not a wait.
   *
   * `recQuery` is `enabled: batchQuery.isSuccess`, so when the batch read fails the
   * recommendation query is *disabled* -- and a disabled query reports
   * `isPending === true` forever. The old guard tested `recQuery.isPending` first,
   * so a nonexistent or another stall's batch showed "Loading the decision"
   * indefinitely and the error branch was unreachable.
   */
  const batchFailed = batchQuery.isError || (batchQuery.isSuccess && !batchQuery.data);
  const waiting = batchQuery.isPending || (!batchFailed && recQuery.isPending);

  if (waiting) {
    return (
      <section className="flex flex-col gap-5" aria-busy="true">
        <Link
          to="/stock"
          className="inline-flex w-fit items-center gap-1.5 text-[0.8125rem] font-medium text-ink-2 underline decoration-rule-strong underline-offset-[5px] hover:text-brand"
        >
          <Icon name="arrow-left" size={15} />
          Stock
        </Link>
        <Loading label="Loading the decision">
          <div className="flex flex-col gap-3">
            <span className="block h-3 w-24 animate-pulse rounded-xs bg-sunk" />
            <span className="block h-9 w-2/3 animate-pulse rounded-xs bg-sunk" />
            <span className="block h-16 w-48 animate-pulse rounded-xs bg-sunk" />
          </div>
        </Loading>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="flex flex-col gap-3">
            <span className="block h-px w-full bg-rule" />
            <span className="block h-4 w-full animate-pulse rounded-xs bg-sunk" />
            <span className="block h-4 w-5/6 animate-pulse rounded-xs bg-sunk" />
            <span className="block h-4 w-4/6 animate-pulse rounded-xs bg-sunk" />
          </div>
          <div className="flex flex-col gap-3">
            <span className="block h-4 w-32 animate-pulse rounded-xs bg-sunk" />
            <span className="block h-4 w-full animate-pulse rounded-xs bg-sunk" />
            <span className="block h-4 w-full animate-pulse rounded-xs bg-sunk" />
          </div>
        </div>
      </section>
    );
  }

  if (batchFailed || recQuery.isError || !batchQuery.data || !recQuery.data) {
    /**
     * The two failures a vendor can meet, named. A missing batch and another
     * stall's batch are deliberately one message: the API answers both with the
     * same 404, and inventing a distinction here would confirm an id exists.
     */
    const batchError = batchQuery.error;
    const recError = recQuery.error;
    const missing = batchError instanceof ApiError && batchError.code === "batch_not_found";
    const removed = batchError instanceof ApiError && batchError.code === "batch_removed";
    const offline =
      (batchError instanceof ApiError && batchError.code === "network_unreachable") ||
      (recError instanceof ApiError && recError.code === "network_unreachable");
    const unconfirmed = recError instanceof ApiError && recError.code === "batch_unconfirmed";
    const message = removed
      ? "This batch was removed, so there is nothing left to decide. Its history is still on record."
      : missing
        ? "This batch is not in your stock. It may have been removed, or it was never yours. Check Stock for what you have."
        : unconfirmed
          ? "This batch has no confirmed condition, so there is no recommendation for it. Scan the produce again and confirm the condition."
          : offline
            ? "Cannot reach the server. Check your connection, then try again."
            : "Couldn't load this batch's recommendation.";
    return (
      <section className="flex flex-col gap-4">
        <Link
          to="/stock"
          className="inline-flex min-h-11 w-fit items-center gap-1.5 text-[0.8125rem] font-medium text-ink-2 underline decoration-rule-strong underline-offset-[5px] transition-colors hover:text-brand"
        >
          <Icon name="arrow-left" size={15} />
          Stock
        </Link>
        <ErrorState
          title={offline ? "The server did not answer" : "This batch cannot be opened"}
          message={message}
          // Retrying a missing batch cannot help; retrying a dropped request can.
          onRetry={
            missing || removed
              ? undefined
              : () => {
                  void batchQuery.refetch();
                  if (batchQuery.isSuccess) void recQuery.refetch();
                }
          }
        />
        <Link
          to="/stock"
          className="text-center text-[0.8125rem] font-medium text-brand underline decoration-rule-strong underline-offset-[5px]"
        >
          Back to Stock
        </Link>
      </section>
    );
  }

  const batch = batchQuery.data;
  const rec = recQuery.data;
  const severeOnly = rec.options.every((option) => !option.allowed || option.strategy === "compost");
  const others = rec.options.filter((option) => option.strategy !== rec.top.strategy);
  const nominalPrice = Number(rec.assumptions_used["normal_price_rwf_per_kg"] ?? 1000);
  const currentProcessorPrice = Number(rec.assumptions_used["processor_price_rwf_per_kg"] ?? nominalPrice);
  const adjusted = processorPrice !== null || boost !== 1;

  /* ── recorded: the success screen ────────────────────────────────────────── */
  if (done) {
    return (
      <section className="mx-auto flex max-w-[34rem] flex-col items-start gap-5 py-6 md:py-12">
        <span
          className="flex h-14 w-14 items-center justify-center rounded-full border border-brand/30 bg-brand-tint text-brand"
          aria-hidden="true"
        >
          <Icon name="check" size={26} strokeWidth={2.4} />
        </span>

        <div className="flex flex-col gap-1.5">
          <h1 className="font-display text-[1.75rem] leading-tight -tracking-[0.02em] font-semibold text-ink">
            Marked as handled
          </h1>
          <p className="max-w-[42ch] text-[0.9375rem] leading-relaxed text-ink-2">
            {done.label ?? done.strategy}. Expected to recover{" "}
            <Figure size="base" tone="brand">
              {money(done.net_value)}
            </Figure>
            .
          </p>
        </div>

        {/* Recorded is not verified. */}
        {done.sale_price_rwf_per_kg ? (
          <p className="text-[0.8125rem] text-ink-2">
            Valued at {money(done.sale_price_rwf_per_kg)}/kg. That price is kept with the
            record, even if you change the batch's price later.
          </p>
        ) : null}

        <Note tone="caution">
          This is expected value, not a confirmed sale. Nothing in the app records what
          the buyer actually paid.
        </Note>

        <div className="flex w-full flex-col gap-2 border-t border-rule pt-4 sm:flex-row">
          <Link
            to="/stock"
            className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-sm border border-brand bg-brand px-5 text-[0.9375rem] font-medium text-on-brand transition-colors hover:bg-brand-bright"
          >
            Back to Stock
          </Link>
          <Button variant="secondary" size="lg" onClick={() => navigate("/impact")} className="flex-1">
            See this session's impact
          </Button>
        </div>
      </section>
    );
  }

  /* ── the decision ────────────────────────────────────────────────────────── */
  return (
    <section aria-labelledby="rec-heading" className="flex flex-col gap-6">
      {/* ── header: what batch, on what basis ─────────────────────────────── */}
      <header className="flex flex-col gap-3 border-b border-rule pb-4">
        <Link
          to="/stock"
          className="inline-flex min-h-11 w-fit items-center gap-1.5 text-[0.8125rem] font-medium text-ink-2 underline decoration-rule-strong underline-offset-[5px] transition-colors hover:text-brand"
        >
          <Icon name="arrow-left" size={15} />
          Stock
        </Link>

        {/*
          The batch's own photograph, on the screen where the vendor decides what to do
          with it. It was never rendered here, so a vendor comparing "this crate" had
          only the weight to go on.
        */}
        {batch.has_photo ? (
          <BatchPhoto
            batchId={batch.batch_id}
            alt={`The batch of ${kg(batch.qty_kg)} you photographed`}
            size="preview"
          />
        ) : null}

        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <h1
              id="rec-heading"
              className="font-display text-[1.625rem] leading-tight -tracking-[0.02em] font-semibold text-ink md:text-[1.875rem]"
            >
              {kg(batch.qty_kg)} of tomatoes
            </h1>
            {batch.confirmed_stage ? <ConditionStamp stage={batch.confirmed_stage} /> : null}
            {batch.mold_flag ? <Tag tone="caution">Mold</Tag> : null}
          </div>

          <TextAction
            icon="sliders"
            onClick={() => {
              setCorrection({
                qty: String(batch.qty_kg),
                stage: (batch.confirmed_stage ?? "fresh") as Stage,
                price: String(batch.effective_sale_price_rwf_per_kg ?? ""),
              });
              setCorrectError(null);
            }}
          >
            Correct this batch
          </TextAction>
        </div>

        {/*
          The condition this recommendation is built on, and where it came from.
          `ConditionNote` renders the full provenance sentence and appends the
          "photo check was unsure" warning when the estimate was flagged — a
          shortened line here would have dropped the one signal that says the
          model's opinion was itself weak.
        */}
        <ConditionNote batch={batch} />
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_19rem] lg:gap-8">
        {/* ── left: the decision and its alternatives ──────────────────────── */}
        <div className="flex flex-col gap-6">
          {/*
            The recommendation is the page, and it now answers the vendor's own
            question in their words -- "your best option" -- before it shows any of
            the engine's working. It is not a coloured banner: it begins the reading
            order, set in the largest type on the screen, with the figure under it
            and the reason under that.
          */}
          <section
            aria-labelledby="top-heading"
            className="border-l-2 border-brand pl-4 md:pl-5"
          >
            <p id="top-heading" className="eyebrow flex items-center gap-1.5 text-brand">
              <Icon name={STRATEGY_GLYPH[rec.top.strategy]} size={13} />
              Your best option
            </p>

            <p className="text-xl mt-1.5 font-display leading-tight -tracking-[0.01em] font-semibold text-ink">
              {rec.top.label}
            </p>

            <div className="mt-4 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
              <Figure size="xl" tone="brand">
                {money(rec.top.net_value)}
              </Figure>
              <span className="text-[0.8125rem] text-ink-3">
                {valueLabel(rec.top.strategy)} for {kg(batch.qty_kg)}
              </span>
            </div>

            {/*
              The safety callout, when nothing may be sold as food or feed.

              It used to sit below the engine's explanation, which opens with the
              same sentence, so the vendor read "Not suitable for food or feed" twice
              in a row. Here it is the first thing after the money, and the
              explanation loses only that duplicated opening -- the engine's reasoning
              and its disposal figure are still shown in full.
            */}
            {severeOnly ? (
              <div className="mt-3.5 flex items-start gap-2.5 rounded-xs border border-brick/35 bg-brick-tint/60 px-3.5 py-3">
                <Icon name="alert" size={16} className="mt-[2px] shrink-0 text-brick-ink" />
                <p className="text-[0.875rem] font-semibold text-ink">
                  Not suitable for food or feed.
                </p>
              </div>
            ) : null}

            <p className="mt-3 max-w-[54ch] text-[0.9375rem] leading-relaxed text-ink-2">
              {localizeRwf(withoutDuplicatedSafety(rec.explanation, severeOnly), money)}
            </p>

            {adjusted ? (
              <p className="mt-3 text-[0.75rem] leading-snug text-amber-ink">
                At your changed assumptions, further down.
              </p>
            ) : null}
          </section>

          {actError ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xs border border-brick/40 bg-brick-tint px-3.5 py-3"
            >
              <Icon name="alert" size={16} className="mt-[2px] shrink-0 text-brick-ink" />
              <p className="text-[0.8125rem] leading-relaxed font-medium text-brick-ink">{actError}</p>
            </div>
          ) : null}

          {/*
            The second question a vendor asks: what happens if I do nothing today?
            It used to sit in a side rail, below the fold on a phone. It belongs in
            the reading order, between "what should I do" and "what else could I do".
          */}
          <div className="border-t border-rule pt-4">
            <WaitingCost
              today={rec.cost_of_waiting.today}
              wait1d={rec.cost_of_waiting.wait_1d}
              wait2d={rec.cost_of_waiting.wait_2d}
              tomorrowChange={
                rec.cost_of_waiting.best_strategy &&
                rec.cost_of_waiting.best_strategy.wait_1d !== rec.top.strategy
                  ? optionLabel(rec.options, rec.cost_of_waiting.best_strategy.wait_1d).toLowerCase()
                  : null
              }
            />
          </div>

          {/* ── other options, each with what it would bring ──────────────── */}
          {others.length > 0 ? (
            <section aria-labelledby="others-heading" className="flex flex-col gap-1">
              <SectionHead id="others-heading">Other options</SectionHead>
              <ul className="divide-y divide-rule">
                {others.map((option) => (
                  <OptionRow
                    key={option.strategy}
                    option={option}
                    topValue={rec.top.net_value}
                    onChoose={
                      option.allowed
                        ? () => {
                            setActError(null);
                            setPendingChoice({
                              strategy: option.strategy,
                              label: option.label,
                              value: option.net_value,
                            });
                          }
                        : undefined
                    }
                  />
                ))}
              </ul>
            </section>
          ) : null}

          {/*
            The one thing to do next. It used to be a button tucked under the
            headline; now it is its own named step, with a sentence saying what the
            action means at the stall (sell at your price, take it to the
            processor, and so on) before the button that records it.
          */}
          <section aria-labelledby="next-heading" className="flex flex-col gap-3 border-t border-rule pt-4">
            <SectionHead id="next-heading">Your next step</SectionHead>
            <p className="text-[0.9375rem] leading-relaxed text-ink-2">
              {nextStep(rec.top.strategy, rec.sale_price?.per_kg, money)}
            </p>
            <Button
              variant="primary"
              size="lg"
              iconAfter="arrow-right"
              onClick={() => {
                setActError(null);
                setPendingChoice({
                  strategy: rec.top.strategy,
                  label: rec.top.label,
                  value: rec.top.net_value,
                });
              }}
            >
              Do this
            </Button>
            <p className="text-[0.75rem] leading-relaxed text-ink-3">
              This records the action and what it is expected to bring. It does not record a sale.
            </p>
          </section>

          {/*
            The engine's working, kept but folded away.

            The breakeven, the what-if sliders and the assumption table are all
            real, and a vendor who wants to check the arithmetic should be able to.
            None of them is needed to answer "what should I do", so they live behind
            one expandable instead of in the reading order.
          */}
          <details className="group border-t border-rule pt-3">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-[0.8125rem] font-medium text-ink-2">
              {/*
                The label is wrapped in a span on purpose. As a bare text node it became
                an anonymous flex item, which `justify-between` beside a `shrink-0`
                chevron squeezed into a ~100px column, so "How this was worked out"
                wrapped onto three lines on a phone.
              */}
              <span className="min-w-0">How this was worked out</span>
              <Icon
                name="chevron-down"
                size={15}
                className="shrink-0 text-ink-3 transition-transform group-open:rotate-180"
              />
            </summary>

            <div className="flex flex-col gap-4 pt-3">
              {rec.breakeven ? (
                <Note tone="brand">
                  <span className="not-italic">
                    <span className="mr-1.5 font-sans text-[0.75rem] font-semibold tracking-[0.04em] uppercase text-ink-3">
                      The point where it flips
                    </span>
                    {localizeRwf(rec.breakeven.sentence, money)}
                  </span>
                </Note>
              ) : null}

              {/*
                The what-if controls are *part of the decision*, not a display detail:
                the screen refetches the recommendation at the values chosen here and
                sends them with the action. They sit inside a labelled group that says
                so, rather than looking like a settings panel.
              */}
              {!severeOnly ? (
                <section
                  aria-labelledby="whatif-heading"
                  className="flex flex-col gap-4 rounded-sm border border-rule bg-surface px-4 py-3.5"
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <h2 id="whatif-heading" className="eyebrow text-ink-2">
                      What if the numbers change?
                    </h2>
                    {adjusted ? (
                      <button
                        type="button"
                        onClick={() => {
                          setProcessorPrice(null);
                          setBoost(1);
                        }}
                        className="text-[0.75rem] font-medium text-brand underline decoration-rule-strong underline-offset-4 hover:decoration-brand"
                      >
                        Reset
                      </button>
                    ) : null}
                  </div>

                  <label className="flex flex-col gap-2">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="text-[0.8125rem] text-ink-2">Processor price per kg</span>
                      <span className="tabular text-[0.875rem] font-semibold text-ink">
                        {money(processorPrice ?? currentProcessorPrice)}/kg
                      </span>
                    </span>
                    <input
                      type="range"
                      min={100}
                      max={1500}
                      step={10}
                      value={processorPrice ?? currentProcessorPrice}
                      onChange={(event) => setProcessorPrice(Number(event.target.value))}
                      aria-label="Processor price in RWF per kilogram"
                      className="w-full accent-brand"
                    />
                    <span className="flex justify-between text-[0.6875rem] text-ink-3 tabular">
                      <span>100</span>
                      <span>1 500</span>
                    </span>
                  </label>

                  <label className="flex flex-col gap-2">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="text-[0.8125rem] text-ink-2">How easily discounts sell</span>
                      <span className="tabular text-[0.875rem] font-semibold text-ink">
                        {boost.toFixed(2)}×
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0.5}
                      max={1.5}
                      step={0.05}
                      value={boost}
                      onChange={(event) => setBoost(Number(event.target.value))}
                      aria-label="Multiplier on how easily discounted produce sells"
                      className="w-full accent-brand"
                    />
                    <span className="flex justify-between text-[0.6875rem] text-ink-3 tabular">
                      <span>0.50×</span>
                      <span>1.50×</span>
                    </span>
                  </label>

                  <p className="text-[0.75rem] leading-relaxed text-ink-3">
                    The recommendation above is recalculated at these values, and they are
                    recorded with the action so the ledger keeps the figure you saw.
                  </p>
                </section>
              ) : null}
            </div>
          </details>
        </div>

        {/* ── right: the supporting figures, as a rail ─────────────────────── */}
        <aside className="flex flex-col gap-5 lg:sticky lg:top-24">
          <section aria-labelledby="basis-heading" className="flex flex-col gap-2">
            <SectionHead id="basis-heading">This batch</SectionHead>
            <dl className="flex flex-col gap-1.5 text-[0.8125rem]">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-ink-3">Weight</dt>
                <dd className="tabular font-medium text-ink">{kg(batch.qty_kg)}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-ink-3">Condition</dt>
                <dd className="font-medium text-ink">
                  {batch.confirmed_stage ? STAGE_TEXT[batch.confirmed_stage] : "—"}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-ink-3">Your price</dt>
                <dd className="tabular font-medium text-ink">
                  {rec.sale_price ? `${money(rec.sale_price.per_kg)}/kg` : "—"}
                  {rec.sale_price?.source === "example" ? (
                    <span className="ml-1.5 font-sans text-[0.6875rem] font-normal text-amber-ink">
                      example price
                    </span>
                  ) : rec.sale_price?.source === "vendor_default" ? (
                    <span className="ml-1.5 font-sans text-[0.6875rem] font-normal text-ink-3">
                      your saved price
                    </span>
                  ) : null}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-ink-3">Days in stock</dt>
                <dd className="tabular font-medium text-ink">{batch.days_since_scan}</dd>
              </div>
            </dl>
            <p className="text-[0.75rem] leading-relaxed text-ink-3">
              The engine answers for the condition you confirmed. It is not told what
              the photo check estimated.
            </p>
          </section>

          <div className="flex flex-col gap-2 border-t border-rule pt-3">
            <TextAction icon="info" onClick={() => setSheetOpen(true)}>
              Assumptions used
            </TextAction>
            <p className="text-[0.75rem] leading-relaxed text-ink-3">
              The retail figures use your selling price. The processor and feed prices are
              configured examples, and the alternative options are estimates, not offers.
            </p>
          </div>
        </aside>
      </div>

      {/* ── assumptions sheet ──────────────────────────────────────────────── */}
      <Dialog
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Assumptions used"
        description="Every estimate below is a stated assumption, not a measurement."
        ariaLabel="Assumptions used"
      >
        <dl className="flex flex-col">
          {Object.entries(rec.assumptions_used).map(([key, value]) => (
            <div
              key={key}
              className="flex items-baseline justify-between gap-4 border-b border-rule py-2 last:border-0"
            >
              <dt className="text-[0.8125rem] text-ink-2">{key.replaceAll("_", " ")}</dt>
              <dd className="tabular shrink-0 text-[0.875rem] font-medium text-ink">
                {String(value)}
              </dd>
            </div>
          ))}
        </dl>
      </Dialog>

      {/* ── correction sheet ───────────────────────────────────────────────── */}
      <Dialog
        open={correction !== null}
        onClose={() => {
          setCorrection(null);
          setCorrectError(null);
        }}
        title="Correct this batch"
        ariaLabel="Correct batch"
        dismissible={!correct.isPending}
        description="The photo check's estimate stays as it was recorded. Your correction is saved beside it, with the value it replaced."
        footer={
          <div className="flex flex-col gap-2 pb-1">
            <Button
              variant="primary"
              size="lg"
              full
              loading={correct.isPending}
              disabled={correction === null || !correctionValid(correction)}
              onClick={() => {
                if (!correction) return;
                correct.mutate({
                  qty_kg: Number(correction.qty.replace(",", ".")),
                  confirmed_stage: correction.stage,
                  sale_price_rwf_per_kg: Number(correction.price.replace(",", ".")),
                });
              }}
            >
              {correct.isPending ? "Saving…" : "Save correction"}
            </Button>
            <Button
              variant="quiet"
              size="md"
              full
              disabled={correct.isPending}
              onClick={() => {
                setCorrection(null);
                setCorrectError(null);
              }}
            >
              Cancel
            </Button>
          </div>
        }
      >
        {correction ? (
          <div className="flex flex-col gap-4 pb-1">
            <Field
              label="Weight"
              htmlFor="correct-qty"
              suffix={<Unit>kg</Unit>}
              error={
                correction.qty.trim() !== "" && !correctionValid(correction)
                  ? "Enter a weight between 0.5 and 10 000 kg."
                  : undefined
              }
            >
              <Input
                id="correct-qty"
                type="number"
                inputMode="decimal"
                min={0.5}
                max={10000}
                step="0.5"
                value={correction.qty}
                onChange={(event) => setCorrection({ ...correction, qty: event.target.value })}
                aria-label="Corrected weight in kilograms"
                className="figure pr-9 text-[1.125rem]"
              />
            </Field>

            <Field
              label="Your price per kg"
              htmlFor="correct-price"
              suffix={<Unit>RWF</Unit>}
              hint="Changing this changes what the recommendation is worth, and is saved with the batch."
              error={
                correction.price.trim() !== "" && !correctionValid(correction)
                  ? "Enter a price above 0."
                  : undefined
              }
            >
              <Input
                id="correct-price"
                type="number"
                inputMode="decimal"
                min={1}
                max={1000000}
                step="1"
                value={correction.price}
                onChange={(event) => setCorrection({ ...correction, price: event.target.value })}
                aria-label="Corrected selling price per kilogram"
                className="figure pr-11 text-[1.0625rem]"
              />
            </Field>

            <div role="group" aria-labelledby="correct-stage" className="flex flex-col gap-2">
              <span id="correct-stage" className="eyebrow text-ink-3">
                Condition
              </span>
              <div className="flex flex-wrap gap-1.5">
                {(["fresh", "deteriorating", "severe"] as Stage[]).map((stage) => (
                  <Choice
                    key={stage}
                    pressed={correction.stage === stage}
                    onClick={() => setCorrection({ ...correction, stage })}
                  >
                    {STAGE_TEXT[stage]}
                  </Choice>
                ))}
              </div>
            </div>

            {correctError ? (
              <p role="alert" className="text-[0.8125rem] font-medium text-brick-ink">
                {correctError}
              </p>
            ) : null}
          </div>
        ) : null}
      </Dialog>

      {/* ── the confirmation: what will be recorded, before it is ──────────── */}
      <Dialog
        open={pendingChoice !== null}
        onClose={() => setPendingChoice(null)}
        title="Confirm"
        ariaLabel="Confirm"
        dismissible={!act.isPending}
        description={pendingChoice ? `${pendingChoice.label}?` : undefined}
        footer={
          <div className="flex flex-col gap-2 pb-1">
            <Button
              variant="primary"
              size="lg"
              full
              loading={act.isPending}
              onClick={() => {
                // `disabled` alone does not stop a second click that lands before
                // React re-renders. The ref closes that window synchronously.
                if (submitting.current) return;
                if (!pendingChoice) return;
                act.mutate({ strategy: pendingChoice.strategy, expectedValue: pendingChoice.value });
              }}
            >
              {act.isPending ? "Recording…" : "Confirm"}
            </Button>
            <Button
              variant="quiet"
              size="md"
              full
              disabled={act.isPending}
              onClick={() => setPendingChoice(null)}
            >
              Cancel
            </Button>
          </div>
        }
      >
        {pendingChoice ? (
          <div className="flex flex-col gap-3">
            {/* What is being recorded: the option, the batch, the money. */}
            <dl className="flex flex-col divide-y divide-rule">
              <div className="flex items-baseline justify-between gap-4 py-2">
                <dt className="text-[0.8125rem] text-ink-3">Batch</dt>
                <dd className="tabular font-medium text-ink">{kg(batch.qty_kg)} of tomatoes</dd>
              </div>
              {rec.sale_price ? (
                <div className="flex items-baseline justify-between gap-4 py-2">
                  <dt className="text-[0.8125rem] text-ink-3">At your price</dt>
                  <dd className="tabular font-medium text-ink">{money(rec.sale_price.per_kg)}/kg</dd>
                </div>
              ) : null}
              <div className="flex items-baseline justify-between gap-4 py-2">
                <dt className="text-[0.8125rem] text-ink-3">Expected to recover</dt>
                <dd>
                  <Figure size="base" tone="brand">
                    {money(pendingChoice.value)}
                  </Figure>
                </dd>
              </div>
              {adjusted ? (
                <div className="flex items-start justify-between gap-4 py-2">
                  <dt className="text-[0.8125rem] text-ink-3">At your changed assumptions</dt>
                  <dd className="text-right text-[0.75rem] leading-snug text-amber-ink">
                    {processorPrice !== null ? `processor ${money(processorPrice)}/kg` : null}
                    {processorPrice !== null && boost !== 1 ? ", " : null}
                    {boost !== 1 ? `discount effect ${boost.toFixed(2)}×` : null}
                  </dd>
                </div>
              ) : null}
            </dl>

            <p className="text-[0.75rem] leading-relaxed text-ink-3">
              This records the action and its expected value. It does not record a sale.
            </p>
          </div>
        ) : null}
      </Dialog>
    </section>
  );
}
