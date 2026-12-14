import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignInPage } from "./SignInPage";
import { clearSession, readSession } from "../../api/session";

/**
 * Creating a stall and signing back in.
 *
 * What this replaced: the screen used to offer a **"use an existing token"** box
 * beside the sign-up form -- a developer escape hatch in a vendor's face, and the only
 * way back into an existing stall, because there was no sign-in at all.
 *
 * These tests are about the actions a vendor performs: create a stall with a name and
 * password, sign in to one, and (in the shell, not here) sign out. The network is
 * stubbed; that the API really hashes the password and revokes the session is proved
 * in `api/tests/test_sessions.py`.
 */

const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>();

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

/** The body of the last request the screen sent. */
function lastBody(): Record<string, unknown> {
  const call = fetchMock.mock.calls.at(-1);
  return JSON.parse(String(call?.[1]?.body ?? "{}")) as Record<string, unknown>;
}

function lastUrl(): string {
  return String(fetchMock.mock.calls.at(-1)?.[0] ?? "");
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

describe("creating a stall", () => {
  it("registers with a name and password, then signs in", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ vendor_id: "v_abc", name: "Mukamana stall", token: "slv_real_token" }, 201),
    );
    const onSignedIn = vi.fn();
    render(<SignInPage onSignedIn={onSignedIn} />);

    await user.type(screen.getByLabelText("Stall name"), "Mukamana stall");
    await user.type(screen.getByLabelText("Password"), "correct-horse");
    await user.click(screen.getByRole("button", { name: "Create my account" }));

    await waitFor(() =>
      expect(onSignedIn).toHaveBeenCalledWith({ token: "slv_real_token", name: "Mukamana stall" }),
    );
    expect(lastUrl()).toContain("/vendors");
    expect(lastBody()).toEqual({ name: "Mukamana stall", password: "correct-horse" });
    // The token is persisted, not held in memory only: a reload must stay signed in.
    expect(readSession()?.token).toBe("slv_real_token");
  });

  it("refuses to register without a name", async () => {
    const user = userEvent.setup();
    render(<SignInPage onSignedIn={vi.fn()} />);
    await user.type(screen.getByLabelText("Password"), "correct-horse");
    await user.click(screen.getByRole("button", { name: "Create my account" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter the name of your stall.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks for a password long enough to be worth hashing, before sending anything", async () => {
    const user = userEvent.setup();
    render(<SignInPage onSignedIn={vi.fn()} />);
    await user.type(screen.getByLabelText("Stall name"), "Mukamana stall");
    await user.type(screen.getByLabelText("Password"), "short");
    await user.click(screen.getByRole("button", { name: "Create my account" }));

    expect(screen.getByRole("alert")).toHaveTextContent(/at least 8 characters/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the server's message when registration fails, and stores nothing", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { detail: { code: "invalid_request", message: "that name is too long; keep it to 120 characters" } },
        422,
      ),
    );
    render(<SignInPage onSignedIn={vi.fn()} />);

    await user.type(screen.getByLabelText("Stall name"), "a very long name");
    await user.type(screen.getByLabelText("Password"), "correct-horse");
    await user.click(screen.getByRole("button", { name: "Create my account" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/too long/i);
    expect(readSession()).toBeNull();
  });

  it("does not register twice on a double click", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(jsonResponse({ vendor_id: "v", name: "stall", token: "slv_once" }, 201));
    render(<SignInPage onSignedIn={vi.fn()} />);

    await user.type(screen.getByLabelText("Stall name"), "stall");
    await user.type(screen.getByLabelText("Password"), "correct-horse");
    const button = screen.getByRole("button", { name: "Create my account" });
    button.click();
    button.click();

    await waitFor(() => expect(readSession()?.token).toBe("slv_once"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("signing in to an existing stall", () => {
  async function switchToSignIn(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: "Switch to signing in" }));
  }

  it("sends the name and password to the session endpoint", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ vendor_id: "v_abc", name: "Mukamana stall", token: "slv_returning" }),
    );
    const onSignedIn = vi.fn();
    render(<SignInPage onSignedIn={onSignedIn} />);

    await switchToSignIn(user);
    await user.type(screen.getByLabelText("Stall name"), "Mukamana stall");
    await user.type(screen.getByLabelText("Password"), "correct-horse");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() =>
      expect(onSignedIn).toHaveBeenCalledWith({ token: "slv_returning", name: "Mukamana stall" }),
    );
    expect(lastUrl()).toContain("/vendors/session");
    expect(lastBody()).toEqual({ name: "Mukamana stall", password: "correct-horse" });
  });

  it("says the name and password do not match, and stores nothing", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ detail: { code: "invalid_credentials", message: "no match" } }, 401),
    );
    render(<SignInPage onSignedIn={vi.fn()} />);

    await switchToSignIn(user);
    await user.type(screen.getByLabelText("Stall name"), "Mukamana stall");
    await user.type(screen.getByLabelText("Password"), "wrong-password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That stall name and password do not match. Check both and try again.",
    );
    expect(readSession()).toBeNull();
  });

  it("explains an ambiguous stall name rather than guessing", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ detail: { code: "ambiguous_stall_name", message: "two stalls" } }, 409),
    );
    render(<SignInPage onSignedIn={vi.fn()} />);

    await switchToSignIn(user);
    await user.type(screen.getByLabelText("Stall name"), "Mukamana stall");
    await user.type(screen.getByLabelText("Password"), "correct-horse");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/more than one stall/i);
  });

  it("does not ask for a minimum length on sign-in: an old password may be shorter", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(jsonResponse({ vendor_id: "v", name: "s", token: "slv_x" }));
    render(<SignInPage onSignedIn={vi.fn()} />);

    await switchToSignIn(user);
    await user.type(screen.getByLabelText("Stall name"), "stall");
    await user.type(screen.getByLabelText("Password"), "shortish");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(lastUrl()).toContain("/vendors/session");
  });
});

describe("what the screen no longer offers", () => {
  it("has no token box anywhere", () => {
    render(<SignInPage onSignedIn={vi.fn()} />);
    // The exposed developer field is gone: there is no input for a pasted token.
    expect(screen.queryByLabelText(/token/i)).toBeNull();
    expect(screen.queryByPlaceholderText(/slv_/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /use this token/i })).toBeNull();
  });

  it("says there is no password reset, where the password is chosen", () => {
    render(<SignInPage onSignedIn={vi.fn()} />);
    expect(screen.getByText(/no password reset yet/i)).toBeVisible();
  });
});

describe("an expired session", () => {
  it("explains that the vendor was signed out rather than showing a bare form", () => {
    render(<SignInPage onSignedIn={vi.fn()} expired />);
    expect(screen.getByRole("status")).toHaveTextContent(/you were signed out/i);
  });
});
