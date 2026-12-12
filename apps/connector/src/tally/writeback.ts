import { XMLParser } from "fast-xml-parser";
import { escape } from "./xml.ts";

/**
 * TALLY-10 write-back: receipts and sales orders that an owner or admin approved in Leo.
 *
 * Safety:
 * - Only "Import Data" of Vouchers is ever built here, and `assertVoucherImportOnly` checks every
 *   request again before it is sent: no masters (ledgers, stock items, companies), no deletes or
 *   cancellations, and every voucher must carry a Leo REMOTEID.
 * - REMOTEID "leo-<kind>-<id>" makes a repeated import alter the same voucher instead of creating
 *   a duplicate.
 * - Writing happens only if the company enabled it in Leo AND `"writeback": true` is set in the
 *   connector's own config on the Tally PC.
 */

export type WritebackItem =
  | { id: string; kind: "receipt"; remote_id: string; payload: ReceiptPayload }
  | { id: string; kind: "sales_order"; remote_id: string; payload: OrderPayload };

export type ReceiptPayload = {
  date: string; party: string; amount_paise: number; bank_ledger: string; mode: string | null; reference: string | null; narration: string | null;
};
export type OrderPayload = {
  date: string; number: string; party: string; sales_ledger: string; due_date: string | null; reference: string | null; total_paise: number;
  lines: { item: string; qty: number; unit: string; rate_paise: number; amount_paise: number }[];
};

const day = (iso: string) => iso.slice(0, 10).replace(/-/g, "");
const rupees = (paise: number) => (Math.round(Number(paise)) / 100).toFixed(2);
const tag = (name: string, value: string | null | undefined) => (value === null || value === undefined || value === "" ? "" : `<${name}>${escape(String(value))}</${name}>`);

function envelope(company: string, voucher: string): string {
  return [
    "<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>",
    "<REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES>",
    `<SVCURRENTCOMPANY>${escape(company)}</SVCURRENTCOMPANY>`,
    "</STATICVARIABLES></REQUESTDESC><REQUESTDATA><TALLYMESSAGE xmlns:UDF=\"TallyUDF\">",
    voucher,
    "</TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>",
  ].join("");
}

/** Receipt: party credited, bank/cash debited. */
export function receiptVoucher(company: string, remoteId: string, p: ReceiptPayload): string {
  const amount = rupees(p.amount_paise);
  return envelope(company, [
    `<VOUCHER REMOTEID="${escape(remoteId)}" VCHTYPE="Receipt">`,
    tag("DATE", day(p.date)), "<VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME>",
    tag("PARTYLEDGERNAME", p.party), tag("REFERENCE", p.reference), tag("NARRATION", p.narration),
    "<ALLLEDGERENTRIES.LIST>", tag("LEDGERNAME", p.party), "<ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>", `<AMOUNT>${amount}</AMOUNT>`, "</ALLLEDGERENTRIES.LIST>",
    "<ALLLEDGERENTRIES.LIST>", tag("LEDGERNAME", p.bank_ledger), "<ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>", `<AMOUNT>-${amount}</AMOUNT>`, "</ALLLEDGERENTRIES.LIST>",
    "</VOUCHER>",
  ].join(""));
}

