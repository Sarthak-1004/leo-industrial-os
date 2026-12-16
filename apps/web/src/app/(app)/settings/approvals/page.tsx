import { Suspense } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { getApprovalRules } from "@/lib/data/admin";
import { saveApprovalRules } from "@/lib/operate/admin-actions";

export const metadata = { title: "Approval rules" };

export default function ApprovalRulesPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

/** QUO-11 thresholds and CRED-03 credit hold. */
async function Content() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "settings.manage")) return <NoAccess message={t("common.noAccess")} />;
  const rules = await getApprovalRules(session);
  return (
    <>
      <header>
        <h1 className="text-headline-lg">{t("admin.approvals.rulesTitle")}</h1>
        <p className="text-body-sm text-text-muted">{t("admin.approvals.rulesSubtitle")}</p>
      </header>
      <Card>
        <ActionForm action={saveApprovalRules} submit={t("admin.save")} className="grid max-w-3xl gap-md md:grid-cols-2">
          <Field label={t("admin.approvals.discountPct")} name="discountPct" inputMode="decimal" defaultValue={rules.discountPct ?? ""} hint={t("admin.approvals.blankOff")} />
          <Field label={t("admin.approvals.value")} name="valueRupees" inputMode="decimal" defaultValue={rules.valuePaise === null ? "" : String(rules.valuePaise / 100)} hint={t("admin.approvals.blankOff")} />
          <label className="flex items-start gap-sm text-body-sm md:col-span-2">
            <input type="checkbox" name="creditHold" defaultChecked={rules.creditHold} className="mt-1" />
            <span>{t("admin.approvals.creditHold")}</span>
          </label>
        </ActionForm>
      </Card>
    </>
  );
}
