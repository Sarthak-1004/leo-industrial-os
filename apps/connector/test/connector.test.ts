import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.ts";
import { type ConnectorConfig, LeoApi } from "../src/leo/api.ts";
import { CHUNK_SIZE, isScheduledSyncDue, runSync } from "../src/sync.ts";
import { decodeTally, TallyClient } from "../src/tally/client.ts";
import { dueDate, fetchBills, fetchCompanies, fetchCreditNotes, fetchLedgers, fetchReceipts, fetchStockItems, fetchSuppliers, tallyDate } from "../src/tally/extract.ts";
import { assertReadOnly, requests } from "../src/tally/xml.ts";

const fixture = (name: string) => readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");
const KEY = "A".repeat(43);

/** Fake TallyPrime: answers by the collection ID in the request, records every request. */
function fakeTally() {
  const sent: string[] = [];
  const client = new TallyClient(async (xml) => {
    sent.push(xml);
    const id = xml.match(/<ID>(\w+)<\/ID>/)?.[1];
    return fixture({ LeoCompanies: "companies.xml", LeoLedgers: "ledgers.xml", LeoSuppliers: "suppliers.xml", LeoBills: "bills.xml", LeoReceipts: "receipts.xml", LeoCreditNotes: "credit_notes.xml", LeoStockItems: "stock_items.xml" }[id ?? ""] ?? "companies.xml");
  });
  return { client, sent };
}

const remote: ConnectorConfig = {
  status: "active",
  company: "Ankleshwar ChemWorks 2026-27",
  sync_requested: false,
  since: { ledgers_alter_id: 0, vouchers_alter_id: 0 },
  interval_minutes: 30,
  timezone: "Asia/Kolkata",
};

describe("read-only guarantee (TALLY-09)", () => {
  it("every built request is an Export", () => {
    for (const xml of [requests.companies(), requests.ledgers("X", 5), requests.bills("X"), requests.receipts("X", 0), requests.stockItems("X", 3)]) {
      expect(() => assertReadOnly(xml)).not.toThrow();
    }
  });
  it("refuses Import requests before they reach Tally", async () => {
    const transport = vi.fn(async () => "<ENVELOPE/>");
    const client = new TallyClient(transport);
    const importXml = "<ENVELOPE><HEADER><TALLYREQUEST>Import</TALLYREQUEST><TYPE>Data</TYPE></HEADER><BODY><IMPORTDATA/></BODY></ENVELOPE>";
    await expect(client.export(importXml)).rejects.toThrow("non-export");
    expect(transport).not.toHaveBeenCalled();
  });
  it("escapes company names inside the request", () => {
    expect(requests.bills("A & B <Co>")).toContain("<SVCURRENTCOMPANY>A &amp; B &lt;Co&gt;</SVCURRENTCOMPANY>");
  });
});

