import { describe, expect, it } from "vitest";

import { ApiError, getCaptureForm, rotateFormKey, updateCaptureForm } from "@/lib/api";

import { handleRotateKey, handleSaveForm, loadCaptureForm, type FormApi } from "./service";

const BUSINESS = "7b0c1c7e-6a52-4f55-9a3f-1f2a3b4c5d6e";
const KEY = `lf_${"a".repeat(32)}`;
const WIRE = { public_key: KEY, heading: "Contact us", enabled: false, consent_text: null };

function fake(error?: Error) {
  const calls: unknown[] = [];
  const run = async <T>(call: unknown, result: T): Promise<T> => {
    if (error) throw error;
    calls.push(call);
    return result;
  };
  const form = { publicKey: KEY, heading: "Contact us", enabled: false, consentText: null };
  const api: FormApi = {
    business: () =>
      run("business", { id: BUSINESS, name: "Acme", role: "owner" as const, createdAt: "x" }),
    get: () => run("get", form),
    update: (_id, changes) => run(changes, form),
    rotate: () => run("rotate", form),
  };
  return { api, calls };
}

function data(fields: Record<string, string>): FormData {
  const result = new FormData();
  for (const [key, value] of Object.entries(fields)) result.set(key, value);
  return result;
}

describe("loadCaptureForm", () => {
  it("returns the business and its form", async () => {
    await expect(loadCaptureForm(fake().api, BUSINESS)).resolves.toMatchObject({
      status: "ok",
      business: { name: "Acme" },
      form: { publicKey: KEY },
    });
  });

  it.each([
    [new ApiError("x", "x", 404), "not found"],
    [new ApiError("unreachable", "x"), "unavailable"],
  ])("explains a failure", async (error, expected) => {
    const view = await loadCaptureForm(fake(error).api, BUSINESS);
    expect(view).toMatchObject({ status: "error" });
    expect((view as { message: string }).message.toLowerCase()).toContain(expected);
  });
});

describe("handleSaveForm", () => {
  it("sends a trimmed heading and reads the checkbox", async () => {
    const { api, calls } = fake();
    await handleSaveForm(api, BUSINESS, data({ heading: "  Get a quote ", enabled: "on" }));
    await handleSaveForm(api, BUSINESS, data({ heading: "Hi" }));
    expect(calls).toEqual([
      { heading: "Get a quote", enabled: true, consent_text: null },
      { heading: "Hi", enabled: false, consent_text: null },
    ]);
  });

  it.each([
    ["  I agree to be contacted. ", "I agree to be contacted."],
    ["   ", null],
  ])("sends the consent statement %j as %j", async (consent, expected) => {
    const { api, calls } = fake();
    await handleSaveForm(api, BUSINESS, data({ heading: "Hi", consent }));
    expect(calls).toEqual([{ heading: "Hi", enabled: false, consent_text: expected }]);
  });

  it.each(["x".repeat(1001), "two\nparagraphs"])(
    "rejects a bad consent statement early and keeps it",
    async (consent) => {
      const { api, calls } = fake();
      const state = await handleSaveForm(api, BUSINESS, data({ heading: "Hi", consent }));
      expect(state).toMatchObject({ status: "error", consent });
      expect(calls).toEqual([]);
    },
  );

  it.each(["", "   ", "x".repeat(121), "two\nlines"])("rejects %j early", async (heading) => {
    const { api, calls } = fake();
    await expect(handleSaveForm(api, BUSINESS, data({ heading }))).resolves.toMatchObject({
      status: "error",
    });
    expect(calls).toEqual([]);
  });

  it("counts an emoji as one character", async () => {
    const { api } = fake();
    const state = await handleSaveForm(api, BUSINESS, data({ heading: "🌱".repeat(120) }));
    expect(state).toEqual({ status: "saved" });
  });

  it("keeps what was typed when the API refuses", async () => {
    const { api } = fake(new ApiError("forbidden", "x", 403));
    const state = await handleSaveForm(api, BUSINESS, data({ heading: "Hi", enabled: "on" }));
    expect(state).toMatchObject({
      heading: "Hi",
      enabled: true,
      message: expect.stringContaining("owner"),
    });
  });
});

describe("handleRotateKey", () => {
  it("does nothing without confirmation", async () => {
    const { api, calls } = fake();
    await expect(handleRotateKey(api, BUSINESS, data({}))).resolves.toMatchObject({
      status: "error",
    });
    expect(calls).toEqual([]);
  });

  it("rotates once confirmed", async () => {
    const { api, calls } = fake();
    const state = await handleRotateKey(api, BUSINESS, data({ confirm: "on" }));
    expect(state).toEqual({ status: "saved" });
    expect(calls).toEqual(["rotate"]);
  });
});

describe("capture form API client", () => {
  it("uses the right routes and reads the reply", async () => {
    const seen: string[] = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      seen.push(`${init?.method} ${new URL(String(url)).pathname} ${init?.body ?? ""}`);
      return Response.json(WIRE);
    };
    const options = { fetchImpl };
    await expect(getCaptureForm("t", BUSINESS, options)).resolves.toEqual({
      publicKey: KEY,
      heading: "Contact us",
      enabled: false,
      consentText: null,
    });
    await updateCaptureForm("t", BUSINESS, { enabled: true }, options);
    await rotateFormKey("t", BUSINESS, options);
    expect(seen).toEqual([
      `GET /businesses/${BUSINESS}/form `,
      `PATCH /businesses/${BUSINESS}/form {"enabled":true}`,
      `POST /businesses/${BUSINESS}/form/rotate-key `,
    ]);
  });

  it("never builds a path from something that is not a UUID", async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new Error("must not be called");
    };
    await expect(rotateFormKey("t", "../me", { fetchImpl })).rejects.toMatchObject({
      status: 404,
    });
  });

  it("refuses a reply with missing fields", async () => {
    const fetchImpl: typeof fetch = async () => Response.json({ public_key: KEY });
    await expect(getCaptureForm("t", BUSINESS, { fetchImpl })).rejects.toMatchObject({
      code: "invalid_response",
    });
  });
});
