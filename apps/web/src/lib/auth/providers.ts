import "server-only";
import { getSupabaseEnv } from "@/lib/supabase/env";

export type AuthProviders = { phone: boolean; email: boolean };

/**
 * Which sign-in methods the Supabase project has switched on (public settings endpoint,
 * publishable key only). If it cannot be read, both are offered and the error is handled later.
 */
export async function getAuthProviders(): Promise<AuthProviders> {
  const env = getSupabaseEnv();
  if (!env) return { phone: true, email: true };
  try {
    const res = await fetch(`${env.url}/auth/v1/settings`, { headers: { apikey: env.key }, cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!res.ok) return { phone: true, email: true };
    const s = (await res.json()) as { external?: { phone?: boolean; email?: boolean } };
    return { phone: s.external?.phone !== false, email: s.external?.email !== false };
  } catch {
    return { phone: true, email: true };
  }
}
