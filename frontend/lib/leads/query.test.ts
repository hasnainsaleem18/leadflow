import { describe, expect, it } from "vitest";

import {
  cleanDay,
  DEFAULT_QUERY,
  hasFilters,
  leadQueryString,
  parseLeadQuery,
  sortedBy,
  withArchivedView,
  withoutFilters,
  withPage,
  withPageSize,
  withSearch,
} from "./query";

describe("parseLeadQuery", () => {
  it("uses the defaults when nothing is given", () => {
    expect(parseLeadQuery({})).toEqual(DEFAULT_QUERY);
  });

  it("reads valid parameters", () => {
    expect(parseLeadQuery({ page: "3", size: "50", sort: "name", order: "asc" })).toEqual({
      page: 3,
      pageSize: 50,
      sort: "name",
      order: "asc",
    });
  });

  it.each([
    [{ page: "0" }],
    [{ page: "-2" }],
    [{ page: "1.5" }],
    [{ page: "abc" }],
    [{ page: "99999999" }],
    [{ page: "10001" }],
    [{ size: "7" }],
    [{ size: "500" }],
    [{ sort: "password" }],
    [{ sort: "name; drop table leads" }],
    [{ order: "sideways" }],
  ])("falls back to defaults for bad input %j", (params) => {
    expect(parseLeadQuery(params)).toEqual(DEFAULT_QUERY);
  });

  it("takes the first of a repeated parameter", () => {
    expect(parseLeadQuery({ page: ["2", "9"] }).page).toBe(2);
  });
});

describe("leadQueryString", () => {
  it("is empty for the default query", () => {
    expect(leadQueryString(DEFAULT_QUERY)).toBe("");
  });

  it("round-trips through parseLeadQuery", () => {
    const query = { page: 4, pageSize: 10 as const, sort: "company" as const, order: "asc" as const };
    const text = leadQueryString(query);
    expect(parseLeadQuery(Object.fromEntries(new URLSearchParams(text)))).toEqual(query);
  });
});

describe("sorting and paging", () => {
  it("flips the direction of the sorted column and returns to page 1", () => {
    const query = { ...DEFAULT_QUERY, sort: "name" as const, order: "asc" as const, page: 5 };
    expect(sortedBy(query, "name")).toMatchObject({ sort: "name", order: "desc", page: 1 });
  });

  it("starts a new column ascending, but dates newest first", () => {
    expect(sortedBy(DEFAULT_QUERY, "email")).toMatchObject({ sort: "email", order: "asc" });
    expect(sortedBy({ ...DEFAULT_QUERY, sort: "name" }, "created_at")).toMatchObject({
      sort: "created_at",
      order: "desc",
    });
  });

  it("never goes below page 1 and resets the page when the size changes", () => {
    expect(withPage(DEFAULT_QUERY, 0).page).toBe(1);
    expect(withPageSize({ ...DEFAULT_QUERY, page: 6 }, 50)).toMatchObject({ page: 1, pageSize: 50 });
  });
});

describe("search text", () => {
  it("is read, trimmed and kept in the address", () => {
    expect(parseLeadQuery({ q: "  acme bakery " }).q).toBe("acme bakery");
    expect(leadQueryString(parseLeadQuery({ q: "acme", page: "2" }))).toBe("?q=acme&page=2");
  });

  it("is absent when blank, so the default link stays clean", () => {
    expect(parseLeadQuery({ q: "   " })).toEqual(DEFAULT_QUERY);
    expect(leadQueryString(parseLeadQuery({ q: "" }))).toBe("");
  });

  it("is capped at 100 characters and control characters become spaces", () => {
    expect(parseLeadQuery({ q: "x".repeat(500) }).q).toHaveLength(100);
    expect(parseLeadQuery({ q: "a\u0000b\nc" }).q).toBe("a b c");
  });

  it("takes the first value when repeated", () => {
    expect(parseLeadQuery({ q: ["one", "two"] }).q).toBe("one");
  });

  it("round-trips awkward text through the address", () => {
    const q = "100% & more=1 #x";
    const back = parseLeadQuery(Object.fromEntries(new URLSearchParams(leadQueryString({ ...DEFAULT_QUERY, q }))));
    expect(back.q).toBe(q);
  });

  it("a new search goes back to page 1 and keeps sorting; clearing removes it", () => {
    const start = { ...DEFAULT_QUERY, page: 4, sort: "name" as const, order: "asc" as const };
    expect(withSearch(start, " bob ")).toEqual({ ...start, q: "bob", page: 1 });
    expect(withSearch({ ...start, q: "bob" }, "")).toEqual({ ...start, page: 1 });
  });

  it("keeps the search when sorting or changing page", () => {
    const query = { ...DEFAULT_QUERY, q: "bob" };
    expect(sortedBy(query, "name").q).toBe("bob");
    expect(withPage(query, 2).q).toBe("bob");
    expect(withPageSize(query, 50).q).toBe("bob");
  });
});

