import "server-only";
import type { Session } from "@/lib/auth/session";
import { addDaysIso, todayIso } from "@/lib/format";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Phase 8 (R2 Intelligence): next-best actions, reorder suggestions, scheduled reports, Tally write-back. */

type Row = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const s = (v: unknown) => (v === null || v === undefined ? null : String(v));

// ---------------------------------------------------------------------------
// AI-07 next-best actions (computed in the database; see next_best_actions)
// ---------------------------------------------------------------------------
export type ActionKind = "chase" | "msme" | "promise_today" | "follow_up" | "quote_expiring" | "delayed_order" | "reorder" | "jobwork_deadline" | "po_overdue";
export type NextAction = { kind: ActionKind; id: string; title: string; href: string; priority: number; confidence: "high" | "medium" | "low"; evidence: Record<string, unknown> };

function demoActions(today: string): NextAction[] {
  return [
    { kind: "jobwork_deadline", id: "demo-jw-1", title: "Shiv Shakti Processors", href: "/job-work/demo-jw-1", priority: 90, confidence: "high", evidence: { number: "JW/2026-27/0007", item: "Caustic Soda Flakes 98%", pending: 300, unit: "kg", deadline: addDaysIso(today, 25) } },
    { kind: "chase", id: "demo-c3", title: "Mehta Industrial Traders", href: "/customers/demo-c3", priority: 80, confidence: "high", evidence: { overdue_paise: 4_85_000_00, oldest_days: 74, overdue_invoices: 3, broken_promises: 1, last_contact_days: 9 } },
    { kind: "promise_today", id: "demo-c1", title: "Patel Chemicals", href: "/customers/demo-c1", priority: 75, confidence: "high", evidence: { amount_paise: 1_50_000_00 } },
    { kind: "reorder", id: "demo-item-1", title: "Caustic Soda Flakes 98%", href: "/reports/reorder#demo-item-1", priority: 80, confidence: "medium", evidence: { on_hand: 1200, projected: 1200, reorder_point: 2700, suggested_qty: 3600, unit: "kg", days_of_cover: 5, lead_time_days: 7, movements_90d: 6 } },
    { kind: "delayed_order", id: "demo-o-1", title: "Mehta Industrial Traders", href: "/sales/orders/demo-o-1", priority: 67, confidence: "high", evidence: { number: "SO/2026-27/0412", requested_date: addDaysIso(today, -2), days_late: 2, status: "partially_dispatched" } },
    { kind: "follow_up", id: "demo-e1", title: "Shree Ganesh Polymers", href: "/sales/enquiries", priority: 57, confidence: "high", evidence: { due: addDaysIso(today, -1), days_late: 1, stage: "quotation_sent", number: "EN/2026-27/0088" } },
    { kind: "po_overdue", id: "demo-po-1", title: "Gujarat Alkalies Traders", href: "/purchasing/orders/demo-po-1", priority: 52, confidence: "high", evidence: { number: "PO/2026-27/0031", expected_date: addDaysIso(today, -2), days_late: 2 } },
  ].sort((a, b) => b.priority - a.priority) as NextAction[];
}

export async function getNextActions(session: Session, limit = 20): Promise<NextAction[]> {
  if (session.demo) return demoActions(todayIso(session.tenant.timezone)).slice(0, limit);
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("next_best_actions", { p_tenant: session.tenant.id, p_limit: limit });
  if (error) return [];
  return ((data ?? []) as Row[]).map((a) => ({
    kind: a.kind as ActionKind, id: String(a.id), title: String(a.title), href: String(a.href), priority: n(a.priority),
    confidence: (a.confidence as NextAction["confidence"]) ?? "medium", evidence: (a.evidence ?? {}) as Record<string, unknown>,
  }));
}

// ---------------------------------------------------------------------------
// INV-12 reorder suggestions
// ---------------------------------------------------------------------------
export type Reorder = {
  itemId: string; name: string; sku: string | null; unit: string; minStock: number | null; leadTimeDays: number; coverDays: number;
  onHand: number; openDemand: number; incoming: number; used90d: number; movements90d: number; avgDaily: number;
  projected: number; reorderPoint: number; daysOfCover: number | null; suggestedQty: number; needsReorder: boolean;
  lastSupplierId: string | null; lastRatePaise: number | null; lastUnit: string | null;
};

