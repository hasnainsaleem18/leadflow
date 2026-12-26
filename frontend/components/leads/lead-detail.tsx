import { MoveLeadForm } from "@/components/leads/move-lead-form";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import type { Lead, StageChange } from "@/lib/api";
import { changedByLabel, consentLabel } from "@/lib/leads/detail";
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
  currentUserId,
  move,
}: {
  lead: Lead;
  history: StageChange[];
  currentUserId: string | null;
  move: MoveAction;
}) {
  const consent = consentLabel(lead, formatDate);
  return (
    <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
      <div className="grid content-start gap-4">
        <Card className="grid gap-4 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="break-words text-xl font-semibold">{lead.name}</h1>
            <Badge variant={stageTone(lead.stage)}>{stageLabel(lead.stage)}</Badge>
            {lead.duplicateOf && <Badge variant="outline">Repeat enquiry</Badge>}
          </div>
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
        </Card>

        <Card className="grid gap-2 p-4">
          <h2 className="text-sm font-semibold">Message</h2>
          {lead.message ? (
            <p className="whitespace-pre-wrap break-words text-sm">{lead.message}</p>
          ) : (
            <p className="text-sm text-muted-foreground">They did not leave a message.</p>
          )}
        </Card>
      </div>

      <div className="grid content-start gap-4">
        <Card className="grid gap-2 p-4">
          <h2 className="text-sm font-semibold">Move to a stage</h2>
          <MoveLeadForm action={move} leadId={lead.id} leadName={lead.name} current={lead.stage} />
        </Card>

        <Card className="grid gap-2 p-4">
          <h2 className="text-sm font-semibold">Stage history</h2>
          {history.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Not moved yet. It has been in {stageLabel(lead.stage)} since it arrived.
            </p>
          ) : (
            <ol className="grid gap-2">
              {history.map((change) => (
                <li key={change.id} className="text-sm">
                  <p>
                    {stageLabel(change.fromStage)} <span aria-label="to">→</span>{" "}
                    {stageLabel(change.toStage)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {changedByLabel(change, currentUserId)} ·{" "}
                    <time dateTime={change.changedAt}>{formatDateTime(change.changedAt)}</time>
                  </p>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>
    </div>
  );
}
