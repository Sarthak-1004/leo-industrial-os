import Link from "next/link";
import type { ReactNode } from "react";
import { AgeingBar } from "@/components/collections/ageing-bar";
import { Badge, overdueTone } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Kpi } from "@/components/ui/kpi";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { getCollectionsSummary, getMsmeAlerts, getPromisesDueToday, listCustomerBalances } from "@/lib/data/collections";
import { getTallyStatus } from "@/lib/data/tally";
import { ActionList } from "@/components/intel/action-list";
import { getNextActions, type NextAction } from "@/lib/data/intelligence";
import type { Translate } from "@/i18n/config";
import { isStale } from "@/lib/relative-time";
import { daysBetweenIso, formatDay, formatINR, formatINRCompact } from "@/lib/format";

export const metadata = { title: "Today" };

function Row({ href, title, note, noteClass = "text-text-muted", right }: {
  href: string;
  title: string;
  note: string;
  noteClass?: string;
  right: ReactNode;
}) {
  return (
    <li>
      <Link href={href} className="flex items-center justify-between gap-sm rounded-sm px-xs py-sm hover:bg-surface-subtle">
        <span className="min-w-0">
          <span className="block truncate text-body-sm font-medium">{title}</span>
          <span className={`block text-label-md ${noteClass}`}>{note}</span>
        </span>
        <span className="shrink-0 text-right">{right}</span>
      </Link>
    </li>
  );
}

