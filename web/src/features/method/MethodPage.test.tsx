import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ModelCard, SimHeadline } from "../../api/types";
import { MethodPage } from "./MethodPage";

/**
 * /method is where the technical claims live: the photo check's measured
 * accuracy, the decision engine's inputs, and the simulation's result. Each
 * figure comes from a committed file or the API, never from a constant in the
 * page, and the simulation is labelled as a benchmark of an earlier design.
 */

const reply = (ok: boolean, status: number, body: unknown) =>
  ({ ok, status, json: async () => body }) as unknown as Response;

const MODEL: ModelCard = {
  model_version: "mobilenet_v3_small-tomato-v1",
  test_images: 154,
  accuracy: 0.4481,
  per_class: {
    fresh: { support: 21, precision: 0.4048, recall: 0.8095 },
    deteriorating: { support: 33, precision: 0.2429, recall: 0.5152 },
    severe: { support: 100, precision: 0.8333, recall: 0.35 },
  },
  confidence_test: { threshold: 0.6, coverage: 0.487, accuracy_on_covered: 0.52 },
  thresholds: { human_check_below_confidence: 0.6, min_margin: 0.2 },
  statement: "The photo check is a visual estimate, not a food-safety assessment.",
  split: "January batch (held out); originals only",
  note: "",
};

const headline = {
  simulated: true,
  design: "earlier_design",
  n_runs: 1000,
  notes: "",
  summary: {
    runs: 1000,
    revenue_rwf: {},
    binned_kg: {},
    gain_vs_baseline: {
      revenue_pct: { mean: 12.34, p05: 8, p95: 16 },
      binned_reduction_pct: { mean: 18.2, p05: 12, p95: 24 },
    },
    share_sold_at_discount_pct: { mean: 40, p05: 30, p95: 50 },
  },
  timeline: {
    run: 1,
    days: [
      { day: 1, baseline_revenue_rwf: 0, salvage_revenue_rwf: 0 },
      { day: 2, baseline_revenue_rwf: 0, salvage_revenue_rwf: 0 },
    ],
  },
} as unknown as SimHeadline;

function serve(headlineReply: "ok" | "fail" = "ok", modelReply: "ok" | "fail" = "ok") {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/sim/headline.json")) {
        return headlineReply === "ok"
          ? reply(true, 200, headline)
          : reply(false, 404, { detail: "missing" });
      }
      if (url.endsWith("/scan/model")) {
        return modelReply === "ok" ? reply(true, 200, MODEL) : reply(false, 503, { detail: "offline" });
      }
      throw new Error(`unexpected request: ${url}`);
    }),
  );
}

function renderMethod() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MethodPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("How SALVAGE works: the measured photo check", () => {
  it("prints the model's own accuracy and test-set size", async () => {
    serve();
    renderMethod();

    expect(await screen.findByText("45%")).toBeVisible();
    expect(screen.getByText(/accuracy on 154 photographs it had never seen/)).toBeVisible();
  });

  it("states the abstention rule, not just the model name", async () => {
    serve();
    renderMethod();
    expect(await screen.findByText(/below 0.6 confidence or a 0.2 margin/i)).toBeVisible();
    expect(screen.getByText(/You confirm every condition/i)).toBeVisible();
  });

  it("shows no accuracy figure when the model card cannot be read", async () => {
    serve("ok", "fail");
    renderMethod();
    expect(await screen.findByText("The decision engine")).toBeVisible();
    expect(screen.queryByText("45%")).toBeNull();
    expect(screen.queryByText(/accuracy on 154 photographs/)).toBeNull();
  });
});

describe("How SALVAGE works: the simulation", () => {
  it("prints the committed gain and binned reduction", async () => {
    serve();
    renderMethod();

    expect(await screen.findByText("+12.3%")).toBeVisible();
    expect(screen.getByText("income vs sell-and-bin")).toBeVisible();
    expect(screen.getByText("18.2%")).toBeVisible();
    expect(screen.getByText("less produce binned")).toBeVisible();
    expect(screen.getByText(/1,000 seeded vendor-runs of 2 days each/)).toBeVisible();
  });

  it("says the simulation benchmarks an earlier design, not this app", async () => {
    serve();
    renderMethod();

    const not = (await screen.findByRole("heading", { name: "What these numbers are not" })).closest(
      "div",
    ) as HTMLElement;
    expect(within(not).getByText(/benchmark of the earlier design/i)).toBeVisible();
    expect(within(not).getByText(/vendor-confirmed workflow has not been simulated/i)).toBeVisible();
    expect(within(not).getByText(/No vendor has used the app/i)).toBeVisible();
    expect(within(not).getByText(/does not verify sales or weigh waste/i)).toBeVisible();
  });

  it("shows no simulated gain when the result file is unavailable", async () => {
    serve("fail");
    renderMethod();
    expect(await screen.findByText("The decision engine")).toBeVisible();
    expect(screen.queryByText("+12.3%")).toBeNull();
    // The fallback states the run count only; it does not invent a result.
    expect(screen.getByText(/1,000 seeded vendor-runs/)).toBeVisible();
  });
});

describe("How SALVAGE works: navigation", () => {
  it("leads back to Scan and to the stall's own record", async () => {
    serve();
    renderMethod();
    expect(await screen.findByRole("link", { name: "Scan a batch" })).toHaveAttribute("href", "/scan");
    expect(screen.getByRole("link", { name: "See your impact" })).toHaveAttribute("href", "/impact");
    expect(screen.getByRole("link", { name: "Scan" })).toHaveAttribute("href", "/scan");
  });
});