/** Sales order at taxable value (GST is charged on the Tally invoice, not on the order). */
export function salesOrderVoucher(company: string, remoteId: string, p: OrderPayload): string {
  const lines = p.lines.map((l) => [
    "<ALLINVENTORYENTRIES.LIST>",
    tag("STOCKITEMNAME", l.item), "<ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>",
    `<RATE>${rupees(l.rate_paise)}/${escape(l.unit)}</RATE>`, `<AMOUNT>${rupees(l.amount_paise)}</AMOUNT>`,
    `<ACTUALQTY> ${l.qty} ${escape(l.unit)}</ACTUALQTY>`, `<BILLEDQTY> ${l.qty} ${escape(l.unit)}</BILLEDQTY>`,
    "<BATCHALLOCATIONS.LIST>", tag("ORDERNO", p.number), tag("ORDERDUEDATE", p.due_date ? day(p.due_date) : null),
    `<AMOUNT>${rupees(l.amount_paise)}</AMOUNT>`, `<ACTUALQTY> ${l.qty} ${escape(l.unit)}</ACTUALQTY>`, `<BILLEDQTY> ${l.qty} ${escape(l.unit)}</BILLEDQTY>`,
    "</BATCHALLOCATIONS.LIST>",
    "<ACCOUNTINGALLOCATIONS.LIST>", tag("LEDGERNAME", p.sales_ledger), "<ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>", `<AMOUNT>${rupees(l.amount_paise)}</AMOUNT>`, "</ACCOUNTINGALLOCATIONS.LIST>",
    "</ALLINVENTORYENTRIES.LIST>",
  ].join("")).join("");
  return envelope(company, [
    `<VOUCHER REMOTEID="${escape(remoteId)}" VCHTYPE="Sales Order" OBJVIEW="Invoice Voucher View">`,
    tag("DATE", day(p.date)), "<VOUCHERTYPENAME>Sales Order</VOUCHERTYPENAME>", tag("VOUCHERNUMBER", p.number),
    tag("REFERENCE", p.reference), tag("PARTYLEDGERNAME", p.party), "<PERSISTEDVIEW>Invoice Voucher View</PERSISTEDVIEW>",
    "<LEDGERENTRIES.LIST>", tag("LEDGERNAME", p.party), "<ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>", `<AMOUNT>-${rupees(p.total_paise)}</AMOUNT>`, "</LEDGERENTRIES.LIST>",
    lines,
    "</VOUCHER>",
  ].join(""));
}

export function voucherFor(company: string, item: WritebackItem): string {
  return item.kind === "receipt" ? receiptVoucher(company, item.remote_id, item.payload) : salesOrderVoucher(company, item.remote_id, item.payload);
}

/** The only kind of write the connector may send: voucher imports tagged by Leo. */
export function assertVoucherImportOnly(xml: string): void {
  const requests = [...xml.matchAll(/<TALLYREQUEST>\s*([^<]+?)\s*<\/TALLYREQUEST>/gi)].map((m) => m[1].toLowerCase());
  const reports = [...xml.matchAll(/<REPORTNAME>\s*([^<]+?)\s*<\/REPORTNAME>/gi)].map((m) => m[1].toLowerCase());
  const vouchers = [...xml.matchAll(/<VOUCHER\b([^>]*)>/gi)].map((m) => m[1]);
  const ok =
    requests.length === 1 && requests[0] === "import data" &&
    reports.length === 1 && reports[0] === "vouchers" &&
    vouchers.length === 1 && /REMOTEID="leo-(receipt|sales_order)-[0-9a-f-]{36}"/i.test(vouchers[0]) &&
    !/\bACTION\s*=/i.test(xml) &&
    !/<(LEDGER|STOCKITEM|GROUP|COMPANY|GODOWN|UNIT|VOUCHERTYPE|COSTCENTRE)\b/i.test(xml.replace(/<(LEDGERNAME|LEDGERENTRIES\.LIST|ALLLEDGERENTRIES\.LIST|STOCKITEMNAME|PARTYLEDGERNAME|VOUCHERTYPENAME)\b/gi, ""));
  if (!ok) throw new Error("Refusing to send this write request to Tally");
}

const parser = new XMLParser({ ignoreAttributes: true, parseTagValue: false, trimValues: true });

/** Tally's import answer: counts of created/altered/errors and any line error. */
export function parseImportResponse(text: string): { ok: boolean; voucherId: string | null; error: string | null } {
  const doc = parser.parse(text) as Record<string, unknown>;
  const find = (node: unknown, key: string): string | null => {
    if (!node || typeof node !== "object") return null;
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === key && (typeof v === "string" || typeof v === "number")) return String(v);
      const inner = find(v, key);
      if (inner !== null) return inner;
    }
    return null;
  };
  const created = Number(find(doc, "CREATED") ?? 0);
  const altered = Number(find(doc, "ALTERED") ?? 0);
  const errors = Number(find(doc, "ERRORS") ?? 0);
  const lineError = find(doc, "LINEERROR");
  if (errors > 0 || lineError || created + altered < 1) {
    return { ok: false, voucherId: null, error: lineError ?? (errors > 0 ? `Tally reported ${errors} error(s)` : "Tally did not create the voucher") };
  }
  return { ok: true, voucherId: find(doc, "LASTVCHID"), error: null };
}
