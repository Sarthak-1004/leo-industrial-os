"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { MessageKey } from "@/i18n/config";
import { getTranslator } from "@/i18n/server";
import type { FormState } from "@/lib/auth/actions";
import { dbErrorKey } from "@/lib/auth/db-errors";
import type { Permission } from "@/lib/auth/permissions";
import { can, getSession, type Session } from "@/lib/auth/session";
import { newInviteToken } from "@/lib/auth/tokens";
import { appOrigin } from "@/lib/origin";
import { isDemoMode } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { normalizeContactPhone, parseRupeesToPaise } from "@/lib/validation";
import { PACK_DEFINITIONS } from "@/lib/packs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Sales-specific database messages → friendly text. */
function salesErrorKey(message: string | undefined): MessageKey {
  const m = message ?? "";
  if (m.includes("add at least one line")) return "sales.errors.noLines";
  if (m.includes("invalid line") || m.includes("unknown item")) return "sales.errors.invalidLine";
  if (m.includes("not a draft")) return "sales.errors.notDraft";
  if (m.includes("enquiries_check") || m.includes("next follow-up")) return "sales.errors.followUpRequired";
  if (m.includes("cannot change an order")) return "sales.errors.transition";
  if (m.includes("invalid prefix")) return "sales.numbering.invalidPrefix";
  return dbErrorKey(m);
}

async function fail(key: MessageKey): Promise<FormState> {
  const { t } = await getTranslator();
  return { error: t(key) };
}

/** Passes when the user holds any one of the permissions (the database re-checks the same rule). */
async function guard(...permissions: Permission[]): Promise<FormState | Session> {
  if (isDemoMode()) return fail("common.demoBanner");
  const session = await getSession();
  if (!permissions.some((p) => can(session, p))) return fail("common.noAccess");
  return session;
}
const failed = (v: FormState | Session): v is FormState => !("tenant" in v);
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const optDate = (v: string) => (DATE.test(v) ? v : null);
const keep = (f: FormData, state: FormState): FormState => {
  if (state.ok) return state;
  const values: Record<string, string> = {};
  for (const [k, v] of f.entries()) if (typeof v === "string") values[k] = v;
  return { ...state, values };
};

