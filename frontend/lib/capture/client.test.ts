import { describe, expect, it } from "vitest";

import { CaptureError, getPublicForm, submitLead } from "./client";

const KEY = `lf_${"a".repeat(32)}`;

function respond(status: number, body: unknown, headers: Record<string, string> = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: URL, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(body), { status, headers });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls, baseUrl: "https://api.test" };
}

describe("getPublicForm", () => {
  it("parses the form and sends no credentials", async () => {
    const api = respond(200, {
      business_name: "Acme",
      heading: "Hi",
      consent: { text: "I agree", version: 3 },
    });
    await expect(getPublicForm(KEY, api)).resolves.toEqual({
      businessName: "Acme",
      heading: "Hi",
      consent: { text: "I agree", version: 3 },
    });
    expect(api.calls[0]!.url).toBe(`https://api.test/public/forms/${KEY}`);
    expect(api.calls[0]!.init.credentials).toBe("omit");
  });

  it("accepts a form with no consent statement", async () => {
    const api = respond(200, { business_name: "A", heading: "H" });
    await expect(getPublicForm(KEY, api)).resolves.toMatchObject({ consent: null });
  });

  it("refuses a malformed key without making a request", async () => {
    const api = respond(200, {});
    await expect(getPublicForm("../health", api)).rejects.toMatchObject({ kind: "not_found" });
    expect(api.calls).toHaveLength(0);
  });

  it("maps a 404 to not_found", async () => {
    const api = respond(404, { error: { code: "form_not_found" } });
    await expect(getPublicForm(KEY, api)).rejects.toMatchObject({ kind: "not_found" });
  });

  it("rejects an unexpected response shape", async () => {
    const api = respond(200, { business_name: 5, heading: "H" });
    await expect(getPublicForm(KEY, api)).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("reports an unreachable API", async () => {
    const fetchImpl = (async () => {
      throw new TypeError("network");
    }) as unknown as typeof fetch;
    await expect(getPublicForm(KEY, { fetchImpl })).rejects.toBeInstanceOf(CaptureError);
  });
});

describe("submitLead", () => {
  it("posts JSON to the leads route", async () => {
    const api = respond(201, { received: true });
    await submitLead(KEY, { name: "Sam", email: "s@x.io" }, api);
    expect(api.calls[0]!.url).toBe(`https://api.test/public/forms/${KEY}/leads`);
    expect(api.calls[0]!.init.method).toBe("POST");
    expect(JSON.parse(String(api.calls[0]!.init.body))).toEqual({ name: "Sam", email: "s@x.io" });
  });

  it.each([
    [409, { error: { code: "consent_changed" } }, "consent_changed"],
    [422, { error: { code: "consent_required" } }, "consent_required"],
    [422, { error: { code: "validation_error" } }, "invalid"],
    [413, { error: { code: "payload_too_large" } }, "invalid"],
    [404, { error: { code: "form_not_found" } }, "not_found"],
    [500, { error: { code: "internal_error" } }, "unavailable"],
  ])("maps %i %j to %s", async (status, body, kind) => {
    await expect(submitLead(KEY, { name: "S" }, respond(status, body))).rejects.toMatchObject({ kind });
  });

  it("reads Retry-After on a 429", async () => {
    const api = respond(429, {}, { "Retry-After": "120" });
    await expect(submitLead(KEY, { name: "S" }, api)).rejects.toMatchObject({
      kind: "rate_limited",
      retryAfter: 120,
    });
  });
});
