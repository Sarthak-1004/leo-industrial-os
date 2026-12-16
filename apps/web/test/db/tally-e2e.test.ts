import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { LeoApi } from "../../../connector/src/leo/api.ts";
import { runSync } from "../../../connector/src/sync.ts";
import { TallyClient } from "../../../connector/src/tally/client.ts";
import { fetchCompanies } from "../../../connector/src/tally/extract.ts";
import { createTestDb, createUser, rpcAs, selectAs, type TestDb } from "./harness";

/**
 * End to end without a network: fixture Tally XML → real connector code → the same database
 * calls the /api/connector/v1 routes make → real migrations in PGlite → balances in Leo.
 */
const OWNER = "00000000-0000-0000-0000-00000000000a";
const fixtures = join(__dirname, "../../../connector/test/fixtures");
const tally = new TallyClient(async (xml) => {
  const id = xml.match(/<ID>(\w+)<\/ID>/)?.[1] ?? "";
  const file = {
    LeoCompanies: "companies.xml", LeoLedgers: "ledgers.xml", LeoSuppliers: "suppliers.xml", LeoBills: "bills.xml",
    LeoReceipts: "receipts.xml", LeoCreditNotes: "credit_notes.xml", LeoStockItems: "stock_items.xml",
  }[id];
  return readFileSync(join(fixtures, file ?? "companies.xml"), "utf8");
});

let db: TestDb;
let tenant: string;
let key: string;

/** Stand-in for the Next.js routes: same argument mapping, called as anon. */
function apiOverDb(): LeoApi {
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url).split("/api/connector/v1")[1];
    const body = JSON.parse(String(init?.body ?? "{}"));
    const bearer = (init?.headers as Record<string, string>).Authorization.replace("Bearer ", "");
    const call = (fn: string, args: Record<string, unknown>) => rpcAs(db, null, fn, { p_key: bearer, ...args });
    let data: unknown;
    if (path === "/heartbeat") data = await call("connector_heartbeat", { p_info: JSON.stringify(body) });
    else if (path === "/runs") data = { run_id: await call("connector_start_run", { p_run_key: body.run_key, p_company: body.company, p_full: body.full }) };
    else if (path.endsWith("/chunks")) {
      await call("connector_put_chunk", { p_run: path.split("/")[2], p_kind: body.kind, p_chunk_no: body.chunk_no, p_items: JSON.stringify(body.items) });
      data = { ok: true };
    } else data = await call("connector_finish_run", { p_run: path.split("/")[2], p_ok: body.ok, p_error: body.error, p_watermarks: JSON.stringify(body.watermarks) });
    return new Response(JSON.stringify(data), { status: 200 });
  }) as typeof fetch;
  return new LeoApi("https://leo.test", key, fetchImpl);
}

beforeEach(async () => {
  db = await createTestDb();
  await createUser(db, OWNER, "919825041820");
  tenant = await rpcAs<string>(db, OWNER, "create_tenant", { p_name: "Ankleshwar ChemWorks" });
  key = randomBytes(32).toString("base64url");
  await rpcAs(db, OWNER, "create_tally_connector", { p_tenant: tenant, p_key_hash: createHash("sha256").update(key).digest("hex"), p_key_hint: key.slice(0, 6) });
}, 30_000);

