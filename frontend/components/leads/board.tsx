import Link from "next/link";

import { MoveLeadForm } from "@/components/leads/move-lead-form";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import type { Board, Lead } from "@/lib/api";
import { countLabel, moreNote, type MoveState } from "@/lib/leads/board";
import { formatDate, stageLabel, stageTone } from "@/lib/leads/service";

type MoveAction = (leadId: string, prev: MoveState, data: FormData) => Promise<MoveState>;

/** Lead text is shown as plain text only: React escapes it, and nothing from a lead is a link. */
function LeadCard({ businessId, lead, move }: { businessId: string; lead: Lead; move: MoveAction }) {
  return (
    <li>
      <Card className="grid gap-2 p-3 text-sm">
        <div className="min-w-0">
          <p className="break-words font-medium">
            <Link href={`/leads/${businessId}/${lead.id}`} className="underline-offset-4 hover:underline">
              {lead.name}
            </Link>
            {lead.duplicateOf && (
              <Badge variant="outline" className="ml-2">
                Repeat enquiry
              </Badge>
            )}
          </p>
          {lead.company && <p className="break-words text-xs text-muted-foreground">{lead.company}</p>}
          {(lead.email ?? lead.phone) && (
            <p className="break-all text-xs text-muted-foreground">{lead.email ?? lead.phone}</p>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          In this stage since{" "}
          <time dateTime={lead.stageChangedAt}>{formatDate(lead.stageChangedAt)}</time>
        </p>
        <MoveLeadForm
          action={move.bind(null, lead.id)}
          leadId={lead.id}
          leadName={lead.name}
          current={lead.stage}
        />
      </Card>
    </li>
  );
}

/** Six columns side by side on wide screens, scrolling sideways on narrow ones. */
export function BoardView({
  businessId,
  board,
  move,
}: {
  businessId: string;
  board: Board;
  move: MoveAction;
}) {
  return (
    <div className="-mx-4 overflow-x-auto px-4 pb-2">
      <div className="grid min-w-[72rem] grid-cols-6 gap-3">
        {board.columns.map((column) => {
          const note = moreNote(column.items.length, column.total);
          return (
            <section
              key={column.stage}
              aria-labelledby={`column-${column.stage}`}
              className="grid content-start gap-2 rounded-md bg-muted/40 p-2"
            >
              <header className="flex flex-wrap items-center justify-between gap-1 px-1">
                <h2 id={`column-${column.stage}`} className="text-sm font-semibold">
                  <Badge variant={stageTone(column.stage)}>{stageLabel(column.stage)}</Badge>
                </h2>
                <span className="text-xs text-muted-foreground">{countLabel(column.total)}</span>
              </header>
              {column.items.length === 0 ? (
                <p className="px-1 py-4 text-center text-xs text-muted-foreground">Nothing here</p>
              ) : (
                <ul className="grid gap-2">
                  {column.items.map((lead) => (
                    <LeadCard key={lead.id} businessId={businessId} lead={lead} move={move} />
                  ))}
                </ul>
              )}
              {note && <p className="px-1 text-xs text-muted-foreground">{note}</p>}
            </section>
          );
        })}
      </div>
    </div>
  );
}
