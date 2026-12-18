/** Browser-side client for the public capture form routes. No sign-in is involved.
 *
 * Visitors talk to the API directly, not through the Next.js server: the API's rate limits are per
 * client address, and a server in the middle would make every visitor share one address. */

export const PUBLIC_KEY_PATTERN = /^lf_[0-9a-f]{32}$/;

export interface PublicForm {
  businessName: string;
  heading: string;
  consent: { text: string; version: number } | null;
}

export interface LeadInput {
  name: string;
  email?: string;
  phone?: string;
  company?: string;
  message?: string;
  /** Honeypot: people never see this field, so a value means a bot. */
  website?: string;
  consent_version?: number;
}

export type CaptureFailure =
  | "not_found" // unknown, rotated or switched-off form
  | "consent_changed" // the wording changed since the page loaded; reload
  | "consent_required"
  | "invalid" // the API rejected a field; the form checks first, so this is rare
  | "rate_limited"
  | "unavailable"; // network failure, timeout or a server error

export class CaptureError extends Error {
  constructor(
    readonly kind: CaptureFailure,
    /** Seconds to wait, when the API said so. */
    readonly retryAfter?: number,
  ) {
    super(kind);
    this.name = "CaptureError";
  }
}

export interface CaptureOptions {
  /** Public address of the API, e.g. https://api.example.com. */
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function apiBase(options: CaptureOptions): string {
  return options.baseUrl ?? process.env.NEXT_PUBLIC_LEADFLOW_API_URL ?? "http://localhost:8000";
}

function keyPath(key: string): string {
  // Keys go into a URL path, so a malformed one is refused before any request is made.
  if (!PUBLIC_KEY_PATTERN.test(key)) throw new CaptureError("not_found");
  return `/public/forms/${key}`;
}

async function call(
  path: string,
  init: { method: "GET" | "POST"; body?: unknown },
  options: CaptureOptions,
): Promise<{ response: Response; body: unknown }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(new URL(path, apiBase(options)), {
      method: init.method,
      headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
      credentials: "omit", // nothing here is personal to the visitor; send no cookies
      redirect: "error",
      signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    });
  } catch {
    throw new CaptureError("unavailable");
  }
  const body: unknown = await response.json().catch(() => null);
  return { response, body };
}

function failure(response: Response, body: unknown): CaptureError {
  const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
  if (response.status === 404) return new CaptureError("not_found");
  if (response.status === 429) {
    const seconds = Number(response.headers.get("Retry-After"));
    return new CaptureError("rate_limited", Number.isFinite(seconds) && seconds > 0 ? seconds : undefined);
  }
  if (code === "consent_changed") return new CaptureError("consent_changed");
  if (code === "consent_required") return new CaptureError("consent_required");
  if (response.status === 413 || response.status === 422) return new CaptureError("invalid");
  return new CaptureError("unavailable");
}

export async function getPublicForm(key: string, options: CaptureOptions = {}): Promise<PublicForm> {
  const { response, body } = await call(keyPath(key), { method: "GET" }, options);
  if (!response.ok) throw failure(response, body);

  const raw = (body ?? {}) as Record<string, unknown>;
  const consent = raw.consent as Record<string, unknown> | null | undefined;
  const validConsent =
    consent == null ||
    (typeof consent.text === "string" &&
      typeof consent.version === "number" &&
      Number.isInteger(consent.version));
  if (typeof raw.business_name !== "string" || typeof raw.heading !== "string" || !validConsent) {
    throw new CaptureError("unavailable");
  }
  return {
    businessName: raw.business_name,
    heading: raw.heading,
    consent: consent ? { text: consent.text as string, version: consent.version as number } : null,
  };
}

export async function submitLead(
  key: string,
  lead: LeadInput,
  options: CaptureOptions = {},
): Promise<void> {
  const { response, body } = await call(
    `${keyPath(key)}/leads`,
    { method: "POST", body: lead },
    options,
  );
  if (!response.ok) throw failure(response, body);
}
