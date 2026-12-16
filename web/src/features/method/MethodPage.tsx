/**
 * How SALVAGE works, for the reader who wants the working.
 *
 * This is not the vendor's page: it is where the model's measured accuracy, the
 * engine's decision rule, and the simulation's headline result live. Each figure
 * is read from a committed file, never typed into the page. The simulation is
 * labelled as a benchmark of the earlier design, not as this app's results.
 */

import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import type { ReactNode } from "react";
import { apiGet } from "../../api/client";
import type { ModelCard, SimHeadline } from "../../api/types";
import { Icon } from "../../design/Icon";
import { Figure } from "../../design/Type";
import { percent, signedPercent } from "../../lib/format";

async function loadCommitted<T>(name: string): Promise<T> {
  const response = await fetch(`/sim/${name}`);
  if (!response.ok) throw new Error(`missing ${name}`);
  return (await response.json()) as T;
}

export function MethodPage() {
  const headline = useQuery({
    queryKey: ["sim", "headline"],
    queryFn: () => loadCommitted<SimHeadline>("headline.json"),
    retry: 0,
  });
  const model = useQuery({
    queryKey: ["model", "card"],
    queryFn: () => apiGet<ModelCard>("/scan/model"),
    retry: 0,
    staleTime: Infinity,
  });

  const sim = headline.data;
  const card = model.data;
  const gain = sim ? signedPercent(sim.summary.gain_vs_baseline.revenue_pct.mean, 1) : null;
  const binned = sim ? percent(sim.summary.gain_vs_baseline.binned_reduction_pct.mean, 1) : null;
  const accuracy = card ? Math.round(card.accuracy * 100) : null;

  return (
    <section aria-labelledby="method-heading" className="mx-auto flex max-w-[60rem] flex-col gap-7 pb-4">
      <Link
        to="/scan"
        className="inline-flex min-h-11 w-fit items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-ink-2 transition-colors hover:text-tomato-ink"
      >
        <Icon name="arrow-left" size={15} />
        Scan
      </Link>

      <header className="flex flex-col gap-3 border-b-2 border-ink pb-5">
        <p className="eyebrow text-tomato-ink">The working</p>
        <h1 id="method-heading" className="font-display text-[2.5rem] leading-[0.95] font-medium text-ink sm:text-[3.5rem]">
          How SALVAGE works
        </h1>
        <p className="max-w-[56ch] text-[0.9375rem] leading-relaxed text-ink-2">
          A local vision model reads one photograph. You confirm the condition. A decision engine
          prices every route you could take. A simulation tests the whole idea against a market.
        </p>
      </header>

      <ol className="flex flex-col">
        <Step
          n="01"
          icon="camera"
          title="The photo check"
          body="A MobileNetV3-Small classifier, exported to ONNX and run by the API. It abstains when it is not sure: below 0.6 confidence or a 0.2 margin, it names no condition."
          stat={
            accuracy !== null ? (
              <>
                <Figure size="lg" tone="brand">
                  {accuracy}%
                </Figure>
                <span className="text-[0.75rem] text-ink-3">
                  accuracy on {card?.test_images ?? "held-out"} photographs it had never seen
                </span>
              </>
            ) : null
          }
        />
        <Step
          n="02"
          icon="ledger"
          title="The decision engine"
          body="Pure Python, no web or ML imports. For the condition you confirmed it values seven routes — full price, three discounts, processor, feed, compost — after the costs each one carries. It also computes what one more day of waiting costs and the price at which the answer flips."
          stat={
            <span className="text-[0.8125rem] leading-relaxed text-ink-3">
              Your selling price drives every retail figure. Processor and feed prices are configured
              assumptions, not offers.
            </span>
          }
        />
        <Step
          n="03"
          icon="scan"
          title="The simulation"
          body={
            sim
              ? `${sim.n_runs.toLocaleString("en-GB")} seeded vendor-runs of ${sim.timeline.days.length} days each. It compares the engine against selling and binning, across the same arriving stock.`
              : "1,000 seeded vendor-runs compare the engine against selling and binning, across the same arriving stock."
          }
          stat={
            gain && binned ? (
              <div className="flex flex-wrap gap-x-8 gap-y-2">
                <span className="flex flex-col">
                  <Figure size="lg" tone="brand">
                    {gain}
                  </Figure>
                  <span className="text-[0.75rem] text-ink-3">income vs sell-and-bin</span>
                </span>
                <span className="flex flex-col">
                  <Figure size="lg" tone="brand">
                    {binned}
                  </Figure>
                  <span className="text-[0.75rem] text-ink-3">less produce binned</span>
                </span>
              </div>
            ) : null
          }
        />
      </ol>

      <div className="border-l-2 border-tomato bg-tomato-tint/50 px-4 py-4 sm:px-5">
        <h2 className="font-display text-[1.5rem] leading-none text-ink">What these numbers are not</h2>
        <ul className="mt-3 flex list-disc flex-col gap-1.5 pl-5 text-[0.8125rem] leading-relaxed text-ink-2">
          <li>The simulation is a benchmark of the earlier design, in which the engine used the photo check's probabilities directly. This app's vendor-confirmed workflow has not been simulated.</li>
          <li>No vendor has used the app. Prices and buyers are example data, and the simulation is seeded, not measured.</li>
          <li>The photo check cannot tell you whether produce is safe to eat or how many days it will keep. You confirm every condition.</li>
          <li>The app records actions and estimates; it does not verify sales or weigh waste.</li>
        </ul>
      </div>

      <div className="flex flex-wrap gap-2">
        <Link
          to="/scan"
          className="inline-flex min-h-14 items-center gap-2 border border-brand bg-brand px-5 text-[0.8125rem] font-semibold uppercase tracking-[0.06em] text-on-brand transition-colors hover:bg-brand-bright"
        >
          <Icon name="camera" size={17} strokeWidth={2} />
          Scan a batch
        </Link>
        <Link
          to="/impact"
          className="inline-flex min-h-14 items-center gap-2 border border-ink px-5 text-[0.8125rem] font-semibold uppercase tracking-[0.06em] text-ink transition-colors hover:bg-sunk"
        >
          See your impact
        </Link>
      </div>

      <p className="text-[0.75rem] leading-relaxed text-ink-3">
        The full evaluation, the simulation code and its result files are in the repository:
        ml/artifacts/eval.json, sim/, and docs/eval-report.md.
      </p>
    </section>
  );
}

function Step({
  n,
  icon,
  title,
  body,
  stat,
}: {
  n: string;
  icon: "camera" | "ledger" | "scan";
  title: string;
  body: string;
  stat?: ReactNode;
}) {
  return (
    <li className="grid gap-4 border-t border-rule py-6 last:border-b sm:grid-cols-[5rem_minmax(0,1fr)]">
      <div className="flex items-start gap-2">
        <span className="font-display text-[1.5rem] leading-none text-tomato-ink">{n}</span>
      </div>
      <div className="flex flex-col gap-2">
        <h2 className="flex items-center gap-2.5 font-display text-[1.75rem] leading-none text-ink">
          <Icon name={icon} size={19} strokeWidth={1.9} className="text-ink-3" />
          {title}
        </h2>
        <p className="max-w-[68ch] text-[0.875rem] leading-relaxed text-ink-2">{body}</p>
        {stat ? <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">{stat}</div> : null}
      </div>
    </li>
  );
}
