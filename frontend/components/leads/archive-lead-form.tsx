"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import type { ArchiveState } from "@/lib/leads/edit";

const IDLE: ArchiveState = { status: "idle" };

export type ArchiveAction = (prev: ArchiveState, data: FormData) => Promise<ArchiveState>;

/** One button that archives an active lead or restores an archived one. Nothing is deleted. */
export function ArchiveLeadForm({
  archived,
  leadName,
  action,
}: {
  archived: boolean;
  leadName: string;
  action: ArchiveAction;
}) {
  const [state, formAction, pending] = useActionState<ArchiveState, FormData>(action, IDLE);
  return (
    <form action={formAction} className="grid gap-2">
      <p className="text-xs text-muted-foreground">
        {archived
          ? "Restoring puts the lead back in the list and on the board."
          : "Archiving hides the lead from the list and the board. Its notes and history are kept, and you can restore it."}
      </p>
      <div>
        <Button type="submit" size="sm" variant="outline" disabled={pending}>
          {pending ? (archived ? "Restoring" : "Archiving") : archived ? "Restore lead" : "Archive lead"}
          <span className="sr-only"> {leadName}</span>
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
