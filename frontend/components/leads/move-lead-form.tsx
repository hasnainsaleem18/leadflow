"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { LEAD_STAGES, type LeadStage } from "@/lib/api";
import { stageLabel } from "@/lib/leads/service";
import type { MoveState } from "@/lib/leads/board";

const IDLE: MoveState = { status: "idle" };

/** A plain select and button, so moving a lead works from the keyboard and without drag and drop. */
export function MoveLeadForm({
  action,
  leadId,
  leadName,
  current,
}: {
  action: (prev: MoveState, data: FormData) => Promise<MoveState>;
  leadId: string;
  leadName: string;
  current: LeadStage;
}) {
  const [state, formAction, pending] = useActionState(action, IDLE);
  return (
    <form action={formAction} className="grid gap-1">
      <div className="flex items-center gap-1">
        <label className="sr-only" htmlFor={`stage-${leadId}`}>
          Move {leadName} to
        </label>
        <select
          id={`stage-${leadId}`}
          name="stage"
          defaultValue={current}
          disabled={pending}
          className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs"
        >
          {LEAD_STAGES.map((stage) => (
            <option key={stage} value={stage}>
              {stageLabel(stage)}
            </option>
          ))}
        </select>
        <Button type="submit" size="sm" variant="outline" disabled={pending} className="h-8 px-2 text-xs">
          {pending ? "Moving" : "Move"}
          <span className="sr-only"> {leadName}</span>
        </Button>
      </div>
      {state.status === "error" && (
        <p role="alert" className="text-xs text-destructive">
          {state.message}
        </p>
      )}
    </form>
  );
}
