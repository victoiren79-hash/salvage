import { useQuery } from "@tanstack/react-query";
import { apiGet } from "../../api/client";
import type {
  Impact,
  Misspecification,
  Sensitivity,
  SensitivityRow,
  SimDesign,
  SimHeadline,
  Stat,
  ValueOfModel,
} from "../../api/types";
import { SimulatedTag } from "../../components/SimulatedTag";
import { Icon } from "../../design/Icon";
import { ErrorState, Loading, SkeletonLine } from "../../design/Feedback";
import { Definition, DefinitionList, Figure } from "../../design/Type";
import { useMoney, type FormatOptions } from "../../lib/currency";
import { kg, percent, signedPercent, localizeRwf } from "../../lib/format";

/**
 * The committed simulation results, served as static JSON from /public/sim
 * (the plan's fallback: Impact never depends on a cold backend).
 */
async function loadCommitted<T>(name: string): Promise<T> {
  const response = await fetch(`/sim/${name}`);
  if (!response.ok) throw new Error(`missing ${name}`);
  return (await response.json()) as T;
}

/**
 * Plain names for the swept assumptions. Each row sweeps its own factors, so the
 * factor is read from the data and shown in its cell, never in a shared header.
 */
const SWEPT: { parameter: SensitivityRow["parameter"]; label: string }[] = [
  { parameter: "shelf_life_speed", label: "How fast produce spoils" },
  { parameter: "discount_boost", label: "How much a discount lifts sales" },
  { parameter: "processor_price", label: "Processor price per kg" },
];

/**
 * The one workflow the words on this page describe: the earlier design, in which the
 * engine used the photo check's probabilities directly. The app now gives the engine the
 * vendor's confirmed condition, and that workflow is not simulated. Every result file has
 * to say it simulates the earlier design; one that does not is not shown under these words.
 */
const SIMULATED_WORKFLOW: SimDesign["id"] = "engine_on_photo_check_probabilities";

/** 5th and 95th percentile of the same per-run distribution the card's value averages. */
const range = (stat: Stat) => `5th–95th percentile: ${signedPercent(stat.p05)} to ${signedPercent(stat.p95)}.`;

