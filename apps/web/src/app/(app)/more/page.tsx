import Link from "next/link";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { LanguageSwitcher } from "@/components/shell/language-switcher";
import { BOTTOM_NAV_ITEMS, SIDEBAR_ITEMS, visibleItems } from "@/components/shell/navigation";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { getTranslator } from "@/i18n/server";
import { signOut } from "@/app/login/actions";
import { can, getSession } from "@/lib/auth/session";
import { TenantSwitcher } from "@/components/shell/tenant-switcher";

export const metadata = { title: "More" };

export default function MorePage() {
  // The session and language are per-request data, so they render inside a Suspense boundary.
  return (
    <Suspense fallback={<PageSkeleton />}>
      <MoreContent />
    </Suspense>
  );
}

async function MoreContent() {
  const [{ locale, t }, session] = await Promise.all([getTranslator(), getSession()]);
  const inBottomNav = new Set(BOTTOM_NAV_ITEMS.map((i) => i.href));
  // Modules not in the bottom bar (or hidden from it), limited to what this role can open.
  const items = visibleItems(SIDEBAR_ITEMS, (p) => can(session, p)).filter((i) => !inBottomNav.has(i.href));

  return (
    <>
      <h1 className="text-headline-lg">{t("nav.more")}</h1>
      <Link
        href="/search"
        className="flex min-h-12 items-center gap-md rounded-card border border-border bg-surface px-md py-sm text-text-muted"
      >
        <Icon name="search" className="text-[22px]" />
        <span className="flex-1 text-body-md">{t("search.placeholder")}</span>
      </Link>
      <Card className="p-0">
        <ul className="divide-y divide-border">
          {items.map((item) => (
            <li key={item.href}>
              <Link href={item.href} className="flex min-h-12 items-center gap-md px-md py-sm hover:bg-surface-subtle">
                <Icon name={item.icon} className="text-[22px] text-text-muted" />
                <span className="flex-1 text-body-md">{t(item.labelKey)}</span>
                <Icon name="chevron_right" className="text-[20px] text-text-muted" />
              </Link>
            </li>
          ))}
        </ul>
      </Card>
      <Card className="flex items-center justify-between gap-md">
        <span className="text-body-md">{t("topbar.language")}</span>
        <LanguageSwitcher current={locale} ariaLabel={t("topbar.language")} />
      </Card>
      <Card className="flex flex-col gap-sm">
        <span className="text-title-md">{session.user.name}</span>
        <span className="text-body-sm text-text-muted">
          {session.tenant.name} · {t(`roles.${session.role}`)}
        </span>
        {session.memberships.length > 1 && (
          <div className="rounded-md bg-navy p-sm">
            <TenantSwitcher
              current={session.tenant.id}
              label={t("common.switchCompany")}
              options={session.memberships.map((m) => ({ id: m.tenantId, name: m.tenantName }))}
            />
          </div>
        )}
        <form action={signOut}>
          <button type="submit" className="inline-flex min-h-11 items-center gap-sm text-body-md text-danger-text">
            <Icon name="logout" className="text-[20px]" />
            {t("common.signOut")}
          </button>
        </form>
      </Card>
    </>
  );
}
