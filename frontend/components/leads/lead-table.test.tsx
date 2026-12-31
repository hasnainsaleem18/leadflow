import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { Lead } from "@/lib/api";
import { DEFAULT_QUERY } from "@/lib/leads/query";

import { LeadTable } from "./lead-table";

const BUSINESS = "7b0c1c7e-6a52-4f55-9a3f-1f2a3b4c5d6e";

function lead(overrides: Partial<Lead> = {}): Lead {
  return {
    id: "l1",
    name: "Sam Rivera",
    email: "sam@example.com",
    phone: null,
    company: "Acme",
    message: null,
    source: "form",
    duplicateOf: null,
    consentedAt: null,
    stage: "new",
    stageChangedAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
    archivedAt: null,
    createdAt: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

const render = (leads: Lead[], query = DEFAULT_QUERY) =>
  renderToStaticMarkup(<LeadTable businessId={BUSINESS} leads={leads} query={query} />);

describe("LeadTable", () => {
  it("shows a lead's details with a dash for missing values", () => {
    const html = render([lead({ company: null })]);
    expect(html).toContain("Sam Rivera");
    expect(html).toContain("sam@example.com");
    expect(html).toContain("Capture form");
    expect(html).toContain("1 Dec 2026");
    expect(html).toContain(">-<");
  });

  it("escapes hostile lead text instead of rendering it", () => {
    const html = render([lead({ name: '<img src=x onerror="alert(1)">', company: "<script>x</script>" })]);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;img");
  });

  it("does not turn emails or phone numbers into links", () => {
    const html = render([lead({ phone: "+44 1234 567890" })]);
    expect(html).not.toContain("mailto:");
    expect(html).not.toContain("tel:");
  });

  it("shows each lead's pipeline stage as text", () => {
    const html = render([
      lead({ id: "a", stage: "new" }),
      lead({ id: "b", stage: "proposal" }),
      lead({ id: "c", stage: "won" }),
      lead({ id: "d", stage: "lost" }),
    ]);
    expect(html).toContain(">Stage<");
    for (const label of ["New", "Proposal sent", "Won", "Lost"]) expect(html).toContain(`>${label}<`);
  });

  it("marks repeat enquiries", () => {
    expect(render([lead({ duplicateOf: "l0" })])).toContain("Repeat enquiry");
    expect(render([lead()])).not.toContain("Repeat enquiry");
  });

  it("announces the sort and links each header to the opposite direction", () => {
    const html = render([lead()], { ...DEFAULT_QUERY, sort: "name", order: "asc" });
    expect(html).toContain('aria-sort="ascending"');
    expect(html).toContain(`href="/leads/${BUSINESS}?sort=name"`);
    expect(html).toContain(`/leads/${BUSINESS}?sort=company`);
  });
});
