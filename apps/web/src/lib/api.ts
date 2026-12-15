export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function getApiBase(): string {
  const base = (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/+$/, "");
  return `${base}/api/v1`;
}

export function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
}

let refreshInFlight: Promise<boolean> | null = null;

async function attemptSessionRefresh(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = fetch(`${getApiBase()}/auth/refresh`, {
      method: "POST",
      credentials: "include",
    })
      .then((res) => res.ok)
      .catch(() => false)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit & { skipAutoRefresh?: boolean } = {}
): Promise<T> {
  const { skipAutoRefresh, headers, ...rest } = init;
  const mergedHeaders = new Headers(headers);
  if (rest.body && !mergedHeaders.has("Content-Type")) {
    mergedHeaders.set("Content-Type", "application/json");
  }

  const makeRequest = () =>
    fetch(`${getApiBase()}${path}`, {
      ...rest,
      headers: mergedHeaders,
      credentials: "include",
    });

  let response = await makeRequest();

  if (
    response.status === 401 &&
    !skipAutoRefresh &&
    !path.startsWith("/auth/login") &&
    !path.startsWith("/auth/refresh") &&
    !path.startsWith("/patient/queue/")
  ) {
    const refreshed = await attemptSessionRefresh();
    if (refreshed) {
      response = await makeRequest();
    }
  }

  const text = await response.text();
  const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};

  if (!response.ok) {
    const errObj = (data.error ?? {}) as Record<string, unknown>;
    throw new ApiClientError(
      response.status,
      typeof errObj.code === "string" ? errObj.code : "REQUEST_FAILED",
      typeof errObj.message === "string" ? errObj.message : `Request failed (${response.status})`,
      errObj.details
    );
  }

  return data as T;
}
