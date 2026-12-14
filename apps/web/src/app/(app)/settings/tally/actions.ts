"use server";

import { revalidatePath } from "next/cache";
import type { MessageKey } from "@/i18n/config";
import { getTranslator } from "@/i18n/server";
import type { FormState } from "@/lib/auth/actions";
import { dbErrorKey } from "@/lib/auth/db-errors";
import { can, getSession } from "@/lib/auth/session";
import { newInviteToken } from "@/lib/auth/tokens";
import { isDemoMode } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

async function fail(key: MessageKey): Promise<FormState> {
  const { t } = await getTranslator();
  return { error: t(key) };
}

async function guard() {
  if (isDemoMode()) return fail("common.demoBanner");
  const session = await getSession();
  if (!can(session, "tally.manage")) return fail("common.noAccess");
  return session;
}

export type KeyState = FormState & { key?: string };

/**
 * Create a connector key. The key is returned to the browser exactly once; only its SHA-256
 * is stored. Any previous key is revoked by the database in the same step.
 */
export async function generateConnectorKey(): Promise<KeyState> {
  const session = await guard();
  if (!("tenant" in session)) return session;
  const { token, hash } = newInviteToken();
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("create_tally_connector", { p_tenant: session.tenant.id, p_key_hash: hash, p_key_hint: token.slice(0, 6) });
  if (error) return fail(dbErrorKey(error.message));
  revalidatePath("/settings/tally");
  return { ok: true, key: token };
}

async function simple(fn: string, args: (tenant: string, formData: FormData) => Record<string, unknown>, formData: FormData): Promise<FormState> {
  const session = await guard();
  if (!("tenant" in session)) return session;
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc(fn, args(session.tenant.id, formData));
  if (error) return fail(dbErrorKey(error.message));
  revalidatePath("/settings/tally");
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function revokeConnector(_prev: FormState, formData: FormData): Promise<FormState> {
  return simple("revoke_tally_connector", (p_tenant) => ({ p_tenant }), formData);
}

export async function selectCompany(_prev: FormState, formData: FormData): Promise<FormState> {
  return simple("select_tally_company", (p_tenant, f) => ({ p_tenant, p_company: String(f.get("company") ?? "").slice(0, 200) }), formData);
}

export async function requestSync(_prev: FormState, formData: FormData): Promise<FormState> {
  const result = await simple("request_tally_sync", (p_tenant) => ({ p_tenant }), formData);
  if (!result.ok) return result;
  const { t } = await getTranslator();
  return { ok: true, message: t("tally.syncRequested") };
}

export async function approveMapping(_prev: FormState, formData: FormData): Promise<FormState> {
  return simple("approve_tally_mapping", (p_tenant, f) => ({ p_tenant, p_replace_manual: f.get("replaceManual") === "on" }), formData);
}

/** TALLY-05: which Leo unit each Tally unit is. A blank choice leaves the unit unmapped. */
export async function saveTallyUnits(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard();
  if (!("tenant" in session)) return session;
  const map: Record<string, string | null> = {};
  for (const [key, value] of f.entries()) {
    if (key.startsWith("unit:")) map[key.slice(5)] = String(value).trim() || null;
  }
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("save_tally_unit_map", { p_tenant: session.tenant.id, p: map });
  if (error) return fail(error.message.includes("unknown unit") ? "tally.items.unknownUnit" : dbErrorKey(error.message));
  revalidatePath("/settings/tally/items");
  const { t } = await getTranslator();
  return { ok: true, message: t("tally.items.unitsSaved") };
}

/** TALLY-05: bring Tally's closing stock in once, as opening stock for items with no stock history. */
export async function setTallyImportStock(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard();
  if (!("tenant" in session)) return session;
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("set_tally_import_stock", { p_tenant: session.tenant.id, p_on: f.get("on") === "on" });
  if (error) return fail(dbErrorKey(error.message));
  revalidatePath("/settings/tally/items");
  const { t } = await getTranslator();
  return { ok: true, message: t("tally.items.stockSaved") };
}
