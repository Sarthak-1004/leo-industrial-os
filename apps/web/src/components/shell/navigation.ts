import type { MessageKey } from "@/i18n/config";

export type NavItem = {
  href: string;
  icon: string;
  labelKey: MessageKey;
  /** Build phase that delivers the module (shown on placeholder pages). */
  phase: string;
};

/** Desktop sidebar order (matches the Stitch desktop screens). */
export const SIDEBAR_ITEMS: NavItem[] = [
  { href: "/", icon: "today", labelKey: "nav.today", phase: "Phase 0" },
  { href: "/collections", icon: "account_balance_wallet", labelKey: "nav.collections", phase: "Phase 2" },
  { href: "/sales", icon: "receipt_long", labelKey: "nav.sales", phase: "Phase 5" },
  { href: "/customers", icon: "groups", labelKey: "nav.customers", phase: "Phase 2" },
  { href: "/inventory", icon: "inventory_2", labelKey: "nav.inventory", phase: "Phase 6" },
  { href: "/purchasing", icon: "shopping_cart", labelKey: "nav.purchasing", phase: "Phase 7" },
  { href: "/job-work", icon: "precision_manufacturing", labelKey: "nav.jobWork", phase: "Phase 7" },
  { href: "/reports", icon: "bar_chart", labelKey: "nav.reports", phase: "Phase 2" },
  { href: "/settings", icon: "settings", labelKey: "nav.settings", phase: "Phase 1" },
];

/** Mobile bottom navigation (matches the Stitch mobile screens). */
export const BOTTOM_NAV_ITEMS: NavItem[] = [
  { href: "/", icon: "today", labelKey: "nav.today", phase: "Phase 0" },
  { href: "/collections", icon: "account_balance_wallet", labelKey: "nav.collect", phase: "Phase 2" },
  { href: "/sales", icon: "receipt_long", labelKey: "nav.sales", phase: "Phase 5" },
  { href: "/inventory", icon: "inventory_2", labelKey: "nav.stock", phase: "Phase 6" },
  { href: "/more", icon: "menu", labelKey: "nav.more", phase: "Phase 0" },
];

export function isActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}
