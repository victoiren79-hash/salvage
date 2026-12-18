/**
 * Impact: what this stall recorded, and what the engine estimated it was worth.
 *
 * One warm headline, three supporting figures, then the actions behind them.
 * The simulation lives on /method.
 */

import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { apiGet } from "../../api/client";
import type { Impact } from "../../api/types";
import { Icon } from "../../design/Icon";
import { ErrorState, Loading, SkeletonLine } from "../../design/Feedback";
import { Figure } from "../../design/Type";
import { useMoney, type FormatOptions } from "../../lib/currency";
import { kg } from "../../lib/format";

export function ImpactPage() {
  const money = useMoney();
  const session = useQuery({ queryKey: ["impact"], queryFn: () => apiGet<Impact>("/impact"), retry: 0 });

  if (session.isPending) {
    return (
      <section aria-labelledby="impact-heading" className="mx-auto flex w-full max-w-[56rem] flex-col gap-6">
        <ImpactHeader />
        <Loading label="Loading your record">
          <div className="card flex flex-col gap-3 p-6">
            <SkeletonLine width="35%" />
            <SkeletonLine width="85%" />
            <SkeletonLine width="70%" />
          </div>
        </Loading>
      </section>
    );
  }

  if (session.isError) {
    return (
      <section aria-labelledby="impact-heading" className="mx-auto flex w-full max-w-[56rem] flex-col gap-6">
        <ImpactHeader />
        <ErrorState
          title="Your record did not load"
          message="The server did not answer with this stall's recorded actions."
          onRetry={() => void session.refetch()}
        />
      </section>
    );
  }

  return (
    <section aria-labelledby="impact-heading" className="mx-auto flex w-full max-w-[56rem] flex-col gap-6">
      <ImpactHeader />
      <SessionRecord session={session.data} money={money} />
    </section>
  );
}

function ImpactHeader() {
  return (
    <header className="flex flex-col gap-2.5">
      <p className="eyebrow flex items-center gap-2.5 text-brand">
        <span aria-hidden="true" className="h-px w-6 bg-[linear-gradient(90deg,#F0B45C,transparent)]" />
        The record
      </p>
      <h1 id="impact-heading" className="font-display text-[2.35rem] leading-[1.04] font-medium text-ink sm:text-[3rem]">
        Impact
      </h1>
      <p className="max-w-[48ch] text-[0.9375rem] leading-relaxed text-ink-2">
        What you handled, and what the engine estimated it was worth.
      </p>
    </header>
  );
}

