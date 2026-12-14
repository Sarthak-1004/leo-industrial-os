import "server-only";
import type { Permission } from "@/lib/auth/permissions";
import { can, type Session } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Phase 11 (R1.1) reads: branches, custom roles, price lists, approvals, payment links. */

export type Branch = { id: string; name: string; code: string | null };
export type CustomRole = { id: string; name: string; baseRole: string; permissions: Permission[] };
export type PriceList = { id: string; name: string; items: { itemId: string; ratePaise: number }[]; customers: number };
export type ApprovalRules = { discountPct: number | null; valuePaise: number | null; creditHold: boolean };
export type ApprovalRequest = {
  id: string;
  kind: "quotation" | "order_credit";
  entityId: string;
  status: "pending" | "approved" | "rejected" | "cancelled";
  reason: string;
  requestNote: string | null;
  params: { number?: string; version?: number; total_paise?: number; max_discount?: number; customer?: string };
  requestedBy: string | null;
  requestedAt: string;
  decidedAt: string | null;
  decisionNote: string | null;
};
export type GatewayStatus = { configured: boolean; enabled: boolean; keyId: string | null };
export type PaymentLink = { id: string; shortUrl: string; amountPaise: number; status: string; createdAt: string; paidAt: string | null };

const DEMO_BRANCHES: Branch[] = [
  { id: "demo-branch-1", name: "Ankleshwar", code: "ANK" },
  { id: "demo-branch-2", name: "Vapi", code: "VAP" },
];

export async function listBranches(session: Session): Promise<Branch[]> {
  if (session.demo) return DEMO_BRANCHES;
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("branches").select("id, name, code").eq("tenant_id", session.tenant.id).is("archived_at", null).order("name");
  return (data ?? []) as Branch[];
}

export async function listCustomRoles(session: Session): Promise<CustomRole[]> {
  if (session.demo) return [];
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("custom_roles").select("id, name, base_role, permissions")
    .eq("tenant_id", session.tenant.id).is("archived_at", null).order("name");
  return ((data ?? []) as { id: string; name: string; base_role: string; permissions: Permission[] }[])
    .map((r) => ({ id: r.id, name: r.name, baseRole: r.base_role, permissions: r.permissions }));
}

/** Each member's custom role and branches, for the users page. */
export async function listMemberScopes(session: Session): Promise<Map<string, { customRoleId: string | null; branchIds: string[] }>> {
  if (session.demo) return new Map();
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("memberships").select("id, custom_role_id, branch_ids").eq("tenant_id", session.tenant.id);
  return new Map(((data ?? []) as { id: string; custom_role_id: string | null; branch_ids: string[] | null }[])
    .map((m) => [m.id, { customRoleId: m.custom_role_id, branchIds: m.branch_ids ?? [] }]));
}

export async function listPriceLists(session: Session): Promise<PriceList[]> {
  if (session.demo) return [{ id: "demo-pl-1", name: "Distributors", items: [{ itemId: "demo-item-1", ratePaise: 9000 }], customers: 3 }];
  const supabase = await createSupabaseServerClient();
  const [{ data: lists }, { data: items }, { data: customers }] = await Promise.all([
    supabase.from("price_lists").select("id, name").eq("tenant_id", session.tenant.id).is("archived_at", null).order("name"),
    supabase.from("price_list_items").select("price_list_id, item_id, rate_paise").eq("tenant_id", session.tenant.id).limit(10000),
    supabase.from("customers").select("price_list_id").eq("tenant_id", session.tenant.id).not("price_list_id", "is", null).limit(10000),
  ]);
  const rows = (items ?? []) as { price_list_id: string; item_id: string; rate_paise: number }[];
  const used = (customers ?? []) as { price_list_id: string }[];
  return ((lists ?? []) as { id: string; name: string }[]).map((l) => ({
    id: l.id,
    name: l.name,
    items: rows.filter((r) => r.price_list_id === l.id).map((r) => ({ itemId: r.item_id, ratePaise: Number(r.rate_paise) })),
    customers: used.filter((c) => c.price_list_id === l.id).length,
  }));
}

export async function getApprovalRules(session: Session): Promise<ApprovalRules> {
  if (session.demo) return { discountPct: 10, valuePaise: 10_00_000_00, creditHold: false };
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("tenants").select("quote_approval_discount_pct, quote_approval_value_paise, credit_hold").eq("id", session.tenant.id).single();
  const r = (data ?? {}) as { quote_approval_discount_pct: number | string | null; quote_approval_value_paise: number | null; credit_hold: boolean | null };
  return {
    discountPct: r.quote_approval_discount_pct === null || r.quote_approval_discount_pct === undefined ? null : Number(r.quote_approval_discount_pct),
    valuePaise: r.quote_approval_value_paise === null || r.quote_approval_value_paise === undefined ? null : Number(r.quote_approval_value_paise),
    creditHold: Boolean(r.credit_hold),
  };
}

