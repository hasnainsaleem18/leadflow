"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import type { FormSettingsState } from "@/lib/forms/service";

type Action = (prev: FormSettingsState, data: FormData) => Promise<FormSettingsState>;

const IDLE: FormSettingsState = { status: "idle" };

export function RotateKeyForm({ action }: { action: Action }) {
  const [state, formAction, pending] = useActionState(action, IDLE);
  return (
    <form action={formAction} className="grid gap-2">
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="confirm" className="mt-1" />
        Anything using the old key will stop working.
      </label>
      {state.status === "error" && (
        <p role="alert" className="text-sm text-destructive">
          {state.message}
        </p>
      )}
      {state.status === "saved" && (
        <p role="status" className="text-sm">
          New key created.
        </p>
      )}
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? "Creating…" : "Create a new key"}
      </Button>
    </form>
  );
}
