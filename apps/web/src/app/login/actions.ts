"use server";

import { redirect } from "next/navigation";
import { derivedPassword, loginMethod } from "@/lib/auth/email-login";
import { recordSignIn, recordSignInFailure } from "@/lib/auth/security-events";
import { appOrigin } from "@/lib/origin";
import { isDemoMode } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { emailSchema, mobileSchema, otpSchema } from "@/lib/validation";

export type LoginState = {
  step: "request" | "verify";
  method: "phone" | "email";
  /** Normalised phone digits (919876543210) or email address. */
  target?: string;
  /** i18n key under `login.errors`. */
  error?: "invalidMobile" | "invalidEmail" | "invalidOtp" | "sendFailed" | "verifyFailed" | "demoMode" | "phoneUnavailable" | "existingAccount" | "notConfigured";
};

/** Logs why Supabase Auth refused, without the phone number or email address. */
function logAuthError(step: string, method: string, error: { status?: number; code?: string; message: string }) {
  console.error(`auth ${step} (${method}) failed: ${error.status ?? ""} ${error.code ?? ""} ${error.message}`.slice(0, 300));
}

/** Only allow same-site relative redirects after sign-in. */
function safeNext(value: FormDataEntryValue | null): string {
  const next = typeof value === "string" ? value : "/";
  return next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}

export async function requestOtp(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const method = formData.get("method") === "email" ? "email" : "phone";
  if (isDemoMode()) return { step: "request", method, error: "demoMode" };

  const supabase = await createSupabaseServerClient();
  if (method === "phone") {
    const parsed = mobileSchema.safeParse(formData.get("phone") ?? "");
    if (!parsed.success) return { step: "request", method, error: "invalidMobile" };
    const { error } = await supabase.auth.signInWithOtp({ phone: `+${parsed.data}` });
    if (error) {
      logAuthError("send", method, error);
      return { step: "request", method, error: error.code === "phone_provider_disabled" ? "phoneUnavailable" : "sendFailed" };
    }
    return { step: "verify", method, target: parsed.data };
  }

  const parsed = emailSchema.safeParse(formData.get("email") ?? "");
  if (!parsed.success) return { step: "request", method, error: "invalidEmail" };
  // The email may carry a link instead of (or as well as) the code; it lands on /auth/callback.
  const emailRedirectTo = `${await appOrigin()}/auth/callback?next=${encodeURIComponent(safeNext(formData.get("next")))}`;
  const { error } = await supabase.auth.signInWithOtp({ email: parsed.data, options: { shouldCreateUser: true, emailRedirectTo } });
  if (error) {
    logAuthError("send", method, error);
    return { step: "request", method, error: "sendFailed" };
  }
  return { step: "verify", method, target: parsed.data };
}

/**
 * TEMPORARY email-only sign-in: email in, signed in (see lib/auth/email-login.ts for the risk).
 * Signs in, or creates the account on first use (needs "Confirm email" off in Supabase).
 * Server actions can be called directly, not only from the form, so this re-checks the method:
 * with OTP on, an email address alone must never sign anyone in.
 */
export async function signInWithEmail(_prev: LoginState, formData: FormData): Promise<LoginState> {
  if (isDemoMode()) return { step: "request", method: "email", error: "demoMode" };
  if (loginMethod() !== "email") return { step: "request", method: "email", error: "notConfigured" };
  const parsed = emailSchema.safeParse(formData.get("email") ?? "");
  if (!parsed.success) return { step: "request", method: "email", error: "invalidEmail" };
  const password = derivedPassword(parsed.data);
  if (!password) return { step: "request", method: "email", error: "notConfigured" };

  const supabase = await createSupabaseServerClient();
  const signIn = await supabase.auth.signInWithPassword({ email: parsed.data, password });
  if (signIn.error) {
    const signUp = await supabase.auth.signUp({ email: parsed.data, password });
    if (signUp.error || !signUp.data.session) {
      const error = signUp.error ?? { message: "no session after sign-up (is Confirm email on?)", code: "no_session" };
      logAuthError("email-only", "email", error);
      const exists = signUp.error?.code === "user_already_exists" || /already registered/i.test(signUp.error?.message ?? "");
      return { step: "request", method: "email", error: exists ? "existingAccount" : "sendFailed" };
    }
  }
  await recordSignIn(supabase, "password");
  redirect(safeNext(formData.get("next")));
}

export async function verifyOtp(prev: LoginState, formData: FormData): Promise<LoginState> {
  if (isDemoMode()) return { ...prev, error: "demoMode" };
  const code = otpSchema.safeParse(formData.get("code") ?? "");
  if (!code.success || !prev.target) return { ...prev, error: "invalidOtp" };

  const supabase = await createSupabaseServerClient();
  const { error } =
    prev.method === "phone"
      ? await supabase.auth.verifyOtp({ phone: `+${prev.target}`, token: code.data, type: "sms" })
      : await supabase.auth.verifyOtp({ email: prev.target, token: code.data, type: "email" });
  if (error) {
    logAuthError("verify", prev.method ?? "email", error);
    await recordSignInFailure(supabase, prev.target, prev.method === "phone" ? "phone" : "email");
    return { ...prev, error: "verifyFailed" };
  }

  await recordSignIn(supabase, prev.method === "phone" ? "phone" : "email");
  redirect(safeNext(formData.get("next")));
}

export async function signOut(): Promise<void> {
  if (!isDemoMode()) {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
  }
  redirect("/login");
}
