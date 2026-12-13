import { describe, expect, it } from "vitest";
import { parseCsv, toCsv } from "@/lib/csv";
import { mapHeaders, parseImportDate, validateImport } from "./receivables";

describe("parseCsv / toCsv", () => {
  it("handles quotes, embedded commas, CRLF and BOM", () => {
    expect(parseCsv('\uFEFFa,b\r\n"Patel, Chemicals","say ""hi"""\r\n\r\n')).toEqual([
      ["a", "b"],
      ["Patel, Chemicals", 'say "hi"'],
    ]);
  });
  it("neutralises spreadsheet formulas on export", () => {
    expect(toCsv([["=HYPERLINK(1)", "-5", 10]])).toBe("\uFEFF'=HYPERLINK(1),'-5,10\r\n");
  });
});

describe("parseImportDate", () => {
  it.each([
    ["16-12-2026", "2026-12-16"],
    ["16/12/26", "2026-12-16"],
    ["2026-12-16", "2026-12-16"],
    ["1-Oct-26", "2026-10-01"],
    ["01-October-2026", "2026-10-01"],
  ])("%s", (input, expected) => expect(parseImportDate(input)).toBe(expected));
  it("rejects impossible dates", () => {
    expect(parseImportDate("31-02-2026")).toBeNull();
    expect(parseImportDate("next week")).toBeNull();
  });
});

describe("validateImport", () => {
  const [header, ...rows] = parseCsv(
    [
      "Party Name,GSTIN,Mobile,Bill No,Bill Date,Due On,Pending Amount",
      "Patel Chemicals,24AABCP9124M1Z8,98251 33410,INV-1,06-09-2026,06-10-2026,\"2,85,000.00 Dr\"",
      "Mehta Traders,,,INV-2,28-09-2026,,140000",
      ",,,INV-3,28-09-2026,,100",
      "Bad GSTIN,24AAAAA0000A1Z1,,INV-4,32-09-2026,,-5",
      "Dup,,,INV-1,01-10-2026,,10",
    ].join("\n"),
  );

  it("maps Tally/Busy style headers", () => {
    expect(mapHeaders(header)).toMatchObject({ customer_name: 0, gstin: 1, phone: 2, invoice_ref: 3, invoice_date: 4, due_date: 5, amount: 6 });
  });

  it("accepts good rows and reports every problem by row", () => {
    const { valid, errors } = validateImport(rows, mapHeaders(header));
    expect(valid.map((v) => v.invoice_ref)).toEqual(["INV-1", "INV-2"]);
    expect(valid[0]).toMatchObject({ amount_paise: 285_000_00, phone: "919825133410", due_date: "2026-10-06" });
    expect(errors).toEqual([
      { row: 4, field: "customer_name", problem: "missing" },
      { row: 5, field: "gstin", problem: "invalid" },
      { row: 5, field: "invoice_date", problem: "invalid" },
      { row: 5, field: "amount", problem: "invalid" },
      { row: 6, field: "invoice_ref", problem: "duplicate" },
    ]);
  });
});

describe("validateImport with Dr/Cr balances", () => {
  const map = mapHeaders(["Party Name", "Bill No", "Bill Date", "Pending Amount"]);

  it("imports debit balances and rejects credit (advance) balances", () => {
    const { valid, errors } = validateImport(
      [
        ["Patel Chemicals", "INV-10", "01-10-2026", "1,250.00 Dr"],
        ["Mehta Traders", "INV-11", "01-10-2026", "5,000.00 Cr"],
        ["Shah Dyes", "INV-12", "01-10-2026", "750 cr."],
        ["Desai Agro", "INV-13", "01-10-2026", "₹ 2,000"],
      ],
      map,
    );
    expect(valid.map((v) => [v.invoice_ref, v.amount_paise])).toEqual([["INV-10", 1_250_00], ["INV-13", 2_000_00]]);
    expect(errors).toEqual([
      { row: 3, field: "amount", problem: "invalid" },
      { row: 4, field: "amount", problem: "invalid" },
    ]);
  });
});
