import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { Lead, StageChange } from "@/lib/api";

import { LeadDetail } from "./lead-detail";

const lead: Lead = {
  id: "0b5e2c1a-3d4f-4a6b-8c7d-9e0f1a2b3c4d",
  name: "Sam Rivera",
  email: "sam@example.com",
  phone: "+44 1234 567890",
  company: "Acme",
  message: "Hello\nneed a quote",
  source: "form",
  duplicateOf: null,
  consentedAt: "2026-12-01T10:00:00Z",
  stage: "qualified",
  stageChangedAt: "2026-12-03T10:00:00Z",
  createdAt: "2026-12-01T10:00:00Z",
};
const history: StageChange[] = [
  { id: "2", leadId: lead.id, fromStage: "contacted", toStage: "qualified", changedBy: "me", changedAt: "2026-12-03T10:00:00Z" },
  { id: "1", leadId: lead.id, fromStage: "new", toStage: "contacted", changedBy: "other-user-id", changedAt: "2026-12-02T10:00:00Z" },
];
const move = async () => ({ status: "idle" as const });
const render = (l: Lead, h: StageChange[]) =>
  renderToStaticMarkup(<LeadDetail lead={l} history={h} currentUserId="me" move={move} />);

describe("LeadDetail", () => {
  it("shows every field, the stage and the consent record", () => {
    const html = render(lead, history);
    for (const text of ["Sam Rivera", "sam@example.com", "+44 1234 567890", "Acme", "Capture form", "Qualified"]) {
      expect(html).toContain(text);
    }
    expect(html).toContain("Agreed to the form");
    expect(html).toContain("3 Dec 2026, 10:00 UTC");
  });

  it("lists the history newest first, labelling people without exposing ids", () => {
    const html = render(lead, history);
    const text = html.replace(/<!-- -->|<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text.indexOf("Contacted → Qualified")).toBeGreaterThan(-1);
    expect(text.indexOf("Contacted → Qualified")).toBeLessThan(text.indexOf("New → Contacted"));
    expect(text.indexOf("You")).toBeLessThan(text.indexOf("A teammate"));
    expect(html).not.toContain("other-user-id");
  });

  it("says so when the lead has never moved or left no message", () => {
    const html = render({ ...lead, message: null, consentedAt: null, email: null }, []);
    expect(html).toContain("Not moved yet");
    expect(html).toContain("did not leave a message");
    expect(html).not.toContain("Agreed to the form");
  });

  it("marks a repeat enquiry", () => {
    expect(render({ ...lead, duplicateOf: "x" }, [])).toContain("Repeat enquiry");
  });

  it("renders lead text as plain text, never as markup or a link", () => {
    const hostile = '<img src=x onerror=alert(1)><a href="javascript:alert(1)">pay</a>';
    const html = render({ ...lead, name: hostile, message: hostile, company: hostile }, []);
    expect(html).not.toContain("<img");
    expect(html).not.toContain('href="javascript');
    expect(html).toContain("&lt;img");
    expect(html).not.toMatch(/mailto:|tel:/);
  });

  it("offers the stage menu preselected on the current stage", () => {
    const html = render(lead, []);
    expect(html).toMatch(/<option value="qualified" selected/);
  });
});
