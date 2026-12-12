import "server-only";
import type { Session } from "@/lib/auth/session";
import { addDaysIso, todayIso } from "@/lib/format";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { DocLine, Totals } from "./sales";

/** Phase 7 (R1.1 Operate): suppliers, purchase orders, godowns, batches and job work. */

type Row = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const s = (v: unknown) => (v === null || v === undefined ? null : String(v));
const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

// ---------------------------------------------------------------------------
// Suppliers (CRM-02)
// ---------------------------------------------------------------------------
export type Supplier = {
  id: string; name: string; code: string | null; gstin: string | null; stateCode: string | null; address: string | null; city: string | null;
  contactName: string | null; phone: string | null; email: string | null; paymentTermsDays: number; isJobWorker: boolean; notes: string | null; archived: boolean;
};

const toSupplier = (r: Row): Supplier => ({
  id: String(r.id), name: String(r.name), code: s(r.code), gstin: s(r.gstin), stateCode: s(r.state_code), address: s(r.address), city: s(r.city),
  contactName: s(r.contact_name), phone: s(r.phone), email: s(r.email), paymentTermsDays: n(r.payment_terms_days), isJobWorker: Boolean(r.is_job_worker),
  notes: s(r.notes), archived: r.archived_at !== null && r.archived_at !== undefined,
});

const DEMO_SUPPLIERS: Supplier[] = [
  { id: "demo-s1", name: "Gujarat Alkalies Traders", code: "GAT", gstin: "24AAACG1234F1Z5", stateCode: "24", address: "GIDC Dahej", city: "Bharuch", contactName: "Nilesh Shah", phone: "9824012345", email: null, paymentTermsDays: 30, isJobWorker: false, notes: null, archived: false },
  { id: "demo-s2", name: "Shiv Shakti Processors", code: "SSP", gstin: "24AAKFS5678K1Z2", stateCode: "24", address: "Plot 212, GIDC Panoli", city: "Ankleshwar", contactName: "Ramesh Patel", phone: "9879098765", email: null, paymentTermsDays: 15, isJobWorker: true, notes: "Drying and milling", archived: false },
  { id: "demo-s3", name: "Deccan Packaging Pvt Ltd", code: "DPP", gstin: "27AADCD4321M1Z9", stateCode: "27", address: "MIDC Tarapur", city: "Palghar", contactName: null, phone: null, email: "sales@example.com", paymentTermsDays: 45, isJobWorker: false, notes: null, archived: false },
];

export async function listSuppliers(session: Session, includeArchived = false): Promise<Supplier[]> {
  if (session.demo) return DEMO_SUPPLIERS;
  const supabase = await createSupabaseServerClient();
  let q = supabase.from("suppliers").select("*").eq("tenant_id", session.tenant.id);
  if (!includeArchived) q = q.is("archived_at", null);
  const { data } = await q.order("name").limit(2000);
  return ((data ?? []) as Row[]).map(toSupplier);
}

export async function getSupplier(session: Session, id: string): Promise<Supplier | null> {
  if (session.demo) return DEMO_SUPPLIERS.find((x) => x.id === id) ?? null;
  if (!isUuid(id)) return null;
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("suppliers").select("*").eq("id", id).maybeSingle();
  return data && (data as Row).tenant_id === session.tenant.id ? toSupplier(data as Row) : null;
}

// ---------------------------------------------------------------------------
// Purchase orders (PUR-01…06)
// ---------------------------------------------------------------------------
export type PoStatus = "draft" | "approved" | "sent" | "partially_received" | "received" | "closed" | "cancelled";
export type PoView = "open" | "overdue" | "draft" | "closed";
export const PO_VIEWS: PoView[] = ["open", "overdue", "draft", "closed"];
export type PoRow = { id: string; number: string; supplierId: string; supplierName: string; status: PoStatus; orderDate: string; expectedDate: string | null; total: number; isOverdue: boolean };
export type PoLine = DocLine & { receivedQty: number; batchTracked: boolean };
export type GoodsReceipt = { id: string; number: string; receivedOn: string; locationName: string; invoiceRef: string | null; overrideReason: string | null; lines: { poLineId: string; qty: number; batchNo: string | null }[] };
export type PurchaseOrder = PoRow & {
  terms: string | null; notes: string | null; totals: Totals; lines: PoLine[]; receipts: GoodsReceipt[];
  events: { id: string; fromStatus: string | null; toStatus: string; note: string | null; actorId: string | null; occurredAt: string }[];
};