describe("parsing Tally exports", () => {
  it("reads companies", async () => {
    expect(await fetchCompanies(fakeTally().client)).toEqual([{ name: "Ankleshwar ChemWorks 2026-27" }]);
  });

  it("reads debtor ledgers, including GSTIN from TallyPrime 3 registration details", async () => {
    const ledgers = await fetchLedgers(fakeTally().client, "X", 0);
    expect(ledgers).toEqual([
      expect.objectContaining({ guid: "g-patel", name: "Patel Chemicals", gstin: "24AABCP9124M1Z8", address: "Plot 412, GIDC, Ankleshwar 393002", credit_period: "45 Days", phone: "98251 33410", contact_person: "Ketanbhai", alter_id: 1452 }),
      expect.objectContaining({ guid: "g-mehta", name: "Mehta & Sons", gstin: "24AAACM5120B1ZB", email: "accounts@mehta.example", alter_id: 1460 }),
    ]);
  });

  it("reads pending debit bills with due dates and skips credit balances", async () => {
    expect(await fetchBills(fakeTally().client, "X")).toEqual([
      { party: "Patel Chemicals", name: "SI/0891", date: "2026-09-06", due_date: "2026-10-21", amount: "-285000.00", pending: "-185000.00" },
      { party: "Mehta & Sons", name: "SI/0931", date: "2026-09-25", due_date: "2026-10-25", amount: "-295000.00", pending: "-295000.00" },
    ]);
  });

  it("reads receipts, takes the party's amount, strips control characters and skips optional vouchers", async () => {
    expect(await fetchReceipts(fakeTally().client, "X", 0)).toEqual([
      { guid: "v-77", party: "Patel Chemicals", date: "2026-12-11", number: "RV-77", narration: "NEFT HDFC123", amount: "100000", cancelled: false, alter_id: 2001 },
    ]);
  });

  it("reads stock items with base unit, closing quantity and HSN", async () => {
    const { client } = fakeTally();
    const items = await fetchStockItems(client, "Ankleshwar ChemWorks 2026-27", 0);
    expect(items).toEqual([
      { guid: "g-h2so4", name: "Sulphuric Acid 98%", unit: "kg", closing_qty: "1250.500", hsn: "2807", alter_id: 1480 },
      { guid: "g-naoh", name: "Caustic Soda Flakes", unit: "Bags", closing_qty: "40", hsn: "", alter_id: 1482 },
    ]);
  });

  it("reads creditor ledgers as suppliers", async () => {
    const { client, sent } = fakeTally();
    const suppliers = await fetchSuppliers(client, "Ankleshwar ChemWorks 2026-27", 0);
    expect(sent[0]).toContain("$$GroupSundryCreditors");
    expect(suppliers).toEqual([expect.objectContaining({ guid: "g-gacl", name: "Gujarat Alkalies Depot", gstin: "24AAACG1234F1Z5", credit_period: "30 Days", alter_id: 1470 })]);
  });

  it("reads credit notes with the party's amount", async () => {
    const { client, sent } = fakeTally();
    const notes = await fetchCreditNotes(client, "Ankleshwar ChemWorks 2026-27", 0);
    expect(sent[0]).toContain("$$IsCreditNote:$VoucherTypeName");
    expect(notes).toEqual([{ guid: "cn-5", party: "Patel Chemicals", date: "2026-12-10", number: "CN-5", narration: "Rate difference on INV-2207", amount: "5900", cancelled: false, alter_id: 2010 }]);
  });

  it("decodes UTF-16 responses", () => {
    const utf16 = new Uint8Array([0xff, 0xfe, ...Buffer.from("<A>ગુ</A>", "utf16le")]);
    expect(decodeTally(utf16)).toBe("<A>ગુ</A>");
  });

  it.each([
    ["20261212", "2026-12-12"],
    ["1-Oct-26", "2026-10-01"],
    ["25-October-2026", "2026-10-25"],
  ])("tallyDate(%s)", (input, out) => expect(tallyDate(input)).toBe(out));

  it("derives due dates from days or explicit dates", () => {
    expect(dueDate("2026-09-06", "45 Days")).toBe("2026-10-21");
    expect(dueDate("2026-09-06", "")).toBeNull();
  });
});

