import "server-only";
import type { Session } from "@/lib/auth/session";
import { addDaysIso, todayIso } from "@/lib/format";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import * as demo from "./demo";
import type {
  Activity,
  Bucket,
  CollectionsSummary,
  CollectionsView,
  Contact,
  Customer,
  Customer360,
  CustomerBalance,
  Invoice,
  LastActivity,
  Member,
  MsmeAlert,
  OpenPromise,
  PaymentPromise,
  PromiseDue,
  Receipt,
} from "./types";

/**
 * Read side of customers and collections. All queries run as the signed-in user,
 * so row-level security decides what is visible; nothing here widens access.
 * In demo mode the same shapes come from sample data.
 */

type Row = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const numOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

function check<T>(result: { data: T | null; error: { message: string } | null }, what: string): T {
  if (result.error) throw new Error(`Could not load ${what}: ${result.error.message}`);
  return result.data as T;
}

/** Characters that would change the meaning of a PostgREST filter are dropped from search text. */
export function sanitizeSearch(q: string): string {
  return q.replace(/[^\p{L}\p{N}\s\-/&.]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60);
}

export async function getCollectionsSummary(session: Session): Promise<CollectionsSummary> {
  if (session.demo) return demo.summary(session.tenant.timezone);
  const supabase = await createSupabaseServerClient();
  const s = check(await supabase.rpc("collections_summary", { p_tenant: session.tenant.id }), "summary") as Row;
  const ageing = (s.ageing ?? {}) as Record<string, unknown>;
  return {
    today: String(s.today),
    outstanding: num(s.outstanding_paise),
    overdue: num(s.overdue_paise),
    overdueInvoices: num(s.overdue_invoices),
    overdueAccounts: num(s.overdue_accounts),
    customersWithBalance: num(s.customers_with_balance),
    ageing: {
      not_due: num(ageing.not_due),
      "0_30": num(ageing["0_30"]),
      "31_60": num(ageing["31_60"]),
      "61_90": num(ageing["61_90"]),
      "90_plus": num(ageing["90_plus"]),
    },
    collectedToday: num(s.collected_today_paise),
    collectedMonth: num(s.collected_month_paise),
    provisional: num(s.provisional_paise),
    promisesToday: num(s.promises_today_paise),
    brokenPromises: num(s.broken_promises),
    msmeAtRisk: num(s.msme_at_risk_paise),
    dsoDays: numOrNull(s.dso_days),
  };
}

function toBalance(r: Row): Omit<CustomerBalance, "lastActivity" | "openPromise"> {
  return {
    id: String(r.customer_id),
    name: String(r.name),
    code: str(r.code),
    city: str(r.city),
    gstin: str(r.gstin),
    collectorId: str(r.collector_id),
    nextActionOn: str(r.next_action_on),
    creditLimit: numOrNull(r.credit_limit_paise),
    archived: r.archived_at !== null,
    outstanding: num(r.outstanding_paise),
    overdue: num(r.overdue_paise),
    oldestDays: num(r.oldest_days),
    openInvoices: num(r.open_invoices),
    overdueInvoices: num(r.overdue_invoices),
    ageing: {
      not_due: num(r.not_due_paise),
      "0_30": num(r.d0_30_paise),
      "31_60": num(r.d31_60_paise),
      "61_90": num(r.d61_90_paise),
      "90_plus": num(r.d90_plus_paise),
    },
    nextMsmeDeadline: str(r.next_msme_deadline),
    priority: num(r.priority),
  };
}

export type ListOptions = {
  q?: string;
  view?: CollectionsView;
  withBalanceOnly?: boolean;
  includeArchived?: boolean;
  limit?: number;
};

/** Days without contact after which an overdue customer counts as "not contacted". */
export const NOT_CONTACTED_DAYS = 7;

/** Applies the view filters that depend on activity and promises (shared with demo mode). */
export function applyView(rows: CustomerBalance[], view: CollectionsView, today: string, userId: string) {
  const cutoff = addDaysIso(today, -NOT_CONTACTED_DAYS);
  switch (view) {
    case "overdue":
      return rows.filter((r) => r.overdue > 0);
    case "promise_due":
      return rows.filter((r) => r.openPromise && r.openPromise.promisedOn <= today);
    case "msme":
      return rows.filter((r) => r.nextMsmeDeadline && r.nextMsmeDeadline <= addDaysIso(today, 7));
    case "not_contacted":
      return rows.filter((r) => r.overdue > 0 && (!r.lastActivity || r.lastActivity.occurredOn < cutoff));
    case "mine":
      return rows.filter((r) => r.collectorId === userId);
    default:
      return rows;
  }
}

