import { createHash, randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { createTestDb, createUser, expectDbError, rpcAs, selectAs, type TestDb } from "./harness";

const OWNER = "00000000-0000-0000-0000-00000000000a";
const SALES = "00000000-0000-0000-0000-0000000000d1";
const STORE = "00000000-0000-0000-0000-0000000000d2";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const WORKER_KEY = randomBytes(32).toString("base64url");

let db: TestDb;
let tenant: string;
let acid: string;
let customer: string;
let today: string;

const rpc = <T = unknown>(user: string | null, fn: string, args: Record<string, unknown>) => rpcAs<T>(db, user, fn, args);
const select = <T>(user: string | null, sql: string, params: unknown[] = []) => selectAs<T>(db, user, sql, params);
const sql = async (q: string, p: unknown[] = []) => { await db.query("reset role"); return (await db.query(q, p)).rows as Record<string, unknown>[]; };
const plus = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const move = (p: Record<string, unknown>) => rpc<string>(STORE, "record_stock_movement", { p_tenant: tenant, p: JSON.stringify({ item_id: acid, unit: "kg", ...p }) });

type Action = { kind: string; id: string; title: string; priority: number; confidence: string; evidence: Record<string, unknown> };
const actions = (user: string) => rpc<Action[]>(user, "next_best_actions", { p_tenant: tenant, p_limit: 50 });

async function join(user: string, phone: string, role: string) {
  const hash = sha(`inv-${user}`);
  await rpc(OWNER, "create_invitation", { p_tenant: tenant, p_phone: phone, p_email: null, p_role: role, p_token_hash: hash });
  await rpc(user, "accept_invitation", { p_token_hash: hash });
}

beforeEach(async () => {
  db = await createTestDb();
  await createUser(db, OWNER, "919825041820");
  await createUser(db, SALES, "919724166302");
  await createUser(db, STORE, "919909455219");
  tenant = await rpc<string>(OWNER, "create_tenant", { p_name: "Ankleshwar ChemWorks", p_gstin: "24AABCA4821K1ZX" });
  await join(SALES, "919724166302", "sales_executive");
  await join(STORE, "919909455219", "store");
  acid = await rpc<string>(OWNER, "save_item", { p_tenant: tenant, p_item: null, p: JSON.stringify({ name: "Sulphuric Acid 98%", unit: "kg", min_stock: 100 }) });
  customer = await rpc<string>(OWNER, "create_customer", { p_tenant: tenant, p: JSON.stringify({ name: "Mehta Traders", gstin: "24AABCM1234F1Z5" }) });
  const [{ d }] = await sql("select app.tenant_today($1) as d", [tenant]);
  today = new Date(d as string).toISOString().slice(0, 10);
}, 30_000);

describe("reorder suggestions (INV-12)", () => {
  it("projects stock from consumption, open orders and incoming POs, and explains the numbers", async () => {
    await rpc(OWNER, "set_item_details", { p_item: acid, p: JSON.stringify({ lead_time_days: 10, barcode: "8901234567890" }) });
    await move({ type: "receipt", qty: 1000 });
    await move({ type: "issue", qty: 900, reason: "Plant" }); // 900 used in 90 days → 10 kg/day
    let [r] = await select<Record<string, string | boolean>>(STORE, "select * from reorder_suggestions where item_id = $1", [acid]);
    // reorder point = 10 × 10 + 100 = 200; projected 100 → suggest 10 × (10 + 30) + 100 − 100 = 400
    expect([Number(r.avg_daily), Number(r.reorder_point), Number(r.projected), Number(r.suggested_qty), r.needs_reorder, Number(r.days_of_cover)])
      .toEqual([10, 200, 100, 400, true, 10]);

    // An open PO for 400 kg covers it; the suggestion disappears. Never auto-creates anything.
    const supplier = await rpc<string>(OWNER, "save_supplier", { p_tenant: tenant, p_supplier: null, p: JSON.stringify({ name: "Bombay Acids" }) });
    const po = await rpc<string>(OWNER, "save_purchase_order", { p_tenant: tenant, p_po: null, p: JSON.stringify({ supplier_id: supplier, lines: [{ item_id: acid, qty: 400, unit: "kg", rate_paise: 1000 }] }) });
    await rpc(OWNER, "set_po_status", { p_po: po, p_status: "approved", p_note: null });
    [r] = await select<Record<string, string | boolean>>(STORE, "select * from reorder_suggestions where item_id = $1", [acid]);
    expect([Number(r.incoming), Number(r.projected), r.needs_reorder, Number(r.suggested_qty), r.last_supplier_id]).toEqual([400, 500, false, 0, supplier]);
    expect(Number((await sql("select count(*) as n from purchase_orders"))[0].n)).toBe(1);
  });

  it("barcodes are unique per company and editable only by stock or sales staff", async () => {
    const soda = await rpc<string>(OWNER, "save_item", { p_tenant: tenant, p_item: null, p: JSON.stringify({ name: "Soda Ash", unit: "kg" }) });
    await rpc(STORE, "set_item_details", { p_item: acid, p: JSON.stringify({ barcode: "ABC-1234" }) });
    expect(await expectDbError(rpc(STORE, "set_item_details", { p_item: soda, p: JSON.stringify({ barcode: "ABC-1234" }) }))).toContain("items_barcode_key");
  });
});

describe("next-best actions (AI-07)", () => {
  it("ranks what to do with evidence, and shows each person only what they may see", async () => {
    await rpc(OWNER, "create_receivable", { p_customer: customer, p_invoice_ref: "GST/101", p_invoice_date: plus(-90), p_due_date: plus(-70), p_amount_paise: 5_00_000_00 });
    await rpc(OWNER, "create_promise", { p_customer: customer, p_promised_on: plus(0), p_amount_paise: 1_00_000_00, p_note: null });
    await move({ type: "receipt", qty: 50 }); // below minimum stock of 100

    const own = await actions(OWNER);
    const kinds = own.map((a) => a.kind);
    expect(kinds).toEqual(expect.arrayContaining(["chase", "promise_today", "reorder"]));
    const chase = own.find((a) => a.kind === "chase")!;
    expect(chase).toMatchObject({ title: "Mehta Traders", confidence: "high" });
    expect(Number(chase.evidence.overdue_paise)).toBe(5_00_000_00);
    expect(chase.evidence.oldest_days).toBe(70);
    const reorder = own.find((a) => a.kind === "reorder")!;
    expect(reorder.confidence).toBe("low"); // only one movement: says so
    // Sorted by priority.
    expect(own.map((a) => a.priority)).toEqual([...own.map((a) => a.priority)].sort((a, b) => b - a));

    // The store keeper sees stock actions, not receivables.
    const store = (await actions(STORE)).map((a) => a.kind);
    expect(store).toContain("reorder");
    expect(store).not.toContain("chase");
    expect(await expectDbError(rpc("00000000-0000-0000-0000-0000000000ff", "next_best_actions", { p_tenant: tenant, p_limit: 5 }))).toContain("permission denied");
  });
});

describe("Q&A logging (AI-06/08)", () => {
  it("logs sources without the question, and only the asker can rate", async () => {
    const id = await rpc<string>(SALES, "log_ai_request", { p_tenant: tenant, p: JSON.stringify({
      feature: "qa", provider: "anthropic", model: "claude-opus-5-5", status: "ok", latency_ms: 900,
      sources: [{ tool: "collections_summary", range: null }],
    }) });
    expect(await rpc<number>(SALES, "my_ai_questions_last_hour", { p_tenant: tenant })).toBe(1);
    await rpc(OWNER, "rate_ai_answer", { p_request: id, p_feedback: -1 });
    await rpc(SALES, "rate_ai_answer", { p_request: id, p_feedback: 1 });
    const [row] = await sql("select feedback, sources from ai_requests where id = $1", [id]);
    expect(row.feedback).toBe(1);
    expect(row.sources).toEqual([{ tool: "collections_summary", range: null }]);
    expect((await select(SALES, "select id from ai_requests")).length).toBe(1);
  });
});

describe("scheduled reports (DASH-06)", () => {
  beforeEach(async () => {
    await db.query("insert into app.worker_keys (key_hash) values ($1)", [sha(WORKER_KEY)]);
  });

  it("queues a due report once a day, computed for the recipient, and checks permissions", async () => {
    await rpc(OWNER, "create_receivable", { p_customer: customer, p_invoice_ref: "GST/7", p_invoice_date: plus(-40), p_due_date: plus(-10), p_amount_paise: 2_00_000_00 });
    await rpc(OWNER, "save_report_schedule", { p_tenant: tenant, p: JSON.stringify({ report: "collections", frequency: "daily", send_time: "00:00" }) });
    await rpc(OWNER, "save_report_schedule", { p_tenant: tenant, p: JSON.stringify({ report: "actions", frequency: "daily", send_time: "00:00" }) });
    expect(await expectDbError(rpc(STORE, "save_report_schedule", { p_tenant: tenant, p: JSON.stringify({ report: "collections" }) }))).toContain("permission denied");

    const first = await rpc<{ reports: number }>(null, "worker_tick_reports", { p_key: WORKER_KEY });
    const again = await rpc<{ reports: number }>(null, "worker_tick_reports", { p_key: WORKER_KEY });
    expect([first.reports, again.reports]).toEqual([2, 0]);
    const msgs = await sql("select template, params, to_phone from messages where kind = 'report' order by template");
    expect(msgs.map((m) => m.template)).toEqual(["report_actions", "report_collections"]);
    const p = msgs[1].params as { summary: { overdue_paise: number }; top: { name: string }[] };
    expect(Number(p.summary.overdue_paise)).toBe(2_00_000_00);
    expect(p.top[0].name).toBe("Mehta Traders");
    expect(String((msgs[0].params as { actions: string }).actions)).toContain("Mehta Traders");
    expect(msgs[0].to_phone).toBe("919825041820");
    expect(await expectDbError(rpc(null, "worker_tick_reports", { p_key: "x".repeat(43) }))).toContain("worker");
  });
});

describe("customer portal", () => {
  it("shows only that customer's invoices, orders and quotations behind an expiring link", async () => {
    const other = await rpc<string>(OWNER, "create_customer", { p_tenant: tenant, p: JSON.stringify({ name: "Someone Else" }) });
    await rpc(OWNER, "create_receivable", { p_customer: customer, p_invoice_ref: "GST/1", p_invoice_date: plus(-5), p_due_date: plus(25), p_amount_paise: 1_000_00 });
    await rpc(OWNER, "create_receivable", { p_customer: other, p_invoice_ref: "GST/2", p_invoice_date: plus(-5), p_due_date: plus(25), p_amount_paise: 9_000_00 });
    const order = await rpc<string>(OWNER, "save_order", { p_tenant: tenant, p_order: null, p: JSON.stringify({ customer_id: customer, lines: [{ item_id: acid, qty: 100, unit: "kg", rate_paise: 1000 }] }) });
    await rpc(OWNER, "set_order_status", { p_order: order, p_status: "confirmed", p_note: null, p_credit_reason: null });
    const token = randomBytes(32).toString("base64url");
    expect(await expectDbError(rpc(STORE, "create_portal_link", { p_customer: customer, p_token_hash: sha(token), p_days: 90 }))).toContain("permission denied");
    await rpc(OWNER, "create_portal_link", { p_customer: customer, p_token_hash: sha(token), p_days: 90 });
    const view = await rpc<{ customer: string; invoices: { ref: string }[]; orders: { status: string; lines: unknown[] }[] }>(null, "public_portal", { p_token: token, p_ip_hash: null });
    expect(view.customer).toBe("Mehta Traders");
    expect(view.invoices.map((i) => i.ref)).toEqual(["GST/1"]);
    expect(view.orders[0].status).toBe("confirmed");
    expect(await rpc(null, "public_portal", { p_token: randomBytes(32).toString("base64url"), p_ip_hash: null })).toBeNull();
  });
});

describe("Tally write-back (TALLY-10)", () => {
  let key: string;
  let receipt: string;

  beforeEach(async () => {
    key = randomBytes(32).toString("base64url");
    await rpc(OWNER, "create_tally_connector", { p_tenant: tenant, p_key_hash: sha(key), p_key_hint: key.slice(0, 6) });
    await sql("update tally_connectors set status = 'active', company_name = 'Ankleshwar ChemWorks' where tenant_id = $1", [tenant]);
    await sql("update customers set tally_name = 'Mehta Traders (Bharuch)' where id = $1", [customer]);
    receipt = await rpc<string>(OWNER, "record_receipt", { p_customer: customer, p_amount_paise: 50_000_00, p_received_on: plus(0), p_mode: "neft_rtgs", p_reference: "UTR991", p_notes: null, p_allocations: "[]" });
  });

  it("needs opt-in and approval, snapshots the voucher, and never queues the same record twice", async () => {
    const id = await rpc<string>(OWNER, "request_tally_writeback", { p_tenant: tenant, p_kind: "receipt", p_source: receipt });
    expect(await expectDbError(rpc(OWNER, "request_tally_writeback", { p_tenant: tenant, p_kind: "receipt", p_source: receipt }))).toContain("already queued");
    expect(await expectDbError(rpc(OWNER, "decide_tally_writeback", { p_id: id, p_approve: true, p_reason: null }))).toContain("not enabled");
    expect(await rpc(null, "connector_claim_writebacks", { p_key: key, p_limit: 10 })).toEqual([]);

    await rpc(OWNER, "set_tally_writeback", { p_tenant: tenant, p_enabled: true, p_bank_ledger: "HDFC Bank", p_sales_ledger: "Sales GST 18%" });
    expect(await expectDbError(rpc(SALES, "decide_tally_writeback", { p_id: id, p_approve: true, p_reason: null }))).toContain("permission denied");
    await rpc(OWNER, "decide_tally_writeback", { p_id: id, p_approve: true, p_reason: null });
    const beat = await rpc<{ writeback_pending: number }>(null, "connector_heartbeat", { p_key: key, p_info: JSON.stringify({ agent_version: "0.2.0", tally_reachable: true, companies: [] }) });
    expect(beat.writeback_pending).toBe(1);

    const claimed = await rpc<{ id: string; remote_id: string; payload: Record<string, unknown> }[]>(null, "connector_claim_writebacks", { p_key: key, p_limit: 10 });
    expect(claimed).toHaveLength(1);
    expect(claimed[0].remote_id).toBe(`leo-receipt-${receipt}`);
    expect(claimed[0].payload).toMatchObject({ party: "Mehta Traders (Bharuch)", bank_ledger: "HDFC Bank", reference: "UTR991" });
    expect(Number(claimed[0].payload.amount_paise)).toBe(50_000_00);
    expect(await rpc(null, "connector_claim_writebacks", { p_key: key, p_limit: 10 })).toEqual([]); // locked while sending

    await rpc(null, "connector_report_writeback", { p_key: key, p_id: id, p_ok: false, p_voucher_number: null, p_error: "Ledger 'HDFC Bank' does not exist" });
    expect(Number((await sql("select count(*) as n from notifications where kind = 'tally_writeback_failed'"))[0].n)).toBe(1);
    await rpc(OWNER, "decide_tally_writeback", { p_id: id, p_approve: true, p_reason: "Ledger created" }); // retry
    await rpc(null, "connector_claim_writebacks", { p_key: key, p_limit: 10 });
    await rpc(null, "connector_report_writeback", { p_key: key, p_id: id, p_ok: true, p_voucher_number: "R-118", p_error: null });
    const [row] = await select<{ status: string; tally_voucher_number: string; confirmed_in_tally: boolean; party: string }>(OWNER, "select * from tally_writeback_status where id = $1", [id]);
    expect([row.status, row.tally_voucher_number, row.confirmed_in_tally, row.party]).toEqual(["posted", "R-118", false, "Mehta Traders"]);
    expect(await expectDbError(rpc(null, "connector_report_writeback", { p_key: key, p_id: id, p_ok: true, p_voucher_number: "R-119", p_error: null }))).toContain("not found");
  });

  it("refuses records that cannot be written back, and rejection needs a reason", async () => {
    const plain = await rpc<string>(OWNER, "create_customer", { p_tenant: tenant, p: JSON.stringify({ name: "Unlinked Co" }) });
    const r2 = await rpc<string>(OWNER, "record_receipt", { p_customer: plain, p_amount_paise: 1_000_00, p_received_on: plus(0), p_mode: "cash", p_reference: null, p_notes: null, p_allocations: "[]" });
    expect(await expectDbError(rpc(OWNER, "request_tally_writeback", { p_tenant: tenant, p_kind: "receipt", p_source: r2 }))).toContain("not linked to a Tally ledger");
    expect(await expectDbError(rpc(STORE, "request_tally_writeback", { p_tenant: tenant, p_kind: "receipt", p_source: receipt }))).toContain("permission denied");
    const id = await rpc<string>(OWNER, "request_tally_writeback", { p_tenant: tenant, p_kind: "receipt", p_source: receipt });
    expect(await expectDbError(rpc(OWNER, "decide_tally_writeback", { p_id: id, p_approve: false, p_reason: " " }))).toContain("reason");
    await rpc(OWNER, "decide_tally_writeback", { p_id: id, p_approve: false, p_reason: "Already entered by accountant" });
    // After a rejection it may be requested again.
    await rpc(OWNER, "request_tally_writeback", { p_tenant: tenant, p_kind: "receipt", p_source: receipt });
  });
});
