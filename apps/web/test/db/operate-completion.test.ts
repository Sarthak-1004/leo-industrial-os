import { createHash, randomBytes, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, expectDbError, rpcAs, selectAs, type TestDb } from "./harness";

/** Phase 11 (R1.1): custom roles, branches, price lists, approvals, reservation, payment links, batch documents. */
const OWNER = "00000000-0000-0000-0000-00000000000a";
const ADMIN = "00000000-0000-0000-0000-0000000000a2";
const SALES = "00000000-0000-0000-0000-0000000000c1";
const STORE = "00000000-0000-0000-0000-0000000000c2";
const ACCOUNTS = "00000000-0000-0000-0000-0000000000c3";
const OTHER = "00000000-0000-0000-0000-00000000000b";
const KEY = randomBytes(32).toString("base64url");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

let db: TestDb;
let tenant: string;
let customer: string;
let acid: string;
let today: string;

const rpc = <T = unknown>(user: string | null, fn: string, args: Record<string, unknown>) => rpcAs<T>(db, user, fn, args);
const select = <T>(user: string | null, q: string, params: unknown[] = []) => selectAs<T>(db, user, q, params);
const sql = async (q: string, p: unknown[] = []) => { await db.query("reset role"); return (await db.query(q, p)).rows as Record<string, unknown>[]; };
const daysAgo = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const membership = async (user: string) => String((await sql("select id from memberships where tenant_id = $1 and user_id = $2", [tenant, user]))[0].id);
const can = async (user: string, permission: string) =>
  (await sql("select app.user_has_permission($1, $2, $3) as ok", [user, tenant, permission]))[0].ok as boolean;
const newCustomer = (name: string, user = OWNER) => rpc<string>(user, "create_customer", { p_tenant: tenant, p: JSON.stringify({ name }) });
const order = (cust: string, qty = 1000, user = OWNER) =>
  rpc<string>(user, "save_order", { p_tenant: tenant, p_order: null, p: JSON.stringify({ customer_id: cust, lines: [{ item_id: acid, qty, unit: "kg", rate_paise: 1150_00 }] }) });
const confirm = (id: string, user = OWNER, reason: string | null = "test") =>
  rpc<Record<string, unknown>>(user, "set_order_status", { p_order: id, p_status: "confirmed", p_note: null, p_credit_reason: reason });
const quote = (lines: unknown[], user = SALES, id: string | null = null) =>
  rpc<string>(user, "save_quotation", { p_tenant: tenant, p_quotation: id, p: JSON.stringify({ customer_id: customer, lines }) });
const opening = (qty: number) =>
  sql("select app.post_movement($1, $2, app.default_location($1), 'opening', $3, 'kg', 1, null, null, null, null)", [tenant, acid, qty]);
const stock = async () => {
  const [r] = await sql("select on_hand, reserved, available from item_stock where item_id = $1", [acid]);
  return [Number(r.on_hand), Number(r.reserved), Number(r.available)];
};

async function join(user: string, phone: string, role: string) {
  await rpc(OWNER, "create_invitation", { p_tenant: tenant, p_phone: phone, p_email: null, p_role: role, p_token_hash: sha(`inv-${user}`) });
  await rpc(user, "accept_invitation", { p_token_hash: sha(`inv-${user}`) });
}

beforeEach(async () => {
  db = await createTestDb();
  await createUser(db, OWNER, "919825041820");
  await createUser(db, ADMIN, "919825041821");
  await createUser(db, SALES, "919909455219");
  await createUser(db, STORE, "919724166302");
  await createUser(db, ACCOUNTS, "919724166303");
  await createUser(db, OTHER, "919879211408");
  await db.query("insert into app.worker_keys (key_hash) values ($1)", [sha(KEY)]);
  tenant = await rpc<string>(OWNER, "create_tenant", { p_name: "Ankleshwar ChemWorks" });
  await rpc(OTHER, "create_tenant", { p_name: "Vapi Polymers" });
  await join(ADMIN, "919825041821", "admin");
  await join(SALES, "919909455219", "sales_executive");
  await join(STORE, "919724166302", "store");
  await join(ACCOUNTS, "919724166303", "accounts");
  const [{ d }] = await sql("select app.tenant_today($1)::text as d", [tenant]);
  today = String(d);
  customer = await newCustomer("Patel Chemicals");
  acid = await rpc<string>(OWNER, "save_item", { p_tenant: tenant, p_item: null, p: JSON.stringify({ name: "Sulphuric Acid 98%", unit: "kg" }) });
}, 30_000);

