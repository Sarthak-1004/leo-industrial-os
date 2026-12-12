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
  const file = { LeoCompanies: "companies.xml", LeoLedgers: "ledgers.xml", LeoBills: "bills.xml", LeoReceipts: "receipts.xml" }[id];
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
    await rpcAs(db, OWNER, "approve_tally_mapping", { p_tenant: tenant, p_replace_manual: true });

    const rows = await selectAs<{ name: string; outstanding_paise: string }>(db, OWNER, "select name, outstanding_paise from customer_balances order by name");
    expect(rows.map((r) => [r.name, Number(r.outstanding_paise)])).toEqual([
      ["Mehta & Sons", 295_000_00],
      ["Patel Chemicals", 185_000_00],
    ]);
    const receipts = await selectAs<{ amount_paise: string; source: string }>(db, OWNER, "select amount_paise, source from receipts");
    expect(receipts.map((r) => [Number(r.amount_paise), r.source])).toEqual([[100_000_00, "tally"]]);

    // Next heartbeat carries the advanced watermarks, so the following run asks only for changes.
    remote = await api.heartbeat({ agent_version: "0.1.0", tally_reachable: true, companies });
    expect(remote.since).toEqual({ ledgers_alter_id: 1460, vouchers_alter_id: 2001 });
    expect(remote.sync_requested).toBe(false);
    const second = await runSync(tally, api, remote);
    expect(second.status).toBe("applied");
    expect(second.counts).toMatchObject({ bills_unchanged: 2 });
  });
});
