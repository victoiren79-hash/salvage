import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignInPage } from "./SignInPage";
import { clearSession, readSession } from "../../api/session";

/**
 * Signing in is what makes the stock reachable at all, so it is worth testing as a
 * workflow rather than trusting the form's shape. The network is stubbed: these
 * tests are about what the app sends, stores and shows, not about the API (which
 * has its own suite for `POST /vendors`).
 */

const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

beforeEach(() => {
  clearSession();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearSession();
});

describe("registering a vendor", () => {
  it("registers, saves the token, and signs in", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ vendor_id: "v_abc", name: "Mukamana stall", token: "slv_real_token" }),
    );
    const onSignedIn = vi.fn();
    render(<SignInPage onSignedIn={onSignedIn} />);

    await user.type(screen.getByLabelText("Stall name"), "Mukamana stall");
    await user.click(screen.getByRole("button", { name: "Create my account" }));

    await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith({ token: "slv_real_token", name: "Mukamana stall" }));
    // The token is persisted, not held in memory only: a reload must stay signed in.
    expect(readSession()?.token).toBe("slv_real_token");
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/vendors"),
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("refuses to register without a name", async () => {
    const user = userEvent.setup();
    render(<SignInPage onSignedIn={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Create my account" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter the name of your stall.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the server's message when registration fails", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ detail: { code: "invalid_request", message: "that name is too long" } }, 422),
    );
    render(<SignInPage onSignedIn={vi.fn()} />);
    await user.type(screen.getByLabelText("Stall name"), "x");
    await user.click(screen.getByRole("button", { name: "Create my account" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("that name is too long"));
    expect(readSession()).toBeNull();
  });

  it("does not register twice on a double click", async () => {
    const user = userEvent.setup();
    let resolve: (value: Response) => void = () => {};
    fetchMock.mockReturnValueOnce(new Promise<Response>((done) => (resolve = done)));
    render(<SignInPage onSignedIn={vi.fn()} />);

    await user.type(screen.getByLabelText("Stall name"), "Mukamana stall");
    const button = screen.getByRole("button", { name: "Create my account" });
    await user.click(button);
    await user.click(button); // second click while the first is still in flight
    resolve(jsonResponse({ vendor_id: "v_abc", name: "Mukamana stall", token: "slv_once" }));

    await waitFor(() => expect(readSession()?.token).toBe("slv_once"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("using an existing token", () => {
  it("checks the token before accepting it", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(jsonResponse({ batches: [] }));
    const onSignedIn = vi.fn();
    render(<SignInPage onSignedIn={onSignedIn} />);

    await user.type(screen.getByLabelText("Token"), "slv_good_token");
    await user.click(screen.getByRole("button", { name: "Use this token" }));

    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    expect(readSession()?.token).toBe("slv_good_token");
    // The verification request must carry the token it is verifying.
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/batches"),
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer slv_good_token" }),
      }),
    );
  });

  it("rejects a token the API does not recognise, and keeps none of it", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ detail: { code: "invalid_token", message: "not recognised" } }, 401),
    );
    render(<SignInPage onSignedIn={vi.fn()} />);

    await user.type(screen.getByLabelText("Token"), "slv_wrong");
    await user.click(screen.getByRole("button", { name: "Use this token" }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("That token was not accepted."));
    expect(readSession()).toBeNull();
  });
});