describe("filters", () => {
  it("are read from repeated parameters, once each and in pipeline order", () => {
    const query = parseLeadQuery({ stage: ["won", "new", "won"], source: ["api", "form"], from: "2026-12-01", to: "2026-12-31" });
    expect(query).toMatchObject({
      stages: ["new", "won"],
      sources: ["form", "api"],
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(hasFilters(query)).toBe(true);
    expect(hasFilters(DEFAULT_QUERY)).toBe(false);
  });

  it("accept one value given as plain text", () => {
    expect(parseLeadQuery({ stage: "lost" }).stages).toEqual(["lost"]);
  });

  it.each([
    [{ stage: "archived" }],
    [{ stage: ["", "NEW", "new'; drop table leads; --"] }],
    [{ source: "email" }],
    [{ from: "yesterday" }],
    [{ from: "2026-02-30" }],
    [{ to: "2026-13-01" }],
    [{ from: "2026-12-1" }],
    [{ to: "x".repeat(5000) }],
    [{ from: "2026-12-31", to: "2026-12-01" }], // backwards: both ignored
  ])("ignore bad input %j without failing", (params) => {
    expect(parseLeadQuery(params)).toEqual(DEFAULT_QUERY);
  });

  it("keep the good values when others are bad", () => {
    expect(parseLeadQuery({ stage: ["new", "bogus"], from: "nope" })).toEqual({
      ...DEFAULT_QUERY,
      stages: ["new"],
    });
  });

  it("cleanDay only accepts real days", () => {
    expect(cleanDay("2028-02-29")).toBe("2028-02-29");
    expect(cleanDay("2027-02-29")).toBeUndefined();
    expect(cleanDay(undefined)).toBeUndefined();
  });

  it("round-trip through the address bar with search, sorting and paging", () => {
    const query = {
      ...DEFAULT_QUERY,
      q: "acme",
      stages: ["new" as const, "lost" as const],
      sources: ["form" as const],
      from: "2026-12-01",
      to: "2026-12-20",
      sort: "name" as const,
      order: "asc" as const,
      page: 2,
    };
    const text = leadQueryString(query);
    expect(text).toBe("?q=acme&stage=new&stage=lost&source=form&from=2026-12-01&to=2026-12-20&page=2&sort=name&order=asc");
    expect(parseLeadQuery(Object.fromEntries(new URLSearchParams(text)))).not.toEqual(query); // Object.fromEntries drops repeats
    const params = new URLSearchParams(text);
    expect(parseLeadQuery({ stage: params.getAll("stage"), source: params.getAll("source"), q: "acme", from: "2026-12-01", to: "2026-12-20", page: "2", sort: "name", order: "asc" })).toEqual(query);
  });

  it("changing the search keeps the filters, and clearing the filters keeps the search", () => {
    const query = { ...DEFAULT_QUERY, q: "acme", stages: ["won" as const], page: 4 };
    expect(withSearch(query, "bob")).toMatchObject({ q: "bob", stages: ["won"], page: 1 });
    expect(withoutFilters(query)).toEqual({ ...DEFAULT_QUERY, q: "acme", page: 1 });
  });
});

describe("archived view", () => {
  it("is off by default and on for view=archived only", () => {
    expect(parseLeadQuery({}).archived).toBeUndefined();
    expect(parseLeadQuery({ view: "archived" }).archived).toBe("only");
    for (const view of ["", "Archived", "all", "only", "archived,x"]) {
      expect(parseLeadQuery({ view }).archived).toBeUndefined();
    }
    expect(parseLeadQuery({ view: ["archived", "other"] }).archived).toBe("only"); // the first one counts
  });

  it("is kept in the address and round-trips with search and sorting", () => {
    const query = { ...DEFAULT_QUERY, archived: "only" as const, q: "acme", sort: "name" as const, order: "asc" as const };
    const text = leadQueryString(query);
    expect(text).toContain("view=archived");
    expect(parseLeadQuery(Object.fromEntries(new URLSearchParams(text)))).toEqual(query);
    expect(leadQueryString(DEFAULT_QUERY)).toBe(""); // the default link stays clean
  });

  it("switching views keeps search and filters but restarts at page 1", () => {
    const query = { ...DEFAULT_QUERY, q: "acme", stages: ["new" as const], page: 4 };
    const archived = withArchivedView(query, true);
    expect(archived).toMatchObject({ archived: "only", q: "acme", stages: ["new"], page: 1 });
    const back = withArchivedView(archived, false);
    expect(back.archived).toBeUndefined();
    expect(back).toMatchObject({ q: "acme", page: 1 });
  });
});
