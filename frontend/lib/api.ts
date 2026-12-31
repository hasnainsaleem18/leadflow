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

export type LeadSort = "created_at" | "name" | "company" | "email";
export type SortOrder = "asc" | "desc";

/** The pipeline, first to last. A lead may move from any stage to any other. */
export const LEAD_STAGES = ["new", "contacted", "qualified", "proposal", "won", "lost"] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];

export interface Lead {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  message: string | null;
  source: LeadSource;
  /** The first lead from the same person, if this one is a repeat. */
  duplicateOf: string | null;
  consentedAt: string | null;
  stage: LeadStage;
  /** When the lead entered its current stage (its creation time until it is first moved). */
  stageChangedAt: string;
  createdAt: string;
  /** The last change to the lead's details, stage or archive state. */
  updatedAt: string;
  /** When the lead was archived; null while it is active. Archived leads cannot be edited. */
  archivedAt: string | null;
}

export interface LeadPage {
  items: Lead[];
  page: number;
  pageSize: number;
  /** All leads of the business, not just this page. */
  total: number;
  hasMore: boolean;
}

export interface LeadQuery {
  page: number;
  pageSize: number;
  sort: LeadSort;
  order: SortOrder;
  /** Search text (trimmed, at most 100 characters); absent or empty means no search. */
  q?: string;
  /** Keep only these stages; absent or empty means every stage. */
  stages?: LeadStage[];
  /** Keep only these sources; absent or empty means every source. */
  sources?: LeadSource[];
  /** First and last day (YYYY-MM-DD, UTC, both included) a lead may have arrived. */
  from?: string;
  to?: string;
  /** "only" lists archived leads instead of the active ones; absent means active leads. */
  archived?: "only";
}

export type LeadSource = "manual" | "form" | "import" | "api";

const SOURCES = ["manual", "form", "import", "api"] as const;

function invalid(): never {
  throw new ApiError("invalid_response", "The API sent an unexpected response.");
}

function nullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return typeof value === "string" ? value : invalid();
}

function parseLead(value: unknown): Lead {
  const raw = (value ?? {}) as Record<string, unknown>;
  const { id, name, source, stage, stage_changed_at: stageChangedAt, created_at: createdAt } = raw;
  const updatedAt = raw.updated_at;
  if (
    typeof id !== "string" ||
    typeof name !== "string" ||
    typeof createdAt !== "string" ||
    typeof updatedAt !== "string" ||
    typeof stageChangedAt !== "string" ||
    !SOURCES.includes(source as (typeof SOURCES)[number]) ||
    !LEAD_STAGES.includes(stage as LeadStage)
  ) {
    return invalid();
  }
  return {
    id,
    name,
    email: nullableString(raw.email),
    phone: nullableString(raw.phone),
    company: nullableString(raw.company),
    message: nullableString(raw.message),
    source: source as Lead["source"],
    duplicateOf: nullableString(raw.duplicate_of),
    consentedAt: nullableString(raw.consented_at),
    stage: stage as LeadStage,
    stageChangedAt,
    createdAt,
    updatedAt,
    archivedAt: nullableString(raw.archived_at),
  };
}

function parseLeadPage(value: unknown): LeadPage {
  const raw = (value ?? {}) as Record<string, unknown>;
  const { items, page, page_size: pageSize, total, has_more: hasMore } = raw;
  if (
    !Array.isArray(items) ||
    !Number.isInteger(page) ||
    !Number.isInteger(pageSize) ||
    !Number.isInteger(total) ||
    typeof hasMore !== "boolean"
  ) {
    return invalid();
  }
  return {
    items: items.map(parseLead),
    page: page as number,
    pageSize: pageSize as number,
    total: total as number,
    hasMore,
  };
}

/** One page of a business's leads. Members only; anyone else gets a 404. */
export async function listLeads(
  token: string,
  businessId: string,
  query: LeadQuery,
  options: ApiOptions = {},
): Promise<LeadPage> {
  const params = new URLSearchParams({
    page: String(query.page),
    page_size: String(query.pageSize),
    sort: query.sort,
    order: query.order,
  });
  if (query.q) params.set("q", query.q);
  for (const stage of query.stages ?? []) params.append("stage", stage);
  for (const source of query.sources ?? []) params.append("source", source);
  if (query.from) params.set("created_from", query.from);
  if (query.to) params.set("created_to", query.to);
  if (query.archived) params.set("archived", query.archived);
  const path = `${businessPath(businessId)}/leads?${params}`;
  return parseLeadPage(await requestJson(path, { token, timeoutMs: 8000 }, options));
}

