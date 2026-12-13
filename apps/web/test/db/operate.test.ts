import { createHash, randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { createTestDb, createUser, expectDbError, rpcAs, selectAs, type TestDb } from "./harness";

const OWNER = "00000000-0000-0000-0000-00000000000a";
const STORE = "00000000-0000-0000-0000-0000000000c2";
const BUYER = "00000000-0000-0000-0000-0000000000c3";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

let db: TestDb;
let tenant: string;
let main: string;
let acid: string;
let today: string;

const rpc = <T = unknown>(user: string | null, fn: string, args: Record<string, unknown>) => rpcAs<T>(db, user, fn, args);
const select = <T>(user: string | null, sql: string, params: unknown[] = []) => selectAs<T>(db, user, sql, params);
const sql = async (q: string, p: unknown[] = []) => { await db.query("reset role"); return (await db.query(q, p)).rows as Record<string, unknown>[]; };
const plus = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const stockAt = async (location: string, item = acid) => Number((await sql("select coalesce(sum(qty_base), 0) as q from stock_movements where item_id = $1 and location_id = $2", [item, location]))[0].q);
const move = (p: Record<string, unknown>, user = STORE) => rpc<string>(user, "record_stock_movement", { p_tenant: tenant, p: JSON.stringify({ item_id: acid, unit: "kg", ...p }) });

async function join(user: string, phone: string, role: string) {
  const hash = sha(`inv-${user}`);
  await rpc(OWNER, "create_invitation", { p_tenant: tenant, p_phone: phone, p_email: null, p_role: role, p_token_hash: hash });
  await rpc(user, "accept_invitation", { p_token_hash: hash });
}

beforeEach(async () => {
  db = await createTestDb();
  await createUser(db, OWNER, "919825041820");
  await createUser(db, STORE, "919724166302");
  await createUser(db, BUYER, "919909455219");
  tenant = await rpc<string>(OWNER, "create_tenant", { p_name: "Ankleshwar ChemWorks", p_gstin: "24AABCA4821K1ZX" });
  await join(STORE, "919724166302", "store");
  await join(BUYER, "919909455219", "purchase");
  acid = await rpc<string>(OWNER, "save_item", { p_tenant: tenant, p_item: null, p: JSON.stringify({ name: "Sulphuric Acid 98%", unit: "kg" }) });
  [{ id: main }] = (await sql("select app.default_location($1) as id", [tenant])) as { id: string }[];
  const [{ d }] = await sql("select app.tenant_today($1) as d", [tenant]);
  today = new Date(d as string).toISOString().slice(0, 10);
}, 30_000);

describe("godowns and transfers (INV-08)", () => {
  it("a transfer is a pair of ledger entries; stock per godown stays exact", async () => {
    const dahej = await rpc<string>(OWNER, "save_location", { p_tenant: tenant, p_location: null, p_name: "Dahej godown", p_default: false, p_archived: false });
    await move({ type: "receipt", qty: 100 });
    const ref = await rpc<string>(STORE, "transfer_stock", { p_tenant: tenant, p: JSON.stringify({ item_id: acid, from_location_id: main, to_location_id: dahej, qty: 40, unit: "kg" }) });
    expect([await stockAt(main), await stockAt(dahej)]).toEqual([60, 40]);
    const pair = await sql("select movement_type, qty_base from stock_movements where reference_id = $1 order by qty_base", [ref]);
    expect(pair.map((r) => [r.movement_type, Number(r.qty_base)])).toEqual([["transfer_out", -40], ["transfer_in", 40]]);
    expect(await expectDbError(rpc(STORE, "transfer_stock", { p_tenant: tenant, p: JSON.stringify({ item_id: acid, from_location_id: dahej, to_location_id: main, qty: 41, unit: "kg" }) }))).toContain("insufficient stock");
    expect(await expectDbError(rpc(OWNER, "save_location", { p_tenant: tenant, p_location: dahej, p_name: "Dahej godown", p_default: false, p_archived: true }))).toContain("move the stock out");
  });
});

describe("batches and FEFO (INV-09)", () => {
  beforeEach(async () => {
    await rpc(STORE, "set_item_batch_tracking", { p_item: acid, p_tracked: true });
  });

  it("receipts need a batch; issues without one take the earliest expiry first and skip expired batches", async () => {
    expect(await expectDbError(move({ type: "receipt", qty: 10 }))).toContain("batch number required");
    await move({ type: "receipt", qty: 100, batch_no: "B-LATE", expiry_date: plus(200) });
    await move({ type: "receipt", qty: 50, batch_no: "B-SOON", expiry_date: plus(20) });
    await move({ type: "receipt", qty: 30, batch_no: "B-OLD", expiry_date: plus(30) });
    await sql("update batches set expiry_date = $1 where batch_no = 'B-OLD'", [plus(-1)]);
    await move({ type: "issue", qty: 70, reason: "Plant" });
    const left = await select<{ batch_no: string; on_hand: string; is_expired: boolean }>(STORE, "select batch_no, on_hand, is_expired from batch_stock order by batch_no");
    expect(left.map((b) => [b.batch_no, Number(b.on_hand), b.is_expired])).toEqual([["B-LATE", 80, false], ["B-OLD", 30, true]]);
    // 80 usable left (the expired 30 are not offered); asking for more fails.
    expect(await expectDbError(move({ type: "issue", qty: 81, reason: "x" }))).toContain("unexpired batches");
    expect(await expectDbError(rpc(STORE, "set_item_batch_tracking", { p_item: acid, p_tracked: false }))).toContain("before stock is posted");
  });

  it("a dispatch from a chosen godown uses FEFO, and a reversal puts the same batches back", async () => {
    await move({ type: "receipt", qty: 60, batch_no: "A", expiry_date: plus(10) });
    await move({ type: "receipt", qty: 60, batch_no: "B", expiry_date: plus(90) });
    const customer = await rpc<string>(OWNER, "create_customer", { p_tenant: tenant, p: JSON.stringify({ name: "Mehta Traders" }) });
    const order = await rpc<string>(OWNER, "save_order", { p_tenant: tenant, p_order: null, p: JSON.stringify({ customer_id: customer, lines: [{ item_id: acid, qty: 100, unit: "kg", rate_paise: 1000 }] }) });
    await rpc(OWNER, "set_order_status", { p_order: order, p_status: "confirmed", p_note: null, p_credit_reason: null });
    const [line] = await sql("select id from sales_order_lines where order_id = $1", [order]);
    const d = await rpc<string>(STORE, "record_dispatch", { p_order: order, p: JSON.stringify({ location_id: main, lines: [{ order_line_id: line.id, qty: 100 }] }) });
    const used = await sql("select b.batch_no, m.qty_base from stock_movements m join batches b on b.id = m.batch_id where m.reference_id = $1 order by b.batch_no", [d]);
    expect(used.map((r) => [r.batch_no, Number(r.qty_base)])).toEqual([["A", -60], ["B", -40]]);
    await rpc(OWNER, "reverse_dispatch", { p_dispatch: d, p_reason: "Returned" });
    const back = await select<{ batch_no: string; on_hand: string }>(STORE, "select batch_no, on_hand from batch_stock order by batch_no");
    expect(back.map((b) => [b.batch_no, Number(b.on_hand)])).toEqual([["A", 60], ["B", 60]]);
  });
});

describe("purchasing (PUR-01…06)", () => {
  async function po(user = BUYER, qty = 1000) {
    const supplier = await rpc<string>(user, "save_supplier", { p_tenant: tenant, p_supplier: null, p: JSON.stringify({ name: "Bombay Acids", gstin: "27AAACM5120B1ZD" }) });
    const id = await rpc<string>(user, "save_purchase_order", { p_tenant: tenant, p_po: null, p: JSON.stringify({ supplier_id: supplier, expected_date: plus(-2), lines: [{ item_id: acid, qty, unit: "kg", rate_paise: 1000 }] }) });
    const [line] = await sql("select id from purchase_order_lines where po_id = $1", [id]);
    return { id, lineId: String(line.id) };
  }
  const grn = (poId: string, lineId: string, qty: number, extra: Record<string, unknown> = {}, user = STORE) =>
    rpc<string>(user, "record_goods_receipt", { p_po: poId, p: JSON.stringify({ supplier_invoice_ref: "BA/2201", lines: [{ po_line_id: lineId, qty }], ...extra }) });

  it("numbers POs, computes IGST for an out-of-state supplier, and only owners/admins approve", async () => {
    const { id } = await po();
    const [p] = await sql("select number, interstate, igst_paise, total_paise from purchase_orders where id = $1", [id]);
    expect(String(p.number)).toMatch(/^PO\/\d{4}-\d{2}\/0001$/);
    expect([p.interstate, Number(p.igst_paise), Number(p.total_paise)]).toEqual([true, 1_800_00, 11_800_00]);
    expect(await expectDbError(rpc(BUYER, "set_po_status", { p_po: id, p_status: "approved", p_note: null }))).toContain("permission denied");
    expect(await expectDbError(grn(id, (await sql("select id from purchase_order_lines where po_id = $1", [id]))[0].id as string, 1))).toContain("only an approved");
    await rpc(OWNER, "set_po_status", { p_po: id, p_status: "approved", p_note: null });
    const events = await select<{ to_status: string }>(OWNER, "select to_status from po_events where po_id = $1 order by occurred_at", [id]);
    expect(events.map((e) => e.to_status)).toEqual(["draft", "approved"]);
  });

  it("goods receipts update stock and status; over-receipt needs an approver's reason; overdue is flagged", async () => {
    const { id, lineId } = await po();
    await rpc(OWNER, "set_po_status", { p_po: id, p_status: "approved", p_note: null });
    expect((await sql("select is_overdue from purchase_order_status where id = $1", [id]))[0].is_overdue).toBe(true);
    await grn(id, lineId, 600);
    expect((await sql("select status from purchase_orders where id = $1", [id]))[0].status).toBe("partially_received");
    expect(await stockAt(main)).toBe(600);
    expect(await expectDbError(grn(id, lineId, 500))).toContain("exceeds the ordered quantity");
    expect(await expectDbError(grn(id, lineId, 500, { override_reason: "Supplier sent extra" }))).toContain("exceeds the ordered quantity");
    await grn(id, lineId, 500, { override_reason: "Accepted extra 100 kg" }, OWNER);
    expect((await sql("select status from purchase_orders where id = $1", [id]))[0].status).toBe("received");
    expect(await stockAt(main)).toBe(1100);
  });

  it("the supplier link shows that PO and marks it sent", async () => {
    const { id } = await po();
    await rpc(OWNER, "set_po_status", { p_po: id, p_status: "approved", p_note: null });
    const token = randomBytes(32).toString("base64url");
    await rpc(BUYER, "create_po_link", { p_po: id, p_token_hash: sha(token) });
    expect((await sql("select status from purchase_orders where id = $1", [id]))[0].status).toBe("sent");
    const pub = await rpc<{ supplier: string; total_paise: number }>(null, "public_purchase_order", { p_token: token, p_ip_hash: null });
    expect(pub).toMatchObject({ supplier: "Bombay Acids", total_paise: 11_800_00 });
  });
});

describe("job work (JOB-01…05)", () => {
  it("sends stock to the job worker's location, records partial returns with scrap and output, and tracks what is pending", async () => {
    const worker = await rpc<string>(STORE, "save_supplier", { p_tenant: tenant, p_supplier: null, p: JSON.stringify({ name: "Shiv Processors", is_job_worker: true }) });
    const diluted = await rpc<string>(OWNER, "save_item", { p_tenant: tenant, p_item: null, p: JSON.stringify({ name: "Sulphuric Acid 70%", unit: "kg" }) });
    await move({ type: "receipt", qty: 1000 });
    const challan = await rpc<string>(STORE, "create_job_work_challan", { p_tenant: tenant, p: JSON.stringify({ supplier_id: worker, process: "Dilution to 70%", expected_return_on: plus(7), lines: [{ item_id: acid, qty: 1000, unit: "kg" }] }) });
    const [jw] = await sql("select id, kind, name from locations where supplier_id = $1", [worker]);
    expect(jw).toMatchObject({ kind: "job_worker", name: "At job worker: Shiv Processors" });
    expect([await stockAt(main), await stockAt(String(jw.id))]).toEqual([0, 1000]);
    const [stock] = await select<{ on_hand: string; at_job_workers: string }>(STORE, "select on_hand, at_job_workers from item_stock where item_id = $1", [acid]);
    expect([Number(stock.on_hand), Number(stock.at_job_workers)]).toEqual([0, 1000]);

    const [line] = await sql("select id from job_work_lines where challan_id = $1", [challan]);
    await rpc(STORE, "record_job_work_return", { p_challan: challan, p: JSON.stringify({ lines: [{ line_id: line.id, consumed_qty: 600, scrap_qty: 20, output_item_id: diluted, output_qty: 830, output_unit: "kg" }] }) });
    expect(await stockAt(String(jw.id))).toBe(380);
    expect(await stockAt(main, diluted)).toBe(830);
    const [pending] = await select<{ pending_base: string; return_deadline: Date }>(STORE, "select pending_base, return_deadline from job_work_pending where challan_id = $1", [challan]);
    expect(Number(pending.pending_base)).toBe(380);
    expect(new Date(pending.return_deadline).toISOString().slice(0, 10)).toBe(plus(365));
    expect((await sql("select status from job_work_challans where id = $1", [challan]))[0].status).toBe("partially_returned");

    expect(await expectDbError(rpc(STORE, "record_job_work_return", { p_challan: challan, p: JSON.stringify({ lines: [{ line_id: line.id, consumed_qty: 381 }] }) }))).toContain("more than is pending");
    await rpc(STORE, "record_job_work_return", { p_challan: challan, p: JSON.stringify({ lines: [{ line_id: line.id, consumed_qty: 380, output_item_id: diluted, output_qty: 540, output_unit: "kg" }] }) });
    expect((await sql("select status from job_work_challans where id = $1", [challan]))[0].status).toBe("closed");
    expect(await select(STORE, "select * from job_work_pending")).toEqual([]);
  });

  it("only job workers can receive challans", async () => {
    const plain = await rpc<string>(OWNER, "save_supplier", { p_tenant: tenant, p_supplier: null, p: JSON.stringify({ name: "Not a job worker" }) });
    await move({ type: "receipt", qty: 10 });
    expect(await expectDbError(rpc(STORE, "create_job_work_challan", { p_tenant: tenant, p: JSON.stringify({ supplier_id: plain, process: "Grinding", lines: [{ item_id: acid, qty: 5, unit: "kg" }] }) }))).toContain("choose a job worker");
  });
});

describe("review fixes: job-worker locations", () => {
  it("job workers with long or identical names can each receive challans", async () => {
    const longName = `Shree Ambica Chemical Processing and Job Work Industries Private Limited ${"X".repeat(40)}`;
    const a = await rpc<string>(STORE, "save_supplier", { p_tenant: tenant, p_supplier: null, p: JSON.stringify({ name: longName, is_job_worker: true }) });
    const b = await rpc<string>(STORE, "save_supplier", { p_tenant: tenant, p_supplier: null, p: JSON.stringify({ name: "Shiv Processors", is_job_worker: true }) });
    const c = await rpc<string>(STORE, "save_supplier", { p_tenant: tenant, p_supplier: null, p: JSON.stringify({ name: "Shiv Processors", is_job_worker: true }) });
    await move({ type: "receipt", qty: 30 });
    for (const worker of [a, b, c]) {
      await rpc<string>(STORE, "create_job_work_challan", { p_tenant: tenant, p: JSON.stringify({ supplier_id: worker, process: "Grinding", lines: [{ item_id: acid, qty: 10, unit: "kg" }] }) });
    }
    const locations = await sql("select name from locations where kind = 'job_worker' order by created_at");
    expect(locations).toHaveLength(3);
    expect(locations.every((l) => String(l.name).length <= 80)).toBe(true);
    expect(new Set(locations.map((l) => String(l.name).toLowerCase())).size).toBe(3);
    expect(String(locations[1].name)).toBe("At job worker: Shiv Processors");
  });
});
