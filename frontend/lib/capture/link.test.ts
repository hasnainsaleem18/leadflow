import { describe, expect, it } from "vitest";

import { hostedFormUrl, requestOrigin } from "./link";

const KEY = `lf_${"c".repeat(32)}`;

describe("hostedFormUrl", () => {
  it("builds the visitor address", () => {
    expect(hostedFormUrl(KEY, "app.example.com", "https")).toBe(`https://app.example.com/f/${KEY}`);
    expect(hostedFormUrl(KEY, "localhost:3000", "http")).toBe(`http://localhost:3000/f/${KEY}`);
  });

  it("defaults to https for an unknown scheme", () => {
    expect(hostedFormUrl(KEY, "a.example", "javascript")).toBe(`https://a.example/f/${KEY}`);
    expect(hostedFormUrl(KEY, "a.example", null)).toBe(`https://a.example/f/${KEY}`);
  });

  it.each([null, "", "evil.example/x", "a b", "a.example@evil.example", "a.example:99999999"])(
    "refuses the host %j",
    (host) => {
      expect(hostedFormUrl(KEY, host, "https")).toBeNull();
    },
  );

  it("refuses a malformed key", () => {
    expect(hostedFormUrl("lf_short", "a.example", "https")).toBeNull();
  });
});

describe("requestOrigin", () => {
  it("builds an origin from a good host", () => {
    expect(requestOrigin("app.example.com", "https")).toBe("https://app.example.com");
    expect(requestOrigin("localhost:3000", "http")).toBe("http://localhost:3000");
  });

  it.each([null, "", "evil.example/x", "a b", "a.example@evil.example"])("refuses the host %j", (host) => {
    expect(requestOrigin(host, "https")).toBeNull();
  });
});
