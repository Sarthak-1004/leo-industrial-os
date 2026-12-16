import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, expectDbError, rpcAs, selectAs, type TestDb } from "./harness";

/** Phase 10: dispatch photos, reports, dashboard filters, MFA enforcement, exports, AI usage. */
const OWNER = "00000000-0000-0000-0000-00000000000a";
const ADMIN = "00000000-0000-0000-0000-0000000000a2";
const SALES = "00000000-0000-0000-0000-0000000000c1";
const STORE = "00000000-0000-0000-0000-0000000000c2";
const ACCOUNTS = "00000000-0000-0000-0000-0000000000c3";
const OTHER = "00000000-0000-0000-0000-00000000000b";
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

async function join(user: string, phone: string, role: string) {
  await rpc(OWNER, "create_invitation", { p_tenant: tenant, p_phone: phone, p_email: null, p_role: role, p_token_hash: sha(`inv-${user}`) });
  await rpc(user, "accept_invitation", { p_token_hash: sha(`inv-${user}`) });
}

/** Runs a query as a user whose session has the given MFA assurance level (Supabase's `aal` claim). */
async function withAal<T>(user: string, aal: "aal1" | "aal2", fn: () => Promise<T>): Promise<T> {
  await db.query("reset role");
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: user, role: "authenticated", aal })]);
  await db.query("set role authenticated");
  try {
    return await fn();
  } finally {
    await db.query("reset role");
  }
}
const rpcAal = async <T = unknown>(user: string, aal: "aal1" | "aal2", fn: string, args: Record<string, unknown>) => {
  const names = Object.keys(args);
  return withAal(user, aal, async () =>
    (await db.query<{ r: T }>(`select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as r`, Object.values(args))).rows[0]?.r as T);
};

async function confirmedOrder(user = OWNER, qty = 1000) {
  const id = await rpc<string>(user, "save_order", { p_tenant: tenant, p_order: null, p: JSON.stringify({ customer_id: customer, lines: [{ item_id: acid, qty, unit: "kg", rate_paise: 1150_00 }] }) });
  await rpc(OWNER, "set_order_status", { p_order: id, p_status: "confirmed", p_note: null, p_credit_reason: "test" });
  const [line] = await sql("select id from sales_order_lines where order_id = $1", [id]);
  return { id, lineId: String(line.id) };
}

beforeEach(async () => {
  db = await createTestDb();
  await createUser(db, OWNER, "919825041820");
  await createUser(db, ADMIN, "919825041821");
  await createUser(db, SALES, "919909455219");
  await createUser(db, STORE, "919724166302");
  await createUser(db, ACCOUNTS, "919724166303");
  await createUser(db, OTHER, "919879211408");
  tenant = await rpc<string>(OWNER, "create_tenant", { p_name: "Ankleshwar ChemWorks" });
  await rpc(OTHER, "create_tenant", { p_name: "Vapi Polymers" });
  await join(ADMIN, "919825041821", "admin");
  await join(SALES, "919909455219", "sales_executive");
  await join(STORE, "919724166302", "store");
  await join(ACCOUNTS, "919724166303", "accounts");
  const [{ d }] = await sql("select app.tenant_today($1)::text as d", [tenant]);
  today = String(d);
  customer = await rpc<string>(OWNER, "create_customer", { p_tenant: tenant, p: JSON.stringify({ name: "Patel Chemicals", contact: { phone: "919825133410" } }) });
  await sql("update customers set collector_id = $1 where id = $2", [ACCOUNTS, customer]);
  acid = await rpc<string>(OWNER, "save_item", { p_tenant: tenant, p_item: null, p: JSON.stringify({ name: "Sulphuric Acid 98%", unit: "kg", min_stock: 5000 }) });
}, 30_000);

describe("dispatch photos (ORD-06)", () => {
  it("the store can attach photos to a dispatch; roles without orders cannot", async () => {
    const o = await confirmedOrder();
    await sql("select app.post_movement($1, $2, app.default_location($1), 'opening', 5000, 'kg', 1, null, null, null, null)", [tenant, acid]);
    const dispatch = await rpc<string>(STORE, "record_dispatch", { p_order: o.id, p: JSON.stringify({ lines: [{ order_line_id: o.lineId, qty: 400 }] }) });
    const ticket = await rpc<{ id: string; path: string }>(STORE, "begin_attachment", {
      p_tenant: tenant, p_entity_type: "dispatch", p_entity_id: dispatch, p_file_name: "loaded-truck.jpg", p_mime: "image/jpeg", p_size: 800_000,
    });
    expect(ticket.path).toBe(`${tenant}/dispatch/${dispatch}/${ticket.id}`);
    // Accounts can see orders but not record dispatches, so cannot add photos.
    expect(await expectDbError(rpc(ACCOUNTS, "begin_attachment", {
      p_tenant: tenant, p_entity_type: "dispatch", p_entity_id: dispatch, p_file_name: "x.jpg", p_mime: "image/jpeg", p_size: 10,
    }))).toMatch(/permission denied/);
  });
});

