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
  method?: "GET" | "POST" | "PATCH" | "DELETE";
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

export interface Invite {
  id: string;
  email: string;
  role: "owner" | "member";
  expiresAt: string;
}

export interface IssuedInvite extends Invite {
  /** Shown once. The API only stores a hash of it. */
  code: string;
}

function parseInvite(value: unknown): Invite {
  const raw = (value ?? {}) as Record<string, unknown>;
  const { id, email, role, expires_at: expiresAt } = raw;
  if (
    typeof id !== "string" ||
    typeof email !== "string" ||
    (role !== "owner" && role !== "member") ||
    typeof expiresAt !== "string"
  ) {
    throw new ApiError("invalid_response", "The API sent an unexpected response.");
  }
  return { id, email, role, expiresAt };
}

/** Ids go into URL paths, so anything that is not a UUID is refused before a request is made. */
export function isUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

function businessPath(businessId: string): string {
  if (!isUuid(businessId)) throw new ApiError("not_found", "Not found.", 404);
  return `/businesses/${businessId}`;
}

function invitePath(businessId: string, inviteId?: string): string {
  if (!isUuid(businessId) || (inviteId !== undefined && !isUuid(inviteId))) {
    throw new ApiError("not_found", "Not found.", 404);
  }
  return `/businesses/${businessId}/invites${inviteId ? `/${inviteId}` : ""}`;
}

export async function listInvites(
  token: string,
  businessId: string,
  options: ApiOptions = {},
): Promise<Invite[]> {
  const body = await requestJson(invitePath(businessId), { token, timeoutMs: 5000 }, options);
  if (!Array.isArray(body)) {
    throw new ApiError("invalid_response", "The API sent an unexpected response.");
  }
  return body.map(parseInvite);
}

export async function createInvite(
  token: string,
  businessId: string,
  invite: { email: string; role: "owner" | "member" },
  options: ApiOptions = {},
): Promise<IssuedInvite> {
  const input = { method: "POST" as const, token, body: invite, timeoutMs: 10_000 };
  const body = await requestJson(invitePath(businessId), input, options);
  const { code } = (body ?? {}) as { code?: unknown };
  if (typeof code !== "string") {
    throw new ApiError("invalid_response", "The API sent an unexpected response.");
  }
  return { ...parseInvite(body), code };
}

export async function revokeInvite(
  token: string,
  businessId: string,
  inviteId: string,
  options: ApiOptions = {},
): Promise<void> {
  const input = { method: "DELETE" as const, token, timeoutMs: 10_000 };
  await requestJson(invitePath(businessId, inviteId), input, options);
}

export async function acceptInvite(
  token: string,
  code: string,
  options: ApiOptions = {},
): Promise<Business> {
  const input = { method: "POST" as const, token, body: { code }, timeoutMs: 10_000 };
  return parseBusiness(await requestJson("/invites/accept", input, options));
}

export async function getBusiness(
  token: string,
  businessId: string,
  options: ApiOptions = {},
): Promise<Business> {
  const input = { token, timeoutMs: 5000 };
  return parseBusiness(await requestJson(businessPath(businessId), input, options));
}

export interface CaptureForm {
  /** Identifies the public form. It is not a secret, and it grants no access to leads. */
  publicKey: string;
  heading: string;
  enabled: boolean;
  /** What visitors must agree to before sending the form, or null if nothing. */
  consentText: string | null;
}

function parseForm(value: unknown): CaptureForm {
  const raw = (value ?? {}) as Record<string, unknown>;
  const { public_key: publicKey, heading, enabled, consent_text: consentText } = raw;
  if (
    typeof publicKey !== "string" ||
    typeof heading !== "string" ||
    typeof enabled !== "boolean" ||
    (consentText !== null && typeof consentText !== "string")
  ) {
    throw new ApiError("invalid_response", "The API sent an unexpected response.");
  }
  return { publicKey, heading, enabled, consentText };
}

export async function getCaptureForm(
  token: string,
  businessId: string,
  options: ApiOptions = {},
): Promise<CaptureForm> {
  const input = { token, timeoutMs: 5000 };
  return parseForm(await requestJson(`${businessPath(businessId)}/form`, input, options));
}

export async function updateCaptureForm(
  token: string,
  businessId: string,
  changes: { heading?: string; enabled?: boolean; consent_text?: string | null },
  options: ApiOptions = {},
): Promise<CaptureForm> {
  const input = { method: "PATCH" as const, token, body: changes, timeoutMs: 10_000 };
  return parseForm(await requestJson(`${businessPath(businessId)}/form`, input, options));
}

export async function rotateFormKey(
  token: string,
  businessId: string,
  options: ApiOptions = {},
): Promise<CaptureForm> {
  const input = { method: "POST" as const, token, timeoutMs: 10_000 };
  const path = `${businessPath(businessId)}/form/rotate-key`;
  return parseForm(await requestJson(path, input, options));
}