/** AI-07: the top next-best actions, linking to the full list with evidence. */
function NextActionsCard({ actions, t }: { actions: NextAction[]; t: Translate }) {
  if (actions.length === 0) return null;
  return (
    <Card className="flex flex-col gap-xs">
      <CardHeader title={t("intel.insights.title")} action={<Link href="/reports/insights" className="text-label-md text-info hover:underline">{t("intel.insights.seeAll")}</Link>} />
      <ActionList actions={actions} t={t} compact />
    </Card>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="py-md text-center text-body-sm text-text-muted">{text}</p>;
}

export default async function TodayPage() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  // Roles without receivables access (store, purchase) see the module overview instead of money.
  if (!can(session, "receivables.view")) {
    return (
      <>
        <h1 className="text-headline-lg">{t("nav.today")}</h1>
        <NextActionsCard actions={await getNextActions(session, 5)} t={t} />
      </>
    );
  }

  const [s, overdueCustomers, promises, msme, tally, actions] = await Promise.all([
    getCollectionsSummary(session),
    listCustomerBalances(session, { view: "overdue", withBalanceOnly: true }),
    getPromisesDueToday(session),
    getMsmeAlerts(session),
    getTallyStatus(session),
    getNextActions(session, 5),
  ]);
  const top = overdueCustomers.slice(0, 5);
  const promisesTotal = promises.reduce((sum, p) => sum + p.amount, 0);
  const showMsme = session.tenant.msme_category === "micro" || session.tenant.msme_category === "small";

  return (
    <>
      <div className="flex flex-col gap-md lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-headline-lg">{t("today.title", { date: formatDay(s.today) })}</h1>
          <p className="text-body-sm text-text-muted">{t("today.subtitle")}</p>
        </div>
        <ButtonLink href="/collections" variant="primary" icon="account_balance_wallet">
          {t("today.openCollections")}
        </ButtonLink>
      </div>

      {session.demo && (
        <p className="rounded-md bg-info-tint px-md py-sm text-label-md text-info-text">
          <Icon name="info" className="mr-xs text-[16px]" />
          {t("today.sampleData")}
        </p>
      )}

      <section className="grid grid-cols-2 gap-md lg:grid-cols-4">
        <Kpi
          label={t("today.totalOutstanding")}
          value={formatINRCompact(s.outstanding)}
          aside={<Icon name="account_balance_wallet" className="text-[18px] text-text-muted" />}
          footer={t("today.acrossCustomers", { count: s.customersWithBalance })}
        />
        <Kpi
          label={t("today.overdue")}
          value={formatINRCompact(s.overdue)}
          valueClass={s.overdue > 0 ? "text-danger" : ""}
          aside={<Icon name="warning" className="text-[18px] text-danger" />}
          footer={t("today.overdueInvoices", { invoices: s.overdueInvoices, accounts: s.overdueAccounts })}
        />
        <Kpi
          label={t("today.collectedThisMonth")}
          value={formatINRCompact(s.collectedMonth)}
          aside={<Icon name="payments" className="text-[18px] text-success" />}
          footer={
            s.provisional > 0
              ? t("today.provisionalNote", { amount: formatINRCompact(s.provisional) })
              : t("today.thisMonth", { amount: formatINRCompact(s.collectedToday) })
          }
        />
        <Kpi
          label={t("today.dso")}
          value={s.dsoDays === null ? "—" : t("today.days", { count: s.dsoDays })}
          aside={<Icon name="schedule" className="text-[18px] text-info" />}
          footer={s.dsoDays === null ? t("today.dsoNone") : t("today.dsoBasis")}
        />
      </section>

      {tally?.enabled && isStale(tally.lastSuccessAt) && (
        <Link
          href="/settings/tally"
          className="flex items-center gap-sm rounded-md bg-danger-tint px-md py-sm text-label-md text-danger-text hover:underline"
        >
          <Icon name="sync_problem" className="text-[18px]" />
          {t("tally.stale")}
        </Link>
      )}

      {s.brokenPromises > 0 && (
        <Link
          href="/collections?view=promise_due"
          className="flex items-center gap-sm rounded-md bg-danger-tint px-md py-sm text-label-md text-danger-text hover:underline"
        >
          <Icon name="event_busy" className="text-[18px]" />
          {t("today.brokenPromises", { count: s.brokenPromises })}
        </Link>
      )}

      <NextActionsCard actions={actions} t={t} />

      <Card className="flex flex-col gap-md">
        <h2 className="text-title-md">{t("today.ageingTitle", { total: formatINRCompact(s.outstanding) })}</h2>
        <AgeingBar ageing={s.ageing} notDueLabel={t("today.notDue")} />
      </Card>

      <section className={`grid grid-cols-1 gap-md ${showMsme ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}>
        <Card className="flex flex-col gap-sm">
          <CardHeader
            title={t("today.topOverdue")}
            action={<Link href="/collections?view=overdue" className="text-label-md text-info hover:underline">{t("today.viewAll")}</Link>}
          />
          {top.length === 0 ? (
            <Empty text={t("today.noOverdue")} />
          ) : (
            <ul className="divide-y divide-border">
              {top.map((c) => (
                <Row
                  key={c.id}
                  href={`/customers/${c.id}`}
                  title={c.city ? `${c.name}, ${c.city}` : c.name}
                  note={
                    c.openPromise
                      ? t("customer360.timeline.promise", { amount: formatINRCompact(c.openPromise.amount), date: formatDay(c.openPromise.promisedOn) })
                      : c.nextActionOn
                        ? t("customer360.nextAction", { date: formatDay(c.nextActionOn) })
                        : (c.gstin ?? "")
                  }
                  right={
                    <>
                      <span className={`block text-body-sm font-semibold tabular-nums ${c.oldestDays > 50 ? "text-danger" : ""}`}>
                        {formatINR(c.overdue)}
                      </span>
                      <Badge tone={overdueTone(c.oldestDays)}>{c.oldestDays}d</Badge>
                    </>
                  }
                />
              ))}
            </ul>
          )}
        </Card>

        <Card className="flex flex-col gap-sm">
          <CardHeader title={t("today.promisesToday")} action={<Badge tone="info">{formatINRCompact(promisesTotal)}</Badge>} />
          {promises.length === 0 ? (
            <Empty text={t("today.noPromises")} />
          ) : (
            <ul className="divide-y divide-border">
              {promises.map((p) => (
                <Row
                  key={p.id}
                  href={`/customers/${p.customerId}?tab=timeline`}
                  title={p.customerName}
                  note={p.note ?? ""}
                  right={<span className="text-body-sm font-semibold tabular-nums">{formatINR(p.amount)}</span>}
                />
              ))}
            </ul>
          )}
        </Card>

        {showMsme && (
          <Card className="flex flex-col gap-sm">
            <CardHeader title={t("today.msmeAlerts")} action={<Badge tone="warning">Sec 43B(h)</Badge>} />
            {msme.length === 0 ? (
              <Empty text={t("today.noMsme")} />
            ) : (
              <ul className="divide-y divide-border">
                {msme.map((a) => {
                  const daysLeft = daysBetweenIso(s.today, a.deadline);
                  return (
                    <Row
                      key={a.customerId}
                      href={`/customers/${a.customerId}`}
                      title={a.customerName}
                      note={
                        daysLeft >= 0
                          ? t("today.deadline", { date: formatDay(a.deadline), days: daysLeft })
                          : t("today.deadlinePassed", { date: formatDay(a.deadline), days: -daysLeft })
                      }
                      noteClass={daysLeft <= 5 ? "text-danger-text" : "text-warning-text"}
                      right={<span className="text-body-sm font-semibold tabular-nums">{formatINR(a.amount)}</span>}
                    />
                  );
                })}
              </ul>
            )}
          </Card>
        )}
      </section>
    </>
  );
}