describe("reports (COL-12, ENQ-07, DASH-05)", () => {
  beforeEach(async () => {
    await rpc(OWNER, "create_receivable", { p_customer: customer, p_invoice_ref: "INV-1", p_invoice_date: daysAgo(70), p_due_date: daysAgo(40), p_amount_paise: 300_000_00 });
    await rpc(ACCOUNTS, "record_receipt", { p_customer: customer, p_amount_paise: 100_000_00, p_received_on: daysAgo(1), p_mode: "upi", p_reference: "UTR1", p_notes: null, p_allocations: "[]" });
  });

  it("collections: collected against the monthly target, by collector and by customer", async () => {
    await rpc(OWNER, "set_collection_target", { p_tenant: tenant, p_target_paise: 400_000_00 });
    const r = await rpc<{ sections: Record<string, Record<string, unknown>[]>; totals: Record<string, number> }>(ACCOUNTS, "report_data", {
      p_tenant: tenant, p_report: "collections", p_from: daysAgo(30), p_to: today,
    });
    expect(Number(r.totals.collected_paise)).toBe(100_000_00);
    expect(Number(r.totals.outstanding_paise)).toBe(300_000_00);
    expect(r.sections.months.at(-1)).toMatchObject({ target_paise: 400_000_00 });
    const collectors = r.sections.collectors.map((c) => [c.collector_id, Number(c.collected_paise)]);
    expect(collectors).toEqual([[ACCOUNTS, 100_000_00]]);
    expect(r.sections.customers.map((c) => c.customer)).toEqual(["Patel Chemicals"]);
    // Only receivables viewers may run it; the store may not.
    expect(await expectDbError(rpc(STORE, "report_data", { p_tenant: tenant, p_report: "collections", p_from: daysAgo(30), p_to: today }))).toMatch(/permission denied/);
    // The person filter narrows to one collector's customers.
    const none = await rpc<{ totals: Record<string, number> }>(OWNER, "report_data", { p_tenant: tenant, p_report: "collections", p_from: daysAgo(30), p_to: today, p_person: SALES });
    expect(Number(none.totals.collected_paise)).toBe(0);
  });

  it("ageing buckets match the open invoices", async () => {
    // The receipt above was not allocated, so the invoice is still fully open (as on the collections screen).
    const r = await rpc<{ totals: Record<string, number> }>(OWNER, "report_data", { p_tenant: tenant, p_report: "ageing", p_from: daysAgo(30), p_to: today });
    expect(Number(r.totals.total_paise)).toBe(300_000_00);
    expect(Number(r.totals.d31_60_paise)).toBe(300_000_00);
  });

  it("funnel by stage, owner and source, with lost reasons (ENQ-07)", async () => {
    const won = await rpc<string>(SALES, "create_enquiry", { p_tenant: tenant, p: JSON.stringify({ customer_id: customer, requirement: "Acid 10 MT", source: "whatsapp", next_follow_up_on: "2099-01-01" }) });
    const lost = await rpc<string>(SALES, "create_enquiry", { p_tenant: tenant, p: JSON.stringify({ customer_id: customer, requirement: "Caustic 5 MT", source: "phone", next_follow_up_on: "2099-01-01" }) });
    await rpc(SALES, "move_enquiry", { p_enquiry: won, p_stage: "won", p_note: null, p_lost_reason: null, p_next: null });
    await rpc(SALES, "move_enquiry", { p_enquiry: lost, p_stage: "lost", p_note: null, p_lost_reason: "Price too high", p_next: null });
    const r = await rpc<{ sections: Record<string, Record<string, unknown>[]>; totals: Record<string, number> }>(SALES, "report_data", {
      p_tenant: tenant, p_report: "funnel", p_from: today, p_to: today,
    });
    expect(r.totals).toMatchObject({ total: 2, won: 1, lost: 1 });
    expect(Number(r.totals.win_pct)).toBe(50);
    expect(r.sections.lost_reasons).toEqual([{ reason: "Price too high", count: 1 }]);
    expect(r.sections.sources.map((s) => s.source).sort()).toEqual(["phone", "whatsapp"]);
  });

  it("orders flag late ones; unknown reports and long ranges are refused", async () => {
    const o = await confirmedOrder();
    await sql("update sales_orders set requested_date = $1 where id = $2", [daysAgo(2), o.id]);
    const r = await rpc<{ sections: { orders: { number: string; late: boolean }[] }; totals: Record<string, number> }>(OWNER, "report_data", {
      p_tenant: tenant, p_report: "orders", p_from: daysAgo(30), p_to: today,
    });
    expect(r.sections.orders.map((x) => x.late)).toEqual([true]);
    expect(Number(r.totals.late)).toBe(1);
    expect(await expectDbError(rpc(OWNER, "report_data", { p_tenant: tenant, p_report: "salaries", p_from: today, p_to: today }))).toMatch(/unknown report/);
    expect(await expectDbError(rpc(OWNER, "report_data", { p_tenant: tenant, p_report: "orders", p_from: "2020-01-01", p_to: today }))).toMatch(/invalid date range/);
  });

  it("stock movement: opening, in, out and closing per item", async () => {
    await sql("select app.post_movement($1, $2, app.default_location($1), 'opening', 5000, 'kg', 1, null, null, null, null)", [tenant, acid]);
    // The ledger is append-only; back-date the opening entry with triggers off, as a fixture.
    await sql("set session_replication_role = replica");
    await sql("update stock_movements set occurred_at = now() - interval '10 days' where item_id = $1", [acid]);
    await sql("set session_replication_role = origin");
    await sql("select app.post_movement($1, $2, app.default_location($1), 'issue', 1200, 'kg', -1, 'Plant', null, null, null)", [tenant, acid]);
    const r = await rpc<{ sections: { items: Record<string, unknown>[] } }>(STORE, "report_data", { p_tenant: tenant, p_report: "stock_movement", p_from: daysAgo(5), p_to: today });
    expect(r.sections.items.map((i) => [i.item, Number(i.opening), Number(i.inward), Number(i.outward), Number(i.closing)])).toEqual([
      ["Sulphuric Acid 98%", 5000, 0, 1200, 3800],
    ]);
  });

  it("exports are permission-checked and logged; the full export is for the owner only (DATA-07)", async () => {
    await rpc(ACCOUNTS, "record_export", { p_tenant: tenant, p_entity: "report:collections", p_row_count: 3 });
    expect(await expectDbError(rpc(SALES, "record_export", { p_tenant: tenant, p_entity: "report:collections", p_row_count: 3 }))).toMatch(/permission denied/);
    expect(await expectDbError(rpc(ADMIN, "record_export", { p_tenant: tenant, p_entity: "all", p_row_count: 1 }))).toMatch(/only an owner/);
    await rpc(OWNER, "record_export", { p_tenant: tenant, p_entity: "all", p_row_count: 900 });
    const log = await select<{ entity_type: string }>(OWNER, "select entity_type from audit_events where action = 'export' order by id");
    expect(log.map((l) => l.entity_type)).toEqual(["report:collections", "all"]);
  });
});

