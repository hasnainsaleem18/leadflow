import { describe, expect, it } from "vitest";

import { ApiError, type Business, type Lead, type Note, type StageChange } from "@/lib/api";

import { consentLabel, loadLeadDetail, type DetailApi } from "./detail";

const BUSINESS = "7b0c1c7e-6a52-4f55-9a3f-1f2a3b4c5d6e";
const LEAD = "0b5e2c1a-3d4f-4a6b-8c7d-9e0f1a2b3c4d";
const business: Business = { id: BUSINESS, name: "Acme", role: "member", createdAt: "x" };
const lead: Lead = {
  id: LEAD,
  name: "Sam",
  email: null,
  phone: null,
  company: null,
  message: null,
  source: "form",
  duplicateOf: null,
  consentedAt: null,
  stage: "new",
  stageChangedAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
  archivedAt: null,
  createdAt: "2026-12-01T10:00:00Z",
};
const change = (changedBy: string | null): StageChange => ({
  id: "c",
  leadId: LEAD,
  fromStage: "new",
  toStage: "won",
  changedBy,
  changedAt: "2026-12-02T10:00:00Z",
});

const note: Note = {
  id: "n1",
  leadId: LEAD,
  authorId: "u1",
  body: "Hi",
  createdAt: "2026-12-03T10:00:00Z",
  updatedAt: "2026-12-03T10:00:00Z",
};

function fake(error?: Error, notes?: DetailApi["notes"]): DetailApi {
  const fail = async () => {
    if (error) throw error;
  };
  return {
    business: async () => (await fail(), business),
    lead: async () => (await fail(), lead),
    history: async () => (await fail(), [change("u1")]),
    notes: notes ?? (async () => (await fail(), { items: [note], total: 1, hasMore: false })),
    move: async () => lead,
  };
}

describe("loadLeadDetail", () => {
  it("loads the business, the lead and its history together", async () => {
    const view = await loadLeadDetail(fake(), BUSINESS, LEAD);
    expect(view).toMatchObject({ status: "ok", business, lead });
    expect(view.status === "ok" && view.history).toHaveLength(1);
  });

  it("loads the notes with the lead", async () => {
    const view = await loadLeadDetail(fake(), BUSINESS, LEAD);
    expect(view).toMatchObject({ status: "ok", notes: [note], notesTotal: 1, notesError: null });
  });

  it("still shows the lead when only the notes fail", async () => {
    const api = fake(undefined, async () => {
      throw new ApiError("unreachable", "x");
    });
    const view = await loadLeadDetail(api, BUSINESS, LEAD);
    expect(view).toMatchObject({ status: "ok", lead, notes: [], notesTotal: 0 });
    expect(view.status === "ok" && view.notesError).toMatch(/could not be loaded/);
  });

  it("is not found when the lead is, even if the notes call also failed", async () => {
    const gone = new ApiError("not_found", "Not found.", 404);
    const api = { ...fake(), lead: async () => Promise.reject(gone), notes: async () => Promise.reject(gone) };
    expect((await loadLeadDetail(api, BUSINESS, LEAD)).status).toBe("not_found");
  });

  it("turns a 404 into a not-found view that does not say why", async () => {
    const view = await loadLeadDetail(fake(new ApiError("not_found", "Not found.", 404)), BUSINESS, LEAD);
    expect(view.status).toBe("not_found");
    expect(view.status !== "ok" && view.message).toMatch(/not found/i);
  });

  it("turns other failures into a readable error", async () => {
    const view = await loadLeadDetail(fake(new ApiError("unreachable", "x")), BUSINESS, LEAD);
    expect(view.status).toBe("error");
    expect(view.status === "error" && view.message.length).toBeGreaterThan(0);
  });
});

describe("consentLabel", () => {
  const format = (iso: string) => `on ${iso.slice(0, 10)}`;
  it("is null without consent and dated with it", () => {
    expect(consentLabel(lead, format)).toBeNull();
    expect(consentLabel({ ...lead, consentedAt: "2026-12-01T10:00:00Z" }, format)).toContain("on 2026-12-01");
  });
});
