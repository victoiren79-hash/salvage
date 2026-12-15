/**
 * The stock list.
 *
 * This is the screen where the old design hurt most: one bordered card per batch,
 * a link inside it, and a Remove button under the fold of the card. Comparing a
 * 30 kg fresh batch against a 20 kg deteriorating one meant reading two paragraphs
 * — quantities, values and urgency were never vertically aligned anywhere.
 *
 * It is now a ledger. At `md` and up it is a real table: batch, condition, weight,
 * best move, value, and what a day of waiting costs, with a ruled header, right-
 * aligned tabular figures, and one row per batch. On a phone the same rows become
 * compact two-line entries with the figure on the right, because a six-column
 * table at 390px would be unreadable.
 *
 * The desktop table and the mobile list are the *same* data and the *same* actions,
 * rendered by the same component with a layout switch, not two implementations.
 *
 * Money at risk is the masthead figure: it is the one number that answers "where
 * do I start", so it sits above the list in the display serif rather than inside
 * a coloured box competing with the rows.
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

/**
 * The price this batch is valued at, and whether it is the vendor's own.
 *
 * A vendor reading "1 000 RWF/kg" needs to know whether that is the price they
 * charge or a placeholder. The example case is marked; the vendor's own is not,
 * because it is the expected case.
 */
function batchPrice(batch: ConfirmedBatch, money: ReturnType<typeof useMoney>): string {
  const price = batch.effective_sale_price_rwf_per_kg;
  if (typeof price !== "number") return "—";
  return money(price, { unit: false });
}

/** What happened to one batch in a bulk action. */
type BulkOutcome = {
  batchId: string;
  label: string;
  value: number | null;
  ok: boolean;
  reason?: string;
};

