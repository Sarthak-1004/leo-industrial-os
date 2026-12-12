/**
 * Indian formatting helpers.
 *
 * Money is always passed around as an integer number of paise (PRD 10.7: never
 * floating-point rupees). Convert to rupees only at the display edge.
 */

export const DEFAULT_TIMEZONE = "Asia/Kolkata";

const PAISE_PER_RUPEE = 100;
const LAKH = 1_00_000;
const CRORE = 1_00_00_000;

function assertPaise(paise: number): void {
  if (!Number.isSafeInteger(paise)) {
    throw new TypeError(`Money must be an integer number of paise, got ${paise}`);
  }
}

/** ₹4,25,000 (lakh grouping). Shows paise only when present: ₹1,250.50 */
export function formatINR(paise: number): string {
  assertPaise(paise);
  const rupees = paise / PAISE_PER_RUPEE;
  const hasPaise = paise % PAISE_PER_RUPEE !== 0;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: hasPaise ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(rupees);
}

/** ₹62.4L, ₹1.25Cr, or the full amount below one lakh (₹90,000). */
export function formatINRCompact(paise: number): string {
  assertPaise(paise);
  const rupees = paise / PAISE_PER_RUPEE;
  const abs = Math.abs(rupees);
  const sign = rupees < 0 ? "-" : "";
  const trim = (n: number) =>
    new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(n);

  if (abs >= CRORE) return `${sign}₹${trim(abs / CRORE)}Cr`;
  if (abs >= LAKH) return `${sign}₹${trim(abs / LAKH)}L`;
  return formatINR(Math.round(paise / PAISE_PER_RUPEE) * PAISE_PER_RUPEE);
}

/** Plain Indian-grouped number: 1,25,000 */
export function formatNumber(value: number, maximumFractionDigits = 3): string {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits }).format(value);
}

/** DD-MM-YYYY in the tenant's timezone. */
export function formatDate(date: Date, timeZone: string = DEFAULT_TIMEZONE): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${get("day")}-${get("month")}-${get("year")}`;
}

/** Whole calendar days from `from` to `to`, counted in the tenant's timezone. */
export function daysBetween(from: Date, to: Date, timeZone: string = DEFAULT_TIMEZONE): number {
  const dayNumber = (d: Date) => {
    const [day, month, year] = formatDate(d, timeZone).split("-").map(Number);
    return Date.UTC(year, month - 1, day) / 86_400_000;
  };
  return dayNumber(to) - dayNumber(from);
}
