"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { isLocale, type MessageKey } from "@/i18n/config";
import { isPack, PACK_DEFINITIONS } from "@/lib/packs";
import { getTranslator } from "@/i18n/server";
import { isDemoMode } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { keepSubmitted } from "@/lib/form-values";
import { companySchema } from "@/lib/validation";
import { dbErrorKey } from "./db-errors";
import { getSession, TENANT_COOKIE } from "./session";
import { hashToken } from "./tokens";

/** Messages are translated on the server so client forms can show them directly. */
export type FormState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  ok?: boolean;
  message?: string;
  /** What the user submitted, so a form can show it again after a failed attempt (React resets forms). */
  values?: Record<string, string>;
};

async function fail(key: MessageKey): Promise<FormState> {
  const { t } = await getTranslator();
  return { error: t(key) };
}

const tenantCookieOptions = { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" as const, httpOnly: true };

/** Switch the active company. The id is checked against the user's memberships. */
export async function switchTenant(formData: FormData): Promise<void> {
  const tenantId = String(formData.get("tenantId") ?? "");
  const session = await getSession();
  if (session.memberships.some((m) => m.tenantId === tenantId)) {
    (await cookies()).set(TENANT_COOKIE, tenantId, tenantCookieOptions);
  }
  redirect("/");
}

/** Onboarding: create a company and make the caller its owner. */
export async function createCompany(_prev: FormState, formData: FormData): Promise<FormState> {
  if (isDemoMode()) return fail("common.demoBanner");
  const parsed = companySchema.safeParse({
    name: formData.get("name") ?? "",
    legalName: formData.get("legalName") ?? "",
    gstin: formData.get("gstin") ?? "",
    address: formData.get("address") ?? "",
    defaultLocale: formData.get("defaultLocale") ?? "en",
  });
  if (!parsed.success) {
    const { t } = await getTranslator();
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      fieldErrors[String(issue.path[0])] = t(`company.errors.${issue.message}` as MessageKey);
    }
    return keepSubmitted(formData, { fieldErrors });
  }

  const supabase = await createSupabaseServerClient();
  const displayName = String(formData.get("displayName") ?? "").trim().slice(0, 120);
  if (displayName) {
    const { data } = await supabase.auth.getClaims();
    if (data?.claims?.sub) {
      await supabase.from("profiles").update({ display_name: displayName }).eq("id", data.claims.sub);
    }
  }

  const { data: tenantId, error } = await supabase.rpc("create_tenant", {
    p_name: parsed.data.name,
    p_legal_name: parsed.data.legalName ?? null,
    p_gstin: parsed.data.gstin,
    p_address: parsed.data.address ?? null,
    p_default_locale: parsed.data.defaultLocale,
  });
  if (error || typeof tenantId !== "string") return keepSubmitted(formData, await fail(dbErrorKey(error?.message)));

  // Vertical pack: industry defaults, including quotation terms in the company's language.
  const pack = String(formData.get("pack") ?? "general");
  if (isPack(pack) && pack !== "general") {
    const terms = PACK_DEFINITIONS[pack].terms;
    const lang = isLocale(parsed.data.defaultLocale) ? parsed.data.defaultLocale : "en";
    const { error: packError } = await supabase.rpc("set_vertical_pack", { p_tenant: tenantId, p_pack: pack, p_terms: terms ? terms[lang] : null });
    if (packError) console.error(`vertical pack: ${packError.message}`.slice(0, 200));
  }

  (await cookies()).set(TENANT_COOKIE, tenantId, tenantCookieOptions);
  redirect("/");
}

/** Accept an invitation link for the signed-in user. */
export async function acceptInvite(_prev: FormState, formData: FormData): Promise<FormState> {
  if (isDemoMode()) return fail("common.demoBanner");
  const token = String(formData.get("token") ?? "");
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return fail("invite.errors.invalid");

  const supabase = await createSupabaseServerClient();
  const displayName = String(formData.get("displayName") ?? "").trim().slice(0, 120);
  const { data: tenantId, error } = await supabase.rpc("accept_invitation", { p_token_hash: hashToken(token) });
  if (error || typeof tenantId !== "string") return fail(dbErrorKey(error?.message));

  if (displayName) {
    const { data } = await supabase.auth.getClaims();
    if (data?.claims?.sub) {
      await supabase.from("profiles").update({ display_name: displayName }).eq("id", data.claims.sub);
    }
  }
  (await cookies()).set(TENANT_COOKIE, tenantId, tenantCookieOptions);
  redirect("/");
}