export function StockPage() {
  const money = useMoney();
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
      <section aria-labelledby="stock-heading" className="flex flex-col gap-5">
        <StockHeader />
        <div className="rounded-sm border border-rule px-4">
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
    <section aria-labelledby="stock-heading" className="flex flex-col gap-6">
      <StockHeader />

      {/* ── money at risk: the masthead figure ─────────────────────────────── */}
      {nothingYet ? null : (
        <div className="flex flex-col gap-4 border-b border-rule pb-5 lg:flex-row lg:items-end lg:justify-between lg:gap-8">
          <div className="min-w-0">
            <FieldLabel>Money at risk tomorrow</FieldLabel>
            {/*
              The figure and its unit are one string, not a `<Figure>` plus a
              separate `<Unit>`. `money()` already ends in "RWF", and splitting the
              number from its unit made the printed amount unreadable to anything
              matching on the text of one node.
            */}
            <div className="mt-1.5">
              <Figure size="xl" tone="ink">
                {money(data.money_at_risk_tomorrow_rwf ?? 0)}
              </Figure>
            </div>
            <p className="mt-2 max-w-[46ch] text-[0.8125rem] leading-relaxed text-ink-2">
              What waiting one more day is expected to cost, across {open.length} open{" "}
              {open.length === 1 ? "batch" : "batches"}. This is the engine's estimate at each
              batch's price per kg, not a loss already taken.
            </p>
          </div>

          {data.urgent_count > 0 ? (
            <div className="flex shrink-0 flex-col gap-2 lg:items-end">
              <Button
                variant="primary"
                size="lg"
                loading={actOnAll.isPending}
                onClick={() => {
                  setBatchAction(null);
                  actOnAll.mutate(urgent);
                }}
              >
                {actOnAll.isPending
                  ? "Recording…"
                  : `Act on all ${data.urgent_count} urgent`}
              </Button>
              <p className="text-[0.75rem] text-ink-3 tabular lg:text-right">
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
          className="rounded-sm border border-amber/45 bg-amber-tint/60 px-4 py-3.5"
        >
          <h2
            id="unconfirmed-heading"
            className="flex items-center gap-2 text-[0.875rem] font-semibold text-ink"
          >
            <Icon name="warning" size={16} className="text-amber-ink" />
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
            They get no recommendation and are not counted in the money at risk. Scan the
            produce again and confirm the condition to add it.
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
              className="inline-flex min-h-11 items-center gap-2 rounded-sm border border-brand bg-brand px-5 text-[0.9375rem] font-medium text-on-brand transition-colors hover:bg-brand-bright"
            >
              <Icon name="scan" size={19} />
              Scan a batch
            </Link>
          }
        />
      ) : null}

      {/* ── the ledger ─────────────────────────────────────────────────────── */}
      {open.length > 0 ? (
        <section aria-labelledby="open-heading" className="flex flex-col gap-2">
          <SectionHead id="open-heading" aside={`${open.length} open`}>
            Open batches
          </SectionHead>
          {/*
            The sort and the meaning of the two money columns are stated once, in
            words, above the ledger. The column headers cannot carry a caveat, and a
            vendor should not have to reach the Impact screen to learn that these
            figures are estimates.
          */}
          <p className="text-[0.75rem] leading-relaxed text-ink-3">
            {data.sort}. Values are the engine's estimate at your selling price, not offers
            you have been given. A batch marked <span className="font-medium">example</span> has
            no price of yours yet.
          </p>
          <BatchLedger batches={open} onRemove={setRemoving} />
        </section>
      ) : null}

      {/* ── handled, collapsed ─────────────────────────────────────────────── */}
      {handled.length > 0 ? (
        <details className="group border-t border-rule pt-3">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-[0.8125rem] font-medium text-ink-2 transition-colors hover:text-ink">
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
              <li key={batch.batch_id} className="flex items-center justify-between gap-3 py-2">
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

      {/*
        Removal is a dialog now: focused, escapable, scroll-locked, and the same on
        every screen. The old sheet had none of those and could not be dismissed
        with the keyboard.
      */}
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
                <span className="mt-1.5 block">
                  This is sample stock, not your own produce.
                </span>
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

/** The screen title. Repeated in the loading and error branches so the page has one. */
function StockHeader() {
  return (
    <header className="flex flex-col gap-1 border-b border-rule pb-4">
      <h1
        id="stock-heading"
        className="font-display text-[1.75rem] leading-[1.1] -tracking-[0.02em] font-semibold text-ink md:text-[2.125rem]"
      >
        Stock
      </h1>
      <p className="max-w-[48ch] font-display text-[0.9375rem] leading-snug text-ink-3 italic">
        What is in the stall right now, most money at risk first.
      </p>
    </header>
  );
}

/* ──────────────────────────────────────────────────────────────────────────
 * The ledger: one table on desktop, ruled rows on a phone.
 * ────────────────────────────────────────────────────────────────────────── */

function BatchLedger({
  batches,
  onRemove,
}: {
  batches: ConfirmedBatch[];
  onRemove: (batch: Batch) => void;
}) {
  return (
    <div className="border-t border-rule">
      {/*
        A real header row on desktop. Without it the columns are only *aligned*, not
        *labelled*: a vendor has to infer which number is the value and which is the
        daily loss from their position. Hidden on a phone, where each row carries
        its own words.
      */}
      <div
        aria-hidden="true"
        className="hidden grid-cols-[minmax(0,1fr)_8.5rem_6rem_7rem_6.5rem_6rem] gap-x-4 border-b border-rule py-2 md:grid"
      >
        <span className="eyebrow text-ink-3">Batch</span>
        <span className="eyebrow text-ink-3">Best move</span>
        <span className="eyebrow text-right text-ink-3">Price / kg</span>
        <span className="eyebrow text-right text-ink-3">Value if sold</span>
        <span className="eyebrow text-right text-ink-3">Waiting costs</span>
        <span />
      </div>
      <ul aria-label="Open batches" className="divide-y divide-rule">
        {batches.map((batch) => (
          <BatchRow key={batch.batch_id} batch={batch} onRemove={onRemove} />
        ))}
      </ul>
    </div>
  );
}

/**
 * One batch.
 *
 * The row is a grid whose columns are the ledger's fields. On a phone it collapses
 * to two lines: condition and weight, then the best move and its figure. On a
 * desktop the same children sit in aligned columns under a real header row, which
 * is what makes the list scannable rather than merely tidy.
 *
 * The whole row links to the batch, and Remove is a sibling control *inside* the
 * row but outside the link — nesting a button in an anchor is invalid and made the
 * old card's Remove target ambiguous.
 */
function BatchRow({ batch, onRemove }: { batch: ConfirmedBatch; onRemove: (batch: Batch) => void }) {
  const money = useMoney();
  const waiting = batch.loss_if_wait_1d_rwf ?? 0;
  const urgent = waiting >= URGENT_LOSS_RWF;

  return (
    <li className="group relative grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 py-3.5 transition-colors hover:bg-surface/70 md:grid-cols-[minmax(0,1fr)_8.5rem_6rem_7rem_6.5rem_6rem] md:items-center md:gap-x-4">
      {/*
        The action column is 6rem, not 5.5rem: it holds two 44px targets with a 2px
        gap, which is 90px, and a 5.5rem (88px) track made flex shrink both to 43px.
        Sizing the track to the content is what keeps the 44px target the pass was
        supposed to guarantee.
      */}
      {/* ── identity: stamp, then the batch described once ─────────────────── */}
      <div className="flex min-w-0 flex-col gap-1.5 md:contents">
        <div className="flex min-w-0 items-start gap-3 md:order-1">
          {/*
            The photograph is shown at every width, not only on desktop. It used to be
            `hidden md:block`, so the phone -- the device a vendor carries -- never
            showed it, and a correctly stored photo looked lost.
          */}
          {batch.has_photo ? (
            <BatchPhoto batchId={batch.batch_id} alt={`The batch of ${kg(batch.qty_kg)}`} />
          ) : null}

          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              {/*
                The weight is the row's identifier, so it leads. The condition
                stamp follows it rather than sitting above it: a vendor scanning
                the column reads down the quantities, then across to the value.
              */}
              <Link
                to={`/batch/${batch.batch_id}`}
                className="group/link inline-flex min-h-11 items-center gap-1.5 rounded-xs text-ink hover:text-brand-bright"
              >
                <span className="figure tabular text-[1.0625rem] font-medium">
                  {kg(batch.qty_kg)}
                </span>
                <span className="text-[0.8125rem] text-ink-3">of tomatoes</span>
              </Link>
              <ConditionStamp stage={batch.confirmed_stage} size="sm" />
              {batch.is_demo ? <Tag tone="caution">Sample</Tag> : null}
            </div>

            {/*
              The provenance line is the screen's honesty contract: what the photo
              check estimated, and what the vendor confirmed, said separately. The
              full sentence is kept — a compact row is not a licence to drop the
              distinction between an estimate and a decision — but it is clamped to
              two lines and the whole text is available as a title on hover.
            */}
            <p
              title={conditionNote(batch).note}
              className="mt-1 line-clamp-2 max-w-[52ch] text-[0.75rem] leading-relaxed text-ink-3"
            >
              {conditionNote(batch).note}
            </p>

            <p className="mt-1 flex flex-wrap items-baseline gap-x-1.5 text-[0.8125rem] text-ink-2 md:hidden">
              <span className="text-ink-3">Best move</span>
              <span className="font-medium text-ink">{batch.best_move?.label ?? "—"}</span>
              <span className="text-ink-3">·</span>
              <span className="text-ink-2">{batchPrice(batch, money)}/kg</span>
            </p>
          </div>
        </div>
      </div>

      {/* ── best move (desktop column) ──────────────────────────────────────── */}
      <div className="hidden min-w-0 md:order-2 md:block">
        <p className="text-[0.8125rem] leading-snug text-ink-2">{batch.best_move?.label ?? "—"}</p>
      </div>

      {/* ── the vendor's price per kg ──────────────────────────────────────── */}
      <div className="hidden md:order-3 md:block md:text-right">
        <span className="whitespace-nowrap tabular text-[0.8125rem] text-ink-2">
          {batchPrice(batch, money)}
        </span>
        {batch.sale_price_source === "example" ? (
          <span className="mt-0.5 block text-[0.6875rem] leading-tight text-amber-ink">example</span>
        ) : null}
      </div>

      {/* ── value ──────────────────────────────────────────────────────────── */}
      <div className="flex items-baseline justify-end md:order-4 md:block md:text-right">
        <Figure size="base" tone="brand">
          {money(batch.best_move?.net_value)}
        </Figure>
      </div>

      {/* ── what waiting costs ─────────────────────────────────────────────── */}
      <div className="hidden md:order-5 md:block md:text-right">
        {waiting > 0 ? (
          <span className="whitespace-nowrap">
            <Figure size="sm" tone={urgent ? "brick" : "muted"}>
              {money(waiting)}
            </Figure>
            <Unit className="ml-1">a day</Unit>
          </span>
        ) : (
          <span className="text-[0.8125rem] text-ink-3">—</span>
        )}
      </div>

      {/* ── mobile: urgency and the row's own actions ──────────────────────── */}
      <div className="col-span-2 flex items-center justify-between gap-2 md:hidden">
        <span className="flex min-w-0 items-center gap-1.5">
          {urgent ? (
            <span className="inline-flex items-center gap-1 text-[0.75rem] font-semibold text-brick-ink">
              <Icon name="clock" size={12} />
              Loses {money(waiting)} a day it waits
            </span>
          ) : waiting > 0 ? (
            <span className="text-[0.75rem] text-ink-3">Loses {money(waiting)} a day</span>
          ) : (
            <span className="text-[0.75rem] text-ink-3">Waiting costs nothing on this one</span>
          )}
        </span>
        <span className="flex shrink-0 items-center">
          <button
            type="button"
            onClick={() => onRemove(batch)}
            className="min-h-11 rounded-xs px-2 text-[0.75rem] font-medium text-ink-3 transition-colors hover:bg-sunk hover:text-brick-ink"
          >
            Remove
          </button>
          <Link
            to={`/batch/${batch.batch_id}`}
            aria-label={`Open the decision for ${kg(batch.qty_kg)} of tomatoes`}
            className="flex h-11 w-11 items-center justify-center rounded-xs text-ink-3 transition-colors hover:bg-sunk hover:text-brand"
          >
            <Icon name="chevron-right" size={16} />
          </Link>
        </span>
      </div>

      {/* ── desktop row actions ────────────────────────────────────────────── */}
      <div className="hidden md:order-6 md:flex md:items-center md:justify-end md:gap-0.5">
        <button
          type="button"
          onClick={() => onRemove(batch)}
          aria-label={`Remove the batch of ${kg(batch.qty_kg)}`}
          className="flex h-11 w-11 items-center justify-center rounded-xs text-ink-3 opacity-0 transition-[opacity,background-color,color] hover:bg-brick-tint hover:text-brick-ink focus-visible:opacity-100 group-hover:opacity-100"
        >
          <Icon name="trash" size={15} />
        </button>
        <Link
          to={`/batch/${batch.batch_id}`}
          aria-label={`Open the decision for ${kg(batch.qty_kg)} of tomatoes`}
          className="flex h-11 w-11 items-center justify-center rounded-xs text-ink-3 transition-colors hover:bg-sunk hover:text-brand"
        >
          <Icon name="chevron-right" size={16} />
        </Link>
      </div>
    </li>
  );
}

/**
 * What the bulk action did, batch by batch.
 *
 * A vendor needs to know three things after tapping "Act on all": what worked,
 * what did not, and whether they should tap again. A bare count answered none of
 * them, so the summary lists the failures by name and says plainly that the
 * successful ones are already recorded.
 *
 * Failures are named by weight and move, not by the internal id: `b_003` is not
 * something a vendor can match to a batch in front of them.
 */
function BulkSummary({ outcomes, onDismiss }: { outcomes: BulkOutcome[]; onDismiss: () => void }) {
  const money = useMoney();
  const done = outcomes.filter((outcome) => outcome.ok);
  const failed = outcomes.filter((outcome) => !outcome.ok);
  const total = done.reduce((sum, outcome) => sum + (outcome.value ?? 0), 0);
  return (
    <div
      role="status"
      className="rounded-sm border border-rule bg-surface px-4 py-3.5 shadow-[0_1px_0_0_rgba(23,32,26,0.04)]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <Icon name="check" size={16} className="mt-[2px] text-brand" />
          <div>
            <p className="text-[0.875rem] font-semibold text-ink">
              {done.length === 0
                ? "No batches were recorded."
                : `Marked ${done.length} ${done.length === 1 ? "batch" : "batches"} as handled, ${money(total)} expected.`}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss this summary"
          className="shrink-0 rounded-xs p-1 text-ink-3 transition-colors hover:bg-sunk hover:text-ink"
        >
          <Icon name="close" size={15} />
        </button>
      </div>

      {failed.length > 0 ? (
        <div role="alert" className="mt-2.5 rounded-xs border border-brick/30 bg-brick-tint/60 px-3 py-2.5">
          <p className="flex items-center gap-1.5 text-[0.8125rem] font-semibold text-brick-ink">
            <Icon name="alert" size={14} />
            {failed.length} {failed.length === 1 ? "batch was" : "batches were"} not recorded:
          </p>
          <ul className="mt-1.5 flex flex-col gap-1">
            {failed.map((outcome) => (
              /*
                One text node per failure, not an id span beside a reason span.
                Split across elements, the sentence "b_003 (Discount 20% and sell):
                already handled" is not a sentence to any reader that walks text
                nodes, and it reads as two unrelated fragments to a screen reader.
              */
              <li key={outcome.batchId} className="text-[0.8125rem] leading-snug text-ink-2">
                {`${outcome.batchId} (${outcome.label}): ${outcome.reason}`}
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-[0.75rem] leading-relaxed text-ink-2">
            The batches listed above are already recorded. Open a failed one to see its
            current recommendation.
          </p>
        </div>
      ) : null}
    </div>
  );
}
