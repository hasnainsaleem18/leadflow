import { describe, expect, it } from "vitest";

import { ApiError, type Lead, type LeadEdit } from "@/lib/api";

import { checkLeadEdit, handleArchive, handleEditLead, type LeadEditApi } from "./edit";

const BUSINESS = "7b0c1c7e-6a52-4f55-9a3f-1f2a3b4c5d6e";
const LEAD = "0b5e2c1a-3d4f-4a6b-8c7d-9e0f1a2b3c4d";

const form = (entries: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
};
const GOOD = { name: "Sam Rivera", email: "Sam@Example.com", phone: "", company: "", message: "" };

function fake(error?: Error) {
  const calls: { kind: string; args: unknown[] }[] = [];
  const api: LeadEditApi = {
    async edit(business, lead, changes) {
      calls.push({ kind: "edit", args: [business, lead, changes] });
      if (error) throw error;
      return {} as Lead;
    },
    async setArchived(business, lead, archived) {
      calls.push({ kind: "archive", args: [business, lead, archived] });
      if (error) throw error;
      return {} as Lead;
    },
  };
  return { api, calls };
}

describe("checkLeadEdit", () => {
  it("trims, lowercases the email and turns blank optional fields into clears", () => {
    const result = checkLeadEdit(form({ ...GOOD, name: "  Sam  ", company: "   ", message: "a\r\nb  " }));
    expect(result).toEqual({
      ok: true,
      changes: { name: "Sam", email: "sam@example.com", phone: null, company: null, message: "a\nb" },
    });
  });

  it("accepts the longest allowed values and unusual text, counting characters not bytes", () => {
    const result = checkLeadEdit(
      form({ name: "日".repeat(200), email: "a@b.co", phone: "+44 (0)20 7946-0958", company: "😀".repeat(200), message: "m\n\t".repeat(100) + "é".repeat(4700) }),
    );
    expect(result.ok).toBe(true);
  });

  it.each([
    ["name", { name: "" }],
    ["name", { name: "   " }],
    ["name", { name: "x".repeat(201) }],
    ["name", { name: "two\nlines" }],
    ["email", { email: "nope" }],
    ["email", { email: "a@b" }],
    ["email", { email: `${"x".repeat(250)}@example.com` }],
    ["phone", { phone: "12" }],
    ["phone", { phone: "call me" }],
    ["company", { company: "c".repeat(201) }],
    ["company", { company: "bell\u0007" }],
    ["message", { message: "m".repeat(5001) }],
    ["message", { message: "esc\u001b[31m" }],
    ["message", { message: "nul\u0000" }],
  ])("refuses a bad %s and says which field", (field, patch) => {
    const result = checkLeadEdit(form({ ...GOOD, ...patch }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.fields)).toContain(field);
  });

  it("needs an email address or a phone number, and accepts either alone", () => {
    const none = checkLeadEdit(form({ ...GOOD, email: "" }));
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.fields.email).toMatch(/email address or a phone number/);
    expect(checkLeadEdit(form({ ...GOOD, email: "", phone: "020 7946 0958" })).ok).toBe(true);
  });

  it("treats a missing or non-text field as empty", () => {
    const data = new FormData();
    data.set("name", new File(["x"], "x.txt"));
    expect(checkLeadEdit(data).ok).toBe(false);
  });
});

describe("handleEditLead", () => {
  it("sends every field to the API once the checks pass", async () => {
    const { api, calls } = fake();
    expect(await handleEditLead(api, BUSINESS, LEAD, form(GOOD))).toEqual({ status: "done" });
    expect(calls).toEqual([
      {
        kind: "edit",
        args: [BUSINESS, LEAD, { name: "Sam Rivera", email: "sam@example.com", phone: null, company: null, message: null }],
      },
    ]);
  });

  it("explains mistakes beside the fields and does not call the API", async () => {
    const { api, calls } = fake();
    const state = await handleEditLead(api, BUSINESS, LEAD, form({ ...GOOD, name: "" }));
    expect(state).toMatchObject({ status: "error", fields: { name: expect.any(String) } });
    expect(calls).toEqual([]);
  });

  it("does not call the API for an id that is not a UUID", async () => {
    const { api, calls } = fake();
    expect(await handleEditLead(api, BUSINESS, "../x", form(GOOD))).toMatchObject({ status: "error" });
    expect(calls).toEqual([]);
  });

  it.each([
    [new ApiError("lead_archived", "x", 409), /Restore it/],
    [new ApiError("not_found", "x", 404), /not found/],
    [new ApiError("validation_error", "x", 422), /not accepted/],
    [new ApiError("unreachable", "x"), /./],
  ])("turns %s into a plain message", async (error, pattern) => {
    const { api } = fake(error);
    const state = await handleEditLead(api, BUSINESS, LEAD, form(GOOD));
    expect(state.status).toBe("error");
    if (state.status === "error") expect(state.message).toMatch(pattern);
  });
});

describe("handleArchive", () => {
  it("archives and restores", async () => {
    const { api, calls } = fake();
    expect(await handleArchive(api, BUSINESS, LEAD, true)).toEqual({ status: "done" });
    expect(await handleArchive(api, BUSINESS, LEAD, false)).toEqual({ status: "done" });
    expect(calls.map((c) => c.args[2])).toEqual([true, false]);
  });

  it("reports a missing lead and refuses a bad id without calling the API", async () => {
    const { api, calls } = fake(new ApiError("not_found", "x", 404));
    expect(await handleArchive(api, BUSINESS, LEAD, true)).toMatchObject({ status: "error", message: expect.stringMatching(/not found/) });
    expect(await handleArchive(api, "nope", LEAD, true)).toMatchObject({ status: "error" });
    expect(calls).toHaveLength(1);
  });
});

// Keeps the shape of LeadEdit honest: every field the form sends is a field the API accepts.
const _shape: Required<LeadEdit> = { name: "", email: null, phone: null, company: null, message: null };
void _shape;
