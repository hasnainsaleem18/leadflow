import { PUBLIC_KEY_PATTERN } from "@/lib/capture/client";

/** The site's own origin from request headers, or null if the host is unusable.
 * `host` comes from a request header, so it is checked rather than trusted. */
export function requestOrigin(host: string | null, proto: string | null): string | null {
  if (!host || !/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) return null;
  const scheme = proto === "http" || proto === "https" ? proto : "https";
  return `${scheme}://${host}`;
}

/** The address visitors use for a form, or null if the key is malformed or the host is unusable. */
export function hostedFormUrl(key: string, host: string | null, proto: string | null): string | null {
  const origin = requestOrigin(host, proto);
  if (!PUBLIC_KEY_PATTERN.test(key) || origin === null) return null;
  return `${origin}/f/${key}`;
}
