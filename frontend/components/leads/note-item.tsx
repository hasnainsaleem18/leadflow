"use client";

import { useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import { MAX_NOTE_LENGTH, type Note } from "@/lib/api";
import type { NoteState } from "@/lib/leads/notes";

const IDLE: NoteState = { status: "idle" };

export type NoteItemAction = (noteId: string, prev: NoteState, data: FormData) => Promise<NoteState>;

/**
 * One note in the timeline. The text is plain text: React escapes it and CSS keeps its line
 * breaks, so a teammate (or a pasted web page) cannot put markup or a link in front of the team.
 */
export function NoteItem({
  note,
  edit,
  remove,
}: {
  note: Note;
  /** Present only when the signed-in user wrote the note. */
  edit: NoteItemAction | null;
  /** Present only when the signed-in user wrote the note or owns the business. */
  remove: NoteItemAction | null;
}) {
  const [mode, setMode] = useState<"view" | "edit" | "confirm">("view");
  const [text, setText] = useState(note.body);
  const [editState, editAction, editing] = useActionState<NoteState, FormData>(async (prev, data) => {
    const next = await (edit as NoteItemAction)(note.id, prev, data);
    if (next.status === "done") setMode("view");
    return next;
  }, IDLE);
  const [removeState, removeAction, removing] = useActionState<NoteState, FormData>(
    (prev, data) => (remove as NoteItemAction)(note.id, prev, data),
    IDLE,
  );

  if (mode === "edit" && edit) {
    const over = text.trim().length > MAX_NOTE_LENGTH;
    return (
      <form action={editAction} className="grid gap-2">
        <label htmlFor={`edit-${note.id}`} className="sr-only">
          Edit note
        </label>
        <textarea
          id={`edit-${note.id}`}
          name="body"
          rows={4}
          value={text}
          onChange={(event) => setText(event.target.value)}
          disabled={editing}
          aria-invalid={over || editState.status === "error"}
          className="w-full rounded-md border bg-background p-2 text-sm"
        />
        <div className="flex gap-2">
          <Button type="submit" size="sm" disabled={editing || over || text.trim().length === 0}>
            {editing ? "Saving" : "Save"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={editing}
            onClick={() => {
              setText(note.body);
              setMode("view");
            }}
          >
            Cancel
          </Button>
        </div>
        {editState.status === "error" && (
          <p role="alert" className="text-sm text-destructive">
            {editState.message}
          </p>
        )}
      </form>
    );
  }

  return (
    <div className="grid gap-1">
      <p className="whitespace-pre-wrap break-words text-sm">{note.body}</p>
      {(edit || remove) && (
        <div className="flex flex-wrap items-center gap-2">
          {mode === "confirm" && remove ? (
            <form action={removeAction} className="flex flex-wrap items-center gap-2">
              <span className="text-xs">Delete this note for everyone?</span>
              <Button type="submit" size="sm" variant="default" className="h-7 px-2 text-xs" disabled={removing}>
                {removing ? "Deleting" : "Yes, delete"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                disabled={removing}
                onClick={() => setMode("view")}
              >
                Keep it
              </Button>
            </form>
          ) : (
            <>
              {edit && (
                <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setMode("edit")}>
                  Edit<span className="sr-only"> note</span>
                </Button>
              )}
              {remove && (
                <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setMode("confirm")}>
                  Delete<span className="sr-only"> note</span>
                </Button>
              )}
            </>
          )}
        </div>
      )}
      {removeState.status === "error" && (
        <p role="alert" className="text-xs text-destructive">
          {removeState.message}
        </p>
      )}
    </div>
  );
}
