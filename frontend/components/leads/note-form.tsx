"use client";

import { useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import { MAX_NOTE_LENGTH } from "@/lib/api";
import type { NoteState } from "@/lib/leads/notes";

const IDLE: NoteState = { status: "idle" };

export type NoteAction = (prev: NoteState, data: FormData) => Promise<NoteState>;

/** Adds a note. The text stays in the box when saving fails, so nothing typed is lost. */
export function AddNoteForm({ action, leadName }: { action: NoteAction; leadName: string }) {
  const [text, setText] = useState("");
  const [state, formAction, pending] = useActionState<NoteState, FormData>(async (prev, data) => {
    const next = await action(prev, data);
    if (next.status === "done") setText("");
    return next;
  }, IDLE);
  const over = text.trim().length > MAX_NOTE_LENGTH;
  return (
    <form action={formAction} className="grid gap-2">
      <label htmlFor="new-note" className="text-sm font-medium">
        Add a note about {leadName}
      </label>
      <textarea
        id="new-note"
        name="body"
        rows={3}
        value={text}
        onChange={(event) => setText(event.target.value)}
        disabled={pending}
        aria-describedby="new-note-help"
        aria-invalid={over || state.status === "error"}
        className="min-h-20 w-full rounded-md border bg-background p-2 text-sm"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id="new-note-help" className={`text-xs ${over ? "text-destructive" : "text-muted-foreground"}`}>
          {text.trim().length} / {MAX_NOTE_LENGTH} characters. Plain text; your team can see who wrote it.
        </p>
        <Button type="submit" size="sm" disabled={pending || text.trim().length === 0 || over}>
          {pending ? "Saving" : "Add note"}
        </Button>
      </div>
      {state.status === "error" && (
        <p role="alert" className="text-sm text-destructive">
          {state.message}
        </p>
      )}
    </form>
  );
}