describe("connector → Leo end to end", () => {
  it("pairs, previews, approves and lands Tally's outstanding in Leo", async () => {
    const api = apiOverDb();
    const companies = await fetchCompanies(tally);
    let remote = await api.heartbeat({ agent_version: "0.1.0", tally_reachable: true, companies });
    expect(remote.status).toBe("awaiting_mapping");

    await rpcAs(db, OWNER, "select_tally_company", { p_tenant: tenant, p_company: companies[0].name });
    remote = await api.heartbeat({ agent_version: "0.1.0", tally_reachable: true, companies });
    expect(remote).toMatchObject({ company: companies[0].name, sync_requested: true });

    const first = await runSync(tally, api, remote);
    expect(first.status).toBe("staged");

    // TALLY-05 preview: both stock items are new; "kg" is one of the company's units, "Bags" is not.
    const preview = await rpcAs<{ name: string; match: string }[]>(db, OWNER, "tally_item_preview", { p_tenant: tenant });
    expect(preview.map((i) => [i.name, i.match])).toEqual([["Caustic Soda Flakes", "new"], ["Sulphuric Acid 98%", "new"]]);
    const units = await rpcAs<{ tally_unit: string; unit: string | null; mapped: boolean }[]>(db, OWNER, "tally_units", { p_tenant: tenant });
    expect(units.map((u) => [u.tally_unit, u.unit, u.mapped])).toEqual([["Bags", null, false], ["kg", "kg", true]]);
    await rpcAs(db, OWNER, "set_tally_import_stock", { p_tenant: tenant, p_on: true });
    await rpcAs(db, OWNER, "approve_tally_mapping", { p_tenant: tenant, p_replace_manual: true });

    // The item with a mapped unit came in with its HSN and Tally's closing stock as opening stock;
    // the one in an unmapped unit waits.
    const items = await selectAs<{ name: string; unit: string; hsn: string; tally_name: string; on_hand: string }>(db, OWNER,
      "select i.name, i.unit, i.hsn, i.tally_name, s.on_hand from items i join item_stock s on s.item_id = i.id order by i.name");
    expect(items.map((i) => [i.name, i.unit, i.hsn, Number(i.on_hand)])).toEqual([["Sulphuric Acid 98%", "kg", "2807", 1250.5]]);
    const [run] = await selectAs<{ counts: Record<string, number>; errors: { error: string }[] }>(db, OWNER,
      "select counts, errors from sync_runs where status = 'applied'");
    expect(run.counts).toMatchObject({ stock_items_created: 1, stock_items_failed: 1 });
    expect(run.errors.map((e) => e.error)).toEqual(['unit "Bags" is not mapped']);

    const rows = await selectAs<{ name: string; outstanding_paise: string }>(db, OWNER, "select name, outstanding_paise from customer_balances order by name");
    expect(rows.map((r) => [r.name, Number(r.outstanding_paise)])).toEqual([
      ["Mehta & Sons", 295_000_00],
      ["Patel Chemicals", 185_000_00],
    ]);
    const receipts = await selectAs<{ amount_paise: string; source: string }>(db, OWNER, "select amount_paise, source from receipts");
    expect(receipts.map((r) => [Number(r.amount_paise), r.source])).toEqual([[100_000_00, "tally"]]);

    // Sundry Creditors became suppliers (TALLY-02).
    const suppliers = await selectAs<{ name: string; gstin: string; phone: string; payment_terms_days: number; tally_guid: string }>(
      db, OWNER, "select name, gstin, phone, payment_terms_days, tally_guid from suppliers");
    expect(suppliers).toEqual([{ name: "Gujarat Alkalies Depot", gstin: "24AAACG1234F1Z5", phone: "919825011223", payment_terms_days: 30, tally_guid: "g-gacl" }]);

    // Credit notes are recorded for the customer, but do not change the balance: Tally's pending
    // amount on the bill already includes them (TALLY-04).
    const notes = await selectAs<{ number: string; amount_paise: string; name: string }>(db, OWNER,
      "select n.number, n.amount_paise, c.name from credit_notes n join customers c on c.id = n.customer_id");
    expect(notes.map((n) => [n.number, Number(n.amount_paise), n.name])).toEqual([["CN-5", 5_900_00, "Patel Chemicals"]]);

    // Next heartbeat carries the advanced watermarks, so the following run asks only for changes.
    remote = await api.heartbeat({ agent_version: "0.1.0", tally_reachable: true, companies });
    // The stock watermark stays put while an item failed, so it is read again once its unit is mapped.
    expect(remote.since).toEqual({
      ledgers_alter_id: 1460, vouchers_alter_id: 2001, suppliers_alter_id: 1470, credit_notes_alter_id: 2010, stock_items_alter_id: 0,
    });
    expect(remote.sync_requested).toBe(false);
    const second = await runSync(tally, api, remote);
    expect(second.status).toBe("applied");
    expect(second.counts).toMatchObject({ bills_unchanged: 2 });
    // Re-sent suppliers and credit notes change nothing (the fixture ignores the watermark).
    expect(second.counts).toMatchObject({ suppliers_unchanged: 1, credit_notes_unchanged: 1 });
    expect(await selectAs(db, OWNER, "select id from suppliers")).toHaveLength(1);
    expect(second.counts).toMatchObject({ stock_items_failed: 1 });

    // Mapping the unit lets the waiting item in on the next sync; existing stock is not added twice.
    await rpcAs(db, OWNER, "save_tally_unit_map", { p_tenant: tenant, p: JSON.stringify({ Bags: "bag" }) });
    const third = await runSync(tally, api, await api.heartbeat({ agent_version: "0.4.0", tally_reachable: true, companies }));
    expect(third.counts).toMatchObject({ stock_items_created: 1, stock_items_unchanged: 1 });
    const stock = await selectAs<{ name: string; on_hand: string }>(db, OWNER, "select name, on_hand from item_stock order by name");
    expect(stock.map((i) => [i.name, Number(i.on_hand)])).toEqual([["Caustic Soda Flakes", 40], ["Sulphuric Acid 98%", 1250.5]]);
    remote = await api.heartbeat({ agent_version: "0.4.0", tally_reachable: true, companies });
    expect(remote.since.stock_items_alter_id).toBe(1482);
  });

  it("matches a supplier already in Leo by GSTIN instead of creating a second one", async () => {
    const existing = await rpcAs<string>(db, OWNER, "save_supplier", {
      p_tenant: tenant, p_supplier: null, p: JSON.stringify({ name: "GACL Dahej", gstin: "24AAACG1234F1Z5", is_job_worker: true }),
    });
    const api = apiOverDb();
    const companies = await fetchCompanies(tally);
    await api.heartbeat({ agent_version: "0.3.0", tally_reachable: true, companies });
    await rpcAs(db, OWNER, "select_tally_company", { p_tenant: tenant, p_company: companies[0].name });
    await runSync(tally, api, await api.heartbeat({ agent_version: "0.3.0", tally_reachable: true, companies }));
    await rpcAs(db, OWNER, "approve_tally_mapping", { p_tenant: tenant, p_replace_manual: true });

    const rows = await selectAs<{ id: string; name: string; is_job_worker: boolean }>(db, OWNER, "select id, name, is_job_worker from suppliers");
    // Tally's name wins; Leo's own job-worker flag is kept.
    expect(rows).toEqual([{ id: existing, name: "Gujarat Alkalies Depot", is_job_worker: true }]);
  });
});