export function ImpactPage() {
  const money = useMoney();
  /**
   * The vendor's own record is fetched first and independently of the benchmark.
   *
   * The page used to wait for four simulation files before it would render anything,
   * so a vendor who had not yet recorded an action was made to wait for -- and then
   * shown -- a long simulation they had no part in. The session ledger is this
   * vendor's actual data; it does not depend on those files and must not be gated
   * on them.
   */
  const session = useQuery({ queryKey: ["impact"], queryFn: () => apiGet<Impact>("/impact"), retry: 0 });
  const headline = useQuery({ queryKey: ["sim", "headline"], queryFn: () => loadCommitted<SimHeadline>("headline.json") });
  const sensitivity = useQuery({ queryKey: ["sim", "sensitivity"], queryFn: () => loadCommitted<Sensitivity>("sensitivity.json") });
  const misspec = useQuery({ queryKey: ["sim", "misspecification"], queryFn: () => loadCommitted<Misspecification>("misspecification.json") });
  const model = useQuery({ queryKey: ["sim", "value"], queryFn: () => loadCommitted<ValueOfModel>("value_of_model.json") });

  const retryAll = () => {
    void headline.refetch();
    void sensitivity.refetch();
    void misspec.refetch();
    void model.refetch();
  };

  if (session.isPending) {
    return (
      <section aria-labelledby="impact-heading" className="flex flex-col gap-6">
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
      <section aria-labelledby="impact-heading" className="flex flex-col gap-6">
        <ImpactHeader />
        <ErrorState
          title="Your record did not load"
          message="The server did not answer with this stall's recorded actions."
          onRetry={() => void session.refetch()}
        />
      </section>
    );
  }

  if (headline.isPending || sensitivity.isPending || misspec.isPending || model.isPending) {
    return (
      <section aria-labelledby="impact-heading" className="flex flex-col gap-6">
        <ImpactHeader />
        <SessionRecord session={session.data} money={money} />
        <Loading label="Loading the simulation results">
          <div className="grid gap-5 md:grid-cols-2">
            {[0, 1].map((column) => (
              <div key={column} className="flex flex-col gap-2.5 rounded-sm border border-rule p-4">
                <SkeletonLine width="35%" />
                <SkeletonLine width="85%" />
                <SkeletonLine width="70%" />
              </div>
            ))}
          </div>
        </Loading>
      </section>
    );
  }

  if (headline.isError || sensitivity.isError || misspec.isError || model.isError) {
    return (
      <section aria-labelledby="impact-heading" className="flex flex-col gap-6">
        <ImpactHeader />
        <SessionRecord session={session.data} money={money} />
        <ErrorState
          title="The simulation results did not load"
          message="These are committed files rather than a live calculation, so this is usually a deploy or network problem, not a simulation error."
          detail="Results are generated by sim/run_all.py."
          onRetry={retryAll}
        />
      </section>
    );
  }
  if (!sensitivity.data || !misspec.data || !model.data || !headline.data) {
    return null; // covered by the pending and error branches above
  }

  const sim = headline.data;
  const sens = sensitivity.data;
  const mis = misspec.data;
  const modelData = model.data;
  // The words below describe one workflow. They are only shown for files that say they simulate it.
  if ([sim.design, sens.design, mis.design, modelData.design].some((design) => design?.id !== SIMULATED_WORKFLOW)) {
    return (
      <section aria-labelledby="impact-heading" className="flex flex-col gap-6">
        <ImpactHeader />
        <ErrorState
          title="These results cannot be shown"
          message="These simulation results do not say which workflow they simulate, so they are not shown."
          detail="Each result file states the workflow it simulates; see sim/run_all.py."
          onRetry={retryAll}
        />
      </section>
    );
  }

  const summary = sim.summary;
  // One run follows one vendor for as many days as the timeline has, and every
  // RWF figure on this screen is per run. It is not a week.
  const days = sim.timeline.days.length;
  const runs = sim.n_runs.toLocaleString("en-GB");
  const vsBase = summary.gain_vs_baseline;
  const vsRule = summary.gain_vs_rule_of_thumb;
  const base = summary.revenue_rwf.baseline.mean;
  const salv = summary.revenue_rwf.salvage.mean;
  const rule = summary.revenue_rwf.rule_of_thumb?.mean;
  const maxBar = Math.max(base, salv) * 1.05;
  // The cards average each run's own gain. A reader who divides the two bars gets
  // this instead, so each income card says both rather than only the larger one.
  const gapBetweenAverages = (other: number) => signedPercent(100 * (salv / other - 1), 1);
  // What the simulated arm is called comes from the files, which say what they simulate.
  const design = sim.design;
  const earlier = design.label.toLowerCase();

  return (
    <section aria-labelledby="impact-heading" className="flex flex-col gap-8">
      <ImpactHeader
        lead="What you have handled at this stall, and the engine's estimate of what each action was worth."
      />

      {/*
        The vendor's own record is the page. It is what "Impact" means to the person
        who runs the stall: what they handled, and what it was worth in the engine's
        estimate. The simulation below is a benchmark of an earlier design, kept for
        anyone who wants the context, and folded away so it is never mistaken for the
        vendor's own results -- and never shown at all until the vendor opens it.
      */}
      <SessionRecord session={session.data} money={money} />

      <details className="group border-t border-rule pt-4">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-[0.8125rem] font-medium text-ink-2">
          <span className="min-w-0">
            Simulation benchmark: an earlier design, compared with selling and binning
            <span className="mt-1 block text-[0.75rem] font-normal leading-relaxed text-ink-3">
              Simulated, not your results. {localizeRwf(sim.notes ?? "", money)}
            </span>
          </span>
          <Icon
            name="chevron-down"
            size={15}
            className="shrink-0 text-ink-3 transition-transform group-open:rotate-180"
          />
        </summary>

        <div className="flex flex-col gap-8 pt-4">

      {/*
        The scope statement comes first and is set as editorial prose, not as a
        warning box: it is the frame the rest of the page is read in, and a reader
        who skips it would take every figure below for a measurement of this app.
      */}
      <section aria-labelledby="scope-heading" className="border-l-2 border-amber pl-4 md:pl-5">
        <h2
          id="scope-heading"
          className="font-display text-[1.125rem] leading-snug font-semibold -tracking-[0.01em] text-ink md:text-[1.25rem]"
        >
          A benchmark of the {earlier}, not a result of this app
        </h2>
        <p className="mt-2 max-w-[68ch] text-[0.875rem] leading-relaxed text-ink-2">
          {localizeRwf(design.description, money)}
        </p>
        <p className="mt-2 max-w-[68ch] text-[0.8125rem] leading-relaxed text-ink-3">
          Everything simulated on this page is kept as a benchmark of that design. It is not a measured
          outcome of the app you are using, and no vendor has used either version. The only figures from
          this app are the actions recorded in the session, further down.
        </p>
      </section>

      {/* ── income comparison ────────────────────────────────────────────── */}
      <section aria-labelledby="compare-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-rule pb-2">
          <h2 id="compare-heading" className="font-display text-[1.125rem] leading-tight font-semibold text-ink">
            Simulated income per vendor over {days} days
          </h2>
          <SimulatedTag />
        </div>
        <p className="max-w-[68ch] text-[0.8125rem] leading-relaxed text-ink-2">
          Income is what the vendor takes in: stall sales plus bulk sales to buyers after transport. Compost would
          count only as the disposal fee it avoids. No other costs are deducted.
        </p>
        <p className="max-w-[68ch] text-[0.8125rem] leading-relaxed text-ink-2">
          Every arm sells the same arriving stock. Sales and spoilage are random, and each arm draws its own.
        </p>

        <div className="mt-1 flex flex-col gap-3.5">
          <Bar label="Sell and bin" value={base} max={maxBar} tone="brick" />
          <Bar label={design.label} value={salv} max={maxBar} tone="brand" />
          {rule !== undefined ? (
            <p className="text-[0.8125rem] text-ink-2">
              A vendor who just discounts on feel:{" "}
              <span className="tabular font-semibold text-ink">{money(rule)}</span>
            </p>
          ) : null}
        </div>
      </section>

      {/* ── the four headline metrics ────────────────────────────────────── */}
      <div className="flex flex-col gap-2">
        <p className="text-[0.75rem] text-ink-3">
          Simulated estimates for the {earlier}, each averaged over {runs} runs of {days} days:
        </p>
        <div className="grid gap-px border border-rule bg-rule sm:grid-cols-2">
          <Metric
            compare="vs sell-and-bin"
            label="More income"
            value={signedPercent(vsBase.revenue_pct.mean, 1)}
            detail={`Average of each run's own gain; the two averages differ by ${gapBetweenAverages(base)}. ${range(vsBase.revenue_pct)}`}
          />
          <Metric
            compare="vs sell-and-bin"
            label="Less binned"
            value={percent(vsBase.binned_reduction_pct.mean, 1)}
            detail={`Share of the kg that sell-and-bin bins that the ${earlier} does not bin. ${summary.binned_kg.salvage.mean.toFixed(0)} kg binned per run with the ${earlier}, ${summary.binned_kg.baseline.mean.toFixed(0)} kg with sell-and-bin.`}
          />
          {vsRule ? (
            <>
              <Metric
                compare="vs discount-by-feel"
                label="More income"
                value={signedPercent(vsRule.revenue_pct.mean, 1)}
                detail={
                  rule === undefined
                    ? `Average of each run's own gain. ${range(vsRule.revenue_pct)}`
                    : `Average of each run's own gain; the two averages differ by ${gapBetweenAverages(rule)}. ${range(vsRule.revenue_pct)}`
                }
              />
              <Metric
                compare="vs discount-by-feel"
                label="Less binned"
                value={percent(vsRule.binned_reduction_pct.mean, 1)}
                detail={`Share of the kg binned by the discount-by-feel vendor that the ${earlier} does not bin. ${range(vsRule.binned_reduction_pct)}`}
              />
            </>
          ) : null}
        </div>
      </div>

      {/* ── value of the model ───────────────────────────────────────────── */}
      <section aria-labelledby="model-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-rule pb-2">
          <h2 id="model-heading" className="font-display text-[1.125rem] leading-tight font-semibold text-ink">
            What the engine was told
          </h2>
          <SimulatedTag />
        </div>
        <p className="max-w-[68ch] text-[0.8125rem] leading-relaxed text-ink-2">{localizeRwf(modelData.headline, money)}</p>
        {/*
          The table scrolls horizontally on a phone rather than compressing three
          columns into an unreadable stack. `role="region"` with a name and a
          `tabIndex` makes the scroll box reachable by keyboard: an overflow
          container that cannot take focus can be scrolled by touch but not by
          keyboard, which is the usual way a "responsive table" becomes unusable.
        */}
        <div
          role="region"
          aria-label="Value of the model, in a table"
          tabIndex={0}
          className="-mx-1 overflow-x-auto px-1 focus-visible:outline-2 focus-visible:outline-brand-bright"
        >
          <table className="w-full min-w-[30rem] border-collapse text-left text-[0.8125rem]">
            <thead>
              <tr className="border-b border-rule-strong">
                <th scope="col" className="eyebrow py-2 pr-3 text-ink-3">
                  What the engine is told
                </th>
                <th scope="col" className="eyebrow py-2 text-right text-ink-3">
                  Income per {days} days
                </th>
                <th scope="col" className="eyebrow py-2 pl-3 text-right text-ink-3">
                  vs sell-and-bin
                </th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-rule">
                <td className="py-2.5 pr-3 text-ink-2">No photo check: every batch read as deteriorating</td>
                <td className="whitespace-nowrap py-2.5 text-right tabular text-ink">
                  {money(modelData.no_model.revenue_mean)}
                </td>
                <td className="whitespace-nowrap py-2.5 pl-3 text-right tabular text-ink-2">
                  {signedPercent(modelData.no_model.gain_vs_baseline_pct, 1)}
                </td>
              </tr>
              <tr className="border-b border-rule bg-brand-tint/40">
                <td className="py-2.5 pr-3 font-medium text-ink">The photo check's probabilities</td>
                <td className="whitespace-nowrap py-2.5 text-right tabular font-semibold text-ink">
                  {money(modelData.real_model.revenue_mean)}
                </td>
                <td className="whitespace-nowrap py-2.5 pl-3 text-right tabular font-semibold text-brand">
                  {signedPercent(modelData.real_model.gain_vs_baseline_pct, 1)}
                </td>
              </tr>
              <tr>
                <td className="py-2.5 pr-3 text-ink-2">The true condition every time, treated as certain</td>
                <td className="whitespace-nowrap py-2.5 text-right tabular text-ink">
                  {money(modelData.oracle.revenue_mean)}
                </td>
                <td className="whitespace-nowrap py-2.5 pl-3 text-right tabular text-ink-2">
                  {signedPercent(modelData.oracle.gain_vs_baseline_pct, 1)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="text-[0.6875rem] leading-relaxed text-ink-3">
          {modelData.n_runs} runs. The last column compares the two averages, so it is not the same statistic as the
          cards above.
        </p>
        <p className="max-w-[68ch] text-[0.8125rem] leading-relaxed text-ink-2">
          This app also gives the engine one condition, treated as certain: the one the vendor confirmed. The last
          row is the closest match to the app, and it assumes that condition is always right and that the top
          recommendation is always followed. How often a vendor confirms correctly has not been measured, so none
          of these rows is a result for the app.
        </p>
      </section>

      {/* ── sensitivity ──────────────────────────────────────────────────── */}
      <section aria-labelledby="holds-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-rule pb-2">
          <h2 id="holds-heading" className="font-display text-[1.125rem] leading-tight font-semibold text-ink">
            Does the {earlier}'s gain hold up?
          </h2>
          <SimulatedTag />
        </div>
        <p className="max-w-[68ch] text-[0.8125rem] leading-relaxed text-ink-2">
          The simulated world is changed while the engine keeps its configured assumptions ({mis.n_runs} runs).
        </p>
        <p className="max-w-[68ch] text-[0.8125rem] leading-relaxed text-ink-2">{localizeRwf(mis.headline, money)}</p>

        <p className="eyebrow mt-1 text-ink-3">Extra income vs sell-and-bin when one assumption changes</p>
        <div
          role="region"
          aria-label="Sensitivity to one changed assumption, in a table"
          tabIndex={0}
          className="-mx-1 overflow-x-auto px-1 focus-visible:outline-2 focus-visible:outline-brand-bright"
        >
          <table className="w-full border-collapse text-left text-[0.8125rem]">
            <thead>
              <tr className="border-b border-rule-strong">
                <th scope="col" className="eyebrow py-2 font-medium text-ink-3">
                  Assumption
                </th>
                <th scope="col" colSpan={5} className="eyebrow py-2 text-right font-medium text-ink-3">
                  Set to (× the configured value)
                </th>
              </tr>
            </thead>
            <tbody>
              {SWEPT.map(({ parameter, label }) => {
                const row = sens.rows.filter((r) => r.parameter === parameter);
                return (
                  <tr key={parameter} className="border-b border-rule last:border-0">
                    <th scope="row" className="py-2 pr-3 text-left font-normal text-ink-2">
                      {label}
                    </th>
                    {row.map((cell) => (
                      <td
                        key={`${parameter}-${cell.value}`}
                        className="px-1 py-2 text-right"
                        style={{ backgroundColor: heat(cell.gain_pct) }}
                        title={`${label} set to ×${cell.value}: ${signedPercent(cell.gain_pct, 1)} income vs sell-and-bin`}
                      >
                        <span className="block tabular font-semibold text-ink">
                          {signedPercent(cell.gain_pct, 1)}
                        </span>{" "}
                        <span className="block tabular text-[0.6875rem] text-ink-2">×{cell.value}</span>
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="max-w-[68ch] text-[0.6875rem] leading-relaxed text-ink-3">
          Each cell changes one assumption for the simulated world and for the engine's own expectations alike
          ({sens.n_runs} runs). The number carries the meaning; the colour is only a second cue.
        </p>
      </section>

      {/* ── the day-by-day run ───────────────────────────────────────────── */}
      <section aria-labelledby="timeline-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-rule pb-2">
          <h2 id="timeline-heading" className="font-display text-[1.125rem] leading-tight font-semibold text-ink">
            One run, day by day
          </h2>
          <SimulatedTag />
        </div>
        <p className="max-w-[68ch] text-[0.8125rem] leading-relaxed text-ink-2">
          The first of the {runs} runs. It shows one run, not an average. Bar height is the income that arm
          earned that day: stall sales, plus a bulk sale on the day it happens. A bulk sale is the buyer's
          price after transport for a processor or feed buyer, and for compost the disposal fee it avoids.
          No other costs are deducted.
        </p>
        <Timeline
          days={sim.timeline.days}
          label={`Income per day over ${days} days in one simulated run: sell-and-bin versus the ${earlier}`}
          arm={design.label}
        />
      </section>

        </div>
      </details>

      {/* ── the key ──────────────────────────────────────────────────────── */}
      {/*
        The heading is a direct child of the section, so `heading.parentElement`
        is the section itself and the whole key sits inside it. Wrapping the
        heading in a header row elsewhere moved the list outside that element and
        split the card in two.
      */}
      <section aria-labelledby="key-heading" className="flex flex-col gap-3">
        <h2
          id="key-heading"
          className="border-b border-rule pb-2 font-display text-[1.0625rem] leading-tight font-semibold text-ink"
        >
          What these numbers are
        </h2>
        <DefinitionList>
          <Definition term="Simulated income and binned kilograms">
            Outcomes of the seeded simulation of the {earlier}, under stated assumptions, one vendor over {days} days
            per run. No vendor took part, and the app's current workflow is not simulated.
          </Definition>
          <Definition term="Simulated difference in binned kilograms">
            In the simulation, the share of kilograms that sell-and-bin bins, or leaves unsold after {days} days,
            that the {earlier} does not bin. It is not a measure of waste the app has prevented.
          </Definition>
          <Definition term="Estimated value of recorded actions">
            The engine's estimate of what the options marked as handled are worth, at the selling price each batch
            carried when it was acted on, if the batches are handled that way. It is not a sale.
          </Definition>
          <Definition term="Recorded vendor revenue and measured waste prevented" tone="serious">
            This prototype has neither. It does not record real sales or weigh real waste.
          </Definition>
        </DefinitionList>
      </section>

      <p className="border-t border-rule pt-3 text-[0.6875rem] leading-relaxed text-ink-3">
        The model's accuracy is measured separately on held-out photos; none of those measurements are on this screen.{" "}
        <span className="font-semibold text-ink-2">ml/artifacts/eval.json</span>
      </p>
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────────────────
 * The vendor's own record
 * ────────────────────────────────────────────────────────────────────────── */

/**
 * What this stall has actually recorded, and nothing else.
 *
 * This is the first thing on Impact, and the only part of the page that describes
 * the vendor rather than a simulation. Before the first action it says so plainly:
 * there is no benchmark to mistake for a result, because the benchmark is not on
 * this part of the page at all.
 *
 * Every figure here comes from a recorded action and is an engine *estimate*: the
 * app does not observe a sale, weigh waste, or check that the action was carried
 * out. The copy says that, and no total is labelled as revenue.
 */
function SessionRecord({
  session,
  money,
}: {
  session: Impact;
  /** `useMoney()`'s formatter: one currency for every figure on the page. */
  money: (value: number | null | undefined, options?: FormatOptions) => string;
}) {
  const totals = session.totals;
  const entries = session.session_ledger;
  return (
    <section aria-labelledby="session-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2
          id="session-heading"
          className="font-display text-[1.25rem] leading-tight font-semibold -tracking-[0.01em] text-ink"
        >
          This session (this stall)
        </h2>
        <span className="eyebrow text-ink-3">Your own records</span>
      </div>
      <p className="max-w-[68ch] text-[0.8125rem] leading-relaxed text-ink-2">
        Actions recorded against your own batches, each with the engine's estimate of what the option is worth if
        the batch is handled that way. The estimate uses your selling price and the condition you confirmed. The app
        does not check that the action was carried out and records no sale: these are not recorded sales, not
        simulation results, and they are not compared with what you would have earned anyway. The ledger covers
        only the actions your own account recorded.
      </p>

      {entries.length === 0 ? (
        /*
          The state every new stall starts in. It says what will appear and nothing
          more: no zeroes dressed as results, and no benchmark standing in for work
          the vendor has not done.
        */
        <div className="flex items-start gap-2.5 rounded-xs border border-dashed border-rule-strong px-3.5 py-3">
          <Icon name="ledger" size={16} className="mt-[2px] shrink-0 text-ink-3" />
          <p className="text-[0.8125rem] leading-relaxed text-ink-2">
            <span className="font-medium text-ink">You haven't recorded any recovery actions yet.</span>{" "}
            Once you start managing your produce, we'll show how much value you've recovered.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <ul className="divide-y divide-rule border-y border-rule">
            {entries.map((entry) => (
              <li
                key={`${entry.batch_id}-${entry.handled_at}`}
                className="flex items-baseline justify-between gap-4 py-2.5"
              >
                <span className="min-w-0 text-[0.8125rem] text-ink">
                  {`${entry.batch_id}: ${entry.label ?? entry.strategy}`}
                  {/* The weight the figure was computed for. Shown beside the value so
                      the two obviously describe the same thing, even if the batch has
                      been corrected since. */}
                  {typeof entry.qty_kg === "number" ? (
                    <span className="text-ink-3"> ({kg(entry.qty_kg)})</span>
                  ) : (
                    <span className="text-ink-3"> (weight not recorded)</span>
                  )}
                  {/* The price this figure was computed at. Editing the batch's price
                      afterwards does not change it, so it is shown beside the value. */}
                  {typeof entry.sale_price_rwf_per_kg === "number" ? (
                    <span className="text-ink-3">
                      {" "}
                      at {money(entry.sale_price_rwf_per_kg, { rate: entry.exchange_rate })}/kg
                    </span>
                  ) : null}
                  {/* An action recorded against a what-if price must say so: the
                      figure is an estimate at a hypothetical, not at example prices. */}
                  {entry.what_if ? (
                    <span className="ml-1 font-semibold text-amber-ink">(changed assumptions)</span>
                  ) : null}
                </span>
                {/*
                  Converted at the rate recorded with *this* action, not the current
                  one. An action recorded under an older rate keeps its own USD figure,
                  which is the whole point of storing the rate beside the value.
                */}
                <span className="tabular shrink-0 font-medium text-brand">
                  {money(entry.net_value, { rate: entry.exchange_rate })}
                </span>
              </li>
            ))}
          </ul>

          <div className="flex flex-col gap-1.5 pt-1">
            <div className="flex items-baseline justify-between gap-4">
              <span className="text-[0.875rem] font-semibold text-ink">
                Estimated value of these actions
              </span>
              <Figure size="md" tone="brand">
                {money(totals.expected_recovered_rwf)}
              </Figure>
            </div>
            <div className="flex items-baseline justify-between gap-4">
              <span className="text-[0.8125rem] text-ink-3">
                Actions recorded
              </span>
              <span className="tabular text-[0.875rem] font-medium text-ink">
                {totals.batches_handled}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-4">
              <span className="text-[0.8125rem] text-ink-3">Weight covered by these actions</span>
              <span className="tabular text-[0.875rem] font-medium text-ink">
                {kg(totals.kg_handled)}
              </span>
            </div>
            {/*
              What waiting would have cost, from the figures stored with the actions.
              A vendor who acted has already avoided it: it is the reason to act, not a
              loss this stall has taken, and the sentence says so.
            */}
            {typeof totals.estimated_value_lost_waiting_rwf === "number" ? (
              <div className="flex items-baseline justify-between gap-4">
                <span className="text-[0.8125rem] text-ink-3">
                  Estimated value lost through waiting
                </span>
                <span className="tabular text-[0.875rem] font-medium text-ink">
                  {money(totals.estimated_value_lost_waiting_rwf)}
                </span>
              </div>
            ) : null}
            {typeof totals.estimated_value_lost_waiting_rwf === "number" ? (
              <p className="text-[0.75rem] leading-relaxed text-ink-3">
                What one more day of waiting was expected to cost on each batch when you acted, summed. Because you
                acted, this is the value waiting would have put at risk, not a loss you have taken. It is frozen
                with each action, so a later correction to a batch does not change it.
              </p>
            ) : null}
            {(totals.actions_without_recorded_quantity ?? 0) > 0 ? (
              <p className="text-[0.75rem] leading-relaxed text-ink-3">
                {totals.actions_without_recorded_quantity} earlier{" "}
                {totals.actions_without_recorded_quantity === 1 ? "action has" : "actions have"} no
                recorded weight, so their kilograms are not included above.
              </p>
            ) : null}
            {(totals.actions_without_recorded_waiting_loss ?? 0) > 0 ? (
              <p className="text-[0.75rem] leading-relaxed text-ink-3">
                {totals.actions_without_recorded_waiting_loss} earlier{" "}
                {totals.actions_without_recorded_waiting_loss === 1 ? "action was" : "actions were"} recorded
                before the waiting cost was stored, so the waiting figure does not include them.
              </p>
            ) : null}
          </div>
        </div>
      )}
    </section>
  );
}

/* ──────────────────────────────────────────────────────────────────────────
 * Header
 * ────────────────────────────────────────────────────────────────────────── */

/**
 * The page header.
 *
 * It no longer carries the "Simulated" stamp. That tag used to sit beside the page
 * title and apply to everything under it -- including the stall's own ledger -- so
 * the very first thing a vendor read on their own record was "Simulated ... No
 * vendor took part". The tag now belongs to the benchmark disclosure, which is the
 * only simulated material on the page, and it carries the tag itself.
 */
function ImpactHeader({ lead }: { lead?: string }) {
  return (
    <header className="flex flex-col gap-2 border-b border-rule pb-4">
      <h1
        id="impact-heading"
        className="font-display text-[1.75rem] leading-[1.1] -tracking-[0.02em] font-semibold text-ink md:text-[2.125rem]"
      >
        Impact
      </h1>
      {lead ? (
        <p className="max-w-[68ch] font-display text-[0.875rem] leading-relaxed text-ink-3 italic">{lead}</p>
      ) : null}
    </header>
  );
}

/* ──────────────────────────────────────────────────────────────────────────
 * Pieces
 * ────────────────────────────────────────────────────────────────────────── */

function Bar({
  label,
  value,
  max,
  tone,
}: {
  label: string;
  value: number;
  max: number;
  tone: "brick" | "brand";
}) {
  const money = useMoney();
  const width = Math.max(2, Math.round((value / max) * 100));
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[0.8125rem] text-ink-2">{label}</span>
        <span className="tabular text-[0.875rem] font-semibold text-ink">{money(value)}</span>
      </div>
      <div className="mt-1.5 h-3.5 w-full overflow-hidden rounded-xs bg-sunk">
        <div
          className={`h-full rounded-xs ${tone === "brick" ? "bg-brick/75" : "bg-brand"}`}
          style={{ width: `${width}%` }}
        />
      </div>
    </div>
  );
}

/**
 * A headline figure with the vendor it is compared with, so no card needs
 * "baseline" to mean something.
 *
 * The value is one text node and its container also holds the comparison, the
 * label and the detail, so the figure and its explanation stay together as one
 * block for a reader and for the tests that pin this page's arithmetic.
 */
function Metric({
  compare,
  label,
  value,
  detail,
}: {
  compare: string;
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="flex flex-col gap-1 bg-paper px-4 py-3.5">
      <span className="text-[0.6875rem] font-medium tracking-[0.04em] uppercase text-ink-3">
        {compare}
      </span>
      <span className="text-[0.8125rem] font-medium text-ink">{label}</span>
      <p className="figure tabular text-[1.625rem] leading-none font-semibold text-ink">{value}</p>
      <p className="mt-0.5 text-[0.6875rem] leading-relaxed text-ink-3">{detail}</p>
    </div>
  );
}

/**
 * A heat tint for the sensitivity grid. Green for a gain, amber near zero, brick
 * for a loss; the printed number is the signal and this is only a second cue.
 */
function heat(gain: number): string {
  if (gain >= 40) return "rgba(28, 102, 64, 0.22)";
  if (gain >= 25) return "rgba(28, 102, 64, 0.14)";
  if (gain >= 10) return "rgba(28, 102, 64, 0.07)";
  if (gain >= 0) return "rgba(198, 133, 26, 0.14)";
  return "rgba(163, 49, 31, 0.14)";
}

/**
 * The day-by-day run.
 *
 * Two bars per day, drawn from the committed timeline. The axis is labelled with RWF
 * at its maximum so a bar's height means something, and the legend names the arms
 * from the file rather than from text typed here.
 */
function Timeline({
  days,
  label,
  arm,
}: {
  days: SimHeadline["timeline"]["days"];
  label: string;
  arm: string;
}) {
  const money = useMoney();
  const max = Math.max(...days.flatMap((d) => [d.baseline_revenue_rwf, d.salvage_revenue_rwf]), 1);
  const width = 640;
  const plotTop = 8;
  const plotBottom = 142;
  const plotHeight = plotBottom - plotTop;
  const slot = (width - 24) / days.length;
  const barWidth = Math.max(3, slot * 0.36);

  return (
    <figure className="mt-1">
      <svg
        viewBox={`0 0 ${width} 168`}
        className="h-44 w-full"
        role="img"
        aria-label={label}
        preserveAspectRatio="none"
      >
        {/* Horizontal guides at the top and middle of the plot. */}
        {[0, 0.5, 1].map((fraction) => {
          const y = plotBottom - plotHeight * fraction;
          return (
            <line
              key={fraction}
              x1={0}
              y1={y}
              x2={width}
              y2={y}
              stroke="#D5CDBA"
              strokeWidth={fraction === 0 ? 1 : 0.5}
              strokeDasharray={fraction === 0 ? undefined : "3 3"}
            />
          );
        })}

        {days.map((day, index) => {
          const x = 12 + index * slot;
          const baseHeight = (day.baseline_revenue_rwf / max) * plotHeight;
          const salvHeight = (day.salvage_revenue_rwf / max) * plotHeight;
          return (
            <g key={day.day}>
              <rect
                x={x}
                y={plotBottom - baseHeight}
                width={barWidth}
                height={baseHeight}
                fill="#A3311F"
                fillOpacity={0.62}
              />
              <rect
                x={x + barWidth + 1}
                y={plotBottom - salvHeight}
                width={barWidth}
                height={salvHeight}
                fill="#14472C"
                fillOpacity={0.9}
              />
            </g>
          );
        })}
      </svg>

      <figcaption className="mt-1 flex justify-between text-[0.6875rem] text-ink-3">
        <span>Day 1</span>
        <span className="tabular">0 – {money(max)} a day</span>
        <span>Day {days.length}</span>
      </figcaption>

      <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.6875rem] text-ink-2">
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-2.5 w-2 rounded-xs bg-brick/70" /> Sell and bin
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-2.5 w-2 rounded-xs bg-brand" /> {arm}
        </span>
        <span className="flex items-center gap-1 text-ink-3">
          <Icon name="info" size={11} />
          One run, not an average
        </span>
      </p>
    </figure>
  );
}
