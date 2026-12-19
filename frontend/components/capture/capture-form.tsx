"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getPublicForm, submitLead } from "@/lib/capture/client";
import { loadForm, submitForm, type CaptureApi, type LoadState } from "@/lib/capture/service";
import { readEntries, type Field } from "@/lib/capture/validation";
import { browserFrameEnv, startHeightReporting } from "@/lib/embed/frame";

const api: CaptureApi = { load: (key) => getPublicForm(key), submit: (key, lead) => submitLead(key, lead) };

type Phase =
  | { name: "loading" }
  | { name: "editing"; errors: Partial<Record<Field, string>>; error?: string }
  | { name: "sending" }
  | { name: "sent" };

export function CaptureForm({ publicKey }: { publicKey: string }) {
  const [loaded, setLoaded] = useState<LoadState | null>(null);
  const [phase, setPhase] = useState<Phase>({ name: "loading" });

  const load = useCallback(async () => {
    setPhase({ name: "loading" });
    setLoaded(await loadForm(api, publicKey));
    setPhase({ name: "editing", errors: {} });
  }, [publicKey]);

  useEffect(() => {
    // When another site embeds this page, tell it how tall the form is so its frame fits.
    const env = browserFrameEnv();
    if (env.framed) document.documentElement.dataset.framed = "true";
    return startHeightReporting(env);
  }, []);

  useEffect(() => {
    // Fetched in the browser so the API's per-address limits apply to each visitor.
    void load();
  }, [load]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loaded?.status !== "ready") return;
    const entries = readEntries(new FormData(event.currentTarget));
    setPhase({ name: "sending" });
    const result = await submitForm(api, publicKey, loaded.form, entries);
    if (result.status === "sent") return setPhase({ name: "sent" });
    if (result.status === "invalid") return setPhase({ name: "editing", errors: result.errors });
    if (result.reload) {
      await load();
      return setPhase({ name: "editing", errors: {}, error: result.message });
    }
    setPhase({ name: "editing", errors: {}, error: result.message });
  }

  if (phase.name === "loading" || loaded === null) {
    return (
      <Shell>
        <p role="status" className="text-sm text-muted-foreground">
          Loading…
        </p>
      </Shell>
    );
  }
  if (loaded.status === "unavailable") {
    return (
      <Shell title="Form not available">
        <p role="alert" className="text-sm">
          {loaded.message}
        </p>
      </Shell>
    );
  }

  const { form } = loaded;
  if (phase.name === "sent") {
    return (
      <Shell title="Thank you" business={form.businessName}>
        <p role="status" className="text-sm">
          Your message has been sent to {form.businessName}. They will be in touch.
        </p>
      </Shell>
    );
  }

  const errors = phase.name === "editing" ? phase.errors : {};
  const sending = phase.name === "sending";
  const describe = (field: Field) => (errors[field] ? `${field}-error` : undefined);

  return (
    <Shell title={form.heading} business={form.businessName}>
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        <TextField id="name" label="Your name" error={errors.name} required autoComplete="name" />
        <TextField id="email" label="Email" type="email" error={errors.email} autoComplete="email" />
        <TextField id="phone" label="Phone" type="tel" error={errors.phone} autoComplete="tel" />
        <TextField id="company" label="Company" error={errors.company} autoComplete="organization" />
        <div className="grid gap-2">
          <Label htmlFor="message">Message</Label>
          <textarea
            id="message"
            name="message"
            rows={5}
            maxLength={5000}
            aria-invalid={errors.message ? true : undefined}
            aria-describedby={describe("message")}
            className="min-h-24 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          />
          <FieldError id="message-error" text={errors.message} />
        </div>
        {/* Honeypot: off-screen, skipped by keyboards and screen readers. People never fill it. */}
        <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
          <label>
            Leave this empty
            <input type="text" name="website" tabIndex={-1} autoComplete="off" />
          </label>
        </div>
        {form.consent && (
          <div className="grid gap-1">
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                name="consent"
                className="mt-1"
                aria-invalid={errors.consent ? true : undefined}
                aria-describedby={describe("consent")}
              />
              <span className="break-words">{form.consent.text}</span>
            </label>
            <FieldError id="consent-error" text={errors.consent} />
          </div>
        )}
        {phase.name === "editing" && phase.error && (
          <p role="alert" className="text-sm text-destructive">
            {phase.error}
          </p>
        )}
        <Button type="submit" disabled={sending}>
          {sending ? "Sending…" : "Send"}
        </Button>
      </form>
    </Shell>
  );
}

function Shell({
  title,
  business,
  children,
}: {
  title?: string;
  business?: string;
  children: React.ReactNode;
}) {
  return (
    <main className="relative mx-auto flex min-h-screen max-w-md items-center p-4">
      <Card className="w-full">
        {title && (
          <CardHeader>
            <CardTitle>
              <h1 className="break-words">{title}</h1>
            </CardTitle>
            {business && <CardDescription className="break-words">{business}</CardDescription>}
          </CardHeader>
        )}
        <CardContent className={title ? undefined : "pt-6"}>{children}</CardContent>
      </Card>
    </main>
  );
}

function FieldError({ id, text }: { id: string; text?: string }) {
  if (!text) return null;
  return (
    <p id={id} role="alert" className="text-sm text-destructive">
      {text}
    </p>
  );
}

function TextField({
  id,
  label,
  error,
  type = "text",
  required,
  autoComplete,
}: {
  id: Exclude<Field, "message" | "consent">;
  label: string;
  error?: string;
  type?: string;
  required?: boolean;
  autoComplete?: string;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        name={id}
        type={type}
        required={required}
        autoComplete={autoComplete}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      <FieldError id={`${id}-error`} text={error} />
    </div>
  );
}
