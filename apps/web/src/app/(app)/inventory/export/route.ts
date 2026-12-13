import { can, getSession } from "@/lib/auth/session";
import { toCsv } from "@/lib/csv";
import { listStock } from "@/lib/data/inventory";
import { todayIso } from "@/lib/format";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** INV-11: stock CSV, permission-checked and audit-logged before data is returned. */
export async function GET() {
  const session = await getSession();
  if (!can(session, "reports.export") || !can(session, "inventory.view")) return new Response("Forbidden", { status: 403 });
  const rows = await listStock(session);
  if (!session.demo) {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("record_export", { p_tenant: session.tenant.id, p_entity: "inventory", p_row_count: rows.length });
    if (error) return new Response("Forbidden", { status: 403 });
  }
  const csv = toCsv([
    ["Item", "SKU", "Category", "Unit", "On hand", "Pending orders", "Minimum", "Low"],
    ...rows.map((r) => [r.name, r.sku, r.category, r.unit, r.onHand, r.onOrder, r.minStock, r.isLow ? "yes" : ""]),
  ]);
  return new Response(csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="stock-${todayIso(session.tenant.timezone)}.csv"`, "Cache-Control": "no-store" },
  });
}
