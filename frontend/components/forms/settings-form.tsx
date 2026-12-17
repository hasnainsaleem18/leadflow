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
  consentText,
}: {
  action: Action;
  heading: string;
  enabled: boolean;
  consentText: string | null;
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
      <div className="grid gap-2">
        <Label htmlFor="consent">Consent statement (optional)</Label>
        <Input
          id="consent"
          name="consent"
          defaultValue={failed?.consent ?? consentText ?? ""}
          placeholder="I agree to be contacted about my enquiry."
          aria-describedby="consent-help"
        />
        <p id="consent-help" className="text-sm text-muted-foreground">
          Visitors must agree to this to send the form, and each lead keeps the wording they agreed
          to. Leave it empty to ask for nothing.
        </p>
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
