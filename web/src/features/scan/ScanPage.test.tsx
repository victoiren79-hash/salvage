import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelCard, ScanResult } from "../../api/types";
import { ScanPage } from "./ScanPage";

/**
 * The Scan screen is where the vendor confirms a condition. These tests check
 * what the screen shows and what it sends: that the photo check's estimate is
 * never taken as the vendor's choice, that nothing is sent until they choose,
 * and that the estimate and the confirmation travel as two fields.
 *
 * The server's own answers are stubbed here (as stand-ins, not as vendor data).
 * That the server itself refuses an unconfirmed batch is proved in api/tests.
 */

vi.mock("../../api/client", async (importOriginal) => {
  // The real request code runs against the stubbed fetch. The photo path is replaced:
  // it needs a canvas and `createImageBitmap`, which jsdom does not have. What these
  // tests check is the *shape* of what is sent (a data URL carrying the bytes), not
  // the JPEG encoding itself.
  return {
    ...(await importOriginal<typeof import("../../api/client")>()),
    compressPhoto: async (file: File) => new Blob([file], { type: "image/jpeg" }),
    asDataUrl: async (file: File) => {
      const bytes = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("unreadable"));
        reader.readAsDataURL(file);
      });
      return bytes;
    },
  };
});

/** A photo check's answer. A stand-in for the server, with the shape of `ScanOut`. */
const SAYS_FRESH: ScanResult = {
  stage_probs: { fresh: 0.72, deteriorating: 0.21, severe: 0.07 },
  top_stage: "fresh",
  reading: "reading",
  confidence: 0.72,
  needs_human_check: false,
  note: "Looks fresh: firm, even colour, no soft spots visible.",
  model_version: "mobilenet_v3_small-tomato-v1",
};

/**
 * The vendor's reported result, verbatim: the model's own output for a photograph
 * of fresh, intact red tomatoes. The server now declines to name a stage, and the
 * screen must not name one either.
 */
const CANNOT_TELL: ScanResult = {
  stage_probs: { fresh: 0.248, deteriorating: 0.2918, severe: 0.4602 },
  top_stage: null,
  reading: "inconclusive",
  confidence: 0.4602,
  needs_human_check: true,
  note: "Unable to assess confidently. Look at the produce and choose its condition yourself.",
  model_version: "mobilenet_v3_small-tomato-v1",
};

const REFUSED_UNCONFIRMED = { detail: { code: "batch_unconfirmed", message: "confirm the condition" } };
const NO_PHOTO_CHECK = { detail: { code: "model_unavailable", message: "The photo check is not loaded." } };

const reply = (ok: boolean, status: number, body: unknown) =>
  ({ ok, status, json: async () => body }) as unknown as Response;

const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>();

/** The JSON body of every POST the screen sent that is not the photo upload. */
function sentBatches(): Array<Record<string, unknown>> {
  return fetchMock.mock.calls
    .filter(([, init]) => typeof init?.body === "string")
    .map(([, init]) => JSON.parse(init?.body as string) as Record<string, unknown>);
}

