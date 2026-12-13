"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { InviteState } from "@/lib/invites/service";

type Action = (prev: InviteState, data: FormData) => Promise<InviteState>;

const IDLE: InviteState = { status: "idle" };

export function InviteForm({ action }: { action: Action }) {
  const [state, formAction, pending] = useActionState(action, IDLE);
  const failed = state.status === "error" ? state : null;

  return (
    <div className="grid gap-4">
      <form action={formAction} className="grid gap-4" noValidate>
        <div className="grid gap-2">
          <Label htmlFor="email">Their email address</Label>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="off"
            defaultValue={failed?.email ?? ""}
            aria-invalid={failed?.emailError ? true : undefined}
            aria-describedby={failed?.emailError ? "email-error" : undefined}
            required
          />
          {failed?.emailError && (
            <p id="email-error" className="text-sm text-destructive">
              {failed.emailError}
            </p>
          )}
        </div>
        <div className="grid gap-2">
          <Label htmlFor="role">Role</Label>
          <select
            id="role"
            name="role"
            defaultValue="member"
            className="h-9 rounded-md border bg-transparent px-3 text-sm"
          >
            <option value="member">Member: works with leads</option>
            <option value="owner">Owner: also manages the business and its people</option>
          </select>
        </div>
        {failed?.message && (
          <p role="alert" className="text-sm text-destructive">
            {failed.message}
          </p>
        )}
        <Button type="submit" disabled={pending}>
          {pending ? "Creating…" : "Create invite code"}
        </Button>
      </form>
      {state.status === "created" && (
        <div role="status" className="grid gap-2 rounded-md border p-3 text-sm">
          <p>
            No email was sent. Give this code to {state.email} and ask them to sign in with that
            address, then open the <strong>/invite</strong> page. It is shown only once.
          </p>
          <code className="select-all break-all rounded bg-muted p-2">{state.code}</code>
        </div>
      )}
    </div>
  );
}
