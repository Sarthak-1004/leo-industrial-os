"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { z } from "zod";
import type { MessageKey } from "@/i18n/config";
import { getTranslator } from "@/i18n/server";
import type { FormState } from "@/lib/auth/actions";
import { dbErrorKey } from "@/lib/auth/db-errors";
import type { Permission } from "@/lib/auth/permissions";
import { can, getSession, type Session } from "@/lib/auth/session";
import { RECEIPT_MODES } from "@/lib/data/types";
import { todayIso } from "@/lib/format";
import { isDemoMode } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { contactSchema, customerSchema, isoDateSchema, parseRupeesToPaise, requiredRupees } from "@/lib/validation";

/**
 * Write side of customers and collections. Every action re-checks the permission here for a
 * clear message, and the database function checks it again (it is the real gate).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function fail(key: MessageKey): Promise<FormState> {
  const { t } = await getTranslator();
  return { error: t(key) };
}

async function fieldErrors(issues: z.core.$ZodIssue[]): Promise<FormState> {
  const { t } = await getTranslator();
  const errors: Record<string, string> = {};
  for (const issue of issues) {
    const field = String(issue.path[0]);
    if (!errors[field]) errors[field] = t(`forms.errors.${issue.message}` as MessageKey);
  }
  return { fieldErrors: errors };
}

/** Demo mode and permission gate shared by all actions. Returns a failure state or the session. */
async function guard(permission: Permission): Promise<FormState | Session> {
  if (isDemoMode()) return fail("common.demoBanner");
  const session = await getSession();
  if (!can(session, permission)) return fail("common.noAccess");
  return session;
}
const isFailure = (v: FormState | Session): v is FormState => !("tenant" in v);

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "");

/** On failure, echo the submitted text fields back so the form can restore them. */
function keepValues<T extends FormState>(formData: FormData, state: T): T {
  if (state.ok) return state;
  const values: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (typeof value === "string" && !key.startsWith("$")) values[key] = value;
  }
  return { ...state, values };
}

function refresh(customerId?: string) {
  if (customerId) revalidatePath(`/customers/${customerId}`);
  revalidatePath("/collections");
  revalidatePath("/customers");
  revalidatePath("/");
}

// ---------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------

export type Duplicate = { id: string; name: string; reason: "name" | "phone" | "gstin" };
export type CustomerFormState = FormState & { duplicates?: Duplicate[] };

function readCustomer(formData: FormData) {
  return customerSchema.safeParse({
    name: text(formData, "name"),
    code: text(formData, "code"),
    gstin: text(formData, "gstin"),
    city: text(formData, "city"),
    billingAddress: text(formData, "billingAddress"),
    shippingAddress: text(formData, "shippingAddress"),
    paymentTermsDays: text(formData, "paymentTermsDays") || "30",
    creditLimit: text(formData, "creditLimit"),
    msmeAgreementDays: text(formData, "msmeAgreementDays"),
    preferredLocale: text(formData, "preferredLocale") || "en",
    collectorId: text(formData, "collectorId"),
    notes: text(formData, "notes"),
  });
}

function customerPayload(d: z.infer<typeof customerSchema>) {
  return {
    name: d.name,
    code: d.code,
    gstin: d.gstin,
    city: d.city,
    billing_address: d.billingAddress,
    shipping_address: d.shippingAddress,
    payment_terms_days: d.paymentTermsDays,
    credit_limit_paise: d.creditLimit,
    msme_agreement_days: d.msmeAgreementDays,
    preferred_locale: d.preferredLocale,
    collector_id: d.collectorId && UUID.test(d.collectorId) ? d.collectorId : null,
    notes: d.notes,
  };
}

