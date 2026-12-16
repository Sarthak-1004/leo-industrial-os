import type { MessageKey } from "@/i18n/config";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { toCsv } from "@/lib/csv";
import { getReport, isReportKey, REPORTS, reportFilters } from "@/lib/data/reports";
import { cellText } from "@/lib/reports/format";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * DASH-05: a report as CSV, every section one after another. The database checks the export
 * permission and writes the audit entry before anything is returned.
 */
export async function GET(request: Request, { params }: RouteContext<"/reports/standard/[report]/export">) {
  const { report } = await params;
  if (!isReportKey(report)) return new Response("Not found", { status: 404 });
  const def = REPORTS[report];
  const session = await getSession();
  if (!can(session, "reports.export") || !can(session, def.permission)) return new Response("Forbidden", { status: 403 });

  const url = new URL(request.url);
  const filters = reportFilters(session, {
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
    person: url.searchParams.get("person") ?? undefined,
    branch: url.searchParams.get("branch") ?? undefined,
  });
  const data = await getReport(session, report, filters);
  const rowCount = def.sections.reduce((n, s) => n + (data.sections[s.key]?.length ?? 0), 0);
  if (!session.demo) {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("record_export", { p_tenant: session.tenant.id, p_entity: `report:${report}`, p_row_count: rowCount });
    if (error) return new Response("Forbidden", { status: 403 });
  }

  const { t } = await getTranslator();
  const lines: (string | number | null)[][] = [
    [t(`reports.names.${report}`), session.tenant.name, filters.from, filters.to],
    [],
    ...def.totals.map((c) => [t(`reports.columns.${c.key}` as MessageKey), cellText(report, c, data.totals[c.key], t, "csv")]),
  ];
  for (const section of def.sections) {
    lines.push([], [t(`reports.sections.${section.key}` as MessageKey)], section.columns.map((c) => t(`reports.columns.${c.key}` as MessageKey)));
    for (const row of data.sections[section.key] ?? []) lines.push(section.columns.map((c) => cellText(report, c, row[c.key], t, "csv")));
  }
  return new Response(toCsv(lines), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${report}-${filters.from}-${filters.to}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