function SessionRecord({
  session,
  money,
}: {
  session: Impact;
  money: (value: number | null | undefined, options?: FormatOptions) => string;
}) {
  const totals = session.totals;
  const entries = session.session_ledger;

  if (entries.length === 0) {
    return (
      <section aria-labelledby="session-heading" className="flex flex-col gap-5">
        <h2 id="session-heading" className="sr-only">
          This session
        </h2>
        <div className="card flex flex-col items-start gap-4 px-6 py-12">
          <span
            aria-hidden="true"
            className="flex h-14 w-14 items-center justify-center rounded-[18px] border border-brand/20 bg-brand/10 text-brand"
          >
            <Icon name="ledger" size={25} strokeWidth={1.8} />
          </span>
          <p className="max-w-[42ch] text-[1rem] leading-relaxed text-ink-2">
            <span className="font-display text-[1.4rem] text-ink">You haven't recorded any recovery actions yet.</span>{" "}
            Once you start moving produce, the value you recover appears here.
          </p>
          <Link
            to="/scan"
            className="inline-flex min-h-14 items-center gap-2 rounded-[16px] bg-[linear-gradient(140deg,#F8CD80,#E29A3F)] px-5 text-[0.9375rem] font-semibold text-on-brand shadow-[0_14px_30px_-12px_rgba(240,180,92,0.55)] transition-transform hover:-translate-y-px"
          >
            <Icon name="camera" size={18} strokeWidth={2} />
            Scan a batch
          </Link>
        </div>
        <MethodLink />
      </section>
    );
  }

  const waiting = totals.estimated_value_lost_waiting_rwf;

  return (
    <section aria-labelledby="session-heading" className="flex flex-col gap-6">
      <h2 id="session-heading" className="sr-only">
        This session
      </h2>

      <div className="relative overflow-hidden rounded-[26px] border border-brand/20 bg-[linear-gradient(145deg,rgba(240,180,92,0.16),rgba(116,214,161,0.06))] px-5 py-6 shadow-[0_30px_60px_-30px_rgba(240,180,92,0.35)] sm:px-7">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-16 -top-20 h-64 w-64 rounded-full bg-[radial-gradient(circle,rgba(240,180,92,0.2),transparent_66%)]"
        />
        <div className="relative">
          <p className="text-[0.8125rem] font-semibold text-ink-2">Expected recovery</p>
          <div className="mt-2">
            <Figure size="xl" tone="ink">
              {money(totals.expected_recovered_rwf)}
            </Figure>
          </div>
          <p className="mt-2 text-[0.75rem] text-ink-3">The engine's estimate.</p>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <div className="rounded-[18px] border border-white/[0.07] bg-white/[0.035] px-4 py-3.5">
          <dt className="text-[0.75rem] font-medium text-ink-3">Actions recorded</dt>
          <dd className="mt-1 flex items-baseline gap-2">
            <Figure size="base" tone="ink">
              {String(totals.batches_handled)}
            </Figure>
            <span className="text-[0.75rem] text-ink-3">{kg(totals.kg_handled)} covered</span>
          </dd>
        </div>
        <div className="rounded-[18px] border border-white/[0.07] bg-white/[0.035] px-4 py-3.5">
          <dt className="text-[0.75rem] font-medium text-ink-3">Waiting value protected</dt>
          <dd className="mt-1">
            {typeof waiting === "number" ? (
              <Figure size="base" tone="brand">
                {money(waiting)}
              </Figure>
            ) : (
              <>
                <Figure size="base" tone="muted">
                  —
                </Figure>
                <span className="ml-1.5 text-[0.6875rem] text-ink-3">not recorded</span>
              </>
            )}
          </dd>
        </div>
        <div className="rounded-[18px] border border-white/[0.07] bg-white/[0.035] px-4 py-3.5">
          <dt className="text-[0.75rem] font-medium text-ink-3">Session</dt>
          <dd className="mt-1 text-[0.8125rem] font-semibold text-ink">Your own records</dd>
        </div>
      </dl>

      <section aria-labelledby="actions-heading" className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-3 px-1">
          <h2 id="actions-heading" className="eyebrow text-ink-3">
            Recorded actions
          </h2>
          <span className="text-[0.75rem] text-ink-3">{entries.length} total</span>
        </div>
        <ul className="flex flex-col gap-2">
          {entries.map((entry) => (
            <li
              key={`${entry.batch_id}-${entry.handled_at}`}
              className="flex items-center justify-between gap-4 rounded-[18px] border border-white/[0.07] bg-white/[0.03] px-4 py-3.5"
            >
              <div className="min-w-0">
                <p className="text-[0.9rem] font-semibold text-ink">{entry.label ?? entry.strategy}</p>
                <p className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-[0.75rem] text-ink-3">
                  {typeof entry.qty_kg === "number" ? <span>{kg(entry.qty_kg)}</span> : <span>Weight not recorded</span>}
                  {typeof entry.sale_price_rwf_per_kg === "number" ? (
                    <span>· at {money(entry.sale_price_rwf_per_kg, { rate: entry.exchange_rate })}/kg</span>
                  ) : null}
                  {entry.what_if ? <span className="font-semibold text-amber-ink">· changed assumptions</span> : null}
                </p>
              </div>
              <span className="figure tabular shrink-0 text-[1.2rem] text-brand">
                {money(entry.net_value, { rate: entry.exchange_rate })}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <p className="max-w-[64ch] text-[0.75rem] leading-relaxed text-ink-3">
        These are the engine's estimates for actions you recorded. The app does not check that an action
        was carried out and records no sale, so they are not verified revenue.
      </p>

      <MethodLink />
    </section>
  );
}

function MethodLink() {
  return (
    <Link
      to="/method"
      className="inline-flex min-h-11 w-fit items-center gap-1.5 text-[0.8125rem] font-semibold text-brand transition-colors hover:text-brand-bright"
    >
      <Icon name="info" size={15} strokeWidth={2} />
      How these numbers are calculated
    </Link>
  );
}
