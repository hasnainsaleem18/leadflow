import { getBoard, getBusiness, listLeads, moveLead } from "@/lib/api";
import type { BoardApi } from "@/lib/leads/board";
import type { LeadsApi } from "@/lib/leads/service";

/** The real API client, bound to one user's access token. */
export function leadsApi(accessToken: string): LeadsApi {
  return {
    business: (businessId) => getBusiness(accessToken, businessId),
    list: (businessId, query) => listLeads(accessToken, businessId, query),
  };
}

export function boardApi(accessToken: string): BoardApi {
  return {
    business: (businessId) => getBusiness(accessToken, businessId),
    board: (businessId, perStage) => getBoard(accessToken, businessId, perStage),
    move: (businessId, leadId, stage) => moveLead(accessToken, businessId, leadId, stage),
  };
}
