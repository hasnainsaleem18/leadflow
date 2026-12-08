/** Small typed client for the LeadFlow API. */

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status?: number,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface ErrorBody {
  error?: { code?: unknown; message?: unknown; request_id?: unknown };
}

export interface ApiOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

async function getJson(path: string, options: ApiOptions): Promise<unknown> {
  const {
    baseUrl = process.env.LEADFLOW_API_URL ?? "http://localhost:8000",
    fetchImpl = fetch,
    timeoutMs = 3000,
  } = options;

  let response: Response;
  try {
    response = await fetchImpl(new URL(path, baseUrl), {
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new ApiError("unreachable", "The API could not be reached.");
  }

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = (body as ErrorBody | null)?.error;
    throw new ApiError(
      typeof error?.code === "string" ? error.code : "http_error",
      typeof error?.message === "string" ? error.message : "The request failed.",
      response.status,
      typeof error?.request_id === "string" ? error.request_id : undefined,
    );
  }
  return body;
}

export async function getHealth(options: ApiOptions = {}): Promise<{ status: "ok" }> {
  const body = await getJson("/health", options);
  if ((body as { status?: unknown } | null)?.status !== "ok") {
    throw new ApiError("invalid_response", "The API sent an unexpected response.");
  }
  return { status: "ok" };
}
