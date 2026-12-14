import "server-only";
import type { Permission } from "@/lib/auth/permissions";
import { can, type Session } from "@/lib/auth/session";
import { todayIso } from "@/lib/format";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Standard reports (DASH-05, COL-12, ENQ-07). Every figure is computed by public.report_data in
 * the database; this file only says how each report is laid out, so the screen, the CSV export
 * and the printout show the same columns.
 */
export type ColumnType = "text" | "money" | "number" | "qty" | "percent" | "days" | "date" | "month" | "flag" | "status";
export type Column = { key: string; type: ColumnType };
export type Section = { key: string; columns: Column[]; link?: { idKey: string; href: string } };
export type ReportDef = {
  key: ReportKey;
  icon: string;
  permission: Permission;
  /** Who the person filter means: the customer's collector, the enquiry owner or the creator. */
  person: boolean;
  sections: Section[];
  totals: Column[];
};

export const REPORT_KEYS = ["collections", "ageing", "funnel", "quote_turnaround", "orders", "stock_movement", "job_work"] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];

const col = (key: string, type: ColumnType = "text"): Column => ({ key, type });

export const REPORTS: Record<ReportKey, ReportDef> = {
  collections: {
    key: "collections",
    icon: "account_balance_wallet",
    permission: "receivables.view",
    person: true,
    totals: [col("collected_paise", "money"), col("target_paise", "money"), col("invoiced_paise", "money"), col("outstanding_paise", "money"), col("overdue_paise", "money")],
    sections: [
      { key: "months", columns: [col("month", "month"), col("collected_paise", "money"), col("target_paise", "money"), col("achieved_pct", "percent"), col("invoiced_paise", "money"), col("dso_days", "days")] },
      { key: "collectors", columns: [col("collector"), col("customers", "number"), col("collected_paise", "money"), col("outstanding_paise", "money"), col("overdue_paise", "money")] },
      {
        key: "customers",
        columns: [col("customer"), col("collected_paise", "money"), col("outstanding_paise", "money"), col("overdue_paise", "money"), col("oldest_days", "days")],
        link: { idKey: "customer_id", href: "/customers/" },
      },
    ],
  },
  ageing: {
    key: "ageing",
    icon: "hourglass_bottom",
    permission: "receivables.view",
    person: true,
    totals: [col("total_paise", "money"), col("not_due_paise", "money"), col("d0_30_paise", "money"), col("d31_60_paise", "money"), col("d61_90_paise", "money"), col("d90_plus_paise", "money")],
    sections: [
      {
        key: "customers",
        columns: [col("customer"), col("not_due_paise", "money"), col("d0_30_paise", "money"), col("d31_60_paise", "money"), col("d61_90_paise", "money"), col("d90_plus_paise", "money"), col("total_paise", "money")],
        link: { idKey: "customer_id", href: "/customers/" },
      },
    ],
  },
  funnel: {
    key: "funnel",
    icon: "filter_alt",
    permission: "enquiries.view",
    person: true,
    totals: [col("total", "number"), col("won", "number"), col("lost", "number"), col("win_pct", "percent"), col("open_value_paise", "money")],
    sections: [
      { key: "stages", columns: [col("stage", "status"), col("count", "number"), col("value_paise", "money")] },
      { key: "owners", columns: [col("owner"), col("total", "number"), col("won", "number"), col("lost", "number"), col("open", "number"), col("win_pct", "percent")] },
      { key: "sources", columns: [col("source", "status"), col("total", "number"), col("won", "number"), col("win_pct", "percent")] },
      { key: "lost_reasons", columns: [col("reason"), col("count", "number")] },
    ],
  },
  quote_turnaround: {
    key: "quote_turnaround",
    icon: "timer",
    permission: "quotations.view",
    person: true,
    totals: [col("sent", "number"), col("accepted", "number"), col("rejected", "number"), col("avg_days_to_quote", "days"), col("avg_days_to_decision", "days"), col("value_paise", "money")],
    sections: [
      {
        key: "quotations",
        columns: [col("number"), col("customer"), col("enquiry_on", "date"), col("sent_on", "date"), col("days_to_quote", "days"), col("decided_on", "date"), col("days_to_decision", "days"), col("status", "status"), col("total_paise", "money")],
        link: { idKey: "quotation_id", href: "/sales/quotations/" },
      },
    ],
  },
  orders: {
    key: "orders",
    icon: "shopping_cart",
    permission: "orders.view",
    person: true,
    totals: [col("orders", "number"), col("value_paise", "money"), col("late", "number"), col("cancelled", "number")],
    sections: [
      {
        key: "orders",
        columns: [col("number"), col("customer"), col("order_date", "date"), col("requested_date", "date"), col("status", "status"), col("total_paise", "money"), col("dispatched_pct", "percent"), col("late", "flag")],
        link: { idKey: "order_id", href: "/sales/orders/" },
      },
    ],
  },
  stock_movement: {
    key: "stock_movement",
    icon: "swap_vert",
    permission: "inventory.view",
    person: false,
    totals: [col("items", "number")],
    sections: [
      {
        key: "items",
        columns: [col("item"), col("unit"), col("opening", "qty"), col("inward", "qty"), col("outward", "qty"), col("closing", "qty")],
        link: { idKey: "item_id", href: "/inventory/" },
      },
    ],
  },
  job_work: {
    key: "job_work",
    icon: "precision_manufacturing",
    permission: "inventory.view",
    person: false,
    totals: [col("challans", "number"), col("open", "number"), col("overdue", "number")],
    sections: [
      {
        key: "challans",
        columns: [col("number"), col("supplier"), col("process"), col("sent_on", "date"), col("expected_return_on", "date"), col("return_deadline", "date"), col("days_out", "days"), col("status", "status"), col("overdue", "flag")],
        link: { idKey: "challan_id", href: "/job-work/" },
      },
    ],
  },
};

