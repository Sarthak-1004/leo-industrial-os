import { Suspense } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, type Tone } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, inputClass } from "@/components/ui/field";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import type { MessageKey, Translate } from "@/i18n/config";
import { getTranslator } from "@/i18n/server";
import { BILLING_MODULES, type BillingState } from "@/lib/auth/permissions";
import { getSession } from "@/lib/auth/session";
import { platformSavePlan, platformSetSubscription } from "@/lib/billing/actions";
import { getPlatformOverview, isPlatformAdmin, type Plan, type PlatformTenant } from "@/lib/data/billing";
import { formatDay } from "@/lib/format";

export const metadata = { title: "Platform" };

export default function PlatformPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

const TONE: Record<BillingState, Tone> = { unmanaged: "neutral", trial: "info", active: "success", grace: "warning", suspended: "danger" };
const rupees = (paise: number | null) => (paise === null ? "" : String(paise / 100));
const text = (v: number | null) => (v === null ? "" : String(v));

function Modules({ t, value }: { t: Translate; value: string[] | null }) {
  return (
    <fieldset className="flex flex-wrap items-center gap-sm text-body-sm">
      <legend className="sr-only">{t("platform.modules")}</legend>
      <label className="flex items-center gap-xs"><input type="checkbox" name="allModules" defaultChecked={value === null} />{t("billing.allModules")}</label>
      {BILLING_MODULES.map((mod) => (
        <label key={mod} className="flex items-center gap-xs">
          <input type="checkbox" name="module" value={mod} defaultChecked={value?.includes(mod)} />{t(`billing.modules.${mod}` as MessageKey)}
        </label>
      ))}
    </fieldset>
  );
}

function PlanFields({ plan, t }: { plan?: Plan; t: Translate }) {
  return (
    <div className="grid gap-sm md:grid-cols-4">
      <Field label={t("platform.code")} name="code" defaultValue={plan?.code ?? ""} required pattern="[a-z0-9_]{2,30}" className="font-mono" />
      <Field label={t("platform.name")} name="name" defaultValue={plan?.name ?? ""} required />
      <Field label={t("platform.monthly")} name="monthly" inputMode="decimal" defaultValue={rupees(plan?.monthlyPricePaise ?? null)} />
      <Field label={t("platform.annual")} name="annual" inputMode="decimal" defaultValue={rupees(plan?.annualPricePaise ?? null)} />
      <Field label={t("platform.seats")} name="seats" inputMode="numeric" defaultValue={text(plan?.seats ?? null)} />
      <Field label={t("platform.messages")} name="messages" inputMode="numeric" defaultValue={text(plan?.messageAllowance ?? null)} />
      <Field label={t("platform.ai")} name="ai" inputMode="numeric" defaultValue={text(plan?.aiAllowance ?? null)} />
      <Field label={t("platform.trialDays")} name="trialDays" inputMode="numeric" defaultValue={String(plan?.trialDays ?? 14)} />
      <Field label={t("platform.rzpMonthly")} name="rzpMonthly" defaultValue={plan?.razorpayPlanMonthly ?? ""} className="font-mono" />
      <Field label={t("platform.rzpAnnual")} name="rzpAnnual" defaultValue={plan?.razorpayPlanAnnual ?? ""} className="font-mono" />
      <Field label={t("platform.sort")} name="sort" inputMode="numeric" defaultValue={String(plan?.sort ?? 0)} />
      <Field label={t("platform.description")} name="description" defaultValue={plan?.description ?? ""} maxLength={500} />
      <div className="flex flex-wrap items-center gap-md md:col-span-4">
        <Modules t={t} value={plan ? plan.modules : null} />
        <label className="flex items-center gap-xs text-body-sm"><input type="checkbox" name="active" defaultChecked={plan?.active ?? true} />{t("platform.active")}</label>
        <label className="flex items-center gap-xs text-body-sm"><input type="checkbox" name="defaultForNew" defaultChecked={plan?.defaultForNew} />{t("platform.defaultForNew")}</label>
      </div>
    </div>
  );
}

