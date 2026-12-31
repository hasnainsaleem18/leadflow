"use client";

import { useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import type { Lead } from "@/lib/api";
import type { EditField, EditState } from "@/lib/leads/edit";

const IDLE: EditState = { status: "idle" };

export type EditLeadAction = (prev: EditState, data: FormData) => Promise<EditState>;

const INPUT = "h-9 w-full rounded-md border bg-background px-2 text-sm";

function FieldRow({
  id,
  label,
  error,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {error && (
        <p id={`${id}-error`} className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Edits a lead's contact details. Everything typed stays in the boxes if saving fails. The details
 * are sent as plain text and shown as plain text; nothing here is ever treated as markup.
 */
export function EditLeadForm({
  lead,
  action,
  initiallyOpen = false,
}: {
  lead: Lead;
  action: EditLeadAction;
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const [state, formAction, pending] = useActionState<EditState, FormData>(async (prev, data) => {
    const next = await action(prev, data);
    if (next.status === "done") setOpen(false);
    return next;
  }, IDLE);
  const errors: Partial<Record<EditField, string>> = state.status === "error" ? (state.fields ?? {}) : {};
  const aria = (field: EditField) => ({
    "aria-invalid": errors[field] ? true : undefined,
    "aria-describedby": errors[field] ? `edit-${field}-error` : undefined,
  });

  if (!open) {
    return (
      <div>
        <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
          Edit details<span className="sr-only"> of {lead.name}</span>
        </Button>
      </div>
    );
  }
  return (
    <form action={formAction} className="grid gap-3" noValidate>
      <div className="grid gap-3 sm:grid-cols-2">
        <FieldRow id="edit-name" label="Name" error={errors.name}>
          <input id="edit-name" name="name" defaultValue={lead.name} required maxLength={400} disabled={pending} className={INPUT} {...aria("name")} />
        </FieldRow>
        <FieldRow id="edit-company" label="Company" error={errors.company}>
          <input id="edit-company" name="company" defaultValue={lead.company ?? ""} maxLength={400} disabled={pending} className={INPUT} {...aria("company")} />
        </FieldRow>
        <FieldRow id="edit-email" label="Email" error={errors.email}>
          <input id="edit-email" name="email" type="email" defaultValue={lead.email ?? ""} maxLength={400} disabled={pending} className={INPUT} {...aria("email")} />
        </FieldRow>
        <FieldRow id="edit-phone" label="Phone" error={errors.phone}>
          <input id="edit-phone" name="phone" type="tel" defaultValue={lead.phone ?? ""} maxLength={80} disabled={pending} className={INPUT} {...aria("phone")} />
        </FieldRow>
      </div>
      <FieldRow id="edit-message" label="Message" error={errors.message}>
        <textarea
          id="edit-message"
          name="message"
          rows={5}
          defaultValue={lead.message ?? ""}
          disabled={pending}
          className="w-full rounded-md border bg-background p-2 text-sm"
          {...aria("message")}
        />
      </FieldRow>
      <p className="text-xs text-muted-foreground">
        An email address or a phone number is needed. Changing the email does not re-check for repeat enquiries.
      </p>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Saving" : "Save changes"}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setOpen(false)}>
          Cancel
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
