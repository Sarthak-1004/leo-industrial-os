"use server";

import { revalidatePath } from "next/cache";
import { getTranslator } from "@/i18n/server";
import type { FormState } from "@/lib/auth/actions";
import { dbErrorKey } from "@/lib/auth/db-errors";
import { can, getSession } from "@/lib/auth/session";
import { isDemoMode } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseRupeesToPaise } from "@/lib/validation";

/** COL-12: the monthly collection target the collections report measures against. Empty clears it. */
export async function saveCollectionTarget(_prev: FormState, f: FormData): Promise<FormState> {
  const { t } = await getTranslator();
  if (isDemoMode()) return { error: t("common.demoBanner") };
  const session = await getSession();
  if (!can(session, "settings.manage")) return { error: t("common.noAccess") };
  const raw = String(f.get("target") ?? "").trim();
  const paise = raw === "" ? null : parseRupeesToPaise(raw);
  if (raw !== "" && (paise === null || paise < 0)) return { error: t("reports.targetInvalid") };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("set_collection_target", { p_tenant: session.tenant.id, p_target_paise: paise });
  if (error) return { error: t(dbErrorKey(error.message)) };
  revalidatePath("/reports/standard/collections");
  return { ok: true, message: t("reports.targetSaved") };
}
