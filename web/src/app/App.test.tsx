import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useRoutes } from "react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_EXPIRED_EVENT } from "../api/client";
import { clearSession, saveSession } from "../api/session";
import { routes } from "./routes";

/**
 * The route tree is rendered through the declarative router: the data router
 * used in production builds undici Request objects whose AbortSignal fails
 * jsdom's realm checks on Node >= 20, which would crash every navigation.
 * `useRoutes` exercises the same route components and links synchronously.
 *
 * There is no sign-up. A visitor with no saved token is put inside the stall by
 * the shell itself; these tests pin that front door, the one navigation landmark,
 * and the fact that an expired token walks back in rather than showing a form.
 */
function AppRoutes() {
  return useRoutes(routes);
}

const testQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });

function renderAt(initialPath: string, client: QueryClient = testQueryClient()) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialPath]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const reply = (ok: boolean, status: number, body: unknown) =>
  ({ ok, status, json: async () => body }) as unknown as Response;

/** The only endpoints the shell asks for when it opens a stall. */
function serveShell() {
  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith("/stall/session")) {
      return reply(true, 200, { vendor_id: "v_test", name: "Test stall", token: "slv_test_token" });
    }
    if (url.endsWith("/vendors/me")) {
      return reply(true, 200, {
        vendor_id: "v_test",
        name: "Test stall",
        default_sale_price_rwf_per_kg: 1000,
        example_sale_price_rwf_per_kg: 1000,
        created_at: "2026-12-13T10:00:00Z",
      });
    }
    if (url.endsWith("/currency")) {
      return reply(true, 200, {
        currency: "RWF",
        unit_of_record: "RWF",
        supported: ["RWF", "USD"],
        rate: { rwf_per_usd: 1478.66, retrieved_at: "2026-12-14T00:02:31Z", provider: "test" },
        policy: "",
      });
    }
    if (url.endsWith("/batches")) {
      return reply(true, 200, {
        batches: [],
        unconfirmed: [],
        money_at_risk_tomorrow_rwf: 0,
        sort: "",
        urgent_count: 0,
        urgent_value_rwf: 0,
      });
    }
    return reply(true, 200, {});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  clearSession();
  // A token-shaped string is enough to be already inside the stall: nothing in
  // these tests reaches the network unless a test serves it.
  saveSession({ token: "slv_test_token", name: "Test stall" });
  // Serve the shell's own reads in every test. Leaving them to the real fetch
  // leaves requests pending against a server that is not running, and the next
  // test's mock can then be installed while the previous request is still open.
  serveShell();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("app shell", () => {
  it("lands on Scan with three tabs in order", () => {
    renderAt("/");
    expect(screen.getByRole("heading", { name: "Scan a batch" })).toBeVisible();
    const nav = screen.getByRole("navigation", { name: "Main" });
    const links = within(nav)
      .getAllByRole("link")
      .map((link) => link.textContent?.trim());
    expect(links).toEqual(["Scan", "Stock", "Impact"]);
  });

  it("switches to Stock and moves the current-page marker", async () => {
    const user = userEvent.setup();
    renderAt("/scan");
    const nav = screen.getByRole("navigation", { name: "Main" });
    await user.click(screen.getByRole("link", { name: "Stock" }));
    expect(screen.getByRole("heading", { name: "Stock" })).toBeVisible();
    const current = within(nav)
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "page")
      .map((link) => link.textContent?.trim());
    expect(current).toEqual(["Stock"]);
  });

  it("keeps Stock marked while a batch decision is open", async () => {
    renderAt("/batch/b_001");
    const nav = screen.getByRole("navigation", { name: "Main" });
    const current = within(nav)
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "page")
      .map((link) => link.textContent?.trim());
    expect(current).toEqual(["Stock"]);
  });

  it("shows a friendly page for unknown paths", () => {
    renderAt("/nowhere");
    expect(screen.getByRole("heading", { name: "Page not found" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Go to Scan" })).toBeVisible();
  });

  it("always shows the honesty line on the Scan page", () => {
    renderAt("/scan");
    expect(screen.getByText("The photo check is a visual estimate, not a food-safety assessment.")).toBeVisible();
  });

  it("has no settings surface, and no way to sign out", () => {
    renderAt("/scan");
    expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
    // The only choices on the first screen are about the batch in front of the vendor.
    expect(screen.getByRole("group", { name: "What do you see?" })).toBeVisible();
    expect(screen.getByLabelText("Quantity in kilograms")).toBeVisible();
    expect(screen.getByLabelText("Selling price per kilogram")).toBeVisible();
  });

  it("has exactly one navigation landmark", () => {
    renderAt("/scan");
    expect(screen.getAllByRole("navigation", { name: "Main" })).toHaveLength(1);
  });

  it("does not put a filter on the masthead, which would trap the phone tab bar", () => {
    /**
     * A `backdrop-filter` on an ancestor makes it the containing block for
     * `position: fixed` children. The phone tab bar *is* such a child, so a blurred
     * header laid it out against the 64px masthead: the bar drew over the wordmark
     * and the settings button. jsdom does not lay anything out, so this pins the
     * class that caused it rather than the geometry: a filter must be behind a
     * `lg:` prefix, where the bar is static and a filter can no longer move it.
     */
    renderAt("/scan");
    const header = document.querySelector("header");
    expect(header).not.toBeNull();
    const classes = (header?.className ?? "").split(/\s+/);
    const filtering = classes.filter((name) => /(^|:)backdrop-blur/.test(name));
    expect(filtering.every((name) => name.startsWith("lg:"))).toBe(true);
  });
});

describe("without a saved session", () => {
  it("opens the stall without asking anyone to sign in", async () => {
    clearSession();
    const fetchMock = serveShell();
    renderAt("/stock");

    // The shell asks the server for a stall token, then renders the app.
    expect(await screen.findByRole("heading", { name: "Stock" }, { timeout: 3000 })).toBeVisible();
    expect(screen.getByRole("navigation", { name: "Main" })).toBeVisible();
    expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith("/stall/session"))).toBe(true);
    expect(window.localStorage.getItem("salvage.vendor.token")).toBe("slv_test_token");
    expect(screen.queryByLabelText(/password/i)).toBeNull();
  });

  it("says so plainly when the stall cannot be opened, and retries", async () => {
    clearSession();
    let attempts = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith("/stall/session")) {
          attempts += 1;
          return attempts === 1
            ? reply(false, 503, { detail: { code: "starter_unavailable", message: "not ready" } })
            : reply(true, 200, { vendor_id: "v_test", name: "Test stall", token: "slv_test_token" });
        }
        if (url.endsWith("/vendors/me")) return reply(true, 200, { name: "Test stall" });
        if (url.endsWith("/currency")) {
          return reply(true, 200, {
            currency: "RWF",
            unit_of_record: "RWF",
            supported: ["RWF", "USD"],
            rate: { rwf_per_usd: 1478.66, retrieved_at: "2026-12-14T00:02:31Z", provider: "test" },
            policy: "",
          });
        }
        if (url.endsWith("/batches")) {
          return reply(true, 200, {
            batches: [],
            unconfirmed: [],
            money_at_risk_tomorrow_rwf: 0,
            sort: "",
            urgent_count: 0,
            urgent_value_rwf: 0,
          });
        }
        return reply(true, 200, {});
      }),
    );

    const user = userEvent.setup();
    renderAt("/scan");
    expect(await screen.findByRole("alert")).toHaveTextContent(/Could not open the stall/i);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Scan a batch" }, { timeout: 3000 })).toBeVisible();
    expect(attempts).toBe(2);
  });
});

describe("an expired token", () => {
  it("drops the cached stall, opens a new one, and never shows a sign-in form", async () => {
    serveShell();
    const queryClient = testQueryClient();
    queryClient.setQueryData(["batches"], { batches: [{ batch_id: "b_001" }] });
    queryClient.setQueryData(["impact"], { session_ledger: [{ batch_id: "b_001" }] });

    renderAt("/scan", queryClient);
    expect(queryClient.getQueryData(["batches"])).toBeDefined();

    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));

    await waitFor(() => expect(queryClient.getQueryData(["batches"])).toBeUndefined());
    expect(queryClient.getQueryData(["impact"])).toBeUndefined();
    expect(await screen.findByRole("heading", { name: "Scan a batch" })).toBeVisible();
    expect(screen.queryByLabelText(/password/i)).toBeNull();
  });
});
