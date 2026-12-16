import { Suspense } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listBranches } from "@/lib/data/admin";
import { archiveBranch, saveBranch } from "@/lib/operate/admin-actions";

export const metadata = { title: "Branches" };

export default function BranchesPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

/** PLAT-08: plants, depots and sales offices. */
async function Content() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "settings.manage")) return <NoAccess message={t("common.noAccess")} />;
  const branches = await listBranches(session);
  return (
    <>
      <header>
        <h1 className="text-headline-lg">{t("admin.branches.title")}</h1>
        <p className="text-body-sm text-text-muted">{t("admin.branches.subtitle")}</p>
      </header>
      <Card className="flex flex-col gap-sm">
        {branches.length === 0 ? <p className="text-body-sm text-text-muted">{t("admin.branches.empty")}</p> : (
          <ul className="flex flex-col divide-y divide-border">
            {branches.map((b) => (
              <li key={b.id} className="flex flex-wrap items-end justify-between gap-sm py-sm">
                <ActionForm action={saveBranch} hidden={{ branchId: b.id }} submit={t("admin.save")} variant="secondary" className="flex flex-wrap items-end gap-sm">
                  <Field label={t("admin.branches.name")} name="name" defaultValue={b.name} required minLength={2} maxLength={80} />
                  <Field label={t("admin.branches.code")} name="code" defaultValue={b.code ?? ""} maxLength={8} className="w-28 font-mono" />
                </ActionForm>
                <ActionForm action={archiveBranch} hidden={{ branchId: b.id }} submit={t("admin.archive")} variant="ghost" confirm={t("admin.archiveConfirm")} />
              </li>
            ))}
          </ul>
        )}
      </Card>
      {!session.demo && (
        <Card>
          <ActionForm action={saveBranch} submit={t("admin.add")} icon="add" className="flex flex-wrap items-end gap-sm">
            <Field label={t("admin.branches.name")} name="name" required minLength={2} maxLength={80} />
            <Field label={t("admin.branches.code")} name="code" maxLength={8} className="w-28 font-mono" />
          </ActionForm>
        </Card>
      )}
    </>
  );
}
