import Link from "next/link";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { Badge, overdueTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { getTranslator } from "@/i18n/server";
import { daysBetween, formatDate, formatINR, formatINRCompact } from "@/lib/format";
import { mockSession } from "@/lib/mock/session";
import { todaySample as d } from "@/lib/mock/today";

export const metadata = { title: "Today" };

function Kpi({ label, value, valueClass = "", aside, footer }: {
  label: string;
  value: string;
  valueClass?: string;
  aside: ReactNode;
  footer: ReactNode;
}) {
  return (
    <Card className="flex flex-col justify-between gap-sm">
      <div className="flex items-center justify-between gap-sm">
        <span className="text-label-md text-text-muted">{label}</span>
        {aside}
      </div>
      <p className={`text-headline-lg tabular-nums lg:text-display-md ${valueClass}`}>{value}</p>
      <span className="text-label-md text-text-muted tabular-nums">{footer}</span>
    </Card>
  );
}

function Row({ title, note, noteClass = "text-text-muted", right }: {
  title: string;
  note: string;
  noteClass?: string;
  right: ReactNode;
}) {
  return (
    <li>
      <Link href="/customers" className="flex items-center justify-between gap-sm rounded-sm px-xs py-sm hover:bg-surface-subtle">
        <span className="min-w-0">
          <span className="block truncate text-body-sm font-medium">{title}</span>
          <span className={`block text-label-md ${noteClass}`}>{note}</span>
        </span>
        <span className="shrink-0 text-right">{right}</span>
      </Link>
    </li>
  );
}

export default async function TodayPage() {
  const { t } = await getTranslator();
  // "Today" and days-left must reflect the request time, never a prerendered one.
  await connection();
  const now = new Date();
  const tz = mockSession.tenant.timezone;
  const ageingTotal = d.ageing.reduce((sum, b) => sum + b.amount, 0);
  const promisesTotal = d.promisesToday.reduce((sum, p) => sum + p.amount, 0);

  return (
    <>
      <div className="flex flex-col gap-md lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-headline-lg">{t("today.title", { date: formatDate(now, tz) })}</h1>
          <p className="text-body-sm text-text-muted">{t("today.subtitle")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-sm">
          <Button icon="sync">{t("today.syncTally")}</Button>
          <Button variant="primary" icon="chat">{t("today.sendBulkReminders")}</Button>
        </div>
      </div>

      <p className="rounded-md bg-info-tint px-md py-sm text-label-md text-info-text">
        <Icon name="info" className="mr-xs text-[16px]" />
        {t("today.sampleData")}
      </p>

      <section className="grid grid-cols-2 gap-md lg:grid-cols-4">
        <Kpi
          label={t("today.totalOutstanding")}
          value={formatINRCompact(d.totalOutstanding)}
          aside={<Icon name="account_balance_wallet" className="text-[18px] text-text-muted" />}
          footer={t("today.acrossCustomers", { count: d.activeCustomers })}
        />
        <Kpi
          label={t("today.overdue")}
          value={formatINRCompact(d.overdue)}
          valueClass="text-danger"
          aside={
            <Badge tone="success" className="hidden sm:inline-flex">
              ↓{formatINRCompact(Math.abs(d.overdueChange))} {t("today.sinceYesterday")}
            </Badge>
          }
          footer={t("today.overdueInvoices", { invoices: d.overdueInvoices, accounts: d.overdueAccounts })}
        />
        <Kpi
          label={t("today.collectedThisMonth")}
          value={formatINRCompact(d.collectedThisMonth)}
          aside={<Icon name="payments" className="text-[18px] text-success" />}
          footer={
            <span className="text-success-text">
              {t("today.ofTarget", {
                percent: Math.round((d.collectedThisMonth / d.monthTarget) * 100),
                target: formatINRCompact(d.monthTarget),
              })}
            </span>
          }
        />
        <Kpi
          label={t("today.dso")}
          value={t("today.days", { count: d.dsoDays })}
          aside={<Icon name="schedule" className="text-[18px] text-info" />}
          footer={t("today.dsoImproved", { previous: d.dsoPreviousDays })}
        />
      </section>

      <Card className="flex flex-col gap-md">
        <div className="flex flex-col gap-sm lg:flex-row lg:items-center lg:justify-between">
          <h2 className="text-title-md">{t("today.ageingTitle", { total: formatINRCompact(ageingTotal) })}</h2>
          <ul className="flex flex-wrap items-center gap-x-md gap-y-xs">
            {d.ageing.map((b) => (
              <li key={b.key} className="inline-flex items-center gap-xs text-label-md text-text-muted tabular-nums">
                <span className={`inline-block h-2.5 w-2.5 rounded-sm ${b.color}`} aria-hidden="true" />
                {b.label ?? t("today.notDue")} {formatINRCompact(b.amount)}
              </li>
            ))}
          </ul>
        </div>
        <div className="flex h-3.5 w-full gap-0.5 overflow-hidden rounded-full bg-surface-subtle" aria-hidden="true">
          {d.ageing.map((b) => (
            <div key={b.key} className={`h-full ${b.color}`} style={{ width: `${(b.amount / ageingTotal) * 100}%` }} />
          ))}
        </div>
      </Card>

      <section className="grid grid-cols-1 gap-md lg:grid-cols-3">
        <Card className="flex flex-col gap-sm">
          <CardHeader
            title={t("today.topOverdue")}
            action={<Link href="/collections" className="text-label-md text-info hover:underline">{t("today.viewAll")}</Link>}
          />
          <ul className="divide-y divide-border">
            {d.topOverdue.map((c) => (
              <Row
                key={c.name}
                title={c.name}
                note={c.note}
                right={
                  <>
                    <span className={`block text-body-sm font-semibold tabular-nums ${c.days > 50 ? "text-danger" : ""}`}>
                      {formatINR(c.amount)}
                    </span>
                    <Badge tone={overdueTone(c.days)}>{c.days}d</Badge>
                  </>
                }
              />
            ))}
          </ul>
        </Card>

        <Card className="flex flex-col gap-sm">
          <CardHeader title={t("today.promisesToday")} action={<Badge tone="info">{formatINRCompact(promisesTotal)}</Badge>} />
          <ul className="divide-y divide-border">
            {d.promisesToday.map((p) => (
              <Row
                key={p.name}
                title={p.name}
                note={p.note}
                right={<span className="text-body-sm font-semibold tabular-nums">{formatINR(p.amount)}</span>}
              />
            ))}
          </ul>
        </Card>

        <Card className="flex flex-col gap-sm">
          <CardHeader title={t("today.msmeAlerts")} action={<Badge tone="warning">Sec 43B(h)</Badge>} />
          <ul className="divide-y divide-border">
            {d.msmeAlerts.map((a) => {
              const deadline = new Date(`${a.deadline}T00:00:00+05:30`);
              const daysLeft = daysBetween(now, deadline, tz);
              return (
                <Row
                  key={a.name}
                  title={a.name}
                  note={t("today.deadline", { date: formatDate(deadline, tz), days: daysLeft })}
                  noteClass={daysLeft <= 5 ? "text-danger-text" : "text-warning-text"}
                  right={<span className="text-body-sm font-semibold tabular-nums">{formatINR(a.amount)}</span>}
                />
              );
            })}
          </ul>
        </Card>
      </section>
    </>
  );
}
