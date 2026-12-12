import { createHash, randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { createTestDb, createUser, expectDbError, rpcAs, selectAs, type TestDb } from "./harness";

const OWNER = "00000000-0000-0000-0000-00000000000a";
const OTHER = "00000000-0000-0000-0000-00000000000b";
const SALES = "00000000-0000-0000-0000-0000000000c1";
const STORE = "00000000-0000-0000-0000-0000000000c2";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

let db: TestDb;
let tenant: string;
let gujaratCustomer: string;
let maharashtraCustomer: string;
let soda: string;
let caustic: string;
let fy: string;

const rpc = <T = unknown>(user: string | null, fn: string, args: Record<string, unknown>) => rpcAs<T>(db, user, fn, args);
const select = <T>(user: string | null, sql: string, params: unknown[] = []) => selectAs<T>(db, user, sql, params);
const sql = async (q: string, p: unknown[] = []) => { await db.query("reset role"); return (await db.query(q, p)).rows as Record<string, unknown>[]; };
const num = (v: unknown) => Number(v);

async function join(user: string, phone: string, role: string) {
  const hash = sha(`inv-${user}`);
  await rpc(OWNER, "create_invitation", { p_tenant: tenant, p_phone: phone, p_email: null, p_role: role, p_token_hash: hash });
  await rpc(user, "accept_invitation", { p_token_hash: hash });
}

const stitchLines = () => [
  { item_id: caustic, qty: 8000, rate_paise: 9200 },
  { item_id: soda, qty: 5000, rate_paise: 3980 },
];

const quote = (customer = gujaratCustomer, lines: unknown[] = stitchLines(), user = OWNER, extra: Record<string, unknown> = {}) =>
  rpc<string>(user, "save_quotation", { p_tenant: tenant, p_quotation: null, p: JSON.stringify({ customer_id: customer, lines, ...extra }) });

const q = async (id: string) => (await sql("select * from quotation_status where id = $1", [id]))[0];

beforeEach(async () => {
  db = await createTestDb();
  await createUser(db, OWNER, "919825041820");
  await createUser(db, OTHER, "919879211408");
  await createUser(db, SALES, "919909455219");
  await createUser(db, STORE, "919724166302");
  tenant = await rpc<string>(OWNER, "create_tenant", { p_name: "Ankleshwar ChemWorks", p_gstin: "24AABCA4821K1ZX" });
  await rpc(OTHER, "create_tenant", { p_name: "Vapi Polymers" });
  await join(SALES, "919909455219", "sales_executive");
  await join(STORE, "919724166302", "store");
  gujaratCustomer = await rpc<string>(OWNER, "create_customer", { p_tenant: tenant, p: JSON.stringify({ name: "Patel Chemicals", gstin: "24AABCP9124M1Z8" }) });
  maharashtraCustomer = await rpc<string>(OWNER, "create_customer", { p_tenant: tenant, p: JSON.stringify({ name: "Pune Paints", gstin: "27AAACM5120B1ZD", credit_limit_paise: 100_000_00 }) });
  caustic = await rpc<string>(OWNER, "save_item", { p_tenant: tenant, p_item: null, p: JSON.stringify({ name: "Caustic Soda Flakes 98%", unit: "kg", hsn: "28151110", gst_rate: 18 }) });
  soda = await rpc<string>(OWNER, "save_item", { p_tenant: tenant, p_item: null, p: JSON.stringify({ name: "Soda Ash Light", unit: "kg", hsn: "28362020", gst_rate: 18 }) });
  const [{ f }] = await sql("select app.financial_year(app.tenant_today($1)) as f", [tenant]);
  fy = String(f);
}, 30_000);

describe("numbering (QUO-02, PLAT-05)", () => {
  it("is per company, per financial year, sequential and unique", async () => {
    const a = await q(await quote());
    const b = await q(await quote());
    expect([a.number, b.number]).toEqual([`QT/${fy}/0001`, `QT/${fy}/0002`]);
    const [x] = await sql("select app.financial_year('2027-03-31') as a, app.financial_year('2027-04-01') as b");
    expect(x).toEqual({ a: "2026-27", b: "2027-28" });
    await rpc(OWNER, "update_sales_settings", { p_tenant: tenant, p: JSON.stringify({ doc_prefixes: { quotation: "ACW-Q" } }) });
    expect((await q(await quote())).number).toBe(`ACW-Q/${fy}/0003`);
    expect(await expectDbError(rpc(OWNER, "update_sales_settings", { p_tenant: tenant, p: JSON.stringify({ doc_prefixes: { quotation: "bad prefix!" } }) }))).toContain("invalid prefix");
  });
});

describe("pricing and GST (QUO-01)", () => {
  it("matches the Stitch quotation: intra-state CGST + SGST", async () => {
    const r = await q(await quote());
    expect([r.taxable_paise, r.cgst_paise, r.sgst_paise, r.igst_paise, r.total_paise].map(num)).toEqual([935_000_00, 84_150_00, 84_150_00, 0, 1_103_300_00]);
  });

  it("uses IGST for another state, and rounds discounts per line to paise", async () => {
    const r = await q(await quote(maharashtraCustomer, [{ description: "Sample drum", qty: 2.5, unit: "nos", rate_paise: 3333, discount_pct: 10, gst_rate: 12 }]));
    // gross 8332.5 → 8333; taxable 8333 × 90% = 7499.7 → 7500; tax 12% = 900
    expect([r.subtotal_paise, r.discount_paise, r.taxable_paise, r.igst_paise, r.cgst_paise, r.total_paise].map(num)).toEqual([8333, 833, 7500, 900, 0, 8400]);
    expect(r.interstate).toBe(true);
  });

  it("ignores any totals sent by the client", async () => {
    const id = await quote(gujaratCustomer, [{ item_id: soda, qty: 1, rate_paise: 100, total_paise: 1, taxable_paise: 1 }], OWNER, { total_paise: 1 });
    expect(num((await q(id)).total_paise)).toBe(118);
  });
});

describe("versions (QUO-03, QUO-04, QUO-07)", () => {
  it("a sent version is frozen; a revision keeps the number and supersedes it when sent", async () => {
    const v1 = await quote();
    await rpc(OWNER, "send_quotation", { p_quotation: v1 });
    expect(await expectDbError(rpc(OWNER, "save_quotation", { p_tenant: tenant, p_quotation: v1, p: JSON.stringify({ customer_id: gujaratCustomer, lines: stitchLines() }) }))).toContain("not a draft");
    expect(await expectDbError(sql("update quotation_lines set rate_paise = 1 where quotation_id = $1", [v1]))).toContain("not a draft");

    const v2 = await rpc<string>(OWNER, "revise_quotation", { p_quotation: v1 });
    expect(await expectDbError(rpc(OWNER, "revise_quotation", { p_quotation: v1 }))).toContain("already been revised");
    const [a, b] = [await q(v1), await q(v2)];
    expect([b.number, b.version, a.status, b.status]).toEqual([a.number, 2, "sent", "draft"]);
    await rpc(OWNER, "send_quotation", { p_quotation: v2 });
    expect((await q(v1)).status).toBe("superseded");
    // Both versions stay retrievable with their own lines.
    expect((await sql("select count(*)::int as n from quotation_lines where quotation_id in ($1, $2)", [v1, v2]))[0].n).toBe(4);
  });

  it("is shown as expired after its validity date", async () => {
    const id = await quote();
    await rpc(OWNER, "send_quotation", { p_quotation: id });
    await sql("update quotations set quote_date = quote_date - 30, valid_until = quote_date - 25 where id = $1", [id]);
    expect((await q(id)).effective_status).toBe("expired");
  });

  it("duplicates into a fresh draft with a new number", async () => {
    const a = await quote();
    const b = await rpc<string>(OWNER, "duplicate_quotation", { p_quotation: a });
    const [x, y] = [await q(a), await q(b)];
    expect(y.number).not.toBe(x.number);
    expect([y.status, num(y.total_paise)]).toEqual(["draft", num(x.total_paise)]);
  });
});

describe("accept and convert (QUO-09, QUO-10, PRD 20.2)", () => {
  it("needs evidence, and converting twice gives exactly one order", async () => {
    const enquiry = await rpc<string>(SALES, "create_enquiry", { p_tenant: tenant, p: JSON.stringify({ customer_id: gujaratCustomer, requirement: "Caustic soda 8 MT", next_follow_up_on: "2099-01-01" }) });
    const id = await quote(gujaratCustomer, stitchLines(), OWNER, { enquiry_id: enquiry });
    expect(await expectDbError(rpc(OWNER, "convert_quotation_to_order", { p_quotation: id, p: "{}" }))).toContain("only an accepted");
    await rpc(OWNER, "send_quotation", { p_quotation: id });
    expect(await expectDbError(rpc(OWNER, "decide_quotation", { p_quotation: id, p_accept: true, p_text: " " }))).toContain("reason is required");
    await rpc(OWNER, "decide_quotation", { p_quotation: id, p_accept: true, p_text: "PO PC/118 received on WhatsApp" });

    const o1 = await rpc<string>(OWNER, "convert_quotation_to_order", { p_quotation: id, p: "{}" });
    const o2 = await rpc<string>(OWNER, "convert_quotation_to_order", { p_quotation: id, p: "{}" });
    expect(o2).toBe(o1);
    expect(await sql("select id from sales_orders where quotation_id = $1", [id])).toHaveLength(1);
    const [order] = await sql("select number, total_paise, customer_po_ref from sales_orders where id = $1", [o1]);
    expect(order).toMatchObject({ number: `SO/${fy}/0001`, customer_po_ref: "PO PC/118 received on WhatsApp" });
    expect(num(order.total_paise)).toBe(1_103_300_00);
    expect((await sql("select stage from enquiries where id = $1", [enquiry]))[0].stage).toBe("won");
  });
});

describe("orders (ORD-03, ORD-05, CRED-02, ORD-10)", () => {
  async function order(customer = maharashtraCustomer) {
    return rpc<string>(OWNER, "save_order", { p_tenant: tenant, p_order: null, p: JSON.stringify({ customer_id: customer, requested_date: "2026-01-01", lines: [{ item_id: soda, qty: 5000, rate_paise: 3980 }] }) });
  }

  it("confirmation over the credit limit needs a reason, which is logged", async () => {
    const id = await order();
    const blocked = await rpc<{ ok: boolean; credit: { over_limit: boolean } }>(OWNER, "set_order_status", { p_order: id, p_status: "confirmed", p_note: null, p_credit_reason: null });
    expect(blocked).toMatchObject({ ok: false, credit: { over_limit: true } });
    expect((await sql("select status from sales_orders where id = $1", [id]))[0].status).toBe("draft");
    await rpc(OWNER, "set_order_status", { p_order: id, p_status: "confirmed", p_note: null, p_credit_reason: "Advance cheque received" });
    const events = await select<{ to_status: string; note: string | null }>(OWNER, "select to_status, note from order_events where order_id = $1 order by occurred_at", [id]);
    expect(events.at(-1)).toEqual({ to_status: "confirmed", note: "Credit override: Advance cheque received" });
    expect((await sql("select is_delayed from order_status where id = $1", [id]))[0].is_delayed).toBe(true);
  });

  it("only allows valid transitions, and cancelling needs a reason", async () => {
    const id = await order(gujaratCustomer);
    expect(await expectDbError(rpc(OWNER, "set_order_status", { p_order: id, p_status: "completed", p_note: null, p_credit_reason: null }))).toContain("cannot change");
    expect(await expectDbError(rpc(OWNER, "set_order_status", { p_order: id, p_status: "cancelled", p_note: null, p_credit_reason: null }))).toContain("reason");
  });
});

describe("enquiries (ENQ-01…04)", () => {
  it("need a next follow-up date while open, and a reason when lost; every move is logged", async () => {
    expect(await expectDbError(rpc(SALES, "create_enquiry", { p_tenant: tenant, p: JSON.stringify({ prospect_name: "Baroda Petrochem", requirement: "Toluene 10 KL" }) }))).toContain("enquiries_check");
    const id = await rpc<string>(SALES, "create_enquiry", { p_tenant: tenant, p: JSON.stringify({ prospect_name: "Baroda Petrochem", prospect_phone: "919898000000", source: "whatsapp", requirement: "Toluene 10 KL", expected_value_paise: 840_000_00, next_follow_up_on: "2099-01-01", lines: [{ description: "Toluene", qty: 10, unit: "KL" }] }) });
    await rpc(SALES, "move_enquiry", { p_enquiry: id, p_stage: "contacted", p_note: "Called purchase head", p_lost_reason: null, p_next: "2099-01-03" });
    expect(await expectDbError(rpc(SALES, "move_enquiry", { p_enquiry: id, p_stage: "lost", p_note: null, p_lost_reason: null, p_next: null }))).toContain("enquiries_check");
    await rpc(SALES, "move_enquiry", { p_enquiry: id, p_stage: "lost", p_note: null, p_lost_reason: "Price too high", p_next: null });
    const events = await select<{ kind: string; to_stage: string | null }>(SALES, "select kind, to_stage from enquiry_events where enquiry_id = $1 order by occurred_at", [id]);
    expect(events.map((e) => [e.kind, e.to_stage])).toEqual([["created", "new"], ["stage", "contacted"], ["stage", "lost"]]);
    const funnel = await rpc<{ total: number; lost: number; lost_reasons: { reason: string }[] }>(OWNER, "enquiry_funnel", { p_tenant: tenant, p_from: "2000-01-01", p_to: "2100-01-01" });
    expect(funnel).toMatchObject({ total: 1, lost: 1, lost_reasons: [{ reason: "Price too high", count: 1 }] });
  });

  it("reassigning notifies the new owner", async () => {
    const id = await rpc<string>(OWNER, "create_enquiry", { p_tenant: tenant, p: JSON.stringify({ customer_id: gujaratCustomer, requirement: "Soda ash 15 MT", next_follow_up_on: "2099-01-01" }) });
    await rpc(OWNER, "assign_enquiry", { p_enquiry: id, p_owner: SALES });
    expect((await select<{ kind: string }>(SALES, "select kind from notifications")).map((n) => n.kind)).toEqual(["enquiry_assigned"]);
  });
});

describe("permissions, isolation and sharing", () => {
  it("store cannot quote; another company sees nothing", async () => {
    expect(await expectDbError(quote(gujaratCustomer, stitchLines(), STORE))).toContain("permission denied");
    const id = await quote(gujaratCustomer, stitchLines(), SALES);
    expect(await select(OTHER, "select id from quotations where id = $1", [id])).toEqual([]);
    expect(await select(STORE, "select id from quotations where id = $1", [id])).toEqual([]);
    expect(await expectDbError(rpc(OTHER, "save_quotation", { p_tenant: tenant, p_quotation: null, p: JSON.stringify({ customer_id: gujaratCustomer, lines: stitchLines() }) }))).toContain("permission denied");
  });

  it("price memory shows what this customer and others were quoted (QUO-06)", async () => {
    const a = await quote(gujaratCustomer, [{ item_id: caustic, qty: 1, rate_paise: 9250 }]);
    await rpc(OWNER, "send_quotation", { p_quotation: a });
    const b = await quote(maharashtraCustomer, [{ item_id: caustic, qty: 1, rate_paise: 9400 }]);
    await rpc(OWNER, "send_quotation", { p_quotation: b });
    const memory = await rpc<{ customer: { rate_paise: number }[]; any: { rate_paise: number } }>(SALES, "price_memory", { p_customer: gujaratCustomer, p_item: caustic });
    expect(memory.customer.map((m) => m.rate_paise)).toEqual([9250]);
    expect([9250, 9400]).toContain(memory.any.rate_paise);
  });

  it("a quotation link shows that version only and tells the author when first viewed (QUO-08)", async () => {
    const id = await quote(gujaratCustomer, stitchLines(), SALES);
    const token = randomBytes(32).toString("base64url");
    await rpc(SALES, "create_quotation_link", { p_quotation: id, p_token_hash: sha(token), p_days: 30 });
    expect((await q(id)).status).toBe("sent");
    const pub = await rpc<{ number: string; total_paise: number; lines: unknown[] }>(null, "public_quotation", { p_token: token, p_ip_hash: null });
    expect(pub).toMatchObject({ total_paise: 1_103_300_00 });
    expect(pub.lines).toHaveLength(2);
    expect(await rpc(null, "public_quotation", { p_token: randomBytes(32).toString("base64url"), p_ip_hash: null })).toBeNull();
    expect((await select<{ kind: string }>(SALES, "select kind from notifications")).map((n) => n.kind)).toEqual(["quotation_viewed"]);
  });
});
