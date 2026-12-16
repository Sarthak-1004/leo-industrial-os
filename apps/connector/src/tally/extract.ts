import { findAll, type TallyClient, type XmlNode } from "./client.ts";
import { requests } from "./xml.ts";

/** Normalised records sent to Leo. Amounts stay as Tally's signed decimal strings; Leo converts. */
export type Ledger = {
  guid: string;
  name: string;
  gstin: string;
  address: string;
  credit_period: string;
  phone: string;
  email: string;
  contact_person: string;
  alter_id: number;
};
/** A Tally stock item (TALLY-05). The unit is Tally's; Leo maps it to the company's units. */
export type StockItem = { guid: string; name: string; unit: string; closing_qty: string; hsn: string; alter_id: number };
export type Bill = { party: string; name: string; date: string; due_date: string | null; amount: string; pending: string };
export type Receipt = {
  guid: string;
  party: string;
  date: string;
  number: string;
  narration: string;
  amount: string;
  cancelled: boolean;
  alter_id: number;
};

/** Text of a field that may be a plain string or { "#text": ..., "@TYPE": ... }. */
export function text(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string" || typeof value === "number") return String(value).trim();
  if (Array.isArray(value)) return text(value[0]);
  if (typeof value === "object") return text((value as XmlNode)["#text"]);
  return "";
}

const field = (node: XmlNode, name: string) => text(node[name] ?? node[`@${name}`]);