export function isReportKey(value: unknown): value is ReportKey {
  return typeof value === "string" && (REPORT_KEYS as readonly string[]).includes(value);
}

export function visibleReports(session: Session): ReportDef[] {
  return REPORT_KEYS.map((k) => REPORTS[k]).filter((r) => can(session, r.permission));
}

export type ReportRow = Record<string, string | number | boolean | null>;
export type ReportResult = { sections: Record<string, ReportRow[]>; totals: Record<string, string | number | null> };
export type ReportFilters = { from: string; to: string; person: string | null; branch?: string | null };

/** Reports about customers, enquiries, quotations and orders, which belong to branches (PLAT-08). */
export const BRANCH_REPORTS: readonly ReportKey[] = ["collections", "ageing", "funnel", "quote_turnaround", "orders"];

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Filters from the URL: defaults to this month so far; to is never after today. */
export function reportFilters(session: Session, params: { from?: string; to?: string; person?: string; branch?: string }): ReportFilters {
  const today = todayIso(session.tenant.timezone);
  const to = params.to && ISO.test(params.to) && params.to <= today ? params.to : today;
  const monthStart = `${today.slice(0, 8)}01`;
  const from = params.from && ISO.test(params.from) && params.from <= to ? params.from : monthStart <= to ? monthStart : to;
  return { from, to, person: params.person && UUID.test(params.person) ? params.person : null, branch: params.branch && UUID.test(params.branch) ? params.branch : null };
}

export async function getReport(session: Session, key: ReportKey, filters: ReportFilters): Promise<ReportResult> {
  if (session.demo) return demoReport(key, filters);
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("report_data", {
    p_tenant: session.tenant.id,
    p_report: key,
    p_from: filters.from,
    p_to: filters.to,
    p_person: REPORTS[key].person ? filters.person : null,
    p_branch: BRANCH_REPORTS.includes(key) ? (filters.branch ?? null) : null,
  });
  if (error) throw new Error(`Report failed: ${error.message}`);
  const r = (data ?? {}) as { sections?: Record<string, ReportRow[]>; totals?: Record<string, string | number | null> };
  return { sections: r.sections ?? {}, totals: r.totals ?? {} };
}

