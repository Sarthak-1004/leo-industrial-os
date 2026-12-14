import { isValidGstin, normalizeContactPhone, parseRupeesToPaise } from "@/lib/validation";

/**
 * Outstanding-invoice import (TALLY-11, DATA-02): for companies without Tally, or for
 * Busy/Marg/Excel exports. Headers are matched by common names; every row is validated
 * and errors are reported per row, so nothing is silently dropped.
 */

export const IMPORT_FIELDS = ["customer_name", "gstin", "phone", "invoice_ref", "invoice_date", "due_date", "amount"] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
export const REQUIRED_FIELDS: ImportField[] = ["customer_name", "invoice_ref", "invoice_date", "amount"];

const ALIASES: Record<ImportField, string[]> = {
  customer_name: ["customer", "customer name", "party", "party name", "party's name", "name", "ledger", "ledger name", "buyer"],
  gstin: ["gstin", "gst", "gst no", "gstin/uin", "gst number", "gstin no"],
  phone: ["phone", "mobile", "mobile no", "phone no", "contact", "contact no", "whatsapp"],
  invoice_ref: ["invoice", "invoice no", "invoice number", "bill", "bill no", "bill number", "ref", "ref no", "voucher no", "inv no"],
  invoice_date: ["invoice date", "bill date", "date", "inv date", "voucher date"],
  due_date: ["due date", "due on", "due", "due by"],
  amount: ["amount", "pending", "pending amount", "balance", "outstanding", "outstanding amount", "closing balance", "amount due", "opening amount"],
};

const normalizeHeader = (h: string) => h.trim().toLowerCase().replace(/[_.]/g, " ").replace(/\s+/g, " ");

/** Index of each known field in the header row (-1 when absent). */
export function mapHeaders(headers: string[]): Record<ImportField, number> {
  const normalized = headers.map(normalizeHeader);
  const result = {} as Record<ImportField, number>;
  for (const field of IMPORT_FIELDS) {
    const names = [field.replace(/_/g, " "), ...ALIASES[field]];
    result[field] = normalized.findIndex((h) => names.includes(h));
  }
  return result;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Accepts DD-MM-YYYY, DD/MM/YYYY, DD.MM.YY, YYYY-MM-DD, Tally's 1-Oct-26 / 01-Oct-2026 and Excel date serials. Returns YYYY-MM-DD. */
export function parseImportDate(input: string): string | null {
  const s = input.trim();
  let day: number, month: number, year: number;
  // Excel stores dates as days since 1899-12-30; an .xlsx cell without its format arrives like that.
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s));
    if (serial < 20_000 || serial > 80_000) return null;
    return new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000).toISOString().slice(0, 10);
  }
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) {
    [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  } else if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/))) {
    [day, month, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  } else if ((m = s.match(/^(\d{1,2})[-\s/]([A-Za-z]{3})[A-Za-z]*[-\s/,]+(\d{2}|\d{4})$/))) {
    [day, month, year] = [Number(m[1]), MONTHS.indexOf(m[2].toLowerCase()) + 1, Number(m[3])];
  } else {
    return null;
  }
  if (year < 100) year += 2000;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (month < 1 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

export type ImportRow = {
  row: number;
  customer_name: string;
  gstin: string | null;
  phone: string | null;
  invoice_ref: string;
  invoice_date: string;
  due_date: string | null;
  amount_paise: number;
};

export type RowError = { row: number; field: ImportField | "row"; problem: "missing" | "invalid" | "duplicate" };

/** Validates data rows (header excluded). Row numbers are spreadsheet rows (header = 1). */
export function validateImport(rows: string[][], map: Record<ImportField, number>) {
  const valid: ImportRow[] = [];
  const errors: RowError[] = [];
  const seen = new Set<string>();

  rows.forEach((cells, index) => {
    const row = index + 2;
    const get = (f: ImportField) => (map[f] >= 0 ? (cells[map[f]] ?? "").trim() : "");
    const rowErrors: RowError[] = [];

    for (const f of REQUIRED_FIELDS) if (!get(f)) rowErrors.push({ row, field: f, problem: "missing" });

    const gstinRaw = get("gstin").toUpperCase();
    const gstin = gstinRaw === "" ? null : gstinRaw;
    if (gstin && !isValidGstin(gstin)) rowErrors.push({ row, field: "gstin", problem: "invalid" });

    const phoneRaw = get("phone");
    const phone = phoneRaw ? normalizeContactPhone(phoneRaw) : null;
    if (phoneRaw && !phone) rowErrors.push({ row, field: "phone", problem: "invalid" });

    const invoiceDate = get("invoice_date") ? parseImportDate(get("invoice_date")) : null;
    if (get("invoice_date") && !invoiceDate) rowErrors.push({ row, field: "invoice_date", problem: "invalid" });
    const dueDate = get("due_date") ? parseImportDate(get("due_date")) : null;
    if (get("due_date") && !dueDate) rowErrors.push({ row, field: "due_date", problem: "invalid" });
    if (invoiceDate && dueDate && dueDate < invoiceDate) rowErrors.push({ row, field: "due_date", problem: "invalid" });

    // Negative, zero or credit ("Cr") balances (credit notes, advances) are not receivables;
    // a "Dr" suffix just marks a debit balance, i.e. money the customer owes.
    const amountRaw = get("amount");
    const isCredit = /\bcr\.?\s*$/i.test(amountRaw);
    const amount = amountRaw && !isCredit ? parseRupeesToPaise(amountRaw.replace(/\s*dr\.?\s*$/i, "")) : null;
    if (amountRaw && (amount === null || amount <= 0)) rowErrors.push({ row, field: "amount", problem: "invalid" });

    const ref = get("invoice_ref");
    if (ref && seen.has(ref.toLowerCase())) rowErrors.push({ row, field: "invoice_ref", problem: "duplicate" });
    if (ref) seen.add(ref.toLowerCase());

    if (rowErrors.length > 0 || !invoiceDate || amount === null) {
      errors.push(...rowErrors);
      return;
    }
    valid.push({
      row,
      customer_name: get("customer_name").slice(0, 200),
      gstin,
      phone,
      invoice_ref: ref.slice(0, 60),
      invoice_date: invoiceDate,
      due_date: dueDate,
      amount_paise: amount,
    });
  });
  return { valid, errors };
}
