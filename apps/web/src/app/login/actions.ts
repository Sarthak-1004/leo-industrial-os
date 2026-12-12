"use server";

import { redirect } from "next/navigation";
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
  error?: "invalidMobile" | "invalidEmail" | "invalidOtp" | "sendFailed" | "verifyFailed" | "demoMode" | "phoneUnavailable";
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
    return { ...prev, error: "verifyFailed" };
  }

  redirect(safeNext(formData.get("next")));
}

export async function signOut(): Promise<void> {
  if (!isDemoMode()) {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
  }
  redirect("/login");
}