describe("custom roles (PLAT-09)", () => {
  it("a custom role replaces the template's permissions, and archiving it puts the member back", async () => {
    const role = await rpc<string>(OWNER, "save_custom_role", {
      p_tenant: tenant, p_role: null, p_name: "Dispatch clerk", p_base_role: "store", p_permissions: ["orders.view", "inventory.view", "inventory.view"],
    });
    expect((await sql("select permissions from custom_roles where id = $1", [role]))[0].permissions).toEqual(["inventory.view", "orders.view"]);
    expect(await can(STORE, "inventory.move")).toBe(true);
    await rpc(OWNER, "set_member_custom_role", { p_membership: await membership(STORE), p_role: role });
    expect(await can(STORE, "inventory.move")).toBe(false);
    expect(await can(STORE, "orders.view")).toBe(true);
    expect(await expectDbError(rpc(STORE, "record_stock_movement", { p_tenant: tenant, p: JSON.stringify({ item_id: acid, unit: "kg", type: "receipt", qty: 1 }) })))
      .toMatch(/permission denied/);

    await rpc(OWNER, "archive_custom_role", { p_role: role });
    expect(await can(STORE, "inventory.move")).toBe(true);
    expect((await sql("select custom_role_id from memberships where id = $1", [await membership(STORE)]))[0].custom_role_id).toBeNull();
  });

  it("cannot be based on owner/admin, grant billing, or grant what the granter lacks", async () => {
    const make = (user: string, base: string, perms: string[]) =>
      rpc(user, "save_custom_role", { p_tenant: tenant, p_role: null, p_name: `R ${perms.join(" ")}`, p_base_role: base, p_permissions: perms });
    expect(await expectDbError(make(OWNER, "admin", ["orders.view"]))).toMatch(/owner or admin/);
    expect(await expectDbError(make(OWNER, "store", ["billing.manage"]))).toMatch(/unknown permission billing.manage/);
    expect(await expectDbError(make(OWNER, "store", ["made.up"]))).toMatch(/unknown permission made.up/);
    expect(await expectDbError(make(SALES, "store", ["orders.view"]))).toMatch(/permission denied/);

    // An office manager may manage users but holds only some permissions; they cannot hand out more.
    const office = await make(OWNER, "read_only", ["users.manage", "users.view", "customers.view"]) as string;
    await rpc(OWNER, "set_member_custom_role", { p_membership: await membership(ACCOUNTS), p_role: office });
    expect(await expectDbError(make(ACCOUNTS, "store", ["orders.edit"]))).toMatch(/cannot grant orders.edit/);
    await make(ACCOUNTS, "store", ["customers.view"]);
  });

  it("changing the member's built-in role drops the custom role", async () => {
    const role = await rpc<string>(OWNER, "save_custom_role", { p_tenant: tenant, p_role: null, p_name: "Viewer", p_base_role: "store", p_permissions: ["orders.view"] });
    const m = await membership(STORE);
    await rpc(OWNER, "set_member_custom_role", { p_membership: m, p_role: role });
    await rpc(OWNER, "change_member_role", { p_membership: m, p_role: "purchase" });
    expect((await sql("select role, custom_role_id from memberships where id = $1", [m]))[0]).toEqual({ role: "purchase", custom_role_id: null });
  });
});

