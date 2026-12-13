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
import { isValidGstin, normalizeContactPhone } from "@/lib/validation";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const optDate = (v: string) => (DATE.test(v) ? v : null);

/** Purchasing database messages → friendly text. */
async function operateErrorKey(message: string | undefined): Promise<MessageKey> {
  const m = message ?? "";
  if (m.includes("receipt exceeds the ordered quantity")) return "purchasing.errors.exceeds";
  if (m.includes("only an approved purchase order") || m.includes("approve the purchase order")) return "purchasing.errors.notApproved";
  if (m.includes("cannot change a purchase order")) return "purchasing.errors.transition";
  if (m.includes("batch number required")) return "purchasing.errors.batch";
  if (m.includes("more than is pending with the job worker")) return "jobWork.errors.tooMuch";
  if (m.includes("choose a job worker")) return "jobWork.errors.worker";
  if (m.includes("insufficient stock")) return "inventory.errors.insufficient";
  if (m.includes("no conversion")) return "inventory.errors.noConversion";
  if (m.includes("quantity must be positive")) return "inventory.errors.qty";
  if (m.includes("add at least one line")) return "sales.errors.noLines";
  if (m.includes("invalid line") || m.includes("unknown item")) return "sales.errors.invalidLine";
  if (m.includes("only a draft")) return "sales.errors.notDraft";
  if (m.includes("a reason is required")) return "forms.errors.reasonRequired";
  return dbErrorKey(m);
}

async function fail(key: MessageKey, extra?: string): Promise<FormState> {
  const { t } = await getTranslator();
  return { error: extra ? `${t(key)} ${extra}` : t(key) };
}

async function failDb(message: string): Promise<FormState> {
  const detail = message.match(/insufficient stock for (.*)$/)?.[1];
  return fail(await operateErrorKey(message), detail ? `(${detail})` : undefined);
}

async function guard(...permissions: Permission[]): Promise<FormState | Session> {
  if (isDemoMode()) return fail("common.demoBanner");
  const session = await getSession();
  if (!permissions.some((p) => can(session, p))) return fail("common.noAccess");
  return session;
}
const failed = (v: FormState | Session): v is FormState => !("tenant" in v);
const keep = (f: FormData, state: FormState): FormState => {
  if (state.ok) return state;
  const values: Record<string, string> = {};
  for (const [k, v] of f.entries()) if (typeof v === "string") values[k] = v;
  return { ...state, values };
};