describe("dashboard overview (DASH-02/03)", () => {
  it("gives each role only the blocks it may see, and filters by person", async () => {
    await rpc(OWNER, "create_receivable", { p_customer: customer, p_invoice_ref: "INV-9", p_invoice_date: daysAgo(10), p_due_date: daysAgo(5), p_amount_paise: 50_000_00 });
    await rpc(SALES, "create_enquiry", { p_tenant: tenant, p: JSON.stringify({ customer_id: customer, requirement: "Acid 10 MT", next_follow_up_on: daysAgo(1) }) });
    const all = await rpc<Record<string, Record<string, unknown>>>(OWNER, "dashboard_overview", { p_tenant: tenant, p_from: daysAgo(30), p_to: today });
    expect(Object.keys(all).sort()).toEqual(["collections", "enquiries", "from", "orders", "quotations", "stock", "to"]);
    expect(Number(all.collections.overdue_paise)).toBe(50_000_00);
    expect(all.enquiries).toMatchObject({ open: 1, follow_ups_due: 1, new_in_period: 1 });

    const store = await rpc<Record<string, unknown>>(STORE, "dashboard_overview", { p_tenant: tenant, p_from: daysAgo(30), p_to: today });
    expect(Object.keys(store).sort()).toEqual(["from", "orders", "stock", "to"]);

    // Filtered to the store member (who owns no customers or enquiries): nothing of theirs is open.
    const mine = await rpc<Record<string, Record<string, unknown>>>(OWNER, "dashboard_overview", { p_tenant: tenant, p_from: daysAgo(30), p_to: today, p_person: STORE });
    expect(Number(mine.collections.overdue_paise)).toBe(0);
    expect(mine.enquiries).toMatchObject({ open: 0 });
    expect(await expectDbError(rpc(OTHER, "dashboard_overview", { p_tenant: tenant, p_from: null, p_to: null }))).toMatch(/permission denied/);
  });

  it("a sales executive sees only their own figures, whoever they ask for", async () => {
    await rpc(OWNER, "create_enquiry", { p_tenant: tenant, p: JSON.stringify({ customer_id: customer, requirement: "Soda ash 2 MT", next_follow_up_on: "2099-01-01" }) });
    await rpc(SALES, "create_enquiry", { p_tenant: tenant, p: JSON.stringify({ customer_id: customer, requirement: "Acid 4 MT", next_follow_up_on: "2099-01-01" }) });
    const range = { p_tenant: tenant, p_from: daysAgo(30), p_to: today };
    const team = await rpc<Record<string, Record<string, unknown>>>(OWNER, "dashboard_overview", range);
    expect(team.enquiries).toMatchObject({ open: 2 });
    for (const person of [null, OWNER]) {
      const own = await rpc<Record<string, Record<string, unknown>>>(SALES, "dashboard_overview", { ...range, p_person: person });
      expect(own.enquiries).toMatchObject({ open: 1 });
      const funnel = await rpc<{ totals: Record<string, unknown> }>(SALES, "report_data", { ...range, p_report: "funnel", p_person: person });
      expect(funnel.totals).toMatchObject({ total: 1 });
    }
  });
});

