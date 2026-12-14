"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getTranslator } from "@/i18n/server";
import type { FormState } from "@/lib/auth/actions";
import { dbErrorKey } from "@/lib/auth/db-errors";
import { getSession } from "@/lib/auth/session";
import { isDemoMode } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const CODE = /^\d{6}$/;

export type EnrollState = FormState & { factorId?: string; qr?: string; secret?: string };

/** PLAT-06: start adding an authenticator app. Any half-finished setup is discarded first. */
export async function startMfaEnroll(): Promise<EnrollState> {
  const { t } = await getTranslator();
  if (isDemoMode()) return { error: t("common.demoBanner") };
  const supabase = await createSupabaseServerClient();
  const { data: factors } = await supabase.auth.mfa.listFactors();
  for (const f of factors?.all ?? []) {
    if (f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: `Leo ${new Date().toISOString().slice(0, 16)}` });
  if (error || !data) return { error: t("mfa.errors.enrollFailed") };
  return { ok: true, factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}

/** Checks a 6-digit code from the app. Finishes setup, or raises a signed-in session to MFA level. */
export async function verifyMfaCode(_prev: FormState, f: FormData): Promise<FormState> {
  const { t } = await getTranslator();
  if (isDemoMode()) return { error: t("common.demoBanner") };
  const factorId = String(f.get("factorId") ?? "");
  const code = String(f.get("code") ?? "").replace(/\s/g, "");
  if (!CODE.test(code)) return { error: t("mfa.errors.invalidCode") };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) return { error: t("mfa.errors.wrongCode") };
  const next = String(f.get("next") ?? "");
  if (next.startsWith("/") && !next.startsWith("//")) redirect(next);
  revalidatePath("/settings/security");
  return { ok: true, message: t("mfa.enabled") };
}

/** Removes an authenticator app. Supabase allows this only from a session that passed MFA. */
export async function removeMfaFactor(_prev: FormState, f: FormData): Promise<FormState> {
  const { t } = await getTranslator();
  if (isDemoMode()) return { error: t("common.demoBanner") };
  const session = await getSession();
  if (session.tenant.mfa_required && (session.role === "owner" || session.role === "admin")) return { error: t("mfa.errors.stillRequired") };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.mfa.unenroll({ factorId: String(f.get("factorId") ?? "") });
  if (error) return { error: t(session.aal === "aal2" ? "mfa.errors.removeFailed" : "mfa.errors.verifyFirst") };
  revalidatePath("/settings/security");
  return { ok: true, message: t("mfa.removed") };
}

/** The owner's switch: require MFA for owners and admins of this company. */
export async function setMfaRequired(_prev: FormState, f: FormData): Promise<FormState> {
  const { t } = await getTranslator();
  if (isDemoMode()) return { error: t("common.demoBanner") };
  const session = await getSession();
  const required = f.get("required") === "on";
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("set_mfa_required", { p_tenant: session.tenant.id, p_required: required });
  if (error) {
    const m = error.message;
    return { error: m.includes("authenticator app first") ? t("mfa.errors.verifyFirst") : m.includes("only an owner") ? t("mfa.errors.ownerOnly") : t(dbErrorKey(m)) };
  }
  revalidatePath("/", "layout");
  return { ok: true, message: t(required ? "mfa.requiredOn" : "mfa.requiredOff") };
}
