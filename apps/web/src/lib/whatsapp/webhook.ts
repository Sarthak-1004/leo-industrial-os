import { createHmac, timingSafeEqual } from "node:crypto";

/** Verifies Meta's X-Hub-Signature-256 header: HMAC-SHA256 of the raw body with the app secret. */
export function verifySignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header?.startsWith("sha256=") || !appSecret) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest();
  const given = Buffer.from(header.slice(7), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export type InboundMessage = { phoneNumberId: string; from: string; id: string; text: string; audioId?: string; forwarded?: boolean };
export type StatusUpdate = { id: string; status: "sent" | "delivered" | "read" | "failed"; error: string | null };

type Value = {
  metadata?: { phone_number_id?: string };
  messages?: { from?: string; id?: string; type?: string; text?: { body?: string }; button?: { text?: string }; audio?: { id?: string }; context?: { forwarded?: boolean; frequently_forwarded?: boolean }; interactive?: { button_reply?: { title?: string; id?: string }; list_reply?: { title?: string; id?: string } } }[];
  statuses?: { id?: string; status?: string; errors?: { code?: number; title?: string; message?: string }[] }[];
};

/** Extracts messages and delivery statuses from a WhatsApp Cloud API webhook payload. */
export function parseWebhook(payload: unknown): { messages: InboundMessage[]; statuses: StatusUpdate[] } {
  const messages: InboundMessage[] = [];
  const statuses: StatusUpdate[] = [];
  const entries = (payload as { entry?: { changes?: { field?: string; value?: Value }[] }[] })?.entry ?? [];
  for (const entry of entries) {
    for (const change of entry.changes ?? []) {
      const value = change.value ?? {};
      const phoneNumberId = value.metadata?.phone_number_id ?? "";
      for (const m of value.messages ?? []) {
        const text = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.id ?? m.interactive?.list_reply?.id ?? "";
        if (m.from && m.id) {
          messages.push({
            phoneNumberId,
            from: m.from.replace(/\D/g, ""),
            id: m.id,
            text: text.slice(0, 4000),
            ...(m.audio?.id ? { audioId: m.audio.id } : {}),
            ...(m.context?.forwarded || m.context?.frequently_forwarded ? { forwarded: true } : {}),
          });
        }
      }
      for (const s of value.statuses ?? []) {
        if (s.id && ["sent", "delivered", "read", "failed"].includes(s.status ?? "")) {
          const e = s.errors?.[0];
          statuses.push({ id: s.id, status: s.status as StatusUpdate["status"], error: e ? `${e.code ?? ""} ${e.title ?? e.message ?? ""}`.trim() : null });
        }
      }
    }
  }
  return { messages, statuses };
}
