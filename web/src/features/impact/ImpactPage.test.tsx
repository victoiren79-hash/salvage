import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Act, CurrencySettings, Impact } from "../../api/types";
import { CurrencyProvider } from "../../lib/currency";
import { ImpactPage } from "./ImpactPage";

/**
 * Impact is the stall's own record and nothing else: three figures, the actions
 * they come from, and one line saying what the figures are not. The simulation
 * lives on /method, where a reader asks for it.
 */

const reply = (ok: boolean, status: number, body: unknown) =>
  ({ ok, status, json: async () => body }) as unknown as Response;

const empty: Impact = {
  simulated: true,
  headline: null,
  totals: { batches_handled: 0, kg_handled: 0, expected_recovered_rwf: 0 },
  session_ledger: [],
};

const action = (overrides: Partial<Act>): Act => ({
  batch_id: "b_001",
  strategy: "full_price",
  label: "Sell at full price",
  net_value: 16_454.41,
  qty_kg: 30,
  sale_price_rwf_per_kg: 1000,
  handled_at: "2026-12-11T19:19:12Z",
  assumptions_used: {},
  what_if: false,
  ...overrides,
});

const twoActions: Impact = {
  ...empty,
  totals: {
    batches_handled: 2,
    kg_handled: 38,
    expected_recovered_rwf: 16_854.41,
    estimated_value_lost_waiting_rwf: 3_120,
  },
  session_ledger: [
    action({}),
    action({
      batch_id: "b_003",
      strategy: "compost",
      label: "Compost",
      net_value: 400,
      qty_kg: 8,
      sale_price_rwf_per_kg: null,
      handled_at: "2026-12-11T19:20:12Z",
      what_if: true,
    }),
  ],
};

const RWF_SETTINGS: CurrencySettings = {
  currency: "RWF",
  unit_of_record: "RWF",
  supported: ["RWF", "USD"],
  rate: { rwf_per_usd: 1500, retrieved_at: "2026-12-14T00:02:31Z", provider: "test" },
  policy: "",
};

function serve(impact: Impact | "fail" = empty) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/impact")) {
        return impact === "fail"
          ? reply(false, 503, { detail: { code: "unavailable", message: "The ledger is down." } })
          : reply(true, 200, impact);
      }
      throw new Error(`unexpected request: ${url}`);
    }),
  );
}

function renderImpact(settings: CurrencySettings = RWF_SETTINGS) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CurrencyProvider settings={settings}>
        <MemoryRouter>
          <ImpactPage />
        </MemoryRouter>
      </CurrencyProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Impact: the stall's own record", () => {
  it("shows the three figures the actions support", async () => {
    serve(twoActions);
    renderImpact();

    expect(await screen.findByText("Expected recovery")).toBeVisible();
    expect(screen.getByText("16 854 RWF")).toBeVisible();
    expect(screen.getByText("Actions recorded")).toBeVisible();
    expect(screen.getByText("2")).toBeVisible();
    expect(screen.getByText("38 kg covered")).toBeVisible();
    expect(screen.getByText("Waiting value protected")).toBeVisible();
    expect(screen.getByText("3 120 RWF")).toBeVisible();
  });

  it("lists each action with what it was valued at, frozen beside it", async () => {
    serve(twoActions);
    renderImpact();

    expect(await screen.findByText("Sell at full price")).toBeVisible();
    expect(screen.getByText("Compost")).toBeVisible();
    expect(screen.getAllByText("16 454 RWF")).toHaveLength(1);
    expect(screen.getByText("400 RWF")).toBeVisible();
    expect(screen.getByText("30 kg")).toBeVisible();
    expect(screen.getByText("· at 1 000 RWF/kg")).toBeVisible();
    expect(screen.getByText("· changed assumptions")).toBeVisible();
  });

  it("does not call the estimates verified revenue", async () => {
    serve(twoActions);
    const { container } = renderImpact();

    expect(await screen.findByText(/not verified revenue/i)).toBeVisible();
    expect(container.textContent).not.toMatch(/confirmed sale|actual revenue/i);
  });

  it("points at the working without putting the simulation on this page", async () => {
    serve(twoActions);
    const { container } = renderImpact();

    const link = await screen.findByRole("link", { name: /How these numbers are calculated/ });
    expect(link).toHaveAttribute("href", "/method");
    expect(container.textContent).not.toMatch(/Simulation|benchmark|sell-and-bin/i);
  });

  it("converts every figure to the chosen display currency", async () => {
    serve(twoActions);
    renderImpact({ ...RWF_SETTINGS, currency: "USD" });

    // 16 854.41 RWF at 1 500 RWF/US$ is 11.24 dollars.
    expect(await screen.findByText("US$ 11.24")).toBeVisible();
    expect(screen.queryByText("16 854 RWF")).toBeNull();
  });

  it("shows a dash, not an estimate, when no action stored a waiting figure", async () => {
    serve({
      ...twoActions,
      totals: { ...twoActions.totals, estimated_value_lost_waiting_rwf: null },
    });
    renderImpact();
    expect(await screen.findByText("—")).toBeVisible();
    expect(screen.getByText("Not recorded on these actions")).toBeVisible();
  });

  it("says what is missing from an action's weight instead of borrowing today's", async () => {
    serve({
      ...twoActions,
      session_ledger: [action({ qty_kg: null, sale_price_rwf_per_kg: null })],
      totals: { batches_handled: 1, kg_handled: 0, expected_recovered_rwf: 16_454.41 },
    });
    renderImpact();
    expect(await screen.findByText("Weight not recorded")).toBeVisible();
  });
});

describe("Impact: the empty stall and a failed read", () => {
  it("says plainly that nothing has been recorded yet", async () => {
    serve(empty);
    renderImpact();

    expect(await screen.findByText(/You haven't recorded any recovery actions yet\./)).toBeVisible();
    expect(screen.getByRole("link", { name: "Scan a batch" })).toBeVisible();
    expect(screen.queryByText("Expected recovery")).toBeNull();
  });

  it("names an unavailable ledger as unavailable, not as an empty one", async () => {
    serve("fail");
    renderImpact();

    expect(await screen.findByRole("alert")).toHaveTextContent(/Your record did not load/i);
    expect(screen.queryByText(/You haven't recorded any recovery actions yet/i)).toBeNull();
  });

  it("keeps the heading on screen while the record loads", () => {
    serve(empty);
    renderImpact();
    expect(screen.getByRole("heading", { name: "Impact" })).toBeVisible();
    expect(within(document.body).getByText("Loading your record")).toBeInTheDocument();
  });
});
