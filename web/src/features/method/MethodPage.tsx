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
    <section aria-labelledby="method-heading" className="mx-auto flex max-w-[48rem] flex-col gap-5 pb-4">
      <Link
        to="/scan"
        className="inline-flex min-h-11 w-fit items-center gap-1.5 text-[0.875rem] font-semibold text-ink-2 transition-colors hover:text-brand"
      >
        <Icon name="arrow-left" size={16} />
        Scan
      </Link>

      <header className="flex flex-col gap-2">
        <h1 id="method-heading" className="text-[1.75rem] leading-tight text-ink sm:text-[2.125rem]">
          How SALVAGE works
        </h1>
        <p className="max-w-[54ch] text-[0.9375rem] leading-relaxed text-ink-2">
          A local vision model reads one photograph. You confirm the condition. A decision engine
          prices every route you could take. A simulation tests the whole idea against a market.
        </p>
      </header>

      <ol className="flex flex-col gap-3">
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
              <div className="flex flex-wrap gap-x-6 gap-y-2">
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

      <div className="card flex flex-col gap-2 p-4">
        <h2 className="text-[0.9375rem] font-bold text-ink">What these numbers are not</h2>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-[0.8125rem] leading-relaxed text-ink-2">
          <li>The simulation is a benchmark of the earlier design, in which the engine used the photo check's probabilities directly. This app's vendor-confirmed workflow has not been simulated.</li>
          <li>No vendor has used the app. Prices and buyers are example data, and the simulation is seeded, not measured.</li>
          <li>The photo check cannot tell you whether produce is safe to eat or how many days it will keep. You confirm every condition.</li>
          <li>The app records actions and estimates; it does not verify sales or weigh waste.</li>
        </ul>
      </div>

      <div className="flex flex-wrap gap-2">
        <Link
          to="/scan"
          className="inline-flex min-h-11 items-center gap-2 rounded-[14px] bg-brand px-5 text-[0.9375rem] font-semibold text-white transition-colors hover:bg-brand-bright"
        >
          <Icon name="camera" size={18} strokeWidth={2} />
          Scan a batch
        </Link>
        <Link
          to="/impact"
          className="inline-flex min-h-11 items-center gap-2 rounded-[14px] bg-sunk px-5 text-[0.9375rem] font-semibold text-ink transition-colors hover:bg-[#e5e7e0]"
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
    <li className="card flex flex-col gap-2 p-4 sm:p-5">
      <div className="flex items-center gap-2.5">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-tint text-brand">
          <Icon name={icon} size={19} strokeWidth={1.9} />
        </span>
        <span className="text-[0.6875rem] font-bold tracking-[0.08em] text-ink-3">{n}</span>
        <h2 className="text-[1.0625rem] font-bold text-ink">{title}</h2>
      </div>
      <p className="text-[0.875rem] leading-relaxed text-ink-2">{body}</p>
      {stat ? <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">{stat}</div> : null}
    </li>
  );
}