/** Lines arrive as JSON from the line editor; numbers are re-checked by the database. */
function readLines(f: FormData): unknown[] | null {
  try {
    const lines = JSON.parse(str(f, "lines") || "[]");
    if (!Array.isArray(lines) || lines.length > 100) return null;
    return lines.map((l) => ({
      item_id: typeof l.item_id === "string" && UUID.test(l.item_id) ? l.item_id : null,
      description: String(l.description ?? "").slice(0, 300),
      hsn: l.hsn ? String(l.hsn).slice(0, 8) : null,
      qty: Number(l.qty),
      unit: String(l.unit ?? "").slice(0, 12) || null,
      rate_paise: Number(l.rate_paise),
      discount_pct: Number(l.discount_pct ?? 0),
      gst_rate: Number(l.gst_rate ?? 18),
    }));
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------
export async function saveItem(_prev: FormState, f: FormData): Promise<FormState> {
  // save_item accepts sales (quotations.create) or store staff (inventory.move).
  const session = await guard("quotations.create", "inventory.move");
  if (failed(session)) return session;
  const { t } = await getTranslator();
  const hsn = str(f, "hsn");
  if (hsn && !/^\d{4,8}$/.test(hsn)) return keep(f, { fieldErrors: { hsn: t("sales.items.invalidHsn") } });
  const rate = str(f, "rate");
  const ratePaise = rate ? parseRupeesToPaise(rate) : null;
  if (rate && ratePaise === null) return keep(f, { fieldErrors: { rate: t("forms.errors.invalidAmount") } });
  const id = str(f, "itemId");
  const supabase = await createSupabaseServerClient();
  const { data: savedId, error } = await supabase.rpc("save_item", {
    p_tenant: session.tenant.id,
    p_item: UUID.test(id) ? id : null,
    p: {
      name: str(f, "name"), sku: str(f, "sku"), unit: str(f, "unit") || "kg", hsn, gst_rate: Number(str(f, "gst") || 18), default_rate_paise: ratePaise,
      category: str(f, "category") || null,
      min_stock: str(f, "minStock") && Number(str(f, "minStock")) >= 0 ? Number(str(f, "minStock")) : null,
      archived: f.get("archived") === "true",
    },
  });
  if (error) return keep(f, await fail(error.message.includes("items_sku_key") ? "forms.errors.duplicateCode" : salesErrorKey(error.message)));
  // Vertical pack: a chemicals company tracks batches on new items (no stock yet, so it can be switched off).
  if (!UUID.test(id) && typeof savedId === "string" && PACK_DEFINITIONS[session.tenant.vertical_pack].batchesByDefault && can(session, "inventory.move")) {
    const { error: batchError } = await supabase.rpc("set_item_batch_tracking", { p_item: savedId, p_tracked: true });
    if (batchError) console.error(`batch default: ${batchError.message}`.slice(0, 200));
  }
  revalidatePath("/sales/items");
  revalidatePath("/inventory", "layout");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Enquiries
// ---------------------------------------------------------------------------
export async function createEnquiry(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("enquiries.create");
  if (failed(session)) return session;
  const { t } = await getTranslator();
  const errors: Record<string, string> = {};
  const customerId = str(f, "customerId");
  const prospect = f.get("mode") === "prospect";
  const phoneRaw = str(f, "prospectPhone");
  const phone = phoneRaw ? normalizeContactPhone(phoneRaw) : null;
  if (prospect && str(f, "prospectName").length < 2) errors.prospectName = t("forms.errors.nameRequired");
  if (prospect && phoneRaw && !phone) errors.prospectPhone = t("forms.errors.invalidPhone");
  if (!prospect && !UUID.test(customerId)) errors.customerId = t("forms.errors.required");
  if (str(f, "requirement").length < 2) errors.requirement = t("forms.errors.required");
  if (!optDate(str(f, "nextFollowUpOn"))) errors.nextFollowUpOn = t("sales.errors.followUpRequired");
  const value = str(f, "expectedValue");
  const valuePaise = value ? parseRupeesToPaise(value) : null;
  if (value && valuePaise === null) errors.expectedValue = t("forms.errors.invalidAmount");
  if (Object.keys(errors).length) return keep(f, { fieldErrors: errors });

  const supabase = await createSupabaseServerClient();
  const lines = String(f.get("items") ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 30)
    .map((description) => ({ description }));
  const { data: id, error } = await supabase.rpc("create_enquiry", {
    p_tenant: session.tenant.id,
    p: {
      customer_id: prospect ? null : customerId,
      prospect_name: prospect ? str(f, "prospectName") : null,
      prospect_phone: prospect ? phone : null,
      source: str(f, "source"),
      requirement: str(f, "requirement"),
      expected_value_paise: valuePaise,
      owner_id: UUID.test(str(f, "ownerId")) ? str(f, "ownerId") : null,
      next_follow_up_on: str(f, "nextFollowUpOn"),
      lines,
    },
  });
  if (error || typeof id !== "string") return keep(f, await fail(salesErrorKey(error?.message)));
  revalidatePath("/sales");
  redirect(`/sales/enquiries/${id}`);
}

export async function moveEnquiry(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("enquiries.edit");
  if (failed(session)) return session;
  const id = str(f, "enquiryId");
  const stage = str(f, "stage");
  if (!UUID.test(id)) return fail("common.unexpectedError");
  if (stage === "lost" && !str(f, "lostReason")) return keep(f, await fail("sales.errors.lostReason"));
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("move_enquiry", {
    p_enquiry: id,
    p_stage: stage,
    p_note: str(f, "note") || null,
    p_lost_reason: str(f, "lostReason") || null,
    p_next: optDate(str(f, "next")),
  });
  if (error) return keep(f, await fail(salesErrorKey(error.message)));
  revalidatePath(`/sales/enquiries/${id}`);
  revalidatePath("/sales");
  return { ok: true };
}

export async function logEnquiryFollowUp(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("enquiries.edit");
  if (failed(session)) return session;
  const id = str(f, "enquiryId");
  if (!UUID.test(id)) return fail("common.unexpectedError");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("log_enquiry_followup", { p_enquiry: id, p_kind: str(f, "kind"), p_note: str(f, "note") || null, p_next: optDate(str(f, "next")) });
  if (error) return keep(f, await fail(salesErrorKey(error.message)));
  revalidatePath(`/sales/enquiries/${id}`);
  return { ok: true };
}

export async function assignEnquiry(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("enquiries.edit");
  if (failed(session)) return session;
  const id = str(f, "enquiryId");
  const owner = str(f, "ownerId");
  if (!UUID.test(id) || !UUID.test(owner)) return fail("common.unexpectedError");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("assign_enquiry", { p_enquiry: id, p_owner: owner });
  if (error) return fail(salesErrorKey(error.message));
  revalidatePath(`/sales/enquiries/${id}`);
  return { ok: true };
}

/** A prospect becomes a customer so it can be quoted. */
export async function convertProspect(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("customers.create");
  if (failed(session)) return session;
  const id = str(f, "enquiryId");
  if (!UUID.test(id)) return fail("common.unexpectedError");
  const supabase = await createSupabaseServerClient();
  const { data: e } = await supabase.from("enquiries").select("prospect_name, prospect_phone, customer_id").eq("id", id).single();
  const row = e as { prospect_name: string | null; prospect_phone: string | null; customer_id: string | null } | null;
  if (!row || row.customer_id || !row.prospect_name) return fail("common.unexpectedError");
  const { data: customerId, error } = await supabase.rpc("create_customer", {
    p_tenant: session.tenant.id,
    p: { name: row.prospect_name, contact: row.prospect_phone ? { phone: row.prospect_phone } : null },
  });
  if (error || typeof customerId !== "string") return fail(salesErrorKey(error?.message));
  const { error: linkError } = await supabase.rpc("update_enquiry", { p_enquiry: id, p: { customer_id: customerId } });
  if (linkError) return fail(salesErrorKey(linkError.message));
  revalidatePath(`/sales/enquiries/${id}`);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Quotations
// ---------------------------------------------------------------------------
export async function saveQuotation(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("quotations.create");
  if (failed(session)) return session;
  const id = str(f, "quotationId");
  const customerId = str(f, "customerId");
  const lines = readLines(f);
  if (!UUID.test(customerId)) return keep(f, { fieldErrors: { customerId: (await getTranslator()).t("forms.errors.required") } });
  if (!lines) return keep(f, await fail("sales.errors.invalidLine"));
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("save_quotation", {
    p_tenant: session.tenant.id,
    p_quotation: UUID.test(id) ? id : null,
    p: {
      customer_id: customerId,
      enquiry_id: UUID.test(str(f, "enquiryId")) ? str(f, "enquiryId") : null,
      quote_date: optDate(str(f, "quoteDate")),
      valid_until: optDate(str(f, "validUntil")),
      terms: str(f, "terms") || null,
      notes: str(f, "notes") || null,
      lines,
    },
  });
  if (error || typeof data !== "string") return keep(f, await fail(salesErrorKey(error?.message)));
  revalidatePath("/sales/quotations");
  if (f.get("intent") === "send") {
    // The draft is already saved: on a send failure go to it anyway (it stays a draft and can be
    // sent from its page), so submitting this form again cannot create a second quotation.
    // QUO-11: over the approval limits it waits for an approver instead; the page shows that.
    const { error: sendError } = await supabase.rpc("send_quotation", { p_quotation: data, p_note: str(f, "approvalNote") || null });
    if (sendError) console.error(`send_quotation failed: ${sendError.message}`.slice(0, 300));
  }
  redirect(`/sales/quotations/${data}`);
}

/** Lifecycle actions on a quotation: send, revise, duplicate, accept, reject, convert. */
export async function quotationAction(_prev: FormState, f: FormData): Promise<FormState> {
  const intent = str(f, "intent");
  const session = await guard(intent === "convert" ? "orders.create" : "quotations.create");
  if (failed(session)) return session;
  const id = str(f, "quotationId");
  if (!UUID.test(id)) return fail("common.unexpectedError");
  const supabase = await createSupabaseServerClient();
  let target: string | null = null;
  let error: { message: string } | null = null;
  if (intent === "send") {
    const r = await supabase.rpc("send_quotation", { p_quotation: id, p_note: str(f, "approvalNote") || null });
    error = r.error;
    if (!error && (r.data as { ok?: boolean } | null)?.ok === false) {
      revalidatePath(`/sales/quotations/${id}`);
      return { ok: true, message: (await getTranslator()).t("admin.approvals.sentForApproval") };
    }
  }
  else if (intent === "revise" || intent === "duplicate") {
    const r = await supabase.rpc(intent === "revise" ? "revise_quotation" : "duplicate_quotation", { p_quotation: id });
    error = r.error;
    target = typeof r.data === "string" ? `/sales/quotations/${r.data}` : null;
  } else if (intent === "accept" || intent === "reject") {
    if (!str(f, "text")) return fail("forms.errors.reasonRequired");
    ({ error } = await supabase.rpc("decide_quotation", { p_quotation: id, p_accept: intent === "accept", p_text: str(f, "text") }));
  } else if (intent === "convert") {
    const r = await supabase.rpc("convert_quotation_to_order", { p_quotation: id, p: { requested_date: optDate(str(f, "requestedDate")) } });
    error = r.error;
    target = typeof r.data === "string" ? `/sales/orders/${r.data}` : null;
  } else return fail("common.unexpectedError");
  if (error) return fail(salesErrorKey(error.message));
  revalidatePath("/sales", "layout");
  if (target) redirect(target);
  return { ok: true };
}

export type ShareState = FormState & { url?: string };

export async function shareQuotation(_prev: ShareState, f: FormData): Promise<ShareState> {
  const session = await guard("quotations.create");
  if (failed(session)) return session;
  const id = str(f, "quotationId");
  if (!UUID.test(id)) return fail("common.unexpectedError");
  const { token, hash } = newInviteToken();
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("create_quotation_link", { p_quotation: id, p_token_hash: hash, p_days: 30 });
  if (error) return fail(salesErrorKey(error.message));
  revalidatePath(`/sales/quotations/${id}`);
  return { ok: true, url: `${await appOrigin()}/q/${token}` };
}

export type PriceMemory = {
  customer: { kind: string; doc: string; on_date: string; rate_paise: number; unit: string }[];
  any: { doc: string; on_date: string; rate_paise: number; unit: string; customer: string } | null;
  /** QUO-12: the customer's price-list rate, shown for reference. */
  list?: { price_list: string; rate_paise: number; unit: string } | null;
};

export async function fetchPriceMemory(customerId: string, itemId: string): Promise<PriceMemory | null> {
  if (isDemoMode()) {
    return itemId === "demo-item-1"
      ? { list: { price_list: "Distributors", rate_paise: 9000, unit: "kg" }, customer: [{ kind: "quoted", doc: "QT/2026-27/0061", on_date: "2026-11-02", rate_paise: 9250, unit: "kg" }, { kind: "sold", doc: "SO/2026-27/0355", on_date: "2026-10-12", rate_paise: 9100, unit: "kg" }], any: { doc: "QT/2026-27/0080", on_date: "2026-12-01", rate_paise: 9400, unit: "kg", customer: "Navrang Dyes" } }
      : null;
  }
  if (!UUID.test(customerId) || !UUID.test(itemId)) return null;
  const session = await getSession();
  if (!can(session, "quotations.view")) return null;
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.rpc("price_memory", { p_customer: customerId, p_item: itemId });
  return (data as PriceMemory | null) ?? null;
}

export type Credit = { outstanding_paise: number; overdue_paise: number; oldest_days: number; limit_paise: number | null; over_limit: boolean; overdue_too_long: boolean; overdue_days_threshold: number };

export async function fetchCredit(customerId: string, extraPaise = 0): Promise<Credit | null> {
  if (isDemoMode()) return customerId === "demo-c1" ? { outstanding_paise: 425_000_00, overdue_paise: 425_000_00, oldest_days: 67, limit_paise: 500_000_00, over_limit: false, overdue_too_long: true, overdue_days_threshold: 60 } : null;
  if (!UUID.test(customerId)) return null;
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.rpc("credit_status", { p_customer: customerId, p_extra_paise: Math.max(0, Math.round(extraPaise)) });
  return (data as Credit | null) ?? null;
}

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------
export async function saveOrder(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("orders.create");
  if (failed(session)) return session;
  const id = str(f, "orderId");
  const customerId = str(f, "customerId");
  if (!UUID.test(customerId)) return keep(f, { fieldErrors: { customerId: (await getTranslator()).t("forms.errors.required") } });
  const fromQuote = f.get("fromQuotation") === "yes";
  const lines = fromQuote ? null : readLines(f);
  if (!fromQuote && !lines) return keep(f, await fail("sales.errors.invalidLine"));
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("save_order", {
    p_tenant: session.tenant.id,
    p_order: UUID.test(id) ? id : null,
    p: {
      customer_id: customerId,
      order_date: optDate(str(f, "orderDate")),
      requested_date: optDate(str(f, "requestedDate")),
      customer_po_ref: str(f, "poRef") || null,
      delivery_address: str(f, "deliveryAddress") || null,
      notes: str(f, "notes") || null,
      ...(lines ? { lines } : {}),
    },
  });
  if (error || typeof data !== "string") return keep(f, await fail(salesErrorKey(error?.message)));
  revalidatePath("/sales/orders");
  redirect(`/sales/orders/${data}`);
}

export type StatusState = FormState & { credit?: Credit; hold?: boolean };

export async function setOrderStatus(_prev: StatusState, f: FormData): Promise<StatusState> {
  const status = str(f, "status");
  const session = await guard(status === "confirmed" ? "orders.create" : "orders.edit");
  if (failed(session)) return session;
  const id = str(f, "orderId");
  if (!UUID.test(id)) return fail("common.unexpectedError");
  if (status === "cancelled" && !str(f, "note")) return fail("forms.errors.reasonRequired");
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("set_order_status", {
    p_order: id,
    p_status: status,
    p_note: str(f, "note") || null,
    p_credit_reason: str(f, "creditReason") || null,
  });
  if (error) return fail(salesErrorKey(error.message));
  const result = data as { ok: boolean; credit?: Credit; hold?: boolean; approval?: string };
  if (!result.ok && result.approval === "pending") {
    // CRED-03: credit hold is on and this person cannot approve; the request went to the approvers.
    revalidatePath(`/sales/orders/${id}`);
    return { ok: true, message: (await getTranslator()).t("admin.approvals.sentForApproval") };
  }
  if (!result.ok) return { credit: result.credit, hold: result.hold };
  revalidatePath(`/sales/orders/${id}`);
  revalidatePath("/sales/orders");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Settings → Numbering
// ---------------------------------------------------------------------------
export async function saveSalesSettings(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("settings.manage");
  if (failed(session)) return session;
  const { t } = await getTranslator();
  const prefixes = { enquiry: str(f, "enquiry").toUpperCase(), quotation: str(f, "quotation").toUpperCase(), order: str(f, "order").toUpperCase() };
  const errors: Record<string, string> = {};
  for (const [k, v] of Object.entries(prefixes)) if (!/^[A-Z0-9-]{1,8}$/.test(v)) errors[k] = t("sales.numbering.invalidPrefix");
  const validity = Number(str(f, "validity"));
  const creditDays = Number(str(f, "creditDays"));
  if (!Number.isInteger(validity) || validity < 1 || validity > 180) errors.validity = t("forms.errors.invalidDays");
  if (!Number.isInteger(creditDays) || creditDays < 1 || creditDays > 365) errors.creditDays = t("forms.errors.invalidDays");
  if (Object.keys(errors).length) return keep(f, { fieldErrors: errors });
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("update_sales_settings", {
    p_tenant: session.tenant.id,
    p: { doc_prefixes: prefixes, quote_validity_days: validity, credit_overdue_days: creditDays, default_quote_terms: str(f, "terms") },
  });
  if (error) return keep(f, await fail(salesErrorKey(error.message)));
  revalidatePath("/settings/numbering");
  return { ok: true, message: t("whatsapp.saved") };
}
