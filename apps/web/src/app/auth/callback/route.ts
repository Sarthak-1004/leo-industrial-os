import type { EmailOtpType } from "@supabase/supabase-js";
import { type NextRequest, NextResponse } from "next/server";
import { recordSignIn } from "@/lib/auth/security-events";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Only same-site relative paths after sign-in. */
function safeNext(value: string | null): string {
  return value && value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\") ? value : "/";
}

/**
 * The link in the sign-in email lands here (as well as the 6-digit code working on the login
 * screen). PKCE links carry `code`; custom templates may carry `token_hash` and `type`.
 */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const next = safeNext(url.searchParams.get("next"));
  const supabase = await createSupabaseServerClient();
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;

  const { error } = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : tokenHash && type
      ? await supabase.auth.verifyOtp({ token_hash: tokenHash, type })
      : { error: { message: "missing code", code: "missing_code" } };

  if (error) {
    console.error(`auth callback failed: ${"code" in error ? error.code ?? "" : ""} ${error.message}`.slice(0, 300));
    return NextResponse.redirect(new URL(`/login?link=expired&next=${encodeURIComponent(next)}`, url.origin));
  }
  await recordSignIn(supabase, "link");
  return NextResponse.redirect(new URL(next, url.origin));
}
