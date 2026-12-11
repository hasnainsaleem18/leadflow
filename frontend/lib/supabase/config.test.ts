import { describe, expect, it } from "vitest";

import { getSupabaseConfig } from "./config";

describe("getSupabaseConfig", () => {
  it("returns null when settings are missing or blank", () => {
    expect(getSupabaseConfig({})).toBeNull();
    expect(getSupabaseConfig({ NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co" })).toBeNull();
    expect(
      getSupabaseConfig({ NEXT_PUBLIC_SUPABASE_URL: " ", NEXT_PUBLIC_SUPABASE_ANON_KEY: "k" }),
    ).toBeNull();
  });
  it("rejects a malformed or non-http URL", () => {
    const key = { NEXT_PUBLIC_SUPABASE_ANON_KEY: "k" };
    expect(getSupabaseConfig({ ...key, NEXT_PUBLIC_SUPABASE_URL: "not a url" })).toBeNull();
    expect(getSupabaseConfig({ ...key, NEXT_PUBLIC_SUPABASE_URL: "javascript:alert(1)" })).toBeNull();
  });
  it("returns trimmed settings", () => {
    expect(
      getSupabaseConfig({
        NEXT_PUBLIC_SUPABASE_URL: " https://x.supabase.co ",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: " k ",
      }),
    ).toEqual({ url: "https://x.supabase.co", anonKey: "k" });
  });
});
