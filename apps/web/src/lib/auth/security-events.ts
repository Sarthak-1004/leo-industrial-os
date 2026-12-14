import "server-only";
import type { createSupabaseServerClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;
export type SignInMethod = "phone" | "email" | "link" | "password";

/**
 * AUD-03: sign-ins and failed sign-ins go to the owner's audit log. Best effort: logging must
 * never stop someone signing in, so errors are only written to the server log.
 */
export async function recordSignIn(supabase: Client, method: SignInMethod): Promise<void> {
  const { error } = await supabase.rpc("record_sign_in", { p_method: method });
  if (error) console.error(`record_sign_in failed: ${error.message}`.slice(0, 200));
}

/** The database only logs it if the phone or email belongs to a member, and says nothing back. */
export async function recordSignInFailure(supabase: Client, identifier: string, method: "phone" | "email"): Promise<void> {
  const { error } = await supabase.rpc("record_sign_in_failure", { p_identifier: identifier, p_method: method });
  if (error) console.error(`record_sign_in_failure failed: ${error.message}`.slice(0, 200));
}
