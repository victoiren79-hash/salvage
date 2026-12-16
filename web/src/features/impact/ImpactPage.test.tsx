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
const runs = headline.n_runs.toLocaleString("en-GB");

const emptyLedger: Impact = {
  simulated: true,
  headline: null,
  totals: { batches_handled: 0, kg_handled: 0, expected_recovered_rwf: 0 },
  session_ledger: [],
};

/**
 * What the API returns after two demo actions on the committed seed: the best move
 * for b_001 and compost for b_003. Stands in for the server, not for simulation data.
 * Since the engine is given the vendor's confirmed condition, b_001's best move is
 * selling at full price (16,454.41), where it used to be the processor (15,356.64).
 */
const LEDGER_TOTAL = 16_854.41;
const twoActions: Impact = {
  ...emptyLedger,
  totals: { batches_handled: 2, kg_handled: 38, expected_recovered_rwf: LEDGER_TOTAL },
  session_ledger: [
    {
      batch_id: "b_001",
      strategy: "full_price",
      label: "Sell at full price",
      net_value: 16_454.41,
      handled_at: "2026-12-11T19:19:12.048407Z",
      assumptions_used: {},
      what_if: false,
    },
    {
      batch_id: "b_003",
      strategy: "compost",
      label: "Compost",
      net_value: 400,
      handled_at: "2026-12-11T19:19:12.317194Z",
      assumptions_used: {},
      what_if: false,
    },
  ],
};

type Served = {
  impact?: Impact;
  failImpact?: boolean;
  headline?: SimHeadline;
  sensitivity?: Sensitivity;
  misspecification?: Misspecification;
  model?: ValueOfModel;
};

