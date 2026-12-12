"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import type { MessageKey } from "@/i18n/config";
import { getTranslator } from "@/i18n/server";
import type { FormState } from "@/lib/auth/actions";
import { dbErrorKey } from "@/lib/auth/db-errors";
import { isRole } from "@/lib/auth/permissions";
import { can, getSession } from "@/lib/auth/session";
import { newInviteToken } from "@/lib/auth/tokens";
import { isDemoMode } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { companySettingsSchema, emailSchema, mobileSchema } from "@/lib/validation";

async function fail(key: MessageKey): Promise<FormState> {
  const { t } = await getTranslator();
  return { error: t(key) };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Company details. The database checks settings.manage again. */
export async function updateCompany(_prev: FormState, formData: FormData): Promise<FormState> {
  if (isDemoMode()) return fail("common.demoBanner");
  const session = await getSession();
  if (!can(session, "settings.manage")) return fail("common.noAccess");

  const parsed = companySettingsSchema.safeParse({
    name: formData.get("name") ?? "",
    legalName: formData.get("legalName") ?? "",
    gstin: formData.get("gstin") ?? "",
    address: formData.get("address") ?? "",
    defaultLocale: formData.get("defaultLocale") ?? "en",
    udyamNumber: formData.get("udyamNumber") ?? "",
    msmeCategory: formData.get("msmeCategory") ?? "",
  });
  if (!parsed.success) {
    const { t } = await getTranslator();
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      fieldErrors[String(issue.path[0])] = t(`company.errors.${issue.message}` as MessageKey);
    }
    return { fieldErrors };
  }

  const d = parsed.data;
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("update_tenant", {
    p_tenant: session.tenant.id,
    p_name: d.name,
    p_legal_name: d.legalName ?? null,
    p_gstin: d.gstin,
    p_state_code: d.gstin ? d.gstin.slice(0, 2) : null,
    p_address: d.address ?? null,
    p_udyam_number: d.udyamNumber,
    p_msme_category: d.msmeCategory,
    p_default_locale: d.defaultLocale,
  });
  if (error) return fail(dbErrorKey(error.message));
  revalidatePath("/", "layout");
  const { t } = await getTranslator();
  return { ok: true, message: t("common.saved") };
}

export type InviteState = FormState & { link?: string; shareText?: string };

async function appOrigin(): Promise<string> {
  const configured = process.env.NEXT_PUBLIC_APP_URL;
  if (configured) return configured.replace(/\/$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

/** Create an invitation and return the one-time link. Only the token's hash is stored. */
export async function createInvite(_prev: InviteState, formData: FormData): Promise<InviteState> {
  if (isDemoMode()) return fail("common.demoBanner");
  const session = await getSession();
  if (!can(session, "users.manage")) return fail("common.noAccess");

  const by = formData.get("by") === "email" ? "email" : "phone";
  const target = String(formData.get("target") ?? "");
  const parsed = by === "email" ? emailSchema.safeParse(target) : mobileSchema.safeParse(target);
  const role = String(formData.get("role") ?? "");
  if (!parsed.success) {
    const { t } = await getTranslator();
    return { fieldErrors: { target: t("settings.errors.invalidTarget") } };
  }
  if (!isRole(role) || role === "owner") return fail("common.unexpectedError");

  const { token, hash } = newInviteToken();
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("create_invitation", {
    p_tenant: session.tenant.id,
    p_phone: by === "phone" ? parsed.data : null,
    p_email: by === "email" ? parsed.data : null,
    p_role: role,
    p_token_hash: hash,
  });
  if (error) return fail(dbErrorKey(error.message));

  revalidatePath("/settings/users");
  const link = `${await appOrigin()}/invite/${token}`;
  const { t } = await getTranslator();
  return { ok: true, link, shareText: t("settings.inviteMessage", { company: session.tenant.name, link }) };
}

async function memberChange(
  rpc: "revoke_invitation" | "change_member_role" | "set_member_status",
  args: Record<string, string>,
): Promise<FormState> {
  if (isDemoMode()) return fail("common.demoBanner");
  const session = await getSession();
  if (!can(session, "users.manage")) return fail("common.noAccess");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc(rpc, args);
  if (error) return fail(dbErrorKey(error.message));
  revalidatePath("/settings/users");
  return { ok: true };
}

export async function revokeInvite(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = String(formData.get("id") ?? "");
  if (!UUID.test(id)) return fail("common.unexpectedError");
  return memberChange("revoke_invitation", { p_invitation: id });
}

export async function changeRole(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = String(formData.get("membershipId") ?? "");
  const role = String(formData.get("role") ?? "");
  if (!UUID.test(id) || !isRole(role)) return fail("common.unexpectedError");
  return memberChange("change_member_role", { p_membership: id, p_role: role });
}

export async function setMemberStatus(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = String(formData.get("membershipId") ?? "");
  const status = String(formData.get("status") ?? "");
  if (!UUID.test(id) || (status !== "active" && status !== "disabled")) return fail("common.unexpectedError");
  return memberChange("set_member_status", { p_membership: id, p_status: status });
}
