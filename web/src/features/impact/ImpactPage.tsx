/**
 * Impact: what this stall recorded, and what the engine estimated it was worth.
 *
 * Three figures and the actions behind them. No simulation, no benchmark, no
 * page of caveats: those live on `/method`, where a reader who wants the working
 * can find them. Every number here comes from an action the vendor recorded, and
 * the one line at the bottom says what it is not.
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
      <section aria-labelledby="impact-heading" className="mx-auto flex max-w-[56rem] flex-col gap-5">
        <ImpactHeader />
        <Loading label="Loading your record">
          <div className="flex flex-col gap-2.5">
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
      <section aria-labelledby="impact-heading" className="mx-auto flex max-w-[56rem] flex-col gap-5">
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
    <section aria-labelledby="impact-heading" className="mx-auto flex max-w-[56rem] flex-col gap-5">
      <ImpactHeader />
      <SessionRecord session={session.data} money={money} />
    </section>
  );
}

function ImpactHeader() {
  return (
    <header className="flex flex-col gap-1">
      <h1 id="impact-heading" className="text-[1.75rem] leading-tight text-ink sm:text-[2rem]">
        Impact
      </h1>
      <p className="max-w-[52ch] text-[0.9375rem] leading-relaxed text-ink-2">
        What you have handled at this stall, and what the engine estimated it was worth.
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
      <section aria-labelledby="session-heading" className="flex flex-col gap-4">
        <h2 id="session-heading" className="sr-only">
          This session
        </h2>
        <div className="card flex flex-col items-start gap-3 p-5">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-tint text-brand">
            <Icon name="ledger" size={24} />
          </span>
          <p className="max-w-[42ch] text-[0.9375rem] leading-relaxed text-ink-2">
            <span className="font-semibold text-ink">
              You haven't recorded any recovery actions yet.
            </span>{" "}
            Once you start managing your produce, we'll show how much value you've recovered.
          </p>
          <Link
            to="/scan"
            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-brand px-5 text-[0.9375rem] font-semibold text-white transition-colors hover:bg-brand-bright"
          >
            <Icon name="scan" size={18} />
            Scan a batch
          </Link>
        </div>
        <MethodLink />
      </section>
    );
  }

  const waiting = totals.estimated_value_lost_waiting_rwf;

  return (
    <section aria-labelledby="session-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="session-heading" className="text-[1.0625rem] font-bold text-ink">
          This session
        </h2>
        <span className="text-[0.75rem] font-semibold text-ink-3">Your own records</span>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        <Stat
          label="Expected recovery"
          value={money(totals.expected_recovered_rwf)}
          detail="The engine's estimate"
          tone="brand"
        />
        <Stat label="Actions recorded" value={String(totals.batches_handled)} detail={`${kg(totals.kg_handled)} covered`} />
        {typeof waiting === "number" ? (
          <Stat label="Waiting value protected" value={money(waiting)} detail="What waiting would have put at risk" />
        ) : (
          <Stat label="Waiting value protected" value="—" detail="Not recorded on these actions" />
        )}
      </div>

      <ul className="card divide-y divide-rule">
        {entries.map((entry) => (
          <li
            key={`${entry.batch_id}-${entry.handled_at}`}
            className="flex items-start justify-between gap-3 px-4 py-3"
          >
            <div className="min-w-0">
              <p className="text-[0.9375rem] font-semibold text-ink">
                {entry.label ?? entry.strategy}
              </p>
              <p className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-[0.8125rem] text-ink-3">
                {typeof entry.qty_kg === "number" ? <span>{kg(entry.qty_kg)}</span> : <span>Weight not recorded</span>}
                {typeof entry.sale_price_rwf_per_kg === "number" ? (
                  <span>· at {money(entry.sale_price_rwf_per_kg, { rate: entry.exchange_rate })}/kg</span>
                ) : null}
                {entry.what_if ? (
                  <span className="font-semibold text-amber-ink">· changed assumptions</span>
                ) : null}
              </p>
            </div>
            <span className="shrink-0 pt-0.5 text-[0.9375rem] font-bold tabular text-brand">
              {money(entry.net_value, { rate: entry.exchange_rate })}
            </span>
          </li>
        ))}
      </ul>

      <div className="rounded-[14px] bg-sunk/70 px-4 py-3 text-[0.8125rem] leading-relaxed text-ink-2">
        These are the engine's estimates for actions you recorded. The app does not check that an
        action was carried out and records no sale, so they are not verified revenue.
      </div>

      <MethodLink />
    </section>
  );
}

function Stat({
  label,
  value,
  detail,
  tone = "ink",
}: {
  label: string;
  value: string;
  detail: string;
  tone?: "ink" | "brand";
}) {
  return (
    <div className="card flex flex-col gap-1 p-4">
      <span className="text-[0.6875rem] font-bold tracking-[0.06em] uppercase text-ink-3">{label}</span>
      <Figure size="md" tone={tone}>
        {value}
      </Figure>
      <span className="text-[0.75rem] leading-snug text-ink-3">{detail}</span>
    </div>
  );
}

function MethodLink() {
  return (
    <Link
      to="/method"
      className="inline-flex min-h-11 w-fit items-center gap-1.5 text-[0.8125rem] font-semibold text-brand transition-colors hover:text-brand-bright"
    >
      <Icon name="info" size={15} />
      How these numbers are calculated
    </Link>
  );
}
