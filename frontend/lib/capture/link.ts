import { PUBLIC_KEY_PATTERN } from "@/lib/capture/client";

/** The address visitors use for a form, or null if the key is malformed or the host is unusable.
 * `host` comes from a request header, so it is checked rather than trusted. */
export function hostedFormUrl(key: string, host: string | null, proto: string | null): string | null {
  if (!PUBLIC_KEY_PATTERN.test(key) || !host || !/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) return null;
  const scheme = proto === "http" || proto === "https" ? proto : "https";
  return `${scheme}://${host}/f/${key}`;
}
