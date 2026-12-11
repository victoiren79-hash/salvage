import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Impact, Misspecification, Sensitivity, SensitivityRow, SimHeadline, ValueOfModel } from "../../api/types";
import { ImpactPage } from "./ImpactPage";

/**
 * The screen is rendered against the committed simulation files themselves
 * (web/public/sim), not against sample data, so these tests fail when a label
 * drifts from its calculation or a figure stops matching the regenerated output.
 */

/** A file in this repo, found by walking up from the working directory. */
function repoFile(...parts: string[]): string {
  let dir = process.cwd();
  for (;;) {
    const candidate = resolve(dir, ...parts);
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`${parts.join("/")} not found above ${process.cwd()}`);
    dir = parent;
  }
}

function committed<T>(name: string): T {
  return JSON.parse(readFileSync(repoFile("web", "public", "sim", name), "utf8")) as T;
}

const headline = committed<SimHeadline>("headline.json");
const sensitivity = committed<Sensitivity>("sensitivity.json");
const misspec = committed<Misspecification>("misspecification.json");
const model = committed<ValueOfModel>("value_of_model.json");
const summary = headline.summary;
const days = headline.timeline.days.length;

const emptyLedger: Impact = {
  simulated: true,
  headline: null,
  totals: { batches_handled: 0, kg_handled: 0, expected_recovered_rwf: 0 },
  session_ledger: [],
};

/** What the API returns after two demo actions. Stands in for the server, not for simulation data. */
const LEDGER_TOTAL = 15_756.64;
const twoActions: Impact = {
  ...emptyLedger,
  totals: { batches_handled: 2, kg_handled: 38, expected_recovered_rwf: LEDGER_TOTAL },
  session_ledger: [
    {
      batch_id: "b_001",
      strategy: "processor",
      label: "Sell to the processor",
      net_value: 15_356.64,
      handled_at: "2026-12-11T17:44:53Z",
    },
    { batch_id: "b_003", strategy: "compost", label: "Compost", net_value: 400, handled_at: "2026-12-11T17:44:54Z" },
  ],
};

type Served = { impact?: Impact; failImpact?: boolean; headline?: SimHeadline };

/** Serve the committed files and a session ledger in place of the network. */
function serve({ impact = emptyLedger, failImpact = false, headline: servedHeadline = headline }: Served = {}) {
  const files: Record<string, unknown> = {
    "headline.json": servedHeadline,
    "sensitivity.json": sensitivity,
    "misspecification.json": misspec,
    "value_of_model.json": model,
  };
  const respond = (ok: boolean, status: number, body: unknown) =>
    ({ ok, status, json: async () => body }) as unknown as Response;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/impact")) {
        return failImpact
          ? respond(false, 503, { detail: { code: "unavailable", message: "The ledger is down." } })
          : respond(true, 200, impact);
      }
      return respond(true, 200, files[url.slice(url.lastIndexOf("/") + 1)]);
    }),
  );
}

async function renderImpact(served: Served = {}) {
  serve(served);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <ImpactPage />
    </QueryClientProvider>,
  );
  // Settle on the last card's heading, which every version of the screen has, so a
  // failure comes from a test's own assertion and not from this helper.
  await screen.findByRole("heading", { level: 2, name: /This session/ });
  return view;
}

// Written out rather than imported: these tests check what the screen prints against
// the files, so they must not lean on the screen's own formatters to be right.
const pct = (value: number, decimals: number, signed = false) =>
  `${signed && value >= 0 ? "+" : ""}${value.toFixed(decimals)}%`;
const rwf = (value: number) => `${Math.round(value).toLocaleString("en-GB").replace(/,/g, " ")} RWF`;
const spread = (stat: { p05: number; p95: number }) =>
  `5th–95th percentile: ${pct(stat.p05, 0, true)} to ${pct(stat.p95, 0, true)}`;

/** The metric card that shows `value`: its paragraph sits directly inside the card. */
function cardShowing(value: string): HTMLElement {
  return screen.getByText(value).parentElement as HTMLElement;
}

function sensitivityTable(): HTMLElement {
  return screen.getByRole("rowheader", { name: "How fast produce spoils" }).closest("table") as HTMLElement;
}

