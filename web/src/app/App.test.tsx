import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useRoutes } from "react-router";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { clearSession, saveSession } from "../api/session";
import { routes } from "./routes";

/**
 * The route tree is rendered through the declarative router: the data router
 * used in production builds undici Request objects whose AbortSignal fails
 * jsdom's realm checks on Node >= 20, which would crash every navigation.
 * `useRoutes` exercises the same route components and links synchronously.
 *
 * The shell now requires a signed-in vendor, so these tests sign in first. What
 * the shell does *without* a session is asserted separately, at the bottom.
 */
function AppRoutes() {
  return useRoutes(routes);
}

const testQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });

function renderAt(initialPath: string) {
  return render(
    <QueryClientProvider client={testQueryClient()}>
      <MemoryRouter initialEntries={[initialPath]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  clearSession();
  // A token-shaped string is enough: nothing in these tests reaches the network.
  saveSession({ token: "slv_test_token", name: "Test stall" });
});

describe("app shell", () => {
  it("lands on Scan with three tabs in order", () => {
    renderAt("/");
    expect(screen.getByRole("heading", { name: "Scan your tomatoes" })).toBeVisible();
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

  it("shows a friendly page for unknown paths", () => {
    renderAt("/nowhere");
    expect(screen.getByRole("heading", { name: "Page not found" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Go to Scan" })).toBeVisible();
  });

  it("always shows the honesty line on the Scan page", () => {
    renderAt("/scan");
    expect(screen.getByText("The photo check is a visual estimate, not a food-safety assessment.")).toBeVisible();
  });

  it("names the signed-in stall and offers a way out", () => {
    renderAt("/scan");
    expect(screen.getByText("Test stall")).toBeVisible();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeVisible();
  });

  it("does not put a filter on the masthead, which would trap the phone tab bar", () => {
    /**
     * A `backdrop-filter` on an ancestor makes it the containing block for
     * `position: fixed` children. The phone tab bar *is* such a child, so a blurred
     * header laid it out against the 64px masthead: the bar drew over the wordmark
     * and the account buttons, and tapping "Sign out" hit "Impact" instead.
     * jsdom does not lay anything out, so this pins the class that caused it rather
     * than the geometry: a filter must be behind a `lg:` prefix, where the bar is
     * static and a filter can no longer move it.
     */
    renderAt("/scan");
    const header = document.querySelector("header");
    expect(header).not.toBeNull();
    const classes = (header?.className ?? "").split(/\s+/);
    const filtering = classes.filter((name) => /(^|:)backdrop-blur/.test(name));
    expect(filtering.every((name) => name.startsWith("lg:"))).toBe(true);
  });
});

describe("without a session", () => {
  it("shows the sign-in page instead of an empty stock list", () => {
    clearSession();
    renderAt("/stock");
    // The audit's problem in one line: no identity used to mean no data. It must now
    // mean "sign in", never "you have no stock".
    expect(screen.getByRole("heading", { name: "Salvage" })).toBeVisible();
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Stock" })).toBeNull();
  });

  it("signing out returns to the sign-in page and forgets the token", async () => {
    const user = userEvent.setup();
    renderAt("/scan");
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
    expect(window.localStorage.getItem("salvage.vendor.token")).toBeNull();
  });

  it("signing out also drops the cached rows, so the next stall starts clean", async () => {
    /**
     * The token is not the only thing that identifies a vendor. React Query keeps
     * the last stall's batches and ledger under keys that do not name the vendor,
     * so without clearing the cache a second stall signed in on the same device
     * could be shown the first one's numbers until the refetch replaced them.
     */
    const user = userEvent.setup();
    const queryClient = testQueryClient();
    queryClient.setQueryData(["batches"], { batches: [{ batch_id: "b_001" }] });
    queryClient.setQueryData(["impact"], { session_ledger: [{ batch_id: "b_001" }] });
    expect(queryClient.getQueryData(["batches"])).toBeDefined();

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/scan"]}>
          <AppRoutes />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Sign out" }));

    expect(queryClient.getQueryData(["batches"])).toBeUndefined();
    expect(queryClient.getQueryData(["impact"])).toBeUndefined();
  });
});