/** Sample figures for demo mode, so every report can be opened without a database. */
function demoReport(key: ReportKey, f: ReportFilters): ReportResult {
  const month = `${f.to.slice(0, 8)}01`;
  switch (key) {
    case "collections":
      return {
        totals: { collected_paise: 18_45_000_00, target_paise: 25_00_000_00, invoiced_paise: 21_10_000_00, outstanding_paise: 48_75_000_00, overdue_paise: 21_40_000_00 },
        sections: {
          months: [{ month, collected_paise: 18_45_000_00, target_paise: 25_00_000_00, achieved_pct: 74, invoiced_paise: 21_10_000_00, dso_days: 52 }],
          collectors: [
            { collector: "Hetal Desai", customers: 14, collected_paise: 11_20_000_00, outstanding_paise: 29_10_000_00, overdue_paise: 12_80_000_00 },
            { collector: null, customers: 6, collected_paise: 7_25_000_00, outstanding_paise: 19_65_000_00, overdue_paise: 8_60_000_00 },
          ],
          customers: [
            { customer_id: "demo-c1", customer: "Patel Chemicals", collected_paise: 3_00_000_00, outstanding_paise: 6_85_000_00, overdue_paise: 4_10_000_00, oldest_days: 47 },
            { customer_id: "demo-c2", customer: "Mehta Industrial Traders", collected_paise: 1_50_000_00, outstanding_paise: 4_20_000_00, overdue_paise: 2_95_000_00, oldest_days: 63 },
          ],
        },
      };
    case "ageing":
      return {
        totals: { total_paise: 48_75_000_00, not_due_paise: 27_35_000_00, d0_30_paise: 9_80_000_00, d31_60_paise: 6_40_000_00, d61_90_paise: 3_20_000_00, d90_plus_paise: 2_00_000_00 },
        sections: { customers: [{ customer_id: "demo-c1", customer: "Patel Chemicals", not_due_paise: 2_75_000_00, d0_30_paise: 1_60_000_00, d31_60_paise: 2_50_000_00, d61_90_paise: 0, d90_plus_paise: 0, total_paise: 6_85_000_00 }] },
      };
    case "funnel":
      return {
        totals: { total: 24, won: 7, lost: 5, win_pct: 58, open_value_paise: 62_40_000_00 },
        sections: {
          stages: [{ stage: "new", count: 4, value_paise: 9_00_000_00 }, { stage: "quotation_sent", count: 6, value_paise: 31_20_000_00 }, { stage: "won", count: 7, value_paise: 28_50_000_00 }, { stage: "lost", count: 5, value_paise: 12_00_000_00 }],
          owners: [{ owner: "Rakesh Patel", total: 15, won: 5, lost: 3, open: 7, win_pct: 63 }],
          sources: [{ source: "whatsapp", total: 11, won: 4, win_pct: 67 }, { source: "phone", total: 9, won: 3, win_pct: 50 }],
          lost_reasons: [{ reason: "Price too high", count: 3 }, { reason: "Delivery time", count: 2 }],
        },
      };
    case "quote_turnaround":
      return {
        totals: { sent: 18, accepted: 7, rejected: 4, avg_days_to_quote: 1.4, avg_days_to_decision: 6.2, value_paise: 74_10_000_00 },
        sections: { quotations: [{ quotation_id: "demo-q1", number: "QT/2026-27/0042", customer: "Patel Chemicals", enquiry_on: f.from, sent_on: f.from, days_to_quote: 1, decided_on: null, days_to_decision: null, status: "sent", total_paise: 4_83_000_00 }] },
      };
    case "orders":
      return {
        totals: { orders: 12, value_paise: 58_20_000_00, late: 2, cancelled: 1 },
        sections: { orders: [{ order_id: "demo-o1", number: "SO/2026-27/0031", customer: "Mehta Industrial Traders", order_date: f.from, requested_date: f.to, status: "partially_dispatched", total_paise: 6_20_000_00, dispatched_pct: 60, late: false }] },
      };
    case "stock_movement":
      return { totals: { items: 1 }, sections: { items: [{ item_id: "demo-i1", item: "Sulphuric Acid 98%", unit: "kg", opening: 12000, inward: 8000, outward: 9500, closing: 10500 }] } };
    case "job_work":
      return {
        totals: { challans: 3, open: 2, overdue: 1 },
        sections: { challans: [{ challan_id: "demo-j1", number: "JW/2026-27/0007", supplier: "Shree Ganesh Processors", process: "Grinding", sent_on: f.from, expected_return_on: f.to, return_deadline: null, days_out: 9, status: "open", overdue: false }] },
      };
  }
}

