import "server-only";
import { can, type Session } from "@/lib/auth/session";
import { getCollectionsSummary, listCustomerBalances } from "@/lib/data/collections";
import { getNextActions, listReorder, receiptsBetween, salesBetween } from "@/lib/data/intelligence";
import { listStock } from "@/lib/data/inventory";
import { listJobWorkPending, listPurchaseOrders } from "@/lib/data/operate";
import { formatINR, todayIso } from "@/lib/format";
import { type QaTool, shiftIso } from "./qa";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const rupees = (paise: number) => formatINR(paise);

/** A date range from tool input, clamped to at most a year and never in the future. */
function range(input: Record<string, unknown>, today: string): { from: string; to: string } {
  let to = typeof input.to === "string" && DATE.test(input.to) ? input.to : today;
  if (to > today) to = today;
  let from = typeof input.from === "string" && DATE.test(input.from) ? input.from : shiftIso(to, -29);
  if (from > to) from = to;
  if (from < shiftIso(to, -366)) from = shiftIso(to, -366);
  return { from, to };
}

const rangeSchema = {
  type: "object" as const,
  properties: {
    from: { type: "string", description: "Start date, YYYY-MM-DD (inclusive)." },
    to: { type: "string", description: "End date, YYYY-MM-DD (inclusive, not after today)." },
  },
  required: ["from", "to"],
};

