/**
 * Role → permission matrix (PRD 7.2 / 7.3). Single source of truth:
 * the SQL seed in supabase/migrations is generated from this file
 * (`pnpm gen:permissions`) and a test fails if the two drift apart.
 *
 * Permissions are `module.action`. Deny by default.
 */

export const ROLES = [
  "owner",
  "admin",
  "sales_manager",
  "sales_executive",
  "accounts",
  "store",
  "purchase",
  "read_only",
] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  "settings.view",
  "settings.manage",
  "users.view",
  "users.manage",
  "billing.manage",
  "audit.view",
  "tally.manage",
  "customers.view",
  "customers.create",
  "customers.edit",
  "customers.archive",
  "customers.export",
  "receivables.view",
  "receivables.edit",
  "receivables.export",
  "receipts.create",
  "reminders.send",
  "credit.approve",
  "enquiries.view",
  "enquiries.create",
  "enquiries.edit",
  "quotations.view",
  "quotations.create",
  "quotations.approve",
  "orders.view",
  "orders.create",
  "orders.edit",
  "inventory.view",
  "inventory.move",
  "purchasing.view",
  "purchasing.create",
  "purchasing.approve",
  "reports.view",
  "reports.export",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const all = [...PERMISSIONS];
const viewOnly = PERMISSIONS.filter(
  (p) => p.endsWith(".view") && !["settings.view", "users.view", "audit.view"].includes(p),
);

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  owner: all,
  admin: all.filter((p) => p !== "billing.manage"),
  sales_manager: [
    "customers.view", "customers.create", "customers.edit", "customers.archive", "customers.export",
    "receivables.view",
    "enquiries.view", "enquiries.create", "enquiries.edit",
    "quotations.view", "quotations.create", "quotations.approve",
    "orders.view", "orders.create", "orders.edit",
    "inventory.view",
    "reports.view", "reports.export",
  ],
  sales_executive: [
    "customers.view", "customers.create", "customers.edit",
    "receivables.view",
    "enquiries.view", "enquiries.create", "enquiries.edit",
    "quotations.view", "quotations.create",
    "orders.view", "orders.create",
    "inventory.view",
  ],
  accounts: [
    "customers.view", "customers.edit", "customers.export",
    "receivables.view", "receivables.edit", "receivables.export",
    "receipts.create", "reminders.send", "credit.approve",
    "orders.view",
    "reports.view", "reports.export",
  ],
  store: ["customers.view", "orders.view", "orders.edit", "inventory.view", "inventory.move"],
  purchase: ["purchasing.view", "purchasing.create", "inventory.view"],
  read_only: viewOnly,
};

/** Roles that only an owner may grant, change or disable. */
export const PRIVILEGED_ROLES: readonly Role[] = ["owner", "admin"];

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

export function isPermission(value: unknown): value is Permission {
  return typeof value === "string" && (PERMISSIONS as readonly string[]).includes(value);
}

/** Modules a plan can leave out (BILL-01); everything else is always included. */
export const BILLING_MODULES = ["sales", "inventory", "purchasing"] as const;
export type BillingModule = (typeof BILLING_MODULES)[number];
export type BillingState = "unmanaged" | "trial" | "active" | "grace" | "suspended";

function moduleOf(permission: Permission): BillingModule | null {
  const area = permission.split(".")[0];
  if (area === "enquiries" || area === "quotations" || area === "orders") return "sales";
  if (area === "inventory") return "inventory";
  if (area === "purchasing") return "purchasing";
  return null;
}

/**
 * What the plan allows, mirroring app.billing_allows in the database (which enforces it): modules
 * outside the plan are hidden, and a suspended company is read-only but may still pay and export.
 */
export function billingAllows(permission: Permission, billing: { state: BillingState; modules: readonly string[] | null }): boolean {
  const mod = moduleOf(permission);
  if (billing.modules && mod && !billing.modules.includes(mod)) return false;
  if (billing.state !== "suspended") return true;
  return permission.endsWith(".view") || permission.endsWith(".export") || permission === "billing.manage";
}
