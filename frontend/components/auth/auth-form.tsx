"use client";

import Link from "next/link";
import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { FormState } from "@/lib/auth/service";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/auth/validation";

type Action = (prev: FormState, data: FormData) => Promise<FormState>;

interface Props {
  mode: "sign-in" | "sign-up";
  action: Action;
  next?: string;
  configured: boolean;
}

const IDLE: FormState = { status: "idle" };

export function AuthForm({ mode, action, next, configured }: Props) {
  const [state, formAction, pending] = useActionState(action, IDLE);
  const signUp = mode === "sign-up";
  const fields = state.status === "error" ? (state.fields ?? {}) : {};
  const email = state.status === "error" ? (state.email ?? "") : "";

  if (state.status === "check_email") {
    return (
      <Card className="w-full">
        <CardHeader>
          <CardTitle>
            <h1>Check your email</h1>
          </CardTitle>
          <CardDescription>
            If {state.email} can be used to create an account, we have sent a confirmation link.
            Open it, then sign in.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild variant="outline">
            <Link href="/sign-in">Go to sign in</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="w-full">
      <CardHeader>
        <CardTitle>
          <h1>{signUp ? "Create your account" : "Sign in"}</h1>
        </CardTitle>
        <CardDescription>
          {signUp ? "Start capturing and following up leads." : "Welcome back to LeadFlow."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!configured && (
          <p role="alert" className="mb-4 rounded-md border p-3 text-sm">
            Sign-in is not set up on this server yet. See the README for the Supabase settings.
          </p>
        )}
        <form action={formAction} className="grid gap-4" noValidate>
          {next && <input type="hidden" name="next" value={next} />}
          <div className="grid gap-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              defaultValue={email}
              aria-invalid={fields.email ? true : undefined}
              aria-describedby={fields.email ? "email-error" : undefined}
              required
            />
            {fields.email && (
              <p id="email-error" className="text-sm text-destructive">
                {fields.email}
              </p>
            )}
          </div>
          <div className="grid gap-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete={signUp ? "new-password" : "current-password"}
              minLength={signUp ? PASSWORD_MIN : undefined}
              maxLength={PASSWORD_MAX}
              aria-invalid={fields.password ? true : undefined}
              aria-describedby={fields.password ? "password-error" : undefined}
              required
            />
            {fields.password && (
              <p id="password-error" className="text-sm text-destructive">
                {fields.password}
              </p>
            )}
          </div>
          {signUp && (
            <div className="grid gap-2">
              <Label htmlFor="confirm">Confirm password</Label>
              <Input
                id="confirm"
                name="confirm"
                type="password"
                autoComplete="new-password"
                maxLength={PASSWORD_MAX}
                aria-invalid={fields.confirm ? true : undefined}
                aria-describedby={fields.confirm ? "confirm-error" : undefined}
                required
              />
              {fields.confirm && (
                <p id="confirm-error" className="text-sm text-destructive">
                  {fields.confirm}
                </p>
              )}
            </div>
          )}
          {state.status === "error" && state.message && (
            <p role="alert" className="text-sm text-destructive">
              {state.message}
            </p>
          )}
          <Button type="submit" disabled={pending}>
            {pending ? "Please wait…" : signUp ? "Create account" : "Sign in"}
          </Button>
        </form>
        <p className="mt-4 text-sm text-muted-foreground">
          {signUp ? "Already have an account? " : "New to LeadFlow? "}
          <Link className="underline" href={signUp ? "/sign-in" : "/sign-up"}>
            {signUp ? "Sign in" : "Create an account"}
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}
