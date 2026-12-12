"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { MessageKey } from "@/i18n/config";
import { getTranslator } from "@/i18n/server";
import { AnthropicQa, BasicQa, type QaEngine, type QaSource } from "@/lib/ai/qa";
import { buildQaTools } from "@/lib/ai/qa-tools";
import type { FormState } from "@/lib/auth/actions";
import { dbErrorKey } from "@/lib/auth/db-errors";
import type { Permission } from "@/lib/auth/permissions";
import { can, getSession, type Session } from "@/lib/auth/session";
import { newInviteToken } from "@/lib/auth/tokens";
import { findItemByCode } from "@/lib/data/intelligence";
import { formatDay } from "@/lib/format";
import { appOrigin } from "@/lib/origin";
import { isDemoMode } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const QUESTIONS_PER_HOUR = 30;

function intelErrorKey(message: string | undefined): MessageKey {
  const m = message ?? "";
  if (m.includes("not linked to a Tally ledger")) return "writeback.needsLedger";
  if (m.includes("connect Tally first")) return "writeback.notConnected";
  if (m.includes("items_barcode_key")) return "forms.errors.duplicateCode";
  return dbErrorKey(m);
}

async function fail(key: MessageKey, extra?: string): Promise<FormState> {
  const { t } = await getTranslator();
  return { error: extra ? `${t(key)} ${extra}` : t(key) };
}

async function guard(...permissions: Permission[]): Promise<FormState | Session> {
  if (isDemoMode()) return fail("common.demoBanner");
  const session = await getSession();
  if (permissions.length && !permissions.some((p) => can(session, p))) return fail("common.noAccess");
  return session;
}
const failed = (v: FormState | Session): v is FormState => !("tenant" in v);

// ---------------------------------------------------------------------------
// AI-06 Ask Leo
// ---------------------------------------------------------------------------
export type AskState = FormState & { answer?: string; sources?: QaSource[]; requestId?: string | null; basic?: boolean; question?: string };

function anthropicConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.AI_PROVIDER ?? (env.ANTHROPIC_API_KEY ? "anthropic" : "basic")) === "anthropic";
}

export async function askLeo(_prev: AskState, f: FormData): Promise<AskState> {
  const { t, locale } = await getTranslator();
  const question = str(f, "question").slice(0, 500);
  if (question.length < 3) return { error: t("intel.ask.tooShort") };
  const session = await getSession();
  const supabase = session.demo ? null : await createSupabaseServerClient();
  if (supabase) {
    const { data: recent } = await supabase.rpc("my_ai_questions_last_hour", { p_tenant: session.tenant.id });
    if (Number(recent ?? 0) >= QUESTIONS_PER_HOUR) return { error: t("intel.ask.limit"), question };
  }

  const list = (rows: unknown, pick: (r: Record<string, unknown>) => string) =>
    Array.isArray(rows) && rows.length ? rows.slice(0, 5).map((r) => pick(r as Record<string, unknown>)).join("; ") : t("intel.ask.basic.none");
  const basic = new BasicQa((key, data) => {
    const d = (data ?? {}) as Record<string, unknown>;
    switch (key) {
      case "overdue": return t("intel.ask.basic.overdue", { list: list(data, (r) => `${r.customer} ${r.overdue} (${r.oldest_days_overdue}d)`) });
      case "collected": return t("intel.ask.basic.collected", { amount: String(d.total), count: Number(d.receipts), from: formatDay(String(d.from)), to: formatDay(String(d.to)) });
      case "reorder": return t("intel.ask.basic.reorder", { list: list(data, (r) => `${r.item} ${r.suggested_qty} ${r.unit}`) });
      case "sales": return t("intel.ask.basic.sales", { from: formatDay(String(d.from)), to: formatDay(String(d.to)), orders: Number(d.orders_booked), value: String(d.order_value), quotes: Number(d.quotations_sent), enquiries: Number(d.new_enquiries) });
      case "actions": return t("intel.ask.basic.actions", { list: list(data, (r) => `${r.about}`) });
      default: return t("intel.ask.basic.unknown");
    }
  });
  const engine: QaEngine = anthropicConfigured() ? new AnthropicQa() : basic;
  const result = await engine.answer({
    question,
    today: new Date().toLocaleDateString("en-CA", { timeZone: session.tenant.timezone }),
    company: session.tenant.name,
    language: locale,
    tools: buildQaTools(session),
  });

  let requestId: string | null = null;
  if (supabase) {
    const { data } = await supabase.rpc("log_ai_request", {
      p_tenant: session.tenant.id,
      p: {
        feature: "qa", provider: result.provider, model: result.model, latency_ms: result.latencyMs, input_tokens: result.inputTokens,
        output_tokens: result.outputTokens, status: result.status, error: result.error,
        sources: result.sources.map((s) => ({ tool: s.tool, from: s.from, to: s.to })),
      },
    });
    requestId = data ? String(data) : null;
  }
  if (result.status === "refused") return { error: t("intel.ask.refused"), question };
  if (result.status !== "ok") return { error: t("intel.ask.error"), question };
  return { ok: true, answer: result.answer, sources: result.sources, requestId, basic: engine === basic, question };
}

