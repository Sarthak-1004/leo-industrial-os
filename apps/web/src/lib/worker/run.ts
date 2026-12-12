import { createHash, randomBytes } from "node:crypto";
import { handleBotMessage, consentReply, type Rpc } from "@/lib/whatsapp/bot";
import { ProviderError, type WhatsAppProvider } from "@/lib/whatsapp/provider";
import { isTemplateKey, renderTemplate, type Lang } from "@/lib/whatsapp/templates";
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
};

type Claimed = {
  id: string;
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

export async function sendClaimed(deps: WorkerDeps, m: Claimed): Promise<"sent" | "failed"> {
  try {
    if (!m.to) throw new ProviderError("no recipient", true);
    if (!m.template || !isTemplateKey(m.template)) throw new ProviderError(`unknown template ${m.template}`, true);
    const from = m.sender === "bot" ? deps.botNumberId : m.phone_number_id;
    if (!from) throw new ProviderError(m.sender === "bot" ? "staff bot number not configured" : "company WhatsApp number not connected", true);

    let link: string | undefined;
    if (m.customer_id && m.kind === "reminder") {
      // The statement token exists only here and in the message; the database keeps its hash.
      const token = randomBytes(32).toString("base64url");
      await deps.rpc("worker_attach_link", { p_message: m.id, p_token_hash: createHash("sha256").update(token).digest("hex"), p_days: STATEMENT_DAYS });
      link = `${deps.appUrl}/s/${token}`;
    }
    const appUrl = m.template === "accounts_digest" ? `${deps.appUrl}/collections` : deps.appUrl;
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
  const tick = { ...((await deps.rpc("worker_tick", {})) as object), ...((await deps.rpc("worker_tick_sales", {})) as object) };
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
  return { tick, sent, failed };
}

/** WhatsApp webhook: delivery statuses, customer STOP/START and replies, staff bot commands. */
export async function handleWebhook(deps: WorkerDeps, payload: unknown) {
  const { messages, statuses } = parseWebhook(payload);
  for (const s of statuses) {
    await deps.rpc("worker_status", { p_provider_id: s.id, p_status: s.status, p_error: s.error });
  }
  for (const m of messages) {
    if (deps.botNumberId && m.phoneNumberId === deps.botNumberId) {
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
