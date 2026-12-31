import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import {
  addNoteAction,
  archiveLeadAction,
  deleteNoteAction,
  editLeadAction,
  editNoteAction,
  moveLeadAction,
} from "@/app/actions";
import { DashboardShell } from "@/components/dashboard/shell";
import { LeadDetail } from "@/components/leads/lead-detail";
import { Button } from "@/components/ui/button";
import { isUuid } from "@/lib/api";
import { detailApi } from "@/lib/leads/api";
import { loadLeadDetail } from "@/lib/leads/detail";
import { getSignedInUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Lead · LeadFlow" };

export default async function LeadDetailPage({
  params,
}: {
  params: Promise<{ businessId: string; leadId: string }>;
}) {
  const { businessId, leadId } = await params;
  if (!isUuid(businessId) || !isUuid(leadId)) notFound();
  const user = await getSignedInUser();
  if (!user) {
    redirect(`/sign-in?next=${encodeURIComponent(`/leads/${businessId}/${leadId}`)}`);
  }

  const view = await loadLeadDetail(detailApi(user.accessToken), businessId, leadId);
  if (view.status !== "ok") {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col items-start justify-center gap-4 p-4">
        <h1 className="text-xl font-semibold">{view.status === "not_found" ? "Lead not found" : "Lead"}</h1>
        <p role="alert" className="text-sm text-destructive">
          {view.message}
        </p>
        <Button asChild>
          <Link href={view.status === "not_found" ? `/leads/${businessId}` : "/dashboard"}>
            {view.status === "not_found" ? "Back to leads" : "Back to dashboard"}
          </Link>
        </Button>
      </main>
    );
  }

  const { business, lead, history, notes, notesTotal, notesError } = view;
  return (
    <DashboardShell
      businessId={business.id}
      businessName={business.name}
      role={business.role}
      active="leads"
      email={user.email}
    >
      <div className="grid gap-4">
        <Link href={`/leads/${business.id}`} className="text-sm text-muted-foreground underline">
          ← All leads
        </Link>
        <LeadDetail
          lead={lead}
          history={history}
          notes={notes}
          notesTotal={notesTotal}
          notesError={notesError}
          currentUserId={user.id}
          role={business.role}
          move={moveLeadAction.bind(null, business.id, lead.id)}
          editLead={editLeadAction.bind(null, business.id, lead.id)}
          archiveLead={archiveLeadAction.bind(null, business.id, lead.id, lead.archivedAt === null)}
          addNote={addNoteAction.bind(null, business.id, lead.id)}
          editNote={editNoteAction.bind(null, business.id, lead.id)}
          deleteNote={deleteNoteAction.bind(null, business.id, lead.id)}
        />
      </div>
    </DashboardShell>
  );
}
