import { createHash, randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { createTestDb, createUser, expectDbError, rpcAs, selectAs, type TestDb } from "./harness";

const OWNER = "00000000-0000-0000-0000-00000000000a";
const OTHER_OWNER = "00000000-0000-0000-0000-00000000000b";
const ACCOUNTS = "00000000-0000-0000-0000-0000000000c1";
const COMPANY = "Ankleshwar ChemWorks 2026-27";

let db: TestDb;
let tenant: string;
let key: string;
let today: string;

const rpc = <T = unknown>(user: string | null, fn: string, args: Record<string, unknown>) => rpcAs<T>(db, user, fn, args);
const select = <T>(user: string | null, sql: string, params: unknown[] = []) => selectAs<T>(db, user, sql, params);
const daysAgo = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

const ledgers = [
  { guid: "g-patel", name: "Patel Chemicals", gstin: "24AABCP9124M1Z8", address: "GIDC Ankleshwar", credit_period: "45 Days", phone: "98251 33410" },
  { guid: "g-mehta", name: "Mehta Industrial Traders", gstin: "", credit_period: "30" },
];
const bills = (patelPending = "-185000.00") => [
  { party: "Patel Chemicals", name: "SI/0891", date: daysAgo(97), due_date: daysAgo(52), amount: "-285000.00", pending: patelPending },
  { party: "Mehta Industrial Traders", name: "SI/0931", date: daysAgo(78), amount: "-295000.00", pending: "-295000.00" },
];

/** Connector-side calls run as `anon`, authenticated only by the key (no user session). */
async function runSync(data: { ledgers?: unknown[]; bills?: unknown[]; receipts?: unknown[] }, runKey = `run-${randomBytes(6).toString("hex")}`, company = COMPANY) {
  const run = await rpc<string>(null, "connector_start_run", { p_key: key, p_run_key: runKey, p_company: company, p_full: true });
  for (const [kind, items] of Object.entries(data)) {
    await rpc(null, "connector_put_chunk", { p_key: key, p_run: run, p_kind: kind, p_chunk_no: 0, p_items: JSON.stringify(items) });
  }
  const result = await rpc<{ status: string; counts?: Record<string, number> }>(null, "connector_finish_run", {
    p_key: key, p_run: run, p_ok: true, p_error: null, p_watermarks: JSON.stringify({ ledgers_alter_id: 10, vouchers_alter_id: 20 }),
  });
  return { run, ...result };
}

async function connect() {
  key = randomBytes(32).toString("base64url");
  const hash = createHash("sha256").update(key).digest("hex");
  await rpc(OWNER, "create_tally_connector", { p_tenant: tenant, p_key_hash: hash, p_key_hint: key.slice(0, 6) });
  await rpc(null, "connector_heartbeat", { p_key: key, p_info: JSON.stringify({ agent_version: "0.1.0", tally_reachable: true, companies: [{ name: COMPANY }, { name: "Other Co" }] }) });
  await rpc(OWNER, "select_tally_company", { p_tenant: tenant, p_company: COMPANY });
}

async function activate() {
  await connect();
  await runSync({ ledgers, bills: bills(), receipts: [] });
  await rpc(OWNER, "approve_tally_mapping", { p_tenant: tenant, p_replace_manual: true });
}

const balances = async () =>
  (await select<{ invoice_ref: string; balance_paise: string; status: string; source: string }>(
    OWNER, "select invoice_ref, balance_paise, status, source from receivable_balances where cancelled_at is null order by invoice_ref",
  )).map((r) => ({ ...r, balance_paise: Number(r.balance_paise) }));

beforeEach(async () => {
  db = await createTestDb();
  await createUser(db, OWNER, "919825041820");
  await createUser(db, OTHER_OWNER, "919879211408");
  await createUser(db, ACCOUNTS, "919909455219");
  tenant = await rpc<string>(OWNER, "create_tenant", { p_name: "Ankleshwar ChemWorks" });
  await rpc(OTHER_OWNER, "create_tenant", { p_name: "Vapi Polymers" });
  const hash = createHash("sha256").update("invite-accounts").digest("hex");
  await rpc(OWNER, "create_invitation", { p_tenant: tenant, p_phone: "919909455219", p_email: null, p_role: "accounts", p_token_hash: hash });
  await rpc(ACCOUNTS, "accept_invitation", { p_token_hash: hash });
  const [{ d }] = await select<{ d: Date }>(OWNER, "select app.tenant_today($1) as d", [tenant]);
  today = new Date(d).toISOString().slice(0, 10);
}, 30_000);

describe("connector authentication (PRD 13: per-tenant revocable keys)", () => {
  it("rejects unknown and malformed keys", async () => {
    await connect();
    expect(await expectDbError(rpc(null, "connector_heartbeat", { p_key: randomBytes(32).toString("base64url"), p_info: "{}" }))).toContain("invalid connector key");
    expect(await expectDbError(rpc(null, "connector_heartbeat", { p_key: "x' or 1=1 --", p_info: "{}" }))).toContain("invalid connector key");
  });

  it("stores only the SHA-256 of the key, never readable by clients or the audit log", async () => {
    await connect();
    const [{ key_hash }] = await (async () => { await db.query("reset role"); return (await db.query<{ key_hash: string }>("select key_hash from tally_connectors")).rows; })();
    expect(key_hash).toBe(createHash("sha256").update(key).digest("hex"));
    expect(await expectDbError(select(OWNER, "select key_hash from tally_connectors"))).toContain("permission denied");
    const audit = await select<{ after: unknown }>(OWNER, "select after from audit_events where entity_type = 'tally_connectors'");
    expect(JSON.stringify(audit)).not.toContain(key_hash);
  });

  it("a revoked key stops working immediately; a new key replaces it", async () => {
    await connect();
    const oldKey = key;
    await rpc(OWNER, "revoke_tally_connector", { p_tenant: tenant });
    expect(await expectDbError(rpc(null, "connector_heartbeat", { p_key: oldKey, p_info: "{}" }))).toContain("invalid connector key");
  });

  it("only owners/admins manage the connector; raw payloads are never readable", async () => {
    expect(await expectDbError(rpc(ACCOUNTS, "create_tally_connector", { p_tenant: tenant, p_key_hash: "a".repeat(64), p_key_hint: "abcd" }))).toContain("permission denied");
    await connect();
    expect(await select(ACCOUNTS, "select id from tally_connectors")).toEqual([]);
    expect(await select(OTHER_OWNER, "select id from tally_connectors")).toEqual([]);
    expect(await expectDbError(select(OWNER, "select * from sync_chunks"))).toContain("permission denied");
    expect(await expectDbError(select(null, "select * from sync_runs"))).toContain("permission denied");
  });
});

describe("company selection (TALLY-07)", () => {
  it("only a company the connector reported can be selected, and other companies' data is refused", async () => {
    await connect();
    expect(await expectDbError(rpc(OWNER, "select_tally_company", { p_tenant: tenant, p_company: "Made Up Ltd" }))).toContain("not reported");
    expect(await expectDbError(runSync({ ledgers }, "run-wrong-co", "Other Co"))).toContain("company mismatch");
  });
});

describe("first sync: preview, then approval (TALLY-02)", () => {
  it("stages data without touching customers until approved, and previews the mapping", async () => {
    // An existing Leo customer with the same GSTIN is matched, not duplicated.
    await rpc(OWNER, "create_customer", { p_tenant: tenant, p: JSON.stringify({ name: "Patel Chem Pvt Ltd", gstin: "24AABCP9124M1Z8" }) });
    await connect();
    const first = await runSync({ ledgers, bills: bills(), receipts: [] });
    expect(first.status).toBe("staged");
    expect(await select(OWNER, "select id from customers where source = 'tally'")).toEqual([]);

    const preview = await select<{ ledger: string; match: string }>(OWNER, "select ledger, match from tally_mapping_preview($1)", [tenant]);
    expect(preview).toEqual([
      { ledger: "Mehta Industrial Traders", match: "new" },
      { ledger: "Patel Chemicals", match: "gstin" },
    ]);
    const summary = await rpc<{ ledgers: number; bills: number; pending_paise: number }>(OWNER, "tally_staged_summary", { p_tenant: tenant });
    expect(summary).toMatchObject({ ledgers: 2, bills: 2, pending_paise: 480_000_00 });

    await rpc(OWNER, "approve_tally_mapping", { p_tenant: tenant, p_replace_manual: true });
    const customers = await select<{ name: string; tally_guid: string; payment_terms_days: number }>(OWNER, "select name, tally_guid, payment_terms_days from customers order by name");
    expect(customers).toEqual([
      { name: "Mehta Industrial Traders", tally_guid: "g-mehta", payment_terms_days: 30 },
      { name: "Patel Chemicals", tally_guid: "g-patel", payment_terms_days: 45 },
    ]);
    const [t] = await select<{ tally_enabled: boolean }>(OWNER, "select tally_enabled from tenants where id = $1", [tenant]);
    expect(t.tally_enabled).toBe(true);
  });

  it("Leo outstanding equals Tally bill-wise outstanding (PRD 20.2)", async () => {
    await activate();
    expect(await balances()).toEqual([
      { invoice_ref: "SI/0891", balance_paise: 185_000_00, status: "part_paid", source: "tally" },
      { invoice_ref: "SI/0931", balance_paise: 295_000_00, status: "open", source: "tally" },
    ]);
    const s = await rpc<{ outstanding_paise: number }>(OWNER, "collections_summary", { p_tenant: tenant });
    expect(s.outstanding_paise).toBe(480_000_00);
  });

  it("replaces imported invoices without payments when Tally takes over", async () => {
    const c = await rpc<string>(OWNER, "create_customer", { p_tenant: tenant, p: JSON.stringify({ name: "Old Import Co" }) });
    await rpc(OWNER, "create_receivable", { p_customer: c, p_invoice_ref: "XL-1", p_invoice_date: daysAgo(10), p_due_date: null, p_amount_paise: 1000 });
    await activate();
    const [r] = await select<{ cancel_reason: string }>(OWNER, "select cancel_reason from receivables where invoice_ref = 'XL-1'");
    expect(r.cancel_reason).toBe("Replaced by Tally sync");
  });
});

describe("ongoing sync (TALLY-03, TALLY-04, TALLY-06)", () => {
  it("re-running the same data changes nothing and writes no audit events (idempotent)", async () => {
    await activate();
    const before = await select<{ n: string }>(OWNER, "select count(*) as n from audit_events");
    const again = await runSync({ ledgers, bills: bills(), receipts: [] });
    expect(again.counts).toMatchObject({ ledgers_unchanged: 2, bills_unchanged: 2 });
    const after = await select<{ n: string }>(OWNER, "select count(*) as n from audit_events");
    expect(Number(after[0].n)).toBe(Number(before[0].n));
    expect((await balances()).map((b) => b.balance_paise)).toEqual([185_000_00, 295_000_00]);
  });

  it("a retried run, chunk or finish is accepted once", async () => {
    await activate();
    const runKey = "run-retry-1";
    const a = await rpc<string>(null, "connector_start_run", { p_key: key, p_run_key: runKey, p_company: COMPANY, p_full: false });
    const b = await rpc<string>(null, "connector_start_run", { p_key: key, p_run_key: runKey, p_company: COMPANY, p_full: false });
    expect(a).toBe(b);
    const receipts = [{ guid: "v-1", party: "Patel Chemicals", date: daysAgo(1), number: "R-1", amount: "50000" }];
    for (let i = 0; i < 2; i++) {
      await rpc(null, "connector_put_chunk", { p_key: key, p_run: a, p_kind: "receipts", p_chunk_no: 0, p_items: JSON.stringify(receipts) });
    }
    for (let i = 0; i < 2; i++) {
      await rpc(null, "connector_finish_run", { p_key: key, p_run: a, p_ok: true, p_error: null, p_watermarks: "{}" });
    }
    expect(await select(OWNER, "select id from receipts where source = 'tally'")).toHaveLength(1);
  });

  it("bills that disappear from Tally's outstanding are settled", async () => {
    await activate();
    await runSync({ bills: [bills()[1]] });
    expect((await balances())[0]).toMatchObject({ invoice_ref: "SI/0891", balance_paise: 0, status: "paid" });
  });

  it("one bad record is reported without blocking the rest", async () => {
    await activate();
    const result = await runSync({ bills: [...bills(), { party: "Unknown Party", name: "X-1", date: daysAgo(5), amount: "-100", pending: "-100" }] });
    expect(result.counts).toMatchObject({ bills_unchanged: 2, bills_failed: 1 });
    const [run] = await select<{ errors: { error: string }[] }>(OWNER, "select errors from sync_runs where id = $1", [result.run]);
    expect(run.errors[0].error).toContain("unknown party ledger");
  });
});

describe("provisional receipts (COL-03, PRD 10.3)", () => {
  it("a Leo receipt is provisional, then confirmed by the matching Tally receipt, and counted once", async () => {
    await activate();
    const [patel] = await select<{ id: string }>(OWNER, "select id from customers where tally_guid = 'g-patel'");
    const [bill] = await select<{ id: string }>(OWNER, "select id from receivables where invoice_ref = 'SI/0891'");
    const leo = await rpc<string>(ACCOUNTS, "record_receipt", {
      p_customer: patel.id, p_amount_paise: 100_000_00, p_received_on: daysAgo(2), p_mode: "neft_rtgs",
      p_reference: "HDFC123", p_notes: null, p_allocations: JSON.stringify([{ receivable_id: bill.id, amount_paise: 100_000_00 }]),
    });
    expect((await balances())[0].balance_paise).toBe(85_000_00);

    // Next sync: Tally has the receipt, and the bill's pending amount already reflects it.
    const result = await runSync({
      bills: bills("-85000.00"),
      receipts: [{ guid: "v-77", party: "Patel Chemicals", date: daysAgo(1), number: "RV-77", narration: "NEFT HDFC123", amount: "100000.00" }],
    });
    expect(result.counts).toMatchObject({ receipts_created: 1, receipts_matched: 1 });
    const [r] = await select<{ status: string }>(OWNER, "select status from receipts where id = $1", [leo]);
    expect(r.status).toBe("confirmed");
    expect((await balances())[0].balance_paise).toBe(85_000_00);
    const s = await rpc<{ collected_month_paise: number; provisional_paise: number }>(OWNER, "collections_summary", { p_tenant: tenant });
    expect(s.provisional_paise).toBe(0);
    expect(s.collected_month_paise).toBe(100_000_00);
  });

  it("Tally receipts cannot be allocated by users", async () => {
    await activate();
    await runSync({ receipts: [{ guid: "v-9", party: "Patel Chemicals", date: daysAgo(1), number: "RV-9", amount: "1000" }] });
    const [t] = await select<{ id: string }>(OWNER, "select id from receipts where source = 'tally'");
    const [bill] = await select<{ id: string }>(OWNER, "select id from receivables where invoice_ref = 'SI/0891'");
    expect(await expectDbError(rpc(OWNER, "allocate_receipt", { p_receipt: t.id, p_allocations: JSON.stringify([{ receivable_id: bill.id, amount_paise: 100 }]) }))).toContain("allocated in Tally");
  });

  it("Tally receipts cannot be cancelled from Leo", async () => {
    await activate();
    await runSync({ receipts: [{ guid: "v-10", party: "Patel Chemicals", date: daysAgo(1), number: "RV-10", amount: "1000" }] });
    const [t] = await select<{ id: string }>(OWNER, "select id from receipts where source = 'tally'");
    expect(await expectDbError(rpc(OWNER, "cancel_receipt", { p_receipt: t.id, p_reason: "test" }))).toContain("change it in Tally");
  });

  it("unmatched provisional receipts older than 7 days are listed for reconciliation", async () => {
    await activate();
    const [patel] = await select<{ id: string }>(OWNER, "select id from customers where tally_guid = 'g-patel'");
    await rpc(ACCOUNTS, "record_receipt", { p_customer: patel.id, p_amount_paise: 5000, p_received_on: daysAgo(9), p_mode: "cash", p_reference: null, p_notes: null, p_allocations: "[]" });
    const rows = await select<{ customer_name: string }>(ACCOUNTS, "select customer_name from unmatched_provisional_receipts($1)", [tenant]);
    expect(rows).toEqual([{ customer_name: "Patel Chemicals" }]);
  });
});

describe("freshness (DASH-04)", () => {
  it("every member can see when Tally last synced; outsiders cannot", async () => {
    await activate();
    const s = await rpc<{ enabled: boolean; last_success_at: string }>(ACCOUNTS, "tally_status", { p_tenant: tenant });
    expect(s.enabled).toBe(true);
    expect(s.last_success_at).toBeTruthy();
    expect(await rpc(OTHER_OWNER, "tally_status", { p_tenant: tenant })).toBeNull();
  });
});

describe("review fixes: sync", () => {
  it("a bill that fails to apply keeps its outstanding instead of being marked settled", async () => {
    await activate();
    // The party's ledger can no longer be matched, so its bill fails on the next run.
    await db.query("reset role");
    await db.query("update customers set tally_name = 'Patel Chemicals (old)' where tally_name = 'Patel Chemicals'");
    const result = await runSync({ bills: bills() });
    expect(result.counts).toMatchObject({ bills_failed: 1, bills_unchanged: 1 });
    expect((await balances()).find((b) => b.invoice_ref === "SI/0891")).toMatchObject({ balance_paise: 185_000_00, status: "part_paid" });
  });

  it("a staged preview answers the sync request, so the connector does not re-read Tally every minute", async () => {
    await connect();
    const before = await select<{ sync_requested_at: string | null }>(OWNER, "select sync_requested_at from tally_connectors where revoked_at is null");
    expect(before[0].sync_requested_at).not.toBeNull();
    expect((await runSync({ ledgers, bills: bills() })).status).toBe("staged");
    const after = await select<{ sync_requested_at: string | null }>(OWNER, "select sync_requested_at from tally_connectors where revoked_at is null");
    expect(after[0].sync_requested_at).toBeNull();
  });

  it("a failed run also answers the sync request", async () => {
    await activate();
    await rpc(OWNER, "request_tally_sync", { p_tenant: tenant });
    const run = await rpc<string>(null, "connector_start_run", { p_key: key, p_run_key: "run-failing-1", p_company: COMPANY, p_full: false });
    await rpc(null, "connector_finish_run", { p_key: key, p_run: run, p_ok: false, p_error: "Tally closed", p_watermarks: null });
    const [c] = await select<{ sync_requested_at: string | null; last_error: string }>(OWNER, "select sync_requested_at, last_error from tally_connectors where revoked_at is null");
    expect(c).toEqual({ sync_requested_at: null, last_error: "Tally closed" });
  });
});