describe("branches (PLAT-08)", () => {
  let north: string;
  let south: string;
  let southCustomer: string;

  beforeEach(async () => {
    north = await rpc<string>(OWNER, "save_branch", { p_tenant: tenant, p_branch: null, p_name: "Ankleshwar", p_code: "ANK" });
    south = await rpc<string>(OWNER, "save_branch", { p_tenant: tenant, p_branch: null, p_name: "Vapi", p_code: "VAP" });
    await rpc(OWNER, "set_member_branches", { p_membership: await membership(SALES), p_branches: [north] });
    southCustomer = await newCustomer("Shah Dyes");
    await rpc(OWNER, "set_record_branch", { p_type: "customer", p_id: southCustomer, p_branch: south });
  });

  it("a branch member sees their branch and company-wide records only", async () => {
    const mine = await newCustomer("Desai Pharma", SALES);
    expect((await sql("select branch_id from customers where id = $1", [mine]))[0].branch_id).toBe(north);
    const seen = await select<{ name: string }>(SALES, "select name from customers order by name");
    expect(seen.map((c) => c.name)).toEqual(["Desai Pharma", "Patel Chemicals"]);
    expect(await select(OWNER, "select id from customers")).toHaveLength(3);
  });

  it("writes outside the member's branches are refused, and records inherit the customer's branch", async () => {
    expect(await expectDbError(order(southCustomer, 10, SALES))).toMatch(/permission denied: branch/);
    expect(await expectDbError(rpc(SALES, "set_record_branch", { p_type: "customer", p_id: customer, p_branch: south }))).toMatch(/permission denied: branch/);
    const o = await order(southCustomer);
    expect((await sql("select branch_id from sales_orders where id = $1", [o]))[0].branch_id).toBe(south);
    expect(await select(SALES, "select id from sales_orders")).toEqual([]);
  });

  it("owners and admins cannot be limited; unknown branches are refused", async () => {
    expect(await expectDbError(rpc(OWNER, "set_member_branches", { p_membership: await membership(ADMIN), p_branches: [north] }))).toMatch(/always see every branch/);
    expect(await expectDbError(rpc(OWNER, "set_member_branches", { p_membership: await membership(STORE), p_branches: [randomUUID()] }))).toMatch(/branch not found/);
    expect(await expectDbError(rpc(SALES, "save_branch", { p_tenant: tenant, p_branch: null, p_name: "Surat", p_code: null }))).toMatch(/permission denied/);
  });

  it("reports filter by branch and never show another branch to a limited member (DASH-03)", async () => {
    await rpc(OWNER, "create_receivable", { p_customer: customer, p_invoice_ref: "INV-1", p_invoice_date: daysAgo(10), p_due_date: daysAgo(5), p_amount_paise: 1000_00 });
    await rpc(OWNER, "create_receivable", { p_customer: southCustomer, p_invoice_ref: "INV-2", p_invoice_date: daysAgo(10), p_due_date: daysAgo(5), p_amount_paise: 4000_00 });
    const ageing = async (user: string, branch: string | null) => Number((await rpc<{ totals: { total_paise: number } }>(user, "report_data", {
      p_tenant: tenant, p_report: "ageing", p_from: daysAgo(30), p_to: today, p_person: null, p_branch: branch,
    })).totals.total_paise);
    expect(await ageing(OWNER, null)).toBe(5000_00);
    expect(await ageing(OWNER, south)).toBe(4000_00);
    await rpc(OWNER, "set_member_branches", { p_membership: await membership(ACCOUNTS), p_branches: [north] });
    expect(await ageing(ACCOUNTS, null)).toBe(1000_00);
    expect(await ageing(ACCOUNTS, south)).toBe(0);
    expect(await select(ACCOUNTS, "select id from receivables")).toHaveLength(1);
    // The dashboard accepts the same filter.
    await rpc(OWNER, "dashboard_overview", { p_tenant: tenant, p_from: daysAgo(30), p_to: today, p_person: null, p_branch: south });
  });
});

