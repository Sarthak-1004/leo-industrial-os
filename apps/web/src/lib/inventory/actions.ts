"use server";

import { revalidatePath } from "next/cache";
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
import { sendQueuedSoon } from "@/lib/worker/send-soon";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

function stockErrorKey(message: string | undefined): MessageKey {
  const m = message ?? "";
  if (m.includes("insufficient stock")) return "inventory.errors.insufficient";
  if (m.includes("no conversion")) return "inventory.errors.noConversion";
  if (m.includes("quantity must be positive")) return "inventory.errors.qty";
  if (m.includes("exceeds the ordered quantity")) return "dispatch.errors.exceeds";
  if (m.includes("only a confirmed order")) return "dispatch.errors.notConfirmed";
  if (m.includes("add at least one line")) return "dispatch.errors.noLines";
  if (m.includes("batch number required")) return "purchasing.errors.batch";
  if (m.includes("choose two different godowns")) return "inventory.errors.sameGodown";
  if (m.includes("move the stock out before archiving")) return "inventory.errors.godownHasStock";
  if (m.includes("batch tracking can only change")) return "inventory.errors.batchLocked";
  return dbErrorKey(m);
}

async function fail(key: MessageKey, extra?: string): Promise<FormState> {
  const { t } = await getTranslator();
  return { error: extra ? `${t(key)} ${extra}` : t(key) };
}

async function guard(permission: Permission): Promise<FormState | Session> {
  if (isDemoMode()) return fail("common.demoBanner");
  const session = await getSession();
  if (!can(session, permission)) return fail("common.noAccess");
  return session;
}
const failed = (v: FormState | Session): v is FormState => !("tenant" in v);

/** INV-03: opening, receipt, issue or adjustment through the ledger. */
export async function recordMovement(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("inventory.move");
  if (failed(session)) return session;
  const item = str(f, "itemId");
  const type = str(f, "type");
  const qty = Number(str(f, "qty"));
  if (!UUID.test(item)) return fail("common.unexpectedError");
  if (!Number.isFinite(qty) || qty <= 0) return fail("inventory.errors.qty");
  if ((type === "issue" || type === "adjustment") && !str(f, "reason")) return fail("inventory.errors.reason");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("record_stock_movement", {
    p_tenant: session.tenant.id,
    p: {
      item_id: item, type, direction: str(f, "direction") || "in", qty, unit: str(f, "unit"), reason: str(f, "reason") || null,
      location_id: UUID.test(str(f, "locationId")) ? str(f, "locationId") : null,
      batch_id: UUID.test(str(f, "batchId")) ? str(f, "batchId") : null,
      batch_no: str(f, "batchNo") || null,
      mfg_date: DATE.test(str(f, "mfgDate")) ? str(f, "mfgDate") : null,
      expiry_date: DATE.test(str(f, "expiryDate")) ? str(f, "expiryDate") : null,
    },
  });
  if (error) {
    const detail = error.message.match(/insufficient stock for .*?: (.+)$/)?.[1];
    return fail(stockErrorKey(error.message), detail ? `(${detail})` : undefined);
  }
  revalidatePath("/inventory", "layout");
  const { t } = await getTranslator();
  return { ok: true, message: t("inventory.saved") };
}

/** INV-08: move stock between godowns as one paired posting. */
export async function transferStock(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("inventory.move");
  if (failed(session)) return session;
  const item = str(f, "itemId");
  const qty = Number(str(f, "qty"));
  if (!UUID.test(item) || !UUID.test(str(f, "fromId")) || !UUID.test(str(f, "toId"))) return fail("inventory.errors.sameGodown");
  if (!Number.isFinite(qty) || qty <= 0) return fail("inventory.errors.qty");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("transfer_stock", {
    p_tenant: session.tenant.id,
    p: {
      item_id: item, from_location_id: str(f, "fromId"), to_location_id: str(f, "toId"), qty, unit: str(f, "unit"),
      batch_id: UUID.test(str(f, "batchId")) ? str(f, "batchId") : null, reason: str(f, "reason") || null,
    },
  });
  if (error) {
    const detail = error.message.match(/insufficient stock for (.*)$/)?.[1];
    return fail(stockErrorKey(error.message), detail ? `(${detail})` : undefined);
  }
  revalidatePath("/inventory", "layout");
  const { t } = await getTranslator();
  return { ok: true, message: t("transfer.done") };
}

