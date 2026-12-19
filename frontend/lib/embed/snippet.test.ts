import { describe, expect, it } from "vitest";

import { embedSnippets } from "./snippet";

const KEY = `lf_${"a1".repeat(16)}`;

describe("embedSnippets", () => {
  it("builds both snippets from the origin and key", () => {
    const snippets = embedSnippets("https://app.example.com", KEY);
    expect(snippets?.iframe).toContain(`src="https://app.example.com/f/${KEY}"`);
    expect(snippets?.iframe).toContain('sandbox="allow-scripts allow-same-origin allow-forms"');
    expect(snippets?.script).toBe(
      `<script src="https://app.example.com/embed.js" data-leadflow-form="${KEY}" async></script>`,
    );
  });

  it("keeps a port", () => {
    expect(embedSnippets("http://localhost:3000", KEY)?.script).toContain("http://localhost:3000/embed.js");
  });

  it.each([
    "",
    "app.example.com",
    "javascript:alert(1)",
    "ftp://app.example.com",
    "https://user:pw@app.example.com",
    "https://app.example.com/path",
    "https://app.example.com/?x=1",
    'https://app.example.com" onload="x',
    "https://app.example.com#top",
  ])("refuses the origin %j", (origin) => {
    expect(embedSnippets(origin, KEY)).toBeNull();
  });

  it.each(["", "lf_short", `lf_${"A".repeat(32)}`, `${KEY}"><script>`, `${KEY}\n`])(
    "refuses the key %j",
    (key) => {
      expect(embedSnippets("https://app.example.com", key)).toBeNull();
    },
  );
});
