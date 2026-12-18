/**
 * Stock: the stall's open ledger.
 *
 * A warm inventory: four figures, one urgent strip, then a soft row per batch.
 * The stall is empty until the vendor adds something; there is no sample stock.
 */

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { ApiError, apiDelete, apiGet, apiPost } from "../../api/client";
import type { Batch, BatchList, ConfirmedBatch, Strategy } from "../../api/types";
import { BatchPhoto } from "../../components/BatchPhoto";
import { conditionNote } from "../../components/ConditionNote";
import { Button } from "../../design/Button";
import { ConditionStamp } from "../../design/ConditionStamp";
import { Dialog } from "../../design/Dialog";
import { EmptyState, ErrorState, SkeletonLedger, Tag } from "../../design/Feedback";
import { Icon } from "../../design/Icon";
import { Figure } from "../../design/Type";
import { useMoney } from "../../lib/currency";
import { kg, produceName } from "../../lib/format";

type BulkOutcome = {
  batchId: string;
  label: string;
  value: number | null;
  ok: boolean;
  reason?: string;
};

const STRATEGY_CHIP: Record<Strategy, string> = {
  full_price: "bg-leaf/12 text-leaf-ink",
  discount_10: "bg-amber/14 text-amber-ink",
  discount_20: "bg-amber/14 text-amber-ink",
  discount_30: "bg-amber/14 text-amber-ink",
  processor: "bg-tomato/14 text-tomato-ink",
  feed: "bg-amber/12 text-amber-ink",
  compost: "bg-white/[0.07] text-ink-2",
};