// ---------------------------------------------------------------------------
// Suppliers (CRM-02)
// ---------------------------------------------------------------------------
export async function saveSupplier(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("purchasing.create", "inventory.move");
  if (failed(session)) return session;
  const { t } = await getTranslator();
  const errors: Record<string, string> = {};
  const gstin = str(f, "gstin").toUpperCase();
  const phoneRaw = str(f, "phone");
  const phone = phoneRaw ? normalizeContactPhone(phoneRaw) : null;
  const email = str(f, "email");
  if (str(f, "name").length < 2) errors.name = t("forms.errors.nameRequired");
  if (gstin && !isValidGstin(gstin)) errors.gstin = t("forms.errors.invalidGstin");
  if (phoneRaw && !phone) errors.phone = t("forms.errors.invalidPhone");
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errors.email = t("forms.errors.invalidEmail");
  const terms = Number(str(f, "terms") || 30);
  if (!Number.isInteger(terms) || terms < 0 || terms > 365) errors.terms = t("forms.errors.invalidDays");
  if (Object.keys(errors).length) return keep(f, { fieldErrors: errors });
  const id = str(f, "supplierId");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("save_supplier", {
    p_tenant: session.tenant.id,
    p_supplier: UUID.test(id) ? id : null,
    p: {
      name: str(f, "name"), code: str(f, "code") || null, gstin: gstin || null, address: str(f, "address") || null, city: str(f, "city") || null,
      contact_name: str(f, "contactName") || null, phone, email: email || null, payment_terms_days: terms,
      is_job_worker: f.get("isJobWorker") === "on", notes: str(f, "notes") || null, archived: f.get("archived") === "true",
    },
  });
  if (error) return keep(f, await fail(error.message.includes("suppliers_code_key") ? "forms.errors.duplicateCode" : await operateErrorKey(error.message)));
  revalidatePath("/purchasing", "layout");
  revalidatePath("/job-work", "layout");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Purchase orders (PUR-01/02)
// ---------------------------------------------------------------------------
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

export async function savePurchaseOrder(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("purchasing.create");
  if (failed(session)) return session;
  const { t } = await getTranslator();
  const supplier = str(f, "supplierId");
  if (!UUID.test(supplier)) return keep(f, { fieldErrors: { supplierId: t("forms.errors.required") } });
  const lines = readLines(f);
  if (!lines) return keep(f, await fail("sales.errors.invalidLine"));
  if (lines.length === 0) return keep(f, await fail("sales.errors.noLines"));
  const id = str(f, "poId");
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("save_purchase_order", {
    p_tenant: session.tenant.id,
    p_po: UUID.test(id) ? id : null,
    p: { supplier_id: supplier, order_date: optDate(str(f, "orderDate")), expected_date: optDate(str(f, "expectedDate")), terms: str(f, "terms") || null, notes: str(f, "notes") || null, lines },
  });
  if (error) return keep(f, await failDb(error.message));
  revalidatePath("/purchasing", "layout");
  redirect(`/purchasing/orders/${String(data)}`);
}

export async function setPoStatus(_prev: FormState, f: FormData): Promise<FormState> {
  const status = str(f, "status");
  const session = await guard(status === "approved" ? "purchasing.approve" : "purchasing.create");
  if (failed(session)) return session;
  const id = str(f, "poId");
  if (!UUID.test(id)) return fail("common.unexpectedError");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("set_po_status", { p_po: id, p_status: status, p_note: str(f, "note") || null });
  if (error) return failDb(error.message);
  revalidatePath(`/purchasing/orders/${id}`);
  revalidatePath("/purchasing");
  return { ok: true };
}

/** PUR-03: goods receipt; stock comes in through the ledger, with batches for tracked items. */
export async function recordGoodsReceipt(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("inventory.move", "purchasing.create");
  if (failed(session)) return session;
  const po = str(f, "poId");
  if (!UUID.test(po)) return fail("common.unexpectedError");
  const lines: Record<string, unknown>[] = [];
  for (const [key, value] of f.entries()) {
    if (!key.startsWith("qty:")) continue;
    const lineId = key.slice(4);
    const qty = Number(String(value).trim() || 0);
    if (!Number.isFinite(qty) || qty < 0) return fail("inventory.errors.qty");
    if (qty > 0 && UUID.test(lineId)) {
      lines.push({
        po_line_id: lineId, qty,
        batch_no: str(f, `batch:${lineId}`) || null,
        mfg_date: optDate(str(f, `mfg:${lineId}`)),
        expiry_date: optDate(str(f, `expiry:${lineId}`)),
      });
    }
  }
  if (lines.length === 0) return fail("sales.errors.noLines");
  const location = str(f, "locationId");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("record_goods_receipt", {
    p_po: po,
    p: {
      received_on: optDate(str(f, "receivedOn")), location_id: UUID.test(location) ? location : null,
      supplier_invoice_ref: str(f, "invoiceRef") || null, notes: str(f, "notes") || null, override_reason: str(f, "override") || null, lines,
    },
  });
  if (error) return failDb(error.message);
  revalidatePath(`/purchasing/orders/${po}`);
  revalidatePath("/inventory", "layout");
  return { ok: true };
}

export type LinkState = FormState & { url?: string };

/** PUR-06: send the PO to the supplier as a link (marks an approved PO as sent). */
export async function sharePoLink(_prev: LinkState, f: FormData): Promise<LinkState> {
  const session = await guard("purchasing.create");
  if (failed(session)) return session;
  const po = str(f, "poId");
  if (!UUID.test(po)) return fail("common.unexpectedError");
  const { token, hash } = newInviteToken();
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("create_po_link", { p_po: po, p_token_hash: hash });
  if (error) return failDb(error.message);
  revalidatePath(`/purchasing/orders/${po}`);
  return { ok: true, url: `${await appOrigin()}/po/${token}` };
}

// ---------------------------------------------------------------------------
// Job work (JOB-01…05)
// ---------------------------------------------------------------------------
export async function createChallan(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("inventory.move");
  if (failed(session)) return session;
  const { t } = await getTranslator();
  const supplier = str(f, "supplierId");
  if (!UUID.test(supplier)) return keep(f, { fieldErrors: { supplierId: t("jobWork.errors.worker") } });
  if (str(f, "process").length < 2) return keep(f, { fieldErrors: { process: t("forms.errors.required") } });
  let lines: { item_id: string; qty: number; unit: string; batch_id: string | null }[];
  try {
    const raw = JSON.parse(str(f, "lines") || "[]");
    if (!Array.isArray(raw) || raw.length > 50) throw new Error();
    lines = raw
      .filter((l) => typeof l.item_id === "string" && UUID.test(l.item_id))
      .map((l) => ({ item_id: l.item_id, qty: Number(l.qty), unit: String(l.unit ?? "").slice(0, 12), batch_id: typeof l.batch_id === "string" && UUID.test(l.batch_id) ? l.batch_id : null }));
  } catch {
    return keep(f, await fail("sales.errors.invalidLine"));
  }
  if (lines.length === 0) return keep(f, await fail("sales.errors.noLines"));
  if (lines.some((l) => !Number.isFinite(l.qty) || l.qty <= 0)) return keep(f, await fail("inventory.errors.qty"));
  const from = str(f, "fromLocationId");
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("create_job_work_challan", {
    p_tenant: session.tenant.id,
    p: {
      supplier_id: supplier, process: str(f, "process"), sent_on: optDate(str(f, "sentOn")), expected_return_on: optDate(str(f, "expectedReturnOn")),
      from_location_id: UUID.test(from) ? from : null, charges_ref: str(f, "chargesRef") || null, notes: str(f, "notes") || null,
      vehicle_no: str(f, "vehicle") || null, lines,
    },
  });
  if (error) return keep(f, await failDb(error.message));
  revalidatePath("/job-work", "layout");
  revalidatePath("/inventory", "layout");
  redirect(`/job-work/${String(data)}`);
}

/** JOB-03: material comes back (as is or processed); consumed and scrap quantities settle the challan. */
export async function recordChallanReturn(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("inventory.move");
  if (failed(session)) return session;
  const challan = str(f, "challanId");
  if (!UUID.test(challan)) return fail("common.unexpectedError");
  const lines: Record<string, unknown>[] = [];
  for (const [key] of f.entries()) {
    if (!key.startsWith("consumed:")) continue;
    const id = key.slice(9);
    if (!UUID.test(id)) continue;
    const num = (k: string) => Number(str(f, `${k}:${id}`) || 0);
    const consumed = num("consumed");
    const scrap = num("scrap");
    const outQty = num("outQty");
    if ([consumed, scrap, outQty].some((v) => !Number.isFinite(v) || v < 0)) return fail("inventory.errors.qty");
    if (consumed === 0 && scrap === 0 && outQty === 0) continue;
    const outItem = str(f, `outItem:${id}`);
    lines.push({
      line_id: id, consumed_qty: consumed, scrap_qty: scrap,
      output_item_id: UUID.test(outItem) ? outItem : null, output_qty: outQty || null, output_unit: str(f, `outUnit:${id}`) || null,
      output_batch_no: str(f, `outBatch:${id}`) || null, output_expiry_date: optDate(str(f, `outExpiry:${id}`)),
    });
  }
  if (lines.length === 0) return fail("sales.errors.noLines");
  const to = str(f, "toLocationId");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("record_job_work_return", {
    p_challan: challan,
    p: { received_on: optDate(str(f, "receivedOn")), to_location_id: UUID.test(to) ? to : null, notes: str(f, "notes") || null, lines },
  });
  if (error) return failDb(error.message);
  revalidatePath(`/job-work/${challan}`);
  revalidatePath("/job-work");
  revalidatePath("/inventory", "layout");
  return { ok: true };
}
