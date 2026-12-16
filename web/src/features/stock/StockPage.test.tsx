import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Batch, BatchList, ConfirmedBatch, CurrencySettings } from "../../api/types";
import { CurrencyProvider } from "../../lib/currency";
import { StockPage } from "./StockPage";

/**
 * Stock is one grouped list sorted by money at risk: photograph, weight and
 * condition, the best move, and what it is worth. Records that were never
 * confirmed are shown apart, with no recommendation and outside every total.
 *
 * The batches below are stand-ins with the API's shape, not vendor data.
 */

const reply = (ok: boolean, status: number, body: unknown) =>
  ({ ok, status, json: async () => body }) as unknown as Response;

const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>();

const base = {
  confirmed_at: "2026-12-11T10:00:00Z",
  mold_flag: false,
  days_since_scan: 0,
  handled: false,
  handled_strategy: null,
  has_photo: false,
} as const;

const agreed: ConfirmedBatch = {
  ...base,
  batch_id: "b_001",
  qty_kg: 30,
  source: "ai_scan",
  confirmed_stage: "fresh",
  stage_probs: { fresh: 0.92, deteriorating: 0.06, severe: 0.02 },
  ai_stage: "fresh",
  ai_confidence: 0.92,
  needs_human_check: false,
  best_move: { strategy: "full_price", label: "Sell at full price", net_value: 16454.41, allowed: true, reason: null, buyer_id: null },
  loss_if_wait_1d_rwf: 2781.61,
};

const overruled: ConfirmedBatch = {
  ...base,
  batch_id: "b_002",
  qty_kg: 8,
  source: "ai_scan",
  confirmed_stage: "severe",
  stage_probs: { fresh: 0.61, deteriorating: 0.24, severe: 0.15 },
  ai_stage: "fresh",
  ai_confidence: 0.61,
  needs_human_check: false,
  best_move: { strategy: "compost", label: "Compost", net_value: 400, allowed: true, reason: null, buyer_id: "compost_example" },
  loss_if_wait_1d_rwf: 0,
};

const byHand: ConfirmedBatch = {
  ...base,
  batch_id: "b_003",
  qty_kg: 20,
  source: "manual",
  confirmed_stage: "deteriorating",
  stage_probs: null,
  ai_stage: null,
  ai_confidence: null,
  needs_human_check: null,
  best_move: { strategy: "discount_20", label: "Discount 20% and sell", net_value: 3820.61, allowed: true, reason: null, buyer_id: null },
  loss_if_wait_1d_rwf: 2401.02,
};

const never: Batch = {
  ...base,
  batch_id: "b_900",
  qty_kg: 25,
  source: "ai_scan",
  confirmed_stage: null,
  confirmed_at: null,
  stage_probs: { fresh: 0.62, deteriorating: 0.3, severe: 0.08 },
  ai_stage: "fresh",
  ai_confidence: 0.62,
  needs_human_check: false,
  best_move: null,
  loss_if_wait_1d_rwf: null,
};

function stock(partial: Partial<BatchList> = {}): BatchList {
  return {
    batches: [agreed],
    unconfirmed: [],
    money_at_risk_tomorrow_rwf: 2781.61,
    sort: "Most money at risk from waiting one day, highest first",
    urgent_count: 1,
    urgent_value_rwf: 16454.41,
    ...partial,
  };
}

const RWF_SETTINGS: CurrencySettings = {
  currency: "RWF",
  unit_of_record: "RWF",
  supported: ["RWF", "USD"],
  rate: { rwf_per_usd: 1500, retrieved_at: "2026-12-14T00:02:31Z", provider: "test" },
  policy: "",
};

