import { addDaysIso } from "@/lib/format";
import { matchName } from "./match";
import type { Extraction, Extractor, ExtractResult } from "./types";

export type CaptureContext = {
  today: string;
  company: string;
  customers: { id: string; name: string; city: string | null; phones: string[] }[];
  items: { id: string; name: string; unit: string }[];
};

export type CapturePlan = {
  kind: Extraction["kind"];
  /** Fields in the shape confirm_capture expects. */
  extracted: Record<string, unknown>;
  customerId: string | null;
  confidence: number;
  candidates: { id: string; name: string; score: number }[];
  ai: ExtractResult;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const toPaise = (rupees: number | null) => (rupees !== null && Number.isFinite(rupees) && rupees > 0 ? Math.round(rupees * 100) : null);
const validDate = (d: string | null, today: string, future = true) => (d && DATE.test(d) && (!future || d >= today) ? d : null);

/** Text → AI extraction → matched, review-ready draft. Pure apart from the extractor call. */
export async function planCapture(text: string, ctx: CaptureContext, extractor: Extractor): Promise<CapturePlan> {
  const ai = await extractor.extract({ text: text.slice(0, 6000), today: ctx.today, company: ctx.company });
  const x = ai.extraction;
  if (!x) {
    return { kind: "unknown", extracted: { note: text.slice(0, 500) }, customerId: null, confidence: 0, candidates: [], ai };
  }
  const customer = matchName(x.customer_name, ctx.customers, (c) => (c.city ? `${c.name} ${c.city}` : c.name), (c) => c.phones, x.customer_phone);
  const lines = x.items.slice(0, 20).map((item) => {
    const m = matchName(item.name, ctx.items, (i) => i.name);
    return {
      item_id: m.match?.id ?? null,
      description: (m.match?.name ?? item.name).slice(0, 300),
      qty: item.qty !== null && item.qty > 0 ? item.qty : null,
      unit: item.unit ?? m.match?.unit ?? null,
    };
  });
  const extracted: Record<string, unknown> = {
    kind: x.kind,
    customer_name: x.customer_name,
    customer_phone: x.customer_phone?.replace(/\D/g, "").replace(/^(\d{10})$/, "91$1") ?? null,
    requirement: x.requirement,
    lines,
    expected_value_paise: toPaise(x.expected_value_rupees),
    follow_up_date: validDate(x.follow_up_date, ctx.today) ?? (x.kind === "enquiry" ? addDaysIso(ctx.today, 1) : null),
    promise_date: validDate(x.promise_date, ctx.today),
    promise_amount_paise: toPaise(x.promise_amount_rupees),
    note: x.note,
  };
  // Confidence never exceeds how sure we are about who the customer is (when one is needed).
  const needsCustomer = x.kind !== "enquiry" || Boolean(x.customer_name);
  const confidence = Math.max(0, Math.min(1, x.confidence, needsCustomer ? (customer.match ? customer.score : 0.4) : 1));
  return {
    kind: x.kind,
    extracted,
    customerId: customer.match?.id ?? null,
    confidence: Math.round(confidence * 1000) / 1000,
    candidates: customer.candidates.map((c) => ({ id: c.value.id, name: c.value.name, score: Math.round(c.score * 100) / 100 })),
    ai,
  };
}

/** Database payload for ai_requests (AI-08): metadata only, never the message text. */
export const aiLog = (ai: ExtractResult) => ({
  feature: "capture_extract",
  provider: ai.provider,
  model: ai.model,
  latency_ms: ai.latencyMs,
  input_tokens: ai.inputTokens,
  output_tokens: ai.outputTokens,
  status: ai.status,
  error: ai.error,
});
