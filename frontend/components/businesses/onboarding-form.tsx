"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { OnboardingState } from "@/lib/businesses/service";

type Action = (prev: OnboardingState, data: FormData) => Promise<OnboardingState>;

const IDLE: OnboardingState = { status: "idle" };

export function OnboardingForm({ action }: { action: Action }) {
  const [state, formAction, pending] = useActionState(action, IDLE);
  const failed = state.status === "error" ? state : null;

  return (
    <form action={formAction} className="grid gap-4" noValidate>
      <div className="grid gap-2">
        <Label htmlFor="name">Business name</Label>
        {/* No maxLength: the browser counts emoji as two characters; the server check is exact. */}
        <Input
          id="name"
          name="name"
          autoComplete="organization"
          defaultValue={failed?.name ?? ""}
          aria-invalid={failed?.nameError ? true : undefined}
          aria-describedby={failed?.nameError ? "name-error" : undefined}
          required
        />
        {failed?.nameError && (
          <p id="name-error" className="text-sm text-destructive">
            {failed.nameError}
          </p>
        )}
      </div>
      {failed?.message && (
        <p role="alert" className="text-sm text-destructive">
          {failed.message}
        </p>
      )}
      <Button type="submit" disabled={pending}>
        {pending ? "Creating…" : "Create business"}
      </Button>
    </form>
  );
}
