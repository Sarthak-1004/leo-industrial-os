import { createHash, randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { createTestDb, createUser, expectDbError, rpcAs, selectAs, type TestDb } from "./harness";

const OWNER = "00000000-0000-0000-0000-00000000000a";
const OTHER = "00000000-0000-0000-0000-00000000000b";
const ACCOUNTS = "00000000-0000-0000-0000-0000000000c1";
const STORE = "00000000-0000-0000-0000-0000000000c2";
const WORKER_KEY = randomBytes(32).toString("base64url");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

let db: TestDb;
let tenant: string;
let customer: string;
let contact: string;
let today: string;

const rpc = <T = unknown>(user: string | null, fn: string, args: Record<string, unknown>) => rpcAs<T>(db, user, fn, args);
const select = <T>(user: string | null, sql: string, params: unknown[] = []) => selectAs<T>(db, user, sql, params);
const asOwnerDb = async (sql: string, params: unknown[] = []) => { await db.query("reset role"); return (await db.query(sql, params)).rows as Record<string, unknown>[]; };
const daysAgo = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

async function join(user: string, phone: string, role: string) {
  const hash = sha(`inv-${user}`);
  await rpc(OWNER, "create_invitation", { p_tenant: tenant, p_phone: phone, p_email: null, p_role: role, p_token_hash: hash });
  await rpc(user, "accept_invitation", { p_token_hash: hash });
}

async function connectWhatsApp() {
  await rpc(OWNER, "update_messaging_settings", { p_tenant: tenant, p: JSON.stringify({ wa_phone_number_id: "1098765432", wa_display_number: "919825000000", upi_vpa: "ankleshwarchem@hdfcbank" }) });
}

const reminder = (user = OWNER, contactId: string | null = contact) =>
  rpc<string>(user, "queue_reminder", { p_customer: customer, p_contact: contactId, p_tone: "polite", p_language: null, p_receivables: null, p_send_at: null });
const message = async (id: string) => (await asOwnerDb("select * from messages where id = $1", [id]))[0];

beforeEach(async () => {
  db = await createTestDb();
  await createUser(db, OWNER, "919825041820");
  await createUser(db, OTHER, "919879211408");
  await createUser(db, ACCOUNTS, "919909455219");
  await createUser(db, STORE, "919724166302");
  await db.query("insert into app.worker_keys (key_hash) values ($1)", [sha(WORKER_KEY)]);
  tenant = await rpc<string>(OWNER, "create_tenant", { p_name: "Ankleshwar ChemWorks" });
  await rpc(OTHER, "create_tenant", { p_name: "Vapi Polymers" });
  await join(ACCOUNTS, "919909455219", "accounts");
  await join(STORE, "919724166302", "store");
  const [{ d }] = await select<{ d: Date }>(OWNER, "select app.tenant_today($1) as d", [tenant]);
  today = new Date(d).toISOString().slice(0, 10);
  customer = await rpc<string>(OWNER, "create_customer", { p_tenant: tenant, p: JSON.stringify({ name: "Patel Chemicals", preferred_locale: "gu", contact: { name: "Ketanbhai", phone: "919825133410", whatsapp_opt_in: true } }) });
  [{ id: contact }] = await select<{ id: string }>(OWNER, "select id from customer_contacts where customer_id = $1", [customer]);
  await rpc(OWNER, "create_receivable", { p_customer: customer, p_invoice_ref: "INV-1", p_invoice_date: daysAgo(40), p_due_date: daysAgo(10), p_amount_paise: 285_000_00 });
}, 30_000);

describe("consent (WA-06)", () => {
  it("blocks and logs when the company has no WhatsApp number", async () => {
    const m = await message(await reminder());
    expect(m).toMatchObject({ status: "blocked", block_reason: "no_number" });
  });

  it("blocks contacts without consent, and queues for consenting contacts", async () => {
    await connectWhatsApp();
    const other = await rpc<string>(OWNER, "save_contact", { p_customer: customer, p_contact: null, p: JSON.stringify({ phone: "919825999999", whatsapp_opt_in: false }) });
    expect(await message(await reminder(OWNER, other))).toMatchObject({ status: "blocked", block_reason: "no_consent" });
    const ok = await message(await reminder());
    expect(ok).toMatchObject({ status: "queued", to_phone: "919825133410", language: "gu", template: "payment_reminder_polite" });
    expect(ok.params).toMatchObject({ customer_name: "Patel Chemicals", total_paise: 285_000_00, overdue_paise: 285_000_00, has_upi: true });
  });

  it("STOP opts the number out immediately, blocks queued messages, and START opts back in", async () => {
    await connectWhatsApp();
    const queued = await reminder();
    const r = await rpc<{ action: string }>(null, "worker_inbound_customer", { p_key: WORKER_KEY, p_phone_number_id: "1098765432", p_from: "919825133410", p_text: " Stop ", p_provider_id: "wamid.1" });
    expect(r.action).toBe("opted_out");
    expect(await message(queued)).toMatchObject({ status: "blocked", block_reason: "opted_out" });
    expect(await message(await reminder())).toMatchObject({ status: "blocked", block_reason: "opted_out" });
    // The same webhook delivered twice is handled once.
    expect((await rpc<{ action: string }>(null, "worker_inbound_customer", { p_key: WORKER_KEY, p_phone_number_id: "1098765432", p_from: "919825133410", p_text: "stop", p_provider_id: "wamid.1" })).action).toBe("duplicate");

    await rpc(null, "worker_inbound_customer", { p_key: WORKER_KEY, p_phone_number_id: "1098765432", p_from: "919825133410", p_text: "START", p_provider_id: "wamid.2" });
    expect(await message(await reminder())).toMatchObject({ status: "queued" });
  });

  it("paused customers get no reminders", async () => {
    await connectWhatsApp();
    await rpc(OWNER, "set_reminders_paused", { p_customer: customer, p_paused: true });
    expect(await message(await reminder())).toMatchObject({ status: "blocked", block_reason: "paused" });
  });
});

describe("permissions and isolation", () => {
  it("only roles with reminders.send can send; other companies see nothing", async () => {
    await connectWhatsApp();
    expect(await expectDbError(reminder(STORE))).toContain("permission denied");
    expect(await expectDbError(reminder(OTHER))).toContain("permission denied");
    const id = await reminder(ACCOUNTS);
    expect(await select(OTHER, "select id from messages where id = $1", [id])).toEqual([]);
    expect(await select(STORE, "select id from messages where id = $1", [id])).toEqual([]);
  });

  it("the worker functions refuse a wrong key, and anon cannot read messages", async () => {
    expect(await expectDbError(rpc(null, "worker_tick", { p_key: randomBytes(32).toString("base64url") }))).toContain("invalid worker key");
    expect(await expectDbError(select(null, "select * from messages"))).toContain("permission denied");
  });
});

describe("quiet hours (COL-07)", () => {
  it("moves sends in the 19:00–09:00 window to 09:00 the next morning, tenant time", async () => {
    const at = async (iso: string) => {
      const [r] = await asOwnerDb("select app.next_send_time($1, $2::timestamptz) as t", [tenant, iso]);
      return new Date(r.t as string).toISOString();
    };
    expect(await at("2026-12-12T15:00:00Z")).toBe("2026-12-13T03:30:00.000Z"); // 20:30 IST → 09:00 next day
    expect(await at("2026-12-12T00:30:00Z")).toBe("2026-12-12T03:30:00.000Z"); // 06:00 IST → 09:00 same day
    expect(await at("2026-12-12T06:00:00Z")).toBe("2026-12-12T06:00:00.000Z"); // 11:30 IST → now
  });
});

describe("automatic reminders (COL-07)", () => {
  it("need a reviewed activation, then send once per customer per day", async () => {
    await connectWhatsApp();
    expect(await expectDbError(rpc(OWNER, "save_reminder_rules", { p_tenant: tenant, p_offsets: "{0,10}", p_tone: "polite", p_active: true, p_reviewed: false }))).toContain("review");
    const preview = await select<{ customer_name: string; blocked_reason: string | null }>(OWNER, "select customer_name, blocked_reason from preview_cadence($1, '{0,10}')", [tenant]);
    expect(preview).toEqual([{ customer_name: "Patel Chemicals", blocked_reason: null }]);

    await rpc(OWNER, "save_reminder_rules", { p_tenant: tenant, p_offsets: "{0,10}", p_tone: "firm", p_active: true, p_reviewed: true });
    const first = await rpc<{ reminders: number }>(null, "worker_tick", { p_key: WORKER_KEY });
    expect(first.reminders).toBe(1);
    const again = await rpc<{ reminders: number }>(null, "worker_tick", { p_key: WORKER_KEY });
    expect(again.reminders).toBe(0);
    const rows = await asOwnerDb("select template from messages where kind = 'reminder'");
    expect(rows).toEqual([{ template: "payment_reminder_firm" }]);
  });
});

describe("digests (DIG-01/02/04)", () => {
  // Today's weekly summary (Mondays) is checked separately; these look at the daily digests.
  const daily = () =>
    asOwnerDb("select user_id, template from messages where kind = 'digest' and template <> 'owner_weekly' and tenant_id = $1 order by user_id", [tenant]);

  it("figures match the dashboard summary, once per day, with a digest for each role", async () => {
    await asOwnerDb("update memberships set digest_time = '00:00' where tenant_id = $1", [tenant]);
    await rpc(null, "worker_tick", { p_key: WORKER_KEY });
    await rpc(null, "worker_tick", { p_key: WORKER_KEY });
    // Owner and accounts get collections; the store gets dispatches and stock (DIG-02). Once each.
    expect((await daily()).map((r) => [r.user_id, r.template])).toEqual([
      [OWNER, "owner_digest"], [ACCOUNTS, "accounts_digest"], [STORE, "store_digest"],
    ]);
    const [digest] = await asOwnerDb("select params, template, to_phone from messages where kind = 'digest' and template = 'owner_digest' and user_id = $1", [OWNER]);
    const summary = await rpc(OWNER, "collections_summary", { p_tenant: tenant });
    expect(digest).toMatchObject({ template: "owner_digest", to_phone: "919825041820" });
    expect((digest.params as { summary: unknown }).summary).toEqual(summary);
    const [store] = await asOwnerDb("select params from messages where kind = 'digest' and user_id = $1", [STORE]);
    // The store digest carries no money figures.
    expect(Object.keys(store.params as object).sort()).toEqual(["company", "date", "dispatches_due", "due_list", "jobwork_near", "low", "low_items", "receipts_due"]);
  });

  it("respect a member turning their digest off", async () => {
    await asOwnerDb("update memberships set digest_time = '00:00' where tenant_id = $1", [tenant]);
    await rpc(ACCOUNTS, "update_my_digest", { p_tenant: tenant, p_enabled: false, p_time: null });
    await rpc(STORE, "update_my_digest", { p_tenant: tenant, p_enabled: false, p_time: null });
    await rpc(null, "worker_tick", { p_key: WORKER_KEY });
    expect((await daily()).map((r) => r.user_id)).toEqual([OWNER]);
  });

  it("sends nothing a role may not see: a store member who asks for a digest gets no collections", async () => {
    await asOwnerDb("update memberships set digest_time = '00:00' where tenant_id = $1", [tenant]);
    const [params] = await asOwnerDb("select app.digest_params($1, $2, 'store', 'owner_digest') as p", [tenant, STORE]);
    expect(params.p).toBeNull();
  });

  it("the Monday summary compares last week with the week before (DIG-04)", async () => {
    await rpc(ACCOUNTS, "record_receipt", {
      p_customer: customer, p_amount_paise: 50_000_00, p_received_on: daysAgo(3), p_mode: "upi", p_reference: "UTR1", p_notes: null, p_allocations: "[]",
    });
    const [{ p }] = await asOwnerDb("select app.weekly_params($1) as p", [tenant]);
    const w = p as Record<string, unknown>;
    expect(w).toMatchObject({ week_from: daysAgo(7), week_to: daysAgo(1), collected_week_paise: 50_000_00, collected_prev_paise: 0 });
    expect(Object.keys(w)).toEqual(expect.arrayContaining(["collected_week_paise", "collected_prev_paise", "orders_week_paise", "enquiries_week", "summary"]));
    // On a Monday the owner also gets it, once.
    const [{ dow }] = await asOwnerDb("select extract(isodow from app.tenant_today($1))::int as dow", [tenant]);
    await asOwnerDb("update memberships set digest_time = '00:00' where tenant_id = $1", [tenant]);
    await rpc(null, "worker_tick", { p_key: WORKER_KEY });
    await rpc(null, "worker_tick", { p_key: WORKER_KEY });
    const weekly = await asOwnerDb("select user_id from messages where template = 'owner_weekly' and tenant_id = $1", [tenant]);
    expect(weekly.map((r) => r.user_id)).toEqual(dow === 1 ? [OWNER] : []);
  });
});

describe("sending (worker)", () => {
  it("claims due messages, retries with backoff, and notifies the sender on permanent failure (WA-09)", async () => {
    await connectWhatsApp();
    const id = await reminder(ACCOUNTS);
    await asOwnerDb("update messages set send_after = now() - interval '1 minute' where id = $1", [id]);
    const claimed = await rpc<{ id: string; phone_number_id: string }[]>(null, "worker_claim", { p_key: WORKER_KEY, p_limit: 10 });
    expect(claimed.map((c) => [c.id, c.phone_number_id])).toEqual([[id, "1098765432"]]);
    expect(await rpc(null, "worker_claim", { p_key: WORKER_KEY, p_limit: 10 })).toEqual([]); // leased

    await rpc(null, "worker_report", { p_key: WORKER_KEY, p_message: id, p_ok: false, p_provider_id: null, p_error: "timeout", p_permanent: false, p_cost_paise: null });
    expect(await message(id)).toMatchObject({ status: "queued", attempts: 1 });

    await asOwnerDb("update messages set send_after = now() where id = $1", [id]);
    await rpc(null, "worker_claim", { p_key: WORKER_KEY, p_limit: 10 });
    await rpc(null, "worker_report", { p_key: WORKER_KEY, p_message: id, p_ok: false, p_provider_id: null, p_error: "template rejected", p_permanent: true, p_cost_paise: null });
    expect(await message(id)).toMatchObject({ status: "failed" });
    const notes = await select<{ kind: string }>(ACCOUNTS, "select kind from notifications");
    expect(notes.map((n) => n.kind)).toContain("message_failed");
  });

  it("records sent, then delivery and read receipts without going backwards", async () => {
    await connectWhatsApp();
    const id = await reminder();
    await asOwnerDb("update messages set send_after = now() where id = $1", [id]);
    await rpc(null, "worker_claim", { p_key: WORKER_KEY, p_limit: 10 });
    await rpc(null, "worker_report", { p_key: WORKER_KEY, p_message: id, p_ok: true, p_provider_id: "wamid.out1", p_error: null, p_permanent: false, p_cost_paise: 12.5 });
    await rpc(null, "worker_status", { p_key: WORKER_KEY, p_provider_id: "wamid.out1", p_status: "read", p_error: null });
    await rpc(null, "worker_status", { p_key: WORKER_KEY, p_provider_id: "wamid.out1", p_status: "delivered", p_error: null });
    expect(await message(id)).toMatchObject({ status: "read" });
    const costs = await rpc<{ sent: number; read: number; cost_paise: number }>(OWNER, "message_costs", { p_tenant: tenant, p_month: today });
    expect(costs).toMatchObject({ sent: 1, read: 1 });
    expect(Number(costs.cost_paise)).toBe(12.5);
  });
});

describe("statement links (COL-08)", () => {
  it("show only that customer's open invoices, log views, and stop working when revoked", async () => {
    const token = randomBytes(32).toString("base64url");
    const link = await rpc<string>(ACCOUNTS, "create_statement_link", { p_customer: customer, p_token_hash: sha(token), p_days: 30 });
    const s = await rpc<{ customer: string; invoices: { ref: string; balance_paise: number }[] }>(null, "public_statement", { p_token: token, p_ip_hash: "abc" });
    expect(s.customer).toBe("Patel Chemicals");
    expect(s.invoices.map((i) => [i.ref, i.balance_paise])).toEqual([["INV-1", 285_000_00]]);
    expect(await rpc(null, "public_statement", { p_token: randomBytes(32).toString("base64url"), p_ip_hash: null })).toBeNull();
    const [l] = await select<{ view_count: number }>(OWNER, "select view_count from share_links where id = $1", [link]);
    expect(l.view_count).toBe(1);
    await rpc(OWNER, "revoke_share_link", { p_link: link });
    expect(await rpc(null, "public_statement", { p_token: token, p_ip_hash: null })).toBeNull();
    expect(await expectDbError(select(OWNER, "select token_hash from share_links"))).toContain("permission denied");
  });
});

describe("staff bot (WA-01, WA-02)", () => {
  it("unknown numbers get nothing; known users get answers within their permissions", async () => {
    expect(await rpc(null, "worker_bot_identify", { p_key: WORKER_KEY, p_phone: "919000000000" })).toBeNull();
    const me = await rpc<{ user_id: string; active_tenant: string }>(null, "worker_bot_identify", { p_key: WORKER_KEY, p_phone: "919909455219" });
    expect(me).toMatchObject({ user_id: ACCOUNTS, active_tenant: tenant });

    const balance = await rpc<{ customers: { name: string; outstanding_paise: number }[] }>(null, "worker_bot_query", { p_key: WORKER_KEY, p_user: ACCOUNTS, p_tenant: tenant, p_query: "balance", p_arg: "patel" });
    expect(balance.customers).toEqual([expect.objectContaining({ name: "Patel Chemicals", outstanding_paise: 285_000_00 })]);
    expect(await rpc(null, "worker_bot_query", { p_key: WORKER_KEY, p_user: STORE, p_tenant: tenant, p_query: "today", p_arg: null })).toEqual({ denied: true });
    // A member of another company cannot query this one.
    expect(await rpc(null, "worker_bot_query", { p_key: WORKER_KEY, p_user: OTHER, p_tenant: tenant, p_query: "overdue", p_arg: null })).toEqual({ denied: true });
    expect(await rpc(null, "worker_bot_set_tenant", { p_key: WORKER_KEY, p_user: OTHER, p_tenant: tenant })).toBe(false);
  });
});

describe("notifications (NOT-01)", () => {
  it("a new collector is notified, privately, and can mark it read", async () => {
    await rpc(OWNER, "assign_collector", { p_tenant: tenant, p_customers: `{${customer}}`, p_collector: ACCOUNTS });
    const mine = await select<{ id: string; kind: string; link: string }>(ACCOUNTS, "select id, kind, link from notifications");
    expect(mine).toEqual([expect.objectContaining({ kind: "collector_assigned", link: `/customers/${customer}` })]);
    expect(await select(OWNER, "select id from notifications")).toEqual([]);
    await rpc(ACCOUNTS, "mark_notifications_read", { p_tenant: tenant, p_ids: null });
    expect(await select(ACCOUNTS, "select id from notifications where read_at is null")).toEqual([]);
  });
});

describe("review fixes: worker", () => {
  it("a message stuck in sending after its last attempt is failed and the sender is told", async () => {
    await connectWhatsApp();
    const id = await reminder(ACCOUNTS);
    await asOwnerDb("update messages set status = 'sending', attempts = 5, locked_until = now() - interval '1 minute' where id = $1", [id]);
    const result = await rpc<{ stuck_messages_failed: number }>(null, "worker_tick_sales", { p_key: WORKER_KEY });
    expect(result.stuck_messages_failed).toBe(1);
    expect(await message(id)).toMatchObject({ status: "failed" });
    const notes = await select<{ kind: string }>(ACCOUNTS, "select kind from notifications");
    expect(notes.map((n) => n.kind)).toContain("message_failed");
  });

  it("a message still within its lease is left alone", async () => {
    await connectWhatsApp();
    const id = await reminder(ACCOUNTS);
    await asOwnerDb("update messages set status = 'sending', attempts = 5, locked_until = now() + interval '3 minutes' where id = $1", [id]);
    await rpc(null, "worker_tick_sales", { p_key: WORKER_KEY });
    expect(await message(id)).toMatchObject({ status: "sending" });
  });
});
