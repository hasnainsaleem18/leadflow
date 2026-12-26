import { createServerClient } from "@supabase/ssr";
import type { AuthError } from "@supabase/supabase-js";
import { cookies } from "next/headers";

import type { AuthClient, AuthResult } from "@/lib/auth/service";
import { getSupabaseConfig } from "@/lib/supabase/config";

function failure(error: AuthError): AuthResult {
  if (error.status === 429 || error.code === "over_request_rate_limit") {
    return { ok: false, kind: "rate_limited" };
  }
  if (error.code === "weak_password") return { ok: false, kind: "weak_password" };
  if (error.status !== undefined && error.status >= 500) return { ok: false, kind: "unavailable" };
  if (error.status === undefined || error.status === 0) return { ok: false, kind: "unavailable" };
  return { ok: false, kind: "invalid_credentials" };
}

/** A Supabase client bound to this request's cookies. Null when Supabase is not configured. */
export async function createSupabase() {
  const config = getSupabaseConfig();
  if (!config) return null;
  const store = await cookies();
  return createServerClient(config.url, config.anonKey, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (items) => {
        try {
          for (const { name, value, options } of items) store.set(name, value, options);
        } catch {
          // Called from a Server Component, where cookies are read-only; the proxy refreshes them.
        }
      },
    },
  });
}

export interface SignedInUser {
  /** Used only to label a person's own actions as "You"; it is not a credential. */
  id: string;
  email: string | null;
  /** Sent to the LeadFlow API, which verifies it itself. Never pass it to the browser or logs. */
  accessToken: string;
}

export async function getSignedInUser(): Promise<SignedInUser | null> {
  const supabase = await createSupabase();
  if (!supabase) return null;
  // getUser() validates the token with Supabase; getSession() alone would trust the cookie.
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  const { data: stored } = await supabase.auth.getSession();
  if (!stored.session) return null;
  return { id: data.user.id, email: data.user.email ?? null, accessToken: stored.session.access_token };
}

export async function createAuthClient(): Promise<AuthClient | null> {
  const supabase = await createSupabase();
  if (!supabase) return null;
  return {
    async signUp(email, password) {
      try {
        const { data, error } = await supabase.auth.signUp({ email, password });
        return error ? failure(error) : { ok: true, hasSession: data.session !== null };
      } catch {
        return { ok: false, kind: "unavailable" };
      }
    },
    async signIn(email, password) {
      try {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        return error ? failure(error) : { ok: true, hasSession: true };
      } catch {
        return { ok: false, kind: "unavailable" };
      }
    },
    async signOut() {
      try {
        const { error } = await supabase.auth.signOut();
        return { ok: !error };
      } catch {
        return { ok: false };
      }
    },
  };
}