const toTotals = (r: Row): Totals => ({
  subtotal: n(r.subtotal_paise), discount: n(r.discount_paise), taxable: n(r.taxable_paise), cgst: n(r.cgst_paise),
  sgst: n(r.sgst_paise), igst: n(r.igst_paise), total: n(r.total_paise), interstate: Boolean(r.interstate),
});

const toPoRow = (r: Row, names: Map<string, string>): PoRow => ({
  id: String(r.id), number: String(r.number), supplierId: String(r.supplier_id), supplierName: names.get(String(r.supplier_id)) ?? "—",
  status: r.status as PoStatus, orderDate: String(r.order_date), expectedDate: s(r.expected_date), total: n(r.total_paise), isOverdue: Boolean(r.is_overdue),
});

export function filterPos(rows: PoRow[], view: PoView): PoRow[] {
  return rows.filter((p) =>
    view === "overdue" ? p.isOverdue
    : view === "draft" ? p.status === "draft"
    : view === "closed" ? ["received", "closed", "cancelled"].includes(p.status)
    : ["approved", "sent", "partially_received"].includes(p.status),
  );
}

async function supplierNames(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)].filter(Boolean);
  if (unique.length === 0) return new Map();
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("suppliers").select("id, name").in("id", unique.slice(0, 300));
  return new Map(((data ?? []) as Row[]).map((r) => [String(r.id), String(r.name)]));
}

function demoPos(today: string): PurchaseOrder[] {
  const line = (id: string, description: string, qty: number, rate: number, received: number, batchTracked = false): PoLine => {
    const taxable = Math.round(qty * rate);
    return { id, itemId: "demo-item-1", description, hsn: "2815", qty, unit: "kg", ratePaise: rate, discountPct: 0, gstRate: 18, taxablePaise: taxable, taxPaise: Math.round(taxable * 0.18), receivedQty: received, batchTracked };
  };
  const lines1 = [line("pl1", "Caustic Soda Lye 48%", 4000, 2850, 2000, true)];
  const lines2 = [line("pl2", "HDPE Drums 250 L", 200, 78000, 0)];
  const totals = (lines: PoLine[], interstate: boolean): Totals => {
    const taxable = lines.reduce((a, l) => a + l.taxablePaise, 0);
    const tax = lines.reduce((a, l) => a + l.taxPaise, 0);
    return { subtotal: taxable, discount: 0, taxable, cgst: interstate ? 0 : tax / 2, sgst: interstate ? 0 : tax / 2, igst: interstate ? tax : 0, total: taxable + tax, interstate };
  };
  return [
    {
      id: "demo-po-1", number: "PO/2026-27/0031", supplierId: "demo-s1", supplierName: "Gujarat Alkalies Traders", status: "partially_received",
      orderDate: addDaysIso(today, -9), expectedDate: addDaysIso(today, -2), total: totals(lines1, false).total, isOverdue: true,
      terms: "Delivery at our Ankleshwar godown. Payment 30 days.", notes: null, totals: totals(lines1, false), lines: lines1,
      receipts: [{ id: "demo-grn-1", number: "GRN/2026-27/0019", receivedOn: addDaysIso(today, -3), locationName: "Main godown", invoiceRef: "GAT/4471", overrideReason: null, lines: [{ poLineId: "pl1", qty: 2000, batchNo: "CSL-2612-A" }] }],
      events: [
        { id: "pe2", fromStatus: "approved", toStatus: "sent", note: "Shared with supplier", actorId: "demo", occurredAt: `${addDaysIso(today, -9)}T06:00:00.000Z` },
        { id: "pe1", fromStatus: "draft", toStatus: "approved", note: null, actorId: "demo", occurredAt: `${addDaysIso(today, -9)}T05:30:00.000Z` },
      ],
    },
    {
      id: "demo-po-2", number: "PO/2026-27/0032", supplierId: "demo-s3", supplierName: "Deccan Packaging Pvt Ltd", status: "draft",
      orderDate: today, expectedDate: addDaysIso(today, 7), total: totals(lines2, true).total, isOverdue: false,
      terms: null, notes: null, totals: totals(lines2, true), lines: lines2, receipts: [], events: [],
    },
  ];
}

