"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { MessageKey } from "@/i18n/config";
import { getTranslator } from "@/i18n/server";
import type { FormState } from "@/lib/auth/actions";
import { dbErrorKey } from "@/lib/auth/db-errors";
import { BILLING_MODULES } from "@/lib/auth/permissions";
import { can, getSession } from "@/lib/auth/session";
import { cancelRazorpaySubscription, createRazorpaySubscription, leoBillingKeys } from "@/lib/payments/razorpay";
import { isDemoMode } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseRupeesToPaise } from "@/lib/validation";

/** Phase 12 actions: the owner's checkout and cancellation (BILL-05), the platform admin's plans and subscriptions (BILL-01). */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

async function fail(key: MessageKey): Promise<FormState> {
  const { t } = await getTranslator();
  return { error: t(key) };
}

function errorKey(message: string | undefined): MessageKey {
  const m = message ?? "";
  if (m.includes("not available online")) return "billing.errors.notOnline";
  if (m.includes("plans_code_key")) return "billing.errors.duplicateCode";
  if (m.includes("check constraint") || m.includes("invalid input")) return "billing.errors.invalid";
  return dbErrorKey(m);
}

// ---------------------------------------------------------------------------
// The company's own subscription
// ---------------------------------------------------------------------------
export async function startCheckout(_prev: FormState, f: FormData): Promise<FormState> {
  if (isDemoMode()) return fail("common.demoBanner");
  const session = await getSession();
  if (!can(session, "billing.manage")) return fail("common.noAccess");
  const keys = leoBillingKeys();
  if (!keys) return fail("billing.errors.checkoutUnavailable");
  const plan = str(f, "planId");
  const interval = str(f, "interval");
  if (!UUID.test(plan) || (interval !== "month" && interval !== "year")) return fail("common.unexpectedError");
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("start_checkout", { p_tenant: session.tenant.id, p_plan: plan, p_interval: interval });
  if (error) return fail(errorKey(error.message));
  let sub: { id: string; shortUrl: string };
  try {
    sub = await createRazorpaySubscription(keys, { planId: (data as { razorpay_plan_id: string }).razorpay_plan_id, interval, tenantId: session.tenant.id });
  } catch (e) {
    console.error(`checkout: ${(e as Error).message}`.slice(0, 300));
    return fail("billing.errors.gatewayFailed");
  }
  const { error: recordError } = await supabase.rpc("record_checkout", {
    p_tenant: session.tenant.id, p_plan: plan, p_interval: interval, p_provider_subscription_id: sub.id,
  });
  if (recordError) return fail(errorKey(recordError.message));
  // Razorpay's hosted page takes the mandate (card, UPI AutoPay or e-NACH) and the first payment.
  redirect(sub.shortUrl);
}

export async function cancelSubscription(): Promise<FormState> {
  if (isDemoMode()) return fail("common.demoBanner");
  const session = await getSession();
  if (!can(session, "billing.manage")) return fail("common.noAccess");
  const keys = leoBillingKeys();
  if (!keys) return fail("billing.errors.checkoutUnavailable");
  const supabase = await createSupabaseServerClient();
  const { data: ref } = await supabase.rpc("billing_subscription_ref", { p_tenant: session.tenant.id });
  if (typeof ref !== "string") return fail("common.unexpectedError");
  try {
    await cancelRazorpaySubscription(keys, ref);
  } catch (e) {
    console.error(`cancel: ${(e as Error).message}`.slice(0, 300));
    return fail("billing.errors.gatewayFailed");
  }
  revalidatePath("/settings/billing");
  return { ok: true, message: (await getTranslator()).t("billing.cancelled") };
}

// ---------------------------------------------------------------------------
// Platform admin (the database checks app.platform_admins on every call)
// ---------------------------------------------------------------------------
const optInt = (v: string) => (v === "" ? null : Number.isInteger(Number(v)) ? Number(v) : NaN);
const modulesFrom = (f: FormData) => {
  if (f.get("allModules") === "on") return null;
  return f.getAll("module").map(String).filter((m) => (BILLING_MODULES as readonly string[]).includes(m));
};

export async function platformSavePlan(_prev: FormState, f: FormData): Promise<FormState> {
  if (isDemoMode()) return fail("common.demoBanner");
  const monthly = str(f, "monthly");
  const annual = str(f, "annual");
  const p = {
    code: str(f, "code").toLowerCase(),
    name: str(f, "name"),
    description: str(f, "description") || null,
    monthly_price_paise: monthly ? parseRupeesToPaise(monthly) : null,
    annual_price_paise: annual ? parseRupeesToPaise(annual) : null,
    seats: optInt(str(f, "seats")),
    modules: modulesFrom(f),
    message_allowance: optInt(str(f, "messages")),
    ai_allowance: optInt(str(f, "ai")),
    trial_days: optInt(str(f, "trialDays")) ?? 14,
    default_for_new: f.get("defaultForNew") === "on",
    razorpay_plan_monthly: str(f, "rzpMonthly") || null,
    razorpay_plan_annual: str(f, "rzpAnnual") || null,
    active: f.get("active") === "on",
    sort: optInt(str(f, "sort")) ?? 0,
  };
  if ([p.seats, p.message_allowance, p.ai_allowance, p.trial_days, p.sort].some((v) => Number.isNaN(v))
      || (monthly && p.monthly_price_paise === null) || (annual && p.annual_price_paise === null)) {
    return fail("billing.errors.invalid");
  }
  const supabase = await createSupabaseServerClient();
  const id = str(f, "planId");
  const { error } = await supabase.rpc("platform_save_plan", { p_plan: UUID.test(id) ? id : null, p });
  if (error) return fail(errorKey(error.message));
  revalidatePath("/platform");
  return { ok: true, message: (await getTranslator()).t("admin.saved") };
}

export async function platformSetSubscription(_prev: FormState, f: FormData): Promise<FormState> {
  if (isDemoMode()) return fail("common.demoBanner");
  const tenant = str(f, "tenantId");
  if (!UUID.test(tenant)) return fail("common.unexpectedError");
  const remove = str(f, "intent") === "remove";
  const date = (k: string) => (DATE.test(str(f, k)) ? str(f, k) : null);
  const p = remove ? { remove: true } : {
    plan_id: UUID.test(str(f, "planId")) ? str(f, "planId") : null,
    trial_ends_on: date("trialEndsOn"),
    paid_until: date("paidUntil"),
    grace_days: optInt(str(f, "graceDays")) ?? 15,
    seats: optInt(str(f, "seats")),
    modules: modulesFrom(f),
    message_allowance: optInt(str(f, "messages")),
    ai_allowance: optInt(str(f, "ai")),
    notes: str(f, "notes") || null,
  };
  if (Object.values(p).some((v) => typeof v === "number" && Number.isNaN(v))) return fail("billing.errors.invalid");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("platform_set_subscription", { p_tenant: tenant, p });
  if (error) return fail(errorKey(error.message));
  revalidatePath("/platform");
  return { ok: true, message: (await getTranslator()).t("admin.saved") };
}
