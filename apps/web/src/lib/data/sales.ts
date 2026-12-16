import "server-only";
import type { Session } from "@/lib/auth/session";
import { addDaysIso, todayIso } from "@/lib/format";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Read side of sales: items, enquiries, quotations, orders. RLS decides visibility. */

export type Item = { id: string; sku: string | null; name: string; unit: string; hsn: string | null; gstRate: number; defaultRate: number | null; archived: boolean; category?: string | null; minStock?: number | null };

export type Stage = "new" | "contacted" | "qualified" | "quotation_sent" | "negotiation" | "won" | "lost" | "on_hold";
export const OPEN_STAGES: Stage[] = ["new", "contacted", "qualified", "quotation_sent", "negotiation"];

export type Enquiry = {
  id: string;
  number: string;
  customerId: string | null;
  customerName: string;
  isProspect: boolean;
  prospectPhone: string | null;
  source: string;
  requirement: string;
  expectedValue: number | null;
  ownerId: string | null;
  stage: Stage;
  lostReason: string | null;
  nextFollowUpOn: string | null;
  createdAt: string;
};
export type EnquiryLine = { id: string; itemId: string | null; description: string; qty: number | null; unit: string | null };
export type EnquiryEvent = { id: string; kind: string; fromStage: string | null; toStage: string | null; note: string | null; nextFollowUpOn: string | null; actorId: string | null; occurredAt: string };

export type DocLine = {
  id: string;
  itemId: string | null;
  description: string;
  hsn: string | null;
  qty: number;
  unit: string;
  ratePaise: number;
  discountPct: number;
  gstRate: number;
  taxablePaise: number;
  taxPaise: number;
  dispatchedQty?: number;
  /** ORD-11: stock held for this order line. */
  reservedQty?: number;
};
export type Totals = { subtotal: number; discount: number; taxable: number; cgst: number; sgst: number; igst: number; total: number; interstate: boolean };

export type QuotationRow = {
  id: string;
  number: string;
  version: number;
  customerId: string;
  customerName: string;
  status: "draft" | "sent" | "accepted" | "rejected" | "superseded" | "cancelled" | "expired";
  quoteDate: string;
  validUntil: string;
  total: number;
  isLatest: boolean;
  enquiryId: string | null;
};
export type Quotation = QuotationRow & {
  terms: string | null;
  notes: string | null;
  totals: Totals;
  firstViewedAt: string | null;
  evidence: string | null;
  rejectReason: string | null;
  createdBy: string | null;
  lines: DocLine[];
  versions: { id: string; version: number; status: string }[];
  order: { id: string; number: string } | null;
  enquiryNumber: string | null;
};

export type OrderStatus = "draft" | "confirmed" | "in_progress" | "partially_dispatched" | "dispatched" | "completed" | "on_hold" | "cancelled";
export type OrderRow = { id: string; number: string; customerId: string; customerName: string; status: OrderStatus; orderDate: string; requestedDate: string | null; total: number; isDelayed: boolean };
export type Order = OrderRow & {
  customerPoRef: string | null;
  deliveryAddress: string | null;
  notes: string | null;
  totals: Totals;
  creditOverride: string | null;
  quotation: { id: string; number: string } | null;
  lines: DocLine[];
  events: { id: string; fromStatus: string | null; toStatus: string; note: string | null; actorId: string | null; occurredAt: string }[];
};

type Row = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const s = (v: unknown) => (v === null || v === undefined ? null : String(v));

async function customerNames(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)].filter(Boolean);
  if (unique.length === 0) return new Map();
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("customers").select("id, name").in("id", unique.slice(0, 300));
  return new Map(((data ?? []) as Row[]).map((r) => [String(r.id), String(r.name)]));
}

const toTotals = (r: Row): Totals => ({
  subtotal: n(r.subtotal_paise),
  discount: n(r.discount_paise),
  taxable: n(r.taxable_paise),
  cgst: n(r.cgst_paise),
  sgst: n(r.sgst_paise),
  igst: n(r.igst_paise),
  total: n(r.total_paise),
  interstate: Boolean(r.interstate),
});

