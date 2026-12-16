import type { MessageKey } from "@/i18n/config";
import type { Permission } from "@/lib/auth/permissions";

export type NavItem = {
  href: string;
  icon: string;
  labelKey: MessageKey;
  /** Build phase that delivers the module (shown on placeholder pages). */
  phase: string;
  /** Shown when the user holds any one of these permissions; omitted = everyone. */
  anyOf?: readonly Permission[];
};

/** Desktop sidebar order (matches the Stitch desktop screens). */
export const SIDEBAR_ITEMS: NavItem[] = [
  { href: "/", icon: "today", labelKey: "nav.today", phase: "Phase 0" },
  { href: "/collections", icon: "account_balance_wallet", labelKey: "nav.collections", phase: "Phase 2", anyOf: ["receivables.view"] },
  {
    href: "/sales",
    icon: "receipt_long",
    labelKey: "nav.sales",
    phase: "Phase 5",
    anyOf: ["enquiries.view", "quotations.view", "orders.view", "inventory.move"],
  },
  { href: "/customers", icon: "groups", labelKey: "nav.customers", phase: "Phase 2", anyOf: ["customers.view"] },
  { href: "/inventory", icon: "inventory_2", labelKey: "nav.inventory", phase: "Phase 6", anyOf: ["inventory.view"] },
  { href: "/purchasing", icon: "shopping_cart", labelKey: "nav.purchasing", phase: "Phase 7", anyOf: ["purchasing.view", "inventory.view"] },
  { href: "/job-work", icon: "precision_manufacturing", labelKey: "nav.jobWork", phase: "Phase 7", anyOf: ["inventory.view"] },
  { href: "/reports", icon: "bar_chart", labelKey: "nav.reports", phase: "Phase 2" },
  { href: "/approvals", icon: "approval", labelKey: "admin.approvals.nav", phase: "Phase 11", anyOf: ["quotations.approve", "credit.approve"] },
  { href: "/settings", icon: "settings", labelKey: "nav.settings", phase: "Phase 1", anyOf: ["settings.view", "users.view", "audit.view", "tally.manage"] },
];

/** Mobile bottom navigation (matches the Stitch mobile screens). */
export const BOTTOM_NAV_ITEMS: NavItem[] = [
  { href: "/", icon: "today", labelKey: "nav.today", phase: "Phase 0" },
  { href: "/collections", icon: "account_balance_wallet", labelKey: "nav.collect", phase: "Phase 2", anyOf: ["receivables.view"] },
  {
    href: "/sales",
    icon: "receipt_long",
    labelKey: "nav.sales",
    phase: "Phase 5",
    anyOf: ["enquiries.view", "quotations.view", "orders.view", "inventory.move"],
  },
  { href: "/inventory", icon: "inventory_2", labelKey: "nav.stock", phase: "Phase 6", anyOf: ["inventory.view"] },
  { href: "/more", icon: "menu", labelKey: "nav.more", phase: "Phase 0" },
];

/** Hides modules the user could only open to a "no access" message. */
export function visibleItems(items: NavItem[], can: (permission: Permission) => boolean): NavItem[] {
  return items.filter((i) => !i.anyOf || i.anyOf.some(can));
}

export function isActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}