export interface BoardColumn {
  stage: LeadStage;
  /** Every lead of the business in this stage, not just the ones in `items`. */
  total: number;
  /** The leads that entered the stage most recently, newest first. */
  items: Lead[];
  hasMore: boolean;
}

/** One column per pipeline stage, always all of them and in pipeline order. */
export interface Board {
  columns: BoardColumn[];
}

function parseBoard(value: unknown): Board {
  const raw = (value ?? {}) as Record<string, unknown>;
  if (!Array.isArray(raw.columns) || raw.columns.length !== LEAD_STAGES.length) return invalid();
  const columns = raw.columns.map((entry, index): BoardColumn => {
    const column = (entry ?? {}) as Record<string, unknown>;
    // Columns must come in pipeline order, so the page never has to sort or fill gaps.
    if (
      column.stage !== LEAD_STAGES[index] ||
      !Number.isInteger(column.total) ||
      typeof column.has_more !== "boolean" ||
      !Array.isArray(column.items)
    ) {
      return invalid();
    }
    const items = column.items.map(parseLead);
    if (items.some((lead) => lead.stage !== column.stage)) return invalid();
    return {
      stage: column.stage as LeadStage,
      total: column.total as number,
      items,
      hasMore: column.has_more,
    };
  });
  return { columns };
}

/** Leads grouped by stage, up to `perStage` per column. Members only; anyone else gets a 404. */
export async function getBoard(
  token: string,
  businessId: string,
  perStage = 20,
  options: ApiOptions = {},
): Promise<Board> {
  const path = `${businessPath(businessId)}/leads/board?per_stage=${perStage}`;
  return parseBoard(await requestJson(path, { token, timeoutMs: 8000 }, options));
}

/** Moves a lead to a stage and returns it. Any member may; a lead of another business is a 404. */
export async function moveLead(
  token: string,
  businessId: string,
  leadId: string,
  stage: LeadStage,
  options: ApiOptions = {},
): Promise<Lead> {
  if (!isUuid(leadId)) throw new ApiError("not_found", "Not found.", 404);
  const input = { method: "PATCH" as const, token, body: { stage }, timeoutMs: 10_000 };
  const path = `${businessPath(businessId)}/leads/${leadId}/stage`;
  return parseLead(await requestJson(path, input, options));
}

/** The contact details of a lead that may be changed. Only the fields present are changed;
 * null clears an optional one. */
export interface LeadEdit {
  name?: string;
  email?: string | null;
  phone?: string | null;
  company?: string | null;
  message?: string | null;
}

/** Changes a lead's contact details and returns it. Any member may; an archived lead answers 409
 * (`lead_archived`) and a lead of another business 404. */
export async function editLead(
  token: string,
  businessId: string,
  leadId: string,
  changes: LeadEdit,
  options: ApiOptions = {},
): Promise<Lead> {
  if (!isUuid(leadId)) throw new ApiError("not_found", "Not found.", 404);
  const input = { method: "PATCH" as const, token, body: changes, timeoutMs: 10_000 };
  return parseLead(await requestJson(`${businessPath(businessId)}/leads/${leadId}`, input, options));
}

/** Archives (hides from the list and board) or restores a lead. Repeating either is harmless. */
export async function setLeadArchived(
  token: string,
  businessId: string,
  leadId: string,
  archived: boolean,
  options: ApiOptions = {},
): Promise<Lead> {
  if (!isUuid(leadId)) throw new ApiError("not_found", "Not found.", 404);
  const input = { method: "POST" as const, token, timeoutMs: 10_000 };
  const action = archived ? "archive" : "restore";
  return parseLead(
    await requestJson(`${businessPath(businessId)}/leads/${leadId}/${action}`, input, options),
  );
}

/** One recorded move of a lead between stages. */
export interface StageChange {
  id: string;
  leadId: string;
  fromStage: LeadStage;
  toStage: LeadStage;
  /** The member who made the move; null once that account has been deleted. */
  changedBy: string | null;
  changedAt: string;
}

function parseStageChange(value: unknown): StageChange {
  const raw = (value ?? {}) as Record<string, unknown>;
  const { id, lead_id: leadId, from_stage: from, to_stage: to, changed_at: changedAt } = raw;
  if (
    typeof id !== "string" ||
    typeof leadId !== "string" ||
    typeof changedAt !== "string" ||
    !LEAD_STAGES.includes(from as LeadStage) ||
    !LEAD_STAGES.includes(to as LeadStage)
  ) {
    return invalid();
  }
  return {
    id,
    leadId,
    fromStage: from as LeadStage,
    toStage: to as LeadStage,
    changedBy: nullableString(raw.changed_by),
    changedAt,
  };
}

