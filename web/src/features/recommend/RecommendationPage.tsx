import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router";
import { ApiError, apiGet, apiPatch, apiPost } from "../../api/client";
import type { Act, Batch, Recommendation, Stage, Strategy } from "../../api/types";
import { ConditionNote } from "../../components/ConditionNote";
import { ErrorState } from "../../components/ErrorState";
import { OptionCard } from "../../components/OptionCard";
import { SimulatedTag } from "../../components/SimulatedTag";
import { SkeletonScreen } from "../../components/Skeleton";
import { StageChip } from "../../components/StageChip";
import { WaitingStrip } from "../../components/WaitingStrip";
import { STAGE_LABEL, kg, money } from "../../lib/format";

/** The API's own weight bounds, mirrored from BatchUpdateIn (gt 0, le 10 000). */
function correctionValid(correction: { qty: string }): boolean {
  const value = Number(correction.qty.replace(",", "."));
  return Number.isFinite(value) && value > 0 && value <= 10000;
}

export function RecommendationPage() {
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
  const [correction, setCorrection] = useState<{ qty: string; stage: Stage } | null>(null);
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
      // The two failures a vendor can actually hit, named instead of swallowed.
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
    mutationFn: (fields: { qty_kg?: number; confirmed_stage?: Stage }) =>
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
   * `isPending === true` forever. The old guard below tested `recQuery.isPending`
   * first, so a nonexistent or another stall's batch showed "Loading the decision"
   * indefinitely and the error branch was unreachable. The audit reproduced it with
   * `b_999` and with a real cross-vendor id.
   *
   * Only wait for the recommendation when the batch that gates it has succeeded.
   */
  const batchFailed = batchQuery.isError || (batchQuery.isSuccess && !batchQuery.data);
  const waiting = batchQuery.isPending || (!batchFailed && recQuery.isPending);

  if (waiting) {
    return (
      <section className="flex flex-col gap-3">
        <SkeletonScreen label="Loading the decision" />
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
      <section className="flex flex-col gap-3">
        <ErrorState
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
        <Link to="/stock" className="text-center text-sm font-semibold text-brand-deep underline">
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

  if (done) {
    return (
      <section className="flex flex-col items-center gap-4 py-8 text-center">
        <div className="flex h-20 w-20 items-center justify-center rounded-full bg-brand text-white" aria-hidden="true">
          <svg viewBox="0 0 24 24" className="h-10 w-10" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 12.5 9.5 18 20 6.5" />
          </svg>
        </div>
        <h1 className="text-xl font-bold text-ink">Marked as handled</h1>
        <p className="text-sm text-ink-muted">
          {done.label ?? done.strategy}. Expected to recover{" "}
          <span className="tabular font-semibold text-brand-deep">{money(done.net_value)}</span>.
        </p>
        {/* Recorded is not verified. The figure is an estimate at the assumptions the
            vendor was shown, and nothing here confirms a sale happened. */}
        <p className="text-xs text-ink-muted">
          This is expected value, not a confirmed sale. Nothing in the app records what the
          buyer actually paid.
        </p>
        <div className="flex w-full flex-col gap-2">
          <Link to="/stock" className="flex min-h-tap items-center justify-center rounded-control bg-brand px-4 text-sm font-semibold text-white">
            Back to Stock
          </Link>
          <button
            type="button"
            onClick={() => navigate("/impact")}
            className="min-h-tap rounded-control border border-line px-4 text-sm font-semibold text-brand-deep"
          >
            See this session's impact
          </button>
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby="rec-heading" className="flex flex-col gap-4">
      <header className="flex flex-col gap-2">
        <Link
          to="/stock"
          className="inline-flex min-h-tap items-center text-xs font-semibold text-brand-deep underline-offset-2 hover:underline"
        >
          ← Stock
        </Link>
        <div className="flex items-center justify-between gap-2">
          <h1 id="rec-heading" className="text-lg font-bold text-ink">
            {kg(batch.qty_kg)} of tomatoes
          </h1>
          {batch.confirmed_stage ? <StageChip stage={batch.confirmed_stage} /> : null}
        </div>
        {/* The condition this recommendation is built on: what the vendor confirmed, and what the photo check had estimated. */}
        <ConditionNote batch={batch} />
        {/* A vendor who mis-tapped a condition or a weight can correct it here. The
            estimate stays as evidence; the correction is recorded with both values. */}
        <button
          type="button"
          onClick={() => {
            setCorrection({
              qty: String(batch.qty_kg),
              stage: (batch.confirmed_stage ?? "fresh") as Stage,
            });
            setCorrectError(null);
          }}
          className="mt-1 inline-flex min-h-tap items-center self-start text-xs font-semibold text-brand-deep underline-offset-2 hover:underline"
        >
          Correct this batch
        </button>
      </header>

      <div className="rounded-card bg-brand-deep p-5 text-white shadow-md">
        <p className="text-xs font-semibold uppercase tracking-wide text-white/75">Recommended</p>
        <p className="mt-1 text-xl font-bold">{rec.top.label}</p>
        <p className="tabular mt-3 text-4xl font-bold">{money(rec.top.net_value)}</p>
        <p className="mt-2 text-sm text-white/85">{rec.explanation}</p>
        <button
          type="button"
          onClick={() => {
            setActError(null);
            setPendingChoice({
              strategy: rec.top.strategy,
              label: rec.top.label,
              value: rec.top.net_value,
            });
          }}
          className="mt-4 min-h-tap w-full rounded-control bg-paper text-sm font-bold text-brand-deep"
        >
          Do this
        </button>
      </div>

      {actError ? (
        <p role="alert" className="rounded-card border border-tomato/40 bg-tomato/10 px-3 py-2 text-sm font-semibold text-tomato-deep">
          {actError}
        </p>
      ) : null}

      <WaitingStrip waiting={rec.cost_of_waiting} />

      {others.length > 0 ? (
        <section aria-labelledby="others-heading" className="flex flex-col gap-2">
          <h2 id="others-heading" className="text-sm font-semibold text-ink">
            Other options
          </h2>
          {others.map((option) => (
            <OptionCard
              key={option.strategy}
              option={option}
              onChoose={
                option.allowed
                  ? () => {
                      setActError(null);
                      setPendingChoice({ strategy: option.strategy, label: option.label, value: option.net_value });
                    }
                  : undefined
              }
            />
          ))}
        </section>
      ) : null}

      {rec.breakeven ? (
        <p className="flex items-start gap-2 rounded-card bg-card px-3 py-2 text-xs text-ink-muted">
          <span aria-hidden="true" className="mt-0.5 font-bold text-brand-deep">
            i
          </span>
          {rec.breakeven.sentence}
        </p>
      ) : null}

      {severeOnly ? (
        <p className="rounded-card border border-tomato/40 bg-tomato/10 px-3 py-2 text-sm font-semibold text-tomato-deep">
          Not suitable for food or feed.
        </p>
      ) : null}

      {!severeOnly ? (
        <section aria-labelledby="whatif-heading" className="rounded-card bg-paper p-4 ring-1 ring-line">
          <h2 id="whatif-heading" className="text-sm font-semibold text-ink">
            What if the numbers change?
          </h2>
          <label className="mt-3 flex flex-col gap-1 text-xs text-ink-muted">
            <span className="flex justify-between">
              <span>Processor price</span>
              <span className="tabular font-semibold text-ink">{money(processorPrice ?? currentProcessorPrice)}/kg</span>
            </span>
            <input
              type="range"
              min={100}
              max={1500}
              step={10}
              value={processorPrice ?? currentProcessorPrice}
              onChange={(event) => setProcessorPrice(Number(event.target.value))}
              className="accent-[#1F6F43]"
              aria-label="Processor price in RWF per kilogram"
            />
          </label>
          <label className="mt-3 flex flex-col gap-1 text-xs text-ink-muted">
            <span className="flex justify-between">
              <span>How easily discounts sell</span>
              <span className="tabular font-semibold text-ink">{boost.toFixed(2)}×</span>
            </span>
            <input
              type="range"
              min={0.5}
              max={1.5}
              step={0.05}
              value={boost}
              onChange={(event) => setBoost(Number(event.target.value))}
              className="accent-[#1F6F43]"
              aria-label="Multiplier on how easily discounted produce sells"
            />
          </label>
        </section>
      ) : null}

      <button
        type="button"
        onClick={() => setSheetOpen(true)}
        className="min-h-tap rounded-control border border-line px-4 text-sm font-semibold text-brand-deep"
      >
        Assumptions used
      </button>
      <div className="flex justify-center">
        <SimulatedTag />
      </div>

      {correction ? (
        <div className="fixed inset-0 z-20 flex items-end bg-ink/40" role="dialog" aria-modal="true" aria-label="Correct batch">
          <div className="w-full rounded-t-card bg-paper p-5">
            <h2 className="text-base font-bold text-ink">Correct this batch</h2>
            <p className="mt-1 text-xs text-ink-muted">
              The photo check's estimate stays as it was recorded. Your correction is saved beside
              it, with the value it replaced.
            </p>
            <label className="mt-3 flex flex-col gap-1 text-xs text-ink-muted">
              <span>Weight</span>
              <span className="flex items-baseline gap-2">
                <input
                  type="number"
                  inputMode="decimal"
                  min={0.5}
                  max={10000}
                  step="0.5"
                  value={correction.qty}
                  onChange={(event) => setCorrection({ ...correction, qty: event.target.value })}
                  aria-label="Corrected weight in kilograms"
                  className="tabular min-h-tap w-full rounded-control border border-line bg-paper px-3 text-lg font-bold text-ink"
                />
                <span className="text-sm font-semibold text-ink-muted">kg</span>
              </span>
            </label>
            <fieldset className="mt-3">
              <legend className="text-xs text-ink-muted">Condition</legend>
              <div className="mt-1 flex flex-wrap gap-2">
                {(["fresh", "deteriorating", "severe"] as Stage[]).map((stage) => (
                  <button
                    key={stage}
                    type="button"
                    aria-pressed={correction.stage === stage}
                    onClick={() => setCorrection({ ...correction, stage })}
                    className={`min-h-tap rounded-control border px-3 text-xs font-semibold ${
                      correction.stage === stage ? "border-brand bg-brand text-white" : "border-line bg-paper text-ink"
                    }`}
                  >
                    {STAGE_LABEL[stage]}
                  </button>
                ))}
              </div>
            </fieldset>
            {correctError ? (
              <p role="alert" className="mt-2 text-sm font-semibold text-tomato-deep">
                {correctError}
              </p>
            ) : null}
            <div className="mt-4 flex flex-col gap-2">
              <button
                type="button"
                disabled={correct.isPending || !correctionValid(correction)}
                onClick={() =>
                  correct.mutate({
                    qty_kg: Number(correction.qty.replace(",", ".")),
                    confirmed_stage: correction.stage,
                  })
                }
                className="min-h-tap rounded-control bg-brand text-sm font-bold text-white disabled:opacity-50"
              >
                {correct.isPending ? "Saving…" : "Save correction"}
              </button>
              <button
                type="button"
                disabled={correct.isPending}
                onClick={() => {
                  setCorrection(null);
                  setCorrectError(null);
                }}
                className="min-h-tap rounded-control border border-line text-sm font-semibold text-ink disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {sheetOpen ? (
        <div className="fixed inset-0 z-20 flex items-end bg-ink/40" role="dialog" aria-modal="true" aria-label="Assumptions used">
          <div className="max-h-[80vh] w-full overflow-auto rounded-t-card bg-paper p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-bold text-ink">Assumptions used</h2>
              <button type="button" onClick={() => setSheetOpen(false)} className="min-h-tap px-2 text-sm font-semibold text-brand-deep">
                Close
              </button>
            </div>
            <p className="mb-3 text-xs text-ink-muted">
              Every estimate below is a stated assumption, not a measurement.
            </p>
            <dl className="flex flex-col gap-2">
              {Object.entries(rec.assumptions_used).map(([key, value]) => (
                <div key={key} className="flex items-baseline justify-between gap-3 border-b border-line pb-2">
                  <dt className="text-xs text-ink-muted">{key.replaceAll("_", " ")}</dt>
                  <dd className="tabular text-sm font-semibold text-ink">{String(value)}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      ) : null}

      {pendingChoice ? (
        <div className="fixed inset-0 z-20 flex items-end bg-ink/40" role="dialog" aria-modal="true" aria-label="Confirm">
          <div className="w-full rounded-t-card bg-paper p-5">
            <h2 className="text-base font-bold text-ink">{pendingChoice.label}?</h2>
            {/* What is being recorded, before it is recorded: the option, the batch, the money. */}
            <dl className="mt-3 flex flex-col gap-1 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-ink-muted">Batch</dt>
                <dd className="tabular font-semibold text-ink">{kg(batch.qty_kg)} of tomatoes</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-ink-muted">Expected to recover</dt>
                <dd className="tabular font-semibold text-ink">{money(pendingChoice.value)}</dd>
              </div>
              {processorPrice !== null || boost !== 1 ? (
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-muted">At your changed assumptions</dt>
                  <dd className="text-right text-xs text-ink">
                    {processorPrice !== null ? `processor ${money(processorPrice)}/kg` : null}
                    {processorPrice !== null && boost !== 1 ? ", " : null}
                    {boost !== 1 ? `discount effect ${boost.toFixed(2)}×` : null}
                  </dd>
                </div>
              ) : null}
            </dl>
            <p className="mt-3 text-xs text-ink-muted">
              This records the action and its expected value. It does not record a sale.
            </p>
            <div className="mt-4 flex flex-col gap-2">
              <button
                type="button"
                disabled={act.isPending}
                onClick={() => {
                  // `disabled` alone does not stop a second click that lands before
                  // React re-renders. The ref closes that window synchronously.
                  if (submitting.current) return;
                  act.mutate({ strategy: pendingChoice.strategy, expectedValue: pendingChoice.value });
                }}
                className="min-h-tap rounded-control bg-brand text-sm font-bold text-white disabled:opacity-50"
              >
                {act.isPending ? "Recording…" : "Confirm"}
              </button>
              <button
                type="button"
                disabled={act.isPending}
                onClick={() => setPendingChoice(null)}
                className="min-h-tap rounded-control border border-line text-sm font-semibold text-ink disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