type ApprovalRow = {
  id: string; kind: ApprovalRequest["kind"]; entity_id: string; status: ApprovalRequest["status"]; reason: string; request_note: string | null;
  params: ApprovalRequest["params"] | null; requested_by: string | null; requested_at: string; decided_at: string | null; decision_note: string | null;
};
const toApproval = (r: ApprovalRow): ApprovalRequest => ({
  id: r.id, kind: r.kind, entityId: r.entity_id, status: r.status, reason: r.reason, requestNote: r.request_note, params: r.params ?? {},
  requestedBy: r.requested_by, requestedAt: r.requested_at, decidedAt: r.decided_at, decisionNote: r.decision_note,
});
const APPROVAL_COLUMNS = "id, kind, entity_id, status, reason, request_note, params, requested_by, requested_at, decided_at, decision_note";

/** Whether this member decides approvals of either kind. */
export function approvalPermissions(session: Session): Permission[] {
  return (["quotations.approve", "credit.approve"] as const).filter((p) => can(session, p));
}

/** The approval queue: pending first, then the last few decided. RLS shows requesters their own. */
export async function listApprovals(session: Session): Promise<{ pending: ApprovalRequest[]; decided: ApprovalRequest[]; names: Map<string, string> }> {
  if (session.demo) {
    return {
      pending: [{
        id: "demo-ap-1", kind: "quotation", entityId: "demo-q-2", status: "pending", reason: "discount above 10.00%", requestNote: "Old customer, matching Vapi price",
        params: { number: "QT/2026-27/0082", version: 1, total_paise: 4_72_000_00, max_discount: 14, customer: "Navrang Dyes" },
        requestedBy: "demo", requestedAt: new Date().toISOString(), decidedAt: null, decisionNote: null,
      }],
      decided: [],
      names: new Map([["demo", "Rajeshbhai K."]]),
    };
  }
  const supabase = await createSupabaseServerClient();
  const [{ data: pending }, { data: decided }] = await Promise.all([
    supabase.from("approval_requests").select(APPROVAL_COLUMNS).eq("tenant_id", session.tenant.id).eq("status", "pending").order("requested_at").limit(200),
    supabase.from("approval_requests").select(APPROVAL_COLUMNS).eq("tenant_id", session.tenant.id).neq("status", "pending").order("decided_at", { ascending: false }).limit(30),
  ]);
  const all = [...((pending ?? []) as ApprovalRow[]), ...((decided ?? []) as ApprovalRow[])].map(toApproval);
  const ids = [...new Set(all.map((a) => a.requestedBy).filter((x): x is string => !!x))];
  const { data: profiles } = ids.length ? await supabase.from("profiles").select("id, display_name, phone, email").in("id", ids) : { data: [] };
  const names = new Map(((profiles ?? []) as { id: string; display_name: string | null; phone: string | null; email: string | null }[])
    .map((p) => [p.id, p.display_name || (p.phone ? `+${p.phone}` : (p.email ?? ""))]));
  return { pending: all.filter((a) => a.status === "pending"), decided: all.filter((a) => a.status !== "pending"), names };
}

/** The latest approval request for one quotation or order, for the banner on its page. */
export async function latestApproval(session: Session, kind: ApprovalRequest["kind"], entityId: string): Promise<ApprovalRequest | null> {
  if (session.demo) return null;
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("approval_requests").select(APPROVAL_COLUMNS).eq("kind", kind).eq("entity_id", entityId)
    .order("requested_at", { ascending: false }).limit(1).maybeSingle();
  return data ? toApproval(data as ApprovalRow) : null;
}

export async function getGatewayStatus(session: Session): Promise<GatewayStatus> {
  if (session.demo) return { configured: false, enabled: false, keyId: null };
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.rpc("payment_gateway_status", { p_tenant: session.tenant.id });
  const r = (data ?? {}) as { configured?: boolean; enabled?: boolean; key_id?: string };
  return { configured: Boolean(r.configured), enabled: Boolean(r.enabled), keyId: r.key_id ?? null };
}

export async function listPaymentLinks(session: Session, customerId: string): Promise<PaymentLink[]> {
  if (session.demo) return [];
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("payment_links").select("id, short_url, amount_paise, status, created_at, paid_at")
    .eq("customer_id", customerId).order("created_at", { ascending: false }).limit(10);
  return ((data ?? []) as { id: string; short_url: string; amount_paise: number; status: string; created_at: string; paid_at: string | null }[])
    .map((l) => ({ id: l.id, shortUrl: l.short_url, amountPaise: Number(l.amount_paise), status: l.status, createdAt: l.created_at, paidAt: l.paid_at }));
}
