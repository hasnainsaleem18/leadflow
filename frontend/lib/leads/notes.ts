/** Note form logic, kept apart from Next.js so it can be tested with a fake API. */
import { ApiError, MAX_NOTE_LENGTH, isUuid, type Note } from "@/lib/api";
import { describeFailure } from "@/lib/businesses/service";

export interface NotesApi {
  add(businessId: string, leadId: string, body: string): Promise<Note>;
  edit(businessId: string, leadId: string, noteId: string, body: string): Promise<Note>;
  remove(businessId: string, leadId: string, noteId: string): Promise<void>;
}

export type NoteState =
  | { status: "idle" }
  | { status: "done" }
  | { status: "error"; message: string };

// Newline and tab are fine; every other control character is refused, as the API does.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

/** Normalises line endings and trims; returns the text to send or the message to show. */
export function checkNoteText(raw: unknown): { ok: true; body: string } | { ok: false; message: string } {
  if (typeof raw !== "string") return { ok: false, message: "Write something before saving." };
  const body = raw.replace(/\r\n?/g, "\n").trim();
  if (body.length === 0) return { ok: false, message: "Write something before saving." };
  if (body.length > MAX_NOTE_LENGTH) {
    return { ok: false, message: `Notes can be up to ${MAX_NOTE_LENGTH} characters; this one is ${body.length}.` };
  }
  if (CONTROL.test(body)) return { ok: false, message: "That note has characters that cannot be saved." };
  return { ok: true, body };
}

function explain(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404) return "That lead or note was not found. It may have been removed.";
    if (error.status === 403) return "You do not have permission to do that to this note.";
  }
  return describeFailure(error);
}

function ids(businessId: string, leadId: string, noteId?: string): boolean {
  return isUuid(businessId) && isUuid(leadId) && (noteId === undefined || isUuid(noteId));
}

const NOT_FOUND: NoteState = { status: "error", message: "That lead or note was not found." };

export async function handleAddNote(
  api: NotesApi,
  businessId: string,
  leadId: string,
  data: FormData,
): Promise<NoteState> {
  const text = checkNoteText(data.get("body"));
  if (!text.ok) return { status: "error", message: text.message };
  if (!ids(businessId, leadId)) return NOT_FOUND;
  try {
    await api.add(businessId, leadId, text.body);
    return { status: "done" };
  } catch (error) {
    return { status: "error", message: explain(error) };
  }
}

export async function handleEditNote(
  api: NotesApi,
  businessId: string,
  leadId: string,
  noteId: string,
  data: FormData,
): Promise<NoteState> {
  const text = checkNoteText(data.get("body"));
  if (!text.ok) return { status: "error", message: text.message };
  if (!ids(businessId, leadId, noteId)) return NOT_FOUND;
  try {
    await api.edit(businessId, leadId, noteId, text.body);
    return { status: "done" };
  } catch (error) {
    return { status: "error", message: explain(error) };
  }
}

export async function handleDeleteNote(
  api: NotesApi,
  businessId: string,
  leadId: string,
  noteId: string,
): Promise<NoteState> {
  if (!ids(businessId, leadId, noteId)) return NOT_FOUND;
  try {
    await api.remove(businessId, leadId, noteId);
    return { status: "done" };
  } catch (error) {
    // Deleting something already gone is the outcome the person wanted.
    if (error instanceof ApiError && error.status === 404) return { status: "done" };
    return { status: "error", message: explain(error) };
  }
}
