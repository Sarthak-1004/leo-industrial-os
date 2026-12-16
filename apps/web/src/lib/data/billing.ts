import "server-only";
import type { BillingState } from "@/lib/auth/permissions";
import type { Session } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Phase 12 reads: plans, the company's subscription and usage (BILL-02), the platform admin view. */

export type Plan = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  monthlyPricePaise: number | null;
  annualPricePaise: number | null;
  seats: number | null;
  modules: string[] | null;
  messageAllowance: number | null;
  aiAllowance: number | null;
  trialDays: number;
  defaultForNew: boolean;
  razorpayPlanMonthly: string | null;
  razorpayPlanAnnual: string | null;
  active: boolean;
  sort: number;
};

type PlanRow = {
  id: string; code: string; name: string; description: string | null; monthly_price_paise: number | null; annual_price_paise: number | null;
  seats: number | null; modules: string[] | null; message_allowance: number | null; ai_allowance: number | null; trial_days: number;
  default_for_new: boolean; razorpay_plan_monthly: string | null; razorpay_plan_annual: string | null; active: boolean; sort: number;
};
const num = (v: number | string | null) => (v === null || v === undefined ? null : Number(v));
export const toPlan = (r: PlanRow): Plan => ({
  id: r.id, code: r.code, name: r.name, description: r.description, monthlyPricePaise: num(r.monthly_price_paise), annualPricePaise: num(r.annual_price_paise),
  seats: r.seats, modules: r.modules, messageAllowance: r.message_allowance, aiAllowance: r.ai_allowance, trialDays: r.trial_days,
  defaultForNew: r.default_for_new, razorpayPlanMonthly: r.razorpay_plan_monthly, razorpayPlanAnnual: r.razorpay_plan_annual, active: r.active, sort: r.sort,
});

export type BillingOverview = {
  state: BillingState;
  plan: { id: string; code: string; name: string } | null;
  interval: "month" | "year" | null;
  trialEndsOn: string | null;
  paidUntil: string | null;
  graceDays: number;
  graceEndsOn: string | null;
  online: boolean;
  providerStatus: string | null;
  cancelledAt: string | null;
  pendingPlan: string | null;
  modules: string[] | null;
  seats: { used: number; invited: number; limit: number | null };
  usage: { month: string; whatsapp: number; whatsappCostPaise: number; email: number; ai: number };
  allowances: { messages: number | null; ai: number | null };
  events: { kind: string; amountPaise: number | null; at: string; details: Record<string, unknown> }[];
};

export async function getBillingOverview(session: Session): Promise<BillingOverview> {
  if (session.demo) {
    return {
      state: "trial", plan: { id: "demo-plan", code: "business", name: "Business" }, interval: null, trialEndsOn: "2026-12-28", paidUntil: null,
      graceDays: 15, graceEndsOn: "2027-01-12", online: false, providerStatus: null, cancelledAt: null, pendingPlan: null, modules: null,
      seats: { used: 4, invited: 1, limit: 10 }, usage: { month: "2026-12-01", whatsapp: 182, whatsappCostPaise: 2184, email: 6, ai: 41 },
      allowances: { messages: 1000, ai: 300 }, events: [{ kind: "trial.started", amountPaise: null, at: "2026-12-14T04:30:00Z", details: { plan: "business", days: 14 } }],
    };
  }
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("billing_overview", { p_tenant: session.tenant.id });
  if (error) throw new Error(`Billing failed: ${error.message}`);
  const r = data as {
    state: BillingState; plan: BillingOverview["plan"]; interval: BillingOverview["interval"]; trial_ends_on: string | null; paid_until: string | null;
    grace_days: number; grace_ends_on: string | null; online: boolean; provider_status: string | null; cancelled_at: string | null; pending_plan: string | null;
    modules: string[] | null; seats: { used: number; invited: number; limit: number | null };
    usage: { month: string; whatsapp: number; whatsapp_cost_paise: number; email: number; ai: number };
    allowances: { messages: number | null; ai: number | null };
    events: { kind: string; amount_paise: number | null; at: string; details: Record<string, unknown> }[];
  };
  return {
    state: r.state, plan: r.plan, interval: r.interval, trialEndsOn: r.trial_ends_on, paidUntil: r.paid_until, graceDays: r.grace_days,
    graceEndsOn: r.grace_ends_on, online: r.online, providerStatus: r.provider_status, cancelledAt: r.cancelled_at, pendingPlan: r.pending_plan,
    modules: r.modules, seats: { used: Number(r.seats.used), invited: Number(r.seats.invited), limit: r.seats.limit },
    usage: { month: r.usage.month, whatsapp: Number(r.usage.whatsapp), whatsappCostPaise: Number(r.usage.whatsapp_cost_paise), email: Number(r.usage.email), ai: Number(r.usage.ai) },
    allowances: r.allowances,
    events: r.events.map((e) => ({ kind: e.kind, amountPaise: num(e.amount_paise), at: e.at, details: e.details })),
  };
}

/** Plans on offer (active ones; platform admins see all). */
export async function listPlans(session: Session): Promise<Plan[]> {
  if (session.demo) return [];
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("plans").select("*").order("sort").order("name");
  return ((data ?? []) as PlanRow[]).map(toPlan);
}

export async function isPlatformAdmin(session: Session): Promise<boolean> {
  if (session.demo) return false;
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.rpc("am_platform_admin");
  return data === true;
}

export type PlatformTenant = {
  id: string; name: string; createdAt: string; state: BillingState; members: number; planId: string | null; trialEndsOn: string | null;
  paidUntil: string | null; graceDays: number | null; seats: number | null; modules: string[] | null; messageAllowance: number | null;
  aiAllowance: number | null; notes: string | null; online: boolean; providerStatus: string | null; managed: boolean;
};

export async function getPlatformOverview(): Promise<{ plans: Plan[]; tenants: PlatformTenant[] }> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("platform_overview");
  if (error) throw new Error(`Platform overview failed: ${error.message}`);
  const r = data as { plans: PlanRow[]; tenants: Record<string, unknown>[] };
  return {
    plans: r.plans.map(toPlan),
    tenants: r.tenants.map((t) => ({
      id: String(t.id), name: String(t.name), createdAt: String(t.created_at), state: t.state as BillingState, members: Number(t.members),
      planId: (t.plan_id as string | null) ?? null, trialEndsOn: (t.trial_ends_on as string | null) ?? null, paidUntil: (t.paid_until as string | null) ?? null,
      graceDays: (t.grace_days as number | null) ?? null, seats: (t.seats as number | null) ?? null, modules: (t.modules as string[] | null) ?? null,
      messageAllowance: (t.message_allowance as number | null) ?? null, aiAllowance: (t.ai_allowance as number | null) ?? null,
      notes: (t.notes as string | null) ?? null, online: Boolean(t.online), providerStatus: (t.provider_status as string | null) ?? null, managed: Boolean(t.managed),
    })),
  };
}
