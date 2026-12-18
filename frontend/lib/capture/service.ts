/** What the hosted form does, apart from React, so it can be tested with a fake API. */
import {
  CaptureError,
  type CaptureFailure,
  type LeadInput,
  type PublicForm,
} from "@/lib/capture/client";
import { checkEntries, type Entries, type Field } from "@/lib/capture/validation";

export interface CaptureApi {
  load(key: string): Promise<PublicForm>;
  submit(key: string, lead: LeadInput): Promise<void>;
}

export type LoadState =
  | { status: "ready"; form: PublicForm }
  | { status: "unavailable"; message: string };

export type SubmitState =
  | { status: "sent" }
  | { status: "invalid"; errors: Partial<Record<Field, string>> }
  /** `reload` means the page's copy of the form is stale and should be fetched again. */
  | { status: "error"; message: string; reload: boolean };

const MESSAGES: Record<CaptureFailure, string> = {
  not_found: "This form is not available. The link may be old, or the form may be switched off.",
  consent_changed: "The consent statement has changed. Please read it again and resend.",
  consent_required: "Please tick the box to agree before sending.",
  invalid: "Some of your details could not be accepted. Please check them and try again.",
  rate_limited: "Too many attempts. Please wait a few minutes and try again.",
  unavailable: "We could not send this just now. Please try again shortly.",
};

function explain(error: unknown): { message: string; kind: CaptureFailure } {
  if (!(error instanceof CaptureError)) throw error; // a bug, not a visitor problem
  if (error.kind === "rate_limited" && error.retryAfter) {
    const minutes = Math.max(1, Math.ceil(error.retryAfter / 60));
    const unit = minutes === 1 ? "minute" : "minutes";
    return { kind: error.kind, message: `Too many attempts. Please try again in ${minutes} ${unit}.` };
  }
  return { kind: error.kind, message: MESSAGES[error.kind] };
}

export async function loadForm(api: CaptureApi, key: string): Promise<LoadState> {
  try {
    return { status: "ready", form: await api.load(key) };
  } catch (error) {
    return { status: "unavailable", message: explain(error).message };
  }
}

export async function submitForm(
  api: CaptureApi,
  key: string,
  form: PublicForm,
  entries: Entries,
): Promise<SubmitState> {
  const checked = checkEntries(entries, form);
  if (!checked.ok) return { status: "invalid", errors: checked.errors };
  try {
    await api.submit(key, checked.lead);
  } catch (error) {
    const { kind, message } = explain(error);
    return { status: "error", message, reload: kind === "consent_changed" || kind === "not_found" };
  }
  return { status: "sent" };
}
