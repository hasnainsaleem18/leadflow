/** Lead detail screen logic, kept apart from Next.js so it can be tested with a fake API. */
import { ApiError, type Business, type Lead, type LeadStage, type StageChange } from "@/lib/api";
import { describeFailure } from "@/lib/businesses/service";

export interface DetailApi {
  business(businessId: string): Promise<Business>;
  lead(businessId: string, leadId: string): Promise<Lead>;
  history(businessId: string, leadId: string): Promise<StageChange[]>;
  move(businessId: string, leadId: string, stage: LeadStage): Promise<Lead>;
}

export type DetailView =
  | { status: "ok"; business: Business; lead: Lead; history: StageChange[] }
  | { status: "not_found"; message: string }
  | { status: "error"; message: string };

const NOT_FOUND = "That lead was not found. It may have been removed, or you may no longer belong to its business.";

export async function loadLeadDetail(
  api: DetailApi,
  businessId: string,
  leadId: string,
): Promise<DetailView> {
  try {
    const [business, lead, history] = await Promise.all([
      api.business(businessId),
      api.lead(businessId, leadId),
      api.history(businessId, leadId),
    ]);
    return { status: "ok", business, lead, history };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return { status: "not_found", message: NOT_FOUND };
    }
    return { status: "error", message: describeFailure(error) };
  }
}

/** Who made a stage change, in words that never expose another person's account id. */
export function changedByLabel(change: StageChange, currentUserId: string | null): string {
  if (change.changedBy === null) return "A former team member";
  return change.changedBy === currentUserId ? "You" : "A teammate";
}

/** What the lead's consent record says, or null when the lead did not come with one. */
export function consentLabel(lead: Lead, formatDate: (iso: string) => string): string | null {
  return lead.consentedAt ? `Agreed to the form's consent statement on ${formatDate(lead.consentedAt)}` : null;
}
