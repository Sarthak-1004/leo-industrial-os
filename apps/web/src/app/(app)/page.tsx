import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { AgeingBar } from "@/components/collections/ageing-bar";
import { Badge, overdueTone } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Kpi } from "@/components/ui/kpi";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { PeriodFilter } from "@/components/reports/period-filter";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import type { MessageKey } from "@/i18n/config";
import { getCollectionsSummary, getMsmeAlerts, getPromisesDueToday, listCustomerBalances, listMembers } from "@/lib/data/collections";
import { type DashboardOverview, getDashboardOverview, reportFilters } from "@/lib/data/reports";
import { listBranches } from "@/lib/data/admin";
import { OPEN_STAGES } from "@/lib/data/sales";
import { getTallyStatus } from "@/lib/data/tally";
import { ActionList } from "@/components/intel/action-list";
import { getNextActions, type NextAction } from "@/lib/data/intelligence";
import type { Translate } from "@/i18n/config";
import { isStale } from "@/lib/relative-time";
import { SetupChecklist } from "@/components/setup/setup-checklist";
import { getSetupProgress } from "@/lib/data/settings";
import { daysBetweenIso, formatDay, formatINR, formatINRCompact, todayIso } from "@/lib/format";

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

/** DASH-02: sales and operations widgets, each one a link to the list behind its figure. */
function OperationsSection({ o, t }: { o: DashboardOverview; t: Translate }) {
  if (!o.enquiries && !o.quotations && !o.orders && !o.stock) return null;
  const stages = o.enquiries ? OPEN_STAGES.map((stage) => ({ stage, count: o.enquiries?.open_by_stage[stage] ?? 0 })) : [];
  const most = Math.max(1, ...stages.map((s) => s.count));
  const tile = (href: string, icon: string, label: string, value: string, note: string, alert = false) => (
    <Link href={href} className="rounded-md focus-visible:outline-2 [&>*]:h-full [&>*]:hover:bg-surface-subtle">
      <Kpi label={label} value={value} valueClass={alert ? "text-danger" : ""} aside={<Icon name={icon} className="text-[18px] text-text-muted" />} footer={note} />
    </Link>
  );
  return (
    <section className="flex flex-col gap-md">
      <h2 className="text-title-md">{t("today.salesTitle")}</h2>
      <div className="grid grid-cols-2 gap-md lg:grid-cols-4">
        {o.enquiries && tile("/sales/enquiries", "contact_support", t("today.openEnquiries"), String(o.enquiries.open),
          t("today.enquiriesNote", { value: formatINRCompact(o.enquiries.open_value_paise), new: o.enquiries.new_in_period, won: o.enquiries.won_in_period }))}
        {o.enquiries && tile("/sales/enquiries?f=overdue&view=list", "event_upcoming", t("today.followUpsDue"), String(o.enquiries.follow_ups_due),
          t("today.followUpsNote"), o.enquiries.follow_ups_due > 0)}
        {o.quotations && tile("/sales/quotations?f=sent", "request_quote", t("today.openQuotes"), formatINRCompact(o.quotations.open_value_paise),
          t("today.quotesNote", { count: o.quotations.open, sent: o.quotations.sent_in_period, expiring: o.quotations.expiring_soon }))}
        {o.orders && tile(o.orders.delayed > 0 ? "/sales/orders?f=delayed" : "/sales/orders", "local_shipping", t("today.openOrders"), String(o.orders.open),
          t("today.ordersNote", { delayed: o.orders.delayed, booked: o.orders.booked, value: formatINRCompact(o.orders.booked_value_paise) }), o.orders.delayed > 0)}
        {o.stock && tile("/inventory?f=low", "inventory_2", t("today.lowStock"), String(o.stock.low), t("today.lowStockNote"), o.stock.low > 0)}
      </div>
      {o.enquiries && o.enquiries.open > 0 && (
        <Card className="flex flex-col gap-sm">
          <CardHeader title={t("today.byStage")} action={<Link href="/sales/enquiries" className="text-label-md text-info hover:underline">{t("today.viewAll")}</Link>} />
          <ul className="flex flex-col gap-xs">
            {stages.map(({ stage, count }) => (
              <li key={stage}>
                <Link href="/sales/enquiries" className="grid grid-cols-[8rem_1fr_2.5rem] items-center gap-sm rounded-sm px-xs py-xs hover:bg-surface-subtle">
                  <span className="truncate text-body-sm">{t(`sales.stages.${stage}` as MessageKey)}</span>
                  <span className="h-2 rounded-full bg-surface-subtle">
                    <span className="block h-2 rounded-full bg-info" style={{ width: `${(count / most) * 100}%` }} />
                  </span>
                  <span className="text-right text-body-sm tabular-nums">{count}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}

export default function TodayPage(props: PageProps<"/">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <TodayContent {...props} />
    </Suspense>
  );
}

async function TodayContent({ searchParams }: PageProps<"/">) {
  const [{ t }, session, query] = await Promise.all([getTranslator(), getSession(), searchParams]);
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  // DASH-03: period and person filters. A sales executive always sees their own figures.
  const teamView = session.role !== "sales_executive";
  const filters = reportFilters(session, { from: one(query.from), to: one(query.to), person: teamView ? one(query.person) : undefined, branch: one(query.branch) });
  const filtered = Boolean(one(query.from) || one(query.to) || filters.person);
  const [overview, members, branches] = await Promise.all([getDashboardOverview(session, filters), teamView ? listMembers(session) : Promise.resolve(null), listBranches(session)]);
  const filter = (
    <PeriodFilter action="/" from={filters.from} to={filters.to} person={filters.person} members={members} branch={filters.branch} branches={branches} max={todayIso(session.tenant.timezone)} t={t} />
  );
  // Roles without receivables access (store, purchase) see the module overview instead of money.
  const setup = <SetupChecklist progress={await getSetupProgress(session)} canManage={can(session, "settings.manage")} t={t} />;
  if (!can(session, "receivables.view")) {
    return (
      <>
        <h1 className="text-headline-lg">{t("nav.today")}</h1>
        {setup}
        {filter}
        <OperationsSection o={overview} t={t} />
        <NextActionsCard actions={await getNextActions(session, 5)} t={t} />
      </>
    );
  }

  const [s, overdueCustomers, allPromises, allMsme, tally, actions, balances] = await Promise.all([
    getCollectionsSummary(session),
    listCustomerBalances(session, { view: "overdue", withBalanceOnly: true }),
    getPromisesDueToday(session),
    getMsmeAlerts(session),
    getTallyStatus(session),
    getNextActions(session, 5),
    filters.person ? listCustomerBalances(session, { withBalanceOnly: true }) : Promise.resolve(null),
  ]);
  // With a person chosen, the lists show only the customers that person collects from.
  const theirs = balances ? new Set(balances.filter((c) => c.collectorId === filters.person).map((c) => c.id)) : null;
  const top = overdueCustomers.filter((c) => !theirs || theirs.has(c.id)).slice(0, 5);
  const promises = allPromises.filter((p) => !theirs || theirs.has(p.customerId));
  const msme = allMsme.filter((a) => !theirs || theirs.has(a.customerId));
  const c = overview.collections;
  const period = t("reports.period", { from: formatDay(filters.from), to: formatDay(filters.to) });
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

      {setup}

      {filter}

      {filtered && c ? (
        <section className="grid grid-cols-2 gap-md lg:grid-cols-4">
          <Kpi
            label={t("today.totalOutstanding")}
            value={formatINRCompact(c.outstanding_paise)}
            aside={<Icon name="account_balance_wallet" className="text-[18px] text-text-muted" />}
            footer={t("today.acrossCustomers", { count: c.customers_with_balance })}
          />
          <Kpi
            label={t("today.overdue")}
            value={formatINRCompact(c.overdue_paise)}
            valueClass={c.overdue_paise > 0 ? "text-danger" : ""}
            aside={<Icon name="warning" className="text-[18px] text-danger" />}
            footer={t("today.overdueInvoices", { invoices: c.overdue_invoices, accounts: c.overdue_accounts })}
          />
          <Kpi
            label={t("today.collectedPeriod")}
            value={formatINRCompact(c.collected_paise)}
            aside={<Icon name="payments" className="text-[18px] text-success" />}
            footer={period}
          />
          <Kpi
            label={t("today.invoicedPeriod")}
            value={formatINRCompact(c.invoiced_paise)}
            aside={<Icon name="receipt_long" className="text-[18px] text-info" />}
            footer={period}
          />
        </section>
      ) : (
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
      )}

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

      {c && c.follow_ups_due > 0 && (
        <Link
          href="/collections"
          className="flex items-center gap-sm rounded-md bg-warning-tint px-md py-sm text-label-md text-warning-text hover:underline"
        >
          <Icon name="event_upcoming" className="text-[18px]" />
          {t("today.customerFollowUps", { count: c.follow_ups_due })}
        </Link>
      )}

      <NextActionsCard actions={actions} t={t} />

      <OperationsSection o={overview} t={t} />

      <Card className="flex flex-col gap-md">
        <h2 className="text-title-md">{t("today.ageingTitle", { total: formatINRCompact(filtered && c ? c.outstanding_paise : s.outstanding) })}</h2>
        <AgeingBar ageing={filtered && c ? c.ageing : s.ageing} notDueLabel={t("today.notDue")} />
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