export async function listPurchaseOrders(session: Session, view: PoView, supplierId?: string): Promise<PoRow[]> {
  if (session.demo) return filterPos(demoPos(todayIso(session.tenant.timezone)), view);
  const supabase = await createSupabaseServerClient();
  let q = supabase.from("purchase_order_status").select("*").eq("tenant_id", session.tenant.id);
  if (supplierId) q = q.eq("supplier_id", supplierId);
  const { data } = await q.order("created_at", { ascending: false }).limit(500);
  const rows = (data ?? []) as Row[];
  const names = await supplierNames(rows.map((r) => String(r.supplier_id)));
  return filterPos(rows.map((r) => toPoRow(r, names)), view);
}

export async function getPurchaseOrder(session: Session, id: string): Promise<PurchaseOrder | null> {
  if (session.demo) return demoPos(todayIso(session.tenant.timezone)).find((p) => p.id === id) ?? null;
  if (!isUuid(id)) return null;
  const supabase = await createSupabaseServerClient();
  const { data: p } = await supabase.from("purchase_order_status").select("*").eq("id", id).maybeSingle();
  const r = p as Row | null;
  if (!r || r.tenant_id !== session.tenant.id) return null;
  const [{ data: lines }, { data: events }, { data: grns }] = await Promise.all([
    supabase.from("purchase_order_lines").select("*, item:items(batch_tracked)").eq("po_id", id).order("position"),
    supabase.from("po_events").select("*").eq("po_id", id).order("occurred_at", { ascending: false }),
    supabase.from("goods_receipts").select("*, location:locations(name), lines:goods_receipt_lines(po_line_id, qty, batch:batches(batch_no))").eq("po_id", id).order("created_at", { ascending: false }),
  ]);
  const names = await supplierNames([String(r.supplier_id)]);
  return {
    ...toPoRow(r, names),
    terms: s(r.terms),
    notes: s(r.notes),
    totals: toTotals(r),
    lines: ((lines ?? []) as Row[]).map((l) => ({
      id: String(l.id), itemId: s(l.item_id), description: String(l.description), hsn: s(l.hsn), qty: n(l.qty), unit: String(l.unit),
      ratePaise: n(l.rate_paise), discountPct: n(l.discount_pct), gstRate: n(l.gst_rate), taxablePaise: n(l.taxable_paise), taxPaise: n(l.tax_paise),
      receivedQty: n(l.received_qty), batchTracked: Boolean((l.item as Row | null)?.batch_tracked),
    })),
    receipts: ((grns ?? []) as Row[]).map((g) => ({
      id: String(g.id), number: String(g.number), receivedOn: String(g.received_on), locationName: String((g.location as Row | null)?.name ?? "—"),
      invoiceRef: s(g.supplier_invoice_ref), overrideReason: s(g.override_reason),
      lines: ((g.lines ?? []) as Row[]).map((x) => ({ poLineId: String(x.po_line_id), qty: n(x.qty), batchNo: s((x.batch as Row | null)?.batch_no) })),
    })),
    events: ((events ?? []) as Row[]).map((e) => ({ id: String(e.id), fromStatus: s(e.from_status), toStatus: String(e.to_status), note: s(e.note), actorId: s(e.actor_id), occurredAt: String(e.occurred_at) })),
  };
}

// ---------------------------------------------------------------------------
// Godowns and batches (INV-08/09)
// ---------------------------------------------------------------------------
export type Location = { id: string; name: string; kind: "godown" | "job_worker" | "virtual"; isDefault: boolean };

