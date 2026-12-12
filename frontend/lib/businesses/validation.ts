/** Mirrors the API's rules for a business name, so mistakes are explained before a request. */

export const BUSINESS_NAME_MAX = 120;

export function normaliseBusinessName(raw: unknown): string {
  return typeof raw === "string" ? raw.trim() : "";
}

export function validateBusinessName(name: string): string | undefined {
  if (!name) return "Enter your business name.";
  // Count characters the way the API and database do, so an emoji is one, not two.
  if ([...name].length > BUSINESS_NAME_MAX) {
    return `Use at most ${BUSINESS_NAME_MAX} characters.`;
  }
  if (/[\u0000-\u001f\u007f-\u009f]/.test(name)) {
    return "Remove line breaks, tabs and other control characters.";
  }
  return undefined;
}
