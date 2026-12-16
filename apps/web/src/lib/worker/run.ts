import { createHash, randomBytes } from "node:crypto";
import { aiLog, type CaptureContext, planCapture } from "@/lib/ai/capture";
import type { EmailProvider } from "@/lib/email/provider";
import { renderEmail } from "@/lib/email/templates";
import type { Extractor } from "@/lib/ai/types";
import { captureSummary, captureText, consentReply, handleBotMessage, parseCommand, type Rpc } from "@/lib/whatsapp/bot";
import { ProviderError, type WhatsAppProvider } from "@/lib/whatsapp/provider";
import { isTemplateKey, type Lang, renderTemplate } from "@/lib/whatsapp/templates";
import { parseWebhook } from "@/lib/whatsapp/webhook";

/**
 * The message worker. All scheduling, consent and figures live in the database; this only
 * renders templates, calls the provider and reports results back.
 */

export type WorkerDeps = {
  rpc: Rpc;
  provider: WhatsAppProvider;
  appUrl: string;
  /** Leo's own staff bot number (phone_number_id). */
  botNumberId: string | null;
  costPaise: number;
  /** AI capture (WA-03): extraction and optional speech-to-text. */
  extractor?: Extractor;
  transcribe?: (audio: Blob) => Promise<string>;
  /** NOT-03: invitations and statements by email. Null/absent = email not set up. */
  email?: EmailProvider | null;
};

type Claimed = {
  id: string;
  /** Absent on rows claimed before Phase 9's migration: WhatsApp. */
  channel?: "whatsapp" | "email";
  to_email?: string | null;
  company?: string;
  sender: "tenant" | "bot";
  kind: string;
  template: string | null;
  language: Lang;
  params: Record<string, unknown>;
  to: string | null;
  customer_id: string | null;
  phone_number_id: string | null;
};

const STATEMENT_DAYS = 30;

/** Where each digest's "Open Leo" link lands. */
const DIGEST_PATHS: Record<string, string> = {
  accounts_digest: "/collections",
  sales_digest: "/sales",
  store_digest: "/inventory",
  owner_weekly: "/reports",
};

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Email: the link is made here, at send time, so the raw token exists only in the email. */
async function sendEmail(deps: WorkerDeps, m: Claimed): Promise<string> {
  if (!deps.email) throw new ProviderError("email is not configured (set RESEND_API_KEY and EMAIL_FROM)", true);
  if (!m.to_email) throw new ProviderError("no recipient", true);
  const token = randomBytes(32).toString("base64url");
  let link: string;
  if (m.kind === "invitation") {
    await deps.rpc("worker_attach_invite_link", { p_message: m.id, p_token_hash: sha256(token) });
    link = `${deps.appUrl}/invite/${token}`;
  } else if (m.kind === "statement" && m.customer_id) {
    await deps.rpc("worker_attach_link", { p_message: m.id, p_token_hash: sha256(token), p_days: STATEMENT_DAYS });
    link = `${deps.appUrl}/s/${token}`;
  } else {
    throw new ProviderError(`no email template for ${m.kind}`, true);
  }
  const rendered = renderEmail(m.kind, m.language, { company: m.company, ...m.params }, { link });
  const company = String(m.params.company ?? m.company ?? "");
  const result = await deps.email.send({
    to: m.to_email,
    ...rendered,
    fromName: m.sender === "tenant" && company ? `${company} via Leo` : "Leo Industrial OS",
  });
  return result.providerMessageId;
}