describe("price lists (QUO-12)", () => {
  it("a customer's list price appears beside price memory; only approvers manage lists", async () => {
    expect(await expectDbError(rpc(SALES, "save_price_list", { p_tenant: tenant, p_list: null, p_name: "Distributors", p_items: JSON.stringify([]) }))).toMatch(/permission denied/);
    const list = await rpc<string>(OWNER, "save_price_list", { p_tenant: tenant, p_list: null, p_name: "Distributors", p_items: JSON.stringify([{ item_id: acid, rate_paise: 1100_00 }]) });
    await rpc(SALES, "set_customer_price_list", { p_customer: customer, p_list: list });
    const memory = await rpc<{ list: unknown }>(SALES, "price_memory", { p_customer: customer, p_item: acid });
    expect(memory.list).toEqual({ price_list: "Distributors", rate_paise: 1100_00, unit: "kg" });

    // Saving the list without the item removes it.
    await rpc(OWNER, "save_price_list", { p_tenant: tenant, p_list: list, p_name: "Distributors", p_items: JSON.stringify([]) });
    expect((await rpc<{ list: unknown }>(SALES, "price_memory", { p_customer: customer, p_item: acid })).list).toBeNull();

    await rpc(OWNER, "archive_price_list", { p_list: list });
    expect((await sql("select price_list_id from customers where id = $1", [customer]))[0].price_list_id).toBeNull();
  });
});

describe("quotation approval (QUO-11)", () => {
  const rules = (pct: number | null, value: number | null, hold = false) =>
    rpc(OWNER, "save_approval_rules", { p_tenant: tenant, p_discount_pct: pct, p_value_paise: value, p_credit_hold: hold });
  const status = async (id: string) => String((await sql("select status from quotations where id = $1", [id]))[0].status);

  it("a discount above the limit waits for an approver, who is notified; approval lets it go", async () => {
    await rules(10, null);
    const q = await quote([{ item_id: acid, qty: 100, rate_paise: 1000_00, discount_pct: 15 }]);
    const sent = await rpc<{ ok: boolean; approval: string; reason: string }>(SALES, "send_quotation", { p_quotation: q, p_note: "Old customer" });
    expect(sent).toMatchObject({ ok: false, approval: "pending" });
    expect(sent.reason).toMatch(/discount above 10/);
    expect(await status(q)).toBe("draft");
    expect(await expectDbError(rpc(SALES, "create_quotation_link", { p_quotation: q, p_token_hash: sha("t"), p_days: 30 }))).toMatch(/needs approval/);
    // Asking again does not make a second request.
    await rpc(SALES, "send_quotation", { p_quotation: q, p_note: null });
    const [req] = await select<{ id: string; kind: string; request_note: string }>(OWNER, "select id, kind, request_note from approval_requests");
    expect(req).toMatchObject({ kind: "quotation", request_note: "Old customer" });
    const told = await sql("select user_id from notifications where kind = 'approval_requested' order by user_id");
    expect(told.map((n) => n.user_id)).toEqual([OWNER, ADMIN]);

    expect(await expectDbError(rpc(SALES, "decide_approval", { p_request: req.id, p_approve: true, p_note: null }))).toMatch(/permission denied/);
    expect(await expectDbError(rpc(OWNER, "decide_approval", { p_request: req.id, p_approve: false, p_note: null }))).toMatch(/reason is required/);
    await rpc(OWNER, "decide_approval", { p_request: req.id, p_approve: true, p_note: null });
    expect(await expectDbError(rpc(OWNER, "decide_approval", { p_request: req.id, p_approve: true, p_note: null }))).toMatch(/already decided/);
    expect((await sql("select kind from notifications where user_id = $1", [SALES])).map((n) => n.kind)).toContain("approval_decided");
    expect(await rpc(SALES, "send_quotation", { p_quotation: q, p_note: null })).toEqual({ ok: true });
    expect(await status(q)).toBe("sent");
  });

  it("changing an approved draft needs a new approval", async () => {
    await rules(10, null);
    const q = await quote([{ item_id: acid, qty: 100, rate_paise: 1000_00, discount_pct: 12 }]);
    await rpc(SALES, "send_quotation", { p_quotation: q });
    const [req] = await sql("select id from approval_requests");
    await rpc(ADMIN, "decide_approval", { p_request: req.id, p_approve: true, p_note: "ok" });
    await quote([{ item_id: acid, qty: 100, rate_paise: 1000_00, discount_pct: 18 }], SALES, q);
    expect(await rpc(SALES, "send_quotation", { p_quotation: q })).toMatchObject({ ok: false, approval: "pending" });
  });

  it("an approver's own quotation is approved as it is sent; the value rule applies too", async () => {
    await rules(null, 50_000_00);
    const q = await quote([{ item_id: acid, qty: 100, rate_paise: 1000_00 }], OWNER);
    expect(await rpc(OWNER, "send_quotation", { p_quotation: q })).toEqual({ ok: true });
    expect((await sql("select approved_by from quotations where id = $1", [q]))[0].approved_by).toBe(OWNER);
    const small = await quote([{ item_id: acid, qty: 1, rate_paise: 1000_00 }]);
    expect(await rpc(SALES, "send_quotation", { p_quotation: small })).toEqual({ ok: true });
    const big = await quote([{ item_id: acid, qty: 100, rate_paise: 1000_00 }]);
    expect(await rpc(SALES, "send_quotation", { p_quotation: big })).toMatchObject({ ok: false, reason: expect.stringMatching(/value above/) });
    // A rejection or a withdrawal closes the request.
    const [req] = await sql("select id from approval_requests where status = 'pending'");
    await rpc(SALES, "cancel_approval", { p_request: req.id });
    expect((await sql("select status from approval_requests where id = $1", [req.id]))[0].status).toBe("cancelled");
  });
});