export async function listCustomerBalances(session: Session, options: ListOptions = {}): Promise<CustomerBalance[]> {
  const today = todayIso(session.tenant.timezone);
  const view = options.view ?? "all";
  if (session.demo) {
    let rows = demo.customerBalances(session.tenant.timezone);
    if (options.withBalanceOnly) rows = rows.filter((r) => r.outstanding > 0);
    const q = sanitizeSearch(options.q ?? "").toLowerCase();
    if (q) rows = rows.filter((r) => [r.name, r.code, r.gstin, r.city].some((v) => v?.toLowerCase().includes(q)));
    return applyView(rows, view, today, session.user.id);
  }

  const supabase = await createSupabaseServerClient();
  let query = supabase.from("customer_balances").select("*").eq("tenant_id", session.tenant.id);
  if (!options.includeArchived) query = query.is("archived_at", null);
  if (options.withBalanceOnly) query = query.gt("outstanding_paise", 0);
  if (view === "mine") query = query.eq("collector_id", session.user.id);
  const q = sanitizeSearch(options.q ?? "");
  if (q) query = query.or(`name.ilike.%${q}%,code.ilike.%${q}%,gstin.ilike.%${q}%,city.ilike.%${q}%`);
  const rows = (check(
    await query.order("priority", { ascending: false }).order("outstanding_paise", { ascending: false }).order("name").limit(options.limit ?? 500),
    "customers",
  ) as Row[]).map(toBalance);

  // Latest activity and earliest open promise per customer, fetched per tenant (no long id lists in the URL).
  const since = new Date(Date.now() - 120 * 86_400_000).toISOString();
  const [activities, promises] = await Promise.all([
    supabase
      .from("collection_activities")
      .select("customer_id, kind, outcome, occurred_at")
      .eq("tenant_id", session.tenant.id)
      .gte("occurred_at", since)
      .order("occurred_at", { ascending: false })
      .limit(5000),
    supabase
      .from("promise_status")
      .select("id, customer_id, promised_on, amount_paise, effective_status")
      .eq("tenant_id", session.tenant.id)
      .eq("status", "open")
      .order("promised_on"),
  ]);
  const lastByCustomer = new Map<string, LastActivity>();
  for (const a of (activities.data ?? []) as Row[]) {
    const id = String(a.customer_id);
    if (!lastByCustomer.has(id)) {
      lastByCustomer.set(id, {
        kind: a.kind as LastActivity["kind"],
        outcome: (a.outcome as LastActivity["outcome"]) ?? null,
        occurredAt: String(a.occurred_at),
        // The day in the company's timezone: a 01:00 IST call is "today", not yesterday (UTC).
        occurredOn: todayIso(session.tenant.timezone, new Date(String(a.occurred_at))),
      });
    }
  }
  const promiseByCustomer = new Map<string, OpenPromise>();
  for (const p of (promises.data ?? []) as Row[]) {
    const id = String(p.customer_id);
    if (!promiseByCustomer.has(id)) {
      promiseByCustomer.set(id, {
        id: String(p.id),
        promisedOn: String(p.promised_on),
        amount: num(p.amount_paise),
        broken: p.effective_status === "broken",
      });
    }
  }
  const enriched = rows.map((r) => ({
    ...r,
    lastActivity: lastByCustomer.get(r.id) ?? null,
    openPromise: promiseByCustomer.get(r.id) ?? null,
  }));
  return applyView(enriched, view, today, session.user.id);
}

function toCustomer(r: Row): Customer {
  return {
    id: String(r.id),
    name: String(r.name),
    code: str(r.code),
    gstin: str(r.gstin),
    stateCode: str(r.state_code),
    city: str(r.city),
    billingAddress: str(r.billing_address),
    shippingAddress: str(r.shipping_address),
    paymentTermsDays: num(r.payment_terms_days),
    creditLimit: numOrNull(r.credit_limit_paise),
    msmeAgreementDays: numOrNull(r.msme_agreement_days),
    preferredLocale: (r.preferred_locale as Customer["preferredLocale"]) ?? "en",
    collectorId: str(r.collector_id),
    nextActionOn: str(r.next_action_on),
    notes: str(r.notes),
    source: r.source as Customer["source"],
    archived: r.archived_at !== null,
    branchId: str(r.branch_id),
    priceListId: str(r.price_list_id),
  };
}

