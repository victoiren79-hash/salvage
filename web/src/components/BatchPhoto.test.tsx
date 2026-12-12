import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BatchPhoto } from "./BatchPhoto";

/**
 * The photo of a batch.
 *
 * The endpoint needs the vendor's token, so an `<img src="/batches/x/photo">` would
 * load nothing: the browser sends no header on a plain image request. These tests
 * pin that the bytes are fetched *with* credentials and that the object URL is
 * released instead of leaking for the life of the tab.
 */

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  // jsdom has no createObjectURL; `URL` is a class, so the methods are added to it
  // rather than spread into a plain object (which would drop them).
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:photo-1") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  window.localStorage.setItem("salvage.vendor.token", "slv_test");
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

function imageResponse() {
  return {
    ok: true,
    status: 200,
    blob: async () => new Blob(["jpeg"], { type: "image/jpeg" }),
    json: async () => ({}),
  } as Response;
}

describe("BatchPhoto", () => {
  it("fetches the photo with the vendor's token and shows it", async () => {
    fetchMock.mockResolvedValueOnce(imageResponse());
    render(<BatchPhoto batchId="b_001" alt="The batch of 12 kg" />);

    const image = await screen.findByRole("img", { name: "The batch of 12 kg" });
    expect(image).toHaveAttribute("src", "blob:photo-1");
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/batches/b_001/photo"),
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer slv_test" }),
      }),
    );
  });

  it("releases the object URL when the card goes away", async () => {
    fetchMock.mockResolvedValueOnce(imageResponse());
    const { unmount } = render(<BatchPhoto batchId="b_001" alt="photo" />);
    await screen.findByRole("img", { name: "photo" });

    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:photo-1");
  });

  it("says the photo could not be loaded, and does not pretend the batch is gone", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 404,
      json: async () => ({ detail: { code: "photo_not_found", message: "no photo" } }),
    } as Response);
    render(<BatchPhoto batchId="b_001" alt="photo" />);

    await waitFor(() =>
      expect(screen.getByText("The photo for this batch could not be loaded.")).toBeVisible(),
    );
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("shows a placeholder while loading, not an empty frame", () => {
    fetchMock.mockReturnValueOnce(new Promise<Response>(() => {}));
    render(<BatchPhoto batchId="b_001" alt="photo" />);
    expect(screen.queryByRole("img")).toBeNull();
  });
});
