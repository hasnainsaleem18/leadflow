import { describe, expect, it } from "vitest";

import { handleSignIn, handleSignOut, handleSignUp, type AuthClient, type AuthResult } from "./service";

function fake(result: AuthResult) {
  const calls: string[][] = [];
  const client: AuthClient = {
    async signUp(email, password) {
      calls.push(["signUp", email, password]);
      return result;
    },
    async signIn(email, password) {
      calls.push(["signIn", email, password]);
      return result;
    },
    async signOut() {
      calls.push(["signOut"]);
      return { ok: true };
    },
  };
  return { client, calls };
}

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

describe("handleSignUp", () => {
  const valid = { email: " Ann@Example.com ", password: "correct-horse", confirm: "correct-horse" };

  it("does not call Supabase when input is invalid", async () => {
    const { client, calls } = fake({ ok: true, hasSession: false });
    const state = await handleSignUp(client, form({ ...valid, confirm: "nope" }));
    expect(state).toMatchObject({ status: "error", fields: { confirm: expect.any(String) } });
    expect(calls).toEqual([]);
  });

  it("sends a normalised email and asks the user to check their inbox", async () => {
    const { client, calls } = fake({ ok: true, hasSession: false });
    const state = await handleSignUp(client, form(valid));
    expect(state).toEqual({ status: "check_email", email: "ann@example.com" });
    expect(calls).toEqual([["signUp", "ann@example.com", "correct-horse"]]);
  });

  it("signs in straight away when email confirmation is off", async () => {
    const { client } = fake({ ok: true, hasSession: true });
    expect(await handleSignUp(client, form(valid))).toEqual({ status: "signed_in" });
  });

  it("shows a friendly message for provider failures and keeps the email, never the password", async () => {
    const { client } = fake({ ok: false, kind: "rate_limited" });
    const state = await handleSignUp(client, form(valid));
    expect(state).toMatchObject({ status: "error", email: "ann@example.com" });
    expect(JSON.stringify(state)).not.toContain("correct-horse");
  });
});

describe("handleSignIn", () => {
  it("validates before calling Supabase", async () => {
    const { client, calls } = fake({ ok: true, hasSession: true });
    const state = await handleSignIn(client, form({ email: "bad", password: "" }));
    expect(state.status).toBe("error");
    expect(calls).toEqual([]);
  });

  it("succeeds", async () => {
    const { client, calls } = fake({ ok: true, hasSession: true });
    const state = await handleSignIn(client, form({ email: "A@b.co", password: "pw" }));
    expect(state).toEqual({ status: "signed_in" });
    expect(calls).toEqual([["signIn", "a@b.co", "pw"]]);
  });

  it("uses one message for wrong password and unknown account", async () => {
    const { client } = fake({ ok: false, kind: "invalid_credentials" });
    const state = await handleSignIn(client, form({ email: "a@b.co", password: "pw" }));
    expect(state).toMatchObject({ status: "error", message: "Email or password is incorrect." });
  });

  it("tells the user when the service is down", async () => {
    const { client } = fake({ ok: false, kind: "unavailable" });
    const state = await handleSignIn(client, form({ email: "a@b.co", password: "pw" }));
    expect(state).toMatchObject({ status: "error", message: expect.stringContaining("unavailable") });
  });

  it("ignores non-text form values", async () => {
    const { client, calls } = fake({ ok: true, hasSession: true });
    const data = new FormData();
    data.set("email", new File(["x"], "x.txt"));
    expect((await handleSignIn(client, data)).status).toBe("error");
    expect(calls).toEqual([]);
  });
});

describe("handleSignOut", () => {
  it("signs out", async () => {
    const { client, calls } = fake({ ok: true, hasSession: false });
    await handleSignOut(client);
    expect(calls).toEqual([["signOut"]]);
  });
});