/** INV-08: add, rename, archive a godown or make it the default (settings.manage). */
export async function saveGodown(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("settings.manage");
  if (failed(session)) return session;
  const id = str(f, "locationId");
  const name = str(f, "name");
  if (name.length < 1 || name.length > 80) return fail("forms.errors.required");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("save_location", {
    p_tenant: session.tenant.id,
    p_location: UUID.test(id) ? id : null,
    p_name: name,
    p_default: f.get("makeDefault") === "yes",
    p_archived: f.get("archive") === "yes",
  });
  if (error) return fail(error.message.includes("locations_name_key") ? "inventory.errors.godownExists" : stockErrorKey(error.message));
  revalidatePath("/inventory", "layout");
  return { ok: true };
}

/** INV-09: switch batch tracking on or off (only before any stock is posted). */
export async function setBatchTracking(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("inventory.move");
  if (failed(session)) return session;
  const item = str(f, "itemId");
  if (!UUID.test(item)) return fail("common.unexpectedError");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("set_item_batch_tracking", { p_item: item, p_tracked: f.get("tracked") === "yes" });
  if (error) return fail(stockErrorKey(error.message));
  revalidatePath(`/inventory/${item}`);
  return { ok: true };
}

export async function saveItemUnit(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("inventory.move");
  if (failed(session)) return session;
  const item = str(f, "itemId");
  const unit = str(f, "unit");
  const remove = f.get("remove") === "yes";
  const factor = Number(str(f, "factor"));
  if (!UUID.test(item) || !unit || (!remove && (!Number.isFinite(factor) || factor <= 0))) return fail("inventory.errors.qty");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("save_item_unit", { p_item: item, p_unit: unit, p_factor: remove ? null : factor });
  if (error) return fail(stockErrorKey(error.message));
  revalidatePath(`/inventory/${item}`);
  return { ok: true };
}

/** ORD-06/07: dispatch lines of an order; stock leaves through the ledger. */
export async function recordDispatch(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("orders.edit");
  if (failed(session)) return session;
  const order = str(f, "orderId");
  if (!UUID.test(order)) return fail("common.unexpectedError");
  const lines: { order_line_id: string; qty: number }[] = [];
  for (const [key, value] of f.entries()) {
    if (!key.startsWith("qty:")) continue;
    const qty = Number(String(value).trim() || 0);
    if (!Number.isFinite(qty) || qty < 0) return fail("inventory.errors.qty");
    if (qty > 0 && UUID.test(key.slice(4))) lines.push({ order_line_id: key.slice(4), qty });
  }
  if (lines.length === 0) return fail("dispatch.errors.noLines");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("record_dispatch", {
    p_order: order,
    p: {
      dispatch_date: DATE.test(str(f, "date")) ? str(f, "date") : null,
      location_id: UUID.test(str(f, "locationId")) ? str(f, "locationId") : null,
      transporter: str(f, "transporter") || null,
      lr_number: str(f, "lr") || null,
      vehicle_no: str(f, "vehicle") || null,
      eway_bill_no: str(f, "eway").replace(/\s/g, "") || null,
      invoice_ref: str(f, "invoiceRef") || null,
      notes: str(f, "notes") || null,
      override_reason: str(f, "override") || null,
      lines,
    },
  });
  if (error) {
    const detail = error.message.match(/insufficient stock for (.*)$/)?.[1];
    return fail(stockErrorKey(error.message), detail ? `(${detail})` : undefined);
  }
  revalidatePath(`/sales/orders/${order}`);
  revalidatePath("/inventory", "layout");
  sendQueuedSoon(); // the customer's dispatch message (ORD-09), if one was queued
  return { ok: true };
}

export async function reverseDispatch(_prev: FormState, f: FormData): Promise<FormState> {
  const session = await guard("orders.create");
  if (failed(session)) return session;
  const id = str(f, "dispatchId");
  if (!UUID.test(id) || !str(f, "reason")) return fail("forms.errors.reasonRequired");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("reverse_dispatch", { p_dispatch: id, p_reason: str(f, "reason") });
  if (error) return fail(stockErrorKey(error.message));
  revalidatePath(`/sales/orders/${str(f, "orderId")}`);
  revalidatePath("/inventory", "layout");
  return { ok: true };
}

export type LinkState = FormState & { url?: string };

export async function shareOrderLink(_prev: LinkState, f: FormData): Promise<LinkState> {
  const session = await guard("orders.view");
  if (failed(session)) return session;
  const order = str(f, "orderId");
  if (!UUID.test(order)) return fail("common.unexpectedError");
  const { token, hash } = newInviteToken();
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("create_order_link", { p_order: order, p_token_hash: hash, p_days: 60 });
  if (error) return fail(stockErrorKey(error.message));
  return { ok: true, url: `${await appOrigin()}/o/${token}` };
}