async function createCustomerImpl(_prev: CustomerFormState, formData: FormData): Promise<CustomerFormState> {
  const session = await guard("customers.create");
  if (isFailure(session)) return session;

  const parsed = readCustomer(formData);
  const contact = contactSchema.safeParse({
    name: text(formData, "contactName"),
    designation: text(formData, "designation"),
    phone: text(formData, "phone"),
    email: text(formData, "email"),
    whatsappOptIn: formData.get("whatsappOptIn") === "on",
    isPrimary: true,
  });
  if (!parsed.success || !contact.success) {
    return fieldErrors([...(parsed.error?.issues ?? []), ...(contact.error?.issues ?? [])]);
  }

  const supabase = await createSupabaseServerClient();
  // CRM-03: warn about likely duplicates; the user can confirm and create anyway.
  if (formData.get("confirmDuplicates") !== "yes") {
    const { data } = await supabase.rpc("find_customer_duplicates", {
      p_tenant: session.tenant.id,
      p_name: parsed.data.name,
      p_phone: contact.data.phone,
      p_gstin: parsed.data.gstin,
    });
    const duplicates = (data ?? []) as Duplicate[];
    if (duplicates.length > 0) return { duplicates };
  }

  const c = contact.data;
  const { data: id, error } = await supabase.rpc("create_customer", {
    p_tenant: session.tenant.id,
    p: {
      ...customerPayload(parsed.data),
      contact: {
        name: c.name,
        designation: c.designation,
        phone: c.phone,
        email: c.email,
        whatsapp_opt_in: c.whatsappOptIn,
        opt_in_source: c.whatsappOptIn ? `Recorded by ${session.user.name} on customer creation` : null,
      },
    },
  });
  if (error || typeof id !== "string") return fail(dbErrorKey(error?.message));
  refresh();
  redirect(`/customers/${id}`);
}

async function updateCustomerImpl(_prev: CustomerFormState, formData: FormData): Promise<CustomerFormState> {
  const session = await guard("customers.edit");
  if (isFailure(session)) return session;
  const id = text(formData, "customerId");
  if (!UUID.test(id)) return fail("common.unexpectedError");
  const parsed = readCustomer(formData);
  if (!parsed.success) return fieldErrors(parsed.error.issues);

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("update_customer", { p_customer: id, p: customerPayload(parsed.data) });
  if (error) return fail(dbErrorKey(error.message));
  refresh(id);
  redirect(`/customers/${id}?tab=details`);
}

