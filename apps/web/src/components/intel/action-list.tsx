import Link from "next/link";
import { Badge, type Tone } from "@/components/ui/badge";
import { Icon } from "@/components/ui/icon";
import type { Translate } from "@/i18n/config";
import type { ActionKind, NextAction } from "@/lib/data/intelligence";
import { formatDay, formatINR, formatNumber } from "@/lib/format";

const ICON: Record<ActionKind, string> = {
  chase: "call", msme: "gavel", promise_today: "handshake", follow_up: "forum", quote_expiring: "request_quote",
  delayed_order: "schedule", reorder: "inventory", jobwork_deadline: "precision_manufacturing", po_overdue: "local_shipping",
};
const CONFIDENCE_TONE: Record<NextAction["confidence"], Tone> = { high: "success", medium: "info", low: "warning" };

const num = (v: unknown) => Number(v ?? 0);
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const day = (v: unknown) => (v ? formatDay(String(v)) : "—");

/** The evidence lines for one recommendation (AI-07: explain evidence and uncertainty). */
export function evidenceLines(a: NextAction, t: Translate): string[] {
  const e = a.evidence;
  switch (a.kind) {
    case "chase":
      return [
        t("intel.insights.evidence.chase", { amount: formatINR(num(e.overdue_paise)), count: num(e.overdue_invoices), days: num(e.oldest_days) }),
        ...(num(e.broken_promises) > 0 ? [t("intel.insights.evidence.broken", { count: num(e.broken_promises) })] : []),
        e.last_contact_days === null || e.last_contact_days === undefined ? t("intel.insights.evidence.noContact") : t("intel.insights.evidence.lastContact", { days: num(e.last_contact_days) }),
      ];
    case "msme":
      return [t("intel.insights.evidence.msme", { amount: formatINR(num(e.amount_paise)), date: day(e.deadline) })];
    case "promise_today":
      return [t("intel.insights.evidence.promise_today", { amount: formatINR(num(e.amount_paise)) })];
    case "follow_up":
      return [t("intel.insights.evidence.follow_up", { date: day(e.due), days: num(e.days_late) })];
    case "quote_expiring":
      return [t("intel.insights.evidence.quote_expiring", { amount: formatINR(num(e.total_paise)), date: day(e.valid_until) })];
    case "delayed_order":
      return [t("intel.insights.evidence.delayed_order", { date: day(e.requested_date), days: num(e.days_late) })];
    case "reorder":
      return [
        t("intel.insights.evidence.reorder", { onHand: formatNumber(num(e.on_hand)), projected: formatNumber(num(e.projected)), point: formatNumber(num(e.reorder_point)), qty: formatNumber(num(e.suggested_qty)), unit: str(e.unit) }),
        ...(e.days_of_cover !== null && e.days_of_cover !== undefined ? [t("intel.insights.evidence.cover", { days: num(e.days_of_cover), lead: num(e.lead_time_days) })] : []),
        t("intel.insights.evidence.data", { count: num(e.movements_90d) }),
      ];
    case "jobwork_deadline":
      return [t("intel.insights.evidence.jobwork_deadline", { number: str(e.number), qty: formatNumber(num(e.pending)), unit: str(e.unit), item: str(e.item), date: day(e.deadline) })];
    case "po_overdue":
      return [t("intel.insights.evidence.po_overdue", { date: day(e.expected_date), days: num(e.days_late) })];
  }
}

export function actionTitle(a: NextAction, t: Translate): string {
  return t(`intel.insights.kinds.${a.kind}`, { name: a.title, number: str(a.evidence.number) });
}

export function ActionList({ actions, t, compact = false }: { actions: NextAction[]; t: Translate; compact?: boolean }) {
  return (
    <ul className="flex flex-col divide-y divide-border">
      {actions.map((a) => (
        <li key={`${a.kind}:${a.id}`} className="flex gap-sm py-sm">
          <Icon name={ICON[a.kind]} className="mt-xs text-[20px] text-kesarix-orange" />
          <div className="min-w-0 flex-1">
            <Link href={a.href} className="block text-body-sm font-medium hover:underline">{actionTitle(a, t)}</Link>
            {compact ? (
              <p className="truncate text-label-md text-text-muted">{evidenceLines(a, t)[0]}</p>
            ) : (
              <details className="text-label-md text-text-muted">
                <summary className="cursor-pointer">{evidenceLines(a, t)[0]}</summary>
                <ul className="mt-xs list-disc pl-md">
                  {evidenceLines(a, t).slice(1).map((line) => <li key={line}>{line}</li>)}
                </ul>
              </details>
            )}
          </div>
          <Badge tone={CONFIDENCE_TONE[a.confidence]} className="h-fit shrink-0">{t(`intel.insights.confidence.${a.confidence}`)}</Badge>
        </li>
      ))}
    </ul>
  );
}
