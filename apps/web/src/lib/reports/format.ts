import type { MessageKey, Translate } from "@/i18n/config";
import type { Column, ReportKey } from "@/lib/data/reports";
import { formatDay, formatINR, formatNumber } from "@/lib/format";

/** Translation key for a status-like value (stage, source, quotation/order/challan status). */
function statusLabel(report: ReportKey, column: string, value: string): MessageKey | null {
  if (column === "stage") return `sales.stages.${value}` as MessageKey;
  if (column === "source") return `sales.sources.${value}` as MessageKey;
  if (report === "quote_turnaround") return `sales.quoteStatus.${value}` as MessageKey;
  if (report === "orders") return `sales.orderStatus.${value}` as MessageKey;
  if (report === "job_work") return `jobWork.status.${value}` as MessageKey;
  return null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * One cell as text. On screen money is ₹ with Indian grouping; in CSV it is plain rupees with two
 * decimals so spreadsheets can add it up.
 */
export function cellText(report: ReportKey, column: Column, value: unknown, t: Translate, mode: "screen" | "csv" = "screen"): string {
  if (value === null || value === undefined || value === "") {
    if (column.key === "collector" || column.key === "owner") return t("reports.unassigned");
    return mode === "csv" ? "" : "—";
  }
  const n = Number(value);
  switch (column.type) {
    case "money":
      return mode === "csv" ? (n / 100).toFixed(2) : formatINR(n);
    case "number":
      return mode === "csv" ? String(n) : formatNumber(n, 0);
    case "qty":
      return mode === "csv" ? String(n) : formatNumber(n);
    case "percent":
      return mode === "csv" ? String(n) : `${formatNumber(n, 0)}%`;
    case "days":
      return mode === "csv" ? String(n) : t("reports.days", { count: formatNumber(n, 1) });
    case "date":
      return mode === "csv" ? String(value).slice(0, 10) : formatDay(String(value).slice(0, 10));
    case "month": {
      const iso = String(value).slice(0, 10);
      return mode === "csv" ? iso.slice(0, 7) : `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
    }
    case "flag":
      return value === true ? t("reports.yes") : mode === "csv" ? t("reports.no") : "";
    case "status": {
      const key = statusLabel(report, column.key, String(value));
      const label = key ? t(key) : String(value);
      // An unknown value comes back as its key; show the raw value instead.
      return key && label === key ? String(value) : label;
    }
    default:
      return String(value);
  }
}

export const isNumeric = (column: Column) => column.type !== "text" && column.type !== "status" && column.type !== "date" && column.type !== "month" && column.type !== "flag";
