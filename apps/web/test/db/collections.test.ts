import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { createTestDb, createUser, expectDbError, rpcAs, selectAs, type TestDb } from "./harness";

const OWNER_A = "00000000-0000-0000-0000-00000000000a";
const OWNER_B = "00000000-0000-0000-0000-00000000000b";
const ACCOUNTS = "00000000-0000-0000-0000-0000000000c1";
const STORE = "00000000-0000-0000-0000-0000000000c2";

let db: TestDb;
let tenantA: string;
let tenantB: string;
let today: Date;

const rpc = <T = unknown>(user: string | null, fn: string, args: Record<string, unknown>) =>
  rpcAs<T>(db, user, fn, args);
const select = <T>(user: string | null, sql: string, params: unknown[] = []) => selectAs<T>(db, user, sql, params);

/** ISO date `n` days before the tenant's today (negative = future). */
const daysAgo = (n: number) => new Date(today.getTime() - n * 86_400_000).toISOString().slice(0, 10);

async function join(userId: string, phone: string, role: string) {
  const token = `t-${userId}`;
  const hash = createHash("sha256").update(token).digest("hex");
  await rpc(OWNER_A, "create_invitation", { p_tenant: tenantA, p_phone: phone, p_email: null, p_role: role, p_token_hash: hash });
  await rpc(userId, "accept_invitation", { p_token_hash: hash });
}

async function customer(name: string, extra: Record<string, unknown> = {}, tenant = tenantA, user = OWNER_A) {
  return rpc<string>(user, "create_customer", { p_tenant: tenant, p: JSON.stringify({ name, ...extra }) });
}

async function invoice(customerId: string, ref: string, amount: number, invoiceDaysAgo: number, dueDaysAgo: number) {
  return rpc<string>(OWNER_A, "create_receivable", {
    p_customer: customerId,
    p_invoice_ref: ref,
    p_invoice_date: daysAgo(invoiceDaysAgo),
    p_due_date: daysAgo(dueDaysAgo),
    p_amount_paise: amount,
  });
}

async function receipt(customerId: string, amount: number, allocations: { receivable_id: string; amount_paise: number }[], user = OWNER_A) {
  return rpc<string>(user, "record_receipt", {
    p_customer: customerId,
    p_amount_paise: amount,
    p_received_on: daysAgo(0),
    p_mode: "neft_rtgs",
    p_reference: "UTR123",
    p_notes: null,
    p_allocations: JSON.stringify(allocations),
  });
}

async function balance(receivableId: string) {
  const [row] = await select<{ balance_paise: string; status: string; days_overdue: number; bucket: string }>(
    OWNER_A,
    "select balance_paise, status, days_overdue, bucket from receivable_balances where id = $1",
    [receivableId],
  );
  return { ...row, balance_paise: Number(row.balance_paise) };
}

beforeEach(async () => {
  db = await createTestDb();
  await createUser(db, OWNER_A, "919825041820");
  await createUser(db, OWNER_B, "919879211408");
  await createUser(db, ACCOUNTS, "919909455219");
  await createUser(db, STORE, "919724166302");
  tenantA = await rpc<string>(OWNER_A, "create_tenant", { p_name: "Ankleshwar ChemWorks" });
  tenantB = await rpc<string>(OWNER_B, "create_tenant", { p_name: "Vapi Polymers" });
  await join(ACCOUNTS, "919909455219", "accounts");
  await join(STORE, "919724166302", "store");
  const [{ d }] = await select<{ d: Date }>(OWNER_A, "select app.tenant_today($1) as d", [tenantA]);
  today = new Date(d);
}, 30_000);

