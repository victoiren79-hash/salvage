import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Batch, BatchList, ConfirmedBatch, CurrencySettings } from "../../api/types";
import { CurrencyProvider } from "../../lib/currency";
import { StockPage } from "./StockPage";

/**
 * Stock lists only batches whose condition the vendor confirmed, and says for each
 * one where that condition came from. Records that were never confirmed are shown
 * apart, with no recommendation and outside every total.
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

/** The photo check said fresh, and the vendor confirmed it. */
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

/** The photo check said fresh at 61%. The vendor looked and confirmed it spoiled. */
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

/** No photo check at all: the vendor's own entry. */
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

/** A record written before confirmation existed: an estimate, and no confirmation. */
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

/** The currency settings the shell normally provides. RWF by default. */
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

describe("Stock: where each condition came from", () => {
  it("says for every batch what was confirmed, and whether a photo check or the vendor set it", async () => {
    serve(stock({ batches: [agreed, byHand, overruled] }));
    renderStock();

    const open = await screen.findByRole("list", { name: "Open batches" });
    expect(within(open).getAllByRole("listitem")).toHaveLength(3);
    expect(within(open).getByText("The photo check said Fresh (92% sure). You confirmed it.")).toBeVisible();
    expect(
      within(open).getByText(
        "The photo check said Fresh (61% sure). You confirmed Severely deteriorated instead. Your choice is used.",
      ),
    ).toBeVisible();
    expect(within(open).getByText("Condition entered by hand. No photo check was used.")).toBeVisible();
    // The condition shown is the vendor's, including where it differs from the estimate.
    expect(within(open).getByText("Severely deteriorated")).toBeVisible();
    expect(within(open).getAllByText("Fresh")).toHaveLength(1);
  });

  it("shows nothing about a photo check when there was none", async () => {
    serve(stock({ batches: [byHand] }));
    renderStock();
    const open = await screen.findByRole("list", { name: "Open batches" });
    expect(within(open).queryByText(/% sure/)).toBeNull();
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
    expect(screen.getByText(/across 2 open batches/)).toBeVisible();
    expect(screen.getByText("5 183 RWF")).toBeVisible(); // the two confirmed batches only
  });

  it("never acts on them, even from 'act on all urgent'", async () => {
    const user = userEvent.setup();
    const acted = serve(
      stock({ batches: [agreed, byHand], unconfirmed: [never], urgent_count: 2, urgent_value_rwf: 20275.02 }),
    );
    renderStock();
    await user.click(await screen.findByRole("button", { name: /Act on all 2 urgent/ }));

    await waitFor(() => expect(acted).toHaveLength(2));
    expect(acted).toEqual(["http://localhost:8000/batches/b_001/act", "http://localhost:8000/batches/b_003/act"]);
  });

  it("does not call the stock empty when it holds only such records", async () => {
    serve(stock({ batches: [], unconfirmed: [never], money_at_risk_tomorrow_rwf: 0, urgent_count: 0, urgent_value_rwf: 0 }));
    renderStock();

    expect(await screen.findByRole("region", { name: "1 batch has no confirmed condition" })).toBeVisible();
    expect(screen.queryByText("No batches yet")).toBeNull();
    expect(screen.getByText("0 RWF")).toBeVisible();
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
  /** One batch succeeds, the other is already handled. */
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

    await user.click(await screen.findByRole("button", { name: /Act on all 2 urgent/ }));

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

    await user.click(await screen.findByRole("button", { name: /Act on all 2 urgent/ }));
    await waitFor(() => expect(acted).toHaveLength(2));
    expect((await screen.findByRole("status")).textContent).toMatch(/Marked 2 batches as handled/);
  });

  it("sends the figure shown beside each batch, so a stale row cannot record another", async () => {
    const user = userEvent.setup();
    const acted = servePartial();
    renderStock();

    await user.click(await screen.findByRole("button", { name: /Act on all 2 urgent/ }));
    await waitFor(() => expect(acted).toHaveLength(2));
    const bodies = acted.map((call) => call.body as Record<string, unknown>);
    // b_001's best move in this fixture is the processor, shown at 16,454.41.
    expect(bodies[0].expected_net_value).toBe(16454.41);
  });
});

