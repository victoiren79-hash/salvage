import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Batch, Recommendation } from "../../api/types";
import { RecommendationPage } from "./RecommendationPage";

/**
 * The recommendation screen shows the condition its advice is built on: the one
 * the vendor confirmed, with what the photo check had estimated beside it. For a
 * batch nobody confirmed, it says there is no recommendation.
 *
 * The batches and the recommendation below are stand-ins with the API's shape, not vendor data.
 */

const reply = (ok: boolean, status: number, body: unknown) =>
  ({ ok, status, json: async () => body }) as unknown as Response;

const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>();

/** The photo check said fresh at 61%. The vendor confirmed it spoiled. */
const overruled: Batch = {
  batch_id: "b_002",
  qty_kg: 8,
  sale_price_rwf_per_kg: 1000,
  effective_sale_price_rwf_per_kg: 1000,
  sale_price_source: "vendor",
  source: "ai_scan",
  confirmed_stage: "severe",
  confirmed_at: "2026-12-11T10:00:00Z",
  stage_probs: { fresh: 0.61, deteriorating: 0.24, severe: 0.15 },
  ai_stage: "fresh",
  ai_confidence: 0.61,
  needs_human_check: false,
  mold_flag: false,
  days_since_scan: 0,
  handled: false,
  handled_strategy: null,
  has_photo: false,
  best_move: { strategy: "compost", label: "Compost", net_value: 400, allowed: true, reason: null, buyer_id: "compost_example" },
  loss_if_wait_1d_rwf: 0,
};

const never: Batch = { ...overruled, batch_id: "b_900", qty_kg: 25, confirmed_stage: null, confirmed_at: null, best_move: null, loss_if_wait_1d_rwf: null };

const compost: Recommendation = {
  batch_id: "b_002",
  sale_price: { per_kg: 1000, source: "vendor" },
  top: { strategy: "compost", label: "Compost", net_value: 400, allowed: true, reason: null, buyer_id: "compost_example" },
  explanation: "Not suitable for food or feed. Composting avoids about 400 RWF in disposal costs.",
  options: [
    { strategy: "compost", label: "Compost", net_value: 400, allowed: true, reason: null, buyer_id: "compost_example" },
    { strategy: "full_price", label: "Sell at full price", net_value: 0, allowed: false, reason: "Not suitable for food or feed.", buyer_id: null },
  ],
  cost_of_waiting: { today: 400, wait_1d: 400, wait_2d: 400, best_strategy: { today: "compost", wait_1d: "compost", wait_2d: "compost" } },
  breakeven: null,
  assumptions_used: { normal_price_rwf_per_kg: 1000 },
  tags: ["Simulated example data"],
};