describe("customers (CRM-01, CRM-03, CRM-07)", () => {
  it("creates a customer with a primary contact and derives the state from the GSTIN", async () => {
    const id = await customer("Patel Chemicals", {
      gstin: "24AABCP9124M1Z8",
      contact: { name: "Ketanbhai", phone: "919825133410", whatsapp_opt_in: true },
    });
    const [c] = await select<{ state_code: string }>(OWNER_A, "select state_code from customers where id = $1", [id]);
    expect(c.state_code).toBe("24");
    const contacts = await select<{ is_primary: boolean }>(OWNER_A, "select is_primary from customer_contacts where customer_id = $1", [id]);
    expect(contacts).toEqual([{ is_primary: true }]);
  });

  it("finds likely duplicates by normalised name, phone and GSTIN", async () => {
    await customer("Patel Chemicals Pvt. Ltd.", { gstin: "24AABCP9124M1Z8", contact: { phone: "919825133410" } });
    const byName = await select<{ reason: string }>(OWNER_A, "select reason from find_customer_duplicates($1, 'PATEL CHEMICALS')", [tenantA]);
    expect(byName.map((r) => r.reason)).toEqual(["name"]);
    const byPhone = await select<{ reason: string }>(OWNER_A, "select reason from find_customer_duplicates($1, 'Other', '919825133410')", [tenantA]);
    expect(byPhone.map((r) => r.reason)).toEqual(["phone"]);
    const none = await select(OWNER_A, "select * from find_customer_duplicates($1, 'Mehta Traders')", [tenantA]);
    expect(none).toEqual([]);
  });

  it("is invisible to another tenant and cannot be edited by it", async () => {
    const id = await customer("Patel Chemicals");
    expect(await select(OWNER_B, "select * from customers where id = $1", [id])).toEqual([]);
    expect(await select(OWNER_B, "select * from customer_balances where customer_id = $1", [id])).toEqual([]);
    const err = await expectDbError(rpc(OWNER_B, "update_customer", { p_customer: id, p: JSON.stringify({ name: "Hacked" }) }));
    expect(err).toContain("permission denied");
    // And the other way round: B's own customers never show up for A, nor can A write into B.
    await customer("Vapi Buyer", {}, tenantB, OWNER_B);
    expect((await select<{ name: string }>(OWNER_A, "select name from customers")).map((c) => c.name)).toEqual(["Patel Chemicals"]);
    expect(await expectDbError(customer("Injected", {}, tenantB, OWNER_A))).toContain("permission denied");
  });

  it("store users can see customers but not receivables", async () => {
    const id = await customer("Patel Chemicals");
    await invoice(id, "INV-1", 100_00, 10, 5);
    expect(await select(STORE, "select id from customers")).toHaveLength(1);
    expect(await select(STORE, "select id from receivables")).toEqual([]);
    const err = await expectDbError(invoice(id, "INV-2", 100_00, 1, 0).then(() =>
      rpc(STORE, "create_receivable", { p_customer: id, p_invoice_ref: "X", p_invoice_date: daysAgo(0), p_due_date: null, p_amount_paise: 1 })));
    expect(err).toContain("permission denied");
  });

  it("records opt-out time when WhatsApp consent is withdrawn", async () => {
    const id = await customer("Patel Chemicals", { contact: { phone: "919825133410", whatsapp_opt_in: true } });
    const [contact] = await select<{ id: string }>(OWNER_A, "select id from customer_contacts where customer_id = $1", [id]);
    await rpc(OWNER_A, "save_contact", { p_customer: id, p_contact: contact.id, p: JSON.stringify({ phone: "919825133410", whatsapp_opt_in: false, is_primary: true }) });
    const [after] = await select<{ opted_out_at: string | null }>(OWNER_A, "select opted_out_at from customer_contacts where id = $1", [contact.id]);
    expect(after.opted_out_at).not.toBeNull();
  });
});

