import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PeriodFilter } from "@/components/reports/period-filter";
import { ButtonAnchor } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { PrintButton } from "@/components/ui/print-button";
import type { MessageKey } from "@/i18n/config";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listMembers } from "@/lib/data/collections";
import { BRANCH_REPORTS, getReport, isReportKey, REPORTS, reportFilters } from "@/lib/data/reports";
import { listBranches } from "@/lib/data/admin";
import { formatDay, todayIso } from "@/lib/format";
import { cellText, isNumeric } from "@/lib/reports/format";
import { TargetForm } from "./target-form";

export const metadata = { title: "Report" };

type Props = PageProps<"/reports/standard/[report]">;

export default function ReportPage(props: Props) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ params, searchParams }: Props) {
  const [{ t }, session, { report }, query] = await Promise.all([getTranslator(), getSession(), params, searchParams]);
  if (!isReportKey(report)) notFound();
  const def = REPORTS[report];
  if (!can(session, def.permission)) return <NoAccess message={t("common.noAccess")} />;

  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const filters = reportFilters(session, { from: one(query.from), to: one(query.to), person: one(query.person), branch: one(query.branch) });
  const branches = BRANCH_REPORTS.includes(report) ? await listBranches(session) : [];
  const [data, members] = await Promise.all([getReport(session, report, filters), def.person ? listMembers(session) : Promise.resolve(null)]);
  const qs = new URLSearchParams({ from: filters.from, to: filters.to, ...(filters.person ? { person: filters.person } : {}), ...(filters.branch ? { branch: filters.branch } : {}) }).toString();
  const personName = filters.person ? members?.find((m) => m.userId === filters.person)?.name : null;
  const target = data.totals.target_paise;

  return (
    <>
      <div className="flex flex-col gap-sm lg:flex-row lg:items-end lg:justify-between">
        <header>
          <Link href="/reports/standard" className="text-label-md text-info hover:underline print:hidden">{t("reports.title")}</Link>
          <h1 className="text-headline-lg">{t(`reports.names.${report}`)}</h1>
          <p className="text-body-sm text-text-muted">
            {[session.tenant.name, t("reports.period", { from: formatDay(filters.from), to: formatDay(filters.to) }), personName].filter(Boolean).join(" · ")}
          </p>
        </header>
        <div className="flex flex-wrap gap-sm print:hidden">
          {can(session, "reports.export") && (
            <ButtonAnchor href={`/reports/standard/${report}/export?${qs}`} icon="download">{t("reports.exportCsv")}</ButtonAnchor>
          )}
          <PrintButton label={t("reports.printPdf")} />
        </div>
      </div>

      <PeriodFilter
        action={`/reports/standard/${report}`}
        from={filters.from}
        to={filters.to}
        person={filters.person}
        members={members}
        branch={filters.branch}
        branches={branches}
        max={todayIso(session.tenant.timezone)}
        t={t}
      />

      <section className="grid grid-cols-2 gap-md lg:grid-cols-3 xl:grid-cols-6">
        {def.totals
          .filter((c) => !(c.key === "target_paise" && (target === null || target === undefined)))
          .map((c) => (
            <Card key={c.key} className="flex flex-col gap-xs">
              <span className="text-label-md text-text-muted">{t(`reports.columns.${c.key}` as MessageKey)}</span>
              <span className="text-title-lg tabular-nums">{cellText(report, c, data.totals[c.key], t)}</span>
            </Card>
          ))}
      </section>

      {report === "collections" && can(session, "settings.manage") && !session.demo && (
        <TargetForm
          rupees={target ? String(Number(target) / 100) : ""}
          labels={{ target: t("reports.targetLabel"), hint: t("reports.targetHint"), save: t("reports.targetSave") }}
        />
      )}
      {report === "collections" && <p className="text-label-md text-text-muted">{t("reports.dsoNote")}</p>}

      {def.sections.map((section) => {
        const rows = data.sections[section.key] ?? [];
        return (
          <Card key={section.key} className="flex flex-col gap-sm p-0 print:break-inside-avoid">
            <div className="px-md pt-md"><CardHeader title={t(`reports.sections.${section.key}` as MessageKey)} /></div>
            {rows.length === 0 ? (
              <p className="px-md pb-md text-body-sm text-text-muted">{t("reports.noRows")}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-body-sm">
                  <thead className="border-b border-border bg-surface-subtle text-label-md text-text-muted">
                    <tr>
                      {section.columns.map((c) => (
                        <th key={c.key} className={`px-md py-sm ${isNumeric(c) ? "text-right" : ""}`}>{t(`reports.columns.${c.key}` as MessageKey)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {rows.slice(0, 500).map((row, i) => {
                      const id = section.link ? row[section.link.idKey] : null;
                      return (
                        <tr key={String(id ?? i)}>
                          {section.columns.map((c, ci) => {
                            const text = cellText(report, c, row[c.key], t);
                            return (
                              <td key={c.key} className={`px-md py-xs ${isNumeric(c) ? "text-right tabular-nums" : ""} ${c.type === "flag" && row[c.key] ? "text-danger-text" : ""}`}>
                                {ci === 0 && section.link && id && !session.demo ? (
                                  <Link href={`${section.link.href}${id}`} className="text-info hover:underline">{text}</Link>
                                ) : text}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {rows.length > 500 && <p className="px-md py-sm text-label-md text-text-muted">{t("reports.firstRows", { count: 500 })}</p>}
              </div>
            )}
          </Card>
        );
      })}
      <p className="text-label-md text-text-muted">{t("reports.computedAt", { time: new Date().toLocaleString("en-IN", { timeZone: session.tenant.timezone }) })}</p>
    </>
  );
}
