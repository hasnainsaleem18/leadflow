import { NoteItem, type NoteItemAction } from "@/components/leads/note-item";
import type { Lead, Note, StageChange } from "@/lib/api";
import {
  authorLabel,
  buildTimeline,
  canDeleteNote,
  canEditNote,
  wasEdited,
} from "@/lib/leads/timeline";
import { stageLabel } from "@/lib/leads/service";

const TIME = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "-" : `${TIME.format(date)} UTC`;
}

/** Arrival, stage moves and notes in one list, newest first. */
export function Timeline({
  lead,
  history,
  notes,
  currentUserId,
  role,
  edit,
  remove,
}: {
  lead: Lead;
  history: StageChange[];
  notes: Note[];
  currentUserId: string | null;
  role: "owner" | "member";
  edit: NoteItemAction;
  remove: NoteItemAction;
}) {
  const entries = buildTimeline(lead, history, notes);
  return (
    <ol className="grid gap-3" aria-label="Activity, newest first">
      {entries.map((entry) => (
        <li key={`${entry.kind}-${entry.id}`} className="grid gap-1 border-l-2 pl-3">
          {entry.kind === "note" ? (
            <>
              <p className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">
                  {authorLabel(entry.note.authorId, currentUserId)}
                </span>{" "}
                added a note ·{" "}
                <time dateTime={entry.at}>{formatDateTime(entry.at)}</time>
                {wasEdited(entry.note) && (
                  <>
                    {" "}
                    · edited <time dateTime={entry.note.updatedAt}>{formatDateTime(entry.note.updatedAt)}</time>
                  </>
                )}
              </p>
              <NoteItem
                note={entry.note}
                edit={canEditNote(entry.note, currentUserId) ? edit : null}
                remove={canDeleteNote(entry.note, currentUserId, role) ? remove : null}
              />
            </>
          ) : (
            <>
              <p className="text-sm">
                {entry.kind === "arrived" ? (
                  "Lead arrived"
                ) : (
                  <>
                    Moved from {stageLabel(entry.from)} <span aria-label="to">→</span> {stageLabel(entry.to)}
                  </>
                )}
              </p>
              <p className="text-xs text-muted-foreground">
                {entry.kind === "stage" && <>{authorLabel(entry.changedBy, currentUserId)} · </>}
                <time dateTime={entry.at}>{formatDateTime(entry.at)}</time>
              </p>
            </>
          )}
        </li>
      ))}
    </ol>
  );
}