describe("receivables and receipts (COL-01, COL-02, COL-04)", () => {
  it("defaults the due date from the customer's payment terms", async () => {
    const id = await customer("Patel Chemicals", { payment_terms_days: 45 });
    const inv = await rpc<string>(OWNER_A, "create_receivable", {
      p_customer: id, p_invoice_ref: "INV-1", p_invoice_date: "2026-01-01", p_due_date: null, p_amount_paise: 1000,
    });
    const [r] = await select<{ due_date: Date }>(OWNER_A, "select due_date from receivables where id = $1", [inv]);
    expect(new Date(r.due_date).toISOString().slice(0, 10)).toBe("2026-02-15");
  });

  it("rejects a duplicate invoice number in the same company", async () => {
    const id = await customer("Patel Chemicals");
    await invoice(id, "INV-1", 1000, 1, 0);
    expect(await expectDbError(invoice(id, "inv-1", 1000, 1, 0))).toContain("duplicate invoice");
  });

  it("buckets ageing from the due date", async () => {
    const id = await customer("Patel Chemicals");
    expect((await balance(await invoice(id, "A", 1000, 10, -5))).bucket).toBe("not_due");
    expect((await balance(await invoice(id, "B", 1000, 40, 10))).bucket).toBe("0_30");
    expect((await balance(await invoice(id, "C", 1000, 80, 45))).bucket).toBe("31_60");
    expect((await balance(await invoice(id, "D", 1000, 100, 75))).bucket).toBe("61_90");
    const d = await balance(await invoice(id, "E", 1000, 200, 120));
    expect(d).toMatchObject({ bucket: "90_plus", days_overdue: 120 });
  });

  it("derives balances from allocations across several invoices; the rest stays on account", async () => {
    const id = await customer("Patel Chemicals");
    const a = await invoice(id, "INV-1", 285_000_00, 90, 60);
    const b = await invoice(id, "INV-2", 140_000_00, 70, 40);
    const rc = await receipt(id, 300_000_00, [
      { receivable_id: a, amount_paise: 285_000_00 },
      { receivable_id: b, amount_paise: 10_000_00 },
    ]);
    expect(await balance(a)).toMatchObject({ balance_paise: 0, status: "paid" });
    expect(await balance(b)).toMatchObject({ balance_paise: 130_000_00, status: "part_paid" });
    const [r] = await select<{ unallocated_paise: string }>(OWNER_A, "select unallocated_paise from receipt_balances where id = $1", [rc]);
    expect(Number(r.unallocated_paise)).toBe(5_000_00);

    await rpc(OWNER_A, "allocate_receipt", { p_receipt: rc, p_allocations: JSON.stringify([{ receivable_id: b, amount_paise: 5_000_00 }]) });
    expect((await balance(b)).balance_paise).toBe(125_000_00);
  });

  it("blocks allocation above the invoice's outstanding (PRD 20.2)", async () => {
    const id = await customer("Patel Chemicals");
    const a = await invoice(id, "INV-1", 1000, 10, 5);
    const err = await expectDbError(receipt(id, 5000, [{ receivable_id: a, amount_paise: 1500 }]));
    expect(err).toContain("allocation exceeds outstanding");
    // The whole receipt is rolled back, not half-saved.
    expect(await select(OWNER_A, "select id from receipts")).toEqual([]);
  });

  it("blocks allocation above the receipt amount and to another customer's invoice", async () => {
    const id = await customer("Patel Chemicals");
    const other = await customer("Mehta Traders");
    const a = await invoice(id, "INV-1", 10_000, 10, 5);
    const x = await invoice(other, "INV-X", 10_000, 10, 5);
    expect(await expectDbError(receipt(id, 1000, [{ receivable_id: a, amount_paise: 2000 }]))).toContain("exceeds receipt");
    expect(await expectDbError(receipt(id, 1000, [{ receivable_id: x, amount_paise: 500 }]))).toContain("does not belong");
  });

  it("cancelling a receipt restores the balance and keeps the record", async () => {
    const id = await customer("Patel Chemicals");
    const a = await invoice(id, "INV-1", 1000, 10, 5);
    const rc = await receipt(id, 1000, [{ receivable_id: a, amount_paise: 1000 }]);
    expect((await balance(a)).balance_paise).toBe(0);
    await rpc(OWNER_A, "cancel_receipt", { p_receipt: rc, p_reason: "Cheque bounced" });
    expect((await balance(a)).balance_paise).toBe(1000);
    expect(await select(OWNER_A, "select id from receipts where status = 'cancelled'")).toHaveLength(1);
  });

  it("receipts and allocations cannot be rewritten or deleted", async () => {
    const id = await customer("Patel Chemicals");
    const a = await invoice(id, "INV-1", 1000, 10, 5);
    const rc = await receipt(id, 1000, [{ receivable_id: a, amount_paise: 1000 }]);
    // Even the table owner (as a migration or the service role would) cannot change money facts.
    await db.query("reset role");
    expect(await expectDbError(db.query("update receipts set amount_paise = 1 where id = $1", [rc]))).toContain("append-only");
    expect(await expectDbError(db.query("delete from receipt_allocations"))).toContain("append-only");
    expect(await expectDbError(db.query("delete from receipts"))).toContain("append-only");
  });

  it("an invoice with payments cannot be cancelled", async () => {
    const id = await customer("Patel Chemicals");
    const a = await invoice(id, "INV-1", 1000, 10, 5);
    await receipt(id, 500, [{ receivable_id: a, amount_paise: 500 }]);
    expect(await expectDbError(rpc(OWNER_A, "cancel_receivable", { p_receivable: a, p_reason: "wrong" }))).toContain("payments allocated");
  });

  it("receipts are provisional while Tally sync is on (COL-03)", async () => {
    const id = await customer("Patel Chemicals");
    await db.query("reset role");
    await db.query("update tenants set tally_enabled = true where id = $1", [tenantA]);
    const a = await invoice(id, "INV-1", 1000, 10, 5);
    const rc = await receipt(id, 400, [{ receivable_id: a, amount_paise: 400 }]);
    const [r] = await select<{ status: string }>(OWNER_A, "select status from receipts where id = $1", [rc]);
    expect(r.status).toBe("provisional");
    const [b] = await select<{ provisional_paise: string }>(OWNER_A, "select provisional_paise from receivable_balances where id = $1", [a]);
    expect(Number(b.provisional_paise)).toBe(400);
  });

  it("accounts can record receipts; store cannot", async () => {
    const id = await customer("Patel Chemicals");
    const a = await invoice(id, "INV-1", 1000, 10, 5);
    await receipt(id, 100, [{ receivable_id: a, amount_paise: 100 }], ACCOUNTS);
    expect(await expectDbError(receipt(id, 100, [], STORE))).toContain("permission denied");
  });
});

