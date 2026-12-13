import "server-only";
import { addDaysIso, daysBetweenIso, todayIso } from "@/lib/format";
import type {
  Activity,
  Bucket,
  CollectionsSummary,
  Contact,
  Customer,
  Customer360,
  CustomerBalance,
  Invoice,
  Member,
  MsmeAlert,
  PaymentPromise,
  PromiseDue,
  Receipt,
} from "./types";

/**
 * Sample data for demo mode (no database connected). Dates are relative to today so the
 * screens always look current. Balances are derived here with the same rules as the
 * database views (receivable_balances, customer_balances).
 */

const L = (lakh: number) => Math.round(lakh * 1_00_000_00);
const COLLECTOR = "demo-collector";

type RawCustomer = Omit<Customer, "archived" | "nextActionOn" | "stateCode"> & { nextActionIn: number | null };
type RawInvoice = { id: string; customerId: string; ref: string; invoiceAgo: number; dueAgo: number; amount: number };
type RawReceipt = { id: string; customerId: string; amount: number; ago: number; mode: Receipt["mode"]; reference: string; allocations: [string, number][] };
type RawPromise = { id: string; customerId: string; inDays: number; amount: number; note: string; createdAgo: number };
type RawActivity = { id: string; customerId: string; kind: Activity["kind"]; outcome: Activity["outcome"]; note: string | null; ago: number; nextIn: number | null };

const base = { billingAddress: null, shippingAddress: null, paymentTermsDays: 30, creditLimit: null, msmeAgreementDays: null, preferredLocale: "gu" as const, collectorId: null, notes: null, source: "manual" as const, code: null };

const CUSTOMERS: RawCustomer[] = [
  { ...base, id: "demo-c1", name: "Patel Chemicals", city: "Ankleshwar", gstin: "24AABCP9124M1Z8", billingAddress: "Plot 412, GIDC Ankleshwar, Bharuch 393002", creditLimit: L(5), msmeAgreementDays: 45, collectorId: COLLECTOR, nextActionIn: 7 },
  { ...base, id: "demo-c2", name: "Shree Ganesh Polymers", city: "Vapi", gstin: "24AAACM5120B1ZB", collectorId: "demo", nextActionIn: 0 },
  { ...base, id: "demo-c3", name: "Mehta Industrial Traders", city: "Bharuch", gstin: null, nextActionIn: -2 },
  { ...base, id: "demo-c4", name: "Navrang Dyes", city: "Vatva", gstin: null, collectorId: "demo", nextActionIn: 1 },
  { ...base, id: "demo-c5", name: "Ambica Solvents", city: "Panoli", gstin: null, collectorId: COLLECTOR, nextActionIn: 1 },
  { ...base, id: "demo-c6", name: "Kiran Packaging", city: "Changodar", gstin: null, nextActionIn: null },
  { ...base, id: "demo-c7", name: "Bharuch Resins Pvt. Ltd.", city: "Dahej", gstin: "24AADCS7730Q1ZV", msmeAgreementDays: 45, nextActionIn: 3 },
  { ...base, id: "demo-c8", name: "Sanghvi Exports", city: "Surat", gstin: null, preferredLocale: "en", nextActionIn: null },
];

const INVOICES: RawInvoice[] = [
  { id: "demo-i1", customerId: "demo-c1", ref: "INV-2026-0891", invoiceAgo: 97, dueAgo: 67, amount: L(2.85) },
  { id: "demo-i2", customerId: "demo-c1", ref: "INV-2026-0944", invoiceAgo: 75, dueAgo: 45, amount: L(1.4) },
  { id: "demo-i3", customerId: "demo-c1", ref: "INV-2026-1012", invoiceAgo: 53, dueAgo: 23, amount: L(1.5) },
  { id: "demo-i4", customerId: "demo-c2", ref: "INV-2026-0912", invoiceAgo: 82, dueAgo: 52, amount: L(3.8) },
  { id: "demo-i5", customerId: "demo-c2", ref: "INV-2026-1101", invoiceAgo: 20, dueAgo: -10, amount: L(1.3) },
  { id: "demo-i6", customerId: "demo-c3", ref: "INV-2026-0931", invoiceAgo: 78, dueAgo: 48, amount: L(2.95) },
  { id: "demo-i7", customerId: "demo-c3", ref: "INV-2026-1120", invoiceAgo: 8, dueAgo: -22, amount: L(0.5) },
  { id: "demo-i8", customerId: "demo-c4", ref: "INV-2026-0977", invoiceAgo: 64, dueAgo: 34, amount: L(1.45) },
  { id: "demo-i9", customerId: "demo-c4", ref: "INV-2026-1131", invoiceAgo: 6, dueAgo: -24, amount: L(0.65) },
  { id: "demo-i10", customerId: "demo-c5", ref: "INV-2026-0988", invoiceAgo: 59, dueAgo: 29, amount: L(1.1) },
  { id: "demo-i11", customerId: "demo-c5", ref: "INV-2026-1140", invoiceAgo: 4, dueAgo: -26, amount: L(0.75) },
  { id: "demo-i12", customerId: "demo-c6", ref: "INV-2026-0802", invoiceAgo: 125, dueAgo: 95, amount: L(0.9) },
  { id: "demo-i13", customerId: "demo-c7", ref: "INV-2026-1044", invoiceAgo: 38, dueAgo: 8, amount: L(2.45) },
  { id: "demo-i14", customerId: "demo-c8", ref: "INV-2026-1063", invoiceAgo: 31, dueAgo: 1, amount: L(1.2) },
];