describe("credit hold (CRED-03)", () => {
  beforeEach(async () => {
    await sql("update customers set credit_limit_paise = 1000_00 where id = $1", [customer]);
    await rpc(OWNER, "save_approval_rules", { p_tenant: tenant, p_discount_pct: null, p_value_paise: null, p_credit_hold: true });
  });

  it("only a credit approver can confirm an order over the limit; others' confirmations wait", async () => {
    const o = await order(customer, 100, SALES);
    expect(await confirm(o, SALES, null)).toMatchObject({ ok: false, hold: true });
    expect(await confirm(o, SALES, "Customer paying Friday")).toMatchObject({ ok: false, approval: "pending" });
    expect((await sql("select status from sales_orders where id = $1", [o]))[0].status).toBe("draft");
    const [req] = await select<{ id: string; kind: string }>(ACCOUNTS, "select id, kind from approval_requests");
    expect(req.kind).toBe("order_credit");
    await rpc(ACCOUNTS, "decide_approval", { p_request: req.id, p_approve: true, p_note: null });
    expect((await sql("select status from sales_orders where id = $1", [o]))[0].status).toBe("confirmed");
  });

  it("an approver overrides with a reason as before", async () => {
    const o = await order(customer, 100);
    expect(await confirm(o, OWNER, null)).toMatchObject({ ok: false });
    expect(await confirm(o, OWNER, "Advance received")).toEqual({ ok: true });
  });
});

describe("stock reservation (ORD-11)", () => {
  it("reserves free stock, shows reserved and available, and releases it", async () => {
    await opening(5000);
    const a = await order(customer, 3000);
    const b = await order(customer, 3000);
    expect(await expectDbError(rpc(STORE, "reserve_order_stock", { p_order: a }))).toMatch(/only a confirmed order/);
    await confirm(a);
    await confirm(b);
    expect(await expectDbError(rpc(SALES, "reserve_order_stock", { p_order: a }))).toMatch(/permission denied/);

    const ra = await rpc<{ reserved: number; short: number }[]>(STORE, "reserve_order_stock", { p_order: a });
    expect(ra.map((r) => [Number(r.reserved), Number(r.short)])).toEqual([[3000, 0]]);
    expect(await stock()).toEqual([5000, 3000, 2000]);
    const rb = await rpc<{ reserved: number; short: number }[]>(STORE, "reserve_order_stock", { p_order: b });
    expect(rb.map((r) => [Number(r.reserved), Number(r.short)])).toEqual([[2000, 1000]]);
    expect(await stock()).toEqual([5000, 5000, 0]);

    await rpc(STORE, "release_order_stock", { p_order: a });
    expect(await stock()).toEqual([5000, 2000, 3000]);

    // Dispatching uses up the reservation.
    const [line] = await sql("select id from sales_order_lines where order_id = $1", [b]);
    await rpc(STORE, "record_dispatch", { p_order: b, p: JSON.stringify({ lines: [{ order_line_id: line.id, qty: 2500 }] }) });
    expect(await stock()).toEqual([2500, 500, 2000]);
  });
});

