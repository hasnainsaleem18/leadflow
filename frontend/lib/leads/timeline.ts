/** The lead's activity timeline: arrival, stage moves and notes in one list, newest first. */
import type { Lead, LeadStage, Note, StageChange } from "@/lib/api";

export type TimelineEntry =
  | { kind: "arrived"; id: string; at: string }
  | { kind: "stage"; id: string; at: string; from: LeadStage; to: LeadStage; changedBy: string | null }
  | { kind: "note"; id: string; at: string; note: Note };

// At the same instant a note sorts above a move, and both above the arrival, so the order never
// flickers between page loads.
const RANK = { note: 2, stage: 1, arrived: 0 } as const;

function time(iso: string): number {
  const value = Date.parse(iso);
  return Number.isNaN(value) ? 0 : value;
}

export function buildTimeline(lead: Lead, history: StageChange[], notes: Note[]): TimelineEntry[] {
  const entries: TimelineEntry[] = [
    { kind: "arrived", id: `arrived-${lead.id}`, at: lead.createdAt },
    ...history.map(
      (c): TimelineEntry => ({
        kind: "stage",
        id: c.id,
        at: c.changedAt,
        from: c.fromStage,
        to: c.toStage,
        changedBy: c.changedBy,
      }),
    ),
    ...notes.map((note): TimelineEntry => ({ kind: "note", id: note.id, at: note.createdAt, note })),
  ];
  // Array.prototype.sort is stable, so entries the API already ordered keep their order on ties.
  return entries.sort((a, b) => time(b.at) - time(a.at) || RANK[b.kind] - RANK[a.kind]);
}

/** Who wrote something, in words that never expose another person's account id. */
export function authorLabel(authorId: string | null, currentUserId: string | null): string {
  if (authorId === null) return "A former team member";
  return authorId === currentUserId ? "You" : "A teammate";
}

/** Only the author may rewrite a note, owners included: it would still carry the author's name. */
export function canEditNote(note: Note, currentUserId: string | null): boolean {
  return currentUserId !== null && note.authorId === currentUserId;
}

/** The author or an owner may delete a note. The API enforces this; this only hides dead buttons. */
export function canDeleteNote(note: Note, currentUserId: string | null, role: "owner" | "member"): boolean {
  return role === "owner" || canEditNote(note, currentUserId);
}

export function wasEdited(note: Note): boolean {
  return time(note.updatedAt) > time(note.createdAt);
}