const RECEIPTS: RawReceipt[] = [
  { id: "demo-r1", customerId: "demo-c1", amount: L(1), ago: 40, mode: "neft_rtgs", reference: "HDFCR52026104512", allocations: [["demo-i1", L(1)]] },
  { id: "demo-r2", customerId: "demo-c1", amount: L(0.5), ago: 9, mode: "upi", reference: "UPI-631204118842", allocations: [["demo-i3", L(0.5)]] },
  { id: "demo-r3", customerId: "demo-c8", amount: L(1.2), ago: 0, mode: "neft_rtgs", reference: "SBIN520261212088", allocations: [["demo-i14", L(1.2)]] },
  { id: "demo-r4", customerId: "demo-c2", amount: L(0.85), ago: 3, mode: "cheque", reference: "Chq 004417", allocations: [] },
];

const PROMISES: RawPromise[] = [
  { id: "demo-p1", customerId: "demo-c1", inDays: 6, amount: L(2), note: "NEFT after GST input credit clears", createdAgo: 3 },
  { id: "demo-p2", customerId: "demo-c3", inDays: -3, amount: L(1.5), note: "Promised RTGS by Friday", createdAgo: 9 },
  { id: "demo-p3", customerId: "demo-c4", inDays: 0, amount: L(1.45), note: "NEFT promised by 5:00 PM", createdAgo: 4 },
  { id: "demo-p4", customerId: "demo-c5", inDays: 0, amount: L(1.1), note: "UPI link opened, will pay today", createdAgo: 2 },
];

const ACTIVITIES: RawActivity[] = [
  { id: "demo-a1", customerId: "demo-c1", kind: "promise", outcome: "promised", note: "Ketanbhai confirmed NEFT after GST input credit clears.", ago: 3, nextIn: 7 },
  { id: "demo-a2", customerId: "demo-c1", kind: "call", outcome: "reached", note: "Asked for statement of the three open bills.", ago: 5, nextIn: null },
  { id: "demo-a3", customerId: "demo-c2", kind: "call", outcome: "no_answer", note: null, ago: 2, nextIn: 0 },
  { id: "demo-a4", customerId: "demo-c3", kind: "promise", outcome: "promised", note: "Promised RTGS by Friday.", ago: 9, nextIn: -2 },
  { id: "demo-a5", customerId: "demo-c4", kind: "promise", outcome: "promised", note: "NEFT promised by 5:00 PM.", ago: 4, nextIn: 1 },
  { id: "demo-a6", customerId: "demo-c5", kind: "whatsapp", outcome: "will_pay", note: "Replied on WhatsApp: will pay today.", ago: 2, nextIn: 1 },
  { id: "demo-a7", customerId: "demo-c7", kind: "visit", outcome: "reached", note: "Met accounts head at Dahej plant.", ago: 6, nextIn: 3 },
];

/** "now" shifted by whole days, as an ISO timestamp at 11:00 IST. */
function stamp(today: string, ago: number): string {
  return `${addDaysIso(today, -ago)}T05:30:00.000Z`;
}

function bucketOf(daysOverdue: number): Bucket {
  if (daysOverdue <= 0) return "not_due";
  if (daysOverdue <= 30) return "0_30";
  if (daysOverdue <= 60) return "31_60";
  if (daysOverdue <= 90) return "61_90";
  return "90_plus";
}

