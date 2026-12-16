import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router";
import { ApiError, apiDelete, apiGet, apiPatch, apiPost } from "../../api/client";
import type { Act, Batch, Recommendation, Stage, Strategy } from "../../api/types";
import { BatchPhoto } from "../../components/BatchPhoto";
import { ConditionNote } from "../../components/ConditionNote";
import { OptionRow, WaitingCost } from "../../components/OptionCard";
import { Button } from "../../design/Button";
import { ConditionStamp, STAGE_TEXT } from "../../design/ConditionStamp";
import { Dialog } from "../../design/Dialog";
import { ErrorState, Loading, Tag } from "../../design/Feedback";
import { Choice, Field, Input } from "../../design/Field";
import { Icon, type IconName } from "../../design/Icon";
import { Figure, Unit } from "../../design/Type";
import { useMoney } from "../../lib/currency";
import { kg, localizeRwf } from "../../lib/format";

/** The API's own weight bounds, mirrored from BatchUpdateIn (gt 0, le 10 000). */
function correctionValid(correction: { qty: string; price: string }): boolean {
  const value = Number(correction.qty.replace(",", "."));
  if (!Number.isFinite(value) || value <= 0 || value > 10000) return false;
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
 * What the recommended figure *is*, in the vendor's words. Compost is a saved
 * disposal fee, not money coming in, so it is not called revenue.
 */
function valueLabel(strategy: Strategy): string {
  if (strategy === "compost") return "Saved in disposal fees";
  if (strategy === "processor" || strategy === "feed") return "Expected back after transport";
  return "Expected revenue";
}

function optionLabel(options: { strategy: Strategy; label: string }[], strategy: Strategy): string {
  return options.find((option) => option.strategy === strategy)?.label ?? "a discount";
}

function withoutDuplicatedSafety(explanation: string, severeOnly: boolean): string {
  const opener = "Not suitable for food or feed. ";
  if (severeOnly && explanation.startsWith(opener)) return explanation.slice(opener.length);
  return explanation;
}

/**
 * One sentence saying what the vendor would actually do to earn the best option.
 * A discounted price is the vendor's own price less the percentage, formatted in
 * the currency they are reading.
 */
function nextStep(
  strategy: Strategy,
  price: number | null | undefined,
  money: (value: number | null | undefined) => string,
): string {
  const withDiscount = (percent: number) => {
    if (price === null || price === undefined) return "the discounted price";
    return `${money(Math.round(price * (1 - percent / 100)))}/kg`;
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
      return "Take this batch to the processor. They inspect it at pickup and pay their price per kg.";
    case "feed":
      return "Take this batch to the animal-feed buyer. They pay a flat price per kg.";
    case "compost":
      return "Compost this batch. It is not suitable for food or feed, and composting avoids the disposal fee.";
  }
}

export function RecommendationPage() {
  const money = useMoney();
  const { batchId = "" } = useParams();
  const [processorPrice, setProcessorPrice] = useState<number | null>(null);
  const [boost, setBoost] = useState(1);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [pendingChoice, setPendingChoice] = useState<{ strategy: Strategy; label: string; value: number } | null>(
    null,
  );
  const [correction, setCorrection] = useState<{ qty: string; stage: Stage; price: string } | null>(null);
  const [correctError, setCorrectError] = useState<string | null>(null);
  const [actError, setActError] = useState<string | null>(null);
  const [done, setDone] = useState<Act | null>(null);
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

  const remove = useMutation({
    mutationFn: async () => {
      await apiDelete(`/batches/${batchId}`);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["batches"] }),
        queryClient.invalidateQueries({ queryKey: ["impact"] }),
      ]);
      navigate("/stock");
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === "batch_removed") {
        setRemoveError("This batch was already removed.");
        return;
      }
      if (err instanceof ApiError && err.code === "batch_not_found") {
        setRemoveError("This batch no longer exists. Reload the list.");
        return;
      }
      setRemoveError("Couldn't remove this batch. Check your connection and try again.");
    },
  });

  const batchFailed = batchQuery.isError || (batchQuery.isSuccess && !batchQuery.data);
  const waiting = batchQuery.isPending || (!batchFailed && recQuery.isPending);

  if (waiting) {
    return (
      <section className="mx-auto flex w-full max-w-[64rem] flex-col gap-6" aria-busy="true">
        <Link
          to="/stock"
          className="inline-flex min-h-11 w-fit items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-ink-2 hover:text-tomato-ink"
        >
          <Icon name="arrow-left" size={15} strokeWidth={2} />
          Stock
        </Link>
        <Loading label="Loading the decision">
          <div className="flex flex-col gap-3 border-y border-rule py-8">
            <span className="block h-3 w-24 animate-pulse bg-sunk" />
            <span className="block h-12 w-2/3 animate-pulse bg-sunk" />
            <span className="block h-20 w-48 animate-pulse bg-sunk" />
          </div>
        </Loading>
      </section>
    );
  }

  if (batchFailed || recQuery.isError || !batchQuery.data || !recQuery.data) {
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
      <section className="mx-auto flex w-full max-w-[64rem] flex-col gap-5">
        <Link
          to="/stock"
          className="inline-flex min-h-11 w-fit items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-ink-2 hover:text-tomato-ink"
        >
          <Icon name="arrow-left" size={15} strokeWidth={2} />
          Stock
        </Link>
        <ErrorState
          title={offline ? "The server did not answer" : "This batch cannot be opened"}
          message={message}
          onRetry={
            missing || removed
              ? undefined
              : () => {
                  void batchQuery.refetch();
                  if (batchQuery.isSuccess) void recQuery.refetch();
                }
          }
        />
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

  if (done) {
    return (
      <section className="mx-auto flex w-full max-w-[42rem] flex-col items-start gap-6 py-8 md:py-14">
        <span
          aria-hidden="true"
          className="flex h-16 w-16 items-center justify-center border border-brand bg-brand-tint text-brand"
        >
          <Icon name="check" size={30} strokeWidth={2.4} />
        </span>

        <div className="flex flex-col gap-2 border-b-2 border-ink pb-5">
          <p className="eyebrow text-tomato-ink">Recorded</p>
          <h1 className="font-display text-[2.75rem] leading-[0.95] font-medium text-ink sm:text-[3.5rem]">
            Marked as handled
          </h1>
          <p className="max-w-[42ch] text-[1rem] leading-relaxed text-ink-2">
            {done.label ?? done.strategy}. Expected to recover{" "}
            <Figure size="base" tone="brand">
              {money(done.net_value)}
            </Figure>
            .
          </p>
        </div>

        {done.sale_price_rwf_per_kg ? (
          <p className="text-[0.8125rem] text-ink-2">
            Valued at {money(done.sale_price_rwf_per_kg)}/kg. That price is kept with the record.
          </p>
        ) : null}

        <div className="border-l-2 border-rule-strong bg-sunk/60 px-4 py-3 text-[0.8125rem] leading-relaxed text-ink-2">
          This is expected value, not a confirmed sale. Nothing in the app records what the buyer
          actually paid.
        </div>

        <div className="flex w-full flex-col gap-2 pt-1 sm:flex-row">
          <Link
            to="/stock"
            className="inline-flex min-h-14 flex-1 items-center justify-center gap-2 border border-brand bg-brand px-5 text-[0.8125rem] font-semibold uppercase tracking-[0.06em] text-on-brand transition-colors hover:bg-brand-bright"
          >
            Back to Stock
          </Link>
          <Link
            to="/scan"
            className="inline-flex min-h-14 flex-1 items-center justify-center gap-2 border border-ink px-5 text-[0.8125rem] font-semibold uppercase tracking-[0.06em] text-ink transition-colors hover:bg-sunk"
          >
            Scan another
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby="rec-heading" className="mx-auto flex w-full max-w-[68rem] flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <Link
          to="/stock"
          className="inline-flex min-h-11 w-fit items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-ink-2 transition-colors hover:text-tomato-ink"
        >
          <Icon name="arrow-left" size={15} strokeWidth={2} />
          Stock
        </Link>
        <button
          type="button"
          onClick={() => setActionsOpen(true)}
          aria-label="Batch actions"
          className="inline-flex h-11 w-11 items-center justify-center border border-rule-strong text-ink-2 transition-colors hover:border-ink hover:text-ink"
        >
          <Icon name="more" size={19} strokeWidth={2} />
        </button>
      </div>

      {/* ── the crate ─────────────────────────────────────────────────────── */}
      <header className="border-b-2 border-ink pb-5">
        {batch.has_photo ? (
          <figure className="-mx-4 mb-5 overflow-hidden border-y border-rule bg-sunk sm:mx-0 sm:border">
            <BatchPhoto
              batchId={batch.batch_id}
              alt={`The batch of ${kg(batch.qty_kg)} you photographed`}
              size="plate"
            />
          </figure>
        ) : null}
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="eyebrow text-tomato-ink">The decision</p>
            {batch.confirmed_stage ? <ConditionStamp stage={batch.confirmed_stage} /> : null}
            {batch.mold_flag ? <Tag tone="caution">Mold</Tag> : null}
          </div>
          <h1 id="rec-heading" className="font-display text-[2.5rem] leading-[0.95] font-medium text-ink sm:text-[3.25rem]">
            {kg(batch.qty_kg)} of tomatoes
          </h1>
          <ConditionNote batch={batch} />
          <div className="mt-1 flex flex-wrap gap-x-6 gap-y-2 border-t border-rule pt-2.5 text-[0.8125rem]">
            <span className="flex items-baseline gap-1.5">
              <span className="text-ink-3">Price</span>
              <span className="font-semibold text-ink">
                {rec.sale_price ? `${money(rec.sale_price.per_kg)}/kg` : "—"}
                {rec.sale_price?.source === "example" ? (
                  <span className="ml-1 text-[0.6875rem] font-medium text-amber-ink">example</span>
                ) : rec.sale_price?.source === "vendor_default" ? (
                  <span className="ml-1 text-[0.6875rem] font-medium text-ink-3">saved</span>
                ) : null}
              </span>
            </span>
            <span className="flex items-baseline gap-1.5">
              <span className="text-ink-3">Days in stock</span>
              <span className="font-semibold text-ink">{batch.days_since_scan}</span>
            </span>
          </div>
        </div>
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.22fr)_minmax(0,0.78fr)] lg:gap-8">
        <div className="flex flex-col gap-6">
          {/* ── the decision ──────────────────────────────────────────────── */}
          <section className="sheet-tomato px-5 py-5 sm:px-6 sm:py-6">
            <p className="flex items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-[0.12em] text-tomato-ink">
              <Icon name={STRATEGY_GLYPH[rec.top.strategy]} size={13} strokeWidth={2.1} />
              Best move
            </p>

            <h2 className="mt-3 font-display text-[2.5rem] leading-[0.95] font-medium text-ink sm:text-[3.25rem]">
              {rec.top.label}
            </h2>
            <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <Figure size="xl" tone="ink">
                {money(rec.top.net_value)}
              </Figure>
              <span className="text-[0.75rem] text-ink-3">{valueLabel(rec.top.strategy).toLowerCase()}</span>
            </div>

            {severeOnly ? (
              <div className="mt-4 flex items-start gap-2.5 border-l-2 border-brick bg-brick-tint/70 px-3.5 py-2.5">
                <Icon name="alert" size={16} strokeWidth={2} className="mt-[2px] shrink-0 text-brick-ink" />
                <p className="text-[0.875rem] font-semibold text-ink">Not suitable for food or feed.</p>
              </div>
            ) : null}

            <p className="mt-4 max-w-[52ch] text-[0.9375rem] leading-relaxed text-ink-2">
              {localizeRwf(nextStep(rec.top.strategy, rec.sale_price?.per_kg, money), money)}
            </p>

            {adjusted ? (
              <p className="mt-2 text-[0.75rem] leading-snug text-amber-ink">
                Recomputed at your changed assumptions, below.
              </p>
            ) : null}

            {actError ? (
              <div role="alert" className="mt-4 flex items-start gap-2.5 border-l-2 border-brick bg-brick-tint px-3.5 py-2.5">
                <Icon name="alert" size={16} strokeWidth={2} className="mt-[2px] shrink-0 text-brick-ink" />
                <p className="text-[0.8125rem] leading-relaxed font-medium text-brick-ink">{actError}</p>
              </div>
            ) : null}

            <div className="mt-5 flex flex-col gap-2 border-t border-rule pt-4">
              <Button
                variant="primary"
                size="lg"
                full
                iconAfter="arrow-right"
                onClick={() => {
                  setActError(null);
                  setPendingChoice({ strategy: rec.top.strategy, label: rec.top.label, value: rec.top.net_value });
                }}
              >
                Do this
              </Button>
              <p className="text-center text-[0.6875rem] uppercase tracking-[0.08em] text-ink-3">
                Records the action. Not a sale.
              </p>
            </div>
          </section>

          {/* ── the working ───────────────────────────────────────────────── */}
          <details className="group border-y border-rule bg-surface px-5 py-4 sm:px-6">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3">
              <span className="text-[0.875rem] font-semibold text-ink">How this was worked out</span>
              <Icon
                name="chevron-down"
                size={17}
                strokeWidth={2}
                className="shrink-0 text-ink-3 transition-transform group-open:rotate-180"
              />
            </summary>

            <div className="flex flex-col gap-5 pt-4">
              <p className="text-[0.9375rem] leading-relaxed text-ink-2">
                {localizeRwf(withoutDuplicatedSafety(rec.explanation, severeOnly), money)}
              </p>

              {rec.breakeven ? (
                <div className="border-l-2 border-brand bg-brand-tint/50 px-3.5 py-3 text-[0.8125rem] leading-relaxed text-ink-2">
                  <span className="mr-1.5 text-[0.6875rem] font-semibold uppercase tracking-[0.1em] text-ink-3">
                    Where it flips
                  </span>
                  {localizeRwf(rec.breakeven.sentence, money)}
                </div>
              ) : null}

              {!severeOnly ? (
                <section aria-labelledby="whatif-heading" className="flex flex-col gap-4">
                  <div className="flex items-baseline justify-between gap-3">
                    <h2 id="whatif-heading" className="text-[0.875rem] font-semibold text-ink">
                      What if the numbers change?
                    </h2>
                    {adjusted ? (
                      <button
                        type="button"
                        onClick={() => {
                          setProcessorPrice(null);
                          setBoost(1);
                        }}
                        className="text-[0.6875rem] font-semibold uppercase tracking-[0.07em] text-tomato-ink underline decoration-tomato/30 underline-offset-4"
                      >
                        Reset
                      </button>
                    ) : null}
                  </div>

                  <label className="flex flex-col gap-2">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="text-[0.8125rem] text-ink-2">Processor price per kg</span>
                      <span className="figure tabular text-[1.125rem] text-ink">{money(processorPrice ?? currentProcessorPrice)}/kg</span>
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
                      <span className="figure tabular text-[1.125rem] text-ink">{boost.toFixed(2)}×</span>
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
                    The recommendation is recalculated at these values and recorded with the action.
                  </p>
                </section>
              ) : null}

              <div className="border-t border-rule pt-3">
                <details className="group/assumptions">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2">
                    <span className="text-[0.8125rem] font-semibold text-ink">Assumptions used</span>
                    <Icon
                      name="chevron-down"
                      size={15}
                      strokeWidth={2}
                      className="text-ink-3 transition-transform group-open/assumptions:rotate-180"
                    />
                  </summary>
                  <dl className="mt-1 flex flex-col border-t border-rule">
                    {Object.entries(rec.assumptions_used).map(([key, value]) => (
                      <div
                        key={key}
                        className="flex items-baseline justify-between gap-4 border-b border-rule py-2 last:border-0"
                      >
                        <dt className="text-[0.75rem] text-ink-2">{key.replaceAll("_", " ")}</dt>
                        <dd className="tabular shrink-0 text-[0.8125rem] font-semibold text-ink">{String(value)}</dd>
                      </div>
                    ))}
                  </dl>
                </details>
                <p className="mt-1 text-[0.75rem] leading-relaxed text-ink-3">
                  Retail uses your selling price. Processor and feed prices are configured examples, not
                  offers.
                </p>
              </div>
            </div>
          </details>
        </div>

        <aside className="flex flex-col gap-6">
          {/* ── what waiting costs ──────────────────────────────────────────── */}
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

          {others.length > 0 ? (
            <details className="group border-y border-rule bg-surface px-5 py-4">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3">
                <span className="text-[0.875rem] font-semibold text-ink">Other ways to sell</span>
                <Icon
                  name="chevron-down"
                  size={17}
                  strokeWidth={2}
                  className="shrink-0 text-ink-3 transition-transform group-open:rotate-180"
                />
              </summary>
              <ul className="mt-2 divide-y divide-rule">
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
            </details>
          ) : null}
        </aside>
      </div>

      {/* ── batch actions ──────────────────────────────────────────────────── */}
      <Dialog
        open={actionsOpen}
        onClose={() => setActionsOpen(false)}
        title="Batch actions"
        ariaLabel="Batch actions"
      >
        <div className="flex flex-col divide-y divide-rule pb-2">
          <button
            type="button"
            onClick={() => {
              setActionsOpen(false);
              setCorrection({
                qty: String(batch.qty_kg),
                stage: (batch.confirmed_stage ?? "fresh") as Stage,
                price: String(batch.effective_sale_price_rwf_per_kg ?? ""),
              });
              setCorrectError(null);
            }}
            className="flex items-center gap-3 py-3.5 text-left"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center border border-rule-strong bg-sunk text-ink-2">
              <Icon name="sliders" size={18} strokeWidth={2} />
            </span>
            <span className="min-w-0">
              <span className="block text-[0.9375rem] font-semibold text-ink">Correct this batch</span>
              <span className="block text-[0.75rem] text-ink-3">Change its weight, price or condition</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActionsOpen(false);
              setRemoveError(null);
              setRemoving(true);
            }}
            className="flex items-center gap-3 py-3.5 text-left"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center border border-brick/30 bg-brick-tint text-brick-ink">
              <Icon name="trash" size={18} strokeWidth={2} />
            </span>
            <span className="min-w-0">
              <span className="block text-[0.9375rem] font-semibold text-brick-ink">Remove this batch</span>
              <span className="block text-[0.75rem] text-ink-3">Its history stays on record</span>
            </span>
          </button>
        </div>
      </Dialog>

      {/* ── remove confirmation ────────────────────────────────────────────── */}
      <Dialog
        open={removing}
        onClose={() => {
          setRemoving(false);
          setRemoveError(null);
        }}
        title="Remove this batch?"
        ariaLabel="Remove batch"
        dismissible={!remove.isPending}
        description={
          <>
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Figure size="sm" tone="ink">
                {kg(batch.qty_kg)}
              </Figure>
              <span className="text-ink-3">of tomatoes,</span>
              {batch.confirmed_stage ? (
                <ConditionStamp stage={batch.confirmed_stage} size="sm" />
              ) : (
                <span>unknown condition</span>
              )}
            </span>
            {batch.is_demo ? (
              <span className="mt-1.5 block">This is starter stock, not a batch you added.</span>
            ) : null}
          </>
        }
        footer={
          <div className="flex flex-col gap-2 pb-1">
            {removeError ? (
              <p role="alert" className="text-[0.8125rem] font-medium text-brick-ink">
                {removeError}
              </p>
            ) : null}
            <div className="flex gap-2">
              <Button
                variant="secondary"
                size="lg"
                full
                disabled={remove.isPending}
                onClick={() => {
                  setRemoving(false);
                  setRemoveError(null);
                }}
              >
                Keep it
              </Button>
              <Button variant="danger" size="lg" full loading={remove.isPending} onClick={() => remove.mutate()}>
                {remove.isPending ? "Removing…" : "Remove batch"}
              </Button>
            </div>
          </div>
        }
      >
        <p className="text-[0.8125rem] leading-relaxed text-ink-2">
          {batch.handled
            ? "Its recorded action leaves the session total. The history of both stays on record."
            : "It stops being listed and stops counting in money at risk. Its history stays on record."}
        </p>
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
                className="figure pr-9"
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
                className="figure pr-11"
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

      {/* ── the confirmation ───────────────────────────────────────────────── */}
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
            <dl className="flex flex-col divide-y divide-rule">
              <div className="flex items-baseline justify-between gap-4 py-2">
                <dt className="text-[0.8125rem] text-ink-3">Batch</dt>
                <dd className="tabular font-semibold text-ink">{kg(batch.qty_kg)} of tomatoes</dd>
              </div>
              {rec.sale_price ? (
                <div className="flex items-baseline justify-between gap-4 py-2">
                  <dt className="text-[0.8125rem] text-ink-3">At your price</dt>
                  <dd className="figure tabular font-semibold text-ink">{money(rec.sale_price.per_kg)}/kg</dd>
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