export async function sendClaimed(deps: WorkerDeps, m: Claimed): Promise<"sent" | "failed"> {
  try {
    if (m.channel === "email") {
      const providerId = await sendEmail(deps, m);
      await deps.rpc("worker_report", { p_message: m.id, p_ok: true, p_provider_id: providerId, p_error: null, p_permanent: false, p_cost_paise: null });
      return "sent";
    }
    if (!m.to) throw new ProviderError("no recipient", true);
    if (!m.template || !isTemplateKey(m.template)) throw new ProviderError(`unknown template ${m.template}`, true);
    const from = m.sender === "bot" ? deps.botNumberId : m.phone_number_id;
    if (!from) throw new ProviderError(m.sender === "bot" ? "staff bot number not configured" : "company WhatsApp number not connected", true);

    let link: string | undefined;
    if (m.kind === "dispatch") {
      const token = randomBytes(32).toString("base64url");
      await deps.rpc("worker_attach_order_link", { p_message: m.id, p_token_hash: createHash("sha256").update(token).digest("hex") });
      link = `${deps.appUrl}/o/${token}`;
    } else if (m.customer_id && m.kind === "reminder") {
      // The statement token exists only here and in the message; the database keeps its hash.
      const token = randomBytes(32).toString("base64url");
      await deps.rpc("worker_attach_link", { p_message: m.id, p_token_hash: createHash("sha256").update(token).digest("hex"), p_days: STATEMENT_DAYS });
      link = `${deps.appUrl}/s/${token}`;
    }
    const appUrl = `${deps.appUrl}${DIGEST_PATHS[m.template] ?? (m.template.startsWith("report_") ? "/reports" : "")}`;
    const rendered = renderTemplate(m.template, m.language, m.params, { link, appUrl });
    const result = await deps.provider.sendTemplate({ from, to: m.to, template: rendered.name, language: m.language, params: rendered.params, text: rendered.text });
    await deps.rpc("worker_report", { p_message: m.id, p_ok: true, p_provider_id: result.providerMessageId, p_error: null, p_permanent: false, p_cost_paise: deps.costPaise });
    return "sent";
  } catch (error) {
    const permanent = error instanceof ProviderError ? error.permanent : false;
    await deps.rpc("worker_report", { p_message: m.id, p_ok: false, p_provider_id: null, p_error: error instanceof Error ? error.message : String(error), p_permanent: permanent, p_cost_paise: null });
    return "failed";
  }
}

/** One cron tick: schedule due work, then send what is due (bounded per tick). */
export async function runWorker(deps: WorkerDeps, maxBatches = 4) {
  // Each scheduling step is independent: one failing (say, reports) must not stop reminders,
  // digests or the sending of messages that are already queued.
  const tick: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const fn of ["worker_tick", "worker_tick_sales", "worker_tick_reports"]) {
    try {
      Object.assign(tick, (await deps.rpc(fn, {})) as object);
    } catch (error) {
      console.error(`${fn} failed`, error);
      errors.push(fn);
    }
  }
  if (errors.length) tick.failed_steps = errors;
  return { tick, ...(await sendDue(deps, maxBatches)) };
}

/** Claims and sends messages that are due now (quiet hours are already in their send_after). */
export async function sendDue(deps: WorkerDeps, maxBatches = 4) {
  let sent = 0;
  let failed = 0;
  for (let i = 0; i < maxBatches; i++) {
    const batch = (await deps.rpc("worker_claim", { p_limit: 50 })) as Claimed[];
    if (!batch.length) break;
    for (const m of batch) {
      if ((await sendClaimed(deps, m)) === "sent") sent++;
      else failed++;
    }
  }
  return { sent, failed };
}

/** WhatsApp webhook: delivery statuses, customer STOP/START and replies, staff bot commands. */
export async function handleWebhook(deps: WorkerDeps, payload: unknown) {
  const { messages, statuses } = parseWebhook(payload);
  for (const s of statuses) {
    await deps.rpc("worker_status", { p_provider_id: s.id, p_status: s.status, p_error: s.error });
  }
  for (const m of messages) {
    if (deps.botNumberId && m.phoneNumberId === deps.botNumberId) {
      if (m.text.startsWith("cap:") || m.audioId || (deps.extractor && parseCommand(m.text).kind === "help" && (m.forwarded || m.text.trim().length >= 25))) {
        await handleCapture(deps, deps.botNumberId, m);
        continue;
      }
      const { reply, userId, tenantId } = await handleBotMessage(deps.rpc, m.from, m.text, deps.appUrl);
      if (tenantId) await deps.rpc("worker_log_bot_message", { p_tenant: tenantId, p_user: userId, p_to: m.from, p_direction: "in", p_text: m.text, p_provider_id: m.id });
      const sent = await deps.provider.sendText(deps.botNumberId, m.from, reply).catch(() => null);
      if (tenantId && sent) await deps.rpc("worker_log_bot_message", { p_tenant: tenantId, p_user: userId, p_to: m.from, p_direction: "out", p_text: reply, p_provider_id: sent.providerMessageId });
      continue;
    }
    const result = (await deps.rpc("worker_inbound_customer", { p_phone_number_id: m.phoneNumberId, p_from: m.from, p_text: m.text, p_provider_id: m.id })) as {
      action: string;
      locale?: Lang;
      company?: string;
      phone_number_id?: string;
    };
    if ((result.action === "opted_out" || result.action === "opted_in") && result.phone_number_id) {
      await deps.provider.sendText(result.phone_number_id, m.from, consentReply(result.action, result.locale ?? "en", result.company ?? "")).catch(() => null);
    }
  }
  return { messages: messages.length, statuses: statuses.length };
}

