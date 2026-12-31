import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { Lead, Note, StageChange } from "@/lib/api";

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
  updatedAt: "2026-12-03T10:00:00Z",
  archivedAt: null,
  createdAt: "2026-12-01T10:00:00Z",
};
const history: StageChange[] = [
  { id: "2", leadId: lead.id, fromStage: "contacted", toStage: "qualified", changedBy: "me", changedAt: "2026-12-03T10:00:00Z" },
  { id: "1", leadId: lead.id, fromStage: "new", toStage: "contacted", changedBy: "other-user-id", changedAt: "2026-12-02T10:00:00Z" },
];
const idle = async () => ({ status: "idle" as const });
const note = (id: string, authorId: string | null, body: string, at: string, updatedAt = at): Note => ({
  id,
  leadId: lead.id,
  authorId,
  body,
  createdAt: at,
  updatedAt,
});
function render(
  l: Lead,
  h: StageChange[],
  options: { notes?: Note[]; notesTotal?: number; notesError?: string | null; role?: "owner" | "member" } = {},
) {
  const notes = options.notes ?? [];
  return renderToStaticMarkup(
    <LeadDetail
      lead={l}
      history={h}
      notes={notes}
      notesTotal={options.notesTotal ?? notes.length}
      notesError={options.notesError ?? null}
      currentUserId="me"
      role={options.role ?? "member"}
      move={idle}
      editLead={idle}
      archiveLead={idle}
      addNote={idle}
      editNote={idle}
      deleteNote={idle}
    />,
  );
}
const words = (html: string) => html.replace(/<!-- -->|<[^>]+>/g, " ").replace(/\s+/g, " ");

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
    const text = words(html);
    expect(text.indexOf("Contacted → Qualified")).toBeGreaterThan(-1);
    expect(text.indexOf("Contacted → Qualified")).toBeLessThan(text.indexOf("New → Contacted"));
    expect(text.indexOf("You ·")).toBeLessThan(text.indexOf("A teammate ·"));
    expect(html).not.toContain("other-user-id");
  });

  it("says so when the lead has never moved or left no message", () => {
    const html = render({ ...lead, message: null, consentedAt: null, email: null }, []);
    expect(html).toContain("Lead arrived");
    expect(words(html)).not.toContain("Moved from");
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

  it("merges notes and stage moves in one timeline, newest first, ending with the arrival", () => {
    const text = words(
      render(lead, history, {
        notes: [
          note("n2", "other", "Second note", "2026-12-04T10:00:00Z"),
          note("n1", "me", "First note", "2026-12-02T12:00:00Z"),
        ],
      }),
    );
    const order = ["Second note", "Contacted → Qualified", "First note", "New → Contacted", "Lead arrived"];
    const at = order.map((t) => text.indexOf(t));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it("offers the add form, and an empty-state when there are no notes", () => {
    const html = render(lead, []);
    expect(html).toContain("Add a note about Sam Rivera");
    expect(html).toContain("No notes yet");
    expect(html).toContain("<textarea");
  });

  it("offers Edit only on your own notes and Delete on yours, or on anyone's for an owner", () => {
    const notes = [note("n1", "me", "Mine", "2026-12-04T10:00:00Z"), note("n2", "other", "Theirs", "2026-12-04T11:00:00Z")];
    const asMember = words(render(lead, [], { notes }));
    expect(asMember.match(/Edit note/g)).toHaveLength(1);
    expect(asMember.match(/Delete note/g)).toHaveLength(1);
    const asOwner = words(render(lead, [], { notes, role: "owner" }));
    expect(asOwner.match(/Edit note/g)).toHaveLength(1);
    expect(asOwner.match(/Delete note/g)).toHaveLength(2);
  });

  it("labels authors without exposing ids and marks edited notes", () => {
    const html = render(lead, [], {
      notes: [
        note("n1", "someone-else-id", "Hi", "2026-12-04T10:00:00Z", "2026-12-04T10:30:00Z"),
        note("n2", null, "Old", "2026-12-03T10:00:00Z"),
      ],
    });
    const text = words(html);
    expect(text).toContain("A teammate added a note");
    expect(text).toContain("A former team member added a note");
    expect(text).toContain("edited");
    expect(html).not.toContain("someone-else-id");
  });

  it("says when only some notes are showing and when the notes failed to load", () => {
    const some = words(render(lead, [], { notes: [note("n", "me", "x", "2026-12-04T10:00:00Z")], notesTotal: 140 }));
    expect(some).toContain("Showing the 1 most recent of 140 notes");
    const failed = render(lead, history, { notesError: "The notes could not be loaded." });
    expect(failed).toContain('role="alert"');
    expect(failed).not.toContain("No notes yet");
    expect(failed).toContain("Sam Rivera");
  });

  it("shows note text as plain text with its line breaks, never as markup or a link", () => {
    const hostile = '<img src=x onerror=alert(1)>\n<a href="javascript:alert(1)">pay</a>';
    const html = render(lead, [], { notes: [note("n", "me", hostile, "2026-12-04T10:00:00Z")] });
    expect(html).not.toContain("<img");
    expect(html).not.toContain('href="javascript');
    expect(html).toContain("&lt;img");
    expect(html).toContain("whitespace-pre-wrap");
  });

  it("copes with a very long unbroken note by letting it wrap", () => {
    const html = render(lead, [], { notes: [note("n", "me", "w".repeat(5000), "2026-12-04T10:00:00Z")] });
    expect(html).toContain("break-words");
  });

  it("offers editing and archiving for an active lead", () => {
    const html = render(lead, history);
    expect(html).toContain("Edit details");
    expect(html).toContain("Archive lead");
    expect(html).not.toContain("Restore lead");
    expect(html).not.toContain("Archived on");
  });

  it("shows an archived lead as read-only, with a way back", () => {
    const html = render({ ...lead, archivedAt: "2026-12-31T09:30:00Z" }, history);
    const text = words(html);
    expect(text).toContain("Archived on 31 Dec 2026, 09:30 UTC");
    expect(text).toContain("cannot be edited until you restore it");
    expect(html).toContain("Restore lead");
    expect(html).not.toContain("Edit details");
    expect(html).not.toContain("Archive lead");
    expect(text).toContain("Hello need a quote"); // still readable
  });
});
