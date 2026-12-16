import "server-only";
import type { Session } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type StockRow = { itemId: string; name: string; sku: string | null; unit: string; category: string | null; minStock: number | null; onHand: number; onOrder: number; isLow: boolean; lastMovementAt: string | null; atJobWorkers: number; reserved?: number; available?: number };
export type Movement = { id: string; type: string; qtyBase: number; unitEntered: string; qtyEntered: number; balanceAfter: number; reason: string | null; referenceType: string | null; referenceId: string | null; actorId: string | null; occurredAt: string };
export type ItemUnit = { id: string; unit: string; factor: number };
export type Dispatch = { id: string; number: string; date: string; transporter: string | null; lrNumber: string | null; vehicleNo: string | null; ewayBillNo: string | null; invoiceRef: string | null; reversed: boolean; lines: { orderLineId: string; qty: number }[] };

type Row = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const s = (v: unknown) => (v === null || v === undefined ? null : String(v));

const toStock = (r: Row): StockRow => ({
  itemId: String(r.item_id),
  name: String(r.name),
  sku: s(r.sku),
  unit: String(r.unit),
  category: s(r.category),
  minStock: r.min_stock === null ? null : n(r.min_stock),
  onHand: n(r.on_hand),
  onOrder: n(r.on_order),
  isLow: Boolean(r.is_low),
  lastMovementAt: s(r.last_movement_at),
  atJobWorkers: n(r.at_job_workers),
  reserved: r.reserved === undefined ? undefined : n(r.reserved),
  available: r.available === undefined ? undefined : n(r.available),
});

const DEMO_STOCK: StockRow[] = [
  { itemId: "demo-item-3", name: "Sulphuric Acid 98%", sku: "SA98", unit: "kg", category: "Acids", minStock: 5000, onHand: 14200, onOrder: 4000, isLow: false, lastMovementAt: null, atJobWorkers: 0 },
  { itemId: "demo-item-1", name: "Caustic Soda Flakes 98%", sku: "CSF98", unit: "kg", category: "Alkalis", minStock: 2000, onHand: 1200, onOrder: 2000, isLow: true, lastMovementAt: null, atJobWorkers: 300 },
  { itemId: "demo-item-2", name: "Soda Ash Light", sku: "SAL", unit: "kg", category: "Alkalis", minStock: 3000, onHand: 9500, onOrder: 0, isLow: false, lastMovementAt: null, atJobWorkers: 0 },
];

export async function listStock(session: Session): Promise<StockRow[]> {
  if (session.demo) return DEMO_STOCK;
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("item_stock").select("*").eq("tenant_id", session.tenant.id).is("archived_at", null).order("name").limit(2000);
  return ((data ?? []) as Row[]).map(toStock);
}

export async function getItemStock(session: Session, itemId: string): Promise<{ stock: StockRow; movements: Movement[]; units: ItemUnit[] } | null> {
  if (session.demo) {
    const stock = DEMO_STOCK.find((x) => x.itemId === itemId);
    return stock ? { stock, movements: [], units: [{ id: "u1", unit: "drum", factor: 250 }] } : null;
  }
  if (!/^[0-9a-f-]{36}$/i.test(itemId)) return null;
  const supabase = await createSupabaseServerClient();
  const [{ data: stock }, { data: moves }, { data: units }] = await Promise.all([
    supabase.from("item_stock").select("*").eq("item_id", itemId).maybeSingle(),
    supabase.from("stock_movements").select("*").eq("item_id", itemId).order("occurred_at", { ascending: false }).limit(200),
    supabase.from("item_units").select("id, unit, factor").eq("item_id", itemId).order("unit"),
  ]);
  if (!stock || (stock as Row).tenant_id !== session.tenant.id) return null;
  return {
    stock: toStock(stock as Row),
    movements: ((moves ?? []) as Row[]).map((m) => ({
      id: String(m.id),
      type: String(m.movement_type),
      qtyBase: n(m.qty_base),
      unitEntered: String(m.unit_entered),
      qtyEntered: n(m.qty_entered),
      balanceAfter: n(m.balance_after),
      reason: s(m.reason),
      referenceType: s(m.reference_type),
      referenceId: s(m.reference_id),
      actorId: s(m.actor_id),
      occurredAt: String(m.occurred_at),
    })),
    units: ((units ?? []) as Row[]).map((u) => ({ id: String(u.id), unit: String(u.unit), factor: n(u.factor) })),
  };
}

export async function listDispatches(session: Session, orderId: string): Promise<Dispatch[]> {
  if (session.demo) {
    return orderId === "demo-o-1"
      ? [{ id: "demo-d1", number: "DC/2026-27/0101", date: new Date().toISOString().slice(0, 10), transporter: "Shreeji Roadlines, Bharuch", lrNumber: "LR-GJ16-90214", vehicleNo: "GJ-16-AV-7742", ewayBillNo: "141892045512", invoiceRef: null, reversed: false, lines: [] }]
      : [];
  }
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("dispatches").select("*, lines:dispatch_lines(order_line_id, qty)").eq("order_id", orderId).order("created_at", { ascending: false });
  return ((data ?? []) as Row[]).map((d) => ({
    id: String(d.id),
    number: String(d.number),
    date: String(d.dispatch_date),
    transporter: s(d.transporter),
    lrNumber: s(d.lr_number),
    vehicleNo: s(d.vehicle_no),
    ewayBillNo: s(d.eway_bill_no),
    invoiceRef: s(d.invoice_ref),
    reversed: d.reversed_at !== null,
    lines: ((d.lines ?? []) as Row[]).map((l) => ({ orderLineId: String(l.order_line_id), qty: n(l.qty) })),
  }));
}
