import { getBoard, getBusiness, getLead, getStageHistory, listLeads, moveLead } from "@/lib/api";
import type { DetailApi } from "@/lib/leads/detail";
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

export function detailApi(accessToken: string): DetailApi {
  return {
    business: (businessId) => getBusiness(accessToken, businessId),
    lead: (businessId, leadId) => getLead(accessToken, businessId, leadId),
    history: (businessId, leadId) => getStageHistory(accessToken, businessId, leadId),
    move: (businessId, leadId, stage) => moveLead(accessToken, businessId, leadId, stage),
  };
}
