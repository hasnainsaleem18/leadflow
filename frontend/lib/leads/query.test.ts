import { describe, expect, it } from "vitest";

import { DEFAULT_QUERY, leadQueryString, parseLeadQuery, sortedBy, withPage, withPageSize } from "./query";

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