/** One lead. Members only; a lead of another business, or a missing one, is a 404. */
export async function getLead(
  token: string,
  businessId: string,
  leadId: string,
  options: ApiOptions = {},
): Promise<Lead> {
  if (!isUuid(leadId)) throw new ApiError("not_found", "Not found.", 404);
  const path = `${businessPath(businessId)}/leads/${leadId}`;
  return parseLead(await requestJson(path, { token, timeoutMs: 8000 }, options));
}

/** A lead's stage changes, newest first. Same 404 rules as `getLead`. */
export async function getStageHistory(
  token: string,
  businessId: string,
  leadId: string,
  options: ApiOptions = {},
): Promise<StageChange[]> {
  if (!isUuid(leadId)) throw new ApiError("not_found", "Not found.", 404);
  const path = `${businessPath(businessId)}/leads/${leadId}/stage-history`;
  const body = await requestJson(path, { token, timeoutMs: 8000 }, options);
  if (!Array.isArray(body)) return invalid();
  return body.map(parseStageChange);
}

/** The longest note the API accepts, in characters after trimming. */
export const MAX_NOTE_LENGTH = 5000;

/** How many notes the lead page asks for; the API caps a page at 100. */
export const NOTES_PER_PAGE = 100;

/** One note on a lead. The text is plain text and must be shown as text, never as markup. */
export interface Note {
  id: string;
  leadId: string;
  /** The member who wrote it; null once that account has been deleted. */
  authorId: string | null;
  body: string;
  createdAt: string;
  /** Equals `createdAt` until the note is edited. */
  updatedAt: string;
}

export interface NotePage {
  /** Newest first. */
  items: Note[];
  /** All notes on the lead, not just these. */
  total: number;
  hasMore: boolean;
}

function parseNote(value: unknown): Note {
  const raw = (value ?? {}) as Record<string, unknown>;
  const { id, lead_id: leadId, body, created_at: createdAt, updated_at: updatedAt } = raw;
  if (
    typeof id !== "string" ||
    typeof leadId !== "string" ||
    typeof body !== "string" ||
    typeof createdAt !== "string" ||
    typeof updatedAt !== "string"
  ) {
    return invalid();
  }
  return { id, leadId, authorId: nullableString(raw.author_id), body, createdAt, updatedAt };
}

function notesPath(businessId: string, leadId: string, noteId?: string): string {
  if (!isUuid(leadId) || (noteId !== undefined && !isUuid(noteId))) {
    throw new ApiError("not_found", "Not found.", 404);
  }
  return `${businessPath(businessId)}/leads/${leadId}/notes${noteId ? `/${noteId}` : ""}`;
}

/** A lead's notes, newest first. Members only; anyone else gets a 404. */
export async function listNotes(
  token: string,
  businessId: string,
  leadId: string,
  options: ApiOptions = {},
): Promise<NotePage> {
  const path = `${notesPath(businessId, leadId)}?limit=${NOTES_PER_PAGE}`;
  const raw = (await requestJson(path, { token, timeoutMs: 8000 }, options)) as Record<string, unknown> | null;
  const { items, total, has_more: hasMore } = raw ?? {};
  if (!Array.isArray(items) || !Number.isInteger(total) || typeof hasMore !== "boolean") {
    return invalid();
  }
  return { items: items.map(parseNote), total: total as number, hasMore };
}

/** Adds a note written by the signed-in user. */
export async function addNote(
  token: string,
  businessId: string,
  leadId: string,
  body: string,
  options: ApiOptions = {},
): Promise<Note> {
  const input = { method: "POST" as const, token, body: { body }, timeoutMs: 10_000 };
  return parseNote(await requestJson(notesPath(businessId, leadId), input, options));
}

/** Rewrites the text of a note. Only its author may; anyone else gets a 403. */
export async function editNote(
  token: string,
  businessId: string,
  leadId: string,
  noteId: string,
  body: string,
  options: ApiOptions = {},
): Promise<Note> {
  const input = { method: "PATCH" as const, token, body: { body }, timeoutMs: 10_000 };
  return parseNote(await requestJson(notesPath(businessId, leadId, noteId), input, options));
}

/** Deletes a note. Its author or an owner of the business may; anyone else gets a 403. */
export async function deleteNote(
  token: string,
  businessId: string,
  leadId: string,
  noteId: string,
  options: ApiOptions = {},
): Promise<void> {
  const input = { method: "DELETE" as const, token, timeoutMs: 10_000 };
  await requestJson(notesPath(businessId, leadId, noteId), input, options);
}
