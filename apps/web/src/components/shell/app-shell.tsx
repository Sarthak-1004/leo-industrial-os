import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { getTranslator } from "@/i18n/server";
import { signOut } from "@/app/login/actions";
import { can, getSession } from "@/lib/auth/session";
import { getUnreadCount } from "@/lib/data/messaging";
import { getTallyStatus } from "@/lib/data/tally";
import { ago, isStale } from "@/lib/relative-time";
import { addDaysIso, formatDay, todayIso } from "@/lib/format";
import { LanguageSwitcher } from "./language-switcher";
import { BOTTOM_NAV_ITEMS, SIDEBAR_ITEMS, visibleItems } from "./navigation";
import { BottomNav, SidebarNav } from "./sidebar-nav";
import { TenantSwitcher } from "./tenant-switcher";

function LeoMark() {
  return (
    <span className="flex h-7 w-7 items-center justify-center rounded-sm bg-kesarix-orange" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
        <path d="M5 4H9V16H19V20H5V4Z" fill="currentColor" className="text-on-kesarix-orange" />
      </svg>
    </span>
  );
}

function SyncChip({ label, stale }: { label: string; stale: boolean }) {
  return (
    <span className={`inline-flex items-center gap-xs rounded-full px-sm py-xs text-label-md ${stale ? "bg-danger-tint text-danger-text" : "bg-success-tint text-success-text"}`}>
      <span className={`h-2 w-2 rounded-full ${stale ? "bg-danger" : "bg-success"}`} aria-hidden="true" />
      {label}
    </span>
  );
}

