import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import Link from "next/link";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Kpi } from "@/components/ui/kpi";
import { NoAccess } from "@/components/ui/no-access";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { applyView, getCollectionsSummary, listCustomerBalances, listMembers } from "@/lib/data/collections";
import type { CollectionsView } from "@/lib/data/types";
import { formatINRCompact } from "@/lib/format";
import { CollectionsTable } from "./collections-table";

export const metadata = { title: "Collections" };

export default function CollectionsPage(props: PageProps<"/collections">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <CollectionsPageContent {...props} />
    </Suspense>
  );
}

const VIEWS: CollectionsView[] = ["all", "overdue", "promise_due", "msme", "not_contacted", "mine"];

async function CollectionsPageContent({ searchParams }: PageProps<"/collections">) {
  const [{ t, m }, session, params] = await Promise.all([getTranslator(), getSession(), searchParams]);
  if (!can(session, "receivables.view")) return <NoAccess message={t("common.noAccess")} />;

  const msme = session.tenant.msme_category === "micro" || session.tenant.msme_category === "small";
  const views = VIEWS.filter((v) => v !== "msme" || msme);
  const view = views.includes(params.view as CollectionsView) ? (params.view as CollectionsView) : "all";
  const [summary, all, members] = await Promise.all([
    getCollectionsSummary(session),
    listCustomerBalances(session, { withBalanceOnly: true }),
    listMembers(session),
  ]);
  // Counts per view come from the same list, so the chips always agree with the table.
  const counts = Object.fromEntries(views.map((v) => [v, applyView(all, v, summary.today, session.user.id).length]));
  const rows = applyView(all, view, summary.today, session.user.id);

  return (
    <>
      <div className="flex flex-col gap-md lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-headline-lg">{t("collections.title")}</h1>
          <p className="text-body-sm text-text-muted">{t("collections.subtitle")}</p>
        </div>
        <div className="flex flex-wrap gap-sm">
          {can(session, "receivables.export") && (
            <a href="/collections/export" className="inline-flex items-center gap-xs rounded-md border border-border bg-surface px-md py-sm text-label-lg hover:bg-surface-subtle">
              <Icon name="download" className="text-[18px]" />
              {t("collections.exportCsv")}
            </a>
          )}
          {can(session, "receivables.edit") && can(session, "customers.create") && (
            <ButtonLink href="/collections/import" icon="upload_file">{t("collections.importInvoices")}</ButtonLink>
          )}
        </div>
      </div>

      <section className="grid grid-cols-2 gap-md lg:grid-cols-4">
        <Kpi label={t("collections.totalOverdue")} value={formatINRCompact(summary.overdue)} valueClass={summary.overdue > 0 ? "text-danger" : ""} />
        <Kpi label={t("collections.promisesToday")} value={formatINRCompact(summary.promisesToday)} />
        {msme ? (
          <Kpi label={t("collections.msmeRisk")} value={formatINRCompact(summary.msmeAtRisk)} valueClass={summary.msmeAtRisk > 0 ? "text-warning-text" : ""} />
        ) : (
          <Kpi label={t("today.totalOutstanding")} value={formatINRCompact(summary.outstanding)} />
        )}
        <Kpi label={t("collections.collectedToday")} value={formatINRCompact(summary.collectedToday)} valueClass="text-success-text" />
      </section>

      <nav aria-label={t("collections.title")} className="flex gap-sm overflow-x-auto">
        {views.map((v) => (
          <Link
            key={v}
            href={v === "all" ? "/collections" : `/collections?view=${v}`}
            aria-current={v === view ? "page" : undefined}
            className="whitespace-nowrap rounded-full border border-border bg-surface px-md py-xs text-label-lg text-text-muted hover:bg-surface-subtle aria-[current=page]:border-navy aria-[current=page]:bg-navy aria-[current=page]:text-on-navy"
          >
            {t(`collections.views.${v}`)} ({counts[v]})
          </Link>
        ))}
      </nav>

      {rows.length === 0 ? (
        <Card className="py-xl text-center text-body-sm text-text-muted">
          {all.length === 0 ? t("collections.emptyAll") : t("collections.empty")}
        </Card>
      ) : (
        <CollectionsTable
          rows={rows}
          members={members}
          today={summary.today}
          msme={msme}
          canAssign={can(session, "receivables.edit")}
          canRemind={can(session, "reminders.send")}
          labels={{ ...m.collections, kinds: m.followUp.kinds, outcomes: m.followUp.outcomes, reminders: m.reminders }}
        />
      )}
    </>
  );
}