/** The tools this user may use. Each runs with the user's own permissions (RLS). */
export function buildQaTools(session: Session): QaTool[] {
  const today = todayIso(session.tenant.timezone);
  const tools: QaTool[] = [];

  if (can(session, "receivables.view")) {
    tools.push({
      name: "collections_summary",
      description: "Current receivables position: total outstanding, overdue, ageing buckets, collected today and this month, promises due today, broken promises, MSME 43B(h) amount at risk, DSO.",
      input_schema: { type: "object", properties: {} },
      run: async () => {
        const s = await getCollectionsSummary(session);
        return {
          data: {
            as_of: s.today, outstanding: rupees(s.outstanding), overdue: rupees(s.overdue), overdue_invoices: s.overdueInvoices, overdue_accounts: s.overdueAccounts,
            customers_with_balance: s.customersWithBalance, ageing: Object.fromEntries(Object.entries(s.ageing).map(([k, v]) => [k, rupees(v)])),
            collected_today: rupees(s.collectedToday), collected_this_month: rupees(s.collectedMonth), provisional_receipts: rupees(s.provisional),
            promises_due_today: rupees(s.promisesToday), broken_promises: s.brokenPromises, msme_43bh_at_risk: rupees(s.msmeAtRisk), dso_days: s.dsoDays,
          },
          source: { label: "Collections summary", href: "/collections", from: s.today, to: s.today },
        };
      },
    });
    tools.push({
      name: "top_overdue_customers",
      description: "Customers with overdue amounts, highest priority first (amount × days overdue).",
      input_schema: { type: "object", properties: { limit: { type: "integer", description: "How many, 1–20. Default 5." } } },
      run: async (input) => {
        const limit = Math.min(Math.max(Number(input.limit) || 5, 1), 20);
        const rows = (await listCustomerBalances(session, { view: "overdue", withBalanceOnly: true })).slice(0, limit);
        return {
          data: rows.map((r) => ({ customer: r.name, city: r.city, overdue: rupees(r.overdue), outstanding: rupees(r.outstanding), oldest_days_overdue: r.oldestDays, overdue_invoices: r.overdueInvoices })),
          source: { label: "Overdue customers", href: "/collections?view=overdue", from: today, to: today },
        };
      },
    });
    tools.push({
      name: "customer_account",
      description: "One customer's balance by (part of) the name: outstanding, overdue, oldest days, open promise, last follow-up.",
      input_schema: { type: "object", properties: { name: { type: "string", description: "Customer name or part of it." } }, required: ["name"] },
      run: async (input) => {
        const name = String(input.name ?? "").trim().slice(0, 80);
        const rows = name.length < 2 ? [] : (await listCustomerBalances(session, { q: name, limit: 3 }));
        return {
          data: rows.length === 0 ? { found: false } : rows.map((r) => ({
            customer: r.name, outstanding: rupees(r.outstanding), overdue: rupees(r.overdue), oldest_days_overdue: r.oldestDays, open_invoices: r.openInvoices,
            open_promise: r.openPromise ? { amount: rupees(r.openPromise.amount), on: r.openPromise.promisedOn, broken: r.openPromise.broken } : null,
            last_follow_up: r.lastActivity ? r.lastActivity.occurredAt.slice(0, 10) : null,
          })),
          source: { label: rows.length === 1 ? rows[0].name : `Customers matching “${name}”`, href: rows.length === 1 ? `/customers/${rows[0].id}` : "/customers", from: today, to: today },
        };
      },
    });
    tools.push({
      name: "receipts_between",
      description: "Money received from customers between two dates: total, count, provisional part, and by payment mode.",
      input_schema: rangeSchema,
      run: async (input) => {
        const { from, to } = range(input, today);
        const r = await receiptsBetween(session, from, to);
        return {
          data: { from, to, total: rupees(r.total), receipts: r.count, provisional_not_yet_in_tally: rupees(r.provisional), by_mode: Object.fromEntries(Object.entries(r.byMode).map(([k, v]) => [k, rupees(v)])) },
          source: { label: "Receipts", href: "/collections", from, to },
        };
      },
    });
  }

  if (can(session, "orders.view")) {
    tools.push({
      name: "sales_between",
      description: "Sales activity between two dates: new enquiries, quotations sent (count, value), orders booked (count, value), dispatches.",
      input_schema: rangeSchema,
      run: async (input) => {
        const { from, to } = range(input, today);
        const s = await salesBetween(session, from, to);
        return {
          data: { from, to, new_enquiries: s.enquiries, quotations_sent: s.quotations, quotation_value: rupees(s.quotationValue), orders_booked: s.orders, order_value: rupees(s.orderValue), dispatches: s.dispatches },
          source: { label: "Sales", href: "/sales/orders", from, to },
        };
      },
    });
  }

  if (can(session, "inventory.view")) {
    tools.push({
      name: "stock_status",
      description: "Stock on hand in godowns. With an item name, that item; without, items below minimum stock.",
      input_schema: { type: "object", properties: { item: { type: "string", description: "Item name or SKU (optional)." } } },
      run: async (input) => {
        const q = String(input.item ?? "").trim().toLowerCase();
        const all = await listStock(session);
        const rows = q ? all.filter((r) => r.name.toLowerCase().includes(q) || r.sku?.toLowerCase() === q).slice(0, 10) : all.filter((r) => r.isLow).slice(0, 20);
        return {
          data: rows.map((r) => ({ item: r.name, on_hand: `${r.onHand} ${r.unit}`, at_job_workers: r.atJobWorkers ? `${r.atJobWorkers} ${r.unit}` : null, open_order_demand: `${r.onOrder} ${r.unit}`, minimum: r.minStock, below_minimum: r.isLow })),
          source: { label: q ? `Stock: ${q}` : "Low stock", href: q && rows.length === 1 ? `/inventory/${rows[0].itemId}` : "/inventory", from: today, to: today },
        };
      },
    });
    tools.push({
      name: "reorder_suggestions",
      description: "Items that need reordering, with the calculation: use per day (last 90 days), lead time, projected stock, reorder point, suggested quantity.",
      input_schema: { type: "object", properties: {} },
      run: async () => {
        const rows = await listReorder(session);
        return {
          data: rows.slice(0, 20).map((r) => ({ item: r.name, unit: r.unit, on_hand: r.onHand, open_orders: r.openDemand, incoming_on_pos: r.incoming, use_per_day: r.avgDaily, lead_time_days: r.leadTimeDays, projected: r.projected, reorder_point: r.reorderPoint, suggested_qty: r.suggestedQty, movements_in_90_days: r.movements90d })),
          source: { label: "Reorder suggestions", href: "/reports/reorder", from: shiftIso(today, -89), to: today },
        };
      },
    });
    tools.push({
      name: "job_work_pending",
      description: "Material still with job workers: challan, job worker, item, pending quantity, days out, statutory return deadline.",
      input_schema: { type: "object", properties: {} },
      run: async () => {
        const rows = await listJobWorkPending(session);
        return {
          data: rows.slice(0, 30).map((r) => ({ challan: r.number, job_worker: r.supplierName, item: r.itemName, pending: `${r.pending} ${r.unit}`, days_out: r.daysOut, return_deadline: r.returnDeadline, deadline_near: r.deadlineNear })),
          source: { label: "Job work pending", href: "/job-work", from: today, to: today },
        };
      },
    });
  }

  if (can(session, "purchasing.view")) {
    tools.push({
      name: "open_purchase_orders",
      description: "Open purchase orders (approved, sent or partly received), with supplier, expected date and whether overdue.",
      input_schema: { type: "object", properties: {} },
      run: async () => {
        const rows = await listPurchaseOrders(session, "open");
        return {
          data: rows.slice(0, 30).map((p) => ({ po: p.number, supplier: p.supplierName, status: p.status, ordered_on: p.orderDate, expected: p.expectedDate, overdue: p.isOverdue, total: rupees(p.total) })),
          source: { label: "Open purchase orders", href: "/purchasing/orders", from: today, to: today },
        };
      },
    });
  }

  tools.push({
    name: "next_best_actions",
    description: "What this user should do next, ranked, with the evidence for each (who to chase, follow-ups due, late orders, what to reorder, deadlines).",
    input_schema: { type: "object", properties: { limit: { type: "integer", description: "1–20, default 10." } } },
    run: async (input) => {
      const rows = await getNextActions(session, Math.min(Math.max(Number(input.limit) || 10, 1), 20));
      return {
        data: rows.map((a) => ({
          kind: a.kind, about: a.title, priority: a.priority, confidence: a.confidence,
          // Amounts are stored in paise; show them as rupees so they cannot be misread.
          evidence: Object.fromEntries(Object.entries(a.evidence).map(([k, v]) => (k.endsWith("_paise") ? [k.replace(/_paise$/, ""), rupees(Number(v))] : [k, v]))),
        })),
        source: { label: "Next best actions", href: "/reports", from: today, to: today },
      };
    },
  });

  return tools;
}
