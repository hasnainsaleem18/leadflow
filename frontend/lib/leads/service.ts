/** Lead table screen logic, kept apart from Next.js so it can be tested with a fake API. */
import { ApiError, type Business, type LeadPage, type LeadQuery, type LeadStage } from "@/lib/api";
import { describeFailure } from "@/lib/businesses/service";

export interface LeadsApi {
  business(businessId: string): Promise<Business>;
  list(businessId: string, query: LeadQuery): Promise<LeadPage>;
}

export type LeadsView =
  | { status: "ok"; business: Business; leads: LeadPage; query: LeadQuery; lastPage: number }
  | { status: "error"; message: string };

export function pageCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

function explain(error: unknown): string {
  if (error instanceof ApiError && error.status === 404) {
    return "That business was not found, or you no longer belong to it.";
  }
  return describeFailure(error);
}

export async function loadLeads(
  api: LeadsApi,
  businessId: string,
  query: LeadQuery,
): Promise<LeadsView> {
  try {
    const [business, first] = await Promise.all([api.business(businessId), api.list(businessId, query)]);
    const lastPage = pageCount(first.total, first.pageSize);
    // A link to a page that no longer exists (leads were removed) lands on the last real page.
    if (first.items.length === 0 && first.total > 0 && query.page > lastPage) {
      const clamped = { ...query, page: lastPage };
      return { status: "ok", business, leads: await api.list(businessId, clamped), query: clamped, lastPage };
    }
    return { status: "ok", business, leads: first, query, lastPage };
  } catch (error) {
    return { status: "error", message: explain(error) };
  }
}

const SOURCE_LABELS = { manual: "Added by hand", form: "Capture form", import: "Import", api: "API" } as const;

export function sourceLabel(source: keyof typeof SOURCE_LABELS): string {
  return SOURCE_LABELS[source];
}

const STAGE_LABELS: Record<LeadStage, string> = {
  new: "New",
  contacted: "Contacted",
  qualified: "Qualified",
  proposal: "Proposal sent",
  won: "Won",
  lost: "Lost",
};

export function stageLabel(stage: LeadStage): string {
  return STAGE_LABELS[stage];
}

/** Won and lost stand out; the open stages stay quiet. The label always carries the meaning. */
export function stageTone(stage: LeadStage): "default" | "destructive" | "outline" {
  if (stage === "won") return "default";
  if (stage === "lost") return "destructive";
  return "outline";
}

/** "1-25 of 90", or "No leads" when there are none. */
export function rangeLabel(leads: LeadPage): string {
  if (leads.total === 0 || leads.items.length === 0) return "No leads";
  const start = (leads.page - 1) * leads.pageSize + 1;
  return `${start}-${start + leads.items.length - 1} of ${leads.total}`;
}

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** A date in UTC, so the server and the browser always agree. An unreadable date shows a dash. */
export function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "-" : DATE.format(date);
}
