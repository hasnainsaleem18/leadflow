export interface SupabasePublicConfig {
  url: string;
  anonKey: string;
}

/** Returns the public Supabase settings, or null when they are not configured. */
export function getSupabaseConfig(
  env: Record<string, string | undefined> = process.env,
): SupabasePublicConfig | null {
  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  } catch {
    return null;
  }
  return { url, anonKey };
}
