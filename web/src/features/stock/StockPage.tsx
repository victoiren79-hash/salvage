/**
 * Stock: the stall's open ledger.
 *
 * A vendor reads this standing up, on a phone, with a crate in the other hand.
 * One ruled list: photograph, weight and condition, the best move, what it is
 * worth, and — only when it matters — what waiting costs. The detail (price,
 * provenance, correction, removal) lives on the batch's own screen.
 *
 * The stall is empty until the vendor adds something. There is no inherited
 * sample inventory; the only way produce appears here is the vendor's own scan.
 */

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { ApiError, apiGet, apiPost } from "../../api/client";
import type { Batch, BatchList, ConfirmedBatch } from "../../api/types";
import { BatchPhoto } from "../../components/BatchPhoto";
import { conditionNote } from "../../components/ConditionNote";
import { Button } from "../../design/Button";
import { ConditionStamp } from "../../design/ConditionStamp";
import { EmptyState, ErrorState, SkeletonLedger, Tag } from "../../design/Feedback";
import { Icon } from "../../design/Icon";
import { Figure } from "../../design/Type";
import { useMoney } from "../../lib/currency";
import { kg } from "../../lib/format";

type BulkOutcome = {
  batchId: string;
  label: string;
  value: number | null;
  ok: boolean;
  reason?: string;
};