const toLine = (r: Row): DocLine => ({
  id: String(r.id),
  itemId: s(r.item_id),
  description: String(r.description),
  hsn: s(r.hsn),
  qty: n(r.qty),
  unit: String(r.unit),
  ratePaise: n(r.rate_paise),
  discountPct: n(r.discount_pct),
  gstRate: n(r.gst_rate),
  taxablePaise: n(r.taxable_paise),
  taxPaise: n(r.tax_paise),
  dispatchedQty: r.dispatched_qty === undefined ? undefined : n(r.dispatched_qty),
  reservedQty: r.reserved_qty === undefined ? undefined : n(r.reserved_qty),
});

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------
export async function listItems(session: Session, includeArchived = false): Promise<Item[]> {
  if (session.demo) return DEMO.items;
  const supabase = await createSupabaseServerClient();
  let q = supabase.from("items").select("*").eq("tenant_id", session.tenant.id);
  if (!includeArchived) q = q.is("archived_at", null);
  const { data } = await q.order("name").limit(2000);
  return ((data ?? []) as Row[]).map((r) => ({
    id: String(r.id),
    sku: s(r.sku),
    name: String(r.name),
    unit: String(r.unit),
    hsn: s(r.hsn),
    gstRate: n(r.gst_rate),
    defaultRate: r.default_rate_paise === null ? null : n(r.default_rate_paise),
    archived: r.archived_at !== null,
    category: s(r.category),
    minStock: r.min_stock === null || r.min_stock === undefined ? null : n(r.min_stock),
  }));
}

// ---------------------------------------------------------------------------
// Enquiries
// ---------------------------------------------------------------------------
export type EnquiryView = "open" | "overdue" | "today" | "mine" | "closed";

function toEnquiry(r: Row, names: Map<string, string>): Enquiry {
  const customerId = s(r.customer_id);
  return {
    id: String(r.id),
    number: String(r.number),
    customerId,
    customerName: customerId ? (names.get(customerId) ?? "—") : String(r.prospect_name ?? "—"),
    isProspect: !customerId,
    prospectPhone: s(r.prospect_phone),
    source: String(r.source),
    requirement: String(r.requirement),
    expectedValue: r.expected_value_paise === null ? null : n(r.expected_value_paise),
    ownerId: s(r.owner_id),
    stage: r.stage as Stage,
    lostReason: s(r.lost_reason),
    nextFollowUpOn: s(r.next_follow_up_on),
    createdAt: String(r.created_at),
  };
}

export function filterEnquiries(rows: Enquiry[], view: EnquiryView, today: string, userId: string): Enquiry[] {
  switch (view) {
    case "overdue":
      return rows.filter((e) => OPEN_STAGES.includes(e.stage) && e.nextFollowUpOn !== null && e.nextFollowUpOn < today);
    case "today":
      return rows.filter((e) => OPEN_STAGES.includes(e.stage) && e.nextFollowUpOn === today);
    case "mine":
      return rows.filter((e) => e.ownerId === userId && e.stage !== "won" && e.stage !== "lost");
    case "closed":
      return rows.filter((e) => e.stage === "won" || e.stage === "lost");
    default:
      return rows.filter((e) => e.stage !== "won" && e.stage !== "lost");
  }
}

export async function listEnquiries(session: Session): Promise<Enquiry[]> {
  if (session.demo) return DEMO.enquiries();
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("enquiries").select("*").eq("tenant_id", session.tenant.id).order("created_at", { ascending: false }).limit(1000);
  const rows = (data ?? []) as Row[];
  const names = await customerNames(rows.map((r) => s(r.customer_id) ?? ""));
  return rows.map((r) => toEnquiry(r, names));
}

