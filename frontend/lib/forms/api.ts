import { getBusiness, getCaptureForm, rotateFormKey, updateCaptureForm } from "@/lib/api";
import type { FormApi } from "@/lib/forms/service";

/** The real API client, bound to one user's access token. */
export function formApi(accessToken: string): FormApi {
  return {
    business: (businessId) => getBusiness(accessToken, businessId),
    get: (businessId) => getCaptureForm(accessToken, businessId),
    update: (businessId, changes) => updateCaptureForm(accessToken, businessId, changes),
    rotate: (businessId) => rotateFormKey(accessToken, businessId),
  };
}
