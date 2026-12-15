import { Suspense } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, type Tone } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import type { MessageKey } from "@/i18n/config";
import { getTranslator } from "@/i18n/server";
import type { BillingState } from "@/lib/auth/permissions";
import { can, getSession } from "@/lib/auth/session";
import { cancelSubscription, startCheckout } from "@/lib/billing/actions";
import { getBillingOverview, listPlans } from "@/lib/data/billing";
import { formatDate, formatDay, formatINR } from "@/lib/format";
import { leoBillingKeys } from "@/lib/payments/razorpay";

export const metadata = { title: "Plan & billing" };

export default function BillingPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

const TONE: Record<BillingState, Tone> = { unmanaged: "neutral", trial: "info", active: "success", grace: "warning", suspended: "danger" };

/** BILL-02 plan, renewal, seats and usage; BILL-03 the published grace policy; BILL-04 history; BILL-05 checkout. */
async function Content() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "billing.manage")) return <NoAccess message={t("common.noAccess")} />;
  const [b, plans] = await Promise.all([getBillingOverview(session), listPlans(session)]);
  const online = Boolean(leoBillingKeys()) && !session.demo;
  const of = (used: number, limit: number | null) => (limit === null ? t("billing.noLimit", { used }) : t("billing.ofLimit", { used, limit }));
  const renewal = b.paidUntil ?? b.trialEndsOn;
  // Gateway event names we do not translate are shown as they are.
  const eventLabel = (kind: string) => {
    const key = `billing.events.${kind.replace(".", "_")}` as MessageKey;
    const label = t(key);
    return label === key ? kind : label;
  };
  const forSale = plans.filter((p) => p.active && (p.monthlyPricePaise !== null || p.annualPricePaise !== null));

  return (
    <>
      <header className="flex flex-wrap items-start justify-between gap-sm">
        <div>
          <h1 className="text-headline-lg">{t("billing.title")}</h1>
          <p className="text-body-sm text-text-muted">{t("billing.subtitle")}</p>
        </div>
        <Badge tone={TONE[b.state]}>{t(`billing.states.${b.state}`)}</Badge>
      </header>

      <section className="grid gap-md md:grid-cols-3">
        <Card className="flex flex-col gap-xs">
          <p className="text-label-md text-text-muted">{t("billing.plan")}</p>
          <p className="text-title-lg">{b.plan?.name ?? t("billing.noPlan")}</p>
          {b.interval && <p className="text-body-sm text-text-muted">{t(`billing.interval.${b.interval}`)}</p>}
          {b.pendingPlan && <p className="text-label-md text-info-text">{t("billing.pendingPlan", { plan: b.pendingPlan })}</p>}
        </Card>
        <Card className="flex flex-col gap-xs">
          <p className="text-label-md text-text-muted">{b.state === "trial" ? t("billing.trialEnds") : t("billing.paidUntil")}</p>
          <p className="text-title-lg">{renewal ? formatDay(renewal) : "—"}</p>
          {b.cancelledAt && <p className="text-label-md text-warning-text">{t("billing.cancelledNote")}</p>}
        </Card>
        <Card className="flex flex-col gap-xs">
          <p className="text-label-md text-text-muted">{t("billing.seats")}</p>
          <p className="text-title-lg">{of(b.seats.used, b.seats.limit)}</p>
          {b.seats.invited > 0 && <p className="text-body-sm text-text-muted">{t("billing.invited", { count: b.seats.invited })}</p>}
        </Card>
      </section>

      {b.state !== "unmanaged" && (
        <Card className={b.state === "grace" || b.state === "suspended" ? "border-warning" : ""}>
          <p className="text-body-sm">{t("billing.policy", { date: b.graceEndsOn ? formatDay(b.graceEndsOn) : "—", days: b.graceDays })}</p>
        </Card>
      )}

      <Card className="flex flex-col gap-sm">
        <CardHeader title={t("billing.usage", { month: formatDay(b.usage.month).slice(3) })} />
        <dl className="grid gap-md text-body-sm sm:grid-cols-3">
          <div>
            <dt className="text-label-md text-text-muted">{t("billing.whatsapp")}</dt>
            <dd className="text-title-md">{of(b.usage.whatsapp, b.allowances.messages)}</dd>
            <dd className="text-label-md text-text-muted">{t("billing.whatsappCost", { amount: formatINR(Math.round(b.usage.whatsappCostPaise)) })}</dd>
          </div>
          <div>
            <dt className="text-label-md text-text-muted">{t("billing.email")}</dt>
            <dd className="text-title-md">{b.usage.email}</dd>
          </div>
          <div>
            <dt className="text-label-md text-text-muted">{t("billing.ai")}</dt>
            <dd className="text-title-md">{of(b.usage.ai, b.allowances.ai)}</dd>
          </div>
        </dl>
      </Card>

      {forSale.length > 0 && (
        <Card className="flex flex-col gap-sm">
          <CardHeader title={t("billing.plans")} />
          <ul className="grid gap-md md:grid-cols-2 xl:grid-cols-3">
            {forSale.map((p) => (
              <li key={p.id} className={`flex flex-col gap-sm rounded-md border p-md ${b.plan?.id === p.id ? "border-kesarix-orange" : "border-border"}`}>
                <p className="flex items-center justify-between gap-sm text-title-md">
                  {p.name}
                  {b.plan?.id === p.id && <Badge tone="brand">{t("billing.current")}</Badge>}
                </p>
                {p.description && <p className="text-body-sm text-text-muted">{p.description}</p>}
                <ul className="text-body-sm">
                  {p.monthlyPricePaise !== null && <li>{t("billing.perMonth", { amount: formatINR(p.monthlyPricePaise) })}</li>}
                  {p.annualPricePaise !== null && <li>{t("billing.perYear", { amount: formatINR(p.annualPricePaise) })}</li>}
                  <li>{p.seats === null ? t("billing.anyUsers") : t("billing.usersUpTo", { count: p.seats })}</li>
                  <li>{p.modules === null ? t("billing.allModules") : p.modules.map((mod) => t(`billing.modules.${mod}` as MessageKey)).join(", ")}</li>
                  {p.messageAllowance !== null && <li>{t("billing.messagesAllowance", { count: p.messageAllowance })}</li>}
                  {p.aiAllowance !== null && <li>{t("billing.aiAllowance", { count: p.aiAllowance })}</li>}
                </ul>
                {online && (p.razorpayPlanMonthly || p.razorpayPlanAnnual) ? (
                  <div className="mt-auto flex flex-wrap gap-sm">
                    {p.razorpayPlanMonthly && <ActionForm action={startCheckout} hidden={{ planId: p.id, interval: "month" }} submit={t("billing.payMonthly")} variant="secondary" />}
                    {p.razorpayPlanAnnual && <ActionForm action={startCheckout} hidden={{ planId: p.id, interval: "year" }} submit={t("billing.payAnnually")} />}
                  </div>
                ) : (
                  <p className="mt-auto text-label-md text-text-muted">{t("billing.contactUs")}</p>
                )}
              </li>
            ))}
          </ul>
          <p className="text-label-md text-text-muted">{t("billing.checkoutNote")}</p>
        </Card>
      )}

      {b.online && !b.cancelledAt && online && (
        <Card>
          <ActionForm action={cancelSubscription} submit={t("billing.cancel")} variant="ghost" confirm={t("billing.cancelConfirm")} />
        </Card>
      )}

      <Card className="flex flex-col gap-sm">
        <CardHeader title={t("billing.history")} />
        {b.events.length === 0 ? <p className="text-body-sm text-text-muted">{t("billing.noHistory")}</p> : (
          <ul className="divide-y divide-border text-body-sm">
            {b.events.map((e, i) => (
              <li key={`${e.at}-${i}`} className="flex flex-wrap items-center justify-between gap-sm py-xs">
                <span>{eventLabel(e.kind)}</span>
                {e.amountPaise !== null && <span className="tabular-nums">{formatINR(e.amountPaise)}</span>}
                <span className="text-label-md text-text-muted">{formatDate(new Date(e.at), session.tenant.timezone)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
