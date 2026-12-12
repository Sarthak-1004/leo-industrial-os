import "server-only";
import { createClient } from "@supabase/supabase-js";
import { getSupabaseEnv } from "./env";

/**
 * Session-less client (role `anon`) for machine callers such as the Leo Connector. It can do
 * nothing except call the few functions granted to anon, which authenticate by their own key.
 */
export function createSupabaseAnonClient() {
  const env = getSupabaseEnv();
  if (!env) throw new Error("Supabase is not configured");
  return createClient(env.url, env.key, { auth: { persistSession: false, autoRefreshToken: false } });
}
