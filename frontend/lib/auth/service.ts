/**
 * Sign-up, sign-in and sign-out logic, separate from Next.js and from Supabase's SDK so it can be
 * tested with a fake. The real client is adapted to `AuthClient` in lib/supabase/server.ts.
 */
import {
  normaliseEmail,
  validateSignIn,
  validateSignUp,
  type FieldErrors,
} from "@/lib/auth/validation";

export interface AuthClient {
  signUp(email: string, password: string): Promise<AuthResult>;
  signIn(email: string, password: string): Promise<AuthResult>;
  signOut(): Promise<{ ok: boolean }>;
}

export type AuthResult =
  | { ok: true; hasSession: boolean }
  | { ok: false; kind: "invalid_credentials" | "rate_limited" | "weak_password" | "unavailable" };

export type FormState =
  | { status: "idle" }
  | { status: "error"; message?: string; fields?: FieldErrors; email?: string }
  | { status: "check_email"; email: string }
  | { status: "signed_in" };

const MESSAGES = {
  invalid_credentials: "Email or password is incorrect.",
  rate_limited: "Too many attempts. Wait a few minutes and try again.",
  weak_password: "That password was refused. Choose a longer, less common one.",
  unavailable: "Sign-in is unavailable right now. Try again shortly.",
} as const;

function field(data: FormData, name: string): string {
  const value = data.get(name);
  return typeof value === "string" ? value : "";
}

export async function handleSignUp(client: AuthClient, data: FormData): Promise<FormState> {
  const email = normaliseEmail(field(data, "email"));
  const password = field(data, "password");
  const fields = validateSignUp({ email, password, confirm: field(data, "confirm") });
  if (Object.keys(fields).length > 0) return { status: "error", fields, email };

  const result = await client.signUp(email, password);
  if (!result.ok) return { status: "error", message: MESSAGES[result.kind], email };
  // With email confirmation on, Supabase returns no session. It also answers the same way for an
  // address that is already registered, so the screen never reveals whether an account exists.
  return result.hasSession ? { status: "signed_in" } : { status: "check_email", email };
}

export async function handleSignIn(client: AuthClient, data: FormData): Promise<FormState> {
  const email = normaliseEmail(field(data, "email"));
  const password = field(data, "password");
  const fields = validateSignIn({ email, password });
  if (Object.keys(fields).length > 0) return { status: "error", fields, email };

  const result = await client.signIn(email, password);
  if (!result.ok) return { status: "error", message: MESSAGES[result.kind], email };
  return { status: "signed_in" };
}

export async function handleSignOut(client: AuthClient): Promise<void> {
  await client.signOut();
}
