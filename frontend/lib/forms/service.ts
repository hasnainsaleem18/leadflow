/** Capture form screen logic, kept apart from Next.js so it can be tested with a fake API. */
import { ApiError, type Business, type CaptureForm } from "@/lib/api";
import { describeFailure } from "@/lib/businesses/service";

export interface FormApi {
  business(businessId: string): Promise<Business>;
  get(businessId: string): Promise<CaptureForm>;
  update(
    businessId: string,
    changes: { heading: string; enabled: boolean; consent_text: string | null },
  ): Promise<CaptureForm>;
  rotate(businessId: string): Promise<CaptureForm>;
}

export type FormView =
  | { status: "ok"; business: Business; form: CaptureForm }
  | { status: "error"; message: string };

export type FormSettingsState =
  | { status: "idle" }
  | { status: "saved" }
  | { status: "error"; message: string; heading?: string; enabled?: boolean; consent?: string };

function explain(error: unknown): string {
  if (error instanceof ApiError && error.status === 403) {
    return "Only an owner of this business can change its form.";
  }
  if (error instanceof ApiError && error.status === 404) {
    return "That business was not found, or you no longer belong to it.";
  }
  return describeFailure(error);
}

export async function loadCaptureForm(api: FormApi, businessId: string): Promise<FormView> {
  try {
    const [business, form] = await Promise.all([api.business(businessId), api.get(businessId)]);
    return { status: "ok", business, form };
  } catch (error) {
    return { status: "error", message: explain(error) };
  }
}

export async function handleSaveForm(
  api: FormApi,
  businessId: string,
  data: FormData,
): Promise<FormSettingsState> {
  const raw = data.get("heading");
  const heading = typeof raw === "string" ? raw.trim() : "";
  // A browser leaves an unticked checkbox out of the submission.
  const enabled = data.get("enabled") === "on";
  const rawConsent = data.get("consent");
  const consent = typeof rawConsent === "string" ? rawConsent.trim() : "";
  const kept = { heading, enabled, consent };
  // Count characters the way the API does, so emoji are one each.
  const length = [...heading].length;
  if (length < 1 || length > 120 || /\p{Cc}/u.test(heading)) {
    const message = "Enter a heading of 1 to 120 characters on one line.";
    return { status: "error", message, ...kept };
  }
  if ([...consent].length > 1000 || /\p{Cc}/u.test(consent)) {
    const message = "Keep the consent statement to one paragraph of up to 1,000 characters.";
    return { status: "error", message, ...kept };
  }
  try {
    // An empty box means the form asks for no consent.
    await api.update(businessId, { heading, enabled, consent_text: consent || null });
  } catch (error) {
    return { status: "error", message: explain(error), ...kept };
  }
  return { status: "saved" };
}

export async function handleRotateKey(
  api: FormApi,
  businessId: string,
  data: FormData,
): Promise<FormSettingsState> {
  // Rotating breaks every copy of the old link, so it has to be deliberate.
  if (data.get("confirm") !== "on") {
    return { status: "error", message: "Tick the box to confirm you want a new key." };
  }
  try {
    await api.rotate(businessId);
  } catch (error) {
    return { status: "error", message: explain(error) };
  }
  return { status: "saved" };
}