export async function rateAnswer(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard();
  if (failed(session)) return session;
  const id = str(f, "requestId");
  if (!UUID.test(id)) return { ok: true };
  const supabase = await createSupabaseServerClient();
  await supabase.rpc("rate_ai_answer", { p_request: id, p_feedback: f.get("rating") === "up" ? 1 : -1 });
  const { t } = await getTranslator();
  return { ok: true, message: t("intel.ask.thanks") };
}

// ---------------------------------------------------------------------------
// DASH-06 scheduled reports
// ---------------------------------------------------------------------------
export async function saveSchedule(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("reports.view");
  if (failed(session)) return session;
  const time = str(f, "time");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("save_report_schedule", {
    p_tenant: session.tenant.id,
    p: {
      report: str(f, "report"), frequency: str(f, "frequency") === "daily" ? "daily" : "weekly",
      weekday: Math.min(Math.max(Number(str(f, "weekday")) || 1, 1), 7), send_time: /^\d{2}:\d{2}$/.test(time) ? time : "08:00",
      active: f.get("active") === "on",
    },
  });
  if (error) return fail(intelErrorKey(error.message));
  revalidatePath("/reports/schedules");
  const { t } = await getTranslator();
  return { ok: true, message: t("intel.schedules.saved") };
}

// ---------------------------------------------------------------------------
// Customer portal link
// ---------------------------------------------------------------------------
export type LinkState = FormState & { url?: string };

export async function sharePortalLink(_prev: LinkState, f: FormData): Promise<LinkState> {
  const session = await guard("receivables.view");
  if (failed(session)) return session;
  const customer = str(f, "customerId");
  if (!UUID.test(customer)) return fail("common.unexpectedError");
  const { token, hash } = newInviteToken();
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("create_portal_link", { p_customer: customer, p_token_hash: hash, p_days: 90 });
  if (error) return fail(intelErrorKey(error.message));
  return { ok: true, url: `${await appOrigin()}/p/${token}` };
}

// ---------------------------------------------------------------------------
// TALLY-10 write-back
// ---------------------------------------------------------------------------
export async function saveWritebackSettings(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("tally.manage");
  if (failed(session)) return session;
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("set_tally_writeback", {
    p_tenant: session.tenant.id, p_enabled: f.get("enabled") === "on",
    p_bank_ledger: str(f, "bankLedger").slice(0, 200) || null, p_sales_ledger: str(f, "salesLedger").slice(0, 200) || null,
  });
  if (error) return fail(intelErrorKey(error.message));
  revalidatePath("/settings/tally/writeback");
  const { t } = await getTranslator();
  return { ok: true, message: t("writeback.saved") };
}

export async function requestWriteback(_prev: FormState, f: FormData): Promise<FormState> {
  const kind = str(f, "kind") === "sales_order" ? "sales_order" : "receipt";
  const session = await guard(kind === "receipt" ? "receipts.create" : "orders.edit");
  if (failed(session)) return session;
  const source = str(f, "sourceId");
  if (!UUID.test(source)) return fail("common.unexpectedError");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("request_tally_writeback", { p_tenant: session.tenant.id, p_kind: kind, p_source: source });
  if (error && !error.message.includes("already queued")) return fail(intelErrorKey(error.message));
  const back = str(f, "back");
  if (back.startsWith("/")) revalidatePath(back);
  revalidatePath("/settings/tally/writeback");
  const { t } = await getTranslator();
  return { ok: true, message: t("writeback.queued") };
}

export async function decideWriteback(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("tally.manage");
  if (failed(session)) return session;
  const id = str(f, "id");
  if (!UUID.test(id)) return fail("common.unexpectedError");
  const approve = f.get("decision") !== "reject";
  if (!approve && !str(f, "reason")) return fail("forms.errors.reasonRequired");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("decide_tally_writeback", { p_id: id, p_approve: approve, p_reason: str(f, "reason") || null });
  if (error) {
    const m = error.message;
    return fail(m.includes("not enabled") ? "writeback.notEnabled" : m.includes("choose the") ? "writeback.ledgersMissing" : intelErrorKey(m));
  }
  revalidatePath("/settings/tally/writeback");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Item details and camera scan
// ---------------------------------------------------------------------------
export async function saveItemDetails(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("inventory.move", "quotations.create");
  if (failed(session)) return session;
  const item = str(f, "itemId");
  const barcode = str(f, "barcode");
  const lead = Number(str(f, "leadTime") || 7);
  const { t } = await getTranslator();
  if (!UUID.test(item)) return fail("common.unexpectedError");
  if (barcode && !/^[0-9A-Za-z.-]{4,64}$/.test(barcode)) return { fieldErrors: { barcode: t("forms.errors.required") } };
  if (!Number.isInteger(lead) || lead < 0 || lead > 365) return { fieldErrors: { leadTime: t("forms.errors.invalidDays") } };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("set_item_details", { p_item: item, p: { barcode: barcode || null, lead_time_days: lead, tally_name: str(f, "tallyName").slice(0, 200) || null } });
  if (error) return fail(intelErrorKey(error.message));
  revalidatePath(`/inventory/${item}`);
  revalidatePath("/reports/reorder");
  return { ok: true, message: t("itemDetails.saved") };
}

export async function lookupCode(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await getSession();
  if (!can(session, "inventory.view")) return fail("common.noAccess");
  const id = await findItemByCode(session, str(f, "code"));
  if (!id) return fail("scan.notFound");
  redirect(`/inventory/${id}`);
}
