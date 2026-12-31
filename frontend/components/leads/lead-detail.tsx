import { ArchiveLeadForm, type ArchiveAction } from "@/components/leads/archive-lead-form";
import { EditLeadForm, type EditLeadAction } from "@/components/leads/edit-lead-form";
import { MoveLeadForm } from "@/components/leads/move-lead-form";
import { AddNoteForm, type NoteAction } from "@/components/leads/note-form";
import type { NoteItemAction } from "@/components/leads/note-item";
import { Timeline } from "@/components/leads/timeline";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import type { Lead, Note, StageChange } from "@/lib/api";
import { consentLabel } from "@/lib/leads/detail";
import type { MoveState } from "@/lib/leads/board";
import { formatDate, sourceLabel, stageLabel, stageTone } from "@/lib/leads/service";

type MoveAction = (prev: MoveState, data: FormData) => Promise<MoveState>;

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

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm">{children}</dd>
    </div>
  );
}

/**
 * Everything the business knows about one lead. All lead text, including the message, is shown
 * as plain text: React escapes it, line breaks are kept by CSS, and nothing from a lead becomes
 * a link, so a visitor cannot put markup or a clickable address in front of your team.
 */
export function LeadDetail({
  lead,
  history,
  notes,
  notesTotal,
  notesError,
  currentUserId,
  role,
  move,
  editLead,
  archiveLead,
  addNote,
  editNote,
  deleteNote,
}: {
  lead: Lead;
  history: StageChange[];
  notes: Note[];
  notesTotal: number;
  notesError: string | null;
  currentUserId: string | null;
  role: "owner" | "member";
  move: MoveAction;
  editLead: EditLeadAction;
  /** Archives the lead, or restores it when it is archived. */
  archiveLead: ArchiveAction;
  addNote: NoteAction;
  editNote: NoteItemAction;
  deleteNote: NoteItemAction;
}) {
  const consent = consentLabel(lead, formatDate);
  const archived = lead.archivedAt !== null;
  return (
    <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
      <div className="grid content-start gap-4">
        <Card className="grid gap-4 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="break-words text-xl font-semibold">{lead.name}</h1>
            <Badge variant={stageTone(lead.stage)}>{stageLabel(lead.stage)}</Badge>
            {lead.duplicateOf && <Badge variant="outline">Repeat enquiry</Badge>}
            {archived && <Badge variant="outline">Archived</Badge>}
          </div>
          {archived && lead.archivedAt && (
            <p role="status" className="rounded-md border border-dashed p-2 text-sm">
              Archived on <time dateTime={lead.archivedAt}>{formatDateTime(lead.archivedAt)}</time>. It is hidden
              from the list and the board, and its details cannot be edited until you restore it.
            </p>
          )}
          <dl className="grid gap-3 sm:grid-cols-2">
            <Field label="Email">{lead.email ?? "-"}</Field>
            <Field label="Phone">{lead.phone ?? "-"}</Field>
            <Field label="Company">{lead.company ?? "-"}</Field>
            <Field label="Source">{sourceLabel(lead.source)}</Field>
            <Field label="Received">
              <time dateTime={lead.createdAt}>{formatDateTime(lead.createdAt)}</time>
            </Field>
            <Field label="In this stage since">
              <time dateTime={lead.stageChangedAt}>{formatDateTime(lead.stageChangedAt)}</time>
            </Field>
          </dl>
          {consent && <p className="text-xs text-muted-foreground">{consent}.</p>}
          {!archived && <EditLeadForm lead={lead} action={editLead} />}
        </Card>

        <Card className="grid gap-2 p-4">
          <h2 className="text-sm font-semibold">Message</h2>
          {lead.message ? (
            <p className="whitespace-pre-wrap break-words text-sm">{lead.message}</p>
          ) : (
            <p className="text-sm text-muted-foreground">They did not leave a message.</p>
          )}
        </Card>

        <Card className="grid gap-3 p-4">
          <h2 className="text-sm font-semibold">Notes and activity</h2>
          <AddNoteForm action={addNote} leadName={lead.name} />
          {notesError && (
            <p role="alert" className="text-sm text-destructive">
              {notesError}
            </p>
          )}
          {notesTotal > notes.length && (
            <p className="text-xs text-muted-foreground">
              Showing the {notes.length} most recent of {notesTotal} notes.
            </p>
          )}
          {notes.length === 0 && !notesError && (
            <p className="text-sm text-muted-foreground">No notes yet. Add the first one above.</p>
          )}
          <Timeline
            lead={lead}
            history={history}
            notes={notes}
            currentUserId={currentUserId}
            role={role}
            edit={editNote}
            remove={deleteNote}
          />
        </Card>
      </div>

      <div className="grid content-start gap-4">
        <Card className="grid gap-2 p-4">
          <h2 className="text-sm font-semibold">Move to a stage</h2>
          <MoveLeadForm action={move} leadId={lead.id} leadName={lead.name} current={lead.stage} />
        </Card>
        <Card className="grid gap-2 p-4">
          <h2 className="text-sm font-semibold">{archived ? "Archived" : "Archive"}</h2>
          <ArchiveLeadForm archived={archived} leadName={lead.name} action={archiveLead} />
        </Card>
      </div>
    </div>
  );
}
