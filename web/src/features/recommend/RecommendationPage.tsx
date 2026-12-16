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

  const batchFailed = batchQuery.isError || (batchQuery.isSuccess && !batchQuery.data);
  const waiting = batchQuery.isPending || (!batchFailed && recQuery.isPending);

  if (waiting) {
    return (
      <section className="flex flex-col gap-5" aria-busy="true">
        <Link
          to="/stock"
          className="inline-flex w-fit items-center gap-1.5 text-[0.875rem] font-semibold text-ink-2 hover:text-brand"
        >
          <Icon name="arrow-left" size={16} />
          Stock
        </Link>
        <Loading label="Loading the decision">
          <div className="flex flex-col gap-3">
            <span className="block h-3 w-24 animate-pulse rounded-full bg-sunk" />
            <span className="block h-9 w-2/3 animate-pulse rounded-full bg-sunk" />
            <span className="block h-16 w-48 animate-pulse rounded-[16px] bg-sunk" />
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
      <section className="flex flex-col gap-4">
        <Link
          to="/stock"
          className="inline-flex min-h-11 w-fit items-center gap-1.5 text-[0.875rem] font-semibold text-ink-2 hover:text-brand"
        >
          <Icon name="arrow-left" size={16} />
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
      <section className="mx-auto flex max-w-[34rem] flex-col items-start gap-5 py-6 md:py-12">
        <span
          className="flex h-14 w-14 items-center justify-center rounded-full bg-brand-tint text-brand"
          aria-hidden="true"
        >
          <Icon name="check" size={28} strokeWidth={2.4} />
        </span>

        <div className="flex flex-col gap-1.5">
          <h1 className="text-[1.75rem] leading-tight text-ink">Marked as handled</h1>
          <p className="max-w-[42ch] text-[0.9375rem] leading-relaxed text-ink-2">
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

        <div className="rounded-[14px] bg-sunk px-4 py-3 text-[0.8125rem] leading-relaxed text-ink-2">
          This is expected value, not a confirmed sale. Nothing in the app records what the buyer
          actually paid.
        </div>

        <div className="flex w-full flex-col gap-2 border-t border-rule pt-4 sm:flex-row">
          <Link
            to="/stock"
            className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-full bg-brand px-5 text-[0.9375rem] font-semibold text-white transition-colors hover:bg-brand-bright"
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

  return (
    <section aria-labelledby="rec-heading" className="mx-auto flex w-full max-w-[56rem] flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <Link
          to="/stock"
          className="inline-flex min-h-11 w-fit items-center gap-1.5 text-[0.875rem] font-semibold text-ink-2 transition-colors hover:text-brand"
        >
          <Icon name="arrow-left" size={16} />
          Stock
        </Link>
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

      {/* ── the crate ─────────────────────────────────────────────────────── */}
      <header className="card overflow-hidden">
        {batch.has_photo ? (
          <BatchPhoto
            batchId={batch.batch_id}
            alt={`The batch of ${kg(batch.qty_kg)} you photographed`}
            size="hero"
          />
        ) : null}
        <div className="flex flex-col gap-2 p-4">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <h1 id="rec-heading" className="text-[1.5rem] leading-tight text-ink sm:text-[1.75rem]">
              {kg(batch.qty_kg)} of tomatoes
            </h1>
            {batch.confirmed_stage ? <ConditionStamp stage={batch.confirmed_stage} /> : null}
            {batch.mold_flag ? <Tag tone="caution">Mold</Tag> : null}
          </div>
          <ConditionNote batch={batch} />
          <dl className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-[0.8125rem]">
            <div className="flex items-baseline gap-1.5">
              <dt className="text-ink-3">Price</dt>
              <dd className="font-semibold text-ink">
                {rec.sale_price ? `${money(rec.sale_price.per_kg)}/kg` : "—"}
                {rec.sale_price?.source === "example" ? (
                  <span className="ml-1 text-[0.6875rem] font-medium text-amber-ink">example</span>
                ) : rec.sale_price?.source === "vendor_default" ? (
                  <span className="ml-1 text-[0.6875rem] font-medium text-ink-3">saved</span>
                ) : null}
              </dd>
            </div>
            <div className="flex items-baseline gap-1.5">
              <dt className="text-ink-3">Days in stock</dt>
              <dd className="font-semibold text-ink">{batch.days_since_scan}</dd>
            </div>
          </dl>
        </div>
      </header>

      {/* ── the decision ──────────────────────────────────────────────────── */}
      <section className="card border-l-4 border-l-brand p-4 sm:p-5">
        <p className="eyebrow flex items-center gap-1.5 text-brand">
          <Icon name={STRATEGY_GLYPH[rec.top.strategy]} size={13} />
          Your best option
        </p>

        <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="text-[1.375rem] leading-tight font-bold text-ink sm:text-[1.5rem]">{rec.top.label}</p>
          <Figure size="xl" tone="brand">
            {money(rec.top.net_value)}
          </Figure>
        </div>
        <p className="mt-0.5 text-[0.8125rem] text-ink-3">
          {valueLabel(rec.top.strategy)} for {kg(batch.qty_kg)}
        </p>

        {severeOnly ? (
          <div className="mt-3 flex items-start gap-2.5 rounded-[12px] border border-brick/35 bg-brick-tint/70 px-3.5 py-3">
            <Icon name="alert" size={17} className="mt-[1px] shrink-0 text-brick-ink" />
            <p className="text-[0.875rem] font-semibold text-ink">Not suitable for food or feed.</p>
          </div>
        ) : null}

        <p className="mt-3 text-[0.9375rem] leading-relaxed text-ink-2">
          {localizeRwf(withoutDuplicatedSafety(rec.explanation, severeOnly), money)}
        </p>

        {adjusted ? (
          <p className="mt-2 text-[0.75rem] leading-snug text-amber-ink">
            At your changed assumptions, further down.
          </p>
        ) : null}

        {actError ? (
          <div
            role="alert"
            className="mt-3 flex items-start gap-2.5 rounded-[12px] border border-brick/40 bg-brick-tint px-3.5 py-3"
          >
            <Icon name="alert" size={16} className="mt-[1px] shrink-0 text-brick-ink" />
            <p className="text-[0.8125rem] leading-relaxed font-medium text-brick-ink">{actError}</p>
          </div>
        ) : null}

        <div className="mt-4 flex flex-col gap-2">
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
          <p className="text-center text-[0.75rem] leading-relaxed text-ink-3">
            Records the action and its expected value. Not a sale.
          </p>
        </div>

        <p className="mt-3 border-t border-rule pt-3 text-[0.8125rem] leading-relaxed text-ink-2">
          {nextStep(rec.top.strategy, rec.sale_price?.per_kg, money)}
        </p>
      </section>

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
        <section aria-labelledby="others-heading" className="card p-4">
          <h2 id="others-heading" className="text-[1rem] font-bold text-ink">
            Other options
          </h2>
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
        </section>
      ) : null}

      <details className="group card p-4">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-[0.875rem] font-semibold text-ink-2">
          <span className="min-w-0">How this was worked out</span>
          <Icon
            name="chevron-down"
            size={16}
            className="shrink-0 text-ink-3 transition-transform group-open:rotate-180"
          />
        </summary>

        <div className="flex flex-col gap-4 pt-3">
          {rec.breakeven ? (
            <div className="rounded-[12px] bg-brand-tint/70 px-3.5 py-3 text-[0.8125rem] leading-relaxed text-ink-2">
              <span className="mr-1.5 font-sans text-[0.6875rem] font-bold tracking-[0.05em] uppercase text-ink-3">
                The point where it flips
              </span>
              {localizeRwf(rec.breakeven.sentence, money)}
            </div>
          ) : null}

          {!severeOnly ? (
            <section aria-labelledby="whatif-heading" className="flex flex-col gap-4">
              <div className="flex items-baseline justify-between gap-3">
                <h2 id="whatif-heading" className="text-[0.9375rem] font-bold text-ink">
                  What if the numbers change?
                </h2>
                {adjusted ? (
                  <button
                    type="button"
                    onClick={() => {
                      setProcessorPrice(null);
                      setBoost(1);
                    }}
                    className="text-[0.75rem] font-semibold text-brand underline decoration-brand/30 underline-offset-4"
                  >
                    Reset
                  </button>
                ) : null}
              </div>

              <label className="flex flex-col gap-2">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="text-[0.8125rem] text-ink-2">Processor price per kg</span>
                  <span className="tabular text-[0.875rem] font-bold text-ink">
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
                  <span className="tabular text-[0.875rem] font-bold text-ink">{boost.toFixed(2)}×</span>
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
            <TextAction icon="info" onClick={() => setSheetOpen(true)}>
              Assumptions used
            </TextAction>
            <p className="mt-1 text-[0.75rem] leading-relaxed text-ink-3">
              Retail uses your selling price. Processor and feed prices are configured examples, not
              offers.
            </p>
          </div>
        </div>
      </details>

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
              <dd className="tabular shrink-0 text-[0.875rem] font-semibold text-ink">{String(value)}</dd>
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
              <span id="correct-stage" className="text-[0.8125rem] font-semibold text-ink-2">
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
                  <dd className="tabular font-semibold text-ink">{money(rec.sale_price.per_kg)}/kg</dd>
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
