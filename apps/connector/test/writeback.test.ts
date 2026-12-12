import { describe, expect, it, vi } from "vitest";
import { LeoApi } from "../src/leo/api.ts";
import { TallyClient } from "../src/tally/client.ts";
import { assertVoucherImportOnly, parseImportResponse, receiptVoucher, salesOrderVoucher, type WritebackItem } from "../src/tally/writeback.ts";
import { assertReadOnly } from "../src/tally/xml.ts";
import { runWriteback } from "../src/writeback.ts";

const ID = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";
const receipt: WritebackItem = {
  id: "w1", kind: "receipt", remote_id: `leo-receipt-${ID}`,
  payload: { date: "2026-12-12", party: "Mehta & Sons <Bharuch>", amount_paise: 5_000_050, bank_ledger: "HDFC Bank", mode: "neft_rtgs", reference: "UTR991", narration: "Leo receipt UTR991" },
};
const order: WritebackItem = {
  id: "w2", kind: "sales_order", remote_id: `leo-sales_order-${ID}`,
  payload: { date: "2026-12-10", number: "SO/2026-27/0412", party: "Mehta Traders", sales_ledger: "Sales GST 18%", due_date: "2026-12-15", reference: "MIT/118", total_paise: 1_000_000,
    lines: [{ item: "Sulphuric Acid 98%", qty: 1000, unit: "kg", rate_paise: 1000, amount_paise: 1_000_000 }] },
};
const OK = "<RESPONSE><CREATED>1</CREATED><ALTERED>0</ALTERED><DELETED>0</DELETED><LASTVCHID>4471</LASTVCHID><ERRORS>0</ERRORS></RESPONSE>";

describe("write-back vouchers (TALLY-10)", () => {
  it("builds a balanced receipt with Leo's remote id and escaped names", () => {
    const xml = receiptVoucher("Ankleshwar ChemWorks", receipt.remote_id, receipt.kind === "receipt" ? receipt.payload : (null as never));
    expect(xml).toContain(`REMOTEID="leo-receipt-${ID}"`);
    expect(xml).toContain("<LEDGERNAME>Mehta &amp; Sons &lt;Bharuch&gt;</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>50000.50</AMOUNT>");
    expect(xml).toContain("<LEDGERNAME>HDFC Bank</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-50000.50</AMOUNT>");
    expect(xml).toContain("<DATE>20261212</DATE>");
    expect(() => assertVoucherImportOnly(xml)).not.toThrow();
  });

  it("builds a sales order with stock items, order number and due date", () => {
    const xml = salesOrderVoucher("X", order.remote_id, order.kind === "sales_order" ? order.payload : (null as never));
    expect(xml).toContain('VCHTYPE="Sales Order"');
    expect(xml).toContain("<STOCKITEMNAME>Sulphuric Acid 98%</STOCKITEMNAME>");
    expect(xml).toContain("<RATE>10.00/kg</RATE>");
    expect(xml).toContain("<ORDERNO>SO/2026-27/0412</ORDERNO><ORDERDUEDATE>20261215</ORDERDUEDATE>");
    expect(() => assertVoucherImportOnly(xml)).not.toThrow();
  });

  it("refuses anything but a tagged voucher import, and exports still refuse imports", () => {
    const good = receiptVoucher("X", receipt.remote_id, receipt.payload as never);
    const bad = [
      good.replace(`REMOTEID="leo-receipt-${ID}"`, 'REMOTEID="other-1"'),
      good.replace('VCHTYPE="Receipt"', 'VCHTYPE="Receipt" ACTION="Delete"'),
      good.replace("<REPORTNAME>Vouchers</REPORTNAME>", "<REPORTNAME>All Masters</REPORTNAME>"),
      good.replace("</VOUCHER>", '</VOUCHER><LEDGER NAME="New"><PARENT>Sundry Debtors</PARENT></LEDGER>'),
      good.replace("</VOUCHER>", `</VOUCHER><VOUCHER REMOTEID="leo-receipt-${ID}"></VOUCHER>`),
    ];
    for (const xml of bad) expect(() => assertVoucherImportOnly(xml)).toThrow("Refusing");
    expect(() => assertReadOnly(good)).toThrow("non-export");
  });

  it("reads Tally's import response", () => {
    expect(parseImportResponse(OK)).toEqual({ ok: true, voucherId: "4471", error: null });
    expect(parseImportResponse("<RESPONSE><CREATED>0</CREATED><ALTERED>0</ALTERED><ERRORS>1</ERRORS><LINEERROR>Ledger 'HDFC Bank' does not exist!</LINEERROR></RESPONSE>"))
      .toEqual({ ok: false, voucherId: null, error: "Ledger 'HDFC Bank' does not exist!" });
    expect(parseImportResponse("<RESPONSE><CREATED>0</CREATED><ALTERED>1</ALTERED><ERRORS>0</ERRORS></RESPONSE>").ok).toBe(true);
  });

  it("posts each claimed voucher and reports every result, even after a failure", async () => {
    const answers = ["<RESPONSE><ERRORS>1</ERRORS><LINEERROR>Stock item missing</LINEERROR></RESPONSE>", OK];
    const transport = vi.fn(async () => answers.shift()!);
    const posts: { path: string; body: Record<string, unknown> }[] = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      const path = url.replace(/^.*\/api\/connector\/v1/, "");
      const body = JSON.parse(String(init.body));
      posts.push({ path, body });
      return Response.json(path === "/writeback/claim" ? { items: [order, receipt] } : { ok: true });
    }) as unknown as typeof fetch;
    const result = await runWriteback(new TallyClient(transport), new LeoApi("https://leo.test", "A".repeat(43), fetchImpl), "Ankleshwar ChemWorks");
    expect(result).toEqual({ posted: 1, failed: 1 });
    expect(posts.slice(1).map((p) => [p.body.id, p.body.ok, p.body.voucher_number, p.body.error])).toEqual([
      ["w2", false, null, "Stock item missing"],
      ["w1", true, "4471", null],
    ]);
  });
});
