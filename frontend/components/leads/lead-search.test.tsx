import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DEFAULT_QUERY } from "@/lib/leads/query";

import { activeFilterCount, LeadSearch } from "./lead-search";

const BUSINESS = "7b0c1c7e-6a52-4f55-9a3f-1f2a3b4c5d6e";
const render = (query = DEFAULT_QUERY) => renderToStaticMarkup(<LeadSearch businessId={BUSINESS} query={query} />);

describe("LeadSearch", () => {
  it("is a labelled GET form that works without scripts", () => {
    const html = render();
    expect(html).toContain('role="search"');
    expect(html).toContain(`action="/leads/${BUSINESS}"`);
    expect(html).toContain('method="get"');
    expect(html).toContain('for="lead-search"');
    expect(html).toContain('maxLength="100"');
    expect(html).not.toContain("Clear search");
  });

  it("shows the current search, offers to clear it, and keeps sorting and size", () => {
    const html = render({ ...DEFAULT_QUERY, q: "acme", sort: "name", order: "asc", pageSize: 50, page: 3 });
    expect(html).toContain('value="acme"');
    expect(html).toContain("Clear search");
    expect(html).toContain(`href="/leads/${BUSINESS}?size=50&amp;sort=name&amp;order=asc"`);
    expect(html).toMatch(/type="hidden" name="size" value="50"/);
    expect(html).toMatch(/type="hidden" name="sort" value="name"/);
    expect(html).not.toContain('name="page"'); // a new search starts on page 1
  });

  it("shows hostile text as plain text, never as markup", () => {
    const html = render({ ...DEFAULT_QUERY, q: '"><script>alert(1)</script>' });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("offers every stage and source as a labelled checkbox, closed when no filter is in use", () => {
    const html = render();
    expect(html).toContain("<details");
    expect(html).not.toMatch(/<details[^>]*open/);
    for (const stage of ["new", "contacted", "qualified", "proposal", "won", "lost"]) {
      expect(html).toContain(`name="stage" value="${stage}"`);
    }
    for (const source of ["manual", "form", "import", "api"]) {
      expect(html).toContain(`name="source" value="${source}"`);
    }
    expect(html).toContain('name="from"');
    expect(html).toContain('name="to"');
    expect(html).toContain("<legend");
    expect(html).not.toContain("Clear filters");
  });

  it("shows the filters in use, opens the panel and offers to clear them without losing the search", () => {
    const html = render({
      ...DEFAULT_QUERY,
      q: "acme",
      stages: ["won"],
      sources: ["form", "api"],
      from: "2026-12-01",
    });
    expect(html).toMatch(/<details[^>]*open/);
    expect(html).toMatch(/<input[^>]*checked[^>]*value="won"/);
    expect(html).toMatch(/<input[^>]*checked[^>]*value="api"/);
    expect(html).not.toMatch(/<input[^>]*checked[^>]*value="new"/);
    expect(html).toContain('value="2026-12-01"');
    expect(html).toContain("3 in use");
    expect(html).toContain(`href="/leads/${BUSINESS}?q=acme"`); // Clear filters
    expect(html).toContain(`href="/leads/${BUSINESS}?stage=won&amp;source=form&amp;source=api&amp;from=2026-12-01"`); // Clear search
  });

  it("counts a group of stages or sources once", () => {
    expect(activeFilterCount(DEFAULT_QUERY)).toBe(0);
    expect(activeFilterCount({ ...DEFAULT_QUERY, stages: ["new", "won"], sources: ["api"], to: "2026-12-31" })).toBe(3);
  });
});
