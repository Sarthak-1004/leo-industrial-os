"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import type { MessageKey } from "@/i18n/config";
import { getTranslator } from "@/i18n/server";
import type { FormState } from "@/lib/auth/actions";
import { dbErrorKey } from "@/lib/auth/db-errors";
import { isPermission, isRole, type Permission } from "@/lib/auth/permissions";
import { can, getSession, type Session } from "@/lib/auth/session";
import { isDemoMode } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isValidGstin, parseRupeesToPaise } from "@/lib/validation";
import { workerRpc } from "@/lib/worker/rpc";
import { createRazorpayLink } from "@/lib/payments/razorpay";
import { lookupGstin, type GstinDetails } from "@/lib/payments/gstin";

/** Server actions for Phase 11 (R1.1): branches, custom roles, price lists, approvals, reservation, payment links. */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const optUuid = (v: string) => (UUID.test(v) ? v : null);

function errorKey(message: string | undefined): MessageKey {
  const m = message ?? "";
  if (m.includes("cannot grant")) return "admin.errors.cannotGrant";
  if (m.includes("owners and admins always see")) return "admin.errors.ownersSeeAll";
  if (m.includes("permission denied: branch")) return "admin.errors.otherBranch";
  if (m.includes("branch not found") || m.includes("role not found") || m.includes("price list not found")) return "admin.errors.notFound";
  if (m.includes("_name") && m.includes("duplicate")) return "admin.errors.duplicateName";
  if (m.includes("already decided")) return "admin.errors.alreadyDecided";
  if (m.includes("needs approval")) return "admin.approvals.needsApproval";
  if (m.includes("only a confirmed order")) return "admin.reserve.notConfirmed";
  if (m.includes("enter the key secret")) return "admin.payments.secretsRequired";
  if (m.includes("check constraint") || m.includes("violates")) return "admin.errors.invalid";
  return dbErrorKey(m);
}

async function fail(key: MessageKey): Promise<FormState> {
  const { t } = await getTranslator();
  return { error: t(key) };
}

async function guard(...permissions: Permission[]): Promise<FormState | Session> {
  if (isDemoMode()) return fail("common.demoBanner");
  const session = await getSession();
  if (!permissions.some((p) => can(session, p))) return fail("common.noAccess");
  return session;
}
const failed = (v: FormState | Session): v is FormState => !("tenant" in v);

async function run(promise: PromiseLike<{ error: { message: string } | null }>, paths: string[], okKey?: MessageKey): Promise<FormState> {
  const { error } = await promise;
  if (error) return fail(errorKey(error.message));
  for (const p of paths) revalidatePath(p);
  if (!okKey) return { ok: true };
  const { t } = await getTranslator();
  return { ok: true, message: t(okKey) };
}

// ---------------------------------------------------------------------------
// Branches (PLAT-08)
// ---------------------------------------------------------------------------
export async function saveBranch(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("settings.manage");
  if (failed(session)) return session;
  const name = str(f, "name");
  if (name.length < 2 || name.length > 80) return fail("forms.errors.required");
  const supabase = await createSupabaseServerClient();
  return run(supabase.rpc("save_branch", { p_tenant: session.tenant.id, p_branch: optUuid(str(f, "branchId")), p_name: name, p_code: str(f, "code").toUpperCase() || null }),
    ["/settings/branches"], "admin.saved");
}

export async function archiveBranch(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("settings.manage");
  if (failed(session)) return session;
  const supabase = await createSupabaseServerClient();
  return run(supabase.rpc("archive_branch", { p_branch: str(f, "branchId") }), ["/settings/branches", "/settings/users"]);
}

export async function setMemberBranches(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("users.manage");
  if (failed(session)) return session;
  const branches = f.getAll("branch").map(String).filter((b) => UUID.test(b));
  const supabase = await createSupabaseServerClient();
  return run(supabase.rpc("set_member_branches", { p_membership: str(f, "membershipId"), p_branches: branches }), ["/settings/users"], "admin.saved");
}

/** Moves a customer, enquiry, quotation or order to a branch (or company-wide). */
export async function setRecordBranch(_prev: FormState, f: FormData): Promise<FormState> {
  const type = str(f, "type");
  const perm: Record<string, Permission> = { customer: "customers.edit", enquiry: "enquiries.edit", quotation: "quotations.create", sales_order: "orders.edit" };
  if (!perm[type]) return fail("common.unexpectedError");
  const session = await guard(perm[type]);
  if (failed(session)) return session;
  const supabase = await createSupabaseServerClient();
  return run(supabase.rpc("set_record_branch", { p_type: type, p_id: str(f, "id"), p_branch: optUuid(str(f, "branchId")) }), [str(f, "path") || "/"], "admin.saved");
}

