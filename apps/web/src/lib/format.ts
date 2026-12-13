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

/** "2026-12-16" (a calendar date from the database) → "16-12-2026". No timezone shift. */
export function formatDay(isoDate: string): string {
  const [year, month, day] = isoDate.slice(0, 10).split("-");
  return `${day}-${month}-${year}`;
}

/** Today's calendar date in the tenant's timezone as "YYYY-MM-DD". */
export function todayIso(timeZone: string = DEFAULT_TIMEZONE, now: Date = new Date()): string {
  const [day, month, year] = formatDate(now, timeZone).split("-");
  return `${year}-${month}-${day}`;
}

/** Whole days from one calendar date to another ("YYYY-MM-DD"). */
export function daysBetweenIso(from: string, to: string): number {
  return (Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / 86_400_000;
}

/**
 * A wall-clock time typed in the tenant's timezone ("YYYY-MM-DDTHH:mm" from a datetime-local
 * input) → the UTC instant. `new Date(local)` would read it in the server's own timezone instead.
 * Returns null for anything that is not a valid local date-time.
 */
export function zonedLocalToUtc(local: string, timeZone: string = DEFAULT_TIMEZONE): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(local.trim());
  if (!m) return null;
  const [year, month, day, hour, minute, second = "0"] = m.slice(1).map((v) => v ?? "0");
  const wall = Date.UTC(+year, +month - 1, +day, +hour, +minute, +second);
  const check = new Date(wall);
  if (check.getUTCMonth() !== +month - 1 || check.getUTCDate() !== +day || +hour > 23 || +minute > 59) return null;
  // Offset of the zone at a given instant, in ms (wall time there minus UTC).
  const offsetAt = (instant: number) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(new Date(instant));
    const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) - instant;
  };
  // Two passes settle the offset across a daylight-saving change (none in India, but be correct).
  let utc = wall - offsetAt(wall);
  utc = wall - offsetAt(utc);
  return new Date(utc);
}

/** Adds days to a calendar date ("YYYY-MM-DD"). */
export function addDaysIso(isoDate: string, days: number): string {
  return new Date(Date.parse(`${isoDate.slice(0, 10)}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen",
  "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function belowHundred(n: number): string {
  return n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
}
function belowThousand(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} Hundred` : "", r ? belowHundred(r) : ""].filter(Boolean).join(" ");
}

/** Whole number in Indian words; counts of crores are themselves spelled in lakh/thousand. */
function indianWords(n: number): string {
  const parts: string[] = [];
  let r = n;
  const crore = Math.floor(r / CRORE);
  r %= CRORE;
  const lakh = Math.floor(r / LAKH);
  r %= LAKH;
  const thousand = Math.floor(r / 1000);
  r %= 1000;
  if (crore) parts.push(`${indianWords(crore)} Crore`);
  if (lakh) parts.push(`${belowHundred(lakh)} Lakh`);
  if (thousand) parts.push(`${belowHundred(thousand)} Thousand`);
  if (r) parts.push(belowThousand(r));
  return parts.join(" ");
}

/** "Rupees Eleven Lakh Three Thousand Three Hundred Only" (Indian numbering: crore, lakh, thousand). */
export function amountInWords(paise: number): string {
  assertPaise(paise);
  const rupees = Math.floor(Math.abs(paise) / PAISE_PER_RUPEE);
  const p = Math.abs(paise) % PAISE_PER_RUPEE;
  const words = `Rupees ${indianWords(rupees) || "Zero"}`;
  return `${paise < 0 ? "Minus " : ""}${words}${p ? ` and ${belowHundred(p)} Paise` : ""} Only`;
}
