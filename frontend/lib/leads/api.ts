import { getBusiness, listLeads } from "@/lib/api";
import type { LeadsApi } from "@/lib/leads/service";

/** The real API client, bound to one user's access token. */
export function leadsApi(accessToken: string): LeadsApi {
  return {
    business: (businessId) => getBusiness(accessToken, businessId),
    list: (businessId, query) => listLeads(accessToken, businessId, query),
  };
}
