import { describe, expect, it } from "vitest";

import { CaptureError, type LeadInput, type PublicForm } from "./client";
import { loadForm, submitForm, type CaptureApi } from "./service";
import { EMPTY_ENTRIES } from "./validation";

const KEY = `lf_${"b".repeat(32)}`;
const FORM: PublicForm = { businessName: "Acme", heading: "Hi", consent: null };
const GOOD = { ...EMPTY_ENTRIES, name: "Sam", email: "sam@example.com" };

function fake(error?: unknown) {
  const sent: LeadInput[] = [];
  const api: CaptureApi = {
    load: async () => {
      if (error) throw error;
      return FORM;
    },
    submit: async (_key, lead) => {
      if (error) throw error;
      sent.push(lead);
    },
  };
  return { api, sent };
}

describe("loadForm", () => {
  it("returns the form", async () => {
    await expect(loadForm(fake().api, KEY)).resolves.toEqual({ status: "ready", form: FORM });
  });

  it("explains a missing form", async () => {
    const state = await loadForm(fake(new CaptureError("not_found")).api, KEY);
    expect(state).toMatchObject({ status: "unavailable", message: expect.stringContaining("not available") });
  });

  it("does not hide programming errors", async () => {
    await expect(loadForm(fake(new TypeError("bug")).api, KEY)).rejects.toThrow("bug");
  });
});

describe("submitForm", () => {
  it("sends a valid lead", async () => {
    const { api, sent } = fake();
    await expect(submitForm(api, KEY, FORM, GOOD)).resolves.toEqual({ status: "sent" });
    expect(sent).toEqual([{ name: "Sam", email: "sam@example.com" }]);
  });

  it("does not call the API when the entries are invalid", async () => {
    const { api, sent } = fake();
    const state = await submitForm(api, KEY, FORM, { ...GOOD, name: "" });
    expect(state).toMatchObject({ status: "invalid", errors: { name: expect.any(String) } });
    expect(sent).toHaveLength(0);
  });

  it("asks for a reload when the consent wording changed", async () => {
    const state = await submitForm(fake(new CaptureError("consent_changed")).api, KEY, FORM, GOOD);
    expect(state).toMatchObject({ status: "error", reload: true });
  });

  it("tells the visitor how long to wait after a 429", async () => {
    const state = await submitForm(fake(new CaptureError("rate_limited", 300)).api, KEY, FORM, GOOD);
    expect(state).toMatchObject({ status: "error", reload: false, message: expect.stringContaining("5 minutes") });
  });

  it("keeps the visitor's entries by not reloading on a temporary failure", async () => {
    const state = await submitForm(fake(new CaptureError("unavailable")).api, KEY, FORM, GOOD);
    expect(state).toMatchObject({ status: "error", reload: false });
  });
});
