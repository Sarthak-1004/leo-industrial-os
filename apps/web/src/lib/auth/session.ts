import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { isDemoMode } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { hasPermission, isRole, type Permission, type Role } from "./permissions";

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
};

export type Session = {
  demo: boolean;
  user: { id: string; name: string; initials: string; phone: string | null; email: string | null };
  tenant: Tenant;
  role: Role;
  memberships: { tenantId: string; tenantName: string; role: Role }[];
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
};

const demoSession: Session = {
  demo: true,
  user: { id: "demo", name: "Rajeshbhai K.", initials: "RK", phone: "919825041820", email: null },
  tenant: DEMO_TENANT,
  role: "owner",
  memberships: [{ tenantId: DEMO_TENANT.id, tenantName: DEMO_TENANT.name, role: "owner" }],
};

type MembershipRow = { role: string; tenant: Tenant | null };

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
        "role, tenant:tenants(id, name, legal_name, gstin, state_code, address, udyam_number, msme_category, timezone, default_locale)",
      )
      .eq("user_id", userId)
      .eq("status", "active")
      .order("created_at")
      .overrideTypes<MembershipRow[], { merge: false }>(),
  ]);
  if (error) throw new Error(`Could not load memberships: ${error.message}`);

  const memberships = (rows ?? [])
    .filter((r): r is { role: Role; tenant: Tenant } => r.tenant !== null && isRole(r.role))
    .map((r) => ({ tenant: r.tenant, role: r.role }));
  if (memberships.length === 0) redirect("/onboarding");

  const preferred = (await cookies()).get(TENANT_COOKIE)?.value;
  const active = memberships.find((m) => m.tenant.id === preferred) ?? memberships[0];

  const phone = profile?.phone ?? null;
  const name = profile?.display_name || (phone ? `+${phone}` : profile?.email) || "User";

  return {
    demo: false,
    user: { id: userId, name, initials: initialsOf(profile?.display_name || name), phone, email: profile?.email ?? null },
    tenant: active.tenant,
    role: active.role,
    memberships: memberships.map((m) => ({ tenantId: m.tenant.id, tenantName: m.tenant.name, role: m.role })),
  };
});

export function can(session: Session, permission: Permission): boolean {
  return hasPermission(session.role, permission);
}
