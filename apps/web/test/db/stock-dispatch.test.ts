import { createHash, randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { createTestDb, createUser, expectDbError, rpcAs, selectAs, type TestDb } from "./harness";

const OWNER = "00000000-0000-0000-0000-00000000000a";
const OTHER = "00000000-0000-0000-0000-00000000000b";
const STORE = "00000000-0000-0000-0000-0000000000c2";
const SALES = "00000000-0000-0000-0000-0000000000c1";
const WORKER_KEY = randomBytes(32).toString("base64url");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

let db: TestDb;
let tenant: string;
let customer: string;
let acid: string;

const rpc = <T = unknown>(user: string | null, fn: string, args: Record<string, unknown>) => rpcAs<T>(db, user, fn, args);
const select = <T>(user: string | null, sql: string, params: unknown[] = []) => selectAs<T>(db, user, sql, params);
const sql = async (q: string, p: unknown[] = []) => { await db.query("reset role"); return (await db.query(q, p)).rows as Record<string, unknown>[]; };
const onHand = async (item = acid) => Number((await sql("select on_hand from item_stock where item_id = $1", [item]))[0].on_hand);
const move = (user: string, p: Record<string, unknown>) => rpc<string>(user, "record_stock_movement", { p_tenant: tenant, p: JSON.stringify({ item_id: acid, ...p }) });

async function join(user: string, phone: string, role: string) {
  const hash = sha(`inv-${user}`);
  await rpc(OWNER, "create_invitation", { p_tenant: tenant, p_phone: phone, p_email: null, p_role: role, p_token_hash: hash });
  await rpc(user, "accept_invitation", { p_token_hash: hash });
}

async function confirmedOrder(qtyKg = 10000) {
  const id = await rpc<string>(OWNER, "save_order", { p_tenant: tenant, p_order: null, p: JSON.stringify({ customer_id: customer, lines: [{ item_id: acid, qty: qtyKg, unit: "kg", rate_paise: 1150 }] }) });
  await rpc(OWNER, "set_order_status", { p_order: id, p_status: "confirmed", p_note: null, p_credit_reason: null });
  const [line] = await sql("select id from sales_order_lines where order_id = $1", [id]);
  return { id, lineId: String(line.id) };
}

const dispatch = (user: string, order: string, lineId: string, qty: number, extra: Record<string, unknown> = {}) =>
  rpc<string>(user, "record_dispatch", { p_order: order, p: JSON.stringify({ transporter: "Shreeji Roadlines", lr_number: "LR-GJ16-90214", vehicle_no: "gj-16-av-7742", eway_bill_no: "141892045512", lines: [{ order_line_id: lineId, qty }], ...extra }) });

beforeEach(async () => {
  db = await createTestDb();
  await createUser(db, OWNER, "919825041820");
  await createUser(db, OTHER, "919879211408");
  await createUser(db, STORE, "919724166302");
  await createUser(db, SALES, "919909455219");
  await db.query("insert into app.worker_keys (key_hash) values ($1)", [sha(WORKER_KEY)]);
  tenant = await rpc<string>(OWNER, "create_tenant", { p_name: "Ankleshwar ChemWorks" });
  await rpc(OTHER, "create_tenant", { p_name: "Vapi Polymers" });
  await join(STORE, "919724166302", "store");
  await join(SALES, "919909455219", "sales_executive");
  customer = await rpc<string>(OWNER, "create_customer", { p_tenant: tenant, p: JSON.stringify({ name: "Mehta Industrial Traders", contact: { phone: "919825133410", whatsapp_opt_in: true } }) });
  acid = await rpc<string>(OWNER, "save_item", { p_tenant: tenant, p_item: null, p: JSON.stringify({ name: "Sulphuric Acid 98%", unit: "kg", min_stock: 5000 }) });
  await rpc(OWNER, "save_item_unit", { p_item: acid, p_unit: "drum", p_factor: 250 });
}, 30_000);

describe("stock ledger (INV-02…05)", () => {
  it("converts units to the base unit and derives on-hand from the ledger", async () => {
    await move(STORE, { type: "opening", qty: 40, unit: "drum" });
    await move(STORE, { type: "receipt", qty: 2000, unit: "kg" });
    await move(STORE, { type: "issue", qty: 4, unit: "Drum", reason: "Plant consumption" });
    expect(await onHand()).toBe(11_000);
    const rows = await select<{ movement_type: string; qty_base: string; balance_after: string }>(STORE, "select movement_type, qty_base, balance_after from stock_movements order by occurred_at");
    expect(rows.map((r) => [r.movement_type, Number(r.qty_base), Number(r.balance_after)])).toEqual([["opening", 10000, 10000], ["receipt", 2000, 12000], ["issue", -1000, 11000]]);
    expect(await expectDbError(move(STORE, { type: "receipt", qty: 1, unit: "bag" }))).toContain("no conversion");
  });

  it("blocks negative stock by default; a company can allow it", async () => {
    await move(STORE, { type: "opening", qty: 100, unit: "kg" });
    expect(await expectDbError(move(STORE, { type: "issue", qty: 150, unit: "kg", reason: "x" }))).toContain("insufficient stock");
    expect(await onHand()).toBe(100);
    await sql("update tenants set allow_negative_stock = true where id = $1", [tenant]);
    await move(STORE, { type: "issue", qty: 150, unit: "kg", reason: "x" });
    expect(await onHand()).toBe(-50);
  });

  it("issues and adjustments need a reason; the ledger cannot be edited; permissions apply", async () => {
    expect(await expectDbError(move(STORE, { type: "adjustment", direction: "out", qty: 1, unit: "kg" }))).toContain("reason");
    await move(STORE, { type: "opening", qty: 10, unit: "kg" });
    expect(await expectDbError(sql("update stock_movements set qty_base = 1"))).toContain("append-only");
    expect(await expectDbError(move(SALES, { type: "receipt", qty: 1, unit: "kg" }))).toContain("permission denied");
    expect(await select(OTHER, "select * from stock_movements")).toEqual([]);
  });

  it("notifies store staff once when an item drops below its minimum (INV-06)", async () => {
    await move(STORE, { type: "opening", qty: 6000, unit: "kg" });
    await move(STORE, { type: "issue", qty: 2000, unit: "kg", reason: "use" });
    await move(STORE, { type: "issue", qty: 100, unit: "kg", reason: "use" });
    expect((await select<{ kind: string }>(STORE, "select kind from notifications")).map((n) => n.kind)).toEqual(["low_stock"]);
    expect((await sql("select is_low from item_stock where item_id = $1", [acid]))[0].is_low).toBe(true);
  });
});

describe("dispatch (ORD-06, ORD-07, ORD-09)", () => {
  it("partial then full dispatch issues stock and moves the order status automatically", async () => {
    await move(STORE, { type: "opening", qty: 60, unit: "drum" });
    const o = await confirmedOrder(10000);
    await dispatch(STORE, o.id, o.lineId, 6000);
    expect((await sql("select status from sales_orders where id = $1", [o.id]))[0].status).toBe("partially_dispatched");
    expect(await onHand()).toBe(9000);
    await dispatch(STORE, o.id, o.lineId, 4000);
    expect((await sql("select status from sales_orders where id = $1", [o.id]))[0].status).toBe("dispatched");
    const [line] = await sql("select dispatched_qty from sales_order_lines where id = $1", [o.lineId]);
    expect(Number(line.dispatched_qty)).toBe(10000);
    const [d] = await sql("select number, vehicle_no from dispatches order by created_at limit 1");
    expect(d.vehicle_no).toBe("GJ-16-AV-7742");
    expect(String(d.number)).toMatch(/^DC\/\d{4}-\d{2}\/0001$/);
  });

  it("dispatch cannot exceed stock, and exceeding the order needs an authorised reason", async () => {
    await move(STORE, { type: "opening", qty: 12000, unit: "kg" });
    const o = await confirmedOrder(10000);
    expect(await expectDbError(dispatch(STORE, o.id, o.lineId, 11000))).toContain("exceeds the ordered quantity");
    expect(await expectDbError(dispatch(STORE, o.id, o.lineId, 11000, { override_reason: "Customer asked" }))).toContain("exceeds the ordered quantity");
    await dispatch(OWNER, o.id, o.lineId, 11000, { override_reason: "Customer accepted extra drum" });
    // 1,000 kg left: another order for 5,000 kg cannot be dispatched in full.
    const second = await confirmedOrder(5000);
    expect(await expectDbError(dispatch(STORE, second.id, second.lineId, 5000))).toContain("insufficient stock");
    expect(await onHand()).toBe(1000);
  });

  it("a reversal puts stock back and keeps the record (compensating entry)", async () => {
    await move(STORE, { type: "opening", qty: 10000, unit: "kg" });
    const o = await confirmedOrder(10000);
    const d = await dispatch(STORE, o.id, o.lineId, 10000);
    await rpc(OWNER, "reverse_dispatch", { p_dispatch: d, p_reason: "Vehicle broke down" });
    expect(await onHand()).toBe(10000);
    expect((await sql("select status from sales_orders where id = $1", [o.id]))[0].status).toBe("in_progress");
    expect((await sql("select reversed_at from dispatches where id = $1", [d]))[0].reversed_at).not.toBeNull();
  });

  it("queues a WhatsApp dispatch message for a consenting contact, unless turned off", async () => {
    await rpc(OWNER, "update_messaging_settings", { p_tenant: tenant, p: JSON.stringify({ wa_phone_number_id: "1098765432" }) });
    await move(STORE, { type: "opening", qty: 10000, unit: "kg" });
    const o = await confirmedOrder(5000);
    await dispatch(STORE, o.id, o.lineId, 2000);
    const [m] = await sql("select status, template, params from messages where kind = 'dispatch'");
    expect(m).toMatchObject({ status: "queued", template: "dispatch_update" });
    expect(m.params).toMatchObject({ order_id: o.id, lr_number: "LR-GJ16-90214", transporter: "Shreeji Roadlines" });
    await sql("update customers set dispatch_notifications = false where id = $1", [customer]);
    await dispatch(STORE, o.id, o.lineId, 1000);
    expect(await sql("select id from messages where kind = 'dispatch'")).toHaveLength(1);
  });

  it("the order status link shows that order and its dispatches (ORD-08)", async () => {
    await move(STORE, { type: "opening", qty: 10000, unit: "kg" });
    const o = await confirmedOrder(10000);
    await dispatch(STORE, o.id, o.lineId, 6000);
    const token = randomBytes(32).toString("base64url");
    await rpc(STORE, "create_order_link", { p_order: o.id, p_token_hash: sha(token), p_days: 30 });
    const pub = await rpc<{ status: string; dispatches: { lr_number: string }[]; lines: { dispatched: number }[] }>(null, "public_order", { p_token: token, p_ip_hash: null });
    expect(pub).toMatchObject({ status: "partially_dispatched", dispatches: [{ lr_number: "LR-GJ16-90214" }] });
    expect(Number(pub.lines[0].dispatched)).toBe(6000);
    expect(await rpc(null, "public_order", { p_token: randomBytes(32).toString("base64url"), p_ip_hash: null })).toBeNull();
  });
});

describe("AI capture drafts (AI-01, WA-03/04)", () => {
  const draft = (user: string, kind: string, extracted: Record<string, unknown>, cust: string | null = null) =>
    rpc<string>(user, "create_capture_draft", { p_tenant: tenant, p_channel: "web", p_text: "Need 10 MT sulphuric acid by Friday - Mehta", p_kind: kind, p_extracted: JSON.stringify(extracted), p_customer: cust, p_confidence: 0.9 });

  it("nothing is created until a person confirms; confirming twice gives the same record", async () => {
    const id = await draft(SALES, "enquiry", { requirement: "Sulphuric acid 10 MT", lines: [{ item_id: acid, description: "Sulphuric Acid 98%", qty: 10000, unit: "kg" }] }, customer);
    expect(await sql("select id from enquiries")).toEqual([]);
    const a = await rpc<{ type: string; id: string }>(SALES, "confirm_capture", { p_draft: id, p: JSON.stringify({ follow_up_date: "2099-01-01" }) });
    const b = await rpc<{ type: string; id: string }>(SALES, "confirm_capture", { p_draft: id, p: null });
    expect(a.type).toBe("enquiry");
    expect(b.id).toBe(a.id);
    const [e] = await sql("select created_by, customer_id, requirement from enquiries where id = $1", [a.id]);
    expect(e).toMatchObject({ created_by: SALES, customer_id: customer, requirement: "Sulphuric acid 10 MT" });
    const audit = await sql("select channel from audit_events where entity_type = 'enquiries'");
    expect(audit.map((r) => r.channel)).toEqual(["ai"]);
  });

  it("only the author can confirm; roles without capture rights cannot create drafts", async () => {
    const id = await draft(SALES, "note", { note: "Called" }, customer);
    expect(await expectDbError(rpc(OWNER, "confirm_capture", { p_draft: id, p: null }))).toContain("draft not found");
    expect(await expectDbError(draft(STORE, "note", {}))).toContain("permission denied");
    // A sales executive cannot turn a draft into a payment promise (receivables.edit).
    const p = await draft(SALES, "promise", { promise_date: "2099-01-01", promise_amount_paise: 100000 }, customer);
    expect(await expectDbError(rpc(SALES, "confirm_capture", { p_draft: p, p: null }))).toContain("permission denied");
  });

  it("the staff bot creates and confirms drafts as the verified user, once per WhatsApp message", async () => {
    const args = { p_key: WORKER_KEY, p_user: SALES, p_tenant: tenant, p_channel: "whatsapp", p_text: "Baroda Petrochem needs 10 KL toluene", p_kind: "enquiry", p_extracted: JSON.stringify({ customer_name: "Baroda Petrochem", requirement: "Toluene 10 KL" }), p_customer: null, p_confidence: 0.7, p_provider_id: "wamid.fwd1", p_ai: JSON.stringify({ feature: "capture_extract", provider: "anthropic", model: "claude-opus-5-5", status: "ok", latency_ms: 900 }) };
    const d1 = await rpc<string>(null, "worker_capture", args);
    const d2 = await rpc<string>(null, "worker_capture", args);
    expect(d2).toBe(d1);
    const r = await rpc<{ type: string; id: string }>(null, "worker_decide_capture", { p_key: WORKER_KEY, p_user: SALES, p_draft: d1, p_confirm: true });
    const [e] = await sql("select prospect_name, source, created_by from enquiries where id = $1", [r.id]);
    expect(e).toMatchObject({ prospect_name: "Baroda Petrochem", source: "whatsapp", created_by: SALES });
    expect((await sql("select model, draft_id from ai_requests"))[0]).toMatchObject({ model: "claude-opus-5-5", draft_id: d1 });
    // Someone else's draft cannot be decided through the bot.
    expect(await expectDbError(rpc(null, "worker_decide_capture", { p_key: WORKER_KEY, p_user: OWNER, p_draft: d1, p_confirm: true }))).toContain("draft not found");
  });
});
