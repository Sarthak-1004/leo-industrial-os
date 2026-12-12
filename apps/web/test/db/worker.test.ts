import { createHash, randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { Rpc } from "@/lib/whatsapp/bot";
import { LogProvider } from "@/lib/whatsapp/provider";
import { handleWebhook, runWorker, type WorkerDeps } from "@/lib/worker/run";
import { createTestDb, createUser, rpcAs, type TestDb } from "./harness";

/** The real worker and bot against the real database (PGlite), with the log provider. */
const OWNER = "00000000-0000-0000-0000-00000000000a";
const KEY = randomBytes(32).toString("base64url");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

let db: TestDb;
let tenant: string;
let customer: string;
let provider: LogProvider;
let deps: WorkerDeps;

const owner = <T>(fn: string, args: Record<string, unknown>) => rpcAs<T>(db, OWNER, fn, args);
const sql = async (q: string, p: unknown[] = []) => { await db.query("reset role"); return (await db.query(q, p)).rows as Record<string, unknown>[]; };
const webhook = (phoneNumberId: string, entries: Record<string, unknown>) => handleWebhook(deps, { entry: [{ changes: [{ value: { metadata: { phone_number_id: phoneNumberId }, ...entries } }] }] });

beforeEach(async () => {
  db = await createTestDb();
  await createUser(db, OWNER, "919825041820");
  await db.query("insert into app.worker_keys (key_hash) values ($1)", [sha(KEY)]);
  tenant = await owner<string>("create_tenant", { p_name: "Ankleshwar ChemWorks" });
  await owner("update_messaging_settings", { p_tenant: tenant, p: JSON.stringify({ wa_phone_number_id: "20011", upi_vpa: "chem@hdfcbank" }) });
  customer = await owner<string>("create_customer", { p_tenant: tenant, p: JSON.stringify({ name: "Patel Chemicals", preferred_locale: "en", contact: { phone: "919825133410", whatsapp_opt_in: true } }) });
  await owner("create_receivable", { p_customer: customer, p_invoice_ref: "INV-1", p_invoice_date: "2026-09-01", p_due_date: "2026-10-01", p_amount_paise: 185_000_00 });
  // Digests are covered in messaging.test.ts; keep them out of these send counts.
  await sql("update memberships set digest_enabled = false");
  provider = new LogProvider();
  const rpc: Rpc = (fn, args) => rpcAs(db, null, fn, { p_key: KEY, ...args });
  deps = { rpc, provider, appUrl: "https://leo.test", botNumberId: "9999", costPaise: 12 };
}, 30_000);

describe("worker end to end", () => {
  it("sends a queued reminder with a working statement link, then tracks delivery", async () => {
    const id = await owner<string>("queue_reminder", { p_customer: customer, p_contact: null, p_tone: "polite", p_language: null, p_receivables: null, p_send_at: null });
    await sql("update messages set send_after = now() where id = $1", [id]);
    const result = await runWorker(deps);
    expect(result).toMatchObject({ sent: 1, failed: 0 });

    const [out] = provider.sent;
    expect(out).toMatchObject({ from: "20011", to: "919825133410" });
    expect(out.text).toContain("₹1,85,000 is outstanding");
    const token = out.text.match(/https:\/\/leo\.test\/s\/([A-Za-z0-9_-]{43})/)![1];
    const statement = await rpcAs<{ customer: string; upi_vpa: string }>(db, null, "public_statement", { p_token: token, p_ip_hash: null });
    expect(statement).toMatchObject({ customer: "Patel Chemicals", upi_vpa: "chem@hdfcbank" });
    // The token itself is stored nowhere.
    expect(JSON.stringify(await sql("select * from messages"))).not.toContain(token);
    expect(JSON.stringify(await sql("select * from share_links"))).not.toContain(token);

    const [m] = await sql("select provider_message_id, cost_paise from messages where id = $1", [id]);
    await webhook("20011", { statuses: [{ id: m.provider_message_id, status: "read" }] });
    const [after] = await sql("select status, cost_paise from messages where id = $1", [id]);
    expect(after).toMatchObject({ status: "read" });
    expect(Number(after.cost_paise)).toBe(12);
  });

  it("a customer's STOP opts them out and gets a confirmation from the company number", async () => {
    await webhook("20011", { messages: [{ from: "919825133410", id: "wamid.stop", type: "text", text: { body: "STOP" } }] });
    const [c] = await sql("select whatsapp_opt_in, opted_out_at from customer_contacts where customer_id = $1", [customer]);
    expect(c.whatsapp_opt_in).toBe(false);
    expect(provider.sent).toEqual([expect.objectContaining({ from: "20011", to: "919825133410", text: expect.stringContaining("Reply START") })]);
  });

  it("the staff bot answers members and refuses strangers", async () => {
    await webhook("9999", { messages: [{ from: "919825041820", id: "wamid.b1", type: "text", text: { body: "balance patel" } }] });
    await webhook("9999", { messages: [{ from: "919000000000", id: "wamid.b2", type: "text", text: { body: "today" } }] });
    expect(provider.sent[0]).toMatchObject({ from: "9999", to: "919825041820", text: expect.stringMatching(/^Patel Chemicals: outstanding ₹1,85,000, overdue ₹1,85,000, oldest \d+ days$/) });
    expect(provider.sent[1].text).toContain("not registered with Leo");
    expect(provider.sent[1].text).not.toContain("Patel");
    // Staff conversations are logged for audit (only for known users).
    expect((await sql("select direction from messages where sender = 'bot' order by created_at")).map((r) => r.direction)).toEqual(["in", "out"]);
  });

  it("a send failure is retried, not lost", async () => {
    const id = await owner<string>("queue_reminder", { p_customer: customer, p_contact: null, p_tone: "firm", p_language: null, p_receivables: null, p_send_at: null });
    await sql("update messages set send_after = now() where id = $1", [id]);
    deps.provider = { name: "broken", sendTemplate: async () => { throw new Error("network down"); }, sendText: async () => ({ providerMessageId: "x" }) };
    expect(await runWorker(deps)).toMatchObject({ sent: 0, failed: 1 });
    const [m] = await sql("select status, attempts from messages where id = $1", [id]);
    expect(m).toMatchObject({ status: "queued", attempts: 1 });
  });
});