function serve(list: BatchList, settings: CurrencySettings = RWF_SETTINGS) {
  const acted: string[] = [];
  fetchMock.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/currency")) return reply(true, 200, settings);
    if (init?.method === "POST" && url.endsWith("/act")) {
      acted.push(url);
      return reply(true, 200, { batch_id: "x", strategy: "compost", label: "Compost", net_value: 400, handled_at: "2026-12-11T10:00:01Z" });
    }
    if (url.endsWith("/batches")) return reply(true, 200, list);
    throw new Error(`unexpected request: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return acted;
}

function renderStock(settings: CurrencySettings = RWF_SETTINGS) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <CurrencyProvider settings={settings}>
        <MemoryRouter>
          <StockPage />
        </MemoryRouter>
      </CurrencyProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe("Stock: the decision list", () => {
  it("shows each batch as a move, a value and a cost of waiting", async () => {
    serve(stock({ batches: [agreed, byHand, overruled] }));
    renderStock();

    const open = await screen.findByRole("list", { name: "Open batches" });
    expect(within(open).getAllByRole("listitem")).toHaveLength(3);
    expect(within(open).getByText("Sell at full price")).toBeVisible();
    expect(within(open).getByText("Discount 20% and sell")).toBeVisible();
    expect(within(open).getByText("Compost")).toBeVisible();
    expect(within(open).getByText("16 454 RWF")).toBeVisible();
    expect(within(open).getByText("−2 782 RWF/day")).toBeVisible();
  });

  it("summarises the stall in one line", async () => {
    serve(stock({ batches: [agreed, byHand], money_at_risk_tomorrow_rwf: 5182.63, urgent_count: 2 }));
    renderStock();

    expect(await screen.findByText(/2 open batches/)).toBeVisible();
    expect(screen.getByText("5 183 RWF")).toBeVisible();
    expect(screen.getByText("at risk tomorrow", { exact: false })).toBeVisible();
    expect(screen.getByRole("button", { name: /Handle 2 urgent/ })).toBeVisible();
  });

  it("marks starter batches so they are distinguishable from the vendor's own", async () => {
    const own = { ...byHand, batch_id: "b_004", is_demo: false };
    serve(stock({ batches: [{ ...agreed, is_demo: true }, own] }));
    renderStock();

    const open = await screen.findByRole("list", { name: "Open batches" });
    expect(within(open).getByText("Sample")).toBeVisible();
    expect(within(open).getAllByText("Sample")).toHaveLength(1);
  });
});

describe("Stock: records that were never confirmed", () => {
  it("lists them apart, with no recommendation and outside the money at risk", async () => {
    serve(
      stock({
        batches: [agreed, byHand],
        unconfirmed: [never],
        money_at_risk_tomorrow_rwf: 5182.63,
        urgent_count: 2,
        urgent_value_rwf: 20275.02,
      }),
    );
    renderStock();

    const open = await screen.findByRole("list", { name: "Open batches" });
    expect(within(open).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByRole("link", { name: /25 kg/ })).toBeNull();

    const notice = screen.getByRole("region", { name: "1 batch has no confirmed condition" });
    expect(notice.textContent).toContain("The photo check said Fresh (62% sure). The condition was never confirmed");
    expect(notice.textContent).toContain("They get no recommendation and are not counted in the money at risk.");
    expect(screen.getByText(/2 open batches/)).toBeVisible();
    expect(screen.getByText("5 183 RWF")).toBeVisible(); // the two confirmed batches only
  });

  it("never acts on them, even from the urgent action", async () => {
    const user = userEvent.setup();
    const acted = serve(
      stock({ batches: [agreed, byHand], unconfirmed: [never], urgent_count: 2, urgent_value_rwf: 20275.02 }),
    );
    renderStock();
    await user.click(await screen.findByRole("button", { name: /Handle 2 urgent/ }));

    await waitFor(() => expect(acted).toHaveLength(2));
    expect(acted).toEqual(["http://localhost:8000/batches/b_001/act", "http://localhost:8000/batches/b_003/act"]);
  });

  it("does not call the stock empty when it holds only such records", async () => {
    serve(stock({ batches: [], unconfirmed: [never], money_at_risk_tomorrow_rwf: 0, urgent_count: 0, urgent_value_rwf: 0 }));
    renderStock();

    expect(await screen.findByRole("region", { name: "1 batch has no confirmed condition" })).toBeVisible();
    expect(screen.queryByText("No batches yet")).toBeNull();
    expect(screen.queryByText(/at risk tomorrow/)).toBeNull();
  });
});

describe("Stock: a stall that has never been used", () => {
  it("is empty, and loads the samples only when the vendor asks", async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    let list = stock({
      batches: [],
      unconfirmed: [],
      money_at_risk_tomorrow_rwf: 0,
      urgent_count: 0,
      urgent_value_rwf: 0,
    });
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (init?.method === "POST" && url.endsWith("/stall/sample")) {
        calls.push(url);
        list = stock({ batches: [agreed], urgent_count: 0, urgent_value_rwf: 0 });
        return reply(true, 200, { batches: 3 });
      }
      if (url.endsWith("/batches")) return reply(true, 200, list);
      throw new Error(`unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderStock();

    expect(await screen.findByText("No batches yet")).toBeVisible();
    expect(screen.queryByRole("list", { name: "Open batches" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Or load 3 sample batches" }));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(await screen.findByRole("list", { name: "Open batches" })).toBeVisible();
  });
});

/**
 * The bulk action reports one outcome per batch.
 *
 * The audit made one of two urgent batches be handled by a concurrent request,
 * then ran the bulk action: it recorded the first, got a 409 on the second, and
 * the screen said only "Couldn't record every batch" — no name, no indication
 * that retrying would double-record the first. These tests pin the replacement.
 */
describe("Stock: what the bulk action actually did", () => {
  function servePartial() {
    const acted: { url: string; body: unknown }[] = [];
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (init?.method === "POST" && url.endsWith("/act")) {
        acted.push({ url, body: init.body ? JSON.parse(String(init.body)) : null });
        if (url.includes("b_003")) {
          return reply(false, 409, {
            detail: { code: "batch_already_handled", message: "b_003 is already marked as handled." },
          });
        }
        return reply(true, 200, {
          batch_id: "b_001",
          strategy: "processor",
          label: "Sell to the processor",
          net_value: 17100,
          handled_at: "2026-12-12T10:00:01Z",
          assumptions_used: {},
          what_if: false,
        });
      }
      if (url.endsWith("/batches")) {
        return reply(
          true,
          200,
          stock({ batches: [agreed, byHand], urgent_count: 2, urgent_value_rwf: 20920.41 }),
        );
      }
      throw new Error(`unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    return acted;
  }

  it("names the batch that failed and says the rest are already recorded", async () => {
    const user = userEvent.setup();
    servePartial();
    renderStock();

    await user.click(await screen.findByRole("button", { name: /Handle 2 urgent/ }));

    const summary = await screen.findByRole("status");
    expect(within(summary).getByText(/Marked 1 batch as handled, 17 100 RWF expected\./)).toBeVisible();
    const alert = within(summary).getByRole("alert");
    expect(within(alert).getByText(/1 batch was not recorded:/)).toBeVisible();
    expect(within(alert).getByText(/b_003 \(Discount 20% and sell\): already handled/)).toBeVisible();
    expect(within(alert).getByText(/The batches listed above are already recorded\./)).toBeVisible();
  });

  it("still succeeds for every batch when none conflict", async () => {
    const user = userEvent.setup();
    const acted = serve(stock({ batches: [agreed, byHand], urgent_count: 2, urgent_value_rwf: 20275.02 }));
    renderStock();

    await user.click(await screen.findByRole("button", { name: /Handle 2 urgent/ }));
    await waitFor(() => expect(acted).toHaveLength(2));
    expect((await screen.findByRole("status")).textContent).toMatch(/Marked 2 batches as handled/);
  });

  it("sends the figure shown beside each batch, so a stale row cannot record another", async () => {
    const user = userEvent.setup();
    const acted = servePartial();
    renderStock();

    await user.click(await screen.findByRole("button", { name: /Handle 2 urgent/ }));
    await waitFor(() => expect(acted).toHaveLength(2));
    const bodies = acted.map((call) => call.body as Record<string, unknown>);
    expect(bodies[0].expected_net_value).toBe(16454.41);
  });
});

describe("Stock: the display currency", () => {
  it("shows dollars in USD, converted from the same franc figures", async () => {
    const usd: CurrencySettings = { ...RWF_SETTINGS, currency: "USD" };
    serve(stock({ batches: [agreed] }), usd);
    renderStock(usd);

    const open = await screen.findByRole("list", { name: "Open batches" });
    expect(within(open).getByText("US$ 10.97")).toBeVisible();
  });

  it("does not merely relabel the figure: the number changes with the currency", async () => {
    serve(stock({ batches: [agreed] }));
    const rwf = renderStock();
    const openRwf = await screen.findByRole("list", { name: "Open batches" });
    expect(within(openRwf).getByText("16 454 RWF")).toBeVisible();
    rwf.unmount();

    const usd: CurrencySettings = { ...RWF_SETTINGS, currency: "USD" };
    serve(stock({ batches: [agreed] }), usd);
    renderStock(usd);
    const openUsd = await screen.findByRole("list", { name: "Open batches" });
    expect(within(openUsd).queryByText("16 454 RWF")).toBeNull();
    expect(within(openUsd).getByText("US$ 10.97")).toBeVisible();
  });

  it("shows no dollars at all in RWF", async () => {
    serve(stock());
    renderStock(RWF_SETTINGS);
    const open = await screen.findByRole("list", { name: "Open batches" });
    expect(open.textContent).not.toContain("US$");
  });
});

/**
 * The stored photograph in the list.
 *
 * It was rendered `hidden md:block`, so at phone width a batch's photo never
 * appeared even though the bytes were stored. jsdom has no layout engine, so
 * "visible at phone width" is asserted structurally: the element is rendered,
 * and nothing in its own class list hides it.
 */
describe("Stock: the batch photograph", () => {
  beforeEach(() => {
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:batch-photo") });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  });

  function serveWithPhoto() {
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/currency")) return reply(true, 200, RWF_SETTINGS);
      if (url.endsWith("/photo")) {
        return {
          ok: true,
          status: 200,
          blob: async () => new Blob(["jpeg"], { type: "image/jpeg" }),
          json: async () => ({}),
        } as unknown as Response;
      }
      if (url.endsWith("/batches")) return reply(true, 200, stock({ batches: [{ ...agreed, has_photo: true }] }));
      throw new Error(`unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
  }

  it("renders the photograph, not only above the md breakpoint", async () => {
    serveWithPhoto();
    renderStock();

    const photo = await screen.findByRole("img", { name: /The batch of 30 kg/ });
    expect(photo).toBeVisible();
    const classes = `${photo.className} ${photo.parentElement?.className ?? ""}`;
    expect(classes).not.toMatch(/\bhidden\b/);
    expect(classes).not.toMatch(/\bmd:block\b/);
  });

  it("still keeps the photo after the list is refetched", async () => {
    serveWithPhoto();
    const view = renderStock();
    await screen.findByRole("img", { name: /The batch of 30 kg/ });

    view.unmount();
    serveWithPhoto();
    renderStock();
    expect(await screen.findByRole("img", { name: /The batch of 30 kg/ })).toBeVisible();
  });
});
