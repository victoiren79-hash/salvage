/**
 * How SALVAGE works, for the reader who wants the working.
 *
 * The model's measured accuracy, the decision rule, and the simulation's
 * headline. Every figure is read from a committed file.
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
        className="inline-flex min-h-11 w-fit items-center gap-2 text-[0.8125rem] font-semibold text-ink-2 transition-colors hover:text-brand"
      >
        <Icon name="arrow-left" size={16} strokeWidth={2} />
        Scan
      </Link>

      <header className="flex flex-col gap-2.5">
        <p className="eyebrow flex items-center gap-2.5 text-brand">
          <span aria-hidden="true" className="h-px w-6 bg-[linear-gradient(90deg,#F0B45C,transparent)]" />
          The working
        </p>
        <h1 id="method-heading" className="font-display text-[2.35rem] leading-[1.04] font-medium text-ink sm:text-[3.1rem]">
          How SALVAGE works
        </h1>
        <p className="max-w-[56ch] text-[0.9375rem] leading-relaxed text-ink-2">
          A local vision model reads one photograph and selects its condition. You can override it.
          A decision engine prices every route. A simulation tests the idea against a market.
        </p>
      </header>

      <ol className="flex flex-col gap-3">
        <Step
          n="01"
          icon="camera"
          title="The photo check"
          body="A MobileNetV3-Small classifier, exported to ONNX and run by the API. It recognises tomato, apple, banana, strawberry and avocado, and abstains when it is not sure: below 0.6 confidence or a 0.2 margin, it names no condition. The app then shows its closest match as a best guess, with the confidence, and uses it. You can change it before adding the crate."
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
          body="Pure Python, no web or ML imports. For the condition in use it values seven routes — full price, three discounts, processor, feed, compost — after the costs each one carries. It computes what a day of waiting costs and the price at which the answer flips."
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

      <div className="rounded-[22px] border border-amber/20 bg-amber/[0.08] px-5 py-5">
        <h2 className="font-display text-[1.4rem] leading-tight text-ink">What these numbers are not</h2>
        <ul className="mt-3 flex list-disc flex-col gap-1.5 pl-5 text-[0.8125rem] leading-relaxed text-ink-2">
          <li>The simulation is a benchmark of the earlier design, in which the engine used the photo check's probabilities directly. This app's workflow, where the photo check selects the condition and the vendor can override it, has not been simulated.</li>
          <li>No vendor has used the app. Prices and buyers are example data, and the simulation is seeded, not measured.</li>
          <li>The photo check cannot tell you whether produce is safe to eat or how many days it will keep. The vendor can override the condition before the batch enters stock.</li>
          <li>The app records actions and estimates; it does not verify sales or weigh waste.</li>
        </ul>
      </div>

      <div className="flex flex-wrap gap-2.5">
        <Link
          to="/scan"
          className="inline-flex min-h-14 items-center gap-2 rounded-[16px] bg-[linear-gradient(140deg,#F8CD80,#E29A3F)] px-5 text-[0.9375rem] font-semibold text-on-brand shadow-[0_14px_30px_-12px_rgba(240,180,92,0.55)] transition-transform hover:-translate-y-px"
        >
          <Icon name="camera" size={18} strokeWidth={2} />
          Scan a batch
        </Link>
        <Link
          to="/impact"
          className="inline-flex min-h-14 items-center gap-2 rounded-[16px] border border-white/10 bg-white/[0.04] px-5 text-[0.9375rem] font-semibold text-ink transition-colors hover:bg-white/[0.07]"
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
    <li className="card p-5 sm:p-6">
      <div className="flex items-start gap-4">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] border border-brand/20 bg-brand/10 text-brand">
          <Icon name={icon} size={20} strokeWidth={1.9} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2.5">
            <span className="text-[0.6875rem] font-bold tracking-[0.14em] text-ink-3">{n}</span>
            <h2 className="font-display text-[1.35rem] leading-tight text-ink">{title}</h2>
          </div>
          <p className="mt-1.5 max-w-[68ch] text-[0.875rem] leading-relaxed text-ink-2">{body}</p>
          {stat ? <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">{stat}</div> : null}
        </div>
      </div>
    </li>
  );
}
