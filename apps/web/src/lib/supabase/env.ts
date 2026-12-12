/**
 * Supabase connection settings. Only the public URL and publishable (anon) key are
 * read here; they are safe in the browser because RLS protects every table.
 * The service-role key must never be imported into app code.
 */
export function getSupabaseEnv(): { url: string; key: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return url && key ? { url, key } : null;
}

/**
 * Demo mode lets the UI run without a database during local development.
 * It is impossible in production builds.
 */
export function isDemoMode(): boolean {
  if (getSupabaseEnv()) return false;
  if (process.env.NODE_ENV === "production") {
    throw new Error("Supabase is not configured: set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
  }
  return true;
}