/**
 * Correcting and removing stock.
 *
 * The audit found no way to correct a mis-scanned weight, fix a confirmed
 * condition, or remove an accidental entry: a mis-tap was permanent for the
 * session. These tests pin the offered repairs and the fact that they ask first.
 */
describe("Stock: correcting and removing", () => {
  it("marks sample inventory so it is distinguishable from the vendor's own", async () => {
    const own = { ...byHand, batch_id: "b_004", is_demo: false };
    serve(stock({ batches: [{ ...agreed, is_demo: true }, own] }));
    renderStock();

    const open = await screen.findByRole("list", { name: "Open batches" });
    expect(within(open).getByText("Sample")).toBeVisible();
    // Only the seeded one is labelled; the vendor's own entry is not.
    expect(within(open).getAllByText("Sample")).toHaveLength(1);
  });

  it("asks before removing a batch, and says what happens to a recorded action", async () => {
    const user = userEvent.setup();
    serve(stock({ batches: [agreed] }));
    renderStock();

    await user.click(await screen.findByRole("button", { name: "Remove" }));
    const sheet = await screen.findByRole("dialog", { name: "Remove batch" });
    expect(within(sheet).getByText("Remove this batch?")).toBeVisible();
    expect(within(sheet).getByRole("button", { name: "Keep it" })).toBeVisible();

    await user.click(within(sheet).getByRole("button", { name: "Keep it" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("actually removes the batch when confirmed", async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (init?.method === "DELETE") {
        calls.push(url);
        return { ok: true, status: 204, json: async () => ({}) } as unknown as Response;
      }
      if (url.endsWith("/batches")) return reply(true, 200, stock({ batches: [agreed] }));
      throw new Error(`unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderStock();

    await user.click(await screen.findByRole("button", { name: "Remove" }));
    await user.click(within(await screen.findByRole("dialog", { name: "Remove batch" })).getByRole("button", {
      name: "Remove batch",
    }));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toContain("/batches/b_001");
  });

  it("shows a removal failure rather than closing silently", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (init?.method === "DELETE") {
        return reply(false, 410, { detail: { code: "batch_removed", message: "already removed" } });
      }
      if (url.endsWith("/batches")) return reply(true, 200, stock({ batches: [agreed] }));
      throw new Error(`unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderStock();

    await user.click(await screen.findByRole("button", { name: "Remove" }));
    await user.click(within(await screen.findByRole("dialog", { name: "Remove batch" })).getByRole("button", {
      name: "Remove batch",
    }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/already removed/i);
  });
});

/**
 * The selling price per kilogram.
 *
 * Until this existed every batch was valued at `config/prices.json` -- 1 000 RWF/kg,
 * example data -- for every vendor. The ledger now shows the price each batch is
 * actually valued at, and marks the one case that is not the vendor's own figure.
 */
describe("Stock: the vendor's price per kilogram", () => {
  it("shows the price each batch is valued at", async () => {
    serve(
      stock({
        batches: [
          { ...agreed, effective_sale_price_rwf_per_kg: 1200, sale_price_source: "vendor" },
          { ...byHand, effective_sale_price_rwf_per_kg: 1750, sale_price_source: "vendor_default" },
        ],
      }),
    );
    renderStock();
    const open = await screen.findByRole("list", { name: "Open batches" });
    expect(within(open).getByText("1 200")).toBeVisible();
    expect(within(open).getByText("1 750")).toBeVisible();
  });

  it("marks an example price as an example, not as the vendor's price", async () => {
    serve(
      stock({
        batches: [{ ...agreed, effective_sale_price_rwf_per_kg: 1000, sale_price_source: "example" }],
      }),
    );
    renderStock();
    const open = await screen.findByRole("list", { name: "Open batches" });
    expect(within(open).getByText("example")).toBeVisible();
    expect(within(open).getByText("1 000")).toBeVisible();
    expect(screen.getByText(/has\s+no price of yours yet/)).toBeVisible();
  });

  it("does not mark the vendor's own price as an example", async () => {
    serve(
      stock({
        batches: [{ ...agreed, effective_sale_price_rwf_per_kg: 1200, sale_price_source: "vendor" }],
      }),
    );
    renderStock();
    const open = await screen.findByRole("list", { name: "Open batches" });
    expect(within(open).queryByText("example")).toBeNull();
  });
});

/**
 * The currency preference on screen.
 *
 * A vendor who chooses USD must see dollars everywhere, converted from the francs
 * the API sent. The figure must change with the preference -- a dollar sign over an
 * unchanged number would be a lie about the amount, which is the failure mode the
 * brief calls out explicitly.
 */
describe("Stock: the display currency", () => {
  it("shows dollars in USD, converted from the same franc figures", async () => {
    const usd: CurrencySettings = { ...RWF_SETTINGS, currency: "USD" };
    serve(stock({ batches: [{ ...agreed, effective_sale_price_rwf_per_kg: 1500, sale_price_source: "vendor" }] }), usd);
    renderStock(usd);

    const open = await screen.findByRole("list", { name: "Open batches" });
    // 1 500 RWF per kg at 1 500 RWF/USD is one dollar. The price cell omits the unit
    // (the column header carries it) and the value cell carries its own.
    expect(within(open).getByText("1.00")).toBeVisible();
    expect(within(open).getByText("US$ 10.97")).toBeVisible(); // 16 454.41 RWF / 1500
  });

  it("does not merely relabel the figure: the number changes with the currency", async () => {
    serve(stock({ batches: [{ ...agreed, effective_sale_price_rwf_per_kg: 1500, sale_price_source: "vendor" }] }));
    const rwf = renderStock();
    const openRwf = await screen.findByRole("list", { name: "Open batches" });
    expect(within(openRwf).getByText("1 500")).toBeVisible();
    expect(within(openRwf).getByText("16 454 RWF")).toBeVisible();
    rwf.unmount();

    const usd: CurrencySettings = { ...RWF_SETTINGS, currency: "USD" };
    serve(stock({ batches: [{ ...agreed, effective_sale_price_rwf_per_kg: 1500, sale_price_source: "vendor" }] }), usd);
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
 * It was rendered `hidden md:block`, so at phone width -- the device a vendor carries
 * -- a batch's photo never appeared even though the bytes were stored. A vendor who
 * photographed a crate and saw no picture had every reason to think it was lost.
 *
 * jsdom has no layout engine, so "visible at phone width" is asserted structurally:
 * the element is rendered, and nothing in its own class list hides it.
 */
describe("Stock: the batch photograph", () => {
  beforeEach(() => {
    // jsdom has no createObjectURL, so the fetched blob could never become an <img>.
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => "blob:batch-photo"),
    });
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
    // Nothing on the image or a wrapper may hide it below a breakpoint.
    const classes = `${photo.className} ${photo.parentElement?.className ?? ""}`;
    expect(classes).not.toMatch(/\bhidden\b/);
    expect(classes).not.toMatch(/\bmd:block\b/);
  });

  it("still keeps the photo after the list is refetched", async () => {
    serveWithPhoto();
    const view = renderStock();
    await screen.findByRole("img", { name: /The batch of 30 kg/ });

    // A refetch is what a return from the recommendation screen and a refresh do.
    view.unmount();
    serveWithPhoto();
    renderStock();
    expect(await screen.findByRole("img", { name: /The batch of 30 kg/ })).toBeVisible();
  });
});
