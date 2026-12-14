/**
 * TallyPrime XML request builders. Every request is an EXPORT: the connector never sends
 * Import/Execute requests, so it cannot change Tally data (TALLY-09). `assertReadOnly` is
 * enforced by the client on every request as a second guard.
 */

export const escape = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function assertReadOnly(xml: string): void {
  const requests = [...xml.matchAll(/<TALLYREQUEST>\s*([^<]+?)\s*<\/TALLYREQUEST>/gi)].map((m) => m[1].toLowerCase());
  if (requests.length !== 1 || requests[0] !== "export" || /<IMPORTDATA|<ACTION|TYPE>\s*Data\s*<\/TYPE>[\s\S]*TALLYREQUEST>\s*Import/i.test(xml)) {
    throw new Error("Refusing to send a non-export request to Tally");
  }
}

type CollectionRequest = {
  id: string;
  type: string;
  company?: string;
  fetch: string[];
  childOf?: string;
  filters?: Record<string, string>;
};

/** A TDL collection export. Filters are TDL formulae combined with AND. */
export function collectionRequest({ id, type, company, fetch, childOf, filters = {} }: CollectionRequest): string {
  const names = Object.keys(filters);
  return [
    "<ENVELOPE>",
    "<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE>",
    `<ID>${id}</ID></HEADER>`,
    "<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>",
    company ? `<SVCURRENTCOMPANY>${escape(company)}</SVCURRENTCOMPANY>` : "",
    "</STATICVARIABLES><TDL><TDLMESSAGE>",
    `<COLLECTION NAME="${id}" ISMODIFY="No"><TYPE>${type}</TYPE>`,
    childOf ? `<CHILDOF>${childOf}</CHILDOF><BELONGSTO>Yes</BELONGSTO>` : "",
    `<FETCH>${fetch.join(",")}</FETCH>`,
    names.length ? `<FILTERS>${names.join(",")}</FILTERS>` : "",
    "</COLLECTION>",
    ...names.map((n) => `<SYSTEM TYPE="Formulae" NAME="${n}">${escape(filters[n])}</SYSTEM>`),
    "</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>",
  ].join("");
}

export const requests = {
  companies: () => collectionRequest({ id: "LeoCompanies", type: "Company", fetch: ["NAME", "GUID", "STARTINGFROM", "ENDINGAT"] }),

  /** Ledgers under Sundry Debtors changed since `alterId` (TALLY-02, incremental by AlterID). */
  ledgers: (company: string, alterId: number) =>
    collectionRequest({
      id: "LeoLedgers",
      type: "Ledger",
      company,
      childOf: "$$GroupSundryDebtors",
      fetch: ["NAME", "GUID", "ALTERID", "PARTYGSTIN", "LEDGSTREGDETAILS.LIST", "ADDRESS.LIST", "LEDSTATENAME",
        "BILLCREDITPERIOD", "LEDGERPHONE", "LEDGERMOBILE", "EMAIL", "LEDGERCONTACT"],
      filters: alterId > 0 ? { LeoChanged: `$AlterID > ${Math.floor(alterId)}` } : {},
    }),

  /** Ledgers under Sundry Creditors changed since `alterId`: suppliers (TALLY-02). */
  suppliers: (company: string, alterId: number) =>
    collectionRequest({
      id: "LeoSuppliers",
      type: "Ledger",
      company,
      childOf: "$$GroupSundryCreditors",
      fetch: ["NAME", "GUID", "ALTERID", "PARTYGSTIN", "LEDGSTREGDETAILS.LIST", "ADDRESS.LIST", "LEDSTATENAME",
        "BILLCREDITPERIOD", "LEDGERPHONE", "LEDGERMOBILE", "EMAIL", "LEDGERCONTACT"],
      filters: alterId > 0 ? { LeoChanged: `$AlterID > ${Math.floor(alterId)}` } : {},
    }),

  /**
   * Stock items changed since `alterId` (TALLY-05): name, base unit and closing quantity.
   * HSN comes from the item's GST details (the last entry is the one in force).
   */
  stockItems: (company: string, alterId: number) =>
    collectionRequest({
      id: "LeoStockItems",
      type: "StockItem",
      company,
      fetch: ["NAME", "GUID", "ALTERID", "BASEUNITS", "CLOSINGBALANCE", "GSTDETAILS.LIST"],
      filters: alterId > 0 ? { LeoChanged: `$AlterID > ${Math.floor(alterId)}` } : {},
    }),

  /** Every pending bill of a debtor: always a full snapshot, so settled bills can be detected (TALLY-03). */
  bills: (company: string) =>
    collectionRequest({
      id: "LeoBills",
      type: "Bills",
      company,
      fetch: ["NAME", "PARENT", "BILLDATE", "BILLCREDITPERIOD", "OPENINGBALANCE", "CLOSINGBALANCE"],
      filters: {
        LeoDebtorBill: "$$IsLedOfGrp:$Parent:$$GroupSundryDebtors",
        LeoPending: "NOT $$IsEmpty:$ClosingBalance",
      },
    }),

  /** Receipt vouchers changed since `alterId` (TALLY-04). */
  receipts: (company: string, alterId: number) =>
    collectionRequest({
      id: "LeoReceipts",
      type: "Voucher",
      company,
      fetch: ["GUID", "ALTERID", "DATE", "VOUCHERNUMBER", "VOUCHERTYPENAME", "PARTYLEDGERNAME", "NARRATION",
        "ISCANCELLED", "ISOPTIONAL", "AMOUNT", "ALLLEDGERENTRIES.LIST"],
      filters: {
        LeoReceipt: "$$IsReceipt:$VoucherTypeName",
        ...(alterId > 0 ? { LeoChanged: `$AlterID > ${Math.floor(alterId)}` } : {}),
      },
    }),

  /** Credit note vouchers changed since `alterId` (TALLY-04). */
  creditNotes: (company: string, alterId: number) =>
    collectionRequest({
      id: "LeoCreditNotes",
      type: "Voucher",
      company,
      fetch: ["GUID", "ALTERID", "DATE", "VOUCHERNUMBER", "VOUCHERTYPENAME", "PARTYLEDGERNAME", "NARRATION",
        "ISCANCELLED", "ISOPTIONAL", "AMOUNT", "ALLLEDGERENTRIES.LIST"],
      filters: {
        LeoCreditNote: "$$IsCreditNote:$VoucherTypeName",
        ...(alterId > 0 ? { LeoChanged: `$AlterID > ${Math.floor(alterId)}` } : {}),
      },
    }),
};
