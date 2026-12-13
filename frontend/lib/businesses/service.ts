/** Onboarding logic, kept apart from Next.js so it can be tested with a fake API. */
import { ApiError, type Business } from "@/lib/api";
import { normaliseBusinessName, validateBusinessName } from "@/lib/businesses/validation";

/** The API calls onboarding needs, already bound to the signed-in user. */
export interface BusinessApi {
  list(): Promise<Business[]>;
  create(name: string): Promise<Business>;
}

export type LoadResult =
  | { status: "ok"; businesses: Business[] }
  | { status: "error"; message: string };

export type OnboardingState =
  | { status: "idle" }
  | { status: "error"; name: string; message?: string; nameError?: string }
  | { status: "done" };

export function describeFailure(error: unknown): string {
  // Anything that is not an API failure is a bug; let the framework report it.
  if (!(error instanceof ApiError)) throw error;
  if (error.status === 401) {
    return "LeadFlow did not accept your session. Sign out, then sign in again.";
  }
  if (error.code === "unreachable" || error.status === 503) {
    return "LeadFlow is unavailable right now. Try again shortly.";
  }
  const reference = error.requestId ? ` (reference ${error.requestId})` : "";
  return `Something went wrong. Try again${reference}.`;
}

export async function loadBusinesses(api: BusinessApi): Promise<LoadResult> {
  try {
    return { status: "ok", businesses: await api.list() };
  } catch (error) {
    return { status: "error", message: describeFailure(error) };
  }
}

export async function handleCreateBusiness(
  api: BusinessApi,
  data: FormData,
): Promise<OnboardingState> {
  const name = normaliseBusinessName(data.get("name"));
  const nameError = validateBusinessName(name);
  if (nameError) return { status: "error", name, nameError };

  try {
    // Onboarding creates the first business only. Checking first means a resubmitted form, or a
    // retry after a lost response, does not leave the user with two.
    if ((await api.list()).length > 0) return { status: "done" };
    await api.create(name);
  } catch (error) {
    if (error instanceof ApiError && error.status === 422) {
      return { status: "error", name, nameError: "That name was not accepted. Try another." };
    }
    return { status: "error", name, message: describeFailure(error) };
  }
  return { status: "done" };
}
