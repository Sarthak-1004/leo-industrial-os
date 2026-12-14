import { getSession } from "@/lib/auth/session";
import { todayIso } from "@/lib/format";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * DATA-07: everything the company has in Leo, as one JSON file, for the owner only. Rows are read
 * through the owner's own access (RLS), so nothing outside the company can appear. Secrets (key and
 * link hashes) are left out. The export is written to the audit log before the file is returned.
 */
const TABLES = [
  "memberships", "customers", "customer_contacts", "receivables", "receipts", "receipt_allocations", "payment_promises",
  "collection_activities", "credit_notes", "messages", "enquiries", "enquiry_lines", "enquiry_events", "quotations",
  "quotation_lines", "sales_orders", "sales_order_lines", "order_events", "dispatches", "dispatch_lines", "items", "item_units",
  "locations", "batches", "stock_movements", "suppliers", "purchase_orders", "purchase_order_lines", "po_events", "goods_receipts",
  "goods_receipt_lines", "job_work_challans", "job_work_lines", "job_work_returns", "attachments", "document_series",
  "report_schedules", "capture_drafts", "ai_requests", "sync_runs", "tally_unit_map", "tally_writebacks", "audit_events",
] as const;
/** Tables keyed by something other than an id column, ordered by that instead. */
const ORDER_BY: Partial<Record<(typeof TABLES)[number], string>> = { document_series: "doc_type" };
const PAGE = 1000;
const MAX_ROWS_PER_TABLE = 200_000;

export async function GET() {
  const session = await getSession();
  if (session.role !== "owner") return new Response("Forbidden", { status: 403 });
  if (session.demo) return new Response("Demo mode has no data to export.", { status: 400 });

  const supabase = await createSupabaseServerClient();
  const { data: tenant } = await supabase.from("tenants").select("*").eq("id", session.tenant.id).single();
  const tables: Record<string, unknown[]> = {};
  const truncated: string[] = [];
  for (const table of TABLES) {
    const rows: unknown[] = [];
    for (let from = 0; from < MAX_ROWS_PER_TABLE; from += PAGE) {
      const { data, error } = await supabase.from(table).select("*").eq("tenant_id", session.tenant.id).order(ORDER_BY[table] ?? "id").range(from, from + PAGE - 1);
      if (error) return new Response(`Export failed on ${table}.`, { status: 500 });
      rows.push(...(data ?? []));
      if (!data || data.length < PAGE) break;
      if (from + PAGE >= MAX_ROWS_PER_TABLE) truncated.push(table);
    }
    tables[table] = rows;
  }
  const rowCount = Object.values(tables).reduce((n, r) => n + r.length, 0);
  const { error } = await supabase.rpc("record_export", { p_tenant: session.tenant.id, p_entity: "all", p_row_count: rowCount });
  if (error) return new Response("Forbidden", { status: 403 });

  const body = JSON.stringify({ format: "leo-export", version: 1, exported_at: new Date().toISOString(), tenant, truncated, tables });
  const day = todayIso(session.tenant.timezone);
  return new Response(body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="leo-export-${day}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
