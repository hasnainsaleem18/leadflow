import { acceptInvite, createInvite, listInvites, revokeInvite } from "@/lib/api";
import type { InviteApi } from "@/lib/invites/service";

/** The real API client, bound to one user's access token. */
export function inviteApi(accessToken: string): InviteApi {
  return {
    list: (businessId) => listInvites(accessToken, businessId),
    create: (businessId, invite) => createInvite(accessToken, businessId, invite),
    revoke: (businessId, inviteId) => revokeInvite(accessToken, businessId, inviteId),
    accept: (code) => acceptInvite(accessToken, code),
  };
}
