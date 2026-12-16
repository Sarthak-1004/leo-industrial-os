import { createHash, randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { createTestDb, createUser, expectDbError, rpcAs, selectAs, type TestDb } from "./harness";

/** Phase 12: plans, subscriptions, seats, modules, grace and suspension, checkout events, vertical packs. */
const OWNER = "00000000-0000-0000-0000-00000000000a";
const STORE = "00000000-0000-0000-0000-0000000000c2";
const SALES = "00000000-0000-0000-0000-0000000000c1";
const PLATFORM = "00000000-0000-0000-0000-0000000000f1";
const KEY = randomBytes(32).toString("base64url");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

let db: TestDb;
let tenant: string;
let today: string;

const rpc = <T = unknown>(user: string | null, fn: string, args: Record<string, unknown>) => rpcAs<T>(db, user, fn, args);
const select = <T>(user: string | null, q: string, params: unknown[] = []) => selectAs<T>(db, user, q, params);
const sql = async (q: string, p: unknown[] = []) => { await db.query("reset role"); return (await db.query(q, p)).rows as Record<string, unknown>[]; };
const plus = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const state = async () => String((await sql("select app.billing_state($1) as s", [tenant]))[0].s);
const setSub = (p: Record<string, unknown>) => rpc(PLATFORM, "platform_set_subscription", { p_tenant: tenant, p: JSON.stringify(p) });
const plan = (p: Record<string, unknown>, id: string | null = null) =>
  rpc<string>(PLATFORM, "platform_save_plan", { p_plan: id, p: JSON.stringify({ code: "business", name: "Business", ...p }) });
const invite = (n: number) =>
  rpc(OWNER, "create_invitation", { p_tenant: tenant, p_phone: `9198250418${30 + n}`, p_email: null, p_role: "store", p_token_hash: sha(`i${n}`) });

beforeEach(async () => {
  db = await createTestDb();
  await createUser(db, OWNER, "919825041820");
  await createUser(db, STORE, "919724166302");
  await createUser(db, SALES, "919909455219");
  await createUser(db, PLATFORM, "919000000001");
  await db.query("insert into app.worker_keys (key_hash) values ($1)", [sha(KEY)]);
  await db.query("insert into app.platform_admins (user_id) values ($1)", [PLATFORM]);
  tenant = await rpc<string>(OWNER, "create_tenant", { p_name: "Ankleshwar ChemWorks" });
  for (const [user, phone, role] of [[STORE, "919724166302", "store"], [SALES, "919909455219", "sales_executive"]]) {
    await rpc(OWNER, "create_invitation", { p_tenant: tenant, p_phone: phone, p_email: null, p_role: role, p_token_hash: sha(user) });
    await rpc(user, "accept_invitation", { p_token_hash: sha(user) });
  }
  const [{ d }] = await sql("select app.tenant_today($1)::text as d", [tenant]);
  today = String(d);
}, 30_000);

describe("plans and the platform admin (BILL-01)", () => {
  it("only a platform admin manages plans and subscriptions", async () => {
    expect(await expectDbError(rpc(OWNER, "platform_save_plan", { p_plan: null, p: JSON.stringify({ code: "x", name: "X" }) }))).toMatch(/permission denied/);
    expect(await expectDbError(rpc(OWNER, "platform_overview", {}))).toMatch(/permission denied/);
    expect(await expectDbError(rpc(OWNER, "platform_set_subscription", { p_tenant: tenant, p: "{}" }))).toMatch(/permission denied/);
    expect(await rpc(OWNER, "am_platform_admin", {})).toBe(false);
    expect(await rpc(PLATFORM, "am_platform_admin", {})).toBe(true);
    const id = await plan({ monthly_price_paise: 699_900, seats: 10, modules: ["sales"] });
    const overview = await rpc<{ plans: { id: string; monthly_price_paise: number }[]; tenants: { id: string; state: string }[] }>(PLATFORM, "platform_overview", {});
    expect(overview.plans.map((p) => [p.id, Number(p.monthly_price_paise)])).toEqual([[id, 699_900]]);
    expect(overview.tenants.find((t) => t.id === tenant)?.state).toBe("unmanaged");
    // Subscriptions are never read directly.
    expect(await expectDbError(select(OWNER, "select * from subscriptions"))).toMatch(/permission denied/);
  });

  it("a company without a subscription keeps full access; new companies get the default trial", async () => {
    expect(await state()).toBe("unmanaged");
    await plan({ default_for_new: true, trial_days: 14 });
    const other = await rpc<string>(SALES, "create_tenant", { p_name: "Vapi Polymers" });
    expect((await sql("select app.billing_state($1) as s", [other]))[0].s).toBe("trial");
    expect((await sql("select trial_ends_on::text as d from subscriptions where tenant_id = $1", [other]))[0].d).toBe(plus(14));
  });
});

describe("modules and seats", () => {
  it("modules outside the plan are not available", async () => {
    await setSub({ plan_id: await plan({ modules: ["sales"] }) });
    const can = async (user: string, p: string) => (await sql("select app.user_has_permission($1, $2, $3) as ok", [user, tenant, p]))[0].ok;
    expect(await can(STORE, "inventory.move")).toBe(false);
    expect(await can(STORE, "orders.view")).toBe(true);
    expect(await can(OWNER, "customers.create")).toBe(true);
    // Items stay available to sales, but stock cannot be moved.
    const acid = await rpc<string>(OWNER, "save_item", { p_tenant: tenant, p_item: null, p: JSON.stringify({ name: "Acid", unit: "kg" }) });
    expect(await expectDbError(rpc(STORE, "record_stock_movement", { p_tenant: tenant, p: JSON.stringify({ item_id: acid, unit: "kg", type: "receipt", qty: 1 }) })))
      .toMatch(/permission denied/);
    // The company's own override wins over the plan.
    await setSub({ plan_id: (await sql("select id from plans"))[0].id, modules: ["sales", "inventory"] });
    expect(await can(STORE, "inventory.move")).toBe(true);
  });

  it("invitations and members stop at the seat limit", async () => {
    await setSub({ seats: 3 });
    expect(await expectDbError(invite(1))).toMatch(/seat limit reached/); // 3 members already
    const [m] = await sql("select id from memberships where user_id = $1", [SALES]);
    await rpc(OWNER, "set_member_status", { p_membership: m.id, p_status: "disabled" });
    await invite(2); // the freed seat is offered to the invitee
    // Seats are never exceeded: whoever comes second is refused.
    await rpc(OWNER, "set_member_status", { p_membership: m.id, p_status: "active" });
    const NEWCOMER = "00000000-0000-0000-0000-0000000000d1";
    await createUser(db, NEWCOMER, "919825041832");
    expect(await expectDbError(rpc(NEWCOMER, "accept_invitation", { p_token_hash: sha("i2") }))).toMatch(/seat limit reached/);
    await setSub({ seats: 4 });
    await rpc(NEWCOMER, "accept_invitation", { p_token_hash: sha("i2") });
  });
});

describe("grace and suspension (BILL-03)", () => {
  it("grace keeps everything; after it the company is read-only but can pay and export", async () => {
    const customer = await rpc<string>(OWNER, "create_customer", { p_tenant: tenant, p: JSON.stringify({ name: "Patel Chemicals" }) });
    await setSub({ paid_until: plus(-5), grace_days: 15 });
    expect(await state()).toBe("grace");
    await rpc(OWNER, "create_customer", { p_tenant: tenant, p: JSON.stringify({ name: "Shah Dyes" }) });

    await setSub({ paid_until: plus(-20), grace_days: 15 });
    expect(await state()).toBe("suspended");
    expect(await expectDbError(rpc(OWNER, "create_customer", { p_tenant: tenant, p: JSON.stringify({ name: "Desai" }) }))).toMatch(/permission denied/);
    expect(await select(OWNER, "select id from customers")).toHaveLength(2);
    expect(await select(SALES, "select id from customers where id = $1", [customer])).toHaveLength(1);
    const overview = await rpc<{ state: string; grace_ends_on: string }>(OWNER, "billing_overview", { p_tenant: tenant });
    expect(overview).toMatchObject({ state: "suspended", grace_ends_on: plus(-5) });
    expect(await rpc(SALES, "my_billing", { p_tenant: tenant })).toMatchObject({ state: "suspended" });

    // Messages wait instead of going out.
    await sql("insert into messages (tenant_id, sender, kind, to_phone) values ($1, 'tenant', 'reminder', '919825133410')", [tenant]);
    expect(await rpc(null, "worker_claim", { p_key: KEY, p_limit: 10 })).toEqual([]);
    await setSub({ paid_until: plus(30) });
    expect(await state()).toBe("active");
    expect(await rpc<unknown[]>(null, "worker_claim", { p_key: KEY, p_limit: 10 })).toHaveLength(1);
  });
});

describe("checkout and gateway events (BILL-04, BILL-05)", () => {
  it("a charge applies the chosen plan once; history records every event", async () => {
    const pro = await plan({ code: "pro", name: "Pro", annual_price_paise: 17_998_800, razorpay_plan_annual: "plan_ProAnnual01" });
    expect(await expectDbError(rpc(OWNER, "start_checkout", { p_tenant: tenant, p_plan: pro, p_interval: "month" }))).toMatch(/not available online/);
    expect(await expectDbError(rpc(SALES, "start_checkout", { p_tenant: tenant, p_plan: pro, p_interval: "year" }))).toMatch(/permission denied/);
    expect(await rpc(OWNER, "start_checkout", { p_tenant: tenant, p_plan: pro, p_interval: "year" })).toMatchObject({ razorpay_plan_id: "plan_ProAnnual01" });
    await rpc(OWNER, "record_checkout", { p_tenant: tenant, p_plan: pro, p_interval: "year", p_provider_subscription_id: "sub_Abc123456" });
    expect(await state()).toBe("active"); // no dates yet: nothing expires

    const event = (id: string, type: string, sub = "sub_Abc123456") => rpc<{ status: string }>(null, "worker_billing_event", {
      p_key: KEY, p_event_id: id, p_type: type, p_subscription_id: sub, p_period_end: plus(365), p_amount_paise: 17_998_800,
      p_payment_id: "pay_1", p_provider_status: "active",
    });
    expect((await event("evt_1", "subscription.charged")).status).toBe("applied");
    expect((await event("evt_1", "subscription.charged")).status).toBe("duplicate");
    expect((await event("evt_x", "subscription.charged", "sub_Unknown999")).status).toBe("unknown_subscription");
    const overview = await rpc<{ plan: { code: string }; paid_until: string; interval: string; online: boolean; events: { kind: string }[] }>(OWNER, "billing_overview", { p_tenant: tenant });
    expect(overview).toMatchObject({ plan: { code: "pro" }, paid_until: plus(365), interval: "year", online: true });
    expect(overview.events.map((e) => e.kind)).toEqual(["subscription.charged", "checkout.started"]);

    expect((await event("evt_2", "subscription.halted")).status).toBe("notified");
    expect((await sql("select kind from notifications where user_id = $1", [OWNER])).map((n) => n.kind)).toContain("billing_issue");
    expect(await rpc(OWNER, "billing_subscription_ref", { p_tenant: tenant })).toBe("sub_Abc123456");
  });
});

describe("vertical packs", () => {
  it("sets the pack and fills quotation terms only when there are none", async () => {
    await rpc(OWNER, "set_vertical_pack", { p_tenant: tenant, p_pack: "chemicals", p_terms: "Ex-works. 30 days." });
    await rpc(OWNER, "set_vertical_pack", { p_tenant: tenant, p_pack: "distribution", p_terms: "Door delivery." });
    expect((await sql("select vertical_pack, default_quote_terms from tenants where id = $1", [tenant]))[0])
      .toEqual({ vertical_pack: "distribution", default_quote_terms: "Ex-works. 30 days." });
    expect(await expectDbError(rpc(OWNER, "set_vertical_pack", { p_tenant: tenant, p_pack: "bakery", p_terms: null }))).toMatch(/check/);
    expect(await expectDbError(rpc(SALES, "set_vertical_pack", { p_tenant: tenant, p_pack: "chemicals", p_terms: null }))).toMatch(/permission denied/);
  });
});
