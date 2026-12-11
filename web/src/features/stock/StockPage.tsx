import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { apiGet } from "../../api/client";
import type { BatchList } from "../../api/types";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { SkeletonScreen } from "../../components/Skeleton";
import { StageChip } from "../../components/StageChip";
import { kg, money } from "../../lib/format";

export function StockPage() {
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
      </div>

      {open.length === 0 && handled.length === 0 ? (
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
              <Link
                to={`/batch/${batch.batch_id}`}
                className="flex min-h-tap flex-col gap-2 rounded-card bg-paper p-4 ring-1 ring-line"
              >
                <div className="flex items-center justify-between gap-2">
                  <StageChip stage={batch.top_stage} />
                  <span className="tabular text-sm font-semibold text-ink">{kg(batch.qty_kg)}</span>
                </div>
                <div className="flex items-baseline justify-between gap-2">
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
              </Link>
            </li>
          ))}
        </ul>
      ) : null}

      {handled.length > 0 ? (
        <details className="rounded-card bg-card p-4">
          <summary className="cursor-pointer text-sm font-semibold text-ink">
            Handled this session ({handled.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-2">
            {handled.map((batch) => (
              <li key={batch.batch_id} className="flex items-center justify-between text-sm text-ink-muted">
                <span>
                  {kg(batch.qty_kg)} · {batch.handled_strategy ?? "handled"}
                </span>
                <StageChip stage={batch.top_stage} muted />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
