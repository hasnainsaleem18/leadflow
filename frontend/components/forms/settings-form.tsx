"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { FormSettingsState } from "@/lib/forms/service";

type Action = (prev: FormSettingsState, data: FormData) => Promise<FormSettingsState>;

const IDLE: FormSettingsState = { status: "idle" };

export function SettingsForm({
  action,
  heading,
  enabled,
}: {
  action: Action;
  heading: string;
  enabled: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, IDLE);
  const failed = state.status === "error" ? state : null;

  return (
    <form action={formAction} className="grid gap-4" noValidate>
      <div className="grid gap-2">
        <Label htmlFor="heading">Heading visitors see</Label>
        <Input
          id="heading"
          name="heading"
          defaultValue={failed?.heading ?? heading}
          aria-invalid={failed ? true : undefined}
          aria-describedby={failed ? "settings-error" : undefined}
          required
        />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="enabled" defaultChecked={failed?.enabled ?? enabled} />
        Form is switched on
      </label>
      {failed && (
        <p id="settings-error" role="alert" className="text-sm text-destructive">
          {failed.message}
        </p>
      )}
      {state.status === "saved" && (
        <p role="status" className="text-sm">
          Saved.
        </p>
      )}
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}