const toContact = (r: Row): Contact => ({
  id: String(r.id),
  name: str(r.name),
  designation: str(r.designation),
  phone: str(r.phone),
  email: str(r.email),
  isPrimary: Boolean(r.is_primary),
  whatsappOptIn: Boolean(r.whatsapp_opt_in),
  optedOutAt: str(r.opted_out_at),
});

const toInvoice = (r: Row): Invoice => ({
  id: String(r.id),
  invoiceRef: String(r.invoice_ref),
  invoiceDate: String(r.invoice_date),
  dueDate: String(r.due_date),
  amount: num(r.amount_paise),
  paid: num(r.paid_paise),
  provisional: num(r.provisional_paise),
  balance: num(r.balance_paise),
  daysOverdue: num(r.days_overdue),
  status: r.status as Invoice["status"],
  bucket: r.bucket as Bucket,
  msmeDeadline: str(r.msme_deadline),
  source: r.source as Invoice["source"],
});

const toReceipt = (r: Row): Receipt => ({
  id: String(r.id),
  amount: num(r.amount_paise),
  receivedOn: String(r.received_on),
  mode: r.mode as Receipt["mode"],
  reference: str(r.reference),
  notes: str(r.notes),
  status: r.status as Receipt["status"],
  allocated: num(r.allocated_paise),
  unallocated: num(r.unallocated_paise),
  createdAt: String(r.created_at),
  source: r.source === "tally" ? "tally" : "leo",
  matched: Boolean(r.matched_receipt_id),
});

const toPromise = (r: Row): PaymentPromise => ({
  id: String(r.id),
  promisedOn: String(r.promised_on),
  amount: num(r.amount_paise),
  note: str(r.note),
  status: r.effective_status as PaymentPromise["status"],
  invoiceId: str(r.receivable_id),
  createdAt: String(r.created_at),
});

const toActivity = (r: Row): Activity => ({
  id: String(r.id),
  kind: r.kind as Activity["kind"],
  outcome: (r.outcome as Activity["outcome"]) ?? null,
  note: str(r.note),
  nextActionOn: str(r.next_action_on),
  actorId: str(r.actor_id),
  occurredAt: String(r.occurred_at),
});

/** Everything for the customer page. Returns null when the customer is not visible to this user. */
export async function getCustomer360(session: Session, customerId: string): Promise<Customer360 | null> {
  const msmeEnabled = session.tenant.msme_category === "micro" || session.tenant.msme_category === "small";
  if (session.demo) return demo.customer360(customerId, session.tenant.timezone, msmeEnabled);
  if (!/^[0-9a-f-]{36}$/i.test(customerId)) return null;

  const supabase = await createSupabaseServerClient();
  const [customer, balance, contacts, invoices, receipts, promises, activities, tenant] = await Promise.all([
    supabase.from("customers").select("*").eq("id", customerId).maybeSingle(),
    supabase.from("customer_balances").select("*").eq("customer_id", customerId).maybeSingle(),
    supabase.from("customer_contacts").select("*").eq("customer_id", customerId).is("archived_at", null).order("is_primary", { ascending: false }).order("created_at"),
    supabase.from("receivable_balances").select("*").eq("customer_id", customerId).is("cancelled_at", null).order("due_date"),
    supabase.from("receipt_balances").select("*").eq("customer_id", customerId).order("received_on", { ascending: false }).limit(200),
    supabase.from("promise_status").select("*").eq("customer_id", customerId).order("created_at", { ascending: false }).limit(100),
    supabase.from("collection_activities").select("*").eq("customer_id", customerId).order("occurred_at", { ascending: false }).limit(200),
    supabase.from("tenants").select("tally_enabled").eq("id", session.tenant.id).maybeSingle(),
  ]);
  const customerRow = check(customer, "customer") as Row | null;
  if (!customerRow || customerRow.tenant_id !== session.tenant.id) return null;
  const balanceRow = check(balance, "balance") as Row | null;

  return {
    customer: toCustomer(customerRow),
    balance: { ...toBalance(balanceRow ?? { customer_id: customerRow.id, name: customerRow.name, archived_at: null }), lastActivity: null, openPromise: null },
    contacts: (check(contacts, "contacts") as Row[]).map(toContact),
    // RLS returns no invoices/receipts to roles without receivables.view.
    invoices: ((invoices.data ?? []) as Row[]).map(toInvoice),
    receipts: ((receipts.data ?? []) as Row[]).map(toReceipt),
    promises: ((promises.data ?? []) as Row[]).map(toPromise),
    activities: ((activities.data ?? []) as Row[]).map(toActivity),
    tallyEnabled: Boolean((tenant.data as Row | null)?.tally_enabled),
    msmeEnabled,
    remindersPaused: Boolean(customerRow.reminders_paused),
  };
}

