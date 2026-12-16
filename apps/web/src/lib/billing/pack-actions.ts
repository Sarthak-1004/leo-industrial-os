"use server";

import { revalidatePath } from "next/cache";
import { getTranslator } from "@/i18n/server";
import type { FormState } from "@/lib/auth/actions";
import { dbErrorKey } from "@/lib/auth/db-errors";
import { can, getSession } from "@/lib/auth/session";
import { isPack, PACK_DEFINITIONS } from "@/lib/packs";
import { isDemoMode } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Choose the vertical pack; its quotation terms (in the company's language) fill in only when there are none. */
export async function setVerticalPack(_prev: FormState, f: FormData): Promise<FormState> {
  const { t, locale } = await getTranslator();
  if (isDemoMode()) return { error: t("common.demoBanner") };
  const session = await getSession();
  if (!can(session, "settings.manage")) return { error: t("common.noAccess") };
  const pack = String(f.get("pack") ?? "");
  if (!isPack(pack)) return { error: t("common.unexpectedError") };
  const terms = PACK_DEFINITIONS[pack].terms;
  const lang = (["en", "gu", "hi"] as const).find((l) => l === session.tenant.default_locale) ?? locale;
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("set_vertical_pack", { p_tenant: session.tenant.id, p_pack: pack, p_terms: terms ? terms[lang] : null });
  if (error) return { error: t(dbErrorKey(error.message)) };
  revalidatePath("/", "layout");
  return { ok: true, message: t("admin.saved") };
}