function invoicesFor(customerId: string, today: string, msmeEnabled: boolean): Invoice[] {
  const customer = CUSTOMERS.find((c) => c.id === customerId)!;
  return INVOICES.filter((i) => i.customerId === customerId).map((i) => {
    const paid = RECEIPTS.flatMap((r) => r.allocations).filter(([id]) => id === i.id).reduce((s, [, a]) => s + a, 0);
    const invoiceDate = addDaysIso(today, -i.invoiceAgo);
    const dueDate = addDaysIso(today, -i.dueAgo);
    const daysOverdue = Math.max(daysBetweenIso(dueDate, today), 0);
    const balance = i.amount - paid;
    return {
      id: i.id,
      invoiceRef: i.ref,
      invoiceDate,
      dueDate,
      amount: i.amount,
      paid,
      provisional: 0,
      balance,
      daysOverdue,
      status: balance <= 0 ? "paid" : paid > 0 ? "part_paid" : "open",
      bucket: bucketOf(daysBetweenIso(dueDate, today)),
      msmeDeadline: msmeEnabled ? addDaysIso(invoiceDate, customer.msmeAgreementDays ?? 15) : null,
      source: "manual",
    };
  });
}

function openPromiseFor(customerId: string, today: string) {
  const p = PROMISES.filter((x) => x.customerId === customerId).sort((a, b) => a.inDays - b.inDays)[0];
  if (!p) return null;
  const promisedOn = addDaysIso(today, p.inDays);
  return { id: p.id, promisedOn, amount: p.amount, broken: promisedOn < today };
}

function balanceFor(c: RawCustomer, today: string, msmeEnabled = true): CustomerBalance {
  const open = invoicesFor(c.id, today, msmeEnabled).filter((i) => i.status !== "paid");
  const sum = (list: Invoice[]) => list.reduce((s, i) => s + i.balance, 0);
  const ageing = { not_due: 0, "0_30": 0, "31_60": 0, "61_90": 0, "90_plus": 0 } as Record<Bucket, number>;
  for (const i of open) ageing[i.bucket] += i.balance;
  const last = ACTIVITIES.filter((a) => a.customerId === c.id).sort((a, b) => a.ago - b.ago)[0];
  const deadlines = open.map((i) => i.msmeDeadline).filter((d): d is string => d !== null).sort();
  return {
    id: c.id,
    name: c.name,
    code: c.code,
    city: c.city,
    gstin: c.gstin,
    collectorId: c.collectorId,
    nextActionOn: c.nextActionIn === null ? null : addDaysIso(today, c.nextActionIn),
    creditLimit: c.creditLimit,
    archived: false,
    outstanding: sum(open),
    overdue: sum(open.filter((i) => i.daysOverdue > 0)),
    oldestDays: Math.max(0, ...open.map((i) => i.daysOverdue)),
    openInvoices: open.length,
    overdueInvoices: open.filter((i) => i.daysOverdue > 0).length,
    ageing,
    nextMsmeDeadline: deadlines[0] ?? null,
    priority: open.reduce((s, i) => s + i.balance * i.daysOverdue, 0),
    lastActivity: last ? { kind: last.kind, outcome: last.outcome, occurredAt: stamp(today, last.ago), occurredOn: addDaysIso(today, -last.ago) } : null,
    openPromise: openPromiseFor(c.id, today),
  };
}

export function customerBalances(timeZone: string): CustomerBalance[] {
  const today = todayIso(timeZone);
  return CUSTOMERS.map((c) => balanceFor(c, today)).sort((a, b) => b.priority - a.priority || b.outstanding - a.outstanding);
}

