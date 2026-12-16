import "server-only";
import { randomUUID } from "node:crypto";
import { ProviderError } from "@/lib/whatsapp/provider";

/**
 * Email provider adapter (NOT-03; PRD 12.2: every provider behind an adapter). `resend` sends
 * through Resend's HTTP API from a verified sender domain; `log` prints instead (development).
 */

export type EmailSend = {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Shown as the sender's name, e.g. "Patel Chemicals via Leo". */
  fromName?: string;
  replyTo?: string;
};

export interface EmailProvider {
  readonly name: string;
  send(message: EmailSend): Promise<{ providerMessageId: string }>;
}

/** A display name can't break out of the From header. */
export function safeDisplayName(name: string): string {
  return name.replace(/[\r\n"<>\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

export class ResendProvider implements EmailProvider {
  readonly name = "resend";
  private readonly apiKey: string;
  private readonly from: string;
  private readonly fetchImpl: typeof fetch;
  constructor(apiKey: string, from: string, fetchImpl: typeof fetch = fetch) {
    this.apiKey = apiKey;
    this.from = from;
    this.fetchImpl = fetchImpl;
  }

  async send(m: EmailSend) {
    const from = m.fromName ? `"${safeDisplayName(m.fromName)}" <${this.from}>` : this.from;
    let res: Response;
    try {
      res = await this.fetchImpl("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text, html: m.html, ...(m.replyTo ? { reply_to: m.replyTo } : {}) }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      throw new ProviderError(`network: ${error instanceof Error ? error.message : error}`, false);
    }
    const data = (await res.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
    if (res.ok && data.id) return { providerMessageId: `resend.${data.id}` };
    // Bad address, unverified domain or invalid key will not succeed on retry; rate limits and outages will.
    const permanent = res.status >= 400 && res.status < 500 && res.status !== 429;
    throw new ProviderError(`resend ${res.status}: ${data.message ?? data.name ?? res.statusText}`, permanent);
  }
}

export class LogEmailProvider implements EmailProvider {
  readonly name = "log";
  readonly sent: EmailSend[] = [];
  async send(m: EmailSend) {
    this.sent.push(m);
    console.info(`[email:log] → ${m.to}: ${m.subject}\n${m.text}`);
    return { providerMessageId: `log.${randomUUID()}` };
  }
}

/**
 * Provider from the environment, or null when email is not set up. Unlike WhatsApp, missing email
 * settings must not stop the worker: those emails fail (and the sender is told) while everything
 * else keeps sending.
 */
export function getEmailProvider(env: NodeJS.ProcessEnv = process.env): EmailProvider | null {
  const provider = env.EMAIL_PROVIDER || (env.RESEND_API_KEY ? "resend" : "");
  if (provider === "resend") {
    if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return null;
    return new ResendProvider(env.RESEND_API_KEY, env.EMAIL_FROM);
  }
  if (provider === "log" || env.NODE_ENV !== "production") return new LogEmailProvider();
  return null;
}

export function emailConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return getEmailProvider(env) !== null;
}
