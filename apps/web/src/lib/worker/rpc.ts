import "server-only";
import type { Rpc } from "@/lib/whatsapp/bot";
import { createSupabaseAnonClient } from "@/lib/supabase/anon";

/**
 * Database access for the worker: anon client + WORKER_KEY. The key only unlocks the
 * worker_* functions (their SHA-256 is in app.worker_keys); it is not a service-role key.
 */
export function workerRpc(env: NodeJS.ProcessEnv = process.env): Rpc {
  const key = env.WORKER_KEY;
  if (!key || key.length < 32) throw new Error("WORKER_KEY is not set (at least 32 characters)");
  const client = createSupabaseAnonClient();
  return async (fn, args) => {
    const { data, error } = await client.rpc(fn, { p_key: key, ...args });
    if (error) throw new Error(`${fn}: ${error.message}`);
    return data;
  };
}
