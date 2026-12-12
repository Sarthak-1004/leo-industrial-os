import "server-only";
import type { CaptureContext } from "@/lib/ai/capture";
import { matchName } from "@/lib/ai/match";
import type { Session } from "@/lib/auth/session";
import { todayIso } from "@/lib/format";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type Draft = {
  id: string;
  channel: "web" | "whatsapp" | "voice";
  sourceText: string;
  kind: "enquiry" | "promise" | "note" | "unknown";
  extracted: Record<string, unknown>;
  customerId: string | null;
  confidence: number | null;
  status: "pending" | "confirmed" | "discarded";
  resultType: string | null;
  resultId: string | null;
  createdAt: string;
};

type Row = Record<string, unknown>;

const toDraft = (r: Row): Draft => ({
  id: String(r.id),
  channel: r.channel as Draft["channel"],
  sourceText: String(r.source_text),
  kind: r.kind as Draft["kind"],
  extracted: (r.extracted as Record<string, unknown>) ?? {},
  customerId: (r.customer_id as string | null) ?? null,
  confidence: r.confidence === null ? null : Number(r.confidence),
  status: r.status as Draft["status"],
  resultType: (r.result_type as string | null) ?? null,
  resultId: (r.result_id as string | null) ?? null,
  createdAt: String(r.created_at),
});

const DEMO_DRAFT: Draft = {
  id: "demo-draft-1",
  channel: "whatsapp",
  sourceText: "Bhai Mehta Industrial ne 20 MT sulphuric acid joie che, Friday sudhi rate moklo",
  kind: "enquiry",
  extracted: { kind: "enquiry", customer_name: "Mehta Industrial", requirement: "Sulphuric acid 20 MT, rate needed by Friday", lines: [{ item_id: "demo-item-3", description: "Sulphuric Acid 98%", qty: 20, unit: "MT" }] },
  customerId: "demo-c3",
  confidence: 0.86,
  status: "pending",
  resultType: null,
  resultId: null,
  createdAt: new Date().toISOString(),
};

export async function listDrafts(session: Session, status: Draft["status"] = "pending"): Promise<Draft[]> {
  if (session.demo) return status === "pending" ? [DEMO_DRAFT] : [];
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("capture_drafts").select("*").eq("tenant_id", session.tenant.id).eq("user_id", session.user.id).eq("status", status).order("created_at", { ascending: false }).limit(100);
  return ((data ?? []) as Row[]).map(toDraft);
}

export async function getDraft(session: Session, id: string): Promise<Draft | null> {
  if (session.demo) return id === DEMO_DRAFT.id ? DEMO_DRAFT : null;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("capture_drafts").select("*").eq("id", id).maybeSingle();
  if (!data || (data as Row).tenant_id !== session.tenant.id) return null;
  return toDraft(data as Row);
}

/** Customers and items the extracted names are matched against (VOICE-03). */
export async function captureContext(session: Session): Promise<CaptureContext> {
  const today = todayIso(session.tenant.timezone);
  if (session.demo) {
    return {
      today,
      company: session.tenant.name,
      customers: [
        { id: "demo-c1", name: "Patel Chemicals", city: "Ankleshwar", phones: ["919825133410"] },
        { id: "demo-c3", name: "Mehta Industrial Traders", city: "Bharuch", phones: [] },
      ],
      items: [{ id: "demo-item-3", name: "Sulphuric Acid 98%", unit: "kg" }],
    };
  }
  const supabase = await createSupabaseServerClient();
  const [{ data: customers }, { data: contacts }, { data: items }] = await Promise.all([
    supabase.from("customers").select("id, name, city").eq("tenant_id", session.tenant.id).is("archived_at", null).limit(5000),
    supabase.from("customer_contacts").select("customer_id, phone").eq("tenant_id", session.tenant.id).is("archived_at", null).not("phone", "is", null).limit(10000),
    supabase.from("items").select("id, name, unit").eq("tenant_id", session.tenant.id).is("archived_at", null).limit(5000),
  ]);
  const phones = new Map<string, string[]>();
  for (const c of (contacts ?? []) as Row[]) phones.set(String(c.customer_id), [...(phones.get(String(c.customer_id)) ?? []), String(c.phone)]);
  return {
    today,
    company: session.tenant.name,
    customers: ((customers ?? []) as Row[]).map((c) => ({ id: String(c.id), name: String(c.name), city: (c.city as string | null) ?? null, phones: phones.get(String(c.id)) ?? [] })),
    items: ((items ?? []) as Row[]).map((i) => ({ id: String(i.id), name: String(i.name), unit: String(i.unit) })),
  };
}

/** Suggested customers for a draft's extracted name, for the review screen. */
export function suggestCustomers(draft: Draft, ctx: CaptureContext) {
  return matchName((draft.extracted.customer_name as string | null) ?? null, ctx.customers, (c) => (c.city ? `${c.name} ${c.city}` : c.name), (c) => c.phones, (draft.extracted.customer_phone as string | null) ?? null)
    .candidates.map((c) => ({ id: c.value.id, name: c.value.name, score: c.score }));
}
