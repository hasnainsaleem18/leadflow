import { describe, expect, it } from "vitest";

import { ApiError, LEAD_STAGES, type Board, type Business, type Lead, type LeadStage } from "@/lib/api";

import { BOARD_PER_STAGE, countLabel, handleMoveLead, isStage, loadBoard, moreNote, type BoardApi } from "./board";

const BUSINESS = "7b0c1c7e-6a52-4f55-9a3f-1f2a3b4c5d6e";
const LEAD = "0b5e2c1a-3d4f-4a6b-8c7d-9e0f1a2b3c4d";
const business: Business = { id: BUSINESS, name: "Acme", role: "member", createdAt: "x" };

function lead(stage: LeadStage): Lead {
  return {
    id: LEAD,
    name: "Sam",
    email: null,
    phone: null,
    company: null,
    message: null,
    source: "form",
    duplicateOf: null,
    consentedAt: null,
    stage,
    stageChangedAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
    archivedAt: null,
    createdAt: "2026-12-01T10:00:00Z",
  };
}

const emptyBoard: Board = {
  columns: LEAD_STAGES.map((stage) => ({ stage, total: 0, items: [], hasMore: false })),
};

function fake(options: { error?: Error; moveError?: Error } = {}) {
  const calls: { perStage?: number; moved?: [string, string, LeadStage] } = {};
  const api: BoardApi = {
    business: async () => {
      if (options.error) throw options.error;
      return business;
    },
    board: async (_id, perStage) => {
      if (options.error) throw options.error;
      calls.perStage = perStage;
      return emptyBoard;
    },
    move: async (businessId, leadId, stage) => {
      if (options.moveError) throw options.moveError;
      calls.moved = [businessId, leadId, stage];
      return lead(stage);
    },
  };
  return { api, calls };
}

const form = (entries: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
};

describe("loadBoard", () => {
  it("returns the business and a capped board", async () => {
    const { api, calls } = fake();
    const view = await loadBoard(api, BUSINESS);
    expect(view).toEqual({ status: "ok", business, board: emptyBoard });
    expect(calls.perStage).toBe(BOARD_PER_STAGE);
  });

  it("explains a 404 as no access, without saying whether the business exists", async () => {
    const view = await loadBoard(fake({ error: new ApiError("not_found", "Not found.", 404) }).api, BUSINESS);
    expect(view).toEqual({
      status: "error",
      message: "That business was not found, or you no longer belong to it.",
    });
  });

  it("explains an unreachable API", async () => {
    const view = await loadBoard(fake({ error: new ApiError("unreachable", "x") }).api, BUSINESS);
    expect(view).toMatchObject({ status: "error", message: expect.stringContaining("unavailable") });
  });

  it("lets a programming error through instead of hiding it", async () => {
    await expect(loadBoard(fake({ error: new TypeError("bug") }).api, BUSINESS)).rejects.toThrow("bug");
  });
});

describe("handleMoveLead", () => {
  it("moves the lead to the chosen stage", async () => {
    const { api, calls } = fake();
    const state = await handleMoveLead(api, BUSINESS, LEAD, form({ stage: "qualified" }));
    expect(state).toEqual({ status: "done", stage: "qualified" });
    expect(calls.moved).toEqual([BUSINESS, LEAD, "qualified"]);
  });

  it.each(["", "archived", "WON", "won ", "__proto__"])("refuses the stage %j without calling the API", async (stage) => {
    const { api, calls } = fake();
    const state = await handleMoveLead(api, BUSINESS, LEAD, form({ stage }));
    expect(state).toMatchObject({ status: "error" });
    expect(calls.moved).toBeUndefined();
  });

  it("refuses a missing stage", async () => {
    const { api, calls } = fake();
    expect(await handleMoveLead(api, BUSINESS, LEAD, new FormData())).toMatchObject({ status: "error" });
    expect(calls.moved).toBeUndefined();
  });

  it("refuses a lead id that is not a UUID before any request", async () => {
    const { api, calls } = fake();
    const state = await handleMoveLead(api, BUSINESS, "../other", form({ stage: "won" }));
    expect(state).toEqual({ status: "error", message: "That lead was not found." });
    expect(calls.moved).toBeUndefined();
  });

  it("explains a lead that is gone", async () => {
    const api = fake({ moveError: new ApiError("not_found", "Not found.", 404) }).api;
    expect(await handleMoveLead(api, BUSINESS, LEAD, form({ stage: "won" }))).toEqual({
      status: "error",
      message: "That lead was not found. It may have been removed.",
    });
  });

  it("explains an API outage", async () => {
    const api = fake({ moveError: new ApiError("unreachable", "x") }).api;
    expect(await handleMoveLead(api, BUSINESS, LEAD, form({ stage: "won" }))).toMatchObject({
      status: "error",
      message: expect.stringContaining("unavailable"),
    });
  });
});

describe("labels", () => {
  it("knows the stages", () => {
    expect(LEAD_STAGES.every(isStage)).toBe(true);
    expect(isStage("archived")).toBe(false);
    expect(isStage(3)).toBe(false);
  });

  it("counts leads", () => {
    expect(countLabel(0)).toBe("0 leads");
    expect(countLabel(1)).toBe("1 lead");
    expect(countLabel(12)).toBe("12 leads");
  });

  it("only notes a column when it is capped", () => {
    expect(moreNote(3, 3)).toBeNull();
    expect(moreNote(0, 0)).toBeNull();
    expect(moreNote(20, 57)).toBe("Showing the 20 most recent of 57.");
  });
});
