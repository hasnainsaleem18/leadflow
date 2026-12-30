import { describe, expect, it } from "vitest";

import type { Lead, Note, StageChange } from "@/lib/api";

import { authorLabel, buildTimeline, canDeleteNote, canEditNote, wasEdited } from "./timeline";

const lead = { id: "l1", createdAt: "2026-12-01T10:00:00Z" } as Lead;
const move = (id: string, at: string): StageChange => ({
  id,
  leadId: "l1",
  fromStage: "new",
  toStage: "contacted",
  changedBy: "u1",
  changedAt: at,
});
const note = (id: string, at: string, authorId: string | null = "u1", updatedAt = at): Note => ({
  id,
  leadId: "l1",
  authorId,
  body: id,
  createdAt: at,
  updatedAt,
});

describe("buildTimeline", () => {
  it("has just the arrival for a lead nobody has touched", () => {
    expect(buildTimeline(lead, [], []).map((e) => e.kind)).toEqual(["arrived"]);
  });

  it("merges moves and notes newest first, with the arrival last", () => {
    const entries = buildTimeline(
      lead,
      [move("m1", "2026-12-02T10:00:00Z"), move("m2", "2026-12-04T10:00:00Z")],
      [note("n1", "2026-12-03T10:00:00Z"), note("n2", "2026-12-05T10:00:00Z")],
    );
    expect(entries.map((e) => e.id)).toEqual(["n2", "m2", "n1", "m1", "arrived-l1"]);
  });

  it("orders ties the same way every time: note, then move, then arrival", () => {
    const at = lead.createdAt;
    const a = buildTimeline(lead, [move("m", at)], [note("n", at)]);
    const b = buildTimeline(lead, [move("m", at)], [note("n", at)]);
    expect(a.map((e) => e.kind)).toEqual(["note", "stage", "arrived"]);
    expect(b).toEqual(a);
  });

  it("keeps the API's order for notes written in the same instant", () => {
    const at = "2026-12-03T10:00:00Z";
    const entries = buildTimeline(lead, [], [note("newer", at), note("older", at)]);
    expect(entries.filter((e) => e.kind === "note").map((e) => e.id)).toEqual(["newer", "older"]);
  });

  it("does not crash on an unreadable time; it sinks to the bottom", () => {
    const entries = buildTimeline(lead, [], [note("bad", "not a date")]);
    expect(entries.at(-1)?.id).toBe("bad");
  });

  it("does not change its inputs", () => {
    const notes = [note("a", "2026-12-03T10:00:00Z"), note("b", "2026-12-04T10:00:00Z")];
    buildTimeline(lead, [], notes);
    expect(notes.map((n) => n.id)).toEqual(["a", "b"]);
  });
});

describe("authorLabel", () => {
  it("never exposes another account id", () => {
    expect(authorLabel("u1", "u1")).toBe("You");
    expect(authorLabel("secret-id", "u1")).toBe("A teammate");
    expect(authorLabel("secret-id", "u1")).not.toContain("secret");
    expect(authorLabel(null, "u1")).toBe("A former team member");
    expect(authorLabel("u1", null)).toBe("A teammate");
  });
});

describe("note permissions", () => {
  const mine = note("n", "2026-12-03T10:00:00Z", "u1");
  const theirs = note("n", "2026-12-03T10:00:00Z", "u2");
  const orphan = note("n", "2026-12-03T10:00:00Z", null);

  it("only the author edits, an owner does not", () => {
    expect(canEditNote(mine, "u1")).toBe(true);
    expect(canEditNote(theirs, "u1")).toBe(false);
    expect(canEditNote(orphan, "u1")).toBe(false);
    expect(canEditNote(orphan, null)).toBe(false);
  });

  it("the author or an owner deletes", () => {
    expect(canDeleteNote(mine, "u1", "member")).toBe(true);
    expect(canDeleteNote(theirs, "u1", "member")).toBe(false);
    expect(canDeleteNote(theirs, "u1", "owner")).toBe(true);
    expect(canDeleteNote(orphan, "u1", "owner")).toBe(true);
    expect(canDeleteNote(orphan, "u1", "member")).toBe(false);
  });
});

describe("wasEdited", () => {
  it("is true only when the text changed after it was written", () => {
    expect(wasEdited(note("n", "2026-12-03T10:00:00Z"))).toBe(false);
    expect(wasEdited(note("n", "2026-12-03T10:00:00Z", "u1", "2026-12-03T10:05:00Z"))).toBe(true);
  });
});