describe("promises and follow-ups (COL-05)", () => {
  it("a promise schedules the next action and is kept when payment covers it", async () => {
    const id = await customer("Patel Chemicals");
    const a = await invoice(id, "INV-1", 200_000_00, 60, 30);
    const p = await rpc<string>(OWNER_A, "create_promise", {
      p_customer: id, p_promised_on: daysAgo(-2), p_amount_paise: 150_000_00, p_note: "NEFT after GST credit",
    });
    const [c] = await select<{ next_action_on: Date }>(OWNER_A, "select next_action_on from customers where id = $1", [id]);
    expect(new Date(c.next_action_on).toISOString().slice(0, 10)).toBe(daysAgo(-3));

    await receipt(id, 150_000_00, [{ receivable_id: a, amount_paise: 150_000_00 }]);
    const [after] = await select<{ effective_status: string }>(OWNER_A, "select effective_status from promise_status where id = $1", [p]);
    expect(after.effective_status).toBe("kept");
  });

  it("an open promise past its date shows as broken", async () => {
    const id = await customer("Patel Chemicals");
    const p = await rpc<string>(OWNER_A, "create_promise", {
      p_customer: id, p_promised_on: daysAgo(0), p_amount_paise: 1000, p_note: null,
    });
    await db.query("reset role");
    await db.query("update payment_promises set promised_on = promised_on - 3 where id = $1", [p]);
    const [row] = await select<{ effective_status: string }>(OWNER_A, "select effective_status from promise_status where id = $1", [p]);
    expect(row.effective_status).toBe("broken");
  });

  it("activity history is append-only", async () => {
    const id = await customer("Patel Chemicals");
    await rpc(OWNER_A, "log_activity", { p_customer: id, p_kind: "call", p_outcome: "no_answer", p_note: null, p_next_action_on: daysAgo(-1) });
    await db.query("reset role");
    expect(await expectDbError(db.query("update collection_activities set note = 'edited'"))).toContain("append-only");
  });
});