/** What one sensitivity row prints, cell by cell, as the committed file says it should. */
function printedCells(parameter: SensitivityRow["parameter"]): string[] {
  return sensitivity.rows
    .filter((row) => row.parameter === parameter)
    .map((row) => `${pct(row.gain_pct, 1, true)} ×${row.value}`);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Impact screen: what the labels claim", () => {
  it("says the arms share stock but not random draws", async () => {
    await renderImpact();
    expect(screen.queryByText(/same random draws/i)).toBeNull();
    expect(screen.getByText(/same arriving stock/i)).toBeVisible();
    expect(screen.getByText(/each arm draws its own/i)).toBeVisible();
  });

  it("calls the money figure income and says what it includes", async () => {
    await renderImpact();
    expect(
      screen.getByRole("heading", { level: 2, name: `Simulated income per vendor over ${days} days` }),
    ).toBeVisible();
    expect(screen.getByText(/stall sales plus bulk sales to buyers/i)).toBeVisible();
    expect(screen.queryByRole("columnheader", { name: "Revenue" })).toBeNull();
    expect(screen.queryByText(/^More revenue$/i)).toBeNull();
  });

  it("never calls a run a week: a run is one vendor for the whole timeline", async () => {
    const { container } = await renderImpact({ impact: twoActions });
    await screen.findByText(rwf(LEDGER_TOTAL)); // the ledger total: printed by every version of the screen
    expect(container.textContent).not.toMatch(/week/i);
  });

  it("gives every sensitivity cell its own factor, because the rows sweep different values", async () => {
    await renderImpact();
    const table = sensitivityTable();
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((header) => header.textContent);
    expect(headers).toEqual(["Assumption", "Set to (× the configured value)"]);

    const cellsOf = (label: string) =>
      within(within(table).getByRole("row", { name: new RegExp(`^${label}`) }))
        .getAllByRole("cell")
        .map((cell) => cell.textContent);
    expect(cellsOf("How fast produce spoils")).toEqual(printedCells("shelf_life_speed"));
    expect(cellsOf("How much a discount lifts sales")).toEqual(printedCells("discount_boost"));
    expect(cellsOf("Processor price per kg")).toEqual(printedCells("processor_price"));

    // The one header that used to sit above all three rows was wrong for two of them.
    expect(printedCells("shelf_life_speed").join(" ")).toContain("×1.25");
    expect(printedCells("shelf_life_speed").join(" ")).toContain("×1.5");
    const discount = printedCells("discount_boost").join(" ");
    for (const factor of ["×0.7", "×0.85", "×1.15", "×1.3"]) expect(discount).toContain(factor);
  });

  it("reads a loss as a loss in the cell tooltips", async () => {
    await renderImpact();
    const table = sensitivityTable();
    const loss = sensitivity.rows.find((row) => row.gain_pct < 0);
    const best = sensitivity.rows.find((row) => row.gain_pct === Math.max(...sensitivity.rows.map((r) => r.gain_pct)));
    if (!loss || !best) throw new Error("the committed grid has no loss and no gain; this test would check nothing");

    const titleOf = (cell: SensitivityRow) =>
      within(table)
        .getByTitle(new RegExp(`×${cell.value}: ${pct(cell.gain_pct, 1, true).replace("+", "\\+")} income`))
        .getAttribute("title");
    // A tooltip used to read "-3.34% more revenue" for the one cell that is a loss.
    expect(titleOf(loss)).toBe(
      `How fast produce spoils set to ×${loss.value}: ${pct(loss.gain_pct, 1, true)} income vs sell-and-bin`,
    );
    expect(titleOf(loss)).not.toMatch(/more|less|revenue/);
    expect(titleOf(best)).toMatch(/: \+\d+\.\d% income vs sell-and-bin$/);
  });

  it("shows the binned reduction once: 'at-risk rescued' repeated the same calculation", async () => {
    // at_risk_recovered_pct and binned_reduction_pct are the same formula. Give the
    // duplicate a value of its own: nothing on screen may print it.
    const decoy: SimHeadline = {
      ...headline,
      summary: { ...summary, at_risk_recovered_pct: { mean: 99, p05: 99, p95: 99 } },
    };
    const { container } = await renderImpact({ headline: decoy });
    expect(screen.queryByText(/at-risk/i)).toBeNull();
    expect(container.textContent).not.toContain("99%");
    expect(screen.getAllByText(pct(summary.gain_vs_baseline.binned_reduction_pct.mean, 1))).toHaveLength(1);
  });

  it("does not present the first run as a representative one", async () => {
    await renderImpact();
    expect(screen.queryByText(/representative/i)).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "One run, day by day" })).toBeVisible();
    expect(screen.getByText(/shows one run, not an average/i)).toBeVisible();
    expect(
      screen.getByRole("img", {
        name: `Income per day over ${days} days in one simulated run: sell-and-bin versus Salvage`,
      }),
    ).toBeVisible();
  });

  it("labels the session ledger as engine estimates, not as sales", async () => {
    const { container } = await renderImpact({ impact: twoActions });
    await screen.findByText(rwf(LEDGER_TOTAL)); // the ledger total: printed by every version of the screen
    expect(screen.getByRole("heading", { name: "This session (demo)" })).toBeVisible();
    expect(screen.queryByText("Expected recovered")).toBeNull();
    expect(screen.getByText(/not recorded sales/i)).toBeVisible();
    expect(screen.getByText(/not compared with what the vendor would have earned anyway/i)).toBeVisible();
    expect(container.textContent).toContain(rwf(LEDGER_TOTAL));
  });

  it("has honest empty and unavailable states for the ledger", async () => {
    const empty = await renderImpact();
    expect(await screen.findByText(/Nothing handled yet/i)).toBeVisible();
    empty.unmount();
    await renderImpact({ failImpact: true });
    expect(await screen.findByText("This session's ledger is unavailable right now.")).toBeVisible();
  });

  it("separates simulated figures, estimates, and what is not measured at all", async () => {
    await renderImpact({ impact: twoActions });
    await screen.findByText(rwf(LEDGER_TOTAL)); // the ledger total: printed by every version of the screen
    const key = screen.getByRole("heading", { name: "What these numbers are" }).parentElement as HTMLElement;
    expect(within(key).getByText("Simulated income and binned kilograms")).toBeVisible();
    expect(within(key).getByText("Estimated waste prevented")).toBeVisible();
    expect(within(key).getByText("Estimated value of recorded actions")).toBeVisible();
    expect(within(key).getByText("Recorded vendor revenue and measured waste prevented")).toBeVisible();
    expect(within(key).getByText(/This prototype has neither/i)).toBeVisible();
    expect(within(key).getByText(/An estimate, not a measurement/i)).toBeVisible();
    expect(within(key).getByText(/No vendor took part/i)).toBeVisible();
    // The old footer swept the ledger's estimates in with the simulation.
    expect(screen.queryByText(/All numbers on this screen are simulated/i)).toBeNull();
  });
});

