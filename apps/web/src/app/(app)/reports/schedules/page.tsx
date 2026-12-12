import { Suspense } from "react";
import { Card } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import type { Permission } from "@/lib/auth/permissions";
import { can, getSession } from "@/lib/auth/session";
import { listMySchedules, REPORT_KINDS, type ReportKind } from "@/lib/data/intelligence";
import { formatDay } from "@/lib/format";
import { ScheduleForm } from "./schedule-form";

export const metadata = { title: "Scheduled reports" };

const NEEDS: Record<ReportKind, Permission> = { collections: "receivables.view", sales: "orders.view", stock: "inventory.view", actions: "reports.view" };

export default function SchedulesPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const [{ t, m }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "reports.view")) return <NoAccess message={t("common.noAccess")} />;
  const schedules = await listMySchedules(session);
  const reports = REPORT_KINDS.filter((r) => can(session, NEEDS[r]));
  return (
    <>
      <div>
        <h1 className="text-headline-lg">{t("intel.schedules.title")}</h1>
        <p className="text-body-sm text-text-muted">{t("intel.schedules.subtitle")}</p>
      </div>
      {!session.user.phone && <p className="rounded-md bg-warning-tint px-md py-sm text-label-md text-warning-text">{t("intel.schedules.noPhone")}</p>}
      <div className="grid gap-md md:grid-cols-2">
        {reports.map((r) => {
          const current = schedules.find((s) => s.report === r);
          return (
            <Card key={r} className="flex flex-col gap-xs">
              <ScheduleForm report={r} current={current} labels={m.intel.schedules} />
              {current?.lastSentOn && <p className="text-label-md text-text-muted">{t("intel.schedules.lastSent", { date: formatDay(current.lastSentOn) })}</p>}
            </Card>
          );
        })}
      </div>
      <p className="text-label-md text-text-muted">{t("intel.schedules.emailLater")}</p>
    </>
  );
}
