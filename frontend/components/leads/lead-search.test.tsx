import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DEFAULT_QUERY } from "@/lib/leads/query";

import { LeadSearch } from "./lead-search";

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
});
