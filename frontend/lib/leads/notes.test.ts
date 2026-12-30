import { describe, expect, it } from "vitest";

import { ApiError, MAX_NOTE_LENGTH, type Note } from "@/lib/api";

import { checkNoteText, handleAddNote, handleDeleteNote, handleEditNote, type NotesApi } from "./notes";

const B = "7b0c1c7e-6a52-4f55-9a3f-1f2a3b4c5d6e";
const L = "0b5e2c1a-3d4f-4a6b-8c7d-9e0f1a2b3c4d";
const N = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const note: Note = { id: N, leadId: L, authorId: "u", body: "x", createdAt: "t", updatedAt: "t" };
const form = (body?: string) => {
  const data = new FormData();
  if (body !== undefined) data.set("body", body);
  return data;
};

function recording(error?: Error) {
  const sent: unknown[][] = [];
  const api: NotesApi = {
    add: async (...args) => (sent.push(["add", ...args]), error ? Promise.reject(error) : note),
    edit: async (...args) => (sent.push(["edit", ...args]), error ? Promise.reject(error) : note),
    remove: async (...args) => {
      sent.push(["remove", ...args]);
      if (error) throw error;
    },
  };
  return { api, sent };
}

describe("checkNoteText", () => {
  it("trims and normalises line endings but keeps line breaks and tabs", () => {
    expect(checkNoteText("  one\r\ntwo\rthree\tfour \n")).toEqual({ ok: true, body: "one\ntwo\nthree\tfour" });
  });

  it.each([["empty", ""], ["blank", " \n\t "], ["missing", null], ["a file", new Blob(["x"])]])(
    "refuses %s text",
    (_label, value) => {
      expect(checkNoteText(value).ok).toBe(false);
    },
  );

  it("allows exactly the maximum and refuses one more, counted after trimming", () => {
    expect(checkNoteText(`  ${"a".repeat(MAX_NOTE_LENGTH)}  `).ok).toBe(true);
    const long = checkNoteText("a".repeat(MAX_NOTE_LENGTH + 1));
    expect(long.ok).toBe(false);
    expect(!long.ok && long.message).toContain(String(MAX_NOTE_LENGTH + 1));
  });

  it("refuses control characters such as NUL and escape", () => {
    expect(checkNoteText("a\u0000b").ok).toBe(false);
    expect(checkNoteText("a\u001bb").ok).toBe(false);
    expect(checkNoteText("a\u0085b").ok).toBe(false);
  });

  it("keeps markup as the plain characters it is", () => {
    expect(checkNoteText("<b>hi</b> & 'bye'")).toEqual({ ok: true, body: "<b>hi</b> & 'bye'" });
  });
});

describe("handleAddNote", () => {
  it("sends the trimmed text for the right lead", async () => {
    const { api, sent } = recording();
    expect(await handleAddNote(api, B, L, form("  hello "))).toEqual({ status: "done" });
    expect(sent).toEqual([["add", B, L, "hello"]]);
  });

  it("does not call the API for bad text or bad ids", async () => {
    const { api, sent } = recording();
    expect((await handleAddNote(api, B, L, form(""))).status).toBe("error");
    expect((await handleAddNote(api, B, L, form())).status).toBe("error");
    expect((await handleAddNote(api, "../x", L, form("hi"))).status).toBe("error");
    expect((await handleAddNote(api, B, "nope", form("hi"))).status).toBe("error");
    expect(sent).toHaveLength(0);
  });

  it("explains a 404 and an unreachable API", async () => {
    const gone = await handleAddNote(recording(new ApiError("not_found", "x", 404)).api, B, L, form("hi"));
    expect(gone).toMatchObject({ status: "error", message: expect.stringMatching(/not found/i) });
    const down = await handleAddNote(recording(new ApiError("unreachable", "x")).api, B, L, form("hi"));
    expect(down.status).toBe("error");
  });
});

describe("handleEditNote", () => {
  it("edits one note", async () => {
    const { api, sent } = recording();
    expect(await handleEditNote(api, B, L, N, form("fixed"))).toEqual({ status: "done" });
    expect(sent).toEqual([["edit", B, L, N, "fixed"]]);
  });

  it("says plainly when the person may not edit it", async () => {
    const state = await handleEditNote(recording(new ApiError("forbidden", "x", 403)).api, B, L, N, form("hi"));
    expect(state).toMatchObject({ status: "error", message: expect.stringMatching(/permission/i) });
  });

  it("refuses a bad note id without a request", async () => {
    const { api, sent } = recording();
    expect((await handleEditNote(api, B, L, "../x", form("hi"))).status).toBe("error");
    expect(sent).toHaveLength(0);
  });
});

describe("handleDeleteNote", () => {
  it("deletes one note", async () => {
    const { api, sent } = recording();
    expect(await handleDeleteNote(api, B, L, N)).toEqual({ status: "done" });
    expect(sent).toEqual([["remove", B, L, N]]);
  });

  it("treats an already-deleted note as done", async () => {
    expect(await handleDeleteNote(recording(new ApiError("not_found", "x", 404)).api, B, L, N)).toEqual({
      status: "done",
    });
  });

  it("reports a 403 and refuses a bad id", async () => {
    const denied = await handleDeleteNote(recording(new ApiError("forbidden", "x", 403)).api, B, L, N);
    expect(denied.status).toBe("error");
    const { api, sent } = recording();
    expect((await handleDeleteNote(api, B, L, "x")).status).toBe("error");
    expect(sent).toHaveLength(0);
  });
});
