import { createBusiness, listBusinesses } from "@/lib/api";
import type { BusinessApi } from "@/lib/businesses/service";

/** The real API client, bound to one user's access token. */
export function businessApi(accessToken: string): BusinessApi {
  return {
    list: () => listBusinesses(accessToken),
    create: (name) => createBusiness(accessToken, name),
  };
}