describe("Impact screen: what each figure is calculated from", () => {
  it("prints each arm's mean income from the summary", async () => {
    await renderImpact();
    const income = summary.revenue_rwf;
    for (const arm of ["baseline", "salvage", "rule_of_thumb"] as const) {
      expect(screen.getByText(rwf(income[arm].mean))).toBeVisible();
    }
  });

  it("prints the gain fields of the summary on the cards, each under its comparator", async () => {
    await renderImpact();
    const { gain_vs_baseline: vsBase, gain_vs_rule_of_thumb: vsRule } = summary;
    const rule = summary.revenue_rwf.rule_of_thumb?.mean;
    if (!vsRule || !rule) throw new Error("the committed summary has no rule-of-thumb arm");
    // What a reader gets by dividing the two bars: a different statistic from the card.
    const gap = (other: number) => pct(100 * (summary.revenue_rwf.salvage.mean / other - 1), 1, true);

    const income = cardShowing(pct(vsBase.revenue_pct.mean, 1, true));
    expect(income.textContent).toContain("vs sell-and-bin");
    expect(income.textContent).toContain("More income");
    expect(income.textContent).toContain(spread(vsBase.revenue_pct));
    expect(income.textContent).toContain(`the two averages differ by ${gap(summary.revenue_rwf.baseline.mean)}`);

    const binned = cardShowing(pct(vsBase.binned_reduction_pct.mean, 1));
    expect(binned.textContent).toContain("Less binned");
    expect(binned.textContent).toContain("vs sell-and-bin");
    expect(binned.textContent).toContain(`${summary.binned_kg.salvage.mean.toFixed(0)} kg`);
    expect(binned.textContent).toContain(`${summary.binned_kg.baseline.mean.toFixed(0)} kg`);

    const incomeVsRule = cardShowing(pct(vsRule.revenue_pct.mean, 1, true));
    expect(incomeVsRule.textContent).toContain("vs discount-by-feel");
    expect(incomeVsRule.textContent).toContain(spread(vsRule.revenue_pct));
    expect(incomeVsRule.textContent).toContain(`the two averages differ by ${gap(rule)}`);

    const binnedVsRule = cardShowing(pct(vsRule.binned_reduction_pct.mean, 1));
    expect(binnedVsRule.textContent).toContain("Less binned");
    expect(binnedVsRule.textContent).toContain("vs discount-by-feel");
    expect(binnedVsRule.textContent).toContain(spread(vsRule.binned_reduction_pct));
  });

  it("prints a reduction as a reduction, not with a plus sign", async () => {
    await renderImpact();
    const reduction = summary.gain_vs_baseline.binned_reduction_pct.mean;
    expect(screen.getByText(pct(reduction, 1))).toBeVisible();
    expect(screen.queryByText(pct(reduction, 1, true))).toBeNull();
  });

  it("keeps the two gain statistics apart: average of each run's gain, or gain between the averages", async () => {
    await renderImpact();
    expect(screen.getAllByText(/Average of each run's own gain/i)).toHaveLength(2);
    // Both statistics are named where they could be confused with each other.
    expect(screen.getAllByText(/the two averages differ by \+\d\.\d%/i)).toHaveLength(2);
    // The model table and the sensitivity grid compare averages instead.
    expect(
      screen.getByText(/compares the two averages, so it is not the same statistic as the cards above/i),
    ).toBeVisible();
  });

  it("prints the value-of-model table from value_of_model.json", async () => {
    await renderImpact();
    const row = (name: RegExp, arm: ValueOfModel["real_model"]) => {
      const text = screen.getByRole("row", { name }).textContent;
      expect(text).toContain(rwf(arm.revenue_mean));
      expect(text).toContain(pct(arm.gain_vs_baseline_pct, 1, true));
    };
    expect(screen.getByText(model.headline)).toBeVisible();
    row(/^No model \(every batch read as deteriorating\)/, model.no_model);
    row(/^This model/, model.real_model);
    row(/^Perfect model/, model.oracle);
    expect(screen.getByRole("columnheader", { name: `Income per ${days} days` })).toBeVisible();
    expect(screen.getByRole("columnheader", { name: "vs sell-and-bin" })).toBeVisible();
    expect(screen.queryByRole("columnheader", { name: "vs baseline" })).toBeNull();
  });

  it("prints the misspecification sentence and says what was varied", async () => {
    await renderImpact();
    expect(screen.getByText(misspec.headline)).toBeVisible();
    expect(
      screen.getByText(new RegExp(`engine keeps its configured assumptions \\(${misspec.n_runs} runs\\)`)),
    ).toBeVisible();
  });

  it("prints no number that is not in the regenerated files", async () => {
    const { container } = await renderImpact({ impact: twoActions });
    await screen.findByText(rwf(LEDGER_TOTAL)); // the ledger total: printed by every version of the screen

    const allowed = new Set(["5", "95"]); // the words "5th–95th percentile": the only figures that are a label
    const admit = (value: number) => {
      for (const decimals of [0, 1, 2]) allowed.add(Math.abs(value).toFixed(decimals));
    };
    const walk = (node: unknown): void => {
      if (typeof node === "number") admit(node);
      else if (typeof node === "string") {
        for (const found of node.matchAll(/\d+(?:,\d{3})*(?:\.\d+)?/g)) allowed.add(found[0].replace(/,/g, ""));
      } else if (Array.isArray(node)) node.forEach(walk);
      else if (node && typeof node === "object") Object.values(node).forEach(walk);
    };
    [headline, sensitivity, misspec, model, twoActions].forEach(walk);
    // The one figure the screen derives rather than reads: the gain between the
    // two averages shown as bars, which is not the cards' statistic.
    for (const arm of [summary.revenue_rwf.baseline, summary.revenue_rwf.rule_of_thumb]) {
      if (arm) admit(100 * (summary.revenue_rwf.salvage.mean / arm.mean - 1));
    }

    const printed = (container.textContent ?? "").match(/\d+(?:,\d{3})*(?: \d{3})*(?:\.\d+)?/g) ?? [];
    // Not a vacuous check: the sensitivity grid alone prints thirty numbers (fifteen
    // gains and their fifteen factors), before the bars, the cards and the tables.
    expect(printed.length).toBeGreaterThan(40);
    const foreign = printed.filter((token) => !allowed.has(token.replace(/[,\s]/g, "")));
    expect(foreign).toEqual([]);
  });

  it("serves exactly the regenerated simulation outputs", () => {
    const text = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
    for (const name of ["headline.json", "sensitivity.json", "misspecification.json", "value_of_model.json"]) {
      expect(text(repoFile("web", "public", "sim", name))).toBe(text(repoFile("sim", "out", name)));
    }
  });
});
