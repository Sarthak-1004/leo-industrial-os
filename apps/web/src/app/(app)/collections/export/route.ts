import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { toCsv } from "@/lib/csv";
import { listCustomerBalances } from "@/lib/data/collections";
import { todayIso } from "@/lib/format";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * CSV of customer balances (COL-12, DATA-04). Permission-checked and written to the audit
 * log by the database before any data is returned.
 */
export async function GET() {
  const session = await getSession();
  if (!can(session, "receivables.export")) return new Response("Forbidden", { status: 403 });

  const rows = await listCustomerBalances(session, { withBalanceOnly: true, limit: 5000 });
  if (!session.demo) {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("record_export", { p_tenant: session.tenant.id, p_entity: "receivables", p_row_count: rows.length });
    if (error) return new Response("Forbidden", { status: 403 });
  }

  const { t } = await getTranslator();
  const rupees = (paise: number) => (paise / 100).toFixed(2);
  const csv = toCsv([
    [t("customers.colCustomer"), t("customers.form.code"), t("customers.form.city"), "GSTIN", t("customers.colOutstanding"), t("customers.colOverdue"),
     t("customers.colOldest"), "Not due", "0-30", "31-60", "61-90", "90+", t("collections.cols.msme"), t("customers.colNextAction")],
    ...rows.map((r) => [
      r.name, r.code, r.city, r.gstin, rupees(r.outstanding), rupees(r.overdue), r.oldestDays,
      rupees(r.ageing.not_due), rupees(r.ageing["0_30"]), rupees(r.ageing["31_60"]), rupees(r.ageing["61_90"]), rupees(r.ageing["90_plus"]),
      r.nextMsmeDeadline, r.nextActionOn,
    ]),
  ]);
  const date = todayIso(session.tenant.timezone);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="outstanding-${date}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
