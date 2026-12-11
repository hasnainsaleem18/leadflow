"use server";

import { redirect } from "next/navigation";

import {
  handleSignIn,
  handleSignOut,
  handleSignUp,
  type FormState,
} from "@/lib/auth/service";
import { safeNextPath } from "@/lib/auth/validation";
import { createAuthClient } from "@/lib/supabase/server";

const NOT_CONFIGURED: FormState = {
  status: "error",
  message: "Sign-in is not set up on this server yet.",
};

export async function signUpAction(_prev: FormState, data: FormData): Promise<FormState> {
  const client = await createAuthClient();
  if (!client) return NOT_CONFIGURED;
  const state = await handleSignUp(client, data);
  if (state.status === "signed_in") redirect("/dashboard");
  return state;
}

export async function signInAction(_prev: FormState, data: FormData): Promise<FormState> {
  const client = await createAuthClient();
  if (!client) return NOT_CONFIGURED;
  const state = await handleSignIn(client, data);
  if (state.status === "signed_in") redirect(safeNextPath(data.get("next")));
  return state;
}

export async function signOutAction(): Promise<void> {
  const client = await createAuthClient();
  if (client) await handleSignOut(client);
  redirect("/sign-in");
}