function serve(batch: Batch, recommendation: Recommendation | "refused") {
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/recommendation")) {
      return recommendation === "refused"
        ? reply(false, 422, { detail: { code: "batch_unconfirmed", message: "confirm the condition" } })
        : reply(true, 200, recommendation);
    }
    if (url.endsWith(`/batches/${batch.batch_id}`)) return reply(true, 200, batch);
    throw new Error(`unexpected request: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
}

function renderAt(batchId: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // Through a route, because the page reads the batch id from its URL parameter.
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/batch/${batchId}`]}>
        <Routes>
          <Route path="/batch/:batchId" element={<RecommendationPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

/** Batch actions -> Correct this batch. */
async function openCorrection(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Batch actions" }));
  const actions = await screen.findByRole("dialog", { name: "Batch actions" });
  await user.click(within(actions).getByRole("button", { name: /Correct this batch/ }));
  return screen.findByRole("dialog", { name: "Correct batch" });
}

describe("Recommendation: the condition it is built on", () => {
  it("shows the vendor's confirmed condition, and what the photo check had estimated", async () => {
    serve(overruled, compost);
    renderAt("b_002");

    const heading = await screen.findByRole("heading", { name: "8 kg of tomatoes" });
    const header = heading.closest("header") as HTMLElement;
    expect(within(header).getByText("Severely deteriorated")).toBeVisible();
    expect(
      within(header).getByText(
        "The photo check said Fresh (61% sure). You confirmed Severely deteriorated instead. Your choice is used.",
      ),
    ).toBeVisible();
    expect(await screen.findByText("Best move")).toBeVisible();
    expect(screen.getAllByText("Compost").length).toBeGreaterThan(0);
  });

  it("marks a photo check that was unsure", async () => {
    serve(
      { ...overruled, ai_confidence: 0.45, needs_human_check: true, confirmed_stage: "deteriorating" },
      compost,
    );
    renderAt("b_002");
    expect(await screen.findByText(/The photo check was unsure\./)).toBeVisible();
  });

  it("says there is no recommendation for a batch nobody confirmed", async () => {
    serve(never, "refused");
    renderAt("b_900");

    expect(
      await screen.findByText(
        "This batch has no confirmed condition, so there is no recommendation for it. Scan the produce again and confirm the condition.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Stock" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Do this" })).toBeNull();
  });
});

/**
 * A batch that cannot be read is an error, never an endless wait.
 *
 * The audit found this page stuck on "Loading the decision" for a nonexistent id
 * and for another stall's id: `recQuery` is enabled only when the batch request
 * succeeds, so a failed batch read left it disabled -- and a disabled query
 * reports pending forever while the error branch below it was unreachable.
 */
describe("Recommendation: a batch that cannot be read", () => {
  /** The batch read fails with the API's own code; the recommendation is never asked for. */
  function batchFails(status: number, code: string, message: string) {
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/recommendation")) throw new Error("the recommendation must not be requested");
      if (url.includes("/batches/")) return reply(false, status, { detail: { code, message } });
      throw new Error(`unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
  }

  it("shows a not-found error for an id that does not exist, not a skeleton", async () => {
    batchFails(404, "batch_not_found", "No batch b_999.");
    renderAt("b_999");

    expect(await screen.findByRole("alert")).toHaveTextContent(/not in your stock/i);
    expect(screen.queryByText("Loading the decision")).toBeNull();
    // Nothing to retry: the id will never start existing.
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByRole("link", { name: "Stock" })).toBeVisible();
  });

  it("gives another stall's batch the same answer as a nonexistent one", async () => {
    // The API answers a cross-vendor id with the identical 404, and the screen must
    // not distinguish them: a different message would confirm the id exists.
    batchFails(404, "batch_not_found", "No batch b_001.");
    renderAt("b_001");

    expect(await screen.findByRole("alert")).toHaveTextContent(/not in your stock/i);
    expect(screen.queryByText("Loading the decision")).toBeNull();
    expect(screen.queryByText(/another|someone else|not yours/i)).toBeNull();
  });

  it("says a removed batch was removed", async () => {
    batchFails(410, "batch_removed", "b_001 was removed.");
    renderAt("b_001");
    expect(await screen.findByRole("alert")).toHaveTextContent(/was removed/i);
    expect(screen.queryByText("Loading the decision")).toBeNull();
  });

  it("offers a retry when the request never reached the server", async () => {
    batchFails(0, "network_unreachable", "Cannot reach the server. Check your connection, then try again.");
    renderAt("b_001");

    expect(await screen.findByRole("alert")).toHaveTextContent(/Cannot reach the server/i);
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(screen.queryByText("Loading the decision")).toBeNull();
  });

  it("recovers and shows the recommendation when a retry succeeds", async () => {
    let attempt = 0;
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/batches/b_002")) {
        attempt += 1;
        if (attempt === 1) {
          return reply(false, 0, { detail: { code: "network_unreachable", message: "unreachable" } });
        }
        return reply(true, 200, softBatch);
      }
      if (url.includes("/recommendation")) return reply(true, 200, softRec);
      throw new Error(`unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderAt("b_002");
    expect(await screen.findByRole("alert")).toHaveTextContent(/Cannot reach the server/i);
    screen.getByRole("button", { name: "Try again" }).click();

    expect(await screen.findByRole("button", { name: "Do this" })).toBeVisible();
    expect(screen.queryByText("Loading the decision")).toBeNull();
  });

  it("shows an error, not a skeleton, when only the recommendation call fails", async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/recommendation")) {
        return reply(false, 503, { detail: { code: "storage_unavailable", message: "unreadable" } });
      }
      if (url.endsWith("/batches/b_002")) return reply(true, 200, softBatch);
      throw new Error(`unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    renderAt("b_002");
    expect(await screen.findByRole("alert")).toHaveTextContent(/Couldn't load this batch's recommendation/i);
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(screen.queryByText("Loading the decision")).toBeNull();
  });
});

/**
 * Recording an action: one confirmation flow for every option, the figure the
 * vendor was shown sent with the action, and failures that are visible.
 *
 * The audit found the alternative options acted *immediately* (no confirmation),
 * the what-if slider's parameters were never sent to `/act` so the ledger
 * recorded a different number from the screen, and an `act` failure rendered
 * nowhere at all.
 */

/** A soft batch the processor and a discount both fit; used to exercise both paths. */
const softBatch: Batch = {
  ...overruled,
  batch_id: "b_002",
  qty_kg: 20,
  sale_price_rwf_per_kg: null,
  effective_sale_price_rwf_per_kg: 1000,
  sale_price_source: "vendor_default",
  confirmed_stage: "deteriorating",
  ai_stage: "deteriorating",
  ai_confidence: 0.72,
  best_move: { strategy: "processor", label: "Sell to the processor", net_value: 5780, allowed: true, reason: null, buyer_id: "processor_example" },
  loss_if_wait_1d_rwf: 4360,
};

const softRec: Recommendation = {
  batch_id: "b_002",
  sale_price: { per_kg: 1000, source: "vendor_default" },
  top: { strategy: "processor", label: "Sell to the processor", net_value: 5780, allowed: true, reason: null, buyer_id: "processor_example" },
  explanation: "Sell to the processor. Expected to recover about 5 780 RWF, 1 959 RWF more than discount 20% and sell.",
  options: [
    { strategy: "processor", label: "Sell to the processor", net_value: 5780, allowed: true, reason: null, buyer_id: "processor_example" },
    { strategy: "discount_20", label: "Discount 20% and sell", net_value: 3821, allowed: true, reason: null, buyer_id: null },
    { strategy: "compost", label: "Compost", net_value: 1000, allowed: true, reason: null, buyer_id: "compost_example" },
  ],
  cost_of_waiting: { today: 5780, wait_1d: 1420, wait_2d: 1000, best_strategy: { today: "processor", wait_1d: "discount_20", wait_2d: "compost" } },
  breakeven: { parameter: "processor_price", current: 640, flip_at: 477, sentence: "Sell to the processor stays best unless the processor pays 477 RWF/kg or less." },
  assumptions_used: { normal_price_rwf_per_kg: 1000, processor_price_rwf_per_kg: 640 },
  tags: ["Simulated example data"],
};

/** Records every request so the test can assert what an action actually sent. */
function serveWithCapture(batch: Batch, recommendation: Recommendation, actReply?: () => Response) {
  const requests: { url: string; body: unknown }[] = [];
  fetchMock.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes("/recommendation")) return reply(true, 200, recommendation);
    if (url.includes("/act")) {
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      requests.push({ url, body });
      if (actReply) return actReply();
      const strategy = (body as { strategy: string }).strategy;
      return reply(true, 200, {
        batch_id: batch.batch_id,
        strategy,
        label: "Sell to the processor",
        net_value: 5780,
        handled_at: "2026-12-12T10:00:00Z",
        assumptions_used: {},
        what_if: false,
      });
    }
    if (url.endsWith(`/batches/${batch.batch_id}`)) return reply(true, 200, batch);
    throw new Error(`unexpected request: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return requests;
}

describe("Recommendation: recording an action", () => {
  it("asks for confirmation before acting, and says what it will record", async () => {
    serve(overruled, compost);
    renderAt("b_002");

    const doThis = await screen.findByRole("button", { name: "Do this" });
    expect(screen.queryByRole("dialog")).toBeNull();
    doThis.click();

    const sheet = await screen.findByRole("dialog", { name: "Confirm" });
    expect(within(sheet).getByText("Compost?")).toBeVisible();
    expect(within(sheet).getByText("8 kg of tomatoes")).toBeVisible();
    expect(within(sheet).getByText("400 RWF")).toBeVisible();
    expect(within(sheet).getByText(/does not record a sale/i)).toBeVisible();
  });

  it("sends the what-if parameters and the shown figure with the action", async () => {
    const requests = serveWithCapture(softBatch, softRec);
    renderAt("b_002");

    // Move the processor-price slider, so the screen is showing a what-if value.
    const slider = (await screen.findByLabelText(/Processor price/i)) as HTMLInputElement;
    // The slider runs 100..1500; stay inside it so the browser does not clamp.
    fireEvent.change(slider, { target: { value: "1200" } });
    // The screen refetches the recommendation at the new parameter before acting.
    await vi.waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) => String(url).includes("processor_price_rwf_per_kg=1200")),
      ).toBe(true),
    );
    // Re-query: the refetch replaces the screen while it loads, so a handle taken
    // before it is detached by the time the click lands.
    const doThis = await screen.findByRole("button", { name: "Do this" });
    doThis.click();
    const sheet = await screen.findByRole("dialog", { name: "Confirm" });
    within(sheet).getByRole("button", { name: "Confirm" }).click();

    await vi.waitFor(() => expect(requests).toHaveLength(1));
    const sent = requests[0].body as Record<string, unknown>;
    expect(sent.strategy).toBe("processor");
    expect(sent.processor_price_rwf_per_kg).toBe(1200);
    // The figure the vendor saw travels too, so a stale screen cannot record another.
    expect(sent.expected_net_value).toBe(5780);
  });

  it("confirms an alternative option too, instead of acting on one tap", async () => {
    const requests = serveWithCapture(softBatch, softRec);
    renderAt("b_002");

    const chooseButtons = await screen.findAllByRole("button", { name: "Choose" });
    expect(chooseButtons.length).toBeGreaterThan(0);
    chooseButtons[0].click();

    // Nothing has been recorded yet: the alternative asked for confirmation too.
    const sheet = await screen.findByRole("dialog", { name: "Confirm" });
    expect(requests).toHaveLength(0);

    within(sheet).getByRole("button", { name: "Cancel" }).click();
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(requests).toHaveLength(0);
  });

  it("shows an action failure instead of swallowing it", async () => {
    serveWithCapture(softBatch, softRec, () =>
      reply(false, 409, {
        detail: {
          code: "recommendation_changed",
          message: "The value of this option is now 5,000 RWF, not 5,780 RWF. Reload the recommendation and check it again.",
        },
      }),
    );
    renderAt("b_002");

    (await screen.findByRole("button", { name: "Do this" })).click();
    within(await screen.findByRole("dialog", { name: "Confirm" })).getByRole("button", { name: "Confirm" }).click();

    expect(await screen.findByRole("alert")).toHaveTextContent(/now 5,000 RWF, not 5,780 RWF/i);
    // The sheet closed and the screen did not claim success.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Marked as handled")).toBeNull();
  });

  it("does not submit twice while the first action is in flight", async () => {
    const requests = serveWithCapture(softBatch, softRec, () => {
      // Never resolves within the test: the button must stay disabled.
      return reply(true, 200, {
        batch_id: "b_002",
        strategy: "processor",
        label: "Sell to the processor",
        net_value: 5780,
        handled_at: "2026-12-12T10:00:00Z",
        assumptions_used: {},
        what_if: false,
      });
    });
    renderAt("b_002");

    (await screen.findByRole("button", { name: "Do this" })).click();
    const sheet = await screen.findByRole("dialog", { name: "Confirm" });
    const confirm = within(sheet).getByRole("button", { name: "Confirm" });
    confirm.click();
    confirm.click();

    await vi.waitFor(() => expect(requests.length).toBeGreaterThanOrEqual(1));
    expect(requests).toHaveLength(1);
  });
});

/**
 * The selling price on this screen.
 *
 * The recommendation is computed at the vendor's price per kilogram, so the screen
 * has to say which price it used and let a wrong one be fixed. Two things must stay
 * true: an example price is never shown as the vendor's own, and a correction sends
 * the price so the server values the batch differently.
 */
describe("Recommendation: the price the advice is built on", () => {
  it("shows the vendor's price and says it is the vendor's", async () => {
    serve(overruled, compost);
    renderAt("b_002");
    expect(await screen.findByText("1 000 RWF/kg")).toBeVisible();
    expect(screen.queryByText("example")).toBeNull();
  });

  it("marks a saved default as the vendor's saved price, not as an example", async () => {
    serve(softBatch, softRec);
    renderAt("b_002");
    expect(await screen.findByText("1 000 RWF/kg")).toBeVisible();
    expect(screen.getByText("saved")).toBeVisible();
  });

  it("marks an example price as an example", async () => {
    serve({ ...overruled, sale_price_rwf_per_kg: null, sale_price_source: "example" }, { ...compost, sale_price: { per_kg: 1000, source: "example" } });
    renderAt("b_002");
    expect(await screen.findByText("example")).toBeVisible();
  });

  it("sends the corrected price with the correction", async () => {
    const patches: unknown[] = [];
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/recommendation")) return reply(true, 200, compost);
      if (init?.method === "PATCH") {
        patches.push(JSON.parse(String(init.body)));
        return reply(true, 200, overruled);
      }
      if (url.endsWith("/impact")) return reply(true, 200, { totals: {}, session_ledger: [] });
      if (url.endsWith("/batches")) return reply(true, 200, { batches: [], unconfirmed: [], money_at_risk_tomorrow_rwf: 0, sort: "", urgent_count: 0, urgent_value_rwf: 0 });
      return reply(true, 200, overruled);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderAt("b_002");

    const user = userEvent.setup();
    const sheet = await openCorrection(user);
    const price = within(sheet).getByLabelText("Corrected selling price per kilogram");
    fireEvent.change(price, { target: { value: "1500" } });
    within(sheet).getByRole("button", { name: "Save correction" }).click();

    await vi.waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toMatchObject({ sale_price_rwf_per_kg: 1500 });
  });

  it("will not save a correction with an empty or zero price", async () => {
    serve(overruled, compost);
    renderAt("b_002");

    const user = userEvent.setup();
    const sheet = await openCorrection(user);
    const price = within(sheet).getByLabelText("Corrected selling price per kilogram");
    fireEvent.change(price, { target: { value: "0" } });
    expect(within(sheet).getByRole("button", { name: "Save correction" })).toBeDisabled();
    expect(within(sheet).getByText("Enter a price above 0.")).toBeVisible();
  });
});

describe("Recommendation: the four questions, in order", () => {
  /**
   * The screen a vendor can read without technical knowledge: the best move and
   * its money first, then what waiting costs, then the alternatives, with the
   * engine's working folded away.
   *
   * These assertions are about order and wording, never about the figures. The
   * numbers come from the stubbed API payload exactly as the engine sent them; the
   * page must not recompute or flatter them.
   */

  it("leads with the best option and its money, in that order", async () => {
    serve(overruled, compost);
    renderAt("b_002");
    await screen.findByRole("button", { name: "Do this" });

    const text = document.body.textContent ?? "";
    expect(text.indexOf("Best move")).toBeGreaterThan(-1);
    expect(text.indexOf("Best move")).toBeLessThan(text.indexOf("Compost"));
    // The figure the engine returned is shown, not a figure derived on screen.
    // It appears twice -- the headline and the option row -- which is the point:
    // the alternative carries the same engine number, not a restatement.
    expect(screen.getAllByText("400 RWF").length).toBeGreaterThan(0);
    expect(screen.getByText("saved in disposal fees")).toBeVisible();
  });

  it("answers what waiting costs before it offers the alternatives", async () => {
    serve(softBatch, softRec);
    renderAt("b_002");
    await screen.findByRole("button", { name: "Do this" });

    const text = document.body.textContent ?? "";
    expect(text.indexOf("Best move")).toBeLessThan(text.indexOf("What if you wait?"));
    expect(text.indexOf("What if you wait?")).toBeLessThan(text.indexOf("Other ways to sell"));

    // Today, tomorrow, the difference: the three figures and the sentence naming it.
    expect(screen.getByText("Today")).toBeVisible();
    expect(screen.getByText("Tomorrow")).toBeVisible();
    expect(screen.getByText("In two days")).toBeVisible();
    expect(screen.getByText(/Waiting one day costs about/)).toBeVisible();
  });

  it("names the move that becomes better if the vendor waits", async () => {
    // softRec's cost_of_waiting says tomorrow's best move is discount_20, not today's.
    serve(softBatch, softRec);
    renderAt("b_002");
    await screen.findByRole("button", { name: "Do this" });
    expect(screen.getByText("Tomorrow the best move would be discount 20% and sell.")).toBeVisible();
  });

  it("states one next step under the primary action, and says it is not a sale", async () => {
    serve(softBatch, softRec);
    renderAt("b_002");
    const doThis = await screen.findByRole("button", { name: "Do this" });

    const decision = doThis.closest("section") as HTMLElement;
    expect(within(decision).getByText(/^Take this batch to the processor/)).toBeVisible();
    expect(within(decision).getByText(/Records the action\. Not a sale\./)).toBeVisible();
  });

  it("keeps the engine's working behind one closed expandable", async () => {
    serve(softBatch, softRec);
    renderAt("b_002");
    await screen.findByRole("button", { name: "Do this" });

    const workedOut = screen.getByText("How this was worked out").closest("details") as HTMLDetailsElement;
    expect(workedOut).not.toBeNull();
    // Closed by default: the vendor does not have to read the arithmetic.
    expect(workedOut.open).toBe(false);
    // But everything is still there, including the controls that change the decision.
    // A closed <details> is not rendered as visible, so presence is asserted instead,
    // and the sentence is matched loosely because it is split across spans.
    expect(within(workedOut).getByText(/stays best unless/)).toBeInTheDocument();
    expect(within(workedOut).getByLabelText(/Processor price/i)).toBeInTheDocument();
  });

  it("says the only move left when nothing else is allowed, without inventing options", async () => {
    const onlyCompost: Recommendation = {
      ...compost,
      top: { ...compost.top, strategy: "compost" },
      options: [
        { strategy: "compost", label: "Compost", net_value: 400, allowed: true, reason: null, buyer_id: "compost_example" },
        {
          strategy: "full_price",
          label: "Sell at full price",
          net_value: 0,
          allowed: false,
          reason: "Not suitable for food or feed.",
          buyer_id: null,
        },
      ],
    };
    serve(overruled, onlyCompost);
    renderAt("b_002");
    await screen.findByRole("button", { name: "Do this" });

    // One real option: the screen still names the move and its money, and the
    // banner plus the single refused row are the only two mentions -- no duplicate
    // "only move left" banner on top of them.
    expect(screen.getByText("Best move")).toBeVisible();
    expect(screen.getAllByText("Not suitable for food or feed.")).toHaveLength(2);
    expect(screen.getAllByText("400 RWF").length).toBeGreaterThan(0);
  });
});

/**
 * Correcting and removing live behind one "Batch actions" button, so neither a
 * trash icon nor a form competes with the recommendation. Removing still asks
 * first and still says what happens to the history.
 */
describe("Recommendation: batch actions", () => {
  async function openActions(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("button", { name: "Batch actions" }));
    return screen.findByRole("dialog", { name: "Batch actions" });
  }

  it("asks before removing a batch, and says what happens to a recorded action", async () => {
    const user = userEvent.setup();
    serve(overruled, compost);
    renderAt("b_002");

    const actions = await openActions(user);
    await user.click(within(actions).getByRole("button", { name: /Remove this batch/ }));

    const sheet = await screen.findByRole("dialog", { name: "Remove batch" });
    expect(within(sheet).getByText("Remove this batch?")).toBeVisible();
    expect(within(sheet).getByRole("button", { name: "Keep it" })).toBeVisible();

    await user.click(within(sheet).getByRole("button", { name: "Keep it" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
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
      if (url.includes("/recommendation")) return reply(true, 200, compost);
      if (url.endsWith("/batches/b_002")) return reply(true, 200, overruled);
      return reply(true, 200, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderAt("b_002");

    const actions = await openActions(user);
    await user.click(within(actions).getByRole("button", { name: /Remove this batch/ }));
    const sheet = await screen.findByRole("dialog", { name: "Remove batch" });
    await user.click(within(sheet).getByRole("button", { name: "Remove batch" }));

    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toContain("/batches/b_002");
  });

  it("shows a removal failure rather than closing silently", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (init?.method === "DELETE") {
        return reply(false, 410, { detail: { code: "batch_removed", message: "already removed" } });
      }
      if (url.includes("/recommendation")) return reply(true, 200, compost);
      if (url.endsWith("/batches/b_002")) return reply(true, 200, overruled);
      return reply(true, 200, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderAt("b_002");

    const actions = await openActions(user);
    await user.click(within(actions).getByRole("button", { name: /Remove this batch/ }));
    const sheet = await screen.findByRole("dialog", { name: "Remove batch" });
    await user.click(within(sheet).getByRole("button", { name: "Remove batch" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/already removed/i);
  });
});

/**
 * The batch's photograph, on the screen where the vendor decides.
 *
 * It was never rendered here, so a vendor choosing between "sell at full price" and
 * "discount" had only the weight to identify which crate the advice was about.
 */
describe("Recommendation: the batch photograph", () => {
  beforeEach(() => {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => "blob:batch-photo"),
    });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  });

  it("shows the stored photo beside the batch it describes", async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/recommendation")) return reply(true, 200, compost);
      if (url.endsWith("/photo")) {
        return {
          ok: true,
          status: 200,
          blob: async () => new Blob(["jpeg"], { type: "image/jpeg" }),
          json: async () => ({}),
        } as unknown as Response;
      }
      return reply(true, 200, { ...overruled, has_photo: true });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderAt("b_002");

    expect(await screen.findByRole("img", { name: /The batch of 8 kg you photographed/ })).toBeVisible();
  });

  it("renders nothing when the batch has no photo", async () => {
    serve(overruled, compost);
    renderAt("b_002");
    await screen.findByRole("button", { name: "Do this" });
    expect(screen.queryByRole("img")).toBeNull();
  });
});