/** Tally dates: 20261212 → 2026-12-12. Also accepts 12-Dec-2026 and 1-Dec-26. */
export function tallyDate(value: string): string | null {
  const v = value.trim();
  let m = v.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = v.match(/^(\d{1,2})-([A-Za-z]{3})[A-Za-z]*-(\d{2}|\d{4})$/);
  if (m) {
    const month = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(m[2].toLowerCase()) + 1;
    if (month === 0) return null;
    const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return `${year}-${String(month).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  return null;
}

/** A bill's credit period is either "45 Days" or a due date. Returns the due date. */
export function dueDate(billDate: string, creditPeriod: string): string | null {
  const asDate = tallyDate(creditPeriod);
  if (asDate) return asDate;
  const days = creditPeriod.match(/^(\d+)\s*(days?)?$/i);
  if (!days) return null;
  return new Date(Date.parse(`${billDate}T00:00:00Z`) + Number(days[1]) * 86_400_000).toISOString().slice(0, 10);
}

const toNumber = (amount: string) => Number(amount.replace(/[^0-9.-]/g, "")) || 0;

export async function fetchCompanies(tally: TallyClient): Promise<{ name: string }[]> {
  const doc = await tally.export(requests.companies());
  const names = findAll(doc, "COMPANY").map((c) => field(c, "NAME")).filter(Boolean);
  return [...new Set(names)].map((name) => ({ name }));
}

/** Debtor ledgers: customers (TALLY-02). */
export function fetchLedgers(tally: TallyClient, company: string, sinceAlterId: number): Promise<Ledger[]> {
  return readLedgers(tally, requests.ledgers(company, sinceAlterId));
}

/** Creditor ledgers: suppliers (TALLY-02). Same fields as debtors. */
export function fetchSuppliers(tally: TallyClient, company: string, sinceAlterId: number): Promise<Ledger[]> {
  return readLedgers(tally, requests.suppliers(company, sinceAlterId));
}

async function readLedgers(tally: TallyClient, request: string): Promise<Ledger[]> {
  const doc = await tally.export(request);
  return findAll(doc, "LEDGER")
    .map((l) => {
      const gstDetails = (l["LEDGSTREGDETAILS.LIST"] as XmlNode[] | undefined) ?? [];
      const address = (l["ADDRESS.LIST"] as XmlNode | undefined)?.ADDRESS;
      return {
        guid: field(l, "GUID"),
        name: field(l, "NAME"),
        // TallyPrime 3+ keeps GSTIN in the GST registration details list.
        gstin: field(l, "PARTYGSTIN") || text(gstDetails.at(-1)?.GSTIN),
        address: (Array.isArray(address) ? address : address ? [address] : []).map(text).filter(Boolean).join(", "),
        credit_period: field(l, "BILLCREDITPERIOD"),
        phone: field(l, "LEDGERMOBILE") || field(l, "LEDGERPHONE"),
        email: field(l, "EMAIL"),
        contact_person: field(l, "LEDGERCONTACT"),
        alter_id: Number(field(l, "ALTERID")) || 0,
      };
    })
    .filter((l) => l.guid && l.name);
}

/** Stock items with their base unit and closing quantity ("1,250.500 kg" → "1250.500"). */
export async function fetchStockItems(tally: TallyClient, company: string, sinceAlterId: number): Promise<StockItem[]> {
  const doc = await tally.export(requests.stockItems(company, sinceAlterId));
  return findAll(doc, "STOCKITEM")
    .map((s) => {
      const gst = (s["GSTDETAILS.LIST"] as XmlNode[] | XmlNode | undefined) ?? [];
      const details = Array.isArray(gst) ? gst : [gst];
      const closing = field(s, "CLOSINGBALANCE").replace(/,/g, "").match(/-?\d+(\.\d+)?/);
      return {
        guid: field(s, "GUID"),
        name: field(s, "NAME"),
        unit: field(s, "BASEUNITS"),
        closing_qty: closing ? closing[0] : "",
        hsn: text(details.at(-1)?.HSNCODE).replace(/\s/g, ""),
        alter_id: Number(field(s, "ALTERID")) || 0,
      };
    })
    .filter((s) => s.guid && s.name);
}

/**
 * Outstanding debtor bills. Tally signs debit balances negative in XML exports; a debtor's
 * receivable bill is a debit. Credit balances (advances, on-account) are not receivables and are skipped.
 */
export async function fetchBills(tally: TallyClient, company: string): Promise<Bill[]> {
  const doc = await tally.export(requests.bills(company));
  const bills: Bill[] = [];
  for (const b of findAll(doc, "BILL")) {
    const date = tallyDate(field(b, "BILLDATE"));
    const pending = field(b, "CLOSINGBALANCE");
    if (!date || toNumber(pending) >= 0) continue;
    bills.push({
      party: field(b, "PARENT"),
      name: field(b, "NAME"),
      date,
      due_date: dueDate(date, field(b, "BILLCREDITPERIOD")),
      amount: field(b, "OPENINGBALANCE") || pending,
      pending,
    });
  }
  return bills.filter((b) => b.party && b.name);
}

export function fetchReceipts(tally: TallyClient, company: string, sinceAlterId: number): Promise<Receipt[]> {
  return readPartyVouchers(tally, requests.receipts(company, sinceAlterId));
}

/** Credit notes against parties (TALLY-04). Same shape as receipts: the party's amount, signed away. */
export function fetchCreditNotes(tally: TallyClient, company: string, sinceAlterId: number): Promise<Receipt[]> {
  return readPartyVouchers(tally, requests.creditNotes(company, sinceAlterId));
}

async function readPartyVouchers(tally: TallyClient, request: string): Promise<Receipt[]> {
  const doc = await tally.export(request);
  return findAll(doc, "VOUCHER")
    .filter((v) => field(v, "ISOPTIONAL").toLowerCase() !== "yes")
    .map((v) => {
      const party = field(v, "PARTYLEDGERNAME");
      const entries = (v["ALLLEDGERENTRIES.LIST"] as XmlNode[] | undefined) ?? [];
      // The amount credited to the party ledger is what the customer paid (or was credited).
      const partyAmount = entries
        .filter((e) => text(e.LEDGERNAME) === party)
        .reduce((sum, e) => sum + Math.abs(toNumber(text(e.AMOUNT))), 0);
      return {
        guid: field(v, "GUID"),
        party,
        date: tallyDate(field(v, "DATE")) ?? "",
        number: field(v, "VOUCHERNUMBER"),
        narration: field(v, "NARRATION"),
        amount: String(partyAmount || Math.abs(toNumber(field(v, "AMOUNT")))),
        cancelled: field(v, "ISCANCELLED").toLowerCase() === "yes",
        alter_id: Number(field(v, "ALTERID")) || 0,
      };
    })
    .filter((r) => r.guid && r.party && r.date);
}