export async function setCustomerArchived(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await guard("customers.archive");
  if (isFailure(session)) return session;
  const id = text(formData, "customerId");
  if (!UUID.test(id)) return fail("common.unexpectedError");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("set_customer_archived", { p_customer: id, p_archived: formData.get("archived") === "true" });
  if (error) return fail(dbErrorKey(error.message));
  refresh(id);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Contacts
// ---------------------------------------------------------------------------

async function saveContactImpl(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await guard("customers.edit");
  if (isFailure(session)) return session;
  const customerId = text(formData, "customerId");
  const contactId = text(formData, "contactId");
  if (!UUID.test(customerId) || (contactId && !UUID.test(contactId))) return fail("common.unexpectedError");

  const parsed = contactSchema.safeParse({
    name: text(formData, "name"),
    designation: text(formData, "designation"),
    phone: text(formData, "phone"),
    email: text(formData, "email"),
    whatsappOptIn: formData.get("whatsappOptIn") === "on",
    isPrimary: formData.get("isPrimary") === "on",
  });
  if (!parsed.success) return fieldErrors(parsed.error.issues);
  const c = parsed.data;
  if (!c.name && !c.phone && !c.email) return fail("forms.errors.contactRequired");

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("save_contact", {
    p_customer: customerId,
    p_contact: contactId || null,
    p: {
      name: c.name,
      designation: c.designation,
      phone: c.phone,
      email: c.email,
      is_primary: c.isPrimary,
      whatsapp_opt_in: c.whatsappOptIn,
      opt_in_source: c.whatsappOptIn ? `Recorded by ${session.user.name}` : null,
    },
  });
  if (error) return fail(dbErrorKey(error.message));
  refresh(customerId);
  return { ok: true };
}

export async function archiveContact(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await guard("customers.edit");
  if (isFailure(session)) return session;
  const id = text(formData, "contactId");
  if (!UUID.test(id)) return fail("common.unexpectedError");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("archive_contact", { p_contact: id });
  if (error) return fail(dbErrorKey(error.message));
  refresh(text(formData, "customerId"));
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Invoices (manual receivables)
// ---------------------------------------------------------------------------

async function createInvoiceImpl(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await guard("receivables.edit");
  if (isFailure(session)) return session;
  const customerId = text(formData, "customerId");
  if (!UUID.test(customerId)) return fail("common.unexpectedError");

  const errors: z.core.$ZodIssue[] = [];
  const ref = text(formData, "invoiceRef").trim();
  if (!ref || ref.length > 60) errors.push({ code: "custom", path: ["invoiceRef"], message: "required", input: ref });
  const invoiceDate = isoDateSchema.safeParse(text(formData, "invoiceDate"));
  if (!invoiceDate.success) errors.push({ code: "custom", path: ["invoiceDate"], message: "invalidDate", input: "" });
  const dueRaw = text(formData, "dueDate");
  const dueDate = dueRaw ? isoDateSchema.safeParse(dueRaw) : null;
  if (dueDate && !dueDate.success) errors.push({ code: "custom", path: ["dueDate"], message: "invalidDate", input: "" });
  if (invoiceDate.success && dueDate?.success && dueDate.data < invoiceDate.data) {
    errors.push({ code: "custom", path: ["dueDate"], message: "dueBeforeInvoice", input: "" });
  }
  if (invoiceDate.success && invoiceDate.data > todayIso(session.tenant.timezone)) {
    errors.push({ code: "custom", path: ["invoiceDate"], message: "futureDate", input: "" });
  }
  const amount = requiredRupees.safeParse(text(formData, "amount"));
  if (!amount.success) errors.push({ code: "custom", path: ["amount"], message: "invalidAmount", input: "" });
  if (errors.length > 0 || !invoiceDate.success || !amount.success) return fieldErrors(errors);

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("create_receivable", {
    p_customer: customerId,
    p_invoice_ref: ref,
    p_invoice_date: invoiceDate.data,
    p_due_date: dueDate?.success ? dueDate.data : null,
    p_amount_paise: amount.data,
    p_notes: text(formData, "notes").trim().slice(0, 1000) || null,
  });
  if (error) {
    const key = dbErrorKey(error.message);
    if (key === "forms.errors.duplicateInvoice") {
      const { t } = await getTranslator();
      return { fieldErrors: { invoiceRef: t(key) } };
    }
    return fail(key);
  }
  refresh(customerId);
  redirect(`/customers/${customerId}?tab=invoices`);
}

export async function cancelInvoice(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await guard("receivables.edit");
  if (isFailure(session)) return session;
  const id = text(formData, "invoiceId");
  const reason = text(formData, "reason").trim();
  if (!UUID.test(id)) return fail("common.unexpectedError");
  if (!reason) return fail("forms.errors.reasonRequired");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("cancel_receivable", { p_receivable: id, p_reason: reason.slice(0, 500) });
  if (error) return fail(dbErrorKey(error.message));
  refresh(text(formData, "customerId"));
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Receipts
// ---------------------------------------------------------------------------

/** Reads `alloc:<invoiceId>` fields. Empty fields are skipped; bad amounts are reported. */
function readAllocations(formData: FormData): { receivable_id: string; amount_paise: number }[] | null {
  const allocations: { receivable_id: string; amount_paise: number }[] = [];
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("alloc:")) continue;
    const id = key.slice(6);
    const raw = String(value).trim();
    if (!raw) continue;
    const paise = parseRupeesToPaise(raw);
    if (!UUID.test(id) || paise === null) return null;
    if (paise > 0) allocations.push({ receivable_id: id, amount_paise: paise });
  }
  return allocations;
}

async function recordPaymentImpl(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await guard("receipts.create");
  if (isFailure(session)) return session;
  const customerId = text(formData, "customerId");
  if (!UUID.test(customerId)) return fail("common.unexpectedError");

  const amount = requiredRupees.safeParse(text(formData, "amount"));
  const receivedOn = isoDateSchema.safeParse(text(formData, "receivedOn"));
  const mode = text(formData, "mode");
  const errors: z.core.$ZodIssue[] = [];
  if (!amount.success) errors.push({ code: "custom", path: ["amount"], message: "invalidAmount", input: "" });
  if (!receivedOn.success) errors.push({ code: "custom", path: ["receivedOn"], message: "invalidDate", input: "" });
  else if (receivedOn.data > todayIso(session.tenant.timezone)) {
    errors.push({ code: "custom", path: ["receivedOn"], message: "futureDate", input: "" });
  }
  if (!(RECEIPT_MODES as string[]).includes(mode)) errors.push({ code: "custom", path: ["mode"], message: "required", input: "" });
  const allocations = readAllocations(formData);
  if (!allocations) errors.push({ code: "custom", path: ["allocations"], message: "invalidAmount", input: "" });
  if (errors.length > 0 || !amount.success || !receivedOn.success || !allocations) return fieldErrors(errors);
  if (allocations.reduce((s, a) => s + a.amount_paise, 0) > amount.data) return fail("forms.errors.overAllocated");

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("record_receipt", {
    p_customer: customerId,
    p_amount_paise: amount.data,
    p_received_on: receivedOn.data,
    p_mode: mode,
    p_reference: text(formData, "reference").trim().slice(0, 80) || null,
    p_notes: text(formData, "notes").trim().slice(0, 1000) || null,
    p_allocations: allocations,
  });
  if (error) return fail(dbErrorKey(error.message));
  refresh(customerId);
  redirect(`/customers/${customerId}?tab=receipts`);
}

/** Allocate money that is on account (a receipt's unallocated remainder) to open invoices. */
async function allocateReceiptImpl(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await guard("receipts.create");
  if (isFailure(session)) return session;
  const customerId = text(formData, "customerId");
  const receiptId = text(formData, "receiptId");
  if (!UUID.test(customerId) || !UUID.test(receiptId)) return fail("common.unexpectedError");
  const allocations = readAllocations(formData);
  if (!allocations) return fieldErrors([{ code: "custom", path: ["allocations"], message: "invalidAmount", input: "" }]);
  if (allocations.length === 0) return fail("forms.errors.required");

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("allocate_receipt", { p_receipt: receiptId, p_allocations: allocations });
  if (error) return fail(dbErrorKey(error.message));
  refresh(customerId);
  redirect(`/customers/${customerId}?tab=receipts`);
}

export async function cancelReceipt(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await guard("receivables.edit");
  if (isFailure(session)) return session;
  const id = text(formData, "receiptId");
  const reason = text(formData, "reason").trim();
  if (!UUID.test(id)) return fail("common.unexpectedError");
  if (!reason) return fail("forms.errors.reasonRequired");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("cancel_receipt", { p_receipt: id, p_reason: reason.slice(0, 500) });
  if (error) return fail(dbErrorKey(error.message));
  refresh(text(formData, "customerId"));
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Follow-ups and promises
// ---------------------------------------------------------------------------

const KINDS = ["call", "visit", "whatsapp", "email", "note"];
const OUTCOMES = ["reached", "no_answer", "promised", "disputed", "will_pay", "wrong_number", "other"];

async function logFollowUpImpl(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await guard("receivables.edit");
  if (isFailure(session)) return session;
  const customerId = text(formData, "customerId");
  const kind = text(formData, "kind");
  const outcome = text(formData, "outcome");
  const next = text(formData, "nextActionOn");
  if (!UUID.test(customerId) || !KINDS.includes(kind) || (outcome && !OUTCOMES.includes(outcome))) {
    return fail("common.unexpectedError");
  }
  if (next && !isoDateSchema.safeParse(next).success) {
    return fieldErrors([{ code: "custom", path: ["nextActionOn"], message: "invalidDate", input: "" }]);
  }
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("log_activity", {
    p_customer: customerId,
    p_kind: kind,
    p_outcome: outcome || null,
    p_note: text(formData, "note").trim().slice(0, 2000) || null,
    p_next_action_on: next || null,
  });
  if (error) return fail(dbErrorKey(error.message));
  refresh(customerId);
  const { t } = await getTranslator();
  return { ok: true, message: t("followUp.saved") };
}

async function createPromiseImpl(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await guard("receivables.edit");
  if (isFailure(session)) return session;
  const customerId = text(formData, "customerId");
  if (!UUID.test(customerId)) return fail("common.unexpectedError");
  const date = isoDateSchema.safeParse(text(formData, "promisedOn"));
  const amount = requiredRupees.safeParse(text(formData, "promiseAmount"));
  const errors: z.core.$ZodIssue[] = [];
  if (!date.success) errors.push({ code: "custom", path: ["promisedOn"], message: "invalidDate", input: "" });
  else if (date.data < todayIso(session.tenant.timezone)) errors.push({ code: "custom", path: ["promisedOn"], message: "pastDate", input: "" });
  if (!amount.success) errors.push({ code: "custom", path: ["promiseAmount"], message: "invalidAmount", input: "" });
  if (errors.length > 0 || !date.success || !amount.success) return fieldErrors(errors);

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("create_promise", {
    p_customer: customerId,
    p_promised_on: date.data,
    p_amount_paise: amount.data,
    p_note: text(formData, "note").trim().slice(0, 1000) || null,
  });
  if (error) return fail(dbErrorKey(error.message));
  refresh(customerId);
  const { t } = await getTranslator();
  return { ok: true, message: t("followUp.saved") };
}

export async function cancelPromise(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await guard("receivables.edit");
  if (isFailure(session)) return session;
  const id = text(formData, "promiseId");
  if (!UUID.test(id)) return fail("common.unexpectedError");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("cancel_promise", { p_promise: id });
  if (error) return fail(dbErrorKey(error.message));
  refresh(text(formData, "customerId"));
  return { ok: true };
}

// Exported actions: failures keep the submitted values.
export async function createCustomer(prev: CustomerFormState, formData: FormData): Promise<CustomerFormState> {
  return keepValues(formData, await createCustomerImpl(prev, formData));
}

export async function updateCustomer(prev: CustomerFormState, formData: FormData): Promise<CustomerFormState> {
  return keepValues(formData, await updateCustomerImpl(prev, formData));
}

export async function saveContact(prev: FormState, formData: FormData): Promise<FormState> {
  return keepValues(formData, await saveContactImpl(prev, formData));
}

export async function createInvoice(prev: FormState, formData: FormData): Promise<FormState> {
  return keepValues(formData, await createInvoiceImpl(prev, formData));
}

export async function recordPayment(prev: FormState, formData: FormData): Promise<FormState> {
  return keepValues(formData, await recordPaymentImpl(prev, formData));
}

export async function allocateReceipt(prev: FormState, formData: FormData): Promise<FormState> {
  return keepValues(formData, await allocateReceiptImpl(prev, formData));
}

export async function logFollowUp(prev: FormState, formData: FormData): Promise<FormState> {
  return keepValues(formData, await logFollowUpImpl(prev, formData));
}

export async function createPromise(prev: FormState, formData: FormData): Promise<FormState> {
  return keepValues(formData, await createPromiseImpl(prev, formData));
}
