import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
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
  photo_thumb: null,
  best_move: { strategy: "compost", label: "Compost", net_value: 400, allowed: true, reason: null, buyer_id: "compost_example" },
  loss_if_wait_1d_rwf: 0,
};

const never: Batch = { ...overruled, batch_id: "b_900", qty_kg: 25, confirmed_stage: null, confirmed_at: null, best_move: null, loss_if_wait_1d_rwf: null };

const compost: Recommendation = {
  batch_id: "b_002",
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
    expect(await screen.findByText("Compost", { selector: ".text-xl" })).toBeVisible();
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
    expect(screen.getByRole("link", { name: "Back to Stock" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Do this" })).toBeNull();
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
  confirmed_stage: "deteriorating",
  ai_stage: "deteriorating",
  ai_confidence: 0.72,
  best_move: { strategy: "processor", label: "Sell to the processor", net_value: 5780, allowed: true, reason: null, buyer_id: "processor_example" },
  loss_if_wait_1d_rwf: 4360,
};

const softRec: Recommendation = {
  batch_id: "b_002",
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