export function StockPage() {
  const money = useMoney();
  const [batchAction, setBatchAction] = useState<BulkOutcome[] | null>(null);
  const queryClient = useQueryClient();

  const actOnAll = useMutation({
    mutationFn: async (batches: Batch[]) => {
      const outcomes: BulkOutcome[] = [];
      for (const batch of batches) {
        if (!batch.best_move) continue;
        try {
          const entry = await apiPost<{ net_value: number | null; label: string | null }>(
            `/batches/${batch.batch_id}/act`,
            {
              strategy: batch.best_move.strategy,
              expected_net_value: batch.best_move.net_value,
            },
          );
          outcomes.push({
            batchId: batch.batch_id,
            label: entry.label ?? batch.best_move.label,
            value: entry.net_value,
            ok: true,
          });
        } catch (err) {
          outcomes.push({
            batchId: batch.batch_id,
            label: batch.best_move.label,
            value: null,
            ok: false,
            reason:
              err instanceof ApiError && err.code === "batch_already_handled"
                ? "already handled"
                : err instanceof ApiError && err.code === "recommendation_changed"
                  ? "the value changed"
                  : "could not be recorded",
          });
        }
      }
      return outcomes;
    },
    onSuccess: async (outcomes) => {
      setBatchAction(outcomes);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["batches"] }),
        queryClient.invalidateQueries({ queryKey: ["impact"] }),
      ]);
    },
    onError: async () => {
      setBatchAction([]);
      await queryClient.invalidateQueries({ queryKey: ["batches"] });
    },
  });

  const query = useQuery({
    queryKey: ["batches"],
    queryFn: () => apiGet<BatchList>("/batches"),
    refetchOnMount: "always",
  });

  /** The samples are never loaded on their own: only from the empty screen. */
  const loadSamples = useMutation({
    mutationFn: () => apiPost<{ batches: number }>("/stall/sample"),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["batches"] }),
        queryClient.invalidateQueries({ queryKey: ["impact"] }),
      ]);
    },
  });

  if (query.isPending) {
    return (
      <section aria-labelledby="stock-heading" className="mx-auto flex w-full max-w-[64rem] flex-col gap-6">
        <StockHeader />
        <div className="border-y border-rule px-2">
          <SkeletonLedger rows={4} />
        </div>
        <span className="sr-only" role="status" aria-live="polite">
          Loading your stock
        </span>
      </section>
    );
  }

  if (query.isError) {
    return (
      <section aria-labelledby="stock-heading" className="mx-auto flex w-full max-w-[64rem] flex-col gap-6">
        <StockHeader />
        <ErrorState
          title="Your stock did not load"
          message="The server did not answer. Check that it is awake, then try again."
          onRetry={() => query.refetch()}
        />
      </section>
    );
  }

  const data = query.data;
  const open = data.batches.filter((batch) => !batch.handled);
  const handled = data.batches.filter((batch) => batch.handled);
  const unconfirmed = data.unconfirmed;
  const urgent = open.filter((batch) => (batch.loss_if_wait_1d_rwf ?? 0) >= 1000);
  const nothingYet = open.length === 0 && handled.length === 0 && unconfirmed.length === 0;

  return (
    <section aria-labelledby="stock-heading" className="mx-auto flex w-full max-w-[64rem] flex-col gap-6">
      <StockHeader count={open.length} atRisk={data.money_at_risk_tomorrow_rwf} />

      {data.urgent_count > 0 ? (
        <div className="flex flex-col gap-3 border-l-2 border-tomato bg-tomato-tint/70 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="font-display text-[1.375rem] leading-none text-ink">
              {data.urgent_count === 1
                ? "1 batch needs attention today"
                : `${data.urgent_count} batches need attention today`}
            </p>
            <p className="mt-1 text-[0.75rem] text-ink-2">
              {money(data.urgent_value_rwf)} expected back if handled
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            loading={actOnAll.isPending}
            onClick={() => {
              setBatchAction(null);
              actOnAll.mutate(urgent);
            }}
            className="shrink-0 bg-surface/70"
          >
            {actOnAll.isPending ? "Recording…" : `Handle ${data.urgent_count} urgent`}
          </Button>
        </div>
      ) : null}

      {batchAction && batchAction.length > 0 ? (
        <BulkSummary outcomes={batchAction} onDismiss={() => setBatchAction(null)} />
      ) : null}

      {unconfirmed.length > 0 ? (
        <section
          aria-labelledby="unconfirmed-heading"
          className="border-l-2 border-amber bg-amber-tint/60 px-4 py-3.5"
        >
          <h2 id="unconfirmed-heading" className="flex items-center gap-2 font-display text-[1.25rem] leading-none text-ink">
            <Icon name="warning" size={17} strokeWidth={2} className="text-amber-ink" />
            {unconfirmed.length === 1
              ? "1 batch has no confirmed condition"
              : `${unconfirmed.length} batches have no confirmed condition`}
          </h2>
          <ul className="mt-2 flex flex-col gap-1.5">
            {unconfirmed.map((batch) => (
              <li key={batch.batch_id} className="flex flex-wrap items-baseline gap-x-2 text-[0.8125rem] text-ink-2">
                <Figure size="sm" tone="ink">
                  {kg(batch.qty_kg)}
                </Figure>
                <span className="text-ink-3">·</span>
                <span>{conditionNote(batch).note}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 max-w-[60ch] text-[0.8125rem] leading-relaxed text-ink-2">
            They get no recommendation and are not counted in the money at risk. Scan the produce
            again and confirm the condition to add it.
          </p>
        </section>
      ) : null}

      {nothingYet ? (
        <EmptyState
          icon="box"
          title="No batches yet"
          body="Photograph your first batch to see what to do with it. Everything here is produce you added."
          action={
            <div className="flex flex-col items-center gap-2">
              <Link
                to="/scan"
                className="inline-flex min-h-14 items-center gap-2 border border-brand bg-brand px-6 text-[0.8125rem] font-semibold uppercase tracking-[0.06em] text-on-brand transition-colors hover:bg-brand-bright"
              >
                <Icon name="camera" size={17} strokeWidth={2} />
                Scan a batch
              </Link>
              <button
                type="button"
                onClick={() => loadSamples.mutate()}
                disabled={loadSamples.isPending}
                className="inline-flex min-h-11 items-center px-2 text-[0.6875rem] font-semibold uppercase tracking-[0.07em] text-ink-3 underline decoration-rule-strong underline-offset-4 transition-colors hover:text-tomato-ink disabled:opacity-50"
              >
                {loadSamples.isPending ? "Loading samples…" : "Or load 3 sample batches"}
              </button>
              {loadSamples.isError ? (
                <p role="alert" className="text-[0.75rem] font-medium text-brick-ink">
                  The samples did not load. Check your connection, then try again.
                </p>
              ) : null}
            </div>
          }
        />
      ) : null}

      {open.length > 0 ? (
        <section aria-labelledby="open-heading" className="flex flex-col">
          <div className="flex items-baseline justify-between gap-3 border-b-2 border-ink pb-2">
            <h2 id="open-heading" className="eyebrow text-ink">
              Open batches
            </h2>
            <span className="figure tabular text-[1.125rem] leading-none text-ink-2">{open.length}</span>
          </div>
          <ul aria-label="Open batches" className="border-b border-rule">
            {open.map((batch) => (
              <BatchRow key={batch.batch_id} batch={batch} />
            ))}
          </ul>
        </section>
      ) : null}

      {handled.length > 0 ? (
        <details className="group border-b border-rule pb-1">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-[0.75rem] font-semibold uppercase tracking-[0.08em] text-ink-2 transition-colors hover:text-ink">
            <span className="flex items-center gap-1.5">
              <Icon
                name="chevron-right"
                size={14}
                strokeWidth={2}
                className="transition-transform group-open:rotate-90"
              />
              Handled this session
            </span>
            <span className="tabular text-[0.8125rem] font-medium text-ink-3">{handled.length}</span>
          </summary>
          <ul className="divide-y divide-rule border-t border-rule">
            {handled.map((batch) => (
              <li key={batch.batch_id} className="flex items-center justify-between gap-3 py-3">
                <span className="flex min-w-0 items-baseline gap-2 text-[0.8125rem] text-ink-2">
                  <Figure size="sm" tone="muted">
                    {kg(batch.qty_kg)}
                  </Figure>
                  <span className="truncate text-ink-3">{batch.handled_strategy ?? "handled"}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {batch.confirmed_stage ? <ConditionStamp stage={batch.confirmed_stage} size="sm" /> : null}
                  <Icon name="check" size={14} strokeWidth={2.2} className="text-brand" />
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

function StockHeader({ count, atRisk }: { count?: number; atRisk?: number | null }) {
  const money = useMoney();
  return (
    <header className="flex flex-col gap-3 border-b-2 border-ink pb-5 md:flex-row md:items-end md:justify-between md:gap-10">
      <div className="min-w-0">
        <p className="eyebrow text-tomato-ink">The stall</p>
        <h1 id="stock-heading" className="mt-2 font-display text-[2.5rem] leading-[0.95] font-medium text-ink sm:text-[3.25rem]">
          Stock
        </h1>
        <p className="mt-2 text-[0.9375rem] leading-relaxed text-ink-2">
          {typeof count === "number" && count > 0 ? (
            <>
              {count} open {count === 1 ? "batch" : "batches"}
              {typeof atRisk === "number" ? (
                <>
                  {" · "}
                  <span className="figure tabular text-[1.25rem] leading-none font-medium text-ink">{money(atRisk)}</span>{" "}
                  at risk tomorrow
                </>
              ) : null}
            </>
          ) : (
            "Batches in the stall, most money at risk first."
          )}
        </p>
      </div>
    </header>
  );
}

/* ──────────────────────────────────────────────────────────────────────────
 * One batch, as a ruled ledger row
 * ────────────────────────────────────────────────────────────────────────── */

function BatchRow({ batch }: { batch: ConfirmedBatch }) {
  const money = useMoney();
  const waiting = batch.loss_if_wait_1d_rwf ?? 0;
  const urgent = waiting >= 1000;

  return (
    <li className="border-t border-rule first:border-t-0">
      <Link
        to={`/batch/${batch.batch_id}`}
        aria-label={`Open the decision for ${kg(batch.qty_kg)} of tomatoes`}
        className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-4 transition-colors hover:bg-surface active:bg-sunk/60 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.9fr)_minmax(0,0.55fr)_minmax(0,0.5fr)_auto]"
      >
        <div className="col-start-1 row-start-1 flex min-w-0 items-center gap-3.5 lg:col-span-2">
          {batch.has_photo ? (
            <BatchPhoto batchId={batch.batch_id} alt={`The batch of ${kg(batch.qty_kg)}`} size="card" className="border border-rule" />
          ) : (
            <span className="flex h-14 w-14 shrink-0 items-center justify-center border border-rule bg-sunk/60 text-ink-3 sm:h-16 sm:w-16">
              <Icon name="leaf" size={22} strokeWidth={1.7} />
            </span>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="figure text-[1.75rem] leading-none text-ink">{kg(batch.qty_kg)}</span>
              <ConditionStamp stage={batch.confirmed_stage} size="sm" short />
              {batch.is_demo ? <Tag>Sample</Tag> : null}
            </div>
            <p className="mt-1.5 truncate text-[0.9375rem] font-semibold text-ink">
              {batch.best_move?.label ?? "No move yet"}
            </p>
            <p className="mt-0.5 text-[0.6875rem] text-ink-3">
              {batch.days_since_scan === 0 ? "In today" : `${batch.days_since_scan} day${batch.days_since_scan === 1 ? "" : "s"} in stock`}
            </p>
          </div>
        </div>

        <div className="col-start-2 row-start-2 min-w-0 lg:col-start-3 lg:row-start-1">
          <p className="eyebrow text-ink-3">Expected</p>
          <Figure size="base" tone="brand" className="mt-0.5 block">
            {money(batch.best_move?.net_value)}
          </Figure>
        </div>

        <div className="col-start-3 row-start-2 text-right lg:col-start-4 lg:row-start-1 lg:text-left">
          <p className="eyebrow text-ink-3">Waiting</p>
          {urgent ? (
            <p className="mt-0.5 text-[0.8125rem] font-semibold text-tomato-ink">−{money(waiting)}/day</p>
          ) : (
            <p className="mt-0.5 text-[0.8125rem] text-ink-3">—</p>
          )}
        </div>

        <Icon name="chevron-right" size={17} strokeWidth={2} className="col-start-3 row-start-1 shrink-0 justify-self-end text-rule-strong lg:col-start-5" />
      </Link>
    </li>
  );
}

function BulkSummary({ outcomes, onDismiss }: { outcomes: BulkOutcome[]; onDismiss: () => void }) {
  const money = useMoney();
  const done = outcomes.filter((outcome) => outcome.ok);
  const failed = outcomes.filter((outcome) => !outcome.ok);
  const total = done.reduce((sum, outcome) => sum + (outcome.value ?? 0), 0);
  return (
    <div role="status" className="border-l-2 border-brand bg-surface px-4 py-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <Icon name="check" size={16} strokeWidth={2.2} className="mt-[3px] text-brand" />
          <p className="text-[0.9375rem] font-semibold text-ink">
            {done.length === 0
              ? "No batches were recorded."
              : `Marked ${done.length} ${done.length === 1 ? "batch" : "batches"} as handled, ${money(total)} expected.`}
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss this summary"
          className="shrink-0 p-1.5 text-ink-3 transition-colors hover:text-ink"
        >
          <Icon name="close" size={15} strokeWidth={2} />
        </button>
      </div>

      {failed.length > 0 ? (
        <div role="alert" className="mt-3 border-l-2 border-brick bg-brick-tint/60 px-3 py-2.5">
          <p className="flex items-center gap-1.5 text-[0.8125rem] font-semibold text-brick-ink">
            <Icon name="alert" size={14} strokeWidth={2} />
            {failed.length} {failed.length === 1 ? "batch was" : "batches were"} not recorded:
          </p>
          <ul className="mt-1.5 flex flex-col gap-1">
            {failed.map((outcome) => (
              <li key={outcome.batchId} className="text-[0.8125rem] leading-snug text-ink-2">
                {`${outcome.batchId} (${outcome.label}): ${outcome.reason}`}
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-[0.75rem] leading-relaxed text-ink-2">
            The batches listed above are already recorded. Open a failed one to see its current
            recommendation.
          </p>
        </div>
      ) : null}
    </div>
  );
}
