import { PUBLIC_KEY_PATTERN } from "@/lib/capture/client";

export interface EmbedSnippets {
  iframe: string;
  script: string;
}

/** HTML snippets a business pastes into its own page, or null if the inputs cannot be trusted.
 *
 * `origin` comes from request headers, so it must be a plain http(s) origin with no path, query or
 * credentials. Nothing is interpolated that could break out of an attribute. */
export function embedSnippets(origin: string, key: string): EmbedSnippets | null {
  if (!PUBLIC_KEY_PATTERN.test(key)) return null;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return null;
  }
  const plain =
    (parsed.protocol === "https:" || parsed.protocol === "http:") &&
    parsed.username === "" &&
    parsed.password === "" &&
    parsed.pathname === "/" &&
    parsed.search === "" &&
    parsed.hash === "" &&
    origin === parsed.origin;
  if (!plain) return null;

  return {
    iframe:
      `<iframe src="${parsed.origin}/f/${key}" title="Contact us" width="100%" height="640"\n` +
      `        style="border:0" loading="lazy" referrerpolicy="no-referrer"\n` +
      `        sandbox="allow-scripts allow-same-origin allow-forms"></iframe>`,
    script: `<script src="${parsed.origin}/embed.js" data-leadflow-form="${key}" async></script>`,
  };
}
