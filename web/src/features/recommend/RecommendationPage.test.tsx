import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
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

const fetchMock = vi.fn<(input: string | URL | Request) => Promise<Response>>();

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