// ---------------------------------------------------------------------------
// Custom roles (PLAT-09)
// ---------------------------------------------------------------------------
export async function saveCustomRole(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("users.manage");
  if (failed(session)) return session;
  const name = str(f, "name");
  const base = str(f, "baseRole");
  if (name.length < 2 || name.length > 60) return { fieldErrors: { name: (await getTranslator()).t("forms.errors.required") } };
  if (!isRole(base) || base === "owner" || base === "admin") return fail("common.unexpectedError");
  const permissions = f.getAll("permission").map(String).filter(isPermission);
  const supabase = await createSupabaseServerClient();
  return run(supabase.rpc("save_custom_role", { p_tenant: session.tenant.id, p_role: optUuid(str(f, "roleId")), p_name: name, p_base_role: base, p_permissions: permissions }),
    ["/settings/roles", "/settings/users"], "admin.saved");
}

export async function archiveCustomRole(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("users.manage");
  if (failed(session)) return session;
  const supabase = await createSupabaseServerClient();
  return run(supabase.rpc("archive_custom_role", { p_role: str(f, "roleId") }), ["/settings/roles", "/settings/users"]);
}

/** Gives a member a custom role, or (empty) puts them back on their built-in role. */
export async function setMemberCustomRole(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("users.manage");
  if (failed(session)) return session;
  const membership = str(f, "membershipId");
  const role = optUuid(str(f, "customRoleId"));
  const supabase = await createSupabaseServerClient();
  if (role) return run(supabase.rpc("set_member_custom_role", { p_membership: membership, p_role: role }), ["/settings/users"], "admin.saved");
  const base = str(f, "baseRole");
  if (!isRole(base)) return fail("common.unexpectedError");
  // change_member_role clears the custom role.
  return run(supabase.rpc("change_member_role", { p_membership: membership, p_role: base }), ["/settings/users"], "admin.saved");
}

// ---------------------------------------------------------------------------
// Price lists (QUO-12)
// ---------------------------------------------------------------------------
export async function savePriceList(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("quotations.approve");
  if (failed(session)) return session;
  const name = str(f, "name");
  if (name.length < 2 || name.length > 80) return fail("forms.errors.required");
  const items: { item_id: string; rate_paise: number }[] = [];
  for (const [key, value] of f.entries()) {
    if (!key.startsWith("rate:") || typeof value !== "string" || !value.trim()) continue;
    const itemId = key.slice(5);
    const paise = parseRupeesToPaise(value);
    if (!UUID.test(itemId) || paise === null || paise <= 0) return fail("admin.priceLists.invalidRate");
    items.push({ item_id: itemId, rate_paise: paise });
  }
  const supabase = await createSupabaseServerClient();
  return run(supabase.rpc("save_price_list", { p_tenant: session.tenant.id, p_list: optUuid(str(f, "listId")), p_name: name, p_items: items }),
    ["/settings/price-lists"], "admin.saved");
}

export async function archivePriceList(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("quotations.approve");
  if (failed(session)) return session;
  const supabase = await createSupabaseServerClient();
  return run(supabase.rpc("archive_price_list", { p_list: str(f, "listId") }), ["/settings/price-lists"]);
}

export async function setCustomerPriceList(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("customers.edit");
  if (failed(session)) return session;
  const customer = str(f, "customerId");
  const supabase = await createSupabaseServerClient();
  return run(supabase.rpc("set_customer_price_list", { p_customer: customer, p_list: optUuid(str(f, "listId")) }), [`/customers/${customer}`], "admin.saved");
}

// ---------------------------------------------------------------------------
// Approvals (QUO-11, CRED-03)
// ---------------------------------------------------------------------------
export async function saveApprovalRules(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("settings.manage");
  if (failed(session)) return session;
  const pctText = str(f, "discountPct");
  const pct = pctText ? Number(pctText) : null;
  if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return { fieldErrors: { discountPct: (await getTranslator()).t("admin.approvals.invalidPct") } };
  const valueText = str(f, "valueRupees");
  const value = valueText ? parseRupeesToPaise(valueText) : null;
  if (valueText && (value === null || value <= 0)) return { fieldErrors: { valueRupees: (await getTranslator()).t("forms.errors.invalidAmount") } };
  const supabase = await createSupabaseServerClient();
  return run(supabase.rpc("save_approval_rules", { p_tenant: session.tenant.id, p_discount_pct: pct, p_value_paise: value, p_credit_hold: f.get("creditHold") === "on" }),
    ["/settings/approvals"], "admin.saved");
}

export async function decideApproval(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("quotations.approve", "credit.approve");
  if (failed(session)) return session;
  const approve = str(f, "decision") === "approve";
  if (!approve && !str(f, "note")) return fail("forms.errors.reasonRequired");
  const supabase = await createSupabaseServerClient();
  return run(supabase.rpc("decide_approval", { p_request: str(f, "requestId"), p_approve: approve, p_note: str(f, "note") || null }),
    ["/approvals", "/sales/quotations", "/sales/orders"]);
}

export async function cancelApproval(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("quotations.create", "orders.create");
  if (failed(session)) return session;
  const supabase = await createSupabaseServerClient();
  return run(supabase.rpc("cancel_approval", { p_request: str(f, "requestId") }), ["/approvals", str(f, "path") || "/approvals"]);
}

// ---------------------------------------------------------------------------
// Stock reservation (ORD-11)
// ---------------------------------------------------------------------------
export type ReserveState = FormState & { short?: number };

