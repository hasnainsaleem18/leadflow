import { describe, expect, it } from "vitest";

import nextConfig from "../../next.config";
import { framingHeaders } from "./headers";

const value = (rule: (typeof framingHeaders)[number], key: string) =>
  rule.headers.find((h) => h.key === key)?.value;

describe("framing headers", () => {
  it("are what the Next.js config serves", async () => {
    expect(await nextConfig.headers?.()).toEqual(framingHeaders);
  });

  it("forbid framing everywhere except the hosted form and the loader script", () => {
    const [everything] = framingHeaders;
    expect(value(everything!, "X-Frame-Options")).toBe("DENY");
    expect(value(everything!, "Content-Security-Policy")).toBe("frame-ancestors 'none'");
    // The exclusion is in the pattern: it must name both exceptions and nothing broader.
    expect(everything!.source).toContain("(?!f/|embed\\.js$)");
  });

  it("let any site frame only /f/<key>, without the legacy deny header", () => {
    const form = framingHeaders.find((r) => r.source === "/f/:key");
    expect(form && value(form, "Content-Security-Policy")).toBe("frame-ancestors *");
    expect(form && value(form, "X-Frame-Options")).toBeUndefined();
  });

  it("serve the loader as a short-lived, non-sniffable script", () => {
    const loader = framingHeaders.find((r) => r.source === "/embed.js");
    expect(loader && value(loader, "Cache-Control")).toBe("public, max-age=3600");
    expect(loader && value(loader, "X-Content-Type-Options")).toBe("nosniff");
  });
});
