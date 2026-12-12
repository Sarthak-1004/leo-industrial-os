import type { Translate } from "@/i18n/config";

/** "3 min ago" style label, using the tally.* time strings. */
export function ago(iso: string | null, t: Translate, now = Date.now()): string {
  if (!iso) return t("tally.never");
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return t("tally.justNow");
  if (minutes < 60) return t("tally.minutesAgo", { count: minutes });
  if (minutes < 48 * 60) return t("tally.hoursAgo", { count: Math.round(minutes / 60) });
  return t("tally.daysAgo", { count: Math.round(minutes / 1440) });
}

export const STALE_SYNC_HOURS = 24;

export function isStale(lastSuccessAt: string | null, now = Date.now()): boolean {
  return !lastSuccessAt || now - Date.parse(lastSuccessAt) > STALE_SYNC_HOURS * 3_600_000;
}

/** Current time for a request-time render (never a prerendered value). */
export async function requestNow(): Promise<number> {
  const { connection } = await import("next/server");
  await connection();
  return Date.now();
}