/** DASH-02/03: the dashboard's figures for a period and person. A block is absent when the role cannot see it. */
export type DashboardOverview = {
  from: string;
  to: string;
  collections?: {
    collected_paise: number;
    invoiced_paise: number;
    outstanding_paise: number;
    overdue_paise: number;
    overdue_invoices: number;
    overdue_accounts: number;
    customers_with_balance: number;
    ageing: Record<"not_due" | "0_30" | "31_60" | "61_90" | "90_plus", number>;
    follow_ups_due: number;
  };
  enquiries?: { open_by_stage: Record<string, number>; open: number; open_value_paise: number; new_in_period: number; won_in_period: number; follow_ups_due: number };
  quotations?: { open: number; open_value_paise: number; sent_in_period: number; expiring_soon: number };
  orders?: { open: number; delayed: number; booked: number; booked_value_paise: number };
  stock?: { low: number };
};

export async function getDashboardOverview(session: Session, filters: ReportFilters): Promise<DashboardOverview> {
  if (session.demo) return demoOverview(session, filters);
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("dashboard_overview", {
    p_tenant: session.tenant.id,
    p_from: filters.from,
    p_to: filters.to,
    p_person: filters.person,
    p_branch: filters.branch ?? null,
  });
  if (error) throw new Error(`Dashboard failed: ${error.message}`);
  return data as DashboardOverview;
}

function demoOverview(session: Session, f: ReportFilters): DashboardOverview {
  const scale = f.person ? 0.4 : 1;
  const n = (v: number) => Math.round(v * scale);
  const out: DashboardOverview = { from: f.from, to: f.to };
  if (can(session, "receivables.view")) {
    out.collections = {
      collected_paise: n(18_40_000_00), invoiced_paise: n(22_75_000_00), outstanding_paise: n(48_60_000_00),
      overdue_paise: n(21_30_000_00), overdue_invoices: n(17), overdue_accounts: n(9), customers_with_balance: n(24),
      ageing: { not_due: n(27_30_000_00), "0_30": n(9_10_000_00), "31_60": n(6_40_000_00), "61_90": n(3_20_000_00), "90_plus": n(2_60_000_00) },
      follow_ups_due: n(6),
    };
  }
  if (can(session, "enquiries.view")) {
    out.enquiries = { open_by_stage: { new: n(5), contacted: n(4), qualified: n(3), quotation_sent: n(6), negotiation: n(2), on_hold: n(1) }, open: n(20), open_value_paise: n(1_12_50_000_00), new_in_period: n(11), won_in_period: n(3), follow_ups_due: n(4) };
  }
  if (can(session, "quotations.view")) out.quotations = { open: n(7), open_value_paise: n(38_20_000_00), sent_in_period: n(9), expiring_soon: n(2) };
  if (can(session, "orders.view")) out.orders = { open: n(8), delayed: n(2), booked: n(5), booked_value_paise: n(26_80_000_00) };
  if (can(session, "inventory.view")) out.stock = { low: 3 };
  return out;
}
