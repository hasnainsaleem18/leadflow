/** Editing and archiving a lead, kept apart from Next.js so it can be tested with a fake API.
 * The API repeats every check; the limits here mirror it (`backend/app/leads.py` and
 * `backend/app/forms.py`) so a mistake is explained beside its field. If one changes, change both. */
import { ApiError, isUuid, type Lead, type LeadEdit } from "@/lib/api";
import { describeFailure } from "@/lib/businesses/service";

export interface LeadEditApi {
  edit(businessId: string, leadId: string, changes: LeadEdit): Promise<Lead>;
  setArchived(businessId: string, leadId: string, archived: boolean): Promise<Lead>;
}

export type EditField = "name" | "email" | "phone" | "company" | "message";

export type EditState =
  | { status: "idle" }
  | { status: "done" }
  | { status: "error"; message: string; fields?: Partial<Record<EditField, string>> };

export type ArchiveState = { status: "idle" } | { status: "done" } | { status: "error"; message: string };

const EMAIL = /^[^@\s\p{Cc}]+@[^@\s\p{Cc}]+\.[^@\s\p{Cc}]+$/u;
const PHONE = /^\+?[0-9][0-9 ()./-]{1,38}[0-9]$/;
const CONTROL = /\p{Cc}/u;
const CONTROL_EXCEPT_BREAKS = /[^\P{Cc}\n\r\t]/u; // newlines and tabs are fine in a message

function length(value: string): number {
  return [...value].length; // characters, not UTF-16 units, as the API counts them
}

function text(data: FormData, name: string): string {
  const value = data.get(name);
  return typeof value === "string" ? value : "";
}

export type CheckedEdit =
  | { ok: true; changes: Required<LeadEdit> }
  | { ok: false; fields: Partial<Record<EditField, string>> };

/** Reads the edit form. Every field is sent each time (blank optional fields clear them). */
export function checkLeadEdit(data: FormData): CheckedEdit {
  const name = text(data, "name").trim();
  const email = text(data, "email").trim().toLowerCase();
  const phone = text(data, "phone").trim();
  const company = text(data, "company").trim();
  const message = text(data, "message").replace(/\r\n?/g, "\n").trim();
  const fields: Partial<Record<EditField, string>> = {};

  if (length(name) < 1 || length(name) > 200 || CONTROL.test(name)) {
    fields.name = "Enter a name of up to 200 characters on one line.";
  }
  if (email && (length(email) > 254 || !EMAIL.test(email))) {
    fields.email = "Enter a valid email address, or leave it empty.";
  }
  if (phone && !PHONE.test(phone)) {
    fields.phone = "Use digits, spaces and + ( ) - . / only, or leave it empty.";
  }
  if (!email && !phone) {
    fields.email ??= "Keep an email address or a phone number, so you can reply.";
  }
  if (length(company) > 200 || CONTROL.test(company)) {
    fields.company = "Keep the company to 200 characters on one line.";
  }
  if (length(message) > 5000 || CONTROL_EXCEPT_BREAKS.test(message)) {
    fields.message = `Keep the message to 5,000 characters (it is ${length(message)}).`;
  }
  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return {
    ok: true,
    changes: { name, email: email || null, phone: phone || null, company: company || null, message: message || null },
  };
}

const NOT_FOUND = "That lead was not found. It may have been removed.";

function explain(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404) return NOT_FOUND;
    if (error.code === "lead_archived") return "This lead is archived. Restore it to edit it.";
    if (error.status === 422) return "Some details were not accepted. Check them and try again.";
  }
  return describeFailure(error);
}

export async function handleEditLead(
  api: LeadEditApi,
  businessId: string,
  leadId: string,
  data: FormData,
): Promise<EditState> {
  const checked = checkLeadEdit(data);
  if (!checked.ok) return { status: "error", message: "Check the highlighted fields.", fields: checked.fields };
  if (!isUuid(businessId) || !isUuid(leadId)) return { status: "error", message: NOT_FOUND };
  try {
    await api.edit(businessId, leadId, checked.changes);
    return { status: "done" };
  } catch (error) {
    return { status: "error", message: explain(error) };
  }
}

export async function handleArchive(
  api: LeadEditApi,
  businessId: string,
  leadId: string,
  archived: boolean,
): Promise<ArchiveState> {
  if (!isUuid(businessId) || !isUuid(leadId)) return { status: "error", message: NOT_FOUND };
  try {
    await api.setArchived(businessId, leadId, archived);
    return { status: "done" };
  } catch (error) {
    return { status: "error", message: explain(error) };
  }
}