export async function getEnquiry(session: Session, id: string): Promise<{ enquiry: Enquiry; lines: EnquiryLine[]; events: EnquiryEvent[]; quotations: QuotationRow[] } | null> {
  if (session.demo) {
    const e = DEMO.enquiries().find((x) => x.id === id);
    return e ? { enquiry: e, lines: [], events: [{ id: "ev1", kind: "created", fromStage: null, toStage: "new", note: null, nextFollowUpOn: e.nextFollowUpOn, actorId: "demo", occurredAt: e.createdAt }], quotations: [] } : null;
  }
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const supabase = await createSupabaseServerClient();
  const [{ data: e }, { data: lines }, { data: events }, { data: quotes }] = await Promise.all([
    supabase.from("enquiries").select("*").eq("id", id).maybeSingle(),
    supabase.from("enquiry_lines").select("*").eq("enquiry_id", id).order("position"),
    supabase.from("enquiry_events").select("*").eq("enquiry_id", id).order("occurred_at", { ascending: false }),
    supabase.from("quotation_status").select("*").eq("enquiry_id", id).order("created_at", { ascending: false }),
  ]);
  if (!e || (e as Row).tenant_id !== session.tenant.id) return null;
  const names = await customerNames([s((e as Row).customer_id) ?? ""]);
  return {
    enquiry: toEnquiry(e as Row, names),
    lines: ((lines ?? []) as Row[]).map((l) => ({ id: String(l.id), itemId: s(l.item_id), description: String(l.description), qty: l.qty === null ? null : n(l.qty), unit: s(l.unit) })),
    events: ((events ?? []) as Row[]).map((v) => ({
      id: String(v.id),
      kind: String(v.kind),
      fromStage: s(v.from_stage),
      toStage: s(v.to_stage),
      note: s(v.note),
      nextFollowUpOn: s(v.next_follow_up_on),
      actorId: s(v.actor_id),
      occurredAt: String(v.occurred_at),
    })),
    quotations: ((quotes ?? []) as Row[]).map((q) => toQuotationRow(q, names)),
  };
}

// ---------------------------------------------------------------------------
// Quotations
// ---------------------------------------------------------------------------
export type QuotationView = "all" | "draft" | "sent" | "accepted" | "expired";

function toQuotationRow(r: Row, names: Map<string, string>): QuotationRow {
  return {
    id: String(r.id),
    number: String(r.number),
    version: n(r.version),
    customerId: String(r.customer_id),
    customerName: names.get(String(r.customer_id)) ?? "—",
    status: (r.effective_status ?? r.status) as QuotationRow["status"],
    quoteDate: String(r.quote_date),
    validUntil: String(r.valid_until),
    total: n(r.total_paise),
    isLatest: r.is_latest === undefined ? true : Boolean(r.is_latest),
    enquiryId: s(r.enquiry_id),
  };
}

export async function listQuotations(session: Session, view: QuotationView, customerId?: string): Promise<QuotationRow[]> {
  if (session.demo) return DEMO.quotations().filter((q) => view === "all" || q.status === view);
  const supabase = await createSupabaseServerClient();
  let q = supabase.from("quotation_status").select("*").eq("tenant_id", session.tenant.id);
  if (customerId) q = q.eq("customer_id", customerId);
  const { data } = await q.order("created_at", { ascending: false }).limit(500);
  const rows = (data ?? []) as Row[];
  const names = await customerNames(rows.map((r) => String(r.customer_id)));
  return rows
    .map((r) => toQuotationRow(r, names))
    .filter((r) => r.isLatest || view !== "all")
    .filter((r) => view === "all" || r.status === view);
}