type Identity = { user_id: string; locale: Lang; active_tenant: string; tenants: { id: string; name: string }[] };

/** Staff bot capture: forwarded text or a voice note becomes a draft; Confirm/Discard buttons decide it. */
async function handleCapture(deps: WorkerDeps, bot: string, m: { from: string; id: string; text: string; audioId?: string }) {
  const me = (await deps.rpc("worker_bot_identify", { p_phone: m.from })) as Identity | null;
  if (!me) {
    await deps.provider.sendText(bot, m.from, (await handleBotMessage(deps.rpc, m.from, "help", deps.appUrl)).reply).catch(() => null);
    return;
  }
  const lang: Lang = ["en", "gu", "hi"].includes(me.locale) ? me.locale : "en";
  const tenant = me.tenants.find((t) => t.id === me.active_tenant) ?? me.tenants[0];
  const say = (text: string) => deps.provider.sendText(bot, m.from, text).catch(() => null);

  const decision = m.text.match(/^cap:(yes|no):([0-9a-f-]{36})$/i);
  if (decision) {
    const link = `${deps.appUrl}/capture/${decision[2]}`;
    try {
      await deps.rpc("worker_decide_capture", { p_user: me.user_id, p_draft: decision[2], p_confirm: decision[1] === "yes" });
      await say(captureText(lang, decision[1] === "yes" ? "saved" : "discarded"));
    } catch (error) {
      await say(captureText(lang, "failed", { error: error instanceof Error ? error.message.replace(/^[^:]+:\s*/, "").slice(0, 120) : "error", link }));
    }
    return;
  }

  let text = m.text;
  if (m.audioId) {
    if (!deps.transcribe) return void (await say(captureText(lang, "voiceOff")));
    try {
      text = await deps.transcribe(await deps.provider.downloadMedia(m.audioId));
    } catch {
      return void (await say(captureText(lang, "voiceFailed")));
    }
  }
  const ctx = (await deps.rpc("worker_capture_context", { p_user: me.user_id, p_tenant: tenant.id })) as Omit<CaptureContext, "company"> | null;
  if (!ctx || !deps.extractor) return void (await say(captureText(lang, "noAccess")));
  const plan = await planCapture(text, { ...ctx, company: tenant.name }, deps.extractor);
  const draftId = (await deps.rpc("worker_capture", {
    p_user: me.user_id,
    p_tenant: tenant.id,
    p_channel: m.audioId ? "voice" : "whatsapp",
    p_text: text,
    p_kind: plan.kind,
    p_extracted: plan.extracted,
    p_customer: plan.customerId,
    p_confidence: plan.confidence,
    p_provider_id: m.id,
    p_ai: aiLog(plan.ai),
  })) as string;
  const customerName = ctx.customers.find((c) => c.id === plan.customerId)?.name ?? null;
  const summary = `${captureSummary(lang, plan, customerName)}\n${captureText(lang, "edit", { link: `${deps.appUrl}/capture/${draftId}` })}`;
  const ready = plan.kind === "enquiry" || (plan.kind !== "unknown" && plan.customerId);
  if (ready) {
    await deps.provider
      .sendButtons(bot, m.from, summary, [
        { id: `cap:yes:${draftId}`, title: captureText(lang, "confirm") },
        { id: `cap:no:${draftId}`, title: captureText(lang, "discard") },
      ])
      .catch(() => null);
  } else {
    await say(summary);
  }
}