const DEMO_REORDER: Reorder[] = [
  { itemId: "demo-item-1", name: "Caustic Soda Flakes 98%", sku: "CSF98", unit: "kg", minStock: 2000, leadTimeDays: 7, coverDays: 30, onHand: 1200, openDemand: 2000, incoming: 2000, used90d: 9000, movements90d: 6, avgDaily: 100, projected: 1200, reorderPoint: 2700, daysOfCover: 12, suggestedQty: 4500, needsReorder: true, lastSupplierId: "demo-s1", lastRatePaise: 2850, lastUnit: "kg" },
  { itemId: "demo-item-3", name: "Sulphuric Acid 98%", sku: "SA98", unit: "kg", minStock: 5000, leadTimeDays: 5, coverDays: 30, onHand: 14200, openDemand: 10000, incoming: 0, used90d: 27000, movements90d: 22, avgDaily: 300, projected: 4200, reorderPoint: 6500, daysOfCover: 47, suggestedQty: 11300, needsReorder: true, lastSupplierId: null, lastRatePaise: null, lastUnit: null },
  { itemId: "demo-item-2", name: "Soda Ash Light", sku: "SAL", unit: "kg", minStock: 3000, leadTimeDays: 7, coverDays: 30, onHand: 9500, openDemand: 0, incoming: 0, used90d: 4500, movements90d: 9, avgDaily: 50, projected: 9500, reorderPoint: 3350, daysOfCover: 190, suggestedQty: 0, needsReorder: false, lastSupplierId: null, lastRatePaise: null, lastUnit: null },
];

export async function listReorder(session: Session, all = false): Promise<Reorder[]> {
  if (session.demo) return all ? DEMO_REORDER : DEMO_REORDER.filter((r) => r.needsReorder);
  const supabase = await createSupabaseServerClient();
  let q = supabase.from("reorder_suggestions").select("*").eq("tenant_id", session.tenant.id);
  if (!all) q = q.eq("needs_reorder", true);
  const { data } = await q.order("days_of_cover", { ascending: true, nullsFirst: false }).order("name").limit(2000);
  return ((data ?? []) as Row[]).map((r) => ({
    itemId: String(r.item_id), name: String(r.name), sku: s(r.sku), unit: String(r.unit), minStock: r.min_stock === null ? null : n(r.min_stock),
    leadTimeDays: n(r.lead_time_days), coverDays: n(r.cover_days), onHand: n(r.on_hand), openDemand: n(r.open_demand), incoming: n(r.incoming),
    used90d: n(r.used_90d), movements90d: n(r.movements_90d), avgDaily: n(r.avg_daily), projected: n(r.projected), reorderPoint: n(r.reorder_point),
    daysOfCover: r.days_of_cover === null ? null : n(r.days_of_cover), suggestedQty: n(r.suggested_qty), needsReorder: Boolean(r.needs_reorder),
    lastSupplierId: s(r.last_supplier_id), lastRatePaise: r.last_rate_paise === null ? null : n(r.last_rate_paise), lastUnit: s(r.last_unit),
  }));
}

// ---------------------------------------------------------------------------
// Item details: barcode, lead time, Tally name; barcode lookup
// ---------------------------------------------------------------------------
export type ItemDetails = { barcode: string | null; leadTimeDays: number; tallyName: string | null };

export async function getItemDetails(session: Session, itemId: string): Promise<ItemDetails> {
  if (session.demo) return { barcode: itemId === "demo-item-1" ? "8901234567890" : null, leadTimeDays: 7, tallyName: null };
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("items").select("barcode, lead_time_days, tally_name").eq("id", itemId).maybeSingle();
  const r = (data ?? {}) as Row;
  return { barcode: s(r.barcode), leadTimeDays: n(r.lead_time_days ?? 7), tallyName: s(r.tally_name) };
}

/** Camera scan: an item by barcode, else by SKU (case-insensitive). */
export async function findItemByCode(session: Session, code: string): Promise<string | null> {
  const clean = code.trim();
  if (!clean || clean.length > 64) return null;
  if (session.demo) return clean === "8901234567890" || clean.toUpperCase() === "CSF98" ? "demo-item-1" : null;
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("items").select("id").eq("tenant_id", session.tenant.id).eq("barcode", clean).limit(1);
  if (data?.length) return String((data[0] as Row).id);
  const { data: bySku } = await supabase.from("items").select("id").eq("tenant_id", session.tenant.id).ilike("sku", clean.replace(/[%_\\]/g, "")).limit(1);
  return bySku?.length ? String((bySku[0] as Row).id) : null;
}

