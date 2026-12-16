/**
 * The stock list.
 *
 * A vendor reads this standing up, on a phone, with a crate in the other hand.
 * So: one card per batch, the photograph where it identifies the crate, the
 * condition as a pill, the best move in words, the money in the largest type,
 * and the cost of waiting as the one warning. No six-column table on a phone.
 *
 * The same data and the same actions as before: open the decision, remove, and
 * act on all urgent batches.
 */

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { ApiError, apiDelete, apiGet, apiPost } from "../../api/client";
import type { Batch, BatchList, ConfirmedBatch } from "../../api/types";
import { BatchPhoto } from "../../components/BatchPhoto";
import { conditionNote } from "../../components/ConditionNote";
import { Button } from "../../design/Button";
import { ConditionStamp } from "../../design/ConditionStamp";
import { Dialog } from "../../design/Dialog";
import { EmptyState, ErrorState, SkeletonLedger, Tag } from "../../design/Feedback";
import { Icon } from "../../design/Icon";
import { FieldLabel, Figure, SectionHead, Unit } from "../../design/Type";
import { useMoney } from "../../lib/currency";
import { kg } from "../../lib/format";

const URGENT_LOSS_RWF = 1000;

/** The price this batch is valued at, with its currency. `/kg` follows it. */
function batchPrice(batch: ConfirmedBatch, money: ReturnType<typeof useMoney>): string {
  const price = batch.effective_sale_price_rwf_per_kg;
  if (typeof price !== "number") return "—";
  return money(price);
}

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
  const [removing, setRemoving] = useState<Batch | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const removeBatch = useMutation({
    mutationFn: async (batchId: string) => {
      await apiDelete(`/batches/${batchId}`);
      return batchId;
    },
    onSuccess: async () => {
      setRemoving(null);
      setRemoveError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["batches"] }),
        queryClient.invalidateQueries({ queryKey: ["impact"] }),
      ]);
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
      <section aria-labelledby="stock-heading" className="flex flex-col gap-5">
        <StockHeader />
        <div className="card px-4">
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
      <section aria-labelledby="stock-heading" className="flex flex-col gap-5">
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
  const urgent = open.filter((batch) => (batch.loss_if_wait_1d_rwf ?? 0) >= URGENT_LOSS_RWF);
  const nothingYet = open.length === 0 && handled.length === 0 && unconfirmed.length === 0;

  return (
    <section aria-labelledby="stock-heading" className="flex flex-col gap-5">
      <StockHeader />

      {nothingYet ? null : (
        <div className="card flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div className="min-w-0">
            <FieldLabel>Money at risk tomorrow</FieldLabel>
            <div className="mt-1">
              <Figure size="xl" tone="ink">
                {money(data.money_at_risk_tomorrow_rwf ?? 0)}
              </Figure>
            </div>
            <p className="mt-1 max-w-[48ch] text-[0.8125rem] leading-relaxed text-ink-2">
              Across {open.length} open {open.length === 1 ? "batch" : "batches"}. The engine's estimate
              at each batch's price per kg, not a loss already taken.
            </p>
          </div>

          {data.urgent_count > 0 ? (
            <div className="flex shrink-0 flex-col gap-1.5 sm:items-end">
              <Button
                variant="primary"
                size="lg"
                loading={actOnAll.isPending}
                onClick={() => {
                  setBatchAction(null);
                  actOnAll.mutate(urgent);
                }}
              >
                {actOnAll.isPending ? "Recording…" : `Act on all ${data.urgent_count} urgent`}
              </Button>
              <p className="text-[0.75rem] text-ink-3 tabular sm:text-right">
                {money(data.urgent_value_rwf)} expected back
              </p>
            </div>
          ) : null}
        </div>
      )}

      {batchAction && batchAction.length > 0 ? (
        <BulkSummary outcomes={batchAction} onDismiss={() => setBatchAction(null)} />
      ) : null}

      {unconfirmed.length > 0 ? (
        <section
          aria-labelledby="unconfirmed-heading"
          className="rounded-[16px] border border-amber/40 bg-amber-tint/70 px-4 py-3.5"
        >
          <h2
            id="unconfirmed-heading"
            className="flex items-center gap-2 text-[0.9375rem] font-bold text-ink"
          >
            <Icon name="warning" size={17} className="text-amber-ink" />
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
          body="Photograph your first batch to see what to do with it, or enter one by hand."
          action={
            <Link
              to="/scan"
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-brand px-5 text-[0.9375rem] font-semibold text-white transition-colors hover:bg-brand-bright"
            >
              <Icon name="scan" size={19} />
              Scan a batch
            </Link>
          }
        />
      ) : null}

      {open.length > 0 ? (
        <section aria-labelledby="open-heading" className="flex flex-col gap-3">
          <SectionHead id="open-heading" aside={`${open.length} open`}>
            Open batches
          </SectionHead>
          <p className="text-[0.75rem] leading-relaxed text-ink-3">
            {data.sort}. Values are the engine's estimate at your selling price, not offers you have
            been given. A batch marked <span className="font-semibold">example</span> has no price of
            yours yet.
          </p>
          <ul aria-label="Open batches" className="grid gap-3 md:grid-cols-2">
            {open.map((batch) => (
              <BatchCard key={batch.batch_id} batch={batch} onRemove={setRemoving} />
            ))}
          </ul>
        </section>
      ) : null}

      {handled.length > 0 ? (
        <details className="group border-t border-rule pt-3">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-[0.875rem] font-semibold text-ink-2 transition-colors hover:text-ink">
            <span className="flex items-center gap-1.5">
              <Icon
                name="chevron-right"
                size={14}
                className="transition-transform group-open:rotate-90"
              />
              Handled this session
            </span>
            <span className="tabular text-ink-3">{handled.length}</span>
          </summary>
          <ul className="mt-1 divide-y divide-rule">
            {handled.map((batch) => (
              <li key={batch.batch_id} className="flex items-center justify-between gap-3 py-2.5">
                <span className="flex min-w-0 items-baseline gap-2 text-[0.8125rem] text-ink-2">
                  <Figure size="sm" tone="muted">
                    {kg(batch.qty_kg)}
                  </Figure>
                  <span className="truncate text-ink-3">{batch.handled_strategy ?? "handled"}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {batch.confirmed_stage ? <ConditionStamp stage={batch.confirmed_stage} size="sm" /> : null}
                  <Icon name="check" size={14} className="text-brand" />
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <Dialog
        open={removing !== null}
        onClose={() => {
          setRemoving(null);
          setRemoveError(null);
        }}
        dismissible={!removeBatch.isPending}
        ariaLabel="Remove batch"
        title="Remove this batch?"
        description={
          removing ? (
            <>
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Figure size="sm" tone="ink">
                  {kg(removing.qty_kg)}
                </Figure>
                <span className="text-ink-3">of tomatoes,</span>
                {removing.confirmed_stage ? (
                  <ConditionStamp stage={removing.confirmed_stage} size="sm" />
                ) : (
                  <span>unknown condition</span>
                )}
              </span>
              {removing.is_demo ? (
                <span className="mt-1.5 block">This is starter stock, not a batch you added.</span>
              ) : null}
            </>
          ) : null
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
                onClick={() => {
                  setRemoving(null);
                  setRemoveError(null);
                }}
                disabled={removeBatch.isPending}
              >
                Keep it
              </Button>
              <Button
                variant="danger"
                size="lg"
                full
                loading={removeBatch.isPending}
                onClick={() => removing && removeBatch.mutate(removing.batch_id)}
              >
                {removeBatch.isPending ? "Removing…" : "Remove batch"}
              </Button>
            </div>
          </div>
        }
      >
        <p className="text-[0.8125rem] leading-relaxed text-ink-2">
          {removing?.handled
            ? "Its recorded action leaves the session total. The history of both stays on record."
            : "It stops being listed and stops counting in money at risk. Its history stays on record."}
        </p>
      </Dialog>
    </section>
  );
}

function StockHeader() {
  return (
    <header className="flex flex-col gap-1">
      <h1 id="stock-heading" className="text-[1.75rem] leading-tight text-ink sm:text-[2rem]">
        Stock
      </h1>
      <p className="max-w-[48ch] text-[0.9375rem] leading-relaxed text-ink-2">
        What is in the stall right now, most money at risk first.
      </p>
    </header>
  );
}

/* ──────────────────────────────────────────────────────────────────────────
 * One batch, as a card
 * ────────────────────────────────────────────────────────────────────────── */

function BatchCard({ batch, onRemove }: { batch: ConfirmedBatch; onRemove: (batch: Batch) => void }) {
  const money = useMoney();
  const waiting = batch.loss_if_wait_1d_rwf ?? 0;
  const urgent = waiting >= URGENT_LOSS_RWF;
  const price = batchPrice(batch, money);

  return (
    <li className="card relative overflow-hidden p-3">
      <div className="flex items-start gap-3">
        <Link
          to={`/batch/${batch.batch_id}`}
          aria-label={`Open the decision for ${kg(batch.qty_kg)} of tomatoes`}
          className="flex min-w-0 flex-1 items-start gap-3 rounded-[12px] transition-colors hover:bg-sunk/40"
        >
          {batch.has_photo ? (
            <BatchPhoto
              batchId={batch.batch_id}
              alt={`The batch of ${kg(batch.qty_kg)}`}
              size="card"
            />
          ) : (
            <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-[12px] bg-brand-tint text-brand sm:h-[4.5rem] sm:w-[4.5rem]">
              <Icon name="leaf" size={24} />
            </span>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <span className="figure text-[1.125rem] text-ink">{kg(batch.qty_kg)}</span>
              <ConditionStamp stage={batch.confirmed_stage} size="sm" />
              {batch.is_demo ? <Tag tone="caution">Sample</Tag> : null}
            </div>

            <p
              title={conditionNote(batch).note}
              className="mt-1 line-clamp-2 text-[0.75rem] leading-snug text-ink-3"
            >
              {conditionNote(batch).note}
            </p>

            <p className="mt-1.5 flex flex-wrap items-baseline gap-x-1.5 text-[0.8125rem]">
              <span className="text-ink-3">Best move</span>
              <span className="font-semibold text-ink">{batch.best_move?.label ?? "—"}</span>
              <span className="text-ink-3">·</span>
              <span className="tabular text-ink-2">{price}</span>
              <Unit>/kg</Unit>
              {batch.sale_price_source === "example" ? (
                <span className="text-[0.6875rem] font-semibold text-amber-ink">example</span>
              ) : null}
            </p>

            <p className={`mt-1 flex items-center gap-1 text-[0.75rem] ${urgent ? "font-semibold text-brick-ink" : "text-ink-3"}`}>
              {urgent ? <Icon name="clock" size={12} /> : null}
              {waiting > 0 ? `Loses ${money(waiting)} a day it waits` : "Waiting costs nothing on this one"}
            </p>
          </div>

          <div className="flex shrink-0 flex-col items-end gap-1">
            <Figure size="md" tone="brand">
              {money(batch.best_move?.net_value)}
            </Figure>
            <span className="text-[0.6875rem] text-ink-3">if handled</span>
          </div>
        </Link>

        <button
          type="button"
          onClick={() => onRemove(batch)}
          aria-label={`Remove the batch of ${kg(batch.qty_kg)}`}
          className="absolute bottom-2 right-2 flex h-11 w-11 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-brick-tint hover:text-brick-ink"
        >
          <Icon name="trash" size={15} />
        </button>
      </div>
    </li>
  );
}

function BulkSummary({ outcomes, onDismiss }: { outcomes: BulkOutcome[]; onDismiss: () => void }) {
  const money = useMoney();
  const done = outcomes.filter((outcome) => outcome.ok);
  const failed = outcomes.filter((outcome) => !outcome.ok);
  const total = done.reduce((sum, outcome) => sum + (outcome.value ?? 0), 0);
  return (
    <div role="status" className="card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <Icon name="check" size={17} className="mt-[2px] text-brand" />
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
          className="shrink-0 rounded-full p-1.5 text-ink-3 transition-colors hover:bg-sunk hover:text-ink"
        >
          <Icon name="close" size={15} />
        </button>
      </div>

      {failed.length > 0 ? (
        <div role="alert" className="mt-3 rounded-[12px] border border-brick/30 bg-brick-tint/60 px-3 py-2.5">
          <p className="flex items-center gap-1.5 text-[0.8125rem] font-semibold text-brick-ink">
            <Icon name="alert" size={14} />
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
