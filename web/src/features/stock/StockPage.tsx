import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { ApiError, apiDelete, apiGet, apiPost } from "../../api/client";
import type { Batch, BatchList } from "../../api/types";
import { BatchPhoto } from "../../components/BatchPhoto";
import { ConditionNote, conditionNote } from "../../components/ConditionNote";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { SkeletonScreen } from "../../components/Skeleton";
import { StageChip } from "../../components/StageChip";
import { STAGE_LABEL, kg, money } from "../../lib/format";

const URGENT_LOSS_RWF = 1000;

/** What happened to one batch in a bulk action. */
type BulkOutcome = {
  batchId: string;
  label: string;
  value: number | null;
  ok: boolean;
  reason?: string;
};

export function StockPage() {
  /**
   * One outcome per batch, not a single count.
   *
   * The audit found the bulk action could partially succeed and report "couldn't
   * record every batch", which tells the vendor neither which ones failed nor
   * whether retrying would double-record the ones that worked. Each batch now
   * carries its own result, and a failure names the batch and why.
   */
  const [batchAction, setBatchAction] = useState<BulkOutcome[] | null>(null);
  const [removing, setRemoving] = useState<Batch | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  /**
   * Remove one batch, after confirmation.
   *
   * The API keeps the batch's history and withdraws any recorded action from the
   * session ledger, so this is safe to offer. It is confirmed rather than one-tap
   * because removing stock is not undoable from this screen: the vendor would have
   * to scan the produce again.
   */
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
              // The list is fetched at nominal parameters, so say so explicitly and
              // pin the figure shown beside this batch: the same guard the
              // recommendation screen uses.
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
      // A failure outside the per-batch loop (the list itself). Say so and reload.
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
      <section aria-labelledby="stock-heading" className="flex flex-col gap-4">
        <h1 id="stock-heading" className="text-xl font-bold text-ink">
          Stock
        </h1>
        <SkeletonScreen label="Loading your stock" />
      </section>
    );
  }

  if (query.isError) {
    return (
      <section aria-labelledby="stock-heading" className="flex flex-col gap-4">
        <h1 id="stock-heading" className="text-xl font-bold text-ink">
          Stock
        </h1>
        <ErrorState
          message="Couldn't load your stock. Check that the server is awake, then retry."
          onRetry={() => query.refetch()}
        />
      </section>
    );
  }

  const data = query.data;
  const open = data.batches.filter((batch) => !batch.handled);
  const handled = data.batches.filter((batch) => batch.handled);
  const unconfirmed = data.unconfirmed;

  return (
    <section aria-labelledby="stock-heading" className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 id="stock-heading" className="text-xl font-bold text-ink">
          Stock
        </h1>
        <p className="text-sm text-ink-muted">{data.sort}.</p>
      </header>

      <div className="rounded-card bg-brand-deep p-4 text-white">
        <p className="text-xs font-medium uppercase tracking-wide text-white/80">Money at risk tomorrow</p>
        <p className="tabular mt-1 text-3xl font-bold">
          {money(data.money_at_risk_tomorrow_rwf ?? 0)}
        </p>
        <p className="mt-1 text-xs text-white/80">
          What waiting one more day is expected to cost, across {open.length} open{" "}
          {open.length === 1 ? "batch" : "batches"}.
        </p>
        {data.urgent_count > 0 ? (
          <button
            type="button"
            disabled={actOnAll.isPending}
            onClick={() => actOnAll.mutate(open.filter((b) => (b.loss_if_wait_1d_rwf ?? 0) >= URGENT_LOSS_RWF))}
            className="mt-3 min-h-tap w-full rounded-control bg-paper text-sm font-bold text-brand-deep disabled:opacity-50"
          >
            {actOnAll.isPending
              ? "Recording…"
              : `Act on all ${data.urgent_count} urgent (${money(data.urgent_value_rwf)})`}
          </button>
        ) : null}
        {batchAction && batchAction.length > 0 ? (
          <BulkSummary outcomes={batchAction} />
        ) : null}
      </div>

      {unconfirmed.length > 0 ? (
        <section
          aria-labelledby="unconfirmed-heading"
          className="rounded-card border border-amber bg-amber/15 p-4 text-sm text-ink"
        >
          <h2 id="unconfirmed-heading" className="font-semibold">
            {unconfirmed.length === 1
              ? "1 batch has no confirmed condition"
              : `${unconfirmed.length} batches have no confirmed condition`}
          </h2>
          <ul className="mt-2 flex flex-col gap-1">
            {unconfirmed.map((batch) => (
              <li key={batch.batch_id}>
                {kg(batch.qty_kg)} · {conditionNote(batch).note}
              </li>
            ))}
          </ul>
          <p className="mt-2">
            They get no recommendation and are not counted in the money at risk. Scan the produce
            again and confirm the condition to add it.
          </p>
        </section>
      ) : null}

      {open.length === 0 && handled.length === 0 && unconfirmed.length === 0 ? (
        <EmptyState
          icon={
            <svg viewBox="0 0 24 24" className="h-10 w-10" aria-hidden="true" focusable="false">
              <path d="M4 8.5 12 4l8 4.5v7L12 20l-8-4.5z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
            </svg>
          }
          title="No batches yet"
          body="Scan your first batch to see what to do with it."
          action={
            <Link to="/scan" className="inline-flex min-h-tap items-center rounded-control bg-brand px-4 font-medium text-white">
              Scan a batch
            </Link>
          }
        />
      ) : null}

      {open.length > 0 ? (
        <ul className="flex flex-col gap-3" aria-label="Open batches">
          {open.map((batch) => (
            <li key={batch.batch_id}>
              <div className="rounded-card bg-paper ring-1 ring-line">
                <Link
                  to={`/batch/${batch.batch_id}`}
                  className="flex min-h-tap flex-col gap-2 p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2">
                      <StageChip stage={batch.confirmed_stage} />
                      {/* Sample stock must be distinguishable from the vendor's own. */}
                      {batch.is_demo ? (
                        <span className="rounded-full bg-amber/25 px-2 py-0.5 text-[11px] font-semibold text-amber-deep">
                          Sample
                        </span>
                      ) : null}
                    </span>
                    <span className="tabular text-sm font-semibold text-ink">{kg(batch.qty_kg)}</span>
                  </div>
                  <div className="flex items-start gap-3">
                    {batch.has_photo ? (
                      <BatchPhoto batchId={batch.batch_id} alt={`The batch of ${kg(batch.qty_kg)}`} />
                    ) : null}
                    <div className="min-w-0 flex-1">
                      <ConditionNote batch={batch} />
                      <div className="mt-2 flex items-baseline justify-between gap-2">
                        <p className="text-sm text-ink">
                          Best move: <span className="font-semibold">{batch.best_move?.label ?? "—"}</span>
                        </p>
                        <span className="tabular text-sm font-bold text-brand-deep">{money(batch.best_move?.net_value)}</span>
                      </div>
                      {batch.loss_if_wait_1d_rwf && batch.loss_if_wait_1d_rwf > 0 ? (
                        <p className="text-xs font-semibold text-tomato-deep">
                          Loses about {money(batch.loss_if_wait_1d_rwf)} per day it waits
                        </p>
                      ) : (
                        <p className="text-xs text-ink-muted">Waiting costs nothing on this one.</p>
                      )}
                    </div>
                  </div>
                </Link>
                <div className="flex justify-end border-t border-line px-4 py-1">
                  <button
                    type="button"
                    onClick={() => setRemoving(batch)}
                    className="min-h-tap px-2 text-xs font-semibold text-ink-muted underline-offset-2 hover:underline"
                  >
                    Remove
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      {removing ? (
        <ConfirmRemove
          batch={removing}
          pending={removeBatch.isPending}
          error={removeError}
          onCancel={() => {
            setRemoving(null);
            setRemoveError(null);
          }}
          onConfirm={() => removeBatch.mutate(removing.batch_id)}
        />
      ) : null}

      {handled.length > 0 ? (
        <details className="rounded-card bg-card p-4">
          <summary className="flex min-h-tap cursor-pointer items-center text-sm font-semibold text-ink">
            Handled this session ({handled.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-2">
            {handled.map((batch) => (
              <li key={batch.batch_id} className="flex items-center justify-between text-sm text-ink-muted">
                <span>
                  {kg(batch.qty_kg)} · {batch.handled_strategy ?? "handled"}
                </span>
                <StageChip stage={batch.confirmed_stage} muted />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

/**
 * What the bulk action did, batch by batch.
 *
 * A vendor needs to know three things after tapping "Act on all": what worked,
 * what did not, and whether they should tap again. A bare count answered none of
 * them, so the summary lists the failures by name and says plainly that the
 * successful ones are already recorded.
 */
function BulkSummary({ outcomes }: { outcomes: BulkOutcome[] }) {
  const done = outcomes.filter((outcome) => outcome.ok);
  const failed = outcomes.filter((outcome) => !outcome.ok);
  const total = done.reduce((sum, outcome) => sum + (outcome.value ?? 0), 0);
  return (
    <div role="status" className="mt-2 flex flex-col gap-1 text-xs font-semibold text-white">
      <p>
        {done.length === 0
          ? "No batches were recorded."
          : `Marked ${done.length} ${done.length === 1 ? "batch" : "batches"} as handled, ${money(total)} expected.`}
      </p>
      {failed.length > 0 ? (
        <div role="alert" className="rounded-control bg-tomato/25 px-2 py-1 font-normal">
          <p className="font-semibold">
            {failed.length} {failed.length === 1 ? "batch was" : "batches were"} not recorded:
          </p>
          <ul className="mt-1 flex flex-col gap-0.5">
            {failed.map((outcome) => (
              <li key={outcome.batchId}>
                {outcome.batchId} ({outcome.label}): {outcome.reason}
              </li>
            ))}
          </ul>
          <p className="mt-1">
            The batches listed above are already recorded. Open a failed one to see its current
            recommendation.
          </p>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Confirm removing one batch.
 *
 * Removing stock cannot be undone from this screen, so it asks first and says what
 * happens to a recorded action. The API keeps the batch's history either way; a
 * vendor who removes a handled batch sees its value leave the session total.
 */
function ConfirmRemove({
  batch,
  pending,
  error,
  onCancel,
  onConfirm,
}: {
  batch: Batch;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const wasHandled = batch.handled;
  return (
    <div className="fixed inset-0 z-20 flex items-end bg-ink/40" role="dialog" aria-modal="true" aria-label="Remove batch">
      <div className="w-full rounded-t-card bg-paper p-5">
        <h2 className="text-base font-bold text-ink">Remove this batch?</h2>
        <p className="mt-1 text-sm text-ink-muted">
          {kg(batch.qty_kg)} of tomatoes, {STAGE_LABEL[batch.confirmed_stage ?? ""] ?? "unknown condition"}.
          {batch.is_demo ? " This is sample stock, not your own produce." : ""}
        </p>
        <p className="mt-2 text-xs text-ink-muted">
          {wasHandled
            ? "Its recorded action leaves the session total. The history of both stays on record."
            : "It stops being listed and stops counting in money at risk. Its history stays on record."}
        </p>
        {error ? (
          <p role="alert" className="mt-2 text-sm font-semibold text-tomato-deep">
            {error}
          </p>
        ) : null}
        <div className="mt-4 flex flex-col gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={onConfirm}
            className="min-h-tap rounded-control bg-tomato-deep text-sm font-bold text-white disabled:opacity-50"
          >
            {pending ? "Removing…" : "Remove batch"}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={onCancel}
            className="min-h-tap rounded-control border border-line text-sm font-semibold text-ink disabled:opacity-50"
          >
            Keep it
          </button>
        </div>
      </div>
    </div>
  );
}