describe("payment links (COL-11)", () => {
  const save = (user = OWNER, secret: string | null = "sec_abcdefgh123") => rpc(user, "save_payment_gateway", {
    p_tenant: tenant, p_key_id: "rzp_test_ABCDEFGH", p_key_secret: secret, p_webhook_secret: secret && "whsec_abcdefgh", p_enabled: true,
  });
  const pay = (event: string, link = "plink_1", amount = 2500_00) => rpc<{ status: string; receipt_id?: string }>(null, "gateway_payment", {
    p_key: KEY, p_tenant: tenant, p_provider: "razorpay", p_event_id: event, p_link_id: link, p_payment_id: "pay_9", p_amount_paise: amount, p_paid_on: today,
  });

  beforeEach(async () => {
    await rpc(OWNER, "create_receivable", { p_customer: customer, p_invoice_ref: "INV-1", p_invoice_date: daysAgo(60), p_due_date: daysAgo(30), p_amount_paise: 1000_00 });
    await rpc(OWNER, "create_receivable", { p_customer: customer, p_invoice_ref: "INV-2", p_invoice_date: daysAgo(20), p_due_date: daysAgo(5), p_amount_paise: 2000_00 });
  });

  it("secrets are written by settings managers and read only with the worker key", async () => {
    expect(await expectDbError(save(ACCOUNTS))).toMatch(/permission denied/);
    expect(await expectDbError(save(OWNER, null))).toMatch(/key secret/);
    await save();
    await save(OWNER, null); // keeps the stored secrets
    expect(await rpc(ACCOUNTS, "payment_gateway_status", { p_tenant: tenant })).toEqual({ configured: true, enabled: true, provider: "razorpay", key_id: "rzp_test_ABCDEFGH" });
    expect(await expectDbError(select(OWNER, "select key_secret from payment_gateways"))).toMatch(/permission denied/);
    expect(await expectDbError(rpc(OWNER, "gateway_secret", { p_key: "wrong", p_tenant: tenant }))).toBeTruthy();
    expect(await rpc(null, "gateway_secret", { p_key: KEY, p_tenant: tenant })).toMatchObject({ key_secret: "sec_abcdefgh123", webhook_secret: "whsec_abcdefgh" });
    const audit = JSON.stringify(await sql("select before, after from audit_events where entity_type = 'payment_gateways'"));
    expect(audit).not.toMatch(/sec_abcdefgh|whsec/);
  });

  it("a paid link becomes one receipt on the oldest invoices, once", async () => {
    const id = randomUUID();
    const link = { p_id: id, p_customer: customer, p_amount_paise: 2500_00, p_provider_link_id: "plink_1", p_short_url: "https://rzp.io/i/abc", p_description: "Dues" };
    expect(await expectDbError(rpc(SALES, "record_payment_link", link))).toMatch(/permission denied/);
    await rpc(ACCOUNTS, "record_payment_link", link);

    const done = await pay("evt_1");
    expect(done.status).toBe("recorded");
    const balances = await sql("select invoice_ref, balance_paise from receivable_balances order by invoice_ref");
    expect(balances.map((b) => [b.invoice_ref, Number(b.balance_paise)])).toEqual([["INV-1", 0], ["INV-2", 500_00]]);
    expect((await sql("select status, mode from receipts where id = $1", [done.receipt_id]))[0]).toEqual({ status: "confirmed", mode: "other" });
    expect((await sql("select status from payment_links where id = $1", [id]))[0].status).toBe("paid");
    expect((await sql("select kind from notifications where user_id = $1", [ACCOUNTS])).map((n) => n.kind)).toContain("payment_received");

    expect((await pay("evt_1")).status).toBe("duplicate");
    expect((await pay("evt_2")).status).toBe("already_paid");
    expect((await pay("evt_3", "plink_unknown")).status).toBe("unknown_link");
    expect(await sql("select id from receipts")).toHaveLength(1);
  });

  it("with Tally on, the receipt stays provisional until Tally confirms it", async () => {
    await sql("update tenants set tally_enabled = true where id = $1", [tenant]);
    await rpc(ACCOUNTS, "record_payment_link", { p_id: randomUUID(), p_customer: customer, p_amount_paise: 500_00, p_provider_link_id: "plink_1", p_short_url: "https://rzp.io/i/x", p_description: null });
    const done = await pay("evt_9", "plink_1", 500_00);
    expect((await sql("select status from receipts where id = $1", [done.receipt_id]))[0].status).toBe("provisional");
  });
});