export async function reserveOrderStock(_prev: ReserveState, f: FormData): Promise<ReserveState> {
  const session = await guard("orders.edit");
  if (failed(session)) return session;
  const order = str(f, "orderId");
  const supabase = await createSupabaseServerClient();
  const release = str(f, "intent") === "release";
  const { data, error } = release
    ? await supabase.rpc("release_order_stock", { p_order: order })
    : await supabase.rpc("reserve_order_stock", { p_order: order });
  if (error) return fail(errorKey(error.message));
  revalidatePath(`/sales/orders/${order}`);
  revalidatePath("/inventory", "layout");
  const { t } = await getTranslator();
  if (release) return { ok: true, message: t("admin.reserve.released") };
  const short = ((data ?? []) as { short: number | null }[]).filter((l) => Number(l.short) > 0).length;
  return { ok: true, short, message: t(short ? "admin.reserve.partly" : "admin.reserve.done", { count: short }) };
}

// ---------------------------------------------------------------------------
// Payment links (COL-11)
// ---------------------------------------------------------------------------
export async function savePaymentGateway(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("settings.manage");
  if (failed(session)) return session;
  const keyId = str(f, "keyId");
  if (!/^rzp_(test|live)_[A-Za-z0-9]{6,40}$/.test(keyId)) return { fieldErrors: { keyId: (await getTranslator()).t("admin.payments.invalidKeyId") } };
  const supabase = await createSupabaseServerClient();
  return run(supabase.rpc("save_payment_gateway", {
    p_tenant: session.tenant.id, p_key_id: keyId, p_key_secret: str(f, "keySecret") || null,
    p_webhook_secret: str(f, "webhookSecret") || null, p_enabled: f.get("enabled") === "on",
  }), ["/settings/payments"], "admin.saved");
}

export type LinkState = FormState & { url?: string };

/** Creates a Razorpay payment link for an amount the customer owes and records it. */
export async function createPaymentLink(_prev: LinkState, f: FormData): Promise<LinkState> {
  const session = await guard("reminders.send");
  if (failed(session)) return session;
  const customerId = str(f, "customerId");
  const amount = parseRupeesToPaise(str(f, "amount"));
  if (!UUID.test(customerId)) return fail("common.unexpectedError");
  if (amount === null || amount < 100) return { fieldErrors: { amount: (await getTranslator()).t("forms.errors.invalidAmount") } };
  const supabase = await createSupabaseServerClient();
  const { data: customer } = await supabase.from("customers").select("name").eq("id", customerId).maybeSingle();
  if (!customer) return fail("common.noAccess");

  let secrets: { key_id: string; key_secret: string; enabled: boolean } | null;
  try {
    secrets = (await workerRpc()("gateway_secret", { p_tenant: session.tenant.id })) as typeof secrets;
  } catch (e) {
    console.error(`payment link: ${(e as Error).message}`.slice(0, 300));
    return fail("admin.payments.notConfigured");
  }
  if (!secrets?.enabled) return fail("admin.payments.notConfigured");

  const id = randomUUID();
  const description = str(f, "description").slice(0, 200) || `${session.tenant.name}: payment`;
  let link: { id: string; shortUrl: string };
  try {
    link = await createRazorpayLink({ keyId: secrets.key_id, keySecret: secrets.key_secret }, { amountPaise: amount, description, referenceId: id });
  } catch (e) {
    console.error(`razorpay: ${(e as Error).message}`.slice(0, 300));
    return fail("admin.payments.gatewayFailed");
  }
  const { error } = await supabase.rpc("record_payment_link", {
    p_id: id, p_customer: customerId, p_amount_paise: amount, p_provider_link_id: link.id, p_short_url: link.shortUrl, p_description: description,
  });
  if (error) return fail(errorKey(error.message));
  revalidatePath(`/customers/${customerId}`);
  return { ok: true, url: link.shortUrl };
}

// ---------------------------------------------------------------------------
// GSTIN auto-fill (CRM-06)
// ---------------------------------------------------------------------------
export type GstinResult = { ok: true; details: GstinDetails } | { ok: false; error: string };

export async function fetchGstinDetails(gstin: string): Promise<GstinResult> {
  const { t } = await getTranslator();
  const value = gstin.trim().toUpperCase();
  if (!isValidGstin(value)) return { ok: false, error: t("forms.errors.invalidGstin") };
  const session = await getSession();
  if (!can(session, "customers.create") && !can(session, "customers.edit") && !can(session, "purchasing.create")) return { ok: false, error: t("common.noAccess") };
  if (session.demo) {
    return { ok: true, details: { legalName: "Navrang Dyes Private Limited", tradeName: "Navrang Dyes", status: "Active", address: "Plot 4012, GIDC Estate", city: "Ankleshwar", pincode: "393002", stateCode: value.slice(0, 2) } };
  }
  const result = await lookupGstin(value);
  if (result === "unconfigured") return { ok: false, error: t("admin.gst.unconfigured") };
  if (result === null) return { ok: false, error: t("admin.gst.notFound") };
  return { ok: true, details: result };
}