// ---------------------------------------------------------------------------
// DASH-06 scheduled reports (the signed-in member's own)
// ---------------------------------------------------------------------------
export type ReportKind = "collections" | "sales" | "stock" | "actions";
export const REPORT_KINDS: ReportKind[] = ["collections", "sales", "stock", "actions"];
export type ReportSchedule = { report: ReportKind; frequency: "daily" | "weekly"; weekday: number; sendTime: string; active: boolean; lastSentOn: string | null };

export async function listMySchedules(session: Session): Promise<ReportSchedule[]> {
  if (session.demo) return [{ report: "collections", frequency: "weekly", weekday: 1, sendTime: "08:00", active: true, lastSentOn: null }];
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("report_schedules").select("*").eq("tenant_id", session.tenant.id).eq("user_id", session.user.id);
  return ((data ?? []) as Row[]).map((r) => ({
    report: r.report as ReportKind, frequency: r.frequency as "daily" | "weekly", weekday: n(r.weekday), sendTime: String(r.send_time).slice(0, 5),
    active: Boolean(r.active), lastSentOn: s(r.last_sent_on),
  }));
}

// ---------------------------------------------------------------------------
// TALLY-10 write-back
// ---------------------------------------------------------------------------
export type WritebackStatus = "pending" | "approved" | "sending" | "posted" | "failed" | "rejected";
export type Writeback = {
  id: string; kind: "receipt" | "sales_order"; sourceId: string; status: WritebackStatus; party: string | null; amount: number | null; label: string | null;
  requestedAt: string; decidedAt: string | null; reason: string | null; attempts: number; lastError: string | null; voucherNumber: string | null;
  postedAt: string | null; confirmedInTally: boolean; needsAttention: boolean;
};
export type WritebackSettings = { connected: boolean; enabled: boolean; bankLedger: string | null; salesLedger: string | null };

export async function getWritebackSettings(session: Session): Promise<WritebackSettings> {
  if (session.demo) return { connected: true, enabled: false, bankLedger: null, salesLedger: null };
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("tally_connectors").select("writeback_enabled, writeback_bank_ledger, writeback_sales_ledger")
    .eq("tenant_id", session.tenant.id).is("revoked_at", null).maybeSingle();
  const r = data as Row | null;
  return { connected: Boolean(r), enabled: Boolean(r?.writeback_enabled), bankLedger: s(r?.writeback_bank_ledger), salesLedger: s(r?.writeback_sales_ledger) };
}

export async function listWritebacks(session: Session): Promise<Writeback[]> {
  if (session.demo) {
    const now = new Date().toISOString();
    return [
      { id: "demo-w1", kind: "receipt", sourceId: "r1", status: "pending", party: "Patel Chemicals", amount: 1_50_000_00, label: "UTR 4471", requestedAt: now, decidedAt: null, reason: null, attempts: 0, lastError: null, voucherNumber: null, postedAt: null, confirmedInTally: false, needsAttention: false },
      { id: "demo-w2", kind: "sales_order", sourceId: "demo-o-1", status: "posted", party: "Mehta Industrial Traders", amount: 1_42_000_00, label: "SO/2026-27/0412", requestedAt: now, decidedAt: now, reason: null, attempts: 1, lastError: null, voucherNumber: "4471", postedAt: now, confirmedInTally: false, needsAttention: false },
    ];
  }
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("tally_writeback_status").select("*").eq("tenant_id", session.tenant.id).order("requested_at", { ascending: false }).limit(300);
  return ((data ?? []) as Row[]).map((w) => ({
    id: String(w.id), kind: w.kind as Writeback["kind"], sourceId: String(w.source_id), status: w.status as WritebackStatus, party: s(w.party),
    amount: w.amount_paise === null ? null : n(w.amount_paise), label: s(w.source_label), requestedAt: String(w.requested_at), decidedAt: s(w.decided_at),
    reason: s(w.reason), attempts: n(w.attempts), lastError: s(w.last_error), voucherNumber: s(w.tally_voucher_number), postedAt: s(w.posted_at),
    confirmedInTally: Boolean(w.confirmed_in_tally), needsAttention: Boolean(w.needs_attention),
  }));
}

