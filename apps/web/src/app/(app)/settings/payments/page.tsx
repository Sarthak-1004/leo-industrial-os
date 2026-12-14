import { Suspense } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { getGatewayStatus } from "@/lib/data/admin";
import { appOrigin } from "@/lib/origin";
import { savePaymentGateway } from "@/lib/operate/admin-actions";

export const metadata = { title: "Payments" };

export default function PaymentsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

/** COL-11: the company's own Razorpay account. Secrets are write-only here. */
async function Content() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "settings.manage")) return <NoAccess message={t("common.noAccess")} />;
  const [status, origin] = await Promise.all([getGatewayStatus(session), appOrigin()]);
  const webhook = `${origin}/api/payments/razorpay/${session.tenant.id}`;
  return (
    <>
      <header className="flex flex-wrap items-start justify-between gap-sm">
        <div>
          <h1 className="text-headline-lg">{t("admin.payments.title")}</h1>
          <p className="max-w-3xl text-body-sm text-text-muted">{t("admin.payments.subtitle")}</p>
        </div>
        <Badge tone={status.configured && status.enabled ? "success" : "neutral"}>
          {status.configured ? t("admin.payments.connected", { key: status.keyId ?? "" }) : t("admin.payments.notConnected")}
        </Badge>
      </header>
      <Card>
        <ActionForm action={savePaymentGateway} submit={t("admin.save")} className="grid max-w-3xl gap-md md:grid-cols-2">
          <Field label={t("admin.payments.keyId")} name="keyId" defaultValue={status.keyId ?? ""} required className="font-mono md:col-span-2" autoComplete="off" />
          <Field label={t("admin.payments.keySecret")} name="keySecret" type="password" autoComplete="new-password" required={!status.configured} hint={status.configured ? t("admin.payments.secretKept") : undefined} />
          <Field label={t("admin.payments.webhookSecret")} name="webhookSecret" type="password" autoComplete="new-password" required={!status.configured} hint={status.configured ? t("admin.payments.secretKept") : undefined} />
          <label className="flex items-center gap-sm text-body-sm md:col-span-2">
            <input type="checkbox" name="enabled" defaultChecked={!status.configured || status.enabled} />
            <span>{t("admin.payments.enabled")}</span>
          </label>
        </ActionForm>
      </Card>
      <Card className="flex flex-col gap-xs">
        <p className="text-body-sm text-text-muted">{t("admin.payments.webhookUrl")}</p>
        <code className="break-all font-mono text-mono-sm">{webhook}</code>
      </Card>
    </>
  );
}
