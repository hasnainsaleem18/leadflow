"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { AcceptState } from "@/lib/invites/service";

type Action = (prev: AcceptState, data: FormData) => Promise<AcceptState>;

const IDLE: AcceptState = { status: "idle" };

export function AcceptForm({ action }: { action: Action }) {
  const [state, formAction, pending] = useActionState(action, IDLE);
  const failed = state.status === "error" ? state : null;

  return (
    <form action={formAction} className="grid gap-4" noValidate>
      <div className="grid gap-2">
        <Label htmlFor="code">Invite code</Label>
        <Input
          id="code"
          name="code"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={failed ? true : undefined}
          aria-describedby={failed ? "code-error" : undefined}
          required
        />
        {failed && (
          <p id="code-error" role="alert" className="text-sm text-destructive">
            {failed.message}
          </p>
        )}
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? "Joining…" : "Join business"}
      </Button>
    </form>
  );
}
