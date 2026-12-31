import { describe, expect, it } from "vitest";

import { ApiError, LEAD_STAGES, type Business, type Lead, type LeadPage, type LeadQuery } from "@/lib/api";

import { DEFAULT_QUERY } from "./query";
import {
  formatDate,
  loadLeads,
  pageCount,
  rangeLabel,
  sourceLabel,
  stageLabel,
  stageTone,
  type LeadsApi,
} from "./service";

const BUSINESS = "7b0c1c7e-6a52-4f55-9a3f-1f2a3b4c5d6e";
const business: Business = { id: BUSINESS, name: "Acme", role: "member", createdAt: "x" };

function lead(n: number): Lead {
  return {
    id: `id-${n}`,
    name: `Lead ${n}`,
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
}

/** A fake API holding `total` leads, paging them the way the real one does. */
function fake(total: number, error?: Error) {
  const queries: LeadQuery[] = [];
  const api: LeadsApi = {
    business: async () => {
      if (error) throw error;
      return business;
    },
    list: async (_id, query) => {
      if (error) throw error;
      queries.push(query);
      const all = Array.from({ length: total }, (_, i) => lead(i + 1));
      const start = (query.page - 1) * query.pageSize;
      const items = all.slice(start, start + query.pageSize);
      return {
        items,
        page: query.page,
        pageSize: query.pageSize,
        total,
        hasMore: start + items.length < total,
      } satisfies LeadPage;
    },
  };
  return { api, queries };
}

describe("loadLeads", () => {
  it("returns the business, the page and the number of pages", async () => {
    const view = await loadLeads(fake(60).api, BUSINESS, DEFAULT_QUERY);
    expect(view).toMatchObject({ status: "ok", lastPage: 3, query: DEFAULT_QUERY });
    if (view.status === "ok") expect(view.leads.items).toHaveLength(25);
  });

  it("shows an empty business as one empty page", async () => {
    const view = await loadLeads(fake(0).api, BUSINESS, DEFAULT_QUERY);
    expect(view).toMatchObject({ status: "ok", lastPage: 1 });
  });

  it("moves a page past the end back to the last real page", async () => {
    const { api, queries } = fake(30);
    const view = await loadLeads(api, BUSINESS, { ...DEFAULT_QUERY, page: 9 });
    expect(view).toMatchObject({ status: "ok", query: { page: 2 } });
    if (view.status === "ok") expect(view.leads.items).toHaveLength(5);
    expect(queries.map((q) => q.page)).toEqual([9, 2]);
  });

  it("explains a business that is missing or not yours", async () => {
    const view = await loadLeads(fake(1, new ApiError("not_found", "x", 404)).api, BUSINESS, DEFAULT_QUERY);
    expect(view).toMatchObject({ status: "error" });
    expect((view as { message: string }).message).toContain("not found");
  });

  it("explains an unreachable API", async () => {
    const view = await loadLeads(fake(1, new ApiError("unreachable", "x")).api, BUSINESS, DEFAULT_QUERY);
    expect((view as { message: string }).message).toContain("unavailable");
  });

  it("lets programming errors through instead of hiding them", async () => {
    await expect(loadLeads(fake(1, new TypeError("bug")).api, BUSINESS, DEFAULT_QUERY)).rejects.toThrow("bug");
  });
});

describe("labels", () => {
  it("counts pages", () => {
    expect(pageCount(0, 25)).toBe(1);
    expect(pageCount(25, 25)).toBe(1);
    expect(pageCount(26, 25)).toBe(2);
  });

  it("describes the range on screen", () => {
    const page = (n: number, total: number): LeadPage => ({
      items: Array.from({ length: n }, (_, i) => lead(i)),
      page: 2,
      pageSize: 25,
      total,
      hasMore: false,
    });
    expect(rangeLabel(page(5, 30))).toBe("26-30 of 30");
    expect(rangeLabel({ ...page(0, 0), page: 1 })).toBe("No leads");
  });

  it("names sources and formats dates in UTC", () => {
    expect(sourceLabel("form")).toBe("Capture form");
    expect(formatDate("2026-12-31T23:30:00Z")).toBe("31 Dec 2026");
    expect(formatDate("not a date")).toBe("-");
  });

  it("labels every pipeline stage and highlights only won and lost", () => {
    expect(LEAD_STAGES.map(stageLabel)).toEqual([
      "New",
      "Contacted",
      "Qualified",
      "Proposal sent",
      "Won",
      "Lost",
    ]);
    expect(LEAD_STAGES.map(stageTone)).toEqual([
      "outline",
      "outline",
      "outline",
      "outline",
      "default",
      "destructive",
    ]);
  });
});
