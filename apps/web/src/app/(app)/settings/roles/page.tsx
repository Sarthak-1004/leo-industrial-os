import { Suspense } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, inputClass } from "@/components/ui/field";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import type { MessageKey, Translate } from "@/i18n/config";
import { getTranslator } from "@/i18n/server";
import { PERMISSIONS, ROLES, type Permission } from "@/lib/auth/permissions";
import { can, getSession } from "@/lib/auth/session";
import { listCustomRoles, type CustomRole } from "@/lib/data/admin";
import { archiveCustomRole, saveCustomRole } from "@/lib/operate/admin-actions";

export const metadata = { title: "Custom roles" };

export default function RolesPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

// Billing stays with the owner; it is never part of a custom role.
const GRANTABLE = PERMISSIONS.filter((p) => p !== "billing.manage");
const MODULES = [...new Set(GRANTABLE.map((p) => p.split(".")[0]))];
const BASES = ROLES.filter((r) => r !== "owner" && r !== "admin");

function RoleFields({ role, t, mine }: { role?: CustomRole; t: Translate; mine: readonly Permission[] }) {
  return (
    <>
      <div className="flex flex-wrap items-end gap-sm">
        <Field label={t("admin.roles.name")} name="name" defaultValue={role?.name ?? ""} required minLength={2} maxLength={60} />
        <Field label={t("admin.roles.baseRole")} name="baseRole">
          <select name="baseRole" defaultValue={role?.baseRole ?? "read_only"} className={inputClass}>
            {BASES.map((r) => <option key={r} value={r}>{t(`roles.${r}`)}</option>)}
          </select>
        </Field>
      </div>
      <fieldset className="grid gap-sm sm:grid-cols-2 lg:grid-cols-3">
        <legend className="mb-xs text-label-md text-text-muted">{t("admin.roles.permissions")}</legend>
        {MODULES.map((mod) => (
          <div key={mod} className="rounded-md border border-border p-sm">
            <p className="text-label-lg">{t(`admin.roles.modules.${mod}` as MessageKey)}</p>
            {GRANTABLE.filter((p) => p.startsWith(`${mod}.`)).map((p) => (
              <label key={p} className="flex items-center gap-sm text-body-sm">
                {/* Only what the granter holds can be granted (the database checks the same). */}
                <input type="checkbox" name="permission" value={p} defaultChecked={role?.permissions.includes(p)} disabled={!mine.includes(p)} />
                {t(`admin.roles.actions.${p.split(".")[1]}` as MessageKey)}
              </label>
            ))}
          </div>
        ))}
      </fieldset>
    </>
  );
}

/** PLAT-09: roles built from a template, with exactly the permissions ticked. */
async function Content() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "users.manage")) return <NoAccess message={t("common.noAccess")} />;
  const roles = await listCustomRoles(session);
  return (
    <>
      <header>
        <h1 className="text-headline-lg">{t("admin.roles.title")}</h1>
        <p className="max-w-3xl text-body-sm text-text-muted">{t("admin.roles.subtitle")}</p>
      </header>
      {roles.length === 0 && <p className="text-body-sm text-text-muted">{t("admin.roles.empty")}</p>}
      {roles.map((r) => (
        <Card key={r.id} className="flex flex-col gap-sm">
          <CardHeader
            title={r.name}
            action={<ActionForm action={archiveCustomRole} hidden={{ roleId: r.id }} submit={t("admin.archive")} variant="ghost" confirm={t("admin.archiveConfirm")} />}
          />
          <ActionForm action={saveCustomRole} hidden={{ roleId: r.id }} submit={t("admin.save")} className="flex flex-col gap-md">
            <RoleFields role={r} t={t} mine={session.permissions} />
          </ActionForm>
        </Card>
      ))}
      {!session.demo && (
        <Card className="flex flex-col gap-sm">
          <CardHeader title={t("admin.add")} />
          <ActionForm action={saveCustomRole} submit={t("admin.add")} icon="add" className="flex flex-col gap-md">
            <RoleFields t={t} mine={session.permissions} />
          </ActionForm>
        </Card>
      )}
    </>
  );
}