describe("batch documents on the order link (INV-10)", () => {
  const upload = (user: string, path: string) =>
    asUser(db, user, () => db.query("insert into storage.objects (bucket_id, name, owner, metadata) values ('attachments', $1, $2, $3)",
      [path, user, JSON.stringify({ size: 50_000, mimetype: "application/pdf" })]));

  it("the COA of a dispatched batch is listed and downloadable while the link lives", async () => {
    await rpc(OWNER, "set_item_batch_tracking", { p_item: acid, p_tracked: true });
    await rpc(STORE, "record_stock_movement", { p_tenant: tenant, p: JSON.stringify({ item_id: acid, unit: "kg", type: "receipt", qty: 5000, batch_no: "B-1" }) });
    const [batch] = await sql("select id from batches where batch_no = 'B-1'");
    expect(await expectDbError(rpc(SALES, "begin_attachment", {
      p_tenant: tenant, p_entity_type: "batch", p_entity_id: batch.id, p_file_name: "COA.pdf", p_mime: "application/pdf", p_size: 50_000,
    }))).toMatch(/permission denied/);
    const ticket = await rpc<{ id: string; path: string }>(STORE, "begin_attachment", {
      p_tenant: tenant, p_entity_type: "batch", p_entity_id: batch.id, p_file_name: "COA-B1.pdf", p_mime: "application/pdf", p_size: 50_000,
    });
    await upload(STORE, ticket.path);
    await rpc(STORE, "finish_attachment", { p_attachment: ticket.id });
    expect(await select(SALES, "select id from attachments where entity_type = 'batch'")).toHaveLength(1);

    const o = await order(customer, 1000);
    await confirm(o);
    const token = randomBytes(32).toString("base64url");
    await rpc(STORE, "create_order_link", { p_order: o, p_token_hash: sha(token), p_days: 30 });
    // Not yet dispatched: nothing to show, nothing to read.
    expect((await rpc<{ documents: unknown[] }>(null, "public_order", { p_token: token, p_ip_hash: null })).documents).toEqual([]);
    const allowed = async () => (await sql("select app.attachment_public_read_allowed($1) as ok", [ticket.path]))[0].ok;
    expect(await allowed()).toBe(false);

    const [line] = await sql("select id from sales_order_lines where order_id = $1", [o]);
    await rpc(STORE, "record_dispatch", { p_order: o, p: JSON.stringify({ lines: [{ order_line_id: line.id, qty: 1000 }] }) });
    const pub = await rpc<{ documents: { id: string; file_name: string; batch_no: string; item: string }[] }>(null, "public_order", { p_token: token, p_ip_hash: null });
    expect(pub.documents).toEqual([{ id: ticket.id, file_name: "COA-B1.pdf", batch_no: "B-1", item: "Sulphuric Acid 98%" }]);
    expect(await rpc(null, "public_order_document", { p_token: token, p_attachment: ticket.id })).toEqual({ path: ticket.path, file_name: "COA-B1.pdf" });
    expect(await rpc(null, "public_order_document", { p_token: token, p_attachment: randomUUID() })).toBeNull();
    expect(await rpc(null, "public_order_document", { p_token: randomBytes(32).toString("base64url"), p_attachment: ticket.id })).toBeNull();
    expect(await allowed()).toBe(true);
    expect(await select(null, "select name from storage.objects")).toEqual([{ name: ticket.path }]);

    await sql("update share_links set revoked_at = now()");
    expect(await allowed()).toBe(false);
    expect(await select(null, "select name from storage.objects")).toEqual([]);
  });
});
