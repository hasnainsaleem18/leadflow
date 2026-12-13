/** Invite screens' logic, kept apart from Next.js so it can be tested with a fake API. */
import { ApiError, type Business, type Invite, type IssuedInvite } from "@/lib/api";
import { normaliseEmail, validateEmail } from "@/lib/auth/validation";
import { describeFailure } from "@/lib/businesses/service";

export interface InviteApi {
  list(businessId: string): Promise<Invite[]>;
  create(businessId: string, invite: { email: string; role: Invite["role"] }): Promise<IssuedInvite>;
  revoke(businessId: string, inviteId: string): Promise<void>;
  accept(code: string): Promise<Business>;
}

export type InviteState =
  | { status: "idle" }
  | { status: "error"; email: string; message?: string; emailError?: string }
  | { status: "created"; email: string; code: string };

export type RevokeState = { status: "idle" } | { status: "done" } | { status: "error"; message: string };

export type AcceptState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "done" };

export type InviteList =
  | { status: "ok"; invites: Invite[] }
  | { status: "error"; message: string };

const NOT_ALLOWED = "Only an owner of this business can manage its invites.";

function explain(error: unknown): string {
  // 403 means a member; 404 means no access at all. Neither should look like an outage.
  if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
    return NOT_ALLOWED;
  }
  return describeFailure(error);
}

export async function loadInvites(api: InviteApi, businessId: string): Promise<InviteList> {
  try {
    return { status: "ok", invites: await api.list(businessId) };
  } catch (error) {
    return { status: "error", message: explain(error) };
  }
}

export async function handleCreateInvite(
  api: InviteApi,
  businessId: string,
  data: FormData,
): Promise<InviteState> {
  const email = normaliseEmail(data.get("email"));
  const emailError = validateEmail(email);
  if (emailError) return { status: "error", email, emailError };
  const role = data.get("role") === "owner" ? "owner" : "member";

  try {
    const invite = await api.create(businessId, { email, role });
    return { status: "created", email: invite.email, code: invite.code };
  } catch (error) {
    if (error instanceof ApiError && error.status === 422) {
      return { status: "error", email, emailError: "That address was not accepted." };
    }
    return { status: "error", email, message: explain(error) };
  }
}

export async function handleRevokeInvite(
  api: InviteApi,
  businessId: string,
  inviteId: string,
): Promise<RevokeState> {
  try {
    await api.revoke(businessId, inviteId);
  } catch (error) {
    // Already used or revoked: the refreshed list is the answer.
    if (error instanceof ApiError && error.status === 404) return { status: "done" };
    return { status: "error", message: explain(error) };
  }
  return { status: "done" };
}

export async function handleAcceptInvite(api: InviteApi, data: FormData): Promise<AcceptState> {
  const raw = data.get("code");
  const code = typeof raw === "string" ? raw.trim() : "";
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(code)) {
    return { status: "error", message: "Paste the whole invite code you were given." };
  }
  try {
    await api.accept(code);
  } catch (error) {
    if (error instanceof ApiError && error.code === "invite_invalid") {
      return {
        status: "error",
        message:
          "That code does not work for this account. Check you are signed in with the invited " +
          "email address, or ask for a new code.",
      };
    }
    return { status: "error", message: describeFailure(error) };
  }
  return { status: "done" };
}
