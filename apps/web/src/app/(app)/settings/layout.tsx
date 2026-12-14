import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { SettingsTabs, type SettingsTab } from "./settings-tabs";

export default async function SettingsLayout({ children }: LayoutProps<"/settings">) {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  const soon = (label: string, phase: string): SettingsTab => ({
    label,
    comingIn: t("settings.comingIn", { phase }),
  });
  const tabs: SettingsTab[] = [
    ...(can(session, "settings.view") ? [{ href: "/settings", label: t("settings.tabs.company") }] : []),
    ...(can(session, "users.view") ? [{ href: "/settings/users", label: t("settings.tabs.users") }] : []),
    ...(can(session, "audit.view") ? [{ href: "/settings/audit", label: t("settings.tabs.audit") }] : []),
    ...(can(session, "tally.manage") ? [{ href: "/settings/tally", label: t("settings.tabs.tally") }] : []),
    ...(can(session, "settings.manage") ? [{ href: "/settings/whatsapp", label: t("settings.tabs.whatsapp") }] : []),
    ...(can(session, "settings.manage") ? [{ href: "/settings/numbering", label: t("settings.tabs.numbering") }] : []),
    ...(can(session, "settings.manage") ? [{ href: "/settings/documents", label: t("settings.tabs.documents") }] : []),
    ...(can(session, "settings.manage") ? [{ href: "/settings/branches", label: t("admin.branches.tab") }] : []),
    ...(can(session, "users.manage") ? [{ href: "/settings/roles", label: t("admin.roles.tab") }] : []),
    ...(can(session, "settings.manage") ? [{ href: "/settings/approvals", label: t("admin.approvals.tab") }] : []),
    ...(can(session, "quotations.approve") ? [{ href: "/settings/price-lists", label: t("admin.priceLists.tab") }] : []),
    ...(can(session, "settings.manage") ? [{ href: "/settings/payments", label: t("admin.payments.tab") }] : []),
    { href: "/settings/security", label: t("settings.tabs.security") },
    ...(session.role === "owner" ? [{ href: "/settings/data", label: t("settings.tabs.data") }] : []),
    soon(t("settings.tabs.billing"), "Phase 12"),
  ];

  return (
    <div className="flex flex-col items-start gap-lg lg:flex-row">
      <SettingsTabs tabs={tabs} ariaLabel={t("settings.title")} />
      <div className="flex w-full min-w-0 flex-1 flex-col gap-md">{children}</div>
    </div>
  );
}