export async function getQuotation(session: Session, id: string): Promise<Quotation | null> {
  if (session.demo) return DEMO.quotation(id);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const supabase = await createSupabaseServerClient();
  const { data: q } = await supabase.from("quotation_status").select("*").eq("id", id).maybeSingle();
  const r = q as Row | null;
  if (!r || r.tenant_id !== session.tenant.id) return null;
  const [{ data: lines }, { data: versions }, { data: order }, { data: enquiry }] = await Promise.all([
    supabase.from("quotation_lines").select("*").eq("quotation_id", id).order("position"),
    supabase.from("quotations").select("id, version, status").eq("tenant_id", session.tenant.id).eq("number", String(r.number)).order("version"),
    supabase.from("sales_orders").select("id, number").in("quotation_id", [id]).maybeSingle(),
    r.enquiry_id ? supabase.from("enquiries").select("number").eq("id", String(r.enquiry_id)).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const names = await customerNames([String(r.customer_id)]);
  return {
    ...toQuotationRow(r, names),
    terms: s(r.terms),
    notes: s(r.notes),
    totals: toTotals(r),
    firstViewedAt: s(r.first_viewed_at),
    evidence: s(r.evidence),
    rejectReason: s(r.reject_reason),
    createdBy: s(r.created_by),
    lines: ((lines ?? []) as Row[]).map(toLine),
    versions: ((versions ?? []) as Row[]).map((v) => ({ id: String(v.id), version: n(v.version), status: String(v.status) })),
    order: order ? { id: String((order as Row).id), number: String((order as Row).number) } : null,
    enquiryNumber: enquiry ? String((enquiry as Row).number) : null,
  };
}

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------
export type OrderView = "open" | "delayed" | "draft" | "closed";

function toOrderRow(r: Row, names: Map<string, string>): OrderRow {
  return {
    id: String(r.id),
    number: String(r.number),
    customerId: String(r.customer_id),
    customerName: names.get(String(r.customer_id)) ?? "—",
    status: r.status as OrderStatus,
    orderDate: String(r.order_date),
    requestedDate: s(r.requested_date),
    total: n(r.total_paise),
    isDelayed: Boolean(r.is_delayed),
  };
}

export async function listOrders(session: Session, view: OrderView, customerId?: string): Promise<OrderRow[]> {
  const filter = (rows: OrderRow[]) =>
    rows.filter((o) =>
      view === "delayed" ? o.isDelayed
      : view === "draft" ? o.status === "draft"
      : view === "closed" ? o.status === "completed" || o.status === "cancelled"
      : !["draft", "completed", "cancelled"].includes(o.status),
    );
  if (session.demo) return filter(DEMO.orders());
  const supabase = await createSupabaseServerClient();
  let q = supabase.from("order_status").select("*").eq("tenant_id", session.tenant.id);
  if (customerId) q = q.eq("customer_id", customerId);
  const { data } = await q.order("created_at", { ascending: false }).limit(500);
  const rows = (data ?? []) as Row[];
  const names = await customerNames(rows.map((r) => String(r.customer_id)));
  return filter(rows.map((r) => toOrderRow(r, names)));
}

export async function getOrder(session: Session, id: string): Promise<Order | null> {
  if (session.demo) return DEMO.order(id);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const supabase = await createSupabaseServerClient();
  const { data: o } = await supabase.from("order_status").select("*").eq("id", id).maybeSingle();
  const r = o as Row | null;
  if (!r || r.tenant_id !== session.tenant.id) return null;
  const [{ data: lines }, { data: events }, { data: quote }] = await Promise.all([
    supabase.from("sales_order_lines").select("*").eq("order_id", id).order("position"),
    supabase.from("order_events").select("*").eq("order_id", id).order("occurred_at", { ascending: false }),
    r.quotation_id ? supabase.from("quotations").select("id, number, version").eq("id", String(r.quotation_id)).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const names = await customerNames([String(r.customer_id)]);
  const qr = quote as Row | null;
  return {
    ...toOrderRow(r, names),
    customerPoRef: s(r.customer_po_ref),
    deliveryAddress: s(r.delivery_address),
    notes: s(r.notes),
    totals: toTotals(r),
    creditOverride: s(r.credit_override),
    quotation: qr ? { id: String(qr.id), number: `${qr.number} v${qr.version}` } : null,
    lines: ((lines ?? []) as Row[]).map(toLine),
    events: ((events ?? []) as Row[]).map((e) => ({ id: String(e.id), fromStatus: s(e.from_status), toStatus: String(e.to_status), note: s(e.note), actorId: s(e.actor_id), occurredAt: String(e.occurred_at) })),
  };
}

export type SalesSettings = { prefixes: { enquiry: string; quotation: string; order: string }; validityDays: number; terms: string | null; creditOverdueDays: number };

export async function getSalesSettings(session: Session): Promise<SalesSettings> {
  if (session.demo) return { prefixes: { enquiry: "EN", quotation: "QT", order: "SO" }, validityDays: 7, terms: "Ex-works Ankleshwar. Payment 30 days from LR date. Freight: to pay.", creditOverdueDays: 60 };
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("tenants").select("doc_prefixes, quote_validity_days, default_quote_terms, credit_overdue_days").eq("id", session.tenant.id).single();
  const r = (data ?? {}) as Row;
  const p = (r.doc_prefixes ?? {}) as Record<string, string>;
  return {
    prefixes: { enquiry: p.enquiry ?? "EN", quotation: p.quotation ?? "QT", order: p.order ?? "SO" },
    validityDays: n(r.quote_validity_days) || 7,
    terms: s(r.default_quote_terms),
    creditOverdueDays: n(r.credit_overdue_days) || 60,
  };
}

// ---------------------------------------------------------------------------
// Demo data (from the Stitch screens)
// ---------------------------------------------------------------------------
const DEMO = (() => {
  const today = () => todayIso("Asia/Kolkata");
  const items: Item[] = [
    { id: "demo-item-1", sku: "CSF98", name: "Caustic Soda Flakes 98%", unit: "kg", hsn: "28151110", gstRate: 18, defaultRate: 9200, archived: false },
    { id: "demo-item-2", sku: "SAL", name: "Soda Ash Light", unit: "kg", hsn: "28362020", gstRate: 18, defaultRate: 3980, archived: false },
    { id: "demo-item-3", sku: "SA98", name: "Sulphuric Acid 98%", unit: "kg", hsn: "28070010", gstRate: 18, defaultRate: 1150, archived: false },
    { id: "demo-item-4", sku: "TOL", name: "Toluene", unit: "KL", hsn: "29023000", gstRate: 18, defaultRate: 8400000, archived: false },
  ];
  const e = (i: number, name: string, req: string, value: number, stage: Stage, next: number | null, extra: Partial<Enquiry> = {}): Enquiry => ({
    id: `demo-enq-${i}`,
    number: `EN/2026-27/00${40 + i}`,
    customerId: extra.isProspect ? null : `demo-c${(i % 7) + 1}`,
    customerName: name,
    isProspect: false,
    prospectPhone: null,
    source: i % 2 ? "whatsapp" : "phone",
    requirement: req,
    expectedValue: value * 100,
    ownerId: i % 2 ? "demo" : "demo-collector",
    stage,
    lostReason: stage === "lost" ? "Price" : null,
    nextFollowUpOn: next === null ? null : addDaysIso(today(), next),
    createdAt: `${addDaysIso(today(), -i * 2)}T05:00:00.000Z`,
    ...extra,
  });
  const enquiries = () => [
    e(1, "Baroda Petrochem", "Toluene · 10 KL", 840000, "new", -1, { isProspect: true, customerId: null }),
    e(2, "Kiran Packaging", "Ethyl Acetate · 4 MT", 320000, "new", 0),
    e(3, "Shree Ganesh Polymers", "Caustic Soda · 12 MT", 540000, "contacted", -2),
    e(4, "Navrang Dyes", "Acetic Acid · 8 MT", 415000, "qualified", 1),
    e(5, "Patel Chemicals", "Caustic Soda · 10 MT", 935000, "quotation_sent", 2),
    e(6, "Ambica Solvents", "Methanol · 6 KL", 280000, "quotation_sent", -1),
    e(7, "Mehta Industrial Traders", "Sulphuric Acid · 20 MT", 390000, "negotiation", 0),
    e(8, "Bharuch Resins Pvt. Ltd.", "Soda Ash · 15 MT", 480000, "won", null),
    e(9, "Surat Textile Aux", "Hydrogen Peroxide", 100000, "lost", null, { isProspect: true, customerId: null }),
  ];
  const quotations = (): QuotationRow[] => [
    { id: "demo-q-1", number: "QT/2026-27/0087", version: 2, customerId: "demo-c1", customerName: "Patel Chemicals", status: "draft", quoteDate: today(), validUntil: addDaysIso(today(), 7), total: 1_103_300_00, isLatest: true, enquiryId: "demo-enq-5" },
    { id: "demo-q-2", number: "QT/2026-27/0071", version: 1, customerId: "demo-c3", customerName: "Mehta Industrial Traders", status: "accepted", quoteDate: addDaysIso(today(), -6), validUntil: addDaysIso(today(), 1), total: 135_700_00, isLatest: true, enquiryId: null },
  ];
  const caustic: DocLine = { id: "l1", itemId: "demo-item-1", description: "Caustic Soda Flakes 98%", hsn: "28151110", qty: 8000, unit: "kg", ratePaise: 9200, discountPct: 0, gstRate: 18, taxablePaise: 736_000_00, taxPaise: 132_480_00 };
  const sodaLine: DocLine = { id: "l2", itemId: "demo-item-2", description: "Soda Ash Light", hsn: "28362020", qty: 5000, unit: "kg", ratePaise: 3980, discountPct: 0, gstRate: 18, taxablePaise: 199_000_00, taxPaise: 35_820_00 };
  const quotation = (id: string): Quotation | null => {
    const row = quotations().find((q) => q.id === id);
    if (!row) return null;
    const lines = id === "demo-q-1" ? [caustic, sodaLine] : [{ ...caustic, id: "l3", description: "Sulphuric Acid 98% (HDPE drums)", itemId: "demo-item-3", hsn: "28070010", qty: 10000, ratePaise: 1150, taxablePaise: 115_000_00, taxPaise: 20_700_00 }];
    const taxable = lines.reduce((sum, l) => sum + l.taxablePaise, 0);
    const tax = lines.reduce((sum, l) => sum + l.taxPaise, 0);
    return {
      ...row,
      terms: "Ex-works Ankleshwar. Payment 30 days from LR date. Freight: to pay.",
      notes: null,
      totals: { subtotal: taxable, discount: 0, taxable, cgst: tax / 2, sgst: tax / 2, igst: 0, total: taxable + tax, interstate: false },
      firstViewedAt: null,
      evidence: row.status === "accepted" ? "PO #MIT/26-27/118" : null,
      rejectReason: null,
      createdBy: "demo",
      lines,
      versions: row.version === 2 ? [{ id: "demo-q-1-v1", version: 1, status: "superseded" }, { id, version: 2, status: row.status }] : [{ id, version: 1, status: row.status }],
      order: row.status === "accepted" ? { id: "demo-o-1", number: "SO/2026-27/0412" } : null,
      enquiryNumber: row.enquiryId ? "EN/2026-27/0045" : null,
    };
  };
  const orders = (): OrderRow[] => [
    { id: "demo-o-1", number: "SO/2026-27/0412", customerId: "demo-c3", customerName: "Mehta Industrial Traders", status: "confirmed", orderDate: addDaysIso(today(), -4), requestedDate: addDaysIso(today(), -1), total: 135_700_00, isDelayed: true },
    { id: "demo-o-2", number: "SO/2026-27/0398", customerId: "demo-c1", customerName: "Patel Chemicals", status: "in_progress", orderDate: addDaysIso(today(), -14), requestedDate: addDaysIso(today(), 3), total: 234_820_00, isDelayed: false },
  ];
  const order = (id: string): Order | null => {
    const row = orders().find((o) => o.id === id);
    if (!row) return null;
    const q = quotation("demo-q-2")!;
    return {
      ...row,
      customerPoRef: "PO #MIT/26-27/118",
      deliveryAddress: "Plot 22, GIDC Bharuch",
      notes: null,
      totals: q.totals,
      creditOverride: null,
      quotation: id === "demo-o-1" ? { id: "demo-q-2", number: "QT/2026-27/0071 v1" } : null,
      lines: q.lines.map((l) => ({ ...l, dispatchedQty: 0 })),
      events: [
        { id: "oe2", fromStatus: "draft", toStatus: "confirmed", note: null, actorId: "demo", occurredAt: `${row.orderDate}T06:00:00.000Z` },
        { id: "oe1", fromStatus: null, toStatus: "draft", note: "From QT/2026-27/0071 v1", actorId: "demo", occurredAt: `${row.orderDate}T05:00:00.000Z` },
      ],
    };
  };
  return { items, enquiries, quotations, quotation, orders, order };
})();

export type CustomerOption = { id: string; name: string; city: string | null; interstate: boolean };

/** Customers for pickers, with whether a supply to them is interstate (for the GST estimate). */
export async function listCustomerOptions(session: Session): Promise<CustomerOption[]> {
  if (session.demo) {
    return [
      { id: "demo-c1", name: "Patel Chemicals", city: "Ankleshwar", interstate: false },
      { id: "demo-c2", name: "Shree Ganesh Polymers", city: "Vapi", interstate: false },
      { id: "demo-c3", name: "Mehta Industrial Traders", city: "Bharuch", interstate: false },
    ];
  }
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("customers").select("id, name, city, state_code").eq("tenant_id", session.tenant.id).is("archived_at", null).order("name").limit(2000);
  const ours = session.tenant.state_code;
  return ((data ?? []) as Row[]).map((c) => ({
    id: String(c.id),
    name: String(c.name),
    city: s(c.city),
    interstate: Boolean(ours && c.state_code && c.state_code !== ours),
  }));
}
