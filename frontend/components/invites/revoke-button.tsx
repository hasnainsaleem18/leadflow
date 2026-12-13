"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import type { RevokeState } from "@/lib/invites/service";

const IDLE: RevokeState = { status: "idle" };

export function RevokeButton({
  action,
  email,
}: {
  action: () => Promise<RevokeState>;
  email: string;
}) {
  const [state, formAction, pending] = useActionState(action, IDLE);
  return (
    <form action={formAction} className="grid justify-items-end gap-1">
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        Revoke<span className="sr-only"> the invite for {email}</span>
      </Button>
      {state.status === "error" && (
        <p role="alert" className="text-sm text-destructive">
          {state.message}
        </p>
      )}
    </form>
  );
}
