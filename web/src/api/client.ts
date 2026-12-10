export const API_BASE_URL: string = import.meta.env.VITE_API_URL ?? "http://localhost:8000";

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

export async function apiGet<T>(path: string): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, { headers: { Accept: "application/json" } });
  if (!response.ok) {
    throw await toApiError(response);
  }
  return (await response.json()) as T;
}

async function toApiError(response: Response): Promise<ApiError> {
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
