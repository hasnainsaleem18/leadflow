import { describe, expect, it } from "vitest";

import { ApiError, type Business, type Lead, type StageChange } from "@/lib/api";

import { changedByLabel, consentLabel, loadLeadDetail, type DetailApi } from "./detail";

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

function fake(error?: Error): DetailApi {
  const fail = async () => {
    if (error) throw error;
  };
  return {
    business: async () => (await fail(), business),
    lead: async () => (await fail(), lead),
    history: async () => (await fail(), [change("u1")]),
    move: async () => lead,
  };
}

describe("loadLeadDetail", () => {
  it("loads the business, the lead and its history together", async () => {
    const view = await loadLeadDetail(fake(), BUSINESS, LEAD);
    expect(view).toMatchObject({ status: "ok", business, lead });
    expect(view.status === "ok" && view.history).toHaveLength(1);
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

describe("changedByLabel", () => {
  it("says You for your own moves and never shows another account id", () => {
    expect(changedByLabel(change("u1"), "u1")).toBe("You");
    const other = changedByLabel(change("someone-else-id"), "u1");
    expect(other).toBe("A teammate");
    expect(other).not.toContain("someone-else-id");
  });

  it("handles a deleted account", () => {
    expect(changedByLabel(change(null), "u1")).toBe("A former team member");
  });
});

describe("consentLabel", () => {
  const format = (iso: string) => `on ${iso.slice(0, 10)}`;
  it("is null without consent and dated with it", () => {
    expect(consentLabel(lead, format)).toBeNull();
    expect(consentLabel({ ...lead, consentedAt: "2026-12-01T10:00:00Z" }, format)).toContain("on 2026-12-01");
  });
});
