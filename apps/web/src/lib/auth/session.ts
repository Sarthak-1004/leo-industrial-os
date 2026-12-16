import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { isDemoMode } from "@/lib/supabase/env";
import type { Pack } from "@/lib/packs";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { billingAllows, type BillingState, isPermission, isRole, ROLE_PERMISSIONS, type Permission, type Role } from "./permissions";

export const TENANT_COOKIE = "leo-tenant";

export type Tenant = {
  id: string;
  name: string;
  legal_name: string | null;
  gstin: string | null;
  state_code: string | null;
  address: string | null;
  udyam_number: string | null;
  msme_category: string | null;
  timezone: string;
  default_locale: string;
  /** PLAT-05: CGST/SGST/IGST lines, or one GST line, on documents. */
  tax_display: "detailed" | "summary";
  /** PLAT-06: owners and admins must pass an authenticator-app check. */
  mfa_required: boolean;
  /** Vertical pack: industry defaults (units, categories, batches, terms). */
  vertical_pack: Pack;
};

export type Session = {
  demo: boolean;
  user: { id: string; name: string; initials: string; phone: string | null; email: string | null };
  tenant: Tenant;
  role: Role;
  memberships: { tenantId: string; tenantName: string; role: Role }[];
  /** PLAT-09: the company's custom role this member holds, if any; it replaces the role's permissions. */
  customRole: { id: string; name: string } | null;
  /** What this member may do here: the custom role's list, else the built-in role's. */
  permissions: readonly Permission[];
  /** PLAT-08: the branches this member is limited to; empty means every branch. */
  branchIds: string[];
  /** BILL-02/03: the company's subscription state, for banners; permissions already reflect it. */
  billing: { state: BillingState; modules: string[] | null; graceEndsOn: string | null; trialEndsOn: string | null };
  /** "aal2" once the user has passed MFA in this session. */
  aal: string | null;
};

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : name.slice(0, 2)).toUpperCase();
}

const DEMO_TENANT: Tenant = {
  id: "00000000-0000-0000-0000-000000000000",
  name: "Ankleshwar ChemWorks (demo)",
  legal_name: null,
  gstin: "24AABCA4821K1ZX",
  state_code: "24",
  address: "GIDC Ankleshwar, Gujarat",
  udyam_number: "UDYAM-GJ-03-0012345",
  msme_category: "micro",
  timezone: "Asia/Kolkata",
  default_locale: "en",
  tax_display: "detailed",
  mfa_required: false,
  vertical_pack: "chemicals",
};

const demoSession: Session = {
  demo: true,
  user: { id: "demo", name: "Rajeshbhai K.", initials: "RK", phone: "919825041820", email: null },
  tenant: DEMO_TENANT,
  role: "owner",
  memberships: [{ tenantId: DEMO_TENANT.id, tenantName: DEMO_TENANT.name, role: "owner" }],
  customRole: null,
  permissions: ROLE_PERMISSIONS.owner,
  branchIds: [],
  billing: { state: "unmanaged", modules: null, graceEndsOn: null, trialEndsOn: null },
  aal: null,
};

type CustomRoleRow = { id: string; name: string; permissions: string[]; archived_at: string | null };
type MembershipRow = { role: string; branch_ids: string[] | null; custom_role: CustomRoleRow | null; tenant: Tenant | null };

/**
 * The signed-in user, their active company and role. Redirects to /login when
 * signed out and to /onboarding when the user belongs to no company yet.
 * Cached per request. Authorisation is still enforced again by RLS in the database.
 */
export const getSession = cache(async (): Promise<Session> => {
  // Always per-request: never let a session (or the missing-config error) be baked in at build time.
  await connection();
  if (isDemoMode()) return demoSession;

  const supabase = await createSupabaseServerClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;
  if (!userId) redirect("/login");

  const [{ data: profile }, { data: rows, error }] = await Promise.all([
    supabase.from("profiles").select("display_name, phone, email").eq("id", userId).maybeSingle(),
    supabase
      .from("memberships")
      .select(
        "role, branch_ids, custom_role:custom_roles(id, name, permissions, archived_at), tenant:tenants(id, name, legal_name, gstin, state_code, address, udyam_number, msme_category, timezone, default_locale, tax_display, mfa_required, vertical_pack)",
      )
      .eq("user_id", userId)
      .eq("status", "active")
      .order("created_at")
      .overrideTypes<MembershipRow[], { merge: false }>(),
  ]);
  if (error) throw new Error(`Could not load memberships: ${error.message}`);

  const memberships = (rows ?? [])
    .filter((r): r is MembershipRow & { role: Role; tenant: Tenant } => r.tenant !== null && isRole(r.role))
    .map((r) => ({ tenant: r.tenant, role: r.role, branchIds: r.branch_ids ?? [], customRole: r.custom_role?.archived_at ? null : r.custom_role }));
  if (memberships.length === 0) redirect("/onboarding");

  const preferred = (await cookies()).get(TENANT_COOKIE)?.value;
  const active = memberships.find((m) => m.tenant.id === preferred) ?? memberships[0];

  // PLAT-06: a company that requires MFA gives an owner or admin nothing until they pass it.
  const aal = typeof claimsData?.claims?.aal === "string" ? claimsData.claims.aal : null;
  if (active.tenant.mfa_required && mfaApplies(active.role) && aal !== "aal2") redirect("/mfa");

  const { data: billingRow } = await supabase.rpc("my_billing", { p_tenant: active.tenant.id });
  const b = (billingRow ?? {}) as { state?: BillingState; modules?: string[] | null; grace_ends_on?: string | null; trial_ends_on?: string | null };
  const billing = { state: b.state ?? "unmanaged", modules: b.modules ?? null, graceEndsOn: b.grace_ends_on ?? null, trialEndsOn: b.trial_ends_on ?? null };
  const rolePermissions = active.customRole ? active.customRole.permissions.filter(isPermission) : ROLE_PERMISSIONS[active.role];

  const phone = profile?.phone ?? null;
  const name = profile?.display_name || (phone ? `+${phone}` : profile?.email) || "User";

  return {
    demo: false,
    user: { id: userId, name, initials: initialsOf(profile?.display_name || name), phone, email: profile?.email ?? null },
    tenant: active.tenant,
    role: active.role,
    customRole: active.customRole ? { id: active.customRole.id, name: active.customRole.name } : null,
    permissions: rolePermissions.filter((p) => billingAllows(p, billing)),
    billing,
    branchIds: active.branchIds,
    memberships: memberships.map((m) => ({ tenantId: m.tenant.id, tenantName: m.tenant.name, role: m.role })),
    aal,
  };
});

/** The roles a company's MFA requirement applies to. */
export function mfaApplies(role: Role): boolean {
  return role === "owner" || role === "admin";
}

/** Whether the member may do this. The database checks again; this only decides what the UI offers. */
export function can(session: Pick<Session, "permissions">, permission: Permission): boolean {
  return session.permissions.includes(permission);
}