describe("MFA for owners and admins (PLAT-06)", () => {
  it("only an owner who has passed MFA can require it", async () => {
    expect(await expectDbError(rpcAal(ADMIN, "aal2", "set_mfa_required", { p_tenant: tenant, p_required: true }))).toMatch(/only an owner/);
    expect(await expectDbError(rpcAal(OWNER, "aal1", "set_mfa_required", { p_tenant: tenant, p_required: true }))).toMatch(/authenticator app first/);
    await rpcAal(OWNER, "aal2", "set_mfa_required", { p_tenant: tenant, p_required: true });
  });

  it("once required, owners and admins on a single-factor session hold no permissions; other roles are unaffected", async () => {
    await rpcAal(OWNER, "aal2", "set_mfa_required", { p_tenant: tenant, p_required: true });
    expect(await withAal(ADMIN, "aal1", async () => (await db.query("select id from customers")).rows)).toEqual([]);
    expect(await expectDbError(rpcAal(ADMIN, "aal1", "create_customer", { p_tenant: tenant, p: JSON.stringify({ name: "Shah Traders" }) }))).toMatch(/permission denied/);
    expect(await withAal(ADMIN, "aal2", async () => (await db.query("select id from customers")).rows)).toHaveLength(1);
    // Accounts is not asked for MFA.
    expect(await withAal(ACCOUNTS, "aal1", async () => (await db.query("select id from customers")).rows)).toHaveLength(1);
    // The owner can still see their own membership (to be sent to the MFA screen), and turn it off after verifying.
    expect(await withAal(OWNER, "aal1", async () => (await db.query("select role from memberships where user_id = $1", [OWNER])).rows)).toHaveLength(1);
    await rpcAal(OWNER, "aal2", "set_mfa_required", { p_tenant: tenant, p_required: false });
    expect(await withAal(ADMIN, "aal1", async () => (await db.query("select id from customers")).rows)).toHaveLength(1);
  });

  it("background work acting as a user (no aal claim) is not blocked", async () => {
    await rpcAal(OWNER, "aal2", "set_mfa_required", { p_tenant: tenant, p_required: true });
    expect(await asUser(db, OWNER, async () => (await db.query<{ ok: boolean }>("select app.has_permission($1, 'customers.view') as ok", [tenant])).rows[0].ok)).toBe(true);
  });
});

describe("AI usage limits (AI-04, AI-05)", () => {
  it("counts the caller's own drafts in the last hour", async () => {
    await rpc(SALES, "log_ai_request", { p_tenant: tenant, p: JSON.stringify({ feature: "draft", provider: "basic", status: "ok" }) });
    await rpc(SALES, "log_ai_request", { p_tenant: tenant, p: JSON.stringify({ feature: "import_mapping", provider: "basic", status: "ok" }) });
    expect(await rpc(SALES, "my_ai_usage_last_hour", { p_tenant: tenant, p_feature: "draft" })).toBe(1);
    expect(await rpc(OWNER, "my_ai_usage_last_hour", { p_tenant: tenant, p_feature: "draft" })).toBe(0);
  });
});