export function StockPage() {
  const money = useMoney();
  const [batchAction, setBatchAction] = useState<BulkOutcome[] | null>(null);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const clearStock = useMutation({
    mutationFn: () => apiDelete("/batches"),
    onSuccess: async () => {
      setClearing(false);
      setClearError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["batches"] }),
        queryClient.invalidateQueries({ queryKey: ["impact"] }),
      ]);
    },
    onError: () => {
      setClearError("Couldn't clear the stock. Check your connection and try again.");
    },
  });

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

  if (query.isPending) {
    return (
      <section aria-labelledby="stock-heading" className="mx-auto flex w-full max-w-[64rem] flex-col gap-6">
        <StockHeader />
        <SkeletonLedger rows={4} />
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
  const openKg = open.reduce((sum, batch) => sum + batch.qty_kg, 0);
  const expectedBack = open.reduce((sum, batch) => sum + (batch.best_move?.net_value ?? 0), 0);

  return (
    <section aria-labelledby="stock-heading" className="mx-auto flex w-full max-w-[64rem] flex-col gap-6">
      <StockHeader
        count={open.length}
        atRisk={data.money_at_risk_tomorrow_rwf}
        onClear={nothingYet ? undefined : () => { setClearError(null); setClearing(true); }}
      />

      {open.length > 0 ? (
        <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <Stat label="Open batches" value={String(open.length)} />
          <Stat label="Weight" value={kg(openKg)} />
          <Stat label="Expected back" value={money(expectedBack)} tone="brand" />
          <Stat label="Urgent" value={String(data.urgent_count)} tone={data.urgent_count > 0 ? "brick" : "ink"} />
        </dl>
      ) : null}

      {data.urgent_count > 0 ? (
        <div className="relative overflow-hidden rounded-[22px] border border-amber/25 bg-[linear-gradient(145deg,rgba(240,180,92,0.17),rgba(240,122,90,0.06))] px-5 py-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-[0.8125rem] font-semibold text-amber-ink">
                <Icon name="warning" size={15} strokeWidth={2.2} />
                Needs attention today
              </p>
              <p className="mt-1 font-display text-[1.35rem] leading-tight text-ink">
                {data.urgent_count === 1 ? "1 batch" : `${data.urgent_count} batches`} ·{" "}
                {money(data.urgent_value_rwf)} expected back
              </p>
            </div>
            <Button
              variant="primary"
              size="md"
              loading={actOnAll.isPending}
              onClick={() => {
                setBatchAction(null);
                actOnAll.mutate(urgent);
              }}
              className="shrink-0"
            >
              {actOnAll.isPending ? "Recording…" : `Handle ${data.urgent_count} urgent`}
            </Button>
          </div>
        </div>
      ) : null}

      {batchAction && batchAction.length > 0 ? (
        <BulkSummary outcomes={batchAction} onDismiss={() => setBatchAction(null)} />
      ) : null}

      {unconfirmed.length > 0 ? (
        <section
          aria-labelledby="unconfirmed-heading"
          className="rounded-[20px] border border-amber/20 bg-amber/[0.08] px-5 py-4"
        >
          <h2 id="unconfirmed-heading" className="flex items-center gap-2 font-display text-[1.2rem] leading-tight text-ink">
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
          <p className="mt-2 max-w-[60ch] text-[0.75rem] leading-relaxed text-ink-3">
            They get no recommendation and are not counted in the money at risk. Scan and confirm it to add it.
          </p>
        </section>
      ) : null}

      {nothingYet ? (
        <EmptyState
          icon="box"
          title="No batches yet"
          body="Photograph your first batch to see what to do with it."
          action={
            <Link
              to="/scan"
              className="inline-flex min-h-14 items-center gap-2 rounded-[16px] bg-[linear-gradient(140deg,#F8CD80,#E29A3F)] px-6 text-[0.9375rem] font-semibold text-on-brand shadow-[0_14px_30px_-12px_rgba(240,180,92,0.55)] transition-transform hover:-translate-y-px"
            >
              <Icon name="camera" size={18} strokeWidth={2} />
              Scan a batch
            </Link>
          }
        />
      ) : null}

      {open.length > 0 ? (
        <section aria-labelledby="open-heading" className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between gap-3 px-1">
            <h2 id="open-heading" className="eyebrow text-ink-3">
              Open batches
            </h2>
            <span className="text-[0.75rem] font-medium text-ink-3">{open.length}</span>
          </div>
          <ul aria-label="Open batches" className="flex flex-col gap-2.5">
            {open.map((batch) => (
              <BatchRow key={batch.batch_id} batch={batch} />
            ))}
          </ul>
        </section>
      ) : null}

      {handled.length > 0 ? (
        <details className="group rounded-[20px] border border-white/[0.07] bg-white/[0.025] px-4">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 text-[0.8125rem] font-semibold text-ink-2 transition-colors hover:text-ink">
            <span className="flex items-center gap-2">
              <Icon
                name="chevron-right"
                size={14}
                strokeWidth={2}
                className="transition-transform group-open:rotate-90"
              />
              Handled this session
            </span>
            <span className="text-[0.75rem] font-medium text-ink-3">{handled.length}</span>
          </summary>
          <ul className="flex flex-col gap-2 pb-3">
            {handled.map((batch) => (
              <li key={batch.batch_id} className="flex items-center justify-between gap-3 rounded-[14px] bg-white/[0.025] px-3 py-2.5">
                <span className="flex min-w-0 items-baseline gap-2 text-[0.8125rem] text-ink-2">
                  <Figure size="sm" tone="muted">
                    {kg(batch.qty_kg)}
                  </Figure>
                  <span className="truncate text-ink-3">{batch.handled_strategy ?? "handled"}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {batch.confirmed_stage ? <ConditionStamp stage={batch.confirmed_stage} size="sm" /> : null}
                  <Icon name="check" size={14} strokeWidth={2.4} className="text-leaf-ink" />
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <Dialog
        open={clearing}
        onClose={() => {
          if (clearStock.isPending) return;
          setClearing(false);
          setClearError(null);
        }}
        title="Clear all stock?"
        ariaLabel="Clear stock"
        dismissible={!clearStock.isPending}
        description={`This removes ${data.batches.length + data.unconfirmed.length} ${data.batches.length + data.unconfirmed.length === 1 ? "batch" : "batches"} from your stall.`}
        footer={
          <div className="flex flex-col gap-2 pb-1">
            {clearError ? (
              <p role="alert" className="text-[0.8125rem] font-medium text-brick-ink">
                {clearError}
              </p>
            ) : null}
            <div className="flex gap-2">
              <Button
                variant="secondary"
                size="lg"
                full
                disabled={clearStock.isPending}
                onClick={() => {
                  setClearing(false);
                  setClearError(null);
                }}
              >
                Keep stock
              </Button>
              <Button
                variant="danger"
                size="lg"
                full
                loading={clearStock.isPending}
                onClick={() => clearStock.mutate()}
              >
                {clearStock.isPending ? "Clearing…" : "Clear stock"}
              </Button>
            </div>
          </div>
        }
      >
        <p className="text-[0.8125rem] leading-relaxed text-ink-2">
          Open and handled batches both leave the stall, and any recorded action on them is withdrawn from Impact.
          Batch history stays on record.
        </p>
      </Dialog>
    </section>
  );
}

function StockHeader({
  count,
  atRisk,
  onClear,
}: {
  count?: number;
  atRisk?: number | null;
  onClear?: () => void;
}) {
  const money = useMoney();
  return (
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div className="flex flex-col gap-2.5">
      <p className="eyebrow flex items-center gap-2.5 text-brand">
        <span aria-hidden="true" className="h-px w-6 bg-[linear-gradient(90deg,#F0B45C,transparent)]" />
        The stall
      </p>
      <h1 id="stock-heading" className="font-display text-[2.35rem] leading-[1.04] font-medium text-ink sm:text-[3rem]">
        Stock
      </h1>
      <p className="text-[0.9375rem] leading-relaxed text-ink-2">
        {typeof count === "number" && count > 0 ? (
          <>
            {count} open {count === 1 ? "batch" : "batches"}
            {typeof atRisk === "number" ? (
              <>
                {" · "}
                <span className="font-semibold text-ink">{money(atRisk)}</span> at risk tomorrow
              </>
            ) : null}
          </>
        ) : (
          "Every crate in the stall, most at risk first."
        )}
      </p>
      </div>
      {onClear ? (
        <Button variant="quiet" size="md" icon="trash" onClick={onClear}>
          Clear stock
        </Button>
      ) : null}
    </header>
  );
}

function Stat({ label, value, tone = "ink" }: { label: string; value: string; tone?: "ink" | "brand" | "brick" }) {
  const tones = { ink: "text-ink", brand: "text-brand", brick: "text-brick-ink" };
  return (
    <div className="rounded-[18px] border border-white/[0.07] bg-white/[0.035] px-4 py-3.5">
      <dt className="text-[0.75rem] font-medium text-ink-3">{label}</dt>
      <dd className={`figure tabular mt-1 truncate text-[1.3rem] leading-none ${tones[tone]}`}>{value}</dd>
    </div>
  );
}

function BatchRow({ batch }: { batch: ConfirmedBatch }) {
  const money = useMoney();
  const waiting = batch.loss_if_wait_1d_rwf ?? 0;
  const urgent = waiting >= 1000;
  const strategy = batch.best_move?.strategy;

  return (
    <li>
      <Link
        to={`/batch/${batch.batch_id}`}
        aria-label={`Open the decision for ${kg(batch.qty_kg)} of ${produceName(batch.produce)}`}
        className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 rounded-[20px] border border-white/[0.07] bg-white/[0.03] p-3.5 transition-all duration-200 hover:-translate-y-px hover:border-white/15 hover:bg-white/[0.05] sm:p-4 lg:grid-cols-[auto_minmax(0,1fr)_minmax(0,0.7fr)_auto_auto]"
      >
        {batch.has_photo ? (
          <BatchPhoto batchId={batch.batch_id} alt={`The batch of ${kg(batch.qty_kg)}`} size="card" className="rounded-[15px]" />
        ) : (
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[15px] bg-white/[0.06] text-ink-3 sm:h-16 sm:w-16">
            <Icon name="leaf" size={23} strokeWidth={1.7} />
          </span>
        )}

        <div className="col-start-2 row-start-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="figure text-[1.5rem] leading-none text-ink">{kg(batch.qty_kg)}</span>
            <ConditionStamp stage={batch.confirmed_stage} size="sm" short />
            {batch.is_demo ? <Tag>Sample</Tag> : null}
          </div>
          {strategy ? (
            <p className={`mt-1.5 inline-flex max-w-full truncate rounded-full px-2.5 py-1 text-[0.75rem] font-semibold ${STRATEGY_CHIP[strategy]}`}>
              {batch.best_move?.label}
            </p>
          ) : (
            <p className="mt-1.5 text-[0.875rem] font-semibold text-ink">No move yet</p>
          )}
          <p className="mt-0.5 text-[0.6875rem] text-ink-3">
            {batch.produce ? `${produceName(batch.produce)} · ` : ""}
            {batch.days_since_scan === 0 ? "In today" : `${batch.days_since_scan} day${batch.days_since_scan === 1 ? "" : "s"} in stock`}
          </p>
        </div>

        <div className="col-start-2 row-start-2 min-w-0 lg:col-start-3 lg:row-start-1">
          <p className="text-[0.6875rem] font-medium text-ink-3">Expected</p>
          <Figure size="base" tone="ink" className="mt-0.5 block">
            {money(batch.best_move?.net_value)}
          </Figure>
        </div>

        <div className="col-start-3 row-start-2 text-right lg:col-start-4 lg:row-start-1 lg:text-left">
          <p className="text-[0.6875rem] font-medium text-ink-3">Waiting</p>
          {urgent ? (
            <p className="mt-1 text-[0.8125rem] font-semibold text-brick-ink">−{money(waiting)}/day</p>
          ) : (
            <p className="mt-1 text-[0.8125rem] text-ink-3">—</p>
          )}
        </div>

        <Icon
          name="chevron-right"
          size={18}
          strokeWidth={2}
          className="col-start-3 row-start-1 shrink-0 justify-self-end text-ink-3 lg:col-start-5"
        />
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
    <div role="status" className="card p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <Icon name="check" size={17} strokeWidth={2.2} className="mt-[2px] text-leaf-ink" />
          <p className="text-[0.875rem] font-semibold text-ink">
            {done.length === 0
              ? "No batches were recorded."
              : `Marked ${done.length} ${done.length === 1 ? "batch" : "batches"} as handled, ${money(total)} expected.`}
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss this summary"
          className="shrink-0 rounded-full p-1.5 text-ink-3 transition-colors hover:bg-white/[0.06] hover:text-ink"
        >
          <Icon name="close" size={15} strokeWidth={2} />
        </button>
      </div>

      {failed.length > 0 ? (
        <div role="alert" className="mt-3 rounded-[14px] border border-brick/20 bg-brick/10 px-3.5 py-3">
          <p className="flex items-center gap-1.5 text-[0.8125rem] font-semibold text-brick-ink">
            <Icon name="alert" size={14} strokeWidth={2} />
            {failed.length} {failed.length === 1 ? "batch was" : "batches were"} not recorded:
          </p>
          <ul className="mt-1.5 flex flex-col gap-1">
            {failed.map((outcome) => (
              <li key={outcome.batchId} className="text-[0.75rem] leading-snug text-ink-2">
                {`${outcome.batchId} (${outcome.label}): ${outcome.reason}`}
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-[0.75rem] leading-relaxed text-ink-3">
            The batches listed above are already recorded. Open a failed one to see its current recommendation.
          </p>
        </div>
      ) : null}
    </div>
  );
}
