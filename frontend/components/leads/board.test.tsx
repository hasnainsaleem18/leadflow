import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { LEAD_STAGES, type Board, type Lead, type LeadStage } from "@/lib/api";

import { BoardView } from "./board";

function lead(overrides: Partial<Lead> = {}): Lead {
  return {
    id: "0b5e2c1a-3d4f-4a6b-8c7d-9e0f1a2b3c4d",
    name: "Sam Rivera",
    email: "sam@example.com",
    phone: "+44 1234 567890",
    company: "Acme",
    message: "secret message text",
    source: "form",
    duplicateOf: null,
    consentedAt: null,
    stage: "new",
    stageChangedAt: "2026-12-03T10:00:00Z",
    updatedAt: "2026-12-03T10:00:00Z",
    archivedAt: null,
    createdAt: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

function board(byStage: Partial<Record<LeadStage, { items: Lead[]; total?: number }>>): Board {
  return {
    columns: LEAD_STAGES.map((stage) => {
      const entry = byStage[stage] ?? { items: [] };
      const total = entry.total ?? entry.items.length;
      return { stage, total, items: entry.items, hasMore: total > entry.items.length };
    }),
  };
}

const move = async () => ({ status: "idle" as const });
const render = (b: Board) => renderToStaticMarkup(<BoardView businessId="7b0c1c7e-6a52-4f55-9a3f-1f2a3b4c5d6e" board={b} move={move} />);

describe("BoardView", () => {
  it("shows all six columns in pipeline order, even when empty", () => {
    const html = render(board({}));
    const positions = ["New", "Contacted", "Qualified", "Proposal sent", "Won", "Lost"].map((label) =>
      html.indexOf(`>${label}</`),
    );
    expect(positions.every((p) => p > 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(html.match(/Nothing here/g)).toHaveLength(6);
  });

  it("puts each lead in its column with the true total", () => {
    const html = render(board({ contacted: { items: [lead({ stage: "contacted" })], total: 1 } }));
    expect(html).toContain("Sam Rivera");
    expect(html).toContain("1 lead");
    expect(html).toContain("0 leads");
    expect(html).toContain("3 Dec 2026");
  });

  it("says when a column is capped", () => {
    const html = render(board({ new: { items: [lead()], total: 57 } }));
    expect(html).toContain("57 leads");
    expect(html).toContain("Showing the 1 most recent of 57.");
  });

  it("offers every stage on the move control, with the current one selected", () => {
    const html = render(board({ won: { items: [lead({ stage: "won" })] } }));
    for (const label of ["New", "Contacted", "Qualified", "Proposal sent", "Won", "Lost"]) {
      expect(html).toContain(`>${label}</option>`);
    }
    expect(html).toMatch(/<option value="won" selected/);
    expect(html).toContain("Move");
  });

  it("labels the control for assistive technology", () => {
    const html = render(board({ new: { items: [lead()] } }));
    expect(html).toContain("Move Sam Rivera to");
  });

  it("escapes hostile lead text and makes no links from it", () => {
    const html = render(
      board({
        new: {
          items: [lead({ name: '<img src=x onerror="alert(1)">', company: "<script>alert(7)</script>" })],
        },
      }),
    );
    expect(html).not.toContain("<img");
    // (React adds a script of its own for form replay; only the lead's text matters here.)
    expect(html).not.toContain("<script>alert(7)");
    expect(html).toContain("&lt;script&gt;alert(7)");
    expect(html).toContain("&lt;img");
    expect(html).not.toContain("mailto:");
    expect(html).not.toContain("tel:");
  });

  it("does not put the enquiry message on a card", () => {
    expect(render(board({ new: { items: [lead()] } }))).not.toContain("secret message text");
  });

  it("marks repeat enquiries", () => {
    const html = render(board({ new: { items: [lead({ duplicateOf: "x" })] } }));
    expect(html).toContain("Repeat enquiry");
  });

  it("falls back to the phone number when there is no email", () => {
    const html = render(board({ new: { items: [lead({ email: null })] } }));
    expect(html).toContain("+44 1234 567890");
  });
});