export function summary(timeZone: string): CollectionsSummary {
  const today = todayIso(timeZone);
  const rows = customerBalances(timeZone);
  const invoices = CUSTOMERS.flatMap((c) => invoicesFor(c.id, today, true)).filter((i) => i.status !== "paid");
  const ageing = { not_due: 0, "0_30": 0, "31_60": 0, "61_90": 0, "90_plus": 0 } as Record<Bucket, number>;
  for (const i of invoices) ageing[i.bucket] += i.balance;
  const outstanding = invoices.reduce((s, i) => s + i.balance, 0);
  const sales90 = INVOICES.filter((i) => i.invoiceAgo < 90).reduce((s, i) => s + i.amount, 0);
  const monthStart = `${today.slice(0, 8)}01`;
  return {
    today,
    outstanding,
    overdue: rows.reduce((s, r) => s + r.overdue, 0),
    overdueInvoices: invoices.filter((i) => i.daysOverdue > 0).length,
    overdueAccounts: rows.filter((r) => r.overdue > 0).length,
    customersWithBalance: rows.filter((r) => r.outstanding > 0).length,
    ageing,
    collectedToday: RECEIPTS.filter((r) => r.ago === 0).reduce((s, r) => s + r.amount, 0),
    collectedMonth: RECEIPTS.filter((r) => addDaysIso(today, -r.ago) >= monthStart).reduce((s, r) => s + r.amount, 0),
    provisional: 0,
    promisesToday: PROMISES.filter((p) => p.inDays === 0).reduce((s, p) => s + p.amount, 0),
    brokenPromises: PROMISES.filter((p) => p.inDays < 0).length,
    msmeAtRisk: invoices.filter((i) => i.msmeDeadline && i.msmeDeadline <= addDaysIso(today, 7)).reduce((s, i) => s + i.balance, 0),
    dsoDays: sales90 > 0 ? Math.round((outstanding * 90) / sales90) : null,
  };
}

export function customer360(customerId: string, timeZone: string, msmeEnabled: boolean): Customer360 | null {
  const c = CUSTOMERS.find((x) => x.id === customerId);
  if (!c) return null;
  const today = todayIso(timeZone);
  const contacts: Contact[] = [
    {
      id: `${c.id}-k1`,
      name: c.id === "demo-c1" ? "Ketanbhai Patel" : "Accounts",
      designation: c.id === "demo-c1" ? "Partner" : null,
      phone: c.id === "demo-c1" ? "919825133410" : "919879000000",
      email: null,
      isPrimary: true,
      whatsappOptIn: true,
      optedOutAt: null,
    },
  ];
  const receipts: Receipt[] = RECEIPTS.filter((r) => r.customerId === c.id).map((r) => {
    const allocated = r.allocations.reduce((s, [, a]) => s + a, 0);
    return {
      id: r.id,
      amount: r.amount,
      receivedOn: addDaysIso(today, -r.ago),
      mode: r.mode,
      reference: r.reference,
      notes: null,
      status: "confirmed",
      allocated,
      unallocated: r.amount - allocated,
      createdAt: stamp(today, r.ago),
      source: "leo",
      matched: false,
    };
  });
  const promises: PaymentPromise[] = PROMISES.filter((p) => p.customerId === c.id).map((p) => {
    const promisedOn = addDaysIso(today, p.inDays);
    return { id: p.id, promisedOn, amount: p.amount, note: p.note, status: promisedOn < today ? "broken" : "open", invoiceId: null, createdAt: stamp(today, p.createdAgo) };
  });
  const activities: Activity[] = ACTIVITIES.filter((a) => a.customerId === c.id).map((a) => ({
    id: a.id,
    kind: a.kind,
    outcome: a.outcome,
    note: a.note,
    nextActionOn: a.nextIn === null ? null : addDaysIso(today, a.nextIn),
    actorId: "demo",
    occurredAt: stamp(today, a.ago),
  }));
  return {
    customer: { ...c, stateCode: c.gstin?.slice(0, 2) ?? null, archived: false, nextActionOn: c.nextActionIn === null ? null : addDaysIso(today, c.nextActionIn) },
    balance: balanceFor(c, today, msmeEnabled),
    contacts,
    invoices: invoicesFor(c.id, today, msmeEnabled),
    receipts,
    promises,
    activities,
    tallyEnabled: false,
    msmeEnabled,
    remindersPaused: false,
  };
}

export function promisesDueToday(timeZone: string): PromiseDue[] {
  void timeZone;
  return PROMISES.filter((p) => p.inDays === 0).map((p) => ({
    id: p.id,
    customerId: p.customerId,
    customerName: CUSTOMERS.find((c) => c.id === p.customerId)!.name,
    amount: p.amount,
    note: p.note,
  }));
}

export function msmeAlerts(timeZone: string, days: number): MsmeAlert[] {
  const today = todayIso(timeZone);
  return customerBalances(timeZone)
    .filter((r) => r.nextMsmeDeadline && r.nextMsmeDeadline <= addDaysIso(today, days))
    .map((r) => ({ customerId: r.id, customerName: r.name, deadline: r.nextMsmeDeadline!, amount: r.outstanding }))
    .sort((a, b) => a.deadline.localeCompare(b.deadline))
    .slice(0, 10);
}

export function members(userId: string, userName: string): Member[] {
  return [
    { userId, name: userName },
    { userId: COLLECTOR, name: "Neha Shah" },
  ];
}