describe("MSME 43B(h) deadlines (COL-09)", () => {
  it("are 15 days from invoice without a written agreement, else the agreed days (max 45)", async () => {
    await db.query("reset role");
    await db.query("update tenants set msme_category = 'micro' where id = $1", [tenantA]);
    const plain = await customer("Patel Chemicals");
    const agreed = await customer("Mehta Traders", { msme_agreement_days: 45 });
    const a = await rpc<string>(OWNER_A, "create_receivable", { p_customer: plain, p_invoice_ref: "A", p_invoice_date: "2026-11-01", p_due_date: "2026-12-01", p_amount_paise: 1000 });
    const b = await rpc<string>(OWNER_A, "create_receivable", { p_customer: agreed, p_invoice_ref: "B", p_invoice_date: "2026-11-01", p_due_date: "2026-12-01", p_amount_paise: 1000 });
    const rows = await select<{ id: string; msme_deadline: Date }>(OWNER_A, "select id, msme_deadline from receivable_balances");
    const deadline = (id: string) => new Date(rows.find((r) => r.id === id)!.msme_deadline).toISOString().slice(0, 10);
    expect(deadline(a)).toBe("2026-11-16");
    expect(deadline(b)).toBe("2026-12-16");
  });

  it("are not computed for medium or unregistered tenants", async () => {
    const id = await customer("Patel Chemicals");
    const a = await invoice(id, "A", 1000, 10, 5);
    const [row] = await select<{ msme_deadline: Date | null }>(OWNER_A, "select msme_deadline from receivable_balances where id = $1", [a]);
    expect(row.msme_deadline).toBeNull();
  });
});

describe("import and summary", () => {
  it("imports outstanding invoices, matches customers, and is safe to re-run (DATA-02)", async () => {
    await customer("Patel Chemicals Pvt Ltd", { gstin: "24AABCP9124M1Z8" });
    const rows = [
      { row: 2, customer_name: "Patel Chem (by GSTIN)", gstin: "24AABCP9124M1Z8", invoice_ref: "I-1", invoice_date: "2026-10-01", due_date: "2026-10-31", amount_paise: 1000 },
      { row: 3, customer_name: "PATEL CHEMICALS", invoice_ref: "I-2", invoice_date: "2026-10-01", amount_paise: 2000 },
      { row: 4, customer_name: "New Buyer", phone: "919800000001", invoice_ref: "I-3", invoice_date: "2026-10-01", amount_paise: 3000 },
      { row: 5, customer_name: "Bad Row", invoice_ref: "I-4", invoice_date: "2026-10-01", amount_paise: -5 },
    ];
    const first = await rpc<{ created_customers: number; created_invoices: number; failed: { row: number }[] }>(
      OWNER_A, "import_receivables", { p_tenant: tenantA, p_rows: JSON.stringify(rows) });
    expect(first).toMatchObject({ created_customers: 1, created_invoices: 3 });
    expect(first.failed.map((f) => f.row)).toEqual([5]);

    const again = await rpc<{ created_invoices: number; skipped: unknown[] }>(
      OWNER_A, "import_receivables", { p_tenant: tenantA, p_rows: JSON.stringify(rows) });
    expect(again.created_invoices).toBe(0);
    expect(again.skipped).toHaveLength(3);
    expect(await select(OWNER_A, "select id from customers")).toHaveLength(2);
  });

  it("summary totals reconcile with the invoice-level balances", async () => {
    const id = await customer("Patel Chemicals");
    const a = await invoice(id, "A", 100_000, 50, 20);
    await invoice(id, "B", 50_000, 5, -25);
    await receipt(id, 30_000, [{ receivable_id: a, amount_paise: 30_000 }]);
    const s = await rpc<Record<string, unknown>>(OWNER_A, "collections_summary", { p_tenant: tenantA });
    expect(s).toMatchObject({
      outstanding_paise: 120_000,
      overdue_paise: 70_000,
      overdue_invoices: 1,
      collected_today_paise: 30_000,
      ageing: { not_due: 50_000, "0_30": 70_000, "31_60": 0, "61_90": 0, "90_plus": 0 },
    });
    const other = await rpc<Record<string, unknown>>(OWNER_B, "collections_summary", { p_tenant: tenantA });
    expect(other).toMatchObject({ outstanding_paise: 0 });
  });

  it("exports are permission-checked and audit-logged", async () => {
    await rpc(ACCOUNTS, "record_export", { p_tenant: tenantA, p_entity: "receivables", p_row_count: 12 });
    const events = await select<{ action: string; actor_id: string }>(OWNER_A, "select action, actor_id from audit_events where action = 'export'");
    expect(events).toEqual([{ action: "export", actor_id: ACCOUNTS }]);
    expect(await expectDbError(rpc(STORE, "record_export", { p_tenant: tenantA, p_entity: "receivables", p_row_count: 1 }))).toContain("permission denied");
  });
});
