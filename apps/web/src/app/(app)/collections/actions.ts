"use server";

import { revalidatePath } from "next/cache";
import { getTranslator } from "@/i18n/server";
import type { FormState } from "@/lib/auth/actions";
import { dbErrorKey } from "@/lib/auth/db-errors";
import { can, getSession } from "@/lib/auth/session";
import type { ImportRow } from "@/lib/import/receivables";
import { isDemoMode } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function fail(key: Parameters<Awaited<ReturnType<typeof getTranslator>>["t"]>[0]): Promise<FormState> {
  const { t } = await getTranslator();
  return { error: t(key) };
}

/** Bulk-assign a collector to the selected customers (COL-13). An empty collector unassigns. */
export async function assignCollector(_prev: FormState, formData: FormData): Promise<FormState> {
  if (isDemoMode()) return fail("common.demoBanner");
  const session = await getSession();
  if (!can(session, "receivables.edit")) return fail("common.noAccess");
  const ids = formData.getAll("customerId").map(String).filter((id) => UUID.test(id));
  const collector = String(formData.get("collectorId") ?? "");
  if (ids.length === 0 || ids.length > 1000 || (collector && !UUID.test(collector))) return fail("common.unexpectedError");

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("assign_collector", {
    p_tenant: session.tenant.id,
    p_customers: ids,
    p_collector: collector || null,
  });
  if (error) return fail(dbErrorKey(error.message));
  revalidatePath("/collections");
  return { ok: true };
}

export type ImportResult = {
  error?: string;
  createdCustomers?: number;
  createdInvoices?: number;
  skipped?: { row: number; reason: string }[];
  failed?: { row: number; reason: string }[];
};

/** Import validated rows (TALLY-11, DATA-02). Rows are re-validated by shape here and by the database. */
export async function importReceivables(rows: ImportRow[]): Promise<ImportResult> {
  const { t } = await getTranslator();
  if (isDemoMode()) return { error: t("common.demoBanner") };
  const session = await getSession();
  if (!can(session, "receivables.edit") || !can(session, "customers.create")) return { error: t("common.noAccess") };
  if (!Array.isArray(rows) || rows.length === 0) return { error: t("importer.empty") };
  if (rows.length > 5000) return { error: t("importer.tooMany") };

  const clean = rows.map((r) => ({
    row: Number(r.row),
    customer_name: String(r.customer_name ?? "").slice(0, 200),
    gstin: r.gstin ? String(r.gstin).slice(0, 15) : null,
    phone: r.phone && /^\d{10,15}$/.test(String(r.phone)) ? String(r.phone) : null,
    invoice_ref: String(r.invoice_ref ?? "").slice(0, 60),
    invoice_date: String(r.invoice_date ?? ""),
    due_date: r.due_date ? String(r.due_date) : null,
    amount_paise: Number(r.amount_paise),
  }));
  if (clean.some((r) => !Number.isSafeInteger(r.amount_paise) || !/^\d{4}-\d{2}-\d{2}$/.test(r.invoice_date))) {
    return { error: t("common.unexpectedError") };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("import_receivables", { p_tenant: session.tenant.id, p_rows: clean });
  if (error) return { error: t(dbErrorKey(error.message)) };
  const result = data as { created_customers: number; created_invoices: number; skipped: ImportResult["skipped"]; failed: ImportResult["failed"] };
  revalidatePath("/collections");
  revalidatePath("/customers");
  revalidatePath("/");
  return {
    createdCustomers: result.created_customers,
    createdInvoices: result.created_invoices,
    skipped: result.skipped ?? [],
    failed: result.failed ?? [],
  };
}