function TenantForm({ tenant, plans, t }: { tenant: PlatformTenant; plans: Plan[]; t: Translate }) {
  return (
    <div className="flex flex-col gap-sm">
      <ActionForm action={platformSetSubscription} hidden={{ tenantId: tenant.id }} submit={t("admin.save")} variant="secondary" className="flex flex-col gap-sm">
        <div className="grid gap-sm md:grid-cols-4">
          <Field label={t("platform.plan")} name="planId">
            <select name="planId" defaultValue={tenant.planId ?? ""} className={inputClass}>
              <option value="">—</option>
              {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <Field label={t("platform.trialEndsOn")} name="trialEndsOn" type="date" defaultValue={tenant.trialEndsOn ?? ""} />
          <Field label={t("platform.paidUntil")} name="paidUntil" type="date" defaultValue={tenant.paidUntil ?? ""} />
          <Field label={t("platform.graceDays")} name="graceDays" inputMode="numeric" defaultValue={String(tenant.graceDays ?? 15)} />
          <Field label={t("platform.seatsOverride")} name="seats" inputMode="numeric" defaultValue={text(tenant.seats)} />
          <Field label={t("platform.messages")} name="messages" inputMode="numeric" defaultValue={text(tenant.messageAllowance)} />
          <Field label={t("platform.ai")} name="ai" inputMode="numeric" defaultValue={text(tenant.aiAllowance)} />
          <Field label={t("platform.notes")} name="notes" defaultValue={tenant.notes ?? ""} maxLength={1000} />
        </div>
        <Modules t={t} value={tenant.modules} />
        <p className="text-label-md text-text-muted">{t("platform.blankHint")}</p>
      </ActionForm>
      {tenant.managed && (
        <ActionForm action={platformSetSubscription} hidden={{ tenantId: tenant.id, intent: "remove" }} submit={t("platform.remove")} variant="ghost" confirm={t("platform.removeConfirm")} />
      )}
    </div>
  );
}

/** BILL-01: the platform admin's plans and each company's subscription. Prices live only here. */
async function Content() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!(await isPlatformAdmin(session))) return <NoAccess message={t("common.noAccess")} />;
  const { plans, tenants } = await getPlatformOverview();
  return (
    <>
      <header>
        <h1 className="text-headline-lg">{t("platform.title")}</h1>
        <p className="max-w-3xl text-body-sm text-text-muted">{t("platform.subtitle")}</p>
      </header>
      <Card className="flex flex-col gap-md">
        <CardHeader title={t("platform.plans")} />
        {plans.map((p) => (
          <ActionForm key={p.id} action={platformSavePlan} hidden={{ planId: p.id }} submit={t("admin.save")} variant="secondary" className="flex flex-col gap-sm border-b border-border pb-md">
            <PlanFields plan={p} t={t} />
          </ActionForm>
        ))}
        <ActionForm action={platformSavePlan} submit={t("platform.newPlan")} icon="add" className="flex flex-col gap-sm">
          <PlanFields t={t} />
        </ActionForm>
      </Card>
      <section className="flex flex-col gap-md">
        <h2 className="text-title-lg">{t("platform.companies", { count: tenants.length })}</h2>
        {tenants.map((tn) => (
          <Card key={tn.id} className="flex flex-col gap-sm">
            <p className="flex flex-wrap items-center gap-sm">
              <span className="text-title-md">{tn.name}</span>
              <Badge tone={TONE[tn.state]}>{t(`billing.states.${tn.state}`)}</Badge>
              {tn.online && <Badge tone="info">{t("platform.online", { status: tn.providerStatus ?? "—" })}</Badge>}
              <span className="text-label-md text-text-muted">{t("platform.members", { count: tn.members, since: formatDay(tn.createdAt.slice(0, 10)) })}</span>
            </p>
            <TenantForm tenant={tn} plans={plans} t={t} />
          </Card>
        ))}
      </section>
    </>
  );
}