/** Authenticated application frame: navy sidebar + top bar on desktop, bottom nav on mobile. */
export async function AppShell({ children }: { children: ReactNode }) {
  const [{ locale, t }, session] = await Promise.all([getTranslator(), getSession()]);
  const { tenant, user } = session;
  const [tally, unread] = await Promise.all([getTallyStatus(session), getUnreadCount(session)]);
  const allowed = (p: Parameters<typeof can>[1]) => can(session, p);
  const sidebarItems = visibleItems(SIDEBAR_ITEMS, allowed).map((i) => ({ href: i.href, icon: i.icon, label: t(i.labelKey) }));
  const bottomItems = visibleItems(BOTTOM_NAV_ITEMS, allowed).map((i) => ({ href: i.href, icon: i.icon, label: t(i.labelKey) }));
  // DASH-04: data freshness is always visible once Tally is connected.
  const tallyStale = tally?.enabled ? isStale(tally.lastSuccessAt) : false;
  const syncLabel = tally?.enabled
    ? t(tallyStale ? "topbar.tallyStale" : "topbar.tallySyncedWhen", { when: ago(tally.lastSuccessAt, t) })
    : null;

  // BILL-03: say plainly when the trial is ending, payment is overdue, or the company is read-only.
  const { billing } = session;
  const today = todayIso(tenant.timezone);
  const trialSoon = billing.state === "trial" && billing.trialEndsOn !== null && billing.trialEndsOn <= addDaysIso(today, 7);
  const billingBanner =
    billing.state === "suspended" ? { danger: true, text: t("billing.banner.suspended") }
    : billing.state === "grace" ? { danger: false, text: t("billing.banner.grace", { date: billing.graceEndsOn ? formatDay(billing.graceEndsOn) : "—" }) }
    : trialSoon ? { danger: false, text: t("billing.banner.trial", { date: formatDay(billing.trialEndsOn!) }) }
    : null;

  return (
    <div lang={locale} className="flex min-h-screen">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-[232px] shrink-0 flex-col border-r border-navy-hover bg-navy text-on-navy lg:flex print:hidden">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-navy-hover px-md">
          <Link href="/" className="flex items-center gap-sm text-title-md">
            <LeoMark />
            Leo
          </Link>
          <span className="text-label-sm text-navy-muted">KesariX</span>
        </div>
        <SidebarNav items={sidebarItems} ariaLabel={t("nav.mainNavigation")} />
        <div className="flex flex-col gap-sm border-t border-navy-hover p-md">
          {session.memberships.length > 1 ? (
            <TenantSwitcher
              current={tenant.id}
              label={t("common.switchCompany")}
              options={session.memberships.map((m) => ({ id: m.tenantId, name: m.tenantName }))}
            />
          ) : (
            <span className="text-label-md">{tenant.name}</span>
          )}
          {tenant.gstin && <span className="font-mono text-mono-sm text-navy-muted">{tenant.gstin}</span>}
          <span className="text-label-sm text-navy-muted">{t(`roles.${session.role}`)}</span>
          <form action={signOut}>
            <button type="submit" className="inline-flex items-center gap-xs text-label-md text-navy-muted hover:text-on-navy">
              <Icon name="logout" className="text-[16px]" />
              {t("common.signOut")}
            </button>
          </form>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center justify-between gap-md border-b border-border bg-surface px-md lg:px-lg print:hidden">
          <div className="flex items-center gap-sm lg:hidden">
            <LeoMark />
            <span className="truncate text-title-md">{tenant.name}</span>
          </div>
          {/* Quick search across customers, invoices, orders, suppliers and items (DATA-05). */}
          <form action="/search" method="get" role="search" className="hidden lg:flex">
            <label className="flex w-96 items-center gap-sm rounded-md border border-border bg-canvas px-sm py-xs focus-within:border-kesarix-orange">
              <Icon name="search" className="text-[18px] text-text-muted" />
              <span className="sr-only">{t("topbar.searchPlaceholder")}</span>
              <input
                type="search"
                name="q"
                maxLength={80}
                placeholder={t("topbar.searchPlaceholder")}
                className="flex-1 border-0 bg-transparent p-0 text-body-sm outline-none placeholder:text-text-muted"
              />
            </label>
          </form>
          <div className="flex items-center gap-sm lg:gap-md">
            {syncLabel && (
              <span className="hidden sm:inline-flex">
                <SyncChip label={syncLabel} stale={tallyStale} />
              </span>
            )}
            <span className="hidden lg:inline-flex">
              <LanguageSwitcher current={locale} ariaLabel={t("topbar.language")} />
            </span>
            {(can(session, "enquiries.create") || can(session, "receivables.edit")) && (
              <Link
                href="/capture"
                aria-label={t("capture.title")}
                className="hidden h-9 w-9 items-center justify-center rounded-md border border-border bg-surface text-on-surface-subtle hover:bg-surface-subtle lg:inline-flex"
              >
                <Icon name="auto_awesome" className="text-[18px]" />
              </Link>
            )}
            <Link
              href="/notifications"
              aria-label={t("notifications.bell", { count: unread })}
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-md border border-border bg-surface text-on-surface-subtle hover:bg-surface-subtle"
            >
              <Icon name="notifications" className="text-[18px]" />
              {unread > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-kesarix-orange px-1 text-[10px] font-semibold text-on-kesarix-orange" aria-hidden="true">
                  {unread > 9 ? "9+" : unread}
                </span>
              )}
            </Link>
            <span className="hidden items-center gap-sm lg:flex">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-navy text-label-sm text-on-navy">
                {user.initials}
              </span>
              <span className="text-label-md">{user.name}</span>
            </span>
          </div>
        </header>

        {session.demo && (
          <p className="bg-warning-tint px-md py-xs text-center text-label-md text-warning-text lg:px-lg">
            {t("common.demoBanner")}
          </p>
        )}
        {billingBanner && (
          <p role="status" className={`px-md py-xs text-center text-label-md lg:px-lg print:hidden ${billingBanner.danger ? "bg-danger-tint text-danger-text" : "bg-warning-tint text-warning-text"}`}>
            {billingBanner.text}
            {can(session, "billing.manage") && <> · <Link href="/settings/billing" className="font-semibold underline">{t("billing.banner.pay")}</Link></>}
          </p>
        )}
        <main className="flex flex-1 flex-col gap-lg p-md pb-24 lg:p-lg lg:pb-lg">{children}</main>
      </div>

      {/* Mobile-only: voice note button and bottom navigation */}
      {(can(session, "enquiries.create") || can(session, "receivables.edit")) && (
        <Link
          href="/capture?voice=1"
          aria-label={t("topbar.voiceNote")}
          className="fixed bottom-20 right-4 z-20 flex h-14 w-14 items-center justify-center rounded-full bg-kesarix-orange text-on-kesarix-orange shadow-lg lg:hidden"
        >
          <Icon name="mic" className="text-[26px]" />
        </Link>
      )}
      <BottomNav items={bottomItems} ariaLabel={t("nav.bottomNavigation")} />
    </div>
  );
}

/** Static fallback shown while the shell resolves per-request data (language, later the session). */
export function AppShellFallback() {
  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-[232px] shrink-0 bg-navy lg:block" />
      <div className="flex flex-1 flex-col">
        <div className="h-14 border-b border-border bg-surface" />
      </div>
    </div>
  );
}
