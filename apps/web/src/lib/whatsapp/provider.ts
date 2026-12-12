import "server-only";
import { randomUUID } from "node:crypto";

/**
 * WhatsApp provider adapter (PRD 12.2: every provider behind an adapter). `meta` talks to the
 * WhatsApp Cloud API; `log` prints messages instead of sending (development and demos).
 */

export type TemplateSend = { from: string; to: string; template: string; language: string; params: string[]; text: string };
export type SendResult = { providerMessageId: string };

export class ProviderError extends Error {
  readonly permanent: boolean;
  constructor(message: string, permanent: boolean) {
    super(message);
    this.permanent = permanent;
  }
}

export interface WhatsAppProvider {
  readonly name: string;
  sendTemplate(message: TemplateSend): Promise<SendResult>;
  /** Free-form text, only allowed within 24 h of the recipient's last message. */
  sendText(from: string, to: string, text: string): Promise<SendResult>;
  /** Text with up to three reply buttons (WA-04). */
  sendButtons(from: string, to: string, text: string, buttons: { id: string; title: string }[]): Promise<SendResult>;
  /** Downloads an inbound media file (voice notes). */
  downloadMedia(mediaId: string): Promise<Blob>;
}

/** Meta error codes that will not succeed on retry (re-engagement window, bad template, blocked). */
const PERMANENT_META_CODES = new Set([131026, 131047, 131051, 131008, 132000, 132001, 132005, 132007, 132012, 132015, 132016, 470]);

export class MetaCloudProvider implements WhatsAppProvider {
  readonly name = "meta";
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly version: string;
  constructor(token: string, fetchImpl: typeof fetch = fetch, version = "v23.0") {
    this.token = token;
    this.fetchImpl = fetchImpl;
    this.version = version;
  }

  private async post(from: string, body: Record<string, unknown>): Promise<SendResult> {
    let res: Response;
    try {
      res = await this.fetchImpl(`https://graph.facebook.com/${this.version}/${encodeURIComponent(from)}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", ...body }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      throw new ProviderError(`network: ${error instanceof Error ? error.message : error}`, false);
    }
    const data = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { code?: number; message?: string } };
    if (res.ok && data.messages?.[0]?.id) return { providerMessageId: data.messages[0].id };
    const code = data.error?.code ?? res.status;
    const permanent = PERMANENT_META_CODES.has(code) || (res.status >= 400 && res.status < 500 && res.status !== 429);
    throw new ProviderError(`meta ${code}: ${data.error?.message ?? res.statusText}`, permanent);
  }

  sendTemplate(m: TemplateSend) {
    return this.post(m.from, {
      to: m.to,
      type: "template",
      template: {
        name: m.template,
        language: { code: m.language },
        components: [{ type: "body", parameters: m.params.map((text) => ({ type: "text", text })) }],
      },
    });
  }

  sendText(from: string, to: string, text: string) {
    return this.post(from, { to, type: "text", text: { preview_url: true, body: text.slice(0, 4096) } });
  }

  sendButtons(from: string, to: string, text: string, buttons: { id: string; title: string }[]) {
    return this.post(from, {
      to,
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: text.slice(0, 1024) },
        action: { buttons: buttons.slice(0, 3).map((b) => ({ type: "reply", reply: { id: b.id.slice(0, 256), title: b.title.slice(0, 20) } })) },
      },
    });
  }

  async downloadMedia(mediaId: string): Promise<Blob> {
    const auth = { Authorization: `Bearer ${this.token}` };
    const meta = await this.fetchImpl(`https://graph.facebook.com/${this.version}/${encodeURIComponent(mediaId)}`, { headers: auth, signal: AbortSignal.timeout(20_000) });
    const info = (await meta.json().catch(() => ({}))) as { url?: string; file_size?: number };
    if (!meta.ok || !info.url) throw new ProviderError(`media ${mediaId} not available`, true);
    if ((info.file_size ?? 0) > 5 * 1024 * 1024) throw new ProviderError("voice note too large", true);
    const file = await this.fetchImpl(info.url, { headers: auth, signal: AbortSignal.timeout(30_000) });
    if (!file.ok) throw new ProviderError(`media download ${file.status}`, false);
    return file.blob();
  }
}

export class LogProvider implements WhatsAppProvider {
  readonly name = "log";
  readonly sent: { from: string; to: string; text: string }[] = [];
  async sendTemplate(m: TemplateSend) {
    return this.sendText(m.from, m.to, m.text);
  }
  async sendText(from: string, to: string, text: string) {
    this.sent.push({ from, to, text });
    console.info(`[whatsapp:log] ${from} → ${to}: ${text}`);
    return { providerMessageId: `log.${randomUUID()}` };
  }
  async sendButtons(from: string, to: string, text: string, buttons: { id: string; title: string }[]) {
    return this.sendText(from, to, `${text}\n[${buttons.map((b) => `${b.title}=${b.id}`).join(" | ")}]`);
  }
  async downloadMedia(mediaId: string): Promise<Blob> {
    throw new ProviderError(`log provider cannot download media ${mediaId}`, true);
  }
}

/** Provider from the environment. Production must opt in to `log` explicitly. */
export function getProvider(env: NodeJS.ProcessEnv = process.env): WhatsAppProvider {
  if (env.WHATSAPP_PROVIDER === "meta") {
    if (!env.WHATSAPP_ACCESS_TOKEN) throw new Error("WHATSAPP_ACCESS_TOKEN is not set");
    return new MetaCloudProvider(env.WHATSAPP_ACCESS_TOKEN);
  }
  if (env.NODE_ENV === "production" && env.WHATSAPP_PROVIDER !== "log") {
    throw new Error("Set WHATSAPP_PROVIDER=meta (or =log to only print messages)");
  }
  return new LogProvider();
}

/**
 * Estimated cost per business-initiated UTILITY template in India, in paise. Meta bills per
 * template message; set WHATSAPP_UTILITY_PAISE from your current rate card (WA-08).
 */
export function utilityTemplateCostPaise(env: NodeJS.ProcessEnv = process.env): number {
  const configured = Number(env.WHATSAPP_UTILITY_PAISE);
  return Number.isFinite(configured) && configured >= 0 ? configured : 12;
}
