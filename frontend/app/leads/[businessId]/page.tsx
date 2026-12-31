import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { DashboardShell } from "@/components/dashboard/shell";
import { LeadSearch } from "@/components/leads/lead-search";
import { LeadTable } from "@/components/leads/lead-table";
import { Pagination } from "@/components/leads/pagination";
import { Button } from "@/components/ui/button";
import { isUuid } from "@/lib/api";
import { leadsApi } from "@/lib/leads/api";
import { hasFilters, leadQueryString, parseLeadQuery, withArchivedView } from "@/lib/leads/query";
import { loadLeads } from "@/lib/leads/service";
import { getSignedInUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Leads · LeadFlow" };

export default async function LeadsPage({
  params,
  searchParams,
}: {
  params: Promise<{ businessId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { businessId } = await params;
  if (!isUuid(businessId)) notFound();
  const user = await getSignedInUser();
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(`/leads/${businessId}`)}`);

  const query = parseLeadQuery(await searchParams);
  const view = await loadLeads(leadsApi(user.accessToken), businessId, query);

  if (view.status === "error") {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col items-start justify-center gap-4 p-4">
        <h1 className="text-xl font-semibold">Leads</h1>
        <p role="alert" className="text-sm text-destructive">
          {view.message}
        </p>
        <Button asChild>
          <Link href="/dashboard">Back to dashboard</Link>
        </Button>
      </main>
    );
  }

  const { business, leads } = view;
  const archivedView = view.query.archived === "only";
  const filtering = hasFilters(view.query);
  const searching = Boolean(view.query.q) || filtering;
  const matchText = view.query.q
    ? `${filtering ? "your search and filters" : `"${view.query.q}"`}`
    : "your filters";
  return (
    <DashboardShell
      businessId={business.id}
      businessName={business.name}
      role={business.role}
      active="leads"
      email={user.email}
    >
      <div className="grid gap-4">
        <div>
          <h1 className="text-xl font-semibold">Leads</h1>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {searching
              ? `${leads.total === 1 ? "1 lead matches" : `${leads.total} leads match`} ${matchText}.`
              : archivedView
                ? `${leads.total === 1 ? "1 archived lead" : `${leads.total} archived leads`}.`
                : `${leads.total === 1 ? "1 lead" : `${leads.total} leads`} in total.`}
          </p>
        </div>
        <nav aria-label="Which leads" className="flex gap-2">
          <Button asChild size="sm" variant={archivedView ? "outline" : "default"}>
            <Link href={`/leads/${business.id}${leadQueryString(withArchivedView(view.query, false))}`} aria-current={archivedView ? undefined : "page"}>
              Active
            </Link>
          </Button>
          <Button asChild size="sm" variant={archivedView ? "default" : "outline"}>
            <Link href={`/leads/${business.id}${leadQueryString(withArchivedView(view.query, true))}`} aria-current={archivedView ? "page" : undefined}>
              Archived
            </Link>
          </Button>
        </nav>
        {(leads.total > 0 || searching) && <LeadSearch businessId={business.id} query={view.query} />}
        {leads.total === 0 && searching ? (
          <div className="grid gap-2 rounded-md border border-dashed p-8 text-center">
            <p className="font-medium">{filtering ? "No leads match your search and filters" : "No leads match your search"}</p>
            <p className="text-sm text-muted-foreground">
              {filtering
                ? "Try fewer filters or a wider date range. "
                : ""}
              Check the spelling, or try part of a name, an email address, a company or a word from the message.
            </p>
          </div>
        ) : leads.total === 0 && archivedView ? (
          <div className="grid gap-2 rounded-md border border-dashed p-8 text-center">
            <p className="font-medium">No archived leads</p>
            <p className="text-sm text-muted-foreground">
              Open a lead and choose Archive lead to tidy it away without deleting it.
            </p>
          </div>
        ) : leads.total === 0 ? (
          <div className="grid gap-2 rounded-md border border-dashed p-8 text-center">
            <p className="font-medium">No leads yet</p>
            <p className="text-sm text-muted-foreground">
              Share your capture form and enquiries will show up here.
            </p>
            <div>
              <Button asChild variant="outline" size="sm">
                <Link href={`/forms/${business.id}`}>Open the capture form</Link>
              </Button>
            </div>
          </div>
        ) : (
          <>
            <LeadTable businessId={business.id} leads={leads.items} query={view.query} />
            <Pagination businessId={business.id} leads={leads} query={view.query} lastPage={view.lastPage} />
          </>
        )}
      </div>
    </DashboardShell>
  );
}
