import Link from "next/link";
import { Suspense } from "react";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { getSession } from "@/lib/auth/session";
import { visibleReports } from "@/lib/data/reports";

export const metadata = { title: "Reports" };

export default function StandardReportsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

/** DASH-05: the standard reports this role may open. */
async function Content() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  const reports = visibleReports(session);
  if (reports.length === 0) return <NoAccess message={t("common.noAccess")} />;
  return (
    <>
      <header>
        <h1 className="text-headline-lg">{t("reports.title")}</h1>
        <p className="text-body-sm text-text-muted">{t("reports.subtitle")}</p>
      </header>
      <div className="grid grid-cols-1 gap-md sm:grid-cols-2 lg:grid-cols-3">
        {reports.map((r) => (
          <Link key={r.key} href={`/reports/standard/${r.key}`} className="block">
            <Card className="flex h-full items-start gap-md hover:bg-surface-subtle">
              <Icon name={r.icon} className="text-[24px] text-kesarix-orange" />
              <span className="flex flex-col gap-xs">
                <span className="text-title-md">{t(`reports.names.${r.key}`)}</span>
                <span className="text-body-sm text-text-muted">{t(`reports.descriptions.${r.key}`)}</span>
              </span>
            </Card>
          </Link>
        ))}
      </div>
    </>
  );
}
