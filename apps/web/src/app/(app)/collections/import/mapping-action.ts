"use server";

import { getTranslator } from "@/i18n/server";
import { suggestMapping } from "@/lib/ai/import-mapping";
import { can, getSession } from "@/lib/auth/session";
import type { ImportField } from "@/lib/import/receivables";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const PER_HOUR = 20;

export type MappingSuggestion = { map?: Record<ImportField, number>; error?: string };

/** AI-05 / DATA-03: suggest which column is which. Only headers and three sample rows are sent. */
export async function suggestImportMapping(headers: string[], samples: string[][]): Promise<MappingSuggestion> {
  const { t } = await getTranslator();
  const session = await getSession();
  if (session.demo) return { error: t("common.demoBanner") };
  if (!can(session, "receivables.edit")) return { error: t("common.noAccess") };
  if (!(process.env.AI_PROVIDER ?? (process.env.ANTHROPIC_API_KEY ? "anthropic" : "basic")).startsWith("anthropic")) return { error: t("importer.ai.unavailable") };
  const cols = (Array.isArray(headers) ? headers : []).slice(0, 60).map((h) => String(h ?? ""));
  const rows = (Array.isArray(samples) ? samples : []).slice(0, 3).map((r) => (Array.isArray(r) ? r.slice(0, 60).map((c) => String(c ?? "")) : []));
  if (cols.length === 0) return { error: t("importer.empty") };

  const supabase = await createSupabaseServerClient();
  const { data: used } = await supabase.rpc("my_ai_usage_last_hour", { p_tenant: session.tenant.id, p_feature: "import_mapping" });
  if (Number(used ?? 0) >= PER_HOUR) return { error: t("importer.ai.limit") };

  const result = await suggestMapping(cols, rows);
  await supabase.rpc("log_ai_request", {
    p_tenant: session.tenant.id,
    p: {
      feature: "import_mapping", provider: result.provider, model: result.model, latency_ms: result.latencyMs, input_tokens: result.inputTokens,
      output_tokens: result.outputTokens, status: result.status, error: result.error,
    },
  });
  if (!result.map) return { error: t("importer.ai.failed") };
  return { map: result.map };
}