export async function listLocations(session: Session, kind: "godown" | "all" = "godown"): Promise<Location[]> {
  if (session.demo) {
    const all: Location[] = [
      { id: "demo-l1", name: "Main godown", kind: "godown", isDefault: true },
      { id: "demo-l2", name: "Panoli yard", kind: "godown", isDefault: false },
      { id: "demo-l3", name: "At job worker: Shiv Shakti Processors", kind: "job_worker", isDefault: false },
    ];
    return kind === "godown" ? all.filter((l) => l.kind === "godown") : all;
  }
  const supabase = await createSupabaseServerClient();
  let q = supabase.from("locations").select("id, name, kind, is_default").eq("tenant_id", session.tenant.id).is("archived_at", null);
  if (kind === "godown") q = q.eq("kind", "godown");
  const { data } = await q.order("is_default", { ascending: false }).order("name");
  return ((data ?? []) as Row[]).map((l) => ({ id: String(l.id), name: String(l.name), kind: l.kind as Location["kind"], isDefault: Boolean(l.is_default) }));
}

export type BatchStock = { itemId: string; locationId: string; locationName: string; locationKind: string; batchId: string | null; batchNo: string | null; mfgDate: string | null; expiryDate: string | null; onHand: number; isExpired: boolean };

export async function listBatchStock(session: Session, itemId?: string): Promise<BatchStock[]> {
  if (session.demo) {
    if (itemId && itemId !== "demo-item-1") return [{ itemId: itemId, locationId: "demo-l1", locationName: "Main godown", locationKind: "godown", batchId: null, batchNo: null, mfgDate: null, expiryDate: null, onHand: 9500, isExpired: false }];
    const today = todayIso(session.tenant.timezone);
    return [
      { itemId: "demo-item-1", locationId: "demo-l1", locationName: "Main godown", locationKind: "godown", batchId: "b1", batchNo: "CSF-2610-B", mfgDate: addDaysIso(today, -60), expiryDate: addDaysIso(today, 20), onHand: 700, isExpired: false },
      { itemId: "demo-item-1", locationId: "demo-l2", locationName: "Panoli yard", locationKind: "godown", batchId: "b2", batchNo: "CSF-2612-A", mfgDate: addDaysIso(today, -10), expiryDate: addDaysIso(today, 350), onHand: 500, isExpired: false },
      { itemId: "demo-item-1", locationId: "demo-l3", locationName: "At job worker: Shiv Shakti Processors", locationKind: "job_worker", batchId: "b2", batchNo: "CSF-2612-A", mfgDate: addDaysIso(today, -10), expiryDate: addDaysIso(today, 350), onHand: 300, isExpired: false },
    ];
  }
  const supabase = await createSupabaseServerClient();
  let q = supabase.from("batch_stock").select("*").eq("tenant_id", session.tenant.id);
  if (itemId) q = q.eq("item_id", itemId);
  const { data } = await q.order("expiry_date", { ascending: true, nullsFirst: false }).limit(2000);
  return ((data ?? []) as Row[]).map((b) => ({
    itemId: String(b.item_id), locationId: String(b.location_id), locationName: String(b.location_name), locationKind: String(b.location_kind),
    batchId: s(b.batch_id), batchNo: s(b.batch_no), mfgDate: s(b.mfg_date), expiryDate: s(b.expiry_date), onHand: n(b.on_hand), isExpired: Boolean(b.is_expired),
  }));
}

/** Extra stock facts for an item (job-worker stock and whether batches are tracked). */
export async function getItemOperate(session: Session, itemId: string): Promise<{ atJobWorkers: number; batchTracked: boolean; hasStock: boolean }> {
  if (session.demo) return { atJobWorkers: itemId === "demo-item-1" ? 300 : 0, batchTracked: itemId === "demo-item-1", hasStock: true };
  if (!isUuid(itemId)) return { atJobWorkers: 0, batchTracked: false, hasStock: false };
  const supabase = await createSupabaseServerClient();
  const [{ data }, { count }] = await Promise.all([
    supabase.from("item_stock").select("at_job_workers, batch_tracked").eq("item_id", itemId).maybeSingle(),
    supabase.from("stock_movements").select("id", { count: "exact", head: true }).eq("item_id", itemId),
  ]);
  const r = (data ?? {}) as Row;
  return { atJobWorkers: n(r.at_job_workers), batchTracked: Boolean(r.batch_tracked), hasStock: (count ?? 0) > 0 };
}