/** Serve the committed files and a session ledger in place of the network. */
function serve({
  impact = emptyLedger,
  failImpact = false,
  headline: servedHeadline = headline,
  sensitivity: servedSensitivity = sensitivity,
  misspecification: servedMisspec = misspec,
  model: servedModel = model,
}: Served = {}) {
  const files: Record<string, unknown> = {
    "headline.json": servedHeadline,
    "sensitivity.json": servedSensitivity,
    "misspecification.json": servedMisspec,
    "value_of_model.json": servedModel,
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
  // Settle on whichever outcome the server produced: the stall's own record, or the
  // error that replaces it when the ledger cannot be read. The test's own assertion
  // decides which one is correct; this only waits for the fetch to land.
  await screen.findByText((_, element) => {
    if (!element) return false;
    const own = element.textContent ?? "";
    return (
      (element.tagName === "H2" && /This session/.test(own)) ||
      (element.getAttribute("role") === "alert" && /did not load|did not answer/i.test(own))
    );
  });
  return view;
}

/**
 * Open the simulation benchmark and return it.
 *
 * The benchmark is a closed `<details>`: the vendor's own record is the page, and
 * the simulation of an earlier design is context they can ask for. jsdom reports
 * nothing inside a closed `<details>` as visible, so a test about the simulation
 * opens it first -- exactly as a reader would.
 */
function openBenchmark(): HTMLElement {
  const summary = screen.getByText(/^Simulation benchmark:/);
  const details = summary.closest("details") as HTMLDetailsElement;
  expect(details).not.toBeNull();
  details.open = true;
  return details;
}

/** The page with its benchmark showing: what every figure test needs. */
async function renderWithBenchmark(served: Served = {}) {
  const view = await renderImpact(served);
  openBenchmark();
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
    await renderWithBenchmark();
    expect(screen.queryByText(/same random draws/i)).toBeNull();
    expect(screen.getByText(/same arriving stock/i)).toBeVisible();
    expect(screen.getByText(/each arm draws its own/i)).toBeVisible();
  });

  it("calls the money figure income and says what it includes", async () => {
    await renderWithBenchmark();
    expect(
      screen.getByRole("heading", { level: 2, name: `Simulated income per vendor over ${days} days` }),
    ).toBeVisible();
    expect(screen.getByText(/stall sales plus bulk sales to buyers/i)).toBeVisible();
    expect(screen.queryByRole("columnheader", { name: "Revenue" })).toBeNull();
    expect(screen.queryByText(/^More revenue$/i)).toBeNull();
  });

  it("never calls a run a week: a run is one vendor for the whole timeline", async () => {
    const { container } = await renderWithBenchmark({ impact: twoActions });
    await screen.findByText(rwf(LEDGER_TOTAL)); // the ledger total: printed by every version of the screen
    expect(container.textContent).not.toMatch(/week/i);
  });

  it("says the day bars include a compost leg's avoided disposal fee", async () => {
    // The simulated arm can route a batch to compost, whose value in the run is the
    // disposal fee avoided. A caption that lists only stall and bulk sales would
    // describe a smaller quantity than the bars are drawn from.
    await renderWithBenchmark();
    expect(screen.getByText(/stall sales, plus a bulk sale on the day it happens/i)).toBeVisible();
    expect(screen.getByText(/for compost the disposal fee it avoids/i)).toBeVisible();
    expect(screen.queryByText(/stall sales plus bulk sales\.$/i)).toBeNull();
  });

  it("gives every sensitivity cell its own factor, because the rows sweep different values", async () => {
    await renderWithBenchmark();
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
    await renderWithBenchmark();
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

  it("shows the binned reduction once, and the duplicate metric is gone from the data", async () => {
    // `at_risk_recovered_pct` was the same formula as `binned_reduction_pct` under a
    // name that sounded like a second result. It has been removed from the summary
    // itself (sim/sim/scenarios.py), not just hidden here, so the check is twofold:
    // the committed file does not carry it, and the screen prints the share once.
    expect("at_risk_recovered_pct" in summary).toBe(false);
    const { container } = await renderWithBenchmark();
    expect(screen.queryByText(/at-risk/i)).toBeNull();
    expect(screen.getAllByText(pct(summary.gain_vs_baseline.binned_reduction_pct.mean, 1))).toHaveLength(1);
    void container;
  });

  it("does not present the first run as a representative one", async () => {
    await renderWithBenchmark();
    expect(screen.queryByText(/representative/i)).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "One run, day by day" })).toBeVisible();
    expect(screen.getByText(/shows one run, not an average/i)).toBeVisible();
    expect(
      screen.getByRole("img", {
        name: `Income per day over ${days} days in one simulated run: sell-and-bin versus the earlier design`,
      }),
    ).toBeVisible();
  });

  it("labels the session ledger as engine estimates, not as sales", async () => {
    const { container } = await renderWithBenchmark({ impact: twoActions });
    await screen.findByText(rwf(LEDGER_TOTAL)); // the ledger total: printed by every version of the screen
    expect(screen.getByRole("heading", { name: "This session (this stall)" })).toBeVisible();
    expect(screen.queryByText("Expected recovered")).toBeNull();
    expect(screen.getByText("Estimated value of these actions")).toBeVisible();
    expect(screen.getByText(/not recorded sales/i)).toBeVisible();
    expect(screen.getByText(/not compared with what you would have earned anyway/i)).toBeVisible();
    expect(container.textContent).toContain(rwf(LEDGER_TOTAL));
  });

  it("starts empty for a stall with no actions, and says so in plain words", async () => {
    const empty = await renderImpact();
    expect(
      await screen.findByText(/You haven't recorded any recovery actions yet/i),
    ).toBeVisible();
    expect(screen.getByText(/we'll show how much value you've recovered/i)).toBeVisible();
    // No figure on the ledger card pretends to be a result.
    const card = screen.getByRole("heading", { name: "This session (this stall)" }).closest("section") as HTMLElement;
    expect(within(card).queryByText("Estimated value of these actions")).toBeNull();
    expect(within(card).queryByText(/Estimated value lost through waiting/)).toBeNull();
    empty.unmount();
  });

  it("names an unavailable ledger as unavailable, not as an empty one", async () => {
    await renderImpact({ failImpact: true });
    expect(await screen.findByRole("alert")).toHaveTextContent(/Your record did not load/i);
    // A failure must never look like "you have done nothing yet".
    expect(screen.queryByText(/You haven't recorded any recovery actions yet/i)).toBeNull();
  });

  it("separates simulated figures, estimates, and what is not measured at all", async () => {
    await renderWithBenchmark({ impact: twoActions });
    await screen.findByText(rwf(LEDGER_TOTAL)); // the ledger total: printed by every version of the screen
    const key = screen.getByRole("heading", { name: "What these numbers are" }).parentElement as HTMLElement;
    expect(within(key).getByText("Simulated income and binned kilograms")).toBeVisible();
    expect(within(key).getByText("Simulated difference in binned kilograms")).toBeVisible();
    expect(within(key).getByText("Estimated value of recorded actions")).toBeVisible();
    expect(within(key).getByText("Recorded vendor revenue and measured waste prevented")).toBeVisible();
    expect(within(key).getByText(/This prototype has neither/i)).toBeVisible();
    expect(within(key).getByText(/No vendor took part/i)).toBeVisible();
    expect(within(key).getByText(/the app's current workflow is not simulated/i)).toBeVisible();
    // The old footer swept the ledger's estimates in with the simulation.
    expect(screen.queryByText(/All numbers on this screen are simulated/i)).toBeNull();
  });
});

describe("Impact screen: what each figure is calculated from", () => {
  it("prints each arm's mean income from the summary", async () => {
    await renderWithBenchmark();
    const income = summary.revenue_rwf;
    for (const arm of ["baseline", "salvage", "rule_of_thumb"] as const) {
      expect(screen.getByText(rwf(income[arm].mean))).toBeVisible();
    }
  });

  it("prints the gain fields of the summary on the cards, each under its comparator", async () => {
    await renderWithBenchmark();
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
    await renderWithBenchmark();
    const reduction = summary.gain_vs_baseline.binned_reduction_pct.mean;
    expect(screen.getByText(pct(reduction, 1))).toBeVisible();
    expect(screen.queryByText(pct(reduction, 1, true))).toBeNull();
  });

  it("keeps the two gain statistics apart: average of each run's gain, or gain between the averages", async () => {
    await renderWithBenchmark();
    expect(screen.getAllByText(/Average of each run's own gain/i)).toHaveLength(2);
    // Both statistics are named where they could be confused with each other.
    // The gap can be any signed percentage, so do not assume its width: at the
    // seed committed on 2026-12-12 the two gaps are +18.0% and +11.6%.
    expect(screen.getAllByText(/the two averages differ by [+-]\d+(\.\d+)?%/i)).toHaveLength(2);
    // The model table and the sensitivity grid compare averages instead.
    expect(
      screen.getByText(/compares the two averages, so it is not the same statistic as the cards above/i),
    ).toBeVisible();
  });

  it("prints the value-of-model table from value_of_model.json", async () => {
    await renderWithBenchmark();
    const row = (name: RegExp, arm: ValueOfModel["real_model"]) => {
      const text = screen.getByRole("row", { name }).textContent;
      expect(text).toContain(rwf(arm.revenue_mean));
      expect(text).toContain(pct(arm.gain_vs_baseline_pct, 1, true));
    };
    // The rendered sentence groups thousands with a space, the app's convention.
    // Only digit-group commas change; the sentence's own punctuation stays.
    expect(screen.getByText(model.headline.replace(/(\d),(\d{3})/g, "$1 $2"))).toBeVisible();
    row(/^No photo check: every batch read as deteriorating/, model.no_model);
    row(/^The photo check's probabilities/, model.real_model);
    row(/^The true condition every time, treated as certain/, model.oracle);
    expect(screen.getByRole("columnheader", { name: `Income per ${days} days` })).toBeVisible();
    expect(screen.getByRole("columnheader", { name: "vs sell-and-bin" })).toBeVisible();
    expect(screen.queryByRole("columnheader", { name: "vs baseline" })).toBeNull();
    // The rows are named for what the engine is given, not for a model the app no longer runs on.
    expect(screen.queryByRole("columnheader", { name: "Belief source" })).toBeNull();
    expect(screen.queryByText(/^This model$/)).toBeNull();
    expect(screen.queryByText(/^Perfect model$/)).toBeNull();
  });

  it("prints the misspecification sentence and says what was varied", async () => {
    await renderWithBenchmark();
    expect(screen.getByText(misspec.headline)).toBeVisible();
    expect(
      screen.getByText(new RegExp(`engine keeps its configured assumptions \\(${misspec.n_runs} runs\\)`)),
    ).toBeVisible();
  });

  it("prints no number that is not in the regenerated files", async () => {
    const { container } = await renderWithBenchmark({ impact: twoActions });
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

/** Render without waiting for a particular card, for the cases where a card is deliberately absent. */
function mount(served: Served) {
  serve(served);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ImpactPage />
    </QueryClientProvider>,
  );
}

const REFUSAL = "These simulation results do not say which workflow they simulate, so they are not shown.";

describe("Impact screen: which workflow the results describe", () => {
  // The app gives the engine the vendor's confirmed condition. Nothing simulated here does:
  // every committed result is for the earlier design, and the screen has to say so.
  const files = { headline, sensitivity, misspec, model };

  it("says first that the page is a benchmark of the earlier design, not a result of this app", async () => {
    const { container } = await renderWithBenchmark();
    const scope = screen.getByRole("heading", { level: 2, name: "A benchmark of the earlier design, not a result of this app" })
      .parentElement as HTMLElement;
    // What the earlier design is comes from the result files, not from words typed into the screen.
    expect(within(scope).getByText(headline.design.description)).toBeVisible();
    expect(headline.design.description).toMatch(/no vendor confirmation/i);
    expect(headline.design.description).toMatch(/vendor to confirm the condition/i);
    expect(scope.textContent).toMatch(/not a measured outcome of the app you are using/i);
    expect(scope.textContent).toMatch(/no vendor has used either version/i);
    expect(scope.textContent).toMatch(/the actions recorded in the session/i);
    // It prints no figure, and it comes before every figure on the page.
    expect(scope.textContent).not.toMatch(/\d/);
    const firstFigure = screen.getByRole("heading", { level: 2, name: new RegExp(`^Simulated income per vendor over ${days} days`) });
    expect(scope.compareDocumentPosition(firstFigure) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.textContent).toMatch(/No vendor took part/);
  });

  it("is fed by files that each say which workflow they simulate", () => {
    for (const file of Object.values(files)) {
      expect(file.simulated).toBe(true);
      expect(file.design.id).toBe("engine_on_photo_check_probabilities");
      expect(file.design.label).toBe("Earlier design");
    }
  });

  it("never calls the simulated arm by the app's name", async () => {
    const { container } = await renderWithBenchmark({ impact: twoActions });
    await screen.findByText(rwf(LEDGER_TOTAL));
    expect(container.textContent).not.toMatch(/salvage/i);
    expect(screen.getByRole("img", { name: /one simulated run/ }).getAttribute("aria-label")).not.toMatch(/salvage/i);
    // Including the sentences the simulator writes into the result files.
    for (const sentence of [headline.notes, misspec.headline, model.headline]) expect(sentence).not.toMatch(/salvage/i);
    expect(misspec.headline).toMatch(/the earlier design/);
    expect(model.headline).toMatch(/^In the earlier design, /);
  });

  it("names the simulated arm from what the files declare", async () => {
    // A different name in the file must reach the screen: the name is read, not typed in.
    const renamed: SimHeadline = { ...headline, design: { ...headline.design, label: "Design under test" } };
    await renderWithBenchmark({ headline: renamed });
    expect(screen.getAllByText("Design under test")).toHaveLength(2); // the bar label and the chart legend
    expect(screen.getByRole("img", { name: /sell-and-bin versus the design under test/ })).toBeVisible();
    expect(screen.getByRole("heading", { level: 2, name: "A benchmark of the design under test, not a result of this app" })).toBeVisible();
    expect(screen.queryByText("Earlier design")).toBeNull();
  });

  it("does not show results that do not say which workflow they simulate", async () => {
    mount({ headline: { ...headline, design: undefined } as unknown as SimHeadline });
    expect(await screen.findByText(REFUSAL)).toBeVisible();
    expect(screen.queryByText(rwf(summary.revenue_rwf.salvage.mean))).toBeNull();
    expect(screen.queryByText(/A benchmark of/i)).toBeNull();
  });

  it("does not show results that declare another workflow under these words", async () => {
    // A simulation of the vendor-confirmation workflow would need its own wording, not this page's.
    const other = { ...headline, design: { ...headline.design, id: "vendor_confirms_condition" } } as unknown as SimHeadline;
    mount({ headline: other });
    expect(await screen.findByText(REFUSAL)).toBeVisible();
    expect(screen.queryByText(rwf(summary.revenue_rwf.salvage.mean))).toBeNull();
  });

  it("checks every file, not only the headline's", async () => {
    const undeclared = { ...sensitivity, design: undefined } as unknown as Sensitivity;
    mount({ sensitivity: undeclared });
    expect(await screen.findByText(REFUSAL)).toBeVisible();
    expect(screen.queryByText(rwf(summary.revenue_rwf.salvage.mean))).toBeNull();
  });

  it("marks every simulated section as simulated, and the session ledger as something else", async () => {
    await renderWithBenchmark({ impact: twoActions });
    await screen.findByText(rwf(LEDGER_TOTAL));
    const simulated = [/^Simulated income per vendor/, "What the engine was told", "Does the earlier design's gain hold up?", "One run, day by day"];
    for (const name of simulated) {
      const section = screen.getByRole("heading", { level: 2, name }).closest("section") as HTMLElement;
      expect(within(section).getByText("Simulated")).toBeVisible();
    }
    expect(screen.getByText(new RegExp(`^Simulated estimates for the earlier design, each averaged over ${runs} runs`))).toBeVisible();
    const session = screen.getByRole("heading", { name: "This session (this stall)" }).closest("section") as HTMLElement;
    expect(within(session).queryByText("Simulated")).toBeNull();
    expect(within(session).getByText(/not simulation results/i)).toBeVisible();
  });

  it("says which row of the value table resembles the app, and that no row is a result for it", async () => {
    await renderWithBenchmark();
    const card = screen.getByRole("heading", { level: 2, name: "What the engine was told" }).closest("section") as HTMLElement;
    expect(card.textContent).toMatch(/the one the vendor confirmed/i);
    expect(card.textContent).toMatch(/the last row is the closest match to the app/i);
    expect(card.textContent).toMatch(/assumes that condition is always right/i);
    expect(card.textContent).toMatch(/How often a vendor confirms correctly has not been measured/i);
    expect(card.textContent).toMatch(/none of these rows is a result for the app/i);
    // It used to be titled as a statement about the app's AI.
    expect(screen.queryByRole("heading", { name: /What the AI is worth/i })).toBeNull();
  });
});

describe("Impact screen: recorded actions and what is not measured", () => {
  const sessionCard = () =>
    screen.getByRole("heading", { name: "This session (this stall)" }).closest("section") as HTMLElement;
  const keyCard = () =>
    screen.getByRole("heading", { name: "What these numbers are" }).closest("section") as HTMLElement;

  it("lists each recorded action with the engine's estimate, and never as revenue", async () => {
    await renderImpact({ impact: twoActions });
    await screen.findByText(rwf(LEDGER_TOTAL));
    const card = sessionCard();
    for (const entry of twoActions.session_ledger) {
      expect(within(card).getByText(`${entry.batch_id}: ${entry.label}`)).toBeVisible();
      expect(within(card).getByText(rwf(entry.net_value as number))).toBeVisible();
    }
    expect(within(card).getByText("Estimated value of these actions")).toBeVisible();
    expect(within(card).getByText(rwf(LEDGER_TOTAL))).toBeVisible();
    expect(card.textContent).toMatch(/uses your selling price and the condition you confirmed/i);
    expect(card.textContent).toMatch(/does not check that the action was carried out/i);
    expect(card.textContent).toMatch(/records no sale/i);
    // Nothing in the ledger calls an estimate money taken in, income, or money kept.
    expect(card.textContent).not.toMatch(/revenue|income|recovered|profit|saved/i);
  });

  it("prints a dash, not a figure, when the engine gave no estimate for an action", async () => {
    const noEstimate: Impact = {
      ...twoActions,
      totals: { batches_handled: 3, kg_handled: 42, expected_recovered_rwf: LEDGER_TOTAL },
      session_ledger: [
        ...twoActions.session_ledger,
        {
          batch_id: "b_004",
          strategy: "feed",
          label: "Sell to the feed buyer",
          net_value: null,
          handled_at: "2026-12-11T19:30:00Z",
          assumptions_used: {},
          what_if: false,
        },
      ],
    };
    await renderImpact({ impact: noEstimate });
    await screen.findByText(rwf(LEDGER_TOTAL));
    const row = within(sessionCard()).getByText("b_004: Sell to the feed buyer").parentElement as HTMLElement;
    expect(row.textContent).toMatch(/—$/);
    expect(row.textContent).not.toMatch(/\d RWF/);
  });

  it("does not present waste prevention as measured", async () => {
    await renderImpact({ impact: twoActions });
    await screen.findByText(rwf(LEDGER_TOTAL));
    // The simulated "Less binned" figure used to be introduced as "Estimated waste prevented".
    expect(screen.queryByText(/Estimated waste prevented/i)).toBeNull();
    // The words appear once, in the line that says the prototype has no such measurement.
    const measured = screen.getAllByText(/waste prevented/i);
    expect(measured).toHaveLength(1);
    expect(measured[0].textContent).toBe("Recorded vendor revenue and measured waste prevented");
    expect(within(keyCard()).getByText(/This prototype has neither/i)).toBeVisible();
    // "Waste" is mentioned nowhere outside that key: not on a simulated card, not in the ledger.
    const key = keyCard();
    for (const mention of screen.getAllByText(/waste/i)) expect(key).toContainElement(mention);
    expect(within(key).getByText(/not a measure of waste the app has prevented/i)).toBeVisible();
  });
});

/**
 * The session ledger must be internally consistent: one quantity per value.
 *
 * The audit found Impact summing kilograms from today's batch rows while summing
 * money from the recorded actions. Correct a handled batch from 40 kg to 10 kg and
 * the card read "10 kg handled, 13 060 RWF" -- two true numbers about different
 * things. Each action now carries the weight it was recorded at, and the card says
 * which weight a figure belongs to.
 */
describe("Impact: one quantity per recorded value", () => {
  const corrected: Impact = {
    ...emptyLedger,
    totals: {
      batches_handled: 1,
      kg_handled: 40,
      expected_recovered_rwf: 13_060,
      actions_without_recorded_quantity: 0,
    },
    session_ledger: [
      {
        batch_id: "b_001",
        strategy: "processor",
        label: "Sell to the processor",
        net_value: 13_060,
        // The batch is now 10 kg; the action was valued at 40 kg and says so.
        qty_kg: 40,
        handled_at: "2026-12-13T09:00:00Z",
        assumptions_used: {},
        what_if: false,
      },
    ],
  };

  it("shows the weight the figure was computed for, beside the figure", async () => {
    await renderImpact({ impact: corrected });
    const row = (await screen.findByText(/Sell to the processor/)).closest("li") as HTMLElement;
    expect(within(row).getByText("13 060 RWF")).toBeVisible();
    expect(row.textContent).toContain("40 kg");
  });

  it("states the total weight from the actions, not from today's batches", async () => {
    await renderImpact({ impact: corrected });
    await screen.findByText(/Weight covered by these actions/);
    const label = screen.getByText("Weight covered by these actions");
    expect(label.parentElement?.textContent).toContain("40 kg");
  });

  it("says so when an older action has no recorded weight, instead of guessing", async () => {
    const legacy: Impact = {
      ...emptyLedger,
      totals: {
        batches_handled: 1,
        kg_handled: 0,
        expected_recovered_rwf: 13_060,
        actions_without_recorded_quantity: 1,
      },
      session_ledger: [
        {
          batch_id: "b_001",
          strategy: "processor",
          label: "Sell to the processor",
          net_value: 13_060,
          qty_kg: null,
          handled_at: "2026-12-13T09:00:00Z",
          assumptions_used: {},
          what_if: false,
        },
      ],
    };
    await renderImpact({ impact: legacy });
    const row = (await screen.findByText(/Sell to the processor/)).closest("li") as HTMLElement;
    expect(row.textContent).toContain("weight not recorded");
    expect(await screen.findByText(/no recorded weight/i)).toBeVisible();
    expect(screen.queryByText(/10 kg/)).toBeNull();
  });
});

/**
 * What the vendor sees before they have done anything, and what the page leads with.
 *
 * The brief is explicit: Impact must not show historical simulated benchmark data
 * as the vendor's results, and before the first action it must say so plainly. The
 * page used to open with a long simulation of an earlier design and put the stall's
 * own (empty) ledger at the bottom, so a new vendor's first impression of "Impact"
 * was somebody else's numbers.
 */
describe("Impact: the stall's record is the page, the benchmark is context", () => {
  it("leads with the stall's own record, not with the simulation", async () => {
    await renderImpact({ impact: twoActions });
    const session = screen.getByRole("heading", { name: "This session (this stall)" });
    const benchmark = screen.getByText(/^Simulation benchmark:/);
    expect(
      session.compareDocumentPosition(benchmark) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("keeps the simulation closed until the vendor asks for it", async () => {
    await renderImpact();
    const details = screen.getByText(/^Simulation benchmark:/).closest("details") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.textContent).toMatch(/earlier design/);
  });

  it("says the empty stall has recorded nothing, and promises only what will come", async () => {
    await renderImpact();
    expect(screen.getByText(/You haven't recorded any recovery actions yet/i)).toBeVisible();
    expect(screen.getByText(/we'll show how much value you've recovered/i)).toBeVisible();
  });

  it("reports the waiting cost stored with each action, and calls it avoided value", async () => {
    const withWaiting: Impact = {
      ...twoActions,
      totals: {
        ...twoActions.totals,
        estimated_value_lost_waiting_rwf: 4_120.5,
        actions_without_recorded_waiting_loss: 0,
      },
      session_ledger: twoActions.session_ledger.map((entry) => ({ ...entry, loss_if_wait_1d_rwf: 2_060.25 })),
    };
    await renderImpact({ impact: withWaiting });
    const card = screen.getByRole("heading", { name: "This session (this stall)" }).closest("section") as HTMLElement;
    expect(within(card).getByText("Estimated value lost through waiting")).toBeVisible();
    expect(within(card).getByText(rwf(4_120.5))).toBeVisible();
    // It is the value waiting would have put at risk, not a loss this stall took.
    expect(within(card).getByText(/not a loss you have taken/i)).toBeVisible();
    expect(within(card).getByText(/frozen with each action/i)).toBeVisible();
  });

  it("shows no waiting figure when no action stored one, and counts what is missing", async () => {
    const legacyWaiting: Impact = {
      ...twoActions,
      totals: {
        ...twoActions.totals,
        estimated_value_lost_waiting_rwf: null,
        actions_without_recorded_waiting_loss: 2,
      },
    };
    await renderImpact({ impact: legacyWaiting });
    const card = screen.getByRole("heading", { name: "This session (this stall)" }).closest("section") as HTMLElement;
    // A missing record is reported as missing, never filled in from today's batch.
    expect(within(card).queryByText("Estimated value lost through waiting")).toBeNull();
    expect(within(card).getByText(/2 earlier actions were recorded before the waiting cost was stored/i)).toBeVisible();
  });

  it("records the actions count and the weight covered alongside the value", async () => {
    await renderImpact({ impact: twoActions });
    const card = screen.getByRole("heading", { name: "This session (this stall)" }).closest("section") as HTMLElement;
    expect(within(card).getByText("Actions recorded")).toBeVisible();
    expect(within(card).getByText("Weight covered by these actions")).toBeVisible();
    expect(within(card).getByText("38 kg")).toBeVisible();
  });
});
