import type { ExtractInput, Extractor, ExtractResult } from "./types";

const PAY = /\b(pay|payment|paid|neft|rtgs|upi|cheque|check|transfer|chuk|ચૂકવ|भुगतान|पेमेंट)\b/i;
const WANT = /\b(need|require|want|quote|rate|price|send|supply|order|joie|joiye|જોઈએ|चाहिए|भेज)\b/i;
const QTY = /(\d+(?:\.\d+)?)\s*(mt|ton|tonne|kg|kl|litre|liter|ltr|drum|drums|bag|bags)\b/gi;

/**
 * Offline fallback when no AI provider is configured (demo mode and development). Rough and
 * low-confidence on purpose: every draft still goes to a person for review.
 */
export class HeuristicExtractor implements Extractor {
  readonly provider = "heuristic";
  async extract({ text }: ExtractInput): Promise<ExtractResult> {
    const items = [...text.matchAll(QTY)].map((m) => ({ name: text.slice(Math.max(0, m.index! - 30), m.index!).split(/[,.\n]/).pop()!.trim() || "Item", qty: Number(m[1]), unit: m[2].toUpperCase() === "TON" ? "MT" : m[2] }));
    const kind = PAY.test(text) ? "promise" : WANT.test(text) || items.length ? "enquiry" : "note";
    const name = text.match(/(?:from|-)\s+([A-Z][A-Za-z&.]+(?:\s+[A-Z][A-Za-z&.]+){0,3})/)?.[1] ?? null;
    return {
      extraction: {
        kind,
        customer_name: name,
        customer_phone: text.match(/\b(?:\+?91[\s-]?)?([6-9]\d{4}\s?\d{5})\b/)?.[1]?.replace(/\s/g, "") ?? null,
        requirement: kind === "enquiry" ? text.slice(0, 200) : null,
        items,
        expected_value_rupees: null,
        follow_up_date: null,
        promise_date: null,
        promise_amount_rupees: null,
        note: kind === "note" ? text.slice(0, 300) : null,
        confidence: 0.3,
      },
      provider: this.provider,
      model: null,
      latencyMs: 0,
      inputTokens: null,
      outputTokens: null,
      status: "ok",
      error: null,
    };
  }
}
