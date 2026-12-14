import { createHash, randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { LogEmailProvider } from "@/lib/email/provider";
import type { Rpc } from "@/lib/whatsapp/bot";
import { LogProvider } from "@/lib/whatsapp/provider";
import { sendDue, type WorkerDeps } from "@/lib/worker/run";
import { asUser, createTestDb, createUser, expectDbError, rpcAs, selectAs, type TestDb } from "./harness";

/** Phase 9: attachments, email, document settings, onboarding, security events, global search. */
const OWNER = "00000000-0000-0000-0000-00000000000a";
const STORE = "00000000-0000-0000-0000-0000000000c1";
const OTHER_OWNER = "00000000-0000-0000-0000-00000000000b";
const NEWCOMER = "00000000-0000-0000-0000-0000000000e1";
const KEY = randomBytes(32).toString("base64url");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

let db: TestDb;
let tenant: string;
let otherTenant: string;
let customer: string;

const rpc = <T = unknown>(user: string | null, fn: string, args: Record<string, unknown>) => rpcAs<T>(db, user, fn, args);
const select = <T>(user: string | null, q: string, params: unknown[] = []) => selectAs<T>(db, user, q, params);
const sql = async (q: string, p: unknown[] = []) => { await db.query("reset role"); return (await db.query(q, p)).rows as Record<string, unknown>[]; };

beforeEach(async () => {
  db = await createTestDb();
  await createUser(db, OWNER, "919825041820");
  await createUser(db, STORE, "919724166302");
  await createUser(db, OTHER_OWNER, "919879211408");
  await createUser(db, NEWCOMER, null, "meena@patel.example");
  await db.query("insert into app.worker_keys (key_hash) values ($1)", [sha(KEY)]);
  tenant = await rpc<string>(OWNER, "create_tenant", { p_name: "Ankleshwar ChemWorks" });
  otherTenant = await rpc<string>(OTHER_OWNER, "create_tenant", { p_name: "Vapi Polymers" });
  await rpc(OWNER, "create_invitation", { p_tenant: tenant, p_phone: "919724166302", p_email: null, p_role: "store", p_token_hash: sha("store") });
  await rpc(STORE, "accept_invitation", { p_token_hash: sha("store") });
  customer = await rpc<string>(OWNER, "create_customer", {
    p_tenant: tenant,
    p: JSON.stringify({ name: "Patel Chemicals", city: "Ankleshwar", preferred_locale: "en", contact: { name: "Ketanbhai", phone: "919825133410", email: "accounts@patel.example" } }),
  });
  await rpc(OWNER, "create_receivable", { p_customer: customer, p_invoice_ref: "INV-2207", p_invoice_date: "2026-09-01", p_due_date: "2026-10-01", p_amount_paise: 185_000_00 });
}, 30_000);

describe("attachments (DATA-06)", () => {
  /** What Storage does on upload: an object row, inserted as the user, subject to the bucket policy. */
  const upload = (user: string, path: string, size = 120_000, mimetype = "application/pdf") =>
    asUser(db, user, () => db.query("insert into storage.objects (bucket_id, name, owner, metadata) values ('attachments', $1, $2, $3)",
      [path, user, JSON.stringify({ size, mimetype })]));
  const begin = (user: string, extra: Record<string, unknown> = {}) =>
    rpc<{ id: string; path: string }>(user, "begin_attachment", {
      p_tenant: tenant, p_entity_type: "customer", p_entity_id: customer, p_file_name: "PO-4471.pdf", p_mime: "application/pdf", p_size: 120_000, ...extra,
    });

  it("goes pending → uploaded → ready, and only then is listed", async () => {
    const { id, path } = await begin(OWNER);
    expect(path).toBe(`${tenant}/customer/${customer}/${id}`);
    expect(await select(OWNER, "select id from attachments")).toEqual([]);
    expect(await expectDbError(rpc(OWNER, "finish_attachment", { p_attachment: id }))).toMatch(/file not uploaded/);

    await upload(OWNER, path);
    await rpc(OWNER, "finish_attachment", { p_attachment: id });
    const rows = await select<{ file_name: string; size_bytes: string; status: string }>(OWNER, "select file_name, size_bytes, status from attachments");
    expect(rows.map((r) => [r.file_name, Number(r.size_bytes), r.status])).toEqual([["PO-4471.pdf", 120_000, "ready"]]);
    // Finishing twice is harmless.
    await rpc(OWNER, "finish_attachment", { p_attachment: id });
  });

  it("Storage accepts only the reserved path, from the person who reserved it", async () => {
    const { path } = await begin(OWNER);
    expect(await expectDbError(upload(STORE, path))).toMatch(/row-level security/);
    expect(await expectDbError(upload(OWNER, `${tenant}/customer/${customer}/made-up`))).toMatch(/row-level security/);
    await upload(OWNER, path);
  });

  it("trusts the size and type Storage recorded, not the browser's claim", async () => {
    const big = await begin(OWNER);
    await upload(OWNER, big.path, 50 * 1024 * 1024);
    expect(await expectDbError(rpc(OWNER, "finish_attachment", { p_attachment: big.id }))).toMatch(/file too large/);
    const exe = await begin(OWNER);
    await upload(OWNER, exe.path, 1000, "application/x-msdownload");
    expect(await expectDbError(rpc(OWNER, "finish_attachment", { p_attachment: exe.id }))).toMatch(/file type not allowed/);
    expect(await expectDbError(begin(OWNER, { p_mime: "application/x-msdownload" }))).toMatch(/file type not allowed/);
    expect(await expectDbError(begin(OWNER, { p_size: 11 * 1024 * 1024 }))).toMatch(/file too large/);
  });

  it("follows the record's permissions: store may view customer files but not add or remove them", async () => {
    const { id, path } = await begin(OWNER);
    await upload(OWNER, path);
    await rpc(OWNER, "finish_attachment", { p_attachment: id });

    expect(await select(STORE, "select id from attachments")).toHaveLength(1);
    expect(await select(STORE, "select name from storage.objects")).toHaveLength(1); // signed download allowed
    expect(await expectDbError(begin(STORE))).toMatch(/permission denied/);
    expect(await expectDbError(rpc(STORE, "remove_attachment", { p_attachment: id, p_reason: "x" }))).toMatch(/permission denied/);
  });

  it("is invisible to other companies, and cannot be attached to their records", async () => {
    const { id, path } = await begin(OWNER);
    await upload(OWNER, path);
    await rpc(OWNER, "finish_attachment", { p_attachment: id });
    expect(await select(OTHER_OWNER, "select id from attachments")).toEqual([]);
    expect(await select(OTHER_OWNER, "select name from storage.objects")).toEqual([]);
    expect(await expectDbError(rpc(OTHER_OWNER, "begin_attachment", {
      p_tenant: otherTenant, p_entity_type: "customer", p_entity_id: customer, p_file_name: "x.pdf", p_mime: "application/pdf", p_size: 10,
    }))).toMatch(/record not found/);
    expect(await expectDbError(rpc(OTHER_OWNER, "begin_attachment", {
      p_tenant: tenant, p_entity_type: "customer", p_entity_id: customer, p_file_name: "x.pdf", p_mime: "application/pdf", p_size: 10,
    }))).toMatch(/permission denied/);
  });

  it("removing hides the file but keeps the record and who removed it", async () => {
    const { id, path } = await begin(OWNER);
    await upload(OWNER, path);
    await rpc(OWNER, "finish_attachment", { p_attachment: id });
    await rpc(OWNER, "remove_attachment", { p_attachment: id, p_reason: "Wrong customer" });
    expect(await select(OWNER, "select id from attachments")).toEqual([]);
    expect(await select(OWNER, "select name from storage.objects")).toEqual([]);
    const [row] = await sql("select status, removed_by, remove_reason from attachments where id = $1", [id]);
    expect(row).toEqual({ status: "removed", removed_by: OWNER, remove_reason: "Wrong customer" });
  });
});

describe("email (NOT-03)", () => {
  let email: LogEmailProvider;
  let deps: WorkerDeps;
  beforeEach(() => {
    email = new LogEmailProvider();
    const rpcWorker: Rpc = (fn, args) => rpcAs(db, null, fn, { p_key: KEY, ...args });
    deps = { rpc: rpcWorker, provider: new LogProvider(), appUrl: "https://leo.test", botNumberId: null, costPaise: 12, email };
  });

  it("emails an invitation whose link lets the invited person join; the raw token is stored nowhere", async () => {
    const invitation = await rpc<string>(OWNER, "create_invitation", {
      p_tenant: tenant, p_phone: null, p_email: "Meena@Patel.example", p_role: "accounts", p_token_hash: sha("shown-to-owner"),
    });
    await rpc(OWNER, "queue_invite_email", { p_invitation: invitation });
    expect(await sendDue(deps, 1)).toEqual({ sent: 1, failed: 0 });

    const [mail] = email.sent;
    expect(mail).toMatchObject({ to: "meena@patel.example", fromName: "Leo Industrial OS" });
    expect(mail.subject).toContain("Ankleshwar ChemWorks");
    expect(mail.text).toContain("as Accounts & collections");
    const token = mail.text.match(/https:\/\/leo\.test\/invite\/([A-Za-z0-9_-]{43})/)![1];
    expect(JSON.stringify(await sql("select * from messages"))).not.toContain(token);
    expect(JSON.stringify(await sql("select * from audit_events"))).not.toContain(sha(token));

    expect(await rpc(NEWCOMER, "accept_invitation", { p_token_hash: sha(token) })).toBe(tenant);
    const [m] = await sql("select role from memberships where user_id = $1", [NEWCOMER]);
    expect(m.role).toBe("accounts");
  });

  it("only users.manage may email invitations, and only to invitations with an email address", async () => {
    const byPhone = await rpc<string>(OWNER, "create_invitation", {
      p_tenant: tenant, p_phone: "919909455219", p_email: null, p_role: "accounts", p_token_hash: sha("p"),
    });
    expect(await expectDbError(rpc(OWNER, "queue_invite_email", { p_invitation: byPhone }))).toMatch(/no email address/);
    expect(await expectDbError(rpc(STORE, "queue_invite_email", { p_invitation: byPhone }))).toMatch(/permission denied/);
  });

  it("emails a statement with a working statement link to the customer's email contact", async () => {
    await rpc(OWNER, "queue_statement_email", { p_customer: customer, p_contact: null });
    expect(await sendDue(deps, 1)).toEqual({ sent: 1, failed: 0 });
    const [mail] = email.sent;
    expect(mail).toMatchObject({ to: "accounts@patel.example", fromName: "Ankleshwar ChemWorks via Leo" });
    expect(mail.text).toContain("Dear Ketanbhai,");
    expect(mail.text).toContain("Outstanding: ₹1,85,000");
    expect(mail.text).toContain("INV-2207");
    expect(mail.html).toContain("INV-2207");
    const token = mail.text.match(/https:\/\/leo\.test\/s\/([A-Za-z0-9_-]{43})/)![1];
    const statement = await rpc<{ customer: string }>(null, "public_statement", { p_token: token, p_ip_hash: null });
    expect(statement).toMatchObject({ customer: "Patel Chemicals" });
    // Logged on the customer's message history like a WhatsApp statement.
    const [msg] = await select<{ channel: string; status: string; kind: string }>(OWNER, "select channel, status, kind from messages where customer_id = $1", [customer]);
    expect(msg).toEqual({ channel: "email", status: "sent", kind: "statement" });
  });

  it("refuses customers without an email address, and permission is checked", async () => {
    const noEmail = await rpc<string>(OWNER, "create_customer", { p_tenant: tenant, p: JSON.stringify({ name: "Mehta Traders" }) });
    expect(await expectDbError(rpc(OWNER, "queue_statement_email", { p_customer: noEmail, p_contact: null }))).toMatch(/no email address/);
    expect(await expectDbError(rpc(STORE, "queue_statement_email", { p_customer: customer, p_contact: null }))).toMatch(/permission denied/);
  });

  it("without email settings the email fails at once and the sender is told; the business action stands", async () => {
    await rpc(OWNER, "queue_statement_email", { p_customer: customer, p_contact: null });
    expect(await sendDue({ ...deps, email: null }, 1)).toEqual({ sent: 0, failed: 1 });
    const [m] = await sql("select status, error from messages");
    expect(m).toMatchObject({ status: "failed" });
    expect(String(m.error)).toMatch(/email is not configured/);
    expect(await select(OWNER, "select kind from notifications where kind = 'message_failed'")).toHaveLength(1);
  });
});

describe("document settings (PLAT-05)", () => {
  it("saves units, tax display and default PO terms; new POs get the terms", async () => {
    await rpc(OWNER, "update_document_settings", {
      p_tenant: tenant, p: JSON.stringify({ units: ["kg", " drum ", "kg", "IBC"], tax_display: "summary", default_po_terms: "Delivery to GIDC Ankleshwar." }),
    });
    const [t] = await sql("select units, tax_display, default_po_terms from tenants where id = $1", [tenant]);
    expect(t).toEqual({ units: ["IBC", "drum", "kg"], tax_display: "summary", default_po_terms: "Delivery to GIDC Ankleshwar." });

    const supplier = await rpc<string>(OWNER, "save_supplier", { p_tenant: tenant, p_supplier: null, p: JSON.stringify({ name: "GACL Dahej" }) });
    const item = await rpc<string>(OWNER, "save_item", { p_tenant: tenant, p_item: null, p: JSON.stringify({ name: "Caustic Soda", unit: "kg" }) });
    const po = await rpc<string>(OWNER, "save_purchase_order", {
      p_tenant: tenant, p_po: null, p: JSON.stringify({ supplier_id: supplier, lines: [{ item_id: item, qty: 10, unit: "kg", rate_paise: 1000 }] }),
    });
    const [row] = await sql("select terms from purchase_orders where id = $1", [po]);
    expect(row.terms).toBe("Delivery to GIDC Ankleshwar.");
  });

  it("rejects bad values and people without settings.manage", async () => {
    expect(await expectDbError(rpc(OWNER, "update_document_settings", { p_tenant: tenant, p: JSON.stringify({ tax_display: "fancy" }) }))).toMatch(/invalid tax display/);
    expect(await expectDbError(rpc(OWNER, "update_document_settings", { p_tenant: tenant, p: JSON.stringify({ units: ["a-very-long-unit-name"] }) }))).toMatch(/invalid units/);
    expect(await expectDbError(rpc(OWNER, "update_document_settings", { p_tenant: tenant, p: JSON.stringify({ units: [] }) }))).toMatch(/invalid units/);
    expect(await expectDbError(rpc(STORE, "update_document_settings", { p_tenant: tenant, p: JSON.stringify({ tax_display: "summary" }) }))).toMatch(/permission denied/);
  });
});

describe("onboarding checklist (PLAT-07)", () => {
  it("is derived from what the company has actually done", async () => {
    const fresh = await rpc<Record<string, boolean>>(OTHER_OWNER, "onboarding_progress", { p_tenant: otherTenant });
    expect(fresh).toEqual({ dismissed: false, company: false, tally: false, team: false, whatsapp: false, reminder: false });

    // Ankleshwar: an invoice was entered (no Tally needed) and the team was invited.
    const progress = await rpc<Record<string, boolean>>(OWNER, "onboarding_progress", { p_tenant: tenant });
    expect(progress).toMatchObject({ tally: true, team: true, whatsapp: false, reminder: false });

    await rpc(OWNER, "update_messaging_settings", { p_tenant: tenant, p: JSON.stringify({ wa_phone_number_id: "20011" }) });
    await rpc(OWNER, "set_onboarding_dismissed", { p_tenant: tenant, p_dismissed: true });
    expect(await rpc(OWNER, "onboarding_progress", { p_tenant: tenant })).toMatchObject({ whatsapp: true, dismissed: true });
  });

  it("is for owners and admins only", async () => {
    expect(await expectDbError(rpc(STORE, "onboarding_progress", { p_tenant: tenant }))).toMatch(/permission denied/);
    expect(await expectDbError(rpc(STORE, "set_onboarding_dismissed", { p_tenant: tenant, p_dismissed: true }))).toMatch(/permission denied/);
  });
});

describe("security events (AUD-03)", () => {
  const events = (user: string, tenantId: string) =>
    select<{ action: string; actor_id: string; after: { method: string } }>(user, "select action, actor_id, after from audit_events where tenant_id = $1 and entity_type = 'session' order by id", [tenantId]);

  it("records sign-ins in each company the person belongs to, once per sign-in", async () => {
    await rpc(STORE, "record_sign_in", { p_method: "phone" });
    await rpc(STORE, "record_sign_in", { p_method: "phone" }); // page reload a second later
    expect(await events(OWNER, tenant)).toEqual([{ action: "sign_in", actor_id: STORE, after: { method: "phone" } }]);
    expect(await events(OTHER_OWNER, otherTenant)).toEqual([]);
  });

  it("records failed sign-ins for a known person without revealing anything to the caller", async () => {
    // Same empty answer whether or not the person exists.
    const known = await rpc(null, "record_sign_in_failure", { p_identifier: "+91 97241 66302", p_method: "phone" });
    const unknown = await rpc(null, "record_sign_in_failure", { p_identifier: "nobody@nowhere.example", p_method: "email" });
    expect(known).toEqual(unknown);
    expect(await events(OWNER, tenant)).toEqual([{ action: "sign_in_failed", actor_id: STORE, after: { method: "phone" } }]);
  });

  it("caps failed-sign-in entries so the log cannot be flooded", async () => {
    for (let i = 0; i < 25; i++) await rpc(null, "record_sign_in_failure", { p_identifier: "919724166302", p_method: "phone" });
    expect(await events(OWNER, tenant)).toHaveLength(20);
  });

  it("only members with audit.view can read them", async () => {
    await rpc(STORE, "record_sign_in", { p_method: "phone" });
    expect(await events(STORE, tenant)).toEqual([]);
  });
});

describe("global search (DATA-05)", () => {
  type Hit = { type: string; id: string; title: string; subtitle: string };
  const search = (user: string, q: string, t = tenant) => rpc<Hit[]>(user, "global_search", { p_tenant: t, p_q: q, p_limit: 5 });

  beforeEach(async () => {
    await rpc(OWNER, "save_supplier", { p_tenant: tenant, p_supplier: null, p: JSON.stringify({ name: "Patel Packaging", city: "Vapi" }) });
    await rpc(OWNER, "save_item", { p_tenant: tenant, p_item: null, p: JSON.stringify({ name: "Patel Blend 40", sku: "PB-40", unit: "kg" }) });
  });

  it("finds customers, suppliers and items by name, and invoices by number", async () => {
    const hits = await search(OWNER, "patel");
    expect(hits.map((h) => [h.type, h.title])).toEqual(expect.arrayContaining([
      ["customer", "Patel Chemicals"], ["supplier", "Patel Packaging"], ["item", "Patel Blend 40"],
    ]));
    expect((await search(OWNER, "2207")).map((h) => [h.type, h.title])).toEqual([["invoice", "INV-2207"]]);
    // A customer's contact phone number finds the customer.
    expect((await search(OWNER, "98251 33410")).map((h) => h.title)).toEqual(["Patel Chemicals"]);
  });

  it("shows only what the person may see", async () => {
    // Store sees customers, suppliers (job work) and items, but not invoices.
    const hits = await search(STORE, "patel");
    expect(new Set(hits.map((h) => h.type))).toEqual(new Set(["customer", "supplier", "item"]));
    expect(await search(STORE, "2207")).toEqual([]);
    expect(await search(OTHER_OWNER, "patel")).toEqual([]);
    expect(await search(OTHER_OWNER, "patel", otherTenant)).toEqual([]);
  });

  it("treats wildcard characters literally and ignores very short queries", async () => {
    expect(await search(OWNER, "%")).toEqual([]);
    expect(await search(OWNER, "%%")).toEqual([]);
    expect(await search(OWNER, "_a")).toEqual([]);
  });
});