/** The model card the disclosure reads, with the shape of `GET /scan/model`. */
const MODEL_CARD: ModelCard = {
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

/** The vendor's account, as `GET /vendors/me` returns it. */
const PROFILE = {
  vendor_id: "v_test",
  name: "Test stall",
  default_sale_price_rwf_per_kg: 1200,
  example_sale_price_rwf_per_kg: 1000,
  created_at: "2026-12-13T10:00:00Z",
};

/**
 * A server that answers `/scan` with `estimate`, `/batches` with whatever `added`
 * replies, `/scan/model` with the model card, and `/vendors/me` with the profile.
 */
function server(estimate: ScanResult | "unavailable", added: () => Response = () => reply(true, 201, { batch_id: "b_004" })) {
  fetchMock.mockImplementation(async (input, init) => {
    void init; // recorded by the mock for sentBatches(); the throwaway arg keeps the signature
    const url = String(input);
    if (url.endsWith("/scan/model")) return reply(true, 200, MODEL_CARD);
    if (url.endsWith("/vendors/me")) return reply(true, 200, PROFILE);
    if (url.endsWith("/scan")) {
      return estimate === "unavailable" ? reply(false, 503, NO_PHOTO_CHECK) : reply(true, 200, estimate);
    }
    if (url.endsWith("/batches")) return added();
    throw new Error(`unexpected request: ${url}`);
  });
}

function renderScan() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <ScanPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function uploadPhoto(user: ReturnType<typeof userEvent.setup>, name = "tomato.jpg") {
  await user.upload(screen.getByLabelText("Photo of the tomato batch"), new File(["photo"], name, { type: "image/jpeg" }));
}

function choice() {
  return within(screen.getByRole("group", { name: "Confirm the condition" }));
}

function addButton() {
  return screen.getByRole("button", { name: "Confirm and add to stock" });
}

/** `aria-pressed` of the three condition chips, best to worst. */
function pressed(): string[] {
  return choice().getAllByRole("button").map((chip) => chip.getAttribute("aria-pressed") ?? "");
}

beforeEach(() => {
  // The photo preview is an object URL; jsdom has no createObjectURL.
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:preview") });
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe("Scan screen: the estimate is shown, never chosen", () => {
  it("shows what the photo check estimated and how sure it is, and says it decides nothing by itself", async () => {
    const user = userEvent.setup();
    server(SAYS_FRESH);
    vi.stubGlobal("fetch", fetchMock);
    renderScan();
    await uploadPhoto(user);

    const result = await screen.findByLabelText("Photo check result");
    expect(within(result).getByText("Fresh")).toBeVisible();
    expect(within(result).getByRole("progressbar", { name: "How sure the AI is" })).toHaveAttribute("aria-valuenow", "72");
    expect(within(result).getByText("72%")).toBeVisible();
    expect(result.textContent).toContain("Looks fresh: firm, even colour, no soft spots visible.");
    expect(result.textContent).toContain("It does not decide anything until you confirm the condition below.");
    expect(
      screen.getByText("The photo check is a visual estimate, not a food-safety assessment.", {
        selector: "span",
      }),
    ).toBeVisible();
  });

  it("does not take the estimate as the vendor's choice, and adds nothing until they choose", async () => {
    const user = userEvent.setup();
    server(SAYS_FRESH);
    vi.stubGlobal("fetch", fetchMock);
    renderScan();
    await uploadPhoto(user);
    await screen.findByLabelText("Photo check result");

    // The estimate says fresh; no chip is selected for it, and nothing says one was.
    expect(pressed()).toEqual(["false", "false", "false"]);
    expect(screen.queryByRole("status")).toBeNull();
    expect(addButton()).toBeDisabled();

    await user.click(addButton());
    expect(sentBatches()).toEqual([]);
  });

  it("sends the vendor's confirmation beside the estimate once they choose", async () => {
    const user = userEvent.setup();
    server(SAYS_FRESH);
    vi.stubGlobal("fetch", fetchMock);
    renderScan();
    await uploadPhoto(user);
    await screen.findByLabelText("Photo check result");

    await user.click(choice().getByRole("button", { name: "Deteriorating" }));
    expect(pressed()).toEqual(["false", "true", "false"]);
    expect(addButton()).toBeEnabled();
    await user.click(addButton());

    await waitFor(() => expect(sentBatches()).toHaveLength(1));
    // The photo travels as the bytes themselves. A `blob:` URL used to be sent here,
    // and it is local to one page load: the server could not read it, so no photo was
    // ever stored. The exact base64 is jsdom's File implementation, not the point.
    const sent = sentBatches()[0];
    expect(String(sent.photo_thumb)).toMatch(/^data:image\/jpeg;base64,/);
    expect(sent).toEqual({
      stage_probs: SAYS_FRESH.stage_probs,
      confirmed_stage: "deteriorating",
      photo_thumb: expect.stringMatching(/^data:image\/jpeg;base64,/),
      qty_kg: 20,
      mold_flag: false,
    });
  });

  it("keeps the estimate on record when the vendor confirms a different condition", async () => {
    const user = userEvent.setup();
    server(SAYS_FRESH);
    vi.stubGlobal("fetch", fetchMock);
    renderScan();
    await uploadPhoto(user);
    const result = await screen.findByLabelText("Photo check result");

    await user.click(choice().getByRole("button", { name: "Severely deteriorated" }));
    // Both are on screen, said separately.
    expect(within(result).getByText("Fresh")).toBeVisible();
    expect(screen.getByText("You confirmed Severely deteriorated. The photo check estimated Fresh. Your choice is used.")).toBeVisible();
    await user.click(addButton());

    await waitFor(() => expect(sentBatches()).toHaveLength(1));
    const body = sentBatches()[0];
    expect(body.confirmed_stage).toBe("severe");
    expect(body.stage_probs).toEqual(SAYS_FRESH.stage_probs); // the estimate, unchanged
    expect(body).not.toHaveProperty("stage_override");
  });
});

describe("Scan screen: the photo check cannot assess the batch", () => {
  it("says so plainly, names no condition, and draws no stamp", async () => {
    const user = userEvent.setup();
    server(CANNOT_TELL);
    vi.stubGlobal("fetch", fetchMock);
    renderScan();
    await uploadPhoto(user);

    const result = await screen.findByLabelText("Photo check result");
    expect(within(result).getByRole("alert")).toHaveTextContent(
      "The photo check could not assess this batch confidently.",
    );
    // Not one of the three condition words is printed by the estimate: naming
    // "Severely deteriorated" at 46% was the defect the vendor reported.
    expect(result.textContent).not.toMatch(/Looks fresh|May be deteriorating|Looks severely deteriorated/);
    expect(within(result).queryByText("Severely deteriorated")).toBeNull();
    expect(within(result).queryByText("Fresh")).toBeNull();
    expect(within(result).queryByRole("progressbar")).toBeNull();
    expect(result.textContent).toContain("The photo check could not assess this batch confidently.");
    expect(result.textContent).toContain("Look at the tomatoes yourself and choose below.");

    // Nothing is pre-selected, and the retake is named for what it is.
    expect(pressed()).toEqual(["false", "false", "false"]);
    expect(addButton()).toBeDisabled();
    expect(sentBatches()).toEqual([]);
    expect(screen.getByRole("button", { name: "Take a clearer photo" })).toBeVisible();
  });

  it("still sends the probabilities and the vendor's own choice", async () => {
    const user = userEvent.setup();
    server(CANNOT_TELL);
    vi.stubGlobal("fetch", fetchMock);
    renderScan();
    await uploadPhoto(user);
    await screen.findByLabelText("Photo check result");

    await user.click(choice().getByRole("button", { name: "Fresh" }));
    expect(screen.getByText("You confirmed Fresh. The photo check could not assess the produce.")).toBeVisible();
    await user.click(addButton());

    await waitFor(() => expect(sentBatches()).toHaveLength(1));
    // The evidence is kept; the stage is not invented by the screen.
    expect(sentBatches()[0].stage_probs).toEqual(CANNOT_TELL.stage_probs);
    expect(sentBatches()[0].confirmed_stage).toBe("fresh");
  });
});

describe("Scan screen: no usable photo check", () => {
  it("lets the vendor enter the condition by hand when the photo check is unavailable", async () => {
    const user = userEvent.setup();
    server("unavailable");
    vi.stubGlobal("fetch", fetchMock);
    renderScan();
    await uploadPhoto(user);

    expect(await screen.findByText("The photo check is not available right now.")).toBeVisible();
    expect(screen.getByText("You can still enter the condition by hand below.")).toBeVisible();
    expect(pressed()).toEqual(["false", "false", "false"]);
    expect(addButton()).toBeDisabled();

    await user.click(choice().getByRole("button", { name: "Fresh" }));
    expect(screen.getByText("Entered by hand: Fresh. No photo check was used.")).toBeVisible();
    await user.click(addButton());

    // A manual entry: the vendor's condition only. No estimate, no confidence, nothing invented.
    await waitFor(() => expect(sentBatches()).toHaveLength(1));
    expect(sentBatches()[0]).toEqual({ stage_override: "fresh", qty_kg: 20, mold_flag: false });
  });

  it("can enter a batch by hand without taking a photo at all", async () => {
    const user = userEvent.setup();
    server("unavailable");
    vi.stubGlobal("fetch", fetchMock);
    renderScan();

    expect(addButton()).toBeDisabled();
    await user.click(choice().getByRole("button", { name: "Deteriorating" }));
    await user.click(addButton());

    await waitFor(() => expect(sentBatches()).toHaveLength(1));
    expect(sentBatches()[0]).toEqual({ stage_override: "deteriorating", qty_kg: 20, mold_flag: false });
    // Nothing was sent to /scan: the batch is the vendor's own entry.
    const scanned = fetchMock.mock.calls.filter(([input]) => String(input).endsWith("/scan"));
    expect(scanned).toHaveLength(0);
  });

  it("starts the confirmation again when a new photo is taken", async () => {
    const user = userEvent.setup();
    server(SAYS_FRESH);
    vi.stubGlobal("fetch", fetchMock);
    renderScan();
    await uploadPhoto(user, "first.jpg");
    await screen.findByLabelText("Photo check result");
    await user.click(choice().getByRole("button", { name: "Fresh" }));
    expect(addButton()).toBeEnabled();

    await uploadPhoto(user, "second.jpg");
    await screen.findByLabelText("Photo check result");
    expect(pressed()).toEqual(["false", "false", "false"]);
    expect(addButton()).toBeDisabled();
  });
});

describe("Scan screen: the server's refusal", () => {
  it("tells the vendor to confirm when the server refuses the batch as unconfirmed", async () => {
    const user = userEvent.setup();
    server(SAYS_FRESH, () => reply(false, 422, REFUSED_UNCONFIRMED));
    vi.stubGlobal("fetch", fetchMock);
    renderScan();
    await uploadPhoto(user);
    await screen.findByLabelText("Photo check result");
    await user.click(choice().getByRole("button", { name: "Fresh" }));
    await user.click(addButton());

    expect(await screen.findByText("Confirm the condition first: choose what the tomatoes are like.")).toBeVisible();
    expect(addButton()).toBeEnabled(); // they can choose again
  });
});

/**
 * Quantity entry.
 *
 * The audit found the ± buttons made 4 kg cost sixteen taps and 250 kg
 * impossible, because the control stopped at 1000 and started at 20. The field
 * now takes a direct number inside the API's own bounds, with presets for the
 * common sizes.
 */
describe("Scan: entering the batch weight", () => {
  async function renderAndConfirm() {
    const user = userEvent.setup();
    server(SAYS_FRESH);
    vi.stubGlobal("fetch", fetchMock);
    renderScan();
    await user.click(choice().getByRole("button", { name: "Severely deteriorated" }));
    return user;
  }

  it("accepts a small batch that the buttons could not have reached", async () => {
    const user = await renderAndConfirm();
    const field = screen.getByLabelText("Quantity in kilograms");
    await user.clear(field);
    await user.type(field, "4");

    await user.click(screen.getByRole("button", { name: "Confirm and add to stock" }));
    await waitFor(() => expect(sentBatches()).toHaveLength(1));
    expect(sentBatches()[0].qty_kg).toBe(4);
  });

  it("accepts a large batch directly", async () => {
    const user = await renderAndConfirm();
    const field = screen.getByLabelText("Quantity in kilograms");
    await user.clear(field);
    await user.type(field, "250");

    await user.click(screen.getByRole("button", { name: "Confirm and add to stock" }));
    await waitFor(() => expect(sentBatches()).toHaveLength(1));
    expect(sentBatches()[0].qty_kg).toBe(250);
  });

  it("fills the field from a preset", async () => {
    const user = await renderAndConfirm();
    await user.click(screen.getByRole("button", { name: "100 kg" }));

    const field = screen.getByLabelText("Quantity in kilograms") as HTMLInputElement;
    expect(field.value).toBe("100");
    await user.click(screen.getByRole("button", { name: "Confirm and add to stock" }));
    await waitFor(() => expect(sentBatches()).toHaveLength(1));
    expect(sentBatches()[0].qty_kg).toBe(100);
  });

  it("marks the preset that matches the typed value", async () => {
    const user = await renderAndConfirm();
    await user.click(screen.getByRole("button", { name: "20 kg" }));
    expect(screen.getByRole("button", { name: "20 kg" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "50 kg" })).toHaveAttribute("aria-pressed", "false");
  });

  it("refuses zero and explains why, without sending anything", async () => {
    const user = await renderAndConfirm();
    const field = screen.getByLabelText("Quantity in kilograms");
    await user.clear(field);
    await user.type(field, "0");

    expect(await screen.findByRole("alert")).toHaveTextContent(/must be more than 0 kg/i);
    expect(screen.getByRole("button", { name: "Confirm and add to stock" })).toBeDisabled();
    expect(sentBatches()).toHaveLength(0);
  });

  it("refuses a weight above the API limit rather than letting the server reject it", async () => {
    const user = await renderAndConfirm();
    const field = screen.getByLabelText("Quantity in kilograms");
    await user.clear(field);
    await user.type(field, "10001");

    expect(await screen.findByRole("alert")).toHaveTextContent(/more than 10000 kg/i);
    expect(screen.getByRole("button", { name: "Confirm and add to stock" })).toBeDisabled();
  });

  it("refuses an empty field instead of sending zero", async () => {
    const user = await renderAndConfirm();
    await user.clear(screen.getByLabelText("Quantity in kilograms"));
    expect(screen.getByRole("button", { name: "Confirm and add to stock" })).toBeDisabled();
    expect(sentBatches()).toHaveLength(0);
  });

  it("accepts a fractional weight", async () => {
    const user = await renderAndConfirm();
    const field = screen.getByLabelText("Quantity in kilograms");
    await user.clear(field);
    await user.type(field, "12.5");

    await user.click(screen.getByRole("button", { name: "Confirm and add to stock" }));
    await waitFor(() => expect(sentBatches()).toHaveLength(1));
    expect(sentBatches()[0].qty_kg).toBe(12.5);
  });
});

/**
 * The selling price.
 *
 * The engine values every option from this figure, so a batch without one is valued
 * at an assumption. These tests pin three things: the price is optional, the
 * vendor's saved default is offered rather than retyped, and the number is checked
 * before it is sent.
 */
describe("Scan: the vendor's selling price", () => {
  async function ready() {
    const user = userEvent.setup();
    server(SAYS_FRESH);
    vi.stubGlobal("fetch", fetchMock);
    renderScan();
    await uploadPhoto(user);
    await screen.findByLabelText("Photo check result");
    await user.click(choice().getByRole("button", { name: "Fresh" }));
    return user;
  }

  it("sends the price the vendor entered", async () => {
    const user = await ready();
    await user.type(screen.getByLabelText("Selling price per kilogram"), "1500");
    await user.click(addButton());

    await waitFor(() => expect(sentBatches()).toHaveLength(1));
    expect(sentBatches()[0].sale_price_rwf_per_kg).toBe(1500);
  });

  it("leaves the price out when the field is empty, so the saved price applies", async () => {
    const user = await ready();
    await user.click(addButton());

    await waitFor(() => expect(sentBatches()).toHaveLength(1));
    expect(sentBatches()[0]).not.toHaveProperty("sale_price_rwf_per_kg");
  });

  it("offers the vendor's saved price rather than making them retype it", async () => {
    server(SAYS_FRESH);
    vi.stubGlobal("fetch", fetchMock);
    renderScan();
    expect(await screen.findByText(/Leave empty to use your saved price: 1,200 RWF\/kg/)).toBeVisible();
    expect(screen.getByLabelText("Selling price per kilogram")).toHaveAttribute("placeholder", "1200");
  });

  it("shows the arithmetic for the batch as it is typed", async () => {
    const user = await ready();
    const field = screen.getByLabelText("Selling price per kilogram");
    await user.type(field, "1000");
    // 10 kg default weight x 1000: what the batch would bring in if it all sold.
    expect(screen.getByText(/Example: 1,000 × 20 kg = 20,000 RWF if it all sells/)).toBeVisible();
  });

  it("refuses a price of zero rather than sending it", async () => {
    const user = await ready();
    await user.type(screen.getByLabelText("Selling price per kilogram"), "0");
    expect(await screen.findByRole("alert")).toHaveTextContent(/price must be more than 0/i);
    expect(addButton()).toBeDisabled();
  });
});