export async function getPromisesDueToday(session: Session): Promise<PromiseDue[]> {
  if (session.demo) return demo.promisesDueToday(session.tenant.timezone);
  const supabase = await createSupabaseServerClient();
  const rows = check(
    await supabase
      .from("payment_promises")
      .select("id, customer_id, amount_paise, note, customer:customers(name)")
      .eq("tenant_id", session.tenant.id)
      .eq("status", "open")
      .eq("promised_on", todayIso(session.tenant.timezone))
      .order("amount_paise", { ascending: false })
      .limit(10),
    "promises",
  ) as Row[];
  return rows.map((r) => ({
    id: String(r.id),
    customerId: String(r.customer_id),
    customerName: String((r.customer as Row | null)?.name ?? ""),
    amount: num(r.amount_paise),
    note: str(r.note),
  }));
}

/** Open invoices whose MSME payment deadline is within `days` (or already past), grouped by customer. */
export async function getMsmeAlerts(session: Session, days = 14): Promise<MsmeAlert[]> {
  const msme = session.tenant.msme_category === "micro" || session.tenant.msme_category === "small";
  if (!msme) return [];
  if (session.demo) return demo.msmeAlerts(session.tenant.timezone, days);
  const supabase = await createSupabaseServerClient();
  const rows = check(
    await supabase
      .from("receivable_balances")
      .select("customer_id, msme_deadline, balance_paise")
      .eq("tenant_id", session.tenant.id)
      .in("status", ["open", "part_paid"])
      .lte("msme_deadline", addDaysIso(todayIso(session.tenant.timezone), days))
      .order("msme_deadline")
      .limit(200),
    "MSME alerts",
  ) as Row[];
  const byCustomer = new Map<string, MsmeAlert>();
  for (const r of rows) {
    const id = String(r.customer_id);
    const existing = byCustomer.get(id);
    if (existing) existing.amount += num(r.balance_paise);
    else byCustomer.set(id, { customerId: id, customerName: "", deadline: String(r.msme_deadline), amount: num(r.balance_paise) });
  }
  if (byCustomer.size === 0) return [];
  const names = check(
    await supabase.from("customers").select("id, name").in("id", [...byCustomer.keys()].slice(0, 50)),
    "customer names",
  ) as Row[];
  for (const n of names) {
    const alert = byCustomer.get(String(n.id));
    if (alert) alert.customerName = String(n.name);
  }
  return [...byCustomer.values()].filter((a) => a.customerName).slice(0, 10);
}

/** Active members of the company, for collector assignment and "who did this" labels. */
export async function listMembers(session: Session): Promise<Member[]> {
  if (session.demo) return demo.members(session.user.id, session.user.name);
  const supabase = await createSupabaseServerClient();
  const memberships = check(
    await supabase.from("memberships").select("user_id").eq("tenant_id", session.tenant.id).eq("status", "active"),
    "members",
  ) as Row[];
  const ids = memberships.map((m) => String(m.user_id));
  if (ids.length === 0) return [];
  const profiles = check(
    await supabase.from("profiles").select("id, display_name, phone, email").in("id", ids),
    "profiles",
  ) as Row[];
  return profiles
    .map((p) => ({
      userId: String(p.id),
      name: str(p.display_name) ?? (p.phone ? `+${p.phone}` : (str(p.email) ?? String(p.id).slice(0, 8))),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
