import { authHeaders } from "./session";

const defaultBaseUrl = import.meta.env.PROD ? "/api" : "http://localhost:8000";

export const API_BASE_URL: string = import.meta.env.VITE_API_URL ?? defaultBaseUrl;

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

type ErrorBody = {
  detail?: { code?: string; message?: string } | string;
};

async function parseError(response: Response): Promise<ApiError> {
  let body: ErrorBody | null = null;
  try {
    body = (await response.json()) as ErrorBody;
  } catch {
    // non-JSON error body
  }
  const detail = body?.detail;
  if (typeof detail === "object" && detail !== null) {
    return new ApiError(detail.code ?? "http_error", detail.message ?? "Request failed", response.status);
  }
  if (typeof detail === "string") {
    return new ApiError("http_error", detail, response.status);
  }
  return new ApiError("http_error", "Request failed", response.status);
}

/**
 * Every request carries the vendor's token when there is one.
 *
 * Centralised on purpose: the audit found calls that would have been unauthenticated
 * even if a token had existed, had each caller added the header itself. One helper
 * means there is no call site to forget.
 */
function headers(extra: Record<string, string> = {}): Record<string, string> {
  return { ...authHeaders(), ...extra };
}

/**
 * `fetch` itself throwing means the request never reached a server: wrong API URL,
 * CORS refusal, no connection. The browser's own message ("Failed to fetch") names
 * no cause and suggests no action, so it is replaced with one that does. `ApiError`
 * keeps the code `network_unreachable` so callers can test it rather than match text.
 *
 * A 401 is handled here rather than in each screen. The token lives in this browser
 * and can stop being valid — the server rotated the starter token on restart, or
 * the database was reset. Every screen would otherwise have to recognise the same
 * status, and the one that forgot would sit on its loading skeleton forever: a
 * disabled React Query reports `isPending` indefinitely, so a failed read can look
 * exactly like a slow one.
 *
 * Announcing it as an event lets the shell — the one component that owns the
 * session — clear the token, clear the cache, and open the stall again, once,
 * wherever it happened. There is no sign-in screen to fall back to.
 */
export const SESSION_EXPIRED_EVENT = "salvage:session-expired";

async function request(path: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, init);
  } catch {
    throw new ApiError(
      "network_unreachable",
      "Cannot reach the server. Check your connection, then try again.",
      0,
    );
  }
  if (response.status === 401) {
    // Only when a token was actually sent: an unauthenticated request to a
    // deployment that requires one is a different thing from a token going stale.
    const sent = new Headers(init.headers).has("Authorization");
    if (sent) window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  }
  return response;
}

export async function apiGet<T>(path: string): Promise<T> {
  const response = await request(path, { headers: headers({ Accept: "application/json" }) });
  if (!response.ok) throw await parseError(response);
  return (await response.json()) as T;
}

export async function apiPost<T>(path: string, body?: unknown): Promise<T> {
  const response = await request(path, {
    method: "POST",
    headers: headers({ Accept: "application/json", "Content-Type": "application/json" }),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw await parseError(response);
  return (await response.json()) as T;
}

/** DELETE, for the endpoints that answer 204 with no body. */
export async function apiDelete(path: string): Promise<void> {
  const response = await request(path, { method: "DELETE", headers: headers() });
  if (!response.ok) throw await parseError(response);
}

/** PATCH, for correcting a record in place. */
export async function apiPatch<T>(path: string, body: unknown): Promise<T> {
  const response = await request(path, {
    method: "PATCH",
    headers: headers({ Accept: "application/json", "Content-Type": "application/json" }),
    body: JSON.stringify(body),
  });
  if (!response.ok) throw await parseError(response);
  return (await response.json()) as T;
}

export async function apiPostPhoto<T>(path: string, file: Blob, filename: string): Promise<T> {
  const form = new FormData();
  form.append("file", file, filename);
  const response = await request(path, {
    method: "POST",
    // No Content-Type: the browser sets the multipart boundary.
    headers: headers({ Accept: "application/json" }),
    body: form,
  });
  if (!response.ok) throw await parseError(response);
  return (await response.json()) as T;
}

/**
 * A photo as an object URL, for an `<img src>`.
 *
 * The endpoint needs the vendor's bearer token, so an `<img src="/batches/...">`
 * cannot load it: the browser would send no header. This fetches with the token,
 * then wraps the bytes. The caller must `URL.revokeObjectURL` the result.
 */
export async function fetchPhotoUrl(path: string): Promise<string> {
  const response = await request(path, { headers: headers({ Accept: "image/jpeg" }) });
  if (!response.ok) throw await parseError(response);
  return URL.createObjectURL(await response.blob());
}

/** Client-side compression: long edge to ~800px, JPEG, so the upload is small on mobile data. */
export async function compressPhoto(file: File, maxEdge = 800, quality = 0.82): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d");
  if (!context) return file;
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob ?? file), "image/jpeg", quality));
}

/**
 * A compressed photo as the data URL `BatchIn.photo_thumb` expects.
 *
 * The old code sent a `blob:` URL, which only exists for the lifetime of the page
 * that created it: the server could not read it, nothing was stored, and the value
 * was meaningless after a refresh. A data URL is self-contained, so the bytes
 * actually reach the server, which stores its own re-encoded thumbnail.
 */
export async function asDataUrl(file: File, maxEdge = 800, quality = 0.82): Promise<string> {
  const blob = await compressPhoto(file, maxEdge, quality);
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("That photo could not be read."));
    reader.readAsDataURL(blob);
  });
}