// ---------------------------------------------------------------------------
// Job work (JOB-01…05)
// ---------------------------------------------------------------------------
export type JobWorkPending = {
  challanId: string; number: string; supplierId: string; supplierName: string; process: string; sentOn: string; expectedReturnOn: string | null;
  lineId: string; itemId: string; itemName: string; unit: string; pending: number; daysOut: number; returnDeadline: string; isOverdue: boolean; deadlineNear: boolean;
};
export type ChallanStatus = "open" | "partially_returned" | "closed" | "cancelled";
export type ChallanRow = { id: string; number: string; supplierId: string; supplierName: string; process: string; sentOn: string; expectedReturnOn: string | null; status: ChallanStatus };
export type Challan = ChallanRow & {
  fromLocationName: string; chargesRef: string | null; notes: string | null; vehicleNo: string | null; returnDays: number;
  supplier: { gstin: string | null; address: string | null };
  lines: { id: string; itemId: string; itemName: string; hsn: string | null; qtySent: number; unitSent: string; baseUnit: string; qtyBase: number; settled: number; scrap: number }[];
  returns: { id: string; lineId: string; receivedOn: string; consumed: number; scrap: number; outputItemName: string | null; outputQty: number | null; outputUnit: string | null; notes: string | null }[];
};

function demoChallan(today: string): Challan {
  return {
    id: "demo-jw-1", number: "JW/2026-27/0007", supplierId: "demo-s2", supplierName: "Shiv Shakti Processors", process: "Drying and milling",
    sentOn: addDaysIso(today, -340), expectedReturnOn: addDaysIso(today, -320), status: "partially_returned",
    fromLocationName: "Main godown", chargesRef: "₹4.50/kg", notes: null, vehicleNo: "GJ-16-AX-1182", returnDays: 365,
    supplier: { gstin: "24AAKFS5678K1Z2", address: "Plot 212, GIDC Panoli" },
    lines: [{ id: "jl1", itemId: "demo-item-1", itemName: "Caustic Soda Flakes 98%", hsn: "2815", qtySent: 1000, unitSent: "kg", baseUnit: "kg", qtyBase: 1000, settled: 680, scrap: 20 }],
    returns: [{ id: "jr1", lineId: "jl1", receivedOn: addDaysIso(today, -300), consumed: 680, scrap: 20, outputItemName: "Caustic Soda Flakes 98%", outputQty: 680, outputUnit: "kg", notes: null }],
  };
}

export async function listJobWorkPending(session: Session): Promise<JobWorkPending[]> {
  if (session.demo) {
    const c = demoChallan(todayIso(session.tenant.timezone));
    return [{ challanId: c.id, number: c.number, supplierId: c.supplierId, supplierName: c.supplierName, process: c.process, sentOn: c.sentOn, expectedReturnOn: c.expectedReturnOn, lineId: "jl1", itemId: "demo-item-1", itemName: "Caustic Soda Flakes 98%", unit: "kg", pending: 300, daysOut: 340, returnDeadline: addDaysIso(c.sentOn, 365), isOverdue: true, deadlineNear: true }];
  }
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("job_work_pending").select("*").eq("tenant_id", session.tenant.id).order("sent_on").limit(1000);
  return ((data ?? []) as Row[]).map((r) => ({
    challanId: String(r.challan_id), number: String(r.number), supplierId: String(r.supplier_id), supplierName: String(r.supplier_name), process: String(r.process),
    sentOn: String(r.sent_on), expectedReturnOn: s(r.expected_return_on), lineId: String(r.line_id), itemId: String(r.item_id), itemName: String(r.item_name),
    unit: String(r.base_unit), pending: n(r.pending_base), daysOut: n(r.days_out), returnDeadline: String(r.return_deadline), isOverdue: Boolean(r.is_overdue), deadlineNear: Boolean(r.deadline_near),
  }));
}

export async function listChallans(session: Session): Promise<ChallanRow[]> {
  if (session.demo) return [demoChallan(todayIso(session.tenant.timezone))];
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("job_work_challans").select("*, supplier:suppliers(name)").eq("tenant_id", session.tenant.id).order("created_at", { ascending: false }).limit(300);
  return ((data ?? []) as Row[]).map((c) => ({
    id: String(c.id), number: String(c.number), supplierId: String(c.supplier_id), supplierName: String((c.supplier as Row | null)?.name ?? "—"),
    process: String(c.process), sentOn: String(c.sent_on), expectedReturnOn: s(c.expected_return_on), status: c.status as ChallanStatus,
  }));
}

