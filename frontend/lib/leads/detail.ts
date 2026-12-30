/** Lead detail screen logic, kept apart from Next.js so it can be tested with a fake API. */
import { ApiError, type Business, type Lead, type LeadStage, type Note, type NotePage, type StageChange } from "@/lib/api";
import { describeFailure } from "@/lib/businesses/service";

export interface DetailApi {
  business(businessId: string): Promise<Business>;
  lead(businessId: string, leadId: string): Promise<Lead>;
  history(businessId: string, leadId: string): Promise<StageChange[]>;
  notes(businessId: string, leadId: string): Promise<NotePage>;
  move(businessId: string, leadId: string, stage: LeadStage): Promise<Lead>;
}

export type DetailView =
  | {
      status: "ok";
      business: Business;
      lead: Lead;
      history: StageChange[];
      /** Newest first. Empty when the notes could not be loaded; see `notesError`. */
      notes: Note[];
      /** How many notes the lead has in all, which can be more than `notes` holds. */
      notesTotal: number;
      /** Set when the notes failed to load but the rest of the page did. */
      notesError: string | null;
    }
  | { status: "not_found"; message: string }
  | { status: "error"; message: string };

const NOT_FOUND = "That lead was not found. It may have been removed, or you may no longer belong to its business.";

export async function loadLeadDetail(
  api: DetailApi,
  businessId: string,
  leadId: string,
): Promise<DetailView> {
  try {
    // Notes are loaded on their own so that a failure there never hides the lead itself.
    const notesResult = api.notes(businessId, leadId).then(
      (page) => ({ page, error: null }),
      (error: unknown) => ({ page: null, error }),
    );
    const [business, lead, history, loaded] = await Promise.all([
      api.business(businessId),
      api.lead(businessId, leadId),
      api.history(businessId, leadId),
      notesResult,
    ]);
    return {
      status: "ok",
      business,
      lead,
      history,
      notes: loaded.page?.items ?? [],
      notesTotal: loaded.page?.total ?? 0,
      notesError: loaded.error ? "The notes could not be loaded. Reload the page to try again." : null,
    };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return { status: "not_found", message: NOT_FOUND };
    }
    return { status: "error", message: describeFailure(error) };
  }
}

/** What the lead's consent record says, or null when the lead did not come with one. */
export function consentLabel(lead: Lead, formatDate: (iso: string) => string): string | null {
  return lead.consentedAt ? `Agreed to the form's consent statement on ${formatDate(lead.consentedAt)}` : null;
}
