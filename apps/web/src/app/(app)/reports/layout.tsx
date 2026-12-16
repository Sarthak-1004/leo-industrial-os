import { Suspense } from "react";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { visibleReports } from "@/lib/data/reports";
import { SalesTabLinks } from "../sales/sales-tab-links";

export default function ReportsLayout({ children }: LayoutProps<"/reports">) {
  return (
    <>
      <Suspense fallback={<div className="h-9 border-b border-border" />}>
        <Tabs />
      </Suspense>
      {children}
    </>
  );
}

async function Tabs() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  const tabs = [
    visibleReports(session).length > 0 && { href: "/reports/standard", label: t("reports.tab") },
    { href: "/reports/insights", label: t("intel.tabs.insights") },
    { href: "/reports/ask", label: t("intel.tabs.ask") },
    can(session, "inventory.view") && { href: "/reports/reorder", label: t("intel.tabs.reorder") },
    can(session, "reports.view") && { href: "/reports/schedules", label: t("intel.tabs.schedules") },
  ].filter((x): x is { href: string; label: string } => Boolean(x));
  return <SalesTabLinks tabs={tabs} ariaLabel={t("intel.title")} />;
}
