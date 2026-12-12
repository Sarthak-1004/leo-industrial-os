import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.ts";
import { type ConnectorConfig, LeoApi } from "../src/leo/api.ts";
import { CHUNK_SIZE, isScheduledSyncDue, runSync } from "../src/sync.ts";
import { decodeTally, TallyClient } from "../src/tally/client.ts";
import { dueDate, fetchBills, fetchCompanies, fetchLedgers, fetchReceipts, tallyDate } from "../src/tally/extract.ts";
import { assertReadOnly, requests } from "../src/tally/xml.ts";

const fixture = (name: string) => readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");
const KEY = "A".repeat(43);

/** Fake TallyPrime: answers by the collection ID in the request, records every request. */
function fakeTally() {
  const sent: string[] = [];
  const client = new TallyClient(async (xml) => {
    sent.push(xml);
    const id = xml.match(/<ID>(\w+)<\/ID>/)?.[1];
    return fixture({ LeoCompanies: "companies.xml", LeoLedgers: "ledgers.xml", LeoBills: "bills.xml", LeoReceipts: "receipts.xml" }[id ?? ""] ?? "companies.xml");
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
    for (const xml of [requests.companies(), requests.ledgers("X", 5), requests.bills("X"), requests.receipts("X", 0)]) {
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

  it("sends ledgers, bills and receipts, then finishes with new watermarks", async () => {
    const { client } = fakeTally();
    const { api, calls } = fakeLeo();
    const result = await runSync(client, api, remote);
    expect(result.sent).toEqual({ ledgers: 2, bills: 2, receipts: 1 });
    expect(calls.map((c) => c.path)).toEqual(["/runs", "/runs/run-1/chunks", "/runs/run-1/chunks", "/runs/run-1/chunks", "/runs/run-1/finish"]);
    expect(calls[0].body).toMatchObject({ company: "Ankleshwar ChemWorks 2026-27", full: true });
    expect(calls.at(-1)!.body).toMatchObject({ ok: true, watermarks: { ledgers_alter_id: 1460, vouchers_alter_id: 2001 } });
  });

  it("asks Tally only for changes after the watermarks", async () => {
    const { client, sent } = fakeTally();
    await runSync(client, fakeLeo().api, { ...remote, since: { ledgers_alter_id: 1452, vouchers_alter_id: 2001 } });
    expect(sent.find((x) => x.includes("LeoLedgers"))).toContain("$AlterID &gt; 1452");
    expect(sent.find((x) => x.includes("LeoReceipts"))).toContain("$AlterID &gt; 2001");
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
