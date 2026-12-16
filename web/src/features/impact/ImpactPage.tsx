/**
 * Impact: what this stall recorded, and what the engine estimated it was worth.
 *
 * One headline figure, two supporting ones, and the actions behind them. No
 * simulation, no benchmark, no page of caveats: those live on `/method`, where a
 * reader who wants the working can find them. Every number here comes from an
 * action the vendor recorded, and the line at the bottom says what it is not.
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
          <div className="flex flex-col gap-2.5 border-y border-rule py-8">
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
    <header className="flex flex-col gap-3 border-b-2 border-ink pb-5">
      <p className="eyebrow text-tomato-ink">The record</p>
      <h1 id="impact-heading" className="font-display text-[2.5rem] leading-[0.95] font-medium text-ink sm:text-[3.25rem]">
        Impact
      </h1>
      <p className="max-w-[48ch] text-[0.9375rem] leading-relaxed text-ink-2">
        What you have handled, and what the engine estimated it was worth.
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
        <div className="flex flex-col items-start gap-4 border-y border-rule py-12">
          <span
            aria-hidden="true"
            className="flex h-14 w-14 items-center justify-center border border-ink text-ink"
          >
            <Icon name="ledger" size={24} strokeWidth={1.7} />
          </span>
          <p className="max-w-[42ch] text-[1.125rem] leading-relaxed text-ink-2">
            <span className="font-display text-[1.5rem] text-ink">You haven't recorded any recovery actions yet.</span>{" "}
            Once you start managing your produce, we'll show how much value you've recovered.
          </p>
          <Link
            to="/scan"
            className="inline-flex min-h-14 items-center gap-2 border border-brand bg-brand px-6 text-[0.8125rem] font-semibold uppercase tracking-[0.06em] text-on-brand transition-colors hover:bg-brand-bright"
          >
            <Icon name="camera" size={17} strokeWidth={2} />
            Scan a batch
          </Link>
        </div>
        <MethodLink />
      </section>
    );
  }

  const waiting = totals.estimated_value_lost_waiting_rwf;

  return (
    <section aria-labelledby="session-heading" className="flex flex-col gap-7">
      <h2 id="session-heading" className="sr-only">
        This session
      </h2>

      <div className="sheet px-5 py-5 sm:px-6">
        <p className="eyebrow text-ink-3">Expected recovery</p>
        <div className="mt-2">
          <Figure size="xl" tone="ink">
            {money(totals.expected_recovered_rwf)}
          </Figure>
        </div>
        <p className="mt-1.5 text-[0.75rem] uppercase tracking-[0.08em] text-ink-3">The engine's estimate</p>

        <dl className="mt-5 grid grid-cols-2 gap-6 border-t border-rule pt-4">
          <div>
            <dt className="eyebrow text-ink-3">Actions recorded</dt>
            <dd className="mt-1.5 flex items-baseline gap-2">
              <Figure size="md" tone="ink">
                {String(totals.batches_handled)}
              </Figure>
              <span className="text-[0.75rem] text-ink-3">{kg(totals.kg_handled)} covered</span>
            </dd>
          </div>
          <div>
            <dt className="eyebrow text-ink-3">Waiting value protected</dt>
            <dd className="mt-1.5">
              {typeof waiting === "number" ? (
                <Figure size="md" tone="brand">
                  {money(waiting)}
                </Figure>
              ) : (
                <>
                  <Figure size="md" tone="muted">
                    —
                  </Figure>
                  <span className="ml-1.5 text-[0.6875rem] text-ink-3">not recorded</span>
                </>
              )}
            </dd>
          </div>
        </dl>
      </div>

      <section aria-labelledby="actions-heading" className="flex flex-col">
        <div className="flex items-baseline justify-between gap-3 border-b-2 border-ink pb-2">
          <h2 id="actions-heading" className="eyebrow text-ink">
            Recorded actions
          </h2>
          <span className="text-[0.6875rem] font-medium uppercase tracking-[0.08em] text-ink-3">Your own records</span>
        </div>
        <ul className="border-b border-rule">
          {entries.map((entry) => (
            <li
              key={`${entry.batch_id}-${entry.handled_at}`}
              className="flex items-center justify-between gap-4 border-t border-rule py-3.5 first:border-t-0"
            >
              <div className="min-w-0">
                <p className="text-[0.9375rem] font-semibold text-ink">
                  {entry.label ?? entry.strategy}
                </p>
                <p className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-[0.75rem] text-ink-3">
                  {typeof entry.qty_kg === "number" ? <span>{kg(entry.qty_kg)}</span> : <span>Weight not recorded</span>}
                  {typeof entry.sale_price_rwf_per_kg === "number" ? (
                    <span>· at {money(entry.sale_price_rwf_per_kg, { rate: entry.exchange_rate })}/kg</span>
                  ) : null}
                  {entry.what_if ? <span className="font-semibold text-amber-ink">· changed assumptions</span> : null}
                </p>
              </div>
              <span className="figure tabular shrink-0 text-[1.25rem] font-medium text-brand">
                {money(entry.net_value, { rate: entry.exchange_rate })}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <p className="max-w-[64ch] border-l-2 border-rule-strong pl-3 text-[0.75rem] leading-relaxed text-ink-3">
        These are the engine's estimates for actions you recorded. The app does not check that an
        action was carried out and records no sale, so they are not verified revenue.
      </p>

      <MethodLink />
    </section>
  );
}

function MethodLink() {
  return (
    <Link
      to="/method"
      className="inline-flex min-h-11 w-fit items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-tomato-ink transition-colors hover:text-tomato-deep"
    >
      <Icon name="info" size={15} strokeWidth={2} />
      How these numbers are calculated
    </Link>
  );
}