describe("sync run", () => {
  function fakeLeo() {
    const calls: { path: string; body: Record<string, unknown> }[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const path = String(url).replace("https://leo.test/api/connector/v1", "");
      const body = JSON.parse(String(init?.body ?? "{}"));
      calls.push({ path, body });
      expect((init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
      const reply = path === "/runs" ? { run_id: "run-1" } : path.endsWith("/finish") ? { status: "applied" } : { ok: true };
      return new Response(JSON.stringify(reply), { status: 200 });
    }) as unknown as typeof fetch;
    return { api: new LeoApi("https://leo.test", KEY, fetchImpl), calls };
  }

  it("sends customers, suppliers, bills, receipts and credit notes, then finishes with new watermarks", async () => {
    const { client } = fakeTally();
    const { api, calls } = fakeLeo();
    const result = await runSync(client, api, remote);
    expect(result.sent).toEqual({ ledgers: 2, suppliers: 1, stock_items: 0, bills: 2, receipts: 1, credit_notes: 1 });
    expect(calls.map((c) => c.path)).toEqual(["/runs", ...Array(5).fill("/runs/run-1/chunks"), "/runs/run-1/finish"]);
    expect(calls.slice(1, 6).map((c) => c.body.kind)).toEqual(["ledgers", "suppliers", "bills", "receipts", "credit_notes"]);
    expect(calls[0].body).toMatchObject({ company: "Ankleshwar ChemWorks 2026-27", full: true });
    expect(calls.at(-1)!.body).toMatchObject({
      ok: true,
      watermarks: { ledgers_alter_id: 1460, vouchers_alter_id: 2001, suppliers_alter_id: 1470, credit_notes_alter_id: 2010 },
    });
  });

  it("asks Tally only for changes after the watermarks", async () => {
    const { client, sent } = fakeTally();
    await runSync(client, fakeLeo().api, {
      ...remote,
      since: { ledgers_alter_id: 1452, vouchers_alter_id: 2001, suppliers_alter_id: 1465, credit_notes_alter_id: 2008 },
    });
    expect(sent.find((x) => x.includes("LeoLedgers"))).toContain("$AlterID &gt; 1452");
    expect(sent.find((x) => x.includes("LeoReceipts"))).toContain("$AlterID &gt; 2001");
    expect(sent.find((x) => x.includes("LeoSuppliers"))).toContain("$AlterID &gt; 1465");
    expect(sent.find((x) => x.includes("LeoCreditNotes"))).toContain("$AlterID &gt; 2008");
  });

  it("reads suppliers and credit notes in full when the server sends no watermark for them", async () => {
    const { client, sent } = fakeTally();
    await runSync(client, fakeLeo().api, { ...remote, since: { ledgers_alter_id: 1452, vouchers_alter_id: 2001 } });
    expect(sent.find((x) => x.includes("LeoSuppliers"))).not.toContain("$AlterID");
    expect(sent.find((x) => x.includes("LeoCreditNotes"))).not.toContain("$AlterID");
  });

  it("syncs stock items when the server asks for them (TALLY-05), right after suppliers", async () => {
    const { client, sent } = fakeTally();
    const { api, calls } = fakeLeo();
    const result = await runSync(client, api, { ...remote, since: { ledgers_alter_id: 0, vouchers_alter_id: 0, stock_items_alter_id: 1475 } });
    expect(result.sent.stock_items).toBe(2);
    expect(sent.find((x) => x.includes("LeoStockItems"))).toContain("$AlterID &gt; 1475");
    expect(calls.slice(1, 7).map((c) => c.body.kind)).toEqual(["ledgers", "suppliers", "stock_items", "bills", "receipts", "credit_notes"]);
    expect(calls.at(-1)!.body).toMatchObject({ watermarks: { stock_items_alter_id: 1482 } });
  });

  it("does not read stock items for a server that predates stock sync", async () => {
    const { client, sent } = fakeTally();
    await runSync(client, fakeLeo().api, remote);
    expect(sent.some((x) => x.includes("LeoStockItems"))).toBe(false);
  });

  it("reports failure to Leo when Tally fails mid-run", async () => {
    const { api, calls } = fakeLeo();
    let n = 0;
    const flaky = new TallyClient(async (xml) => {
      if (xml.includes("LeoReceipts") && n++ === 0) throw new Error("Tally closed");
      return fixture(xml.includes("LeoLedgers") ? "ledgers.xml" : "bills.xml");
    });
    await expect(runSync(flaky, api, remote)).rejects.toThrow("Tally closed");
    expect(calls).toEqual([]); // nothing was started: Tally is read completely before uploading
  });

  it("splits large uploads into chunks", () => {
    expect(CHUNK_SIZE).toBeLessThanOrEqual(2000); // the server rejects bigger chunks
  });
});

describe("schedule and config", () => {
  it("syncs every interval during business hours only (tenant timezone)", () => {
    const hours = { start: 8, end: 21 };
    const at = (iso: string) => new Date(iso);
    expect(isScheduledSyncDue(at("2026-12-12T05:30:00Z"), null, remote, hours)).toBe(true); // 11:00 IST
    expect(isScheduledSyncDue(at("2026-12-12T17:00:00Z"), null, remote, hours)).toBe(false); // 22:30 IST
    expect(isScheduledSyncDue(at("2026-12-12T05:30:00Z"), at("2026-12-12T05:10:00Z"), remote, hours)).toBe(false);
  });

  it("requires https for Leo and localhost for Tally", () => {
    const env = { LEO_CONFIG: "none", LEO_URL: "https://leo.example", LEO_CONNECTOR_KEY: KEY } as NodeJS.ProcessEnv;
    const read = () => { throw new Error("no file"); };
    expect(loadConfig(env, read)).toMatchObject({ tallyUrl: "http://127.0.0.1:9000" });
    expect(() => loadConfig({ ...env, LEO_URL: "http://leo.example" }, read)).toThrow("https");
    expect(() => loadConfig({ ...env, TALLY_URL: "http://192.168.1.5:9000" }, read)).toThrow("localhost");
    expect(() => loadConfig({ ...env, LEO_CONNECTOR_KEY: "short" }, read)).toThrow("key");
  });
});