export async function getChallan(session: Session, id: string): Promise<Challan | null> {
  if (session.demo) return id === "demo-jw-1" ? demoChallan(todayIso(session.tenant.timezone)) : null;
  if (!isUuid(id)) return null;
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("job_work_challans").select("*, supplier:suppliers(name, gstin, address), location:locations(name)").eq("id", id).maybeSingle();
  const c = data as Row | null;
  if (!c || c.tenant_id !== session.tenant.id) return null;
  const [{ data: lines }, { data: returns }, { data: tenant }] = await Promise.all([
    supabase.from("job_work_lines").select("*, item:items(name, unit, hsn)").eq("challan_id", id).order("position"),
    supabase.from("job_work_returns").select("*, output:items!job_work_returns_output_item_id_fkey(name)").eq("challan_id", id).order("created_at", { ascending: false }),
    supabase.from("tenants").select("jobwork_return_days").eq("id", session.tenant.id).maybeSingle(),
  ]);
  const sup = (c.supplier ?? {}) as Row;
  return {
    id: String(c.id), number: String(c.number), supplierId: String(c.supplier_id), supplierName: String(sup.name ?? "—"), process: String(c.process),
    sentOn: String(c.sent_on), expectedReturnOn: s(c.expected_return_on), status: c.status as ChallanStatus,
    fromLocationName: String((c.location as Row | null)?.name ?? "—"), chargesRef: s(c.charges_ref), notes: s(c.notes), vehicleNo: s(c.vehicle_no),
    returnDays: n((tenant as Row | null)?.jobwork_return_days ?? 365),
    supplier: { gstin: s(sup.gstin), address: s(sup.address) },
    lines: ((lines ?? []) as Row[]).map((l) => {
      const item = (l.item ?? {}) as Row;
      return { id: String(l.id), itemId: String(l.item_id), itemName: String(item.name ?? "—"), hsn: s(item.hsn), qtySent: n(l.qty_sent), unitSent: String(l.unit), baseUnit: String(item.unit ?? l.unit), qtyBase: n(l.qty_base), settled: n(l.settled_base), scrap: n(l.scrap_base) };
    }),
    returns: ((returns ?? []) as Row[]).map((r) => ({
      id: String(r.id), lineId: String(r.line_id), receivedOn: String(r.received_on), consumed: n(r.consumed_base), scrap: n(r.scrap_base),
      outputItemName: s((r.output as Row | null)?.name), outputQty: r.output_qty === null ? null : n(r.output_qty), outputUnit: s(r.output_unit), notes: s(r.notes),
    })),
  };
}

/** Days goods may stay with a job worker before the statutory deadline (tenant setting, default 365). */
export async function getJobWorkReturnDays(session: Session): Promise<number> {
  if (session.demo) return 365;
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("tenants").select("jobwork_return_days").eq("id", session.tenant.id).maybeSingle();
  return n((data as Row | null)?.jobwork_return_days ?? 365);
}

export type ItemOption = { id: string; name: string; unit: string; batchTracked: boolean };

/** Items for stock pickers, with whether each is batch-tracked. */
export async function listItemOptions(session: Session): Promise<ItemOption[]> {
  if (session.demo) {
    return [
      { id: "demo-item-1", name: "Caustic Soda Flakes 98%", unit: "kg", batchTracked: true },
      { id: "demo-item-2", name: "Soda Ash Light", unit: "kg", batchTracked: false },
      { id: "demo-item-3", name: "Sulphuric Acid 98%", unit: "kg", batchTracked: false },
    ];
  }
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("items").select("id, name, unit, batch_tracked").eq("tenant_id", session.tenant.id).is("archived_at", null).order("name").limit(2000);
  return ((data ?? []) as Row[]).map((i) => ({ id: String(i.id), name: String(i.name), unit: String(i.unit), batchTracked: Boolean(i.batch_tracked) }));
}
