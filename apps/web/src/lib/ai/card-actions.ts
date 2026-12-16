"use server";

import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { cardToCustomerFields, type CardMime, readBusinessCardImage } from "./business-card";

const MIMES: readonly CardMime[] = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 5 * 1024 * 1024;

export type CardScan = { ok: true; fields: Record<string, string> } | { ok: false; error: string };

/** CRM-08: reads a business-card photo into customer-form fields. The photo is not stored. */
export async function readBusinessCard(f: FormData): Promise<CardScan> {
  const { t } = await getTranslator();
  const session = await getSession();
  if (!can(session, "customers.create")) return { ok: false, error: t("common.noAccess") };
  if (session.demo) {
    return { ok: true, fields: { name: "Navrang Dyes Pvt Ltd", contactName: "Ketan Shah", designation: "Purchase Manager", phone: "9825133410", city: "Ankleshwar" } };
  }
  const file = f.get("card");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: t("card.failed") };
  if (file.size > MAX_BYTES) return { ok: false, error: t("card.tooLarge") };
  const mime = file.type.toLowerCase() as CardMime;
  if (!MIMES.includes(mime)) return { ok: false, error: t("card.wrongType") };
  if (!process.env.ANTHROPIC_API_KEY) return { ok: false, error: t("card.unavailable") };

  const result = await readBusinessCardImage(Buffer.from(await file.arrayBuffer()), mime);
  // AI-08: metadata only, never the image or what it said.
  const supabase = await createSupabaseServerClient();
  await supabase.rpc("log_ai_request", {
    p_tenant: session.tenant.id,
    p: { feature: "business_card", provider: "anthropic", model: result.model, latency_ms: result.latencyMs, input_tokens: result.inputTokens,
      output_tokens: result.outputTokens, status: result.status, error: result.error },
  });
  if (!result.fields) return { ok: false, error: t("card.failed") };
  const fields = cardToCustomerFields(result.fields);
  return Object.keys(fields).length ? { ok: true, fields } : { ok: false, error: t("card.failed") };
}