/** Write-back state of one record, for the "Send to Tally" button on receipts and orders. */
export async function getWritebackFor(session: Session, kind: "receipt" | "sales_order", sourceId: string): Promise<WritebackStatus | null> {
  if (session.demo) return null;
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("tally_writebacks").select("status").eq("tenant_id", session.tenant.id).eq("kind", kind).eq("source_id", sourceId)
    .neq("status", "rejected").maybeSingle();
  return data ? ((data as Row).status as WritebackStatus) : null;
}

// ---------------------------------------------------------------------------
// Range figures for Q&A (deterministic; the AI only phrases them)
// ---------------------------------------------------------------------------
export type ReceiptsRange = { from: string; to: string; total: number; count: number; provisional: number; byMode: Record<string, number> };

export async function receiptsBetween(session: Session, from: string, to: string): Promise<ReceiptsRange> {
  if (session.demo) return { from, to, total: 6_45_000_00, count: 7, provisional: 1_20_000_00, byMode: { neft_rtgs: 4_80_000_00, upi: 45_000_00, cheque: 1_20_000_00 } };
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("receipts").select("amount_paise, status, mode")
    .eq("tenant_id", session.tenant.id).neq("status", "cancelled").is("matched_receipt_id", null)
    .gte("received_on", from).lte("received_on", to).limit(10000);
  const rows = (data ?? []) as Row[];
  const byMode: Record<string, number> = {};
  for (const r of rows) byMode[String(r.mode)] = (byMode[String(r.mode)] ?? 0) + n(r.amount_paise);
  return {
    from, to, count: rows.length,
    total: rows.reduce((a, r) => a + n(r.amount_paise), 0),
    provisional: rows.filter((r) => r.status === "provisional").reduce((a, r) => a + n(r.amount_paise), 0),
    byMode,
  };
}

export type SalesRange = { from: string; to: string; enquiries: number; quotations: number; quotationValue: number; orders: number; orderValue: number; dispatches: number };

export async function salesBetween(session: Session, from: string, to: string): Promise<SalesRange> {
  if (session.demo) return { from, to, enquiries: 14, quotations: 9, quotationValue: 38_40_000_00, orders: 5, orderValue: 21_75_000_00, dispatches: 6 };
  const supabase = await createSupabaseServerClient();
  const t = session.tenant.id;
  const [{ count: enquiries }, { data: quotes }, { data: orders }, { count: dispatches }] = await Promise.all([
    supabase.from("enquiries").select("id", { count: "exact", head: true }).eq("tenant_id", t).gte("created_at", `${from}T00:00:00`).lte("created_at", `${to}T23:59:59`),
    supabase.from("quotations").select("total_paise").eq("tenant_id", t).in("status", ["sent", "accepted", "rejected", "superseded"]).gte("quote_date", from).lte("quote_date", to).limit(10000),
    supabase.from("sales_orders").select("total_paise").eq("tenant_id", t).not("status", "in", "(draft,cancelled)").gte("order_date", from).lte("order_date", to).limit(10000),
    supabase.from("dispatches").select("id", { count: "exact", head: true }).eq("tenant_id", t).is("reversed_at", null).gte("dispatch_date", from).lte("dispatch_date", to),
  ]);
  const sum = (rows: unknown) => ((rows ?? []) as Row[]).reduce((a, r) => a + n(r.total_paise), 0);
  return {
    from, to, enquiries: enquiries ?? 0, quotations: (quotes ?? []).length, quotationValue: sum(quotes),
    orders: (orders ?? []).length, orderValue: sum(orders), dispatches: dispatches ?? 0,
  };
}

/** Write-back states for several records at once (receipts on a customer page). */
export async function getWritebackStatuses(session: Session, kind: "receipt" | "sales_order", ids: string[]): Promise<Map<string, WritebackStatus>> {
  if (session.demo || ids.length === 0) return new Map();
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("tally_writebacks").select("source_id, status").eq("tenant_id", session.tenant.id).eq("kind", kind)
    .in("source_id", ids.slice(0, 300)).neq("status", "rejected");
  return new Map(((data ?? []) as Row[]).map((r) => [String(r.source_id), r.status as WritebackStatus]));
}
