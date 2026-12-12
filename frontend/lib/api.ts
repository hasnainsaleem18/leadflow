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

interface RequestInput {
  method?: "GET" | "POST";
  token?: string;
  body?: unknown;
  timeoutMs: number;
}

async function requestJson(path: string, input: RequestInput, options: ApiOptions): Promise<unknown> {
  const { baseUrl = process.env.LEADFLOW_API_URL ?? "http://localhost:8000", fetchImpl = fetch } =
    options;
  const headers: Record<string, string> = {};
  if (input.token) headers.Authorization = `Bearer ${input.token}`;
  if (input.body !== undefined) headers["Content-Type"] = "application/json";

  let response: Response;
  try {
    response = await fetchImpl(new URL(path, baseUrl), {
      method: input.method ?? "GET",
      headers,
      body: input.body === undefined ? undefined : JSON.stringify(input.body),
      cache: "no-store",
      // A redirect from the API is never expected; following one could leak the token.
      redirect: "error",
      signal: AbortSignal.timeout(options.timeoutMs ?? input.timeoutMs),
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
  const body = await requestJson("/health", { timeoutMs: 3000 }, options);
  if ((body as { status?: unknown } | null)?.status !== "ok") {
    throw new ApiError("invalid_response", "The API sent an unexpected response.");
  }
  return { status: "ok" };
}

export interface Business {
  id: string;
  name: string;
  /** The signed-in user's role in this business. */
  role: "owner" | "member";
  createdAt: string;
}

function parseBusiness(value: unknown): Business {
  const raw = (value ?? {}) as Record<string, unknown>;
  const { id, name, role, created_at: createdAt } = raw;
  if (
    typeof id !== "string" ||
    typeof name !== "string" ||
    (role !== "owner" && role !== "member") ||
    typeof createdAt !== "string"
  ) {
    throw new ApiError("invalid_response", "The API sent an unexpected response.");
  }
  return { id, name, role, createdAt };
}

/** The businesses the token's user belongs to, oldest first. */
export async function listBusinesses(token: string, options: ApiOptions = {}): Promise<Business[]> {
  const body = await requestJson("/businesses", { token, timeoutMs: 5000 }, options);
  if (!Array.isArray(body)) {
    throw new ApiError("invalid_response", "The API sent an unexpected response.");
  }
  return body.map(parseBusiness);
}

export async function createBusiness(
  token: string,
  name: string,
  options: ApiOptions = {},
): Promise<Business> {
  const input = { method: "POST" as const, token, body: { name }, timeoutMs: 10_000 };
  return parseBusiness(await requestJson("/businesses", input, options));
}
