import "server-only";
import type { Session } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type TallyStatus = {
  enabled: boolean;
  connector: "awaiting_mapping" | "active" | null;
  lastSuccessAt: string | null;
  lastSeenAt: string | null;
};

/** Sync freshness for the top bar and dashboard (DASH-04). Any member may see it. */
export async function getTallyStatus(session: Session): Promise<TallyStatus | null> {
  if (session.demo) {
    const at = new Date(Date.now() - 14 * 60_000).toISOString();
    return { enabled: true, connector: "active", lastSuccessAt: at, lastSeenAt: at };
  }
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.rpc("tally_status", { p_tenant: session.tenant.id });
  if (!data) return null;
  const d = data as Record<string, unknown>;
  return {
    enabled: Boolean(d.enabled),
    connector: (d.connector as TallyStatus["connector"]) ?? null,
    lastSuccessAt: (d.last_success_at as string | null) ?? null,
    lastSeenAt: (d.last_seen_at as string | null) ?? null,
  };
}

export type Connector = {
  id: string;
  keyHint: string;
  status: "awaiting_mapping" | "active";
  companyName: string | null;
  companies: string[];
  agentVersion: string | null;
  tallyReachable: boolean | null;
  lastSeenAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  syncRequestedAt: string | null;
};
export type StagedSummary = {
  ledgers: number;
  suppliers: number;
  bills: number;
  receipts: number;
  creditNotes: number;
  stockItems: number;
  pendingPaise: number;
  manualOpen: number;
};
export type MappingRow = { ledger: string; gstin: string | null; match: "tally_id" | "gstin" | "name" | "new"; customerName: string | null };
export type SyncRun = { id: string; startedAt: string; status: string; counts: Record<string, number>; errors: { kind: string; item: string; error: string }[]; error: string | null };
export type UnmatchedReceipt = { id: string; customerId: string; customerName: string; amountPaise: number; receivedOn: string; reference: string | null };

export type TallySettings = {
  connector: Connector | null;
  staged: StagedSummary | null;
  mapping: MappingRow[];
  runs: SyncRun[];
  unmatched: UnmatchedReceipt[];
};

export async function getTallySettings(session: Session): Promise<TallySettings> {
  if (session.demo) return demoSettings();
  const supabase = await createSupabaseServerClient();
  const { data: c } = await supabase
    .from("tally_connectors")
    .select("id, key_hint, status, company_name, companies, agent_version, tally_reachable, last_seen_at, last_success_at, last_error, sync_requested_at")
    .eq("tenant_id", session.tenant.id)
    .is("revoked_at", null)
    .maybeSingle();
  const row = c as Record<string, unknown> | null;
  const connector: Connector | null = row
    ? {
        id: String(row.id),
        keyHint: String(row.key_hint),
        status: row.status as Connector["status"],
        companyName: (row.company_name as string | null) ?? null,
        companies: ((row.companies as { name?: string }[] | null) ?? []).map((x) => String(x.name ?? "")).filter(Boolean),
        agentVersion: (row.agent_version as string | null) ?? null,
        tallyReachable: (row.tally_reachable as boolean | null) ?? null,
        lastSeenAt: (row.last_seen_at as string | null) ?? null,
        lastSuccessAt: (row.last_success_at as string | null) ?? null,
        lastError: (row.last_error as string | null) ?? null,
        syncRequestedAt: (row.sync_requested_at as string | null) ?? null,
      }
    : null;

  const [staged, mapping, runs, unmatched] = await Promise.all([
    connector?.status === "awaiting_mapping" ? supabase.rpc("tally_staged_summary", { p_tenant: session.tenant.id }) : Promise.resolve({ data: null }),
    connector?.status === "awaiting_mapping" ? supabase.rpc("tally_mapping_preview", { p_tenant: session.tenant.id }) : Promise.resolve({ data: [] }),
    supabase.from("sync_runs").select("id, started_at, status, counts, errors, error").eq("tenant_id", session.tenant.id).order("started_at", { ascending: false }).limit(10),
    supabase.rpc("unmatched_provisional_receipts", { p_tenant: session.tenant.id }),
  ]);
  const s = staged.data as Record<string, unknown> | null;
  return {
    connector,
    staged: s
      ? {
          ledgers: Number(s.ledgers),
          suppliers: Number(s.suppliers ?? 0),
          bills: Number(s.bills),
          receipts: Number(s.receipts),
          creditNotes: Number(s.credit_notes ?? 0),
          stockItems: Number(s.stock_items ?? 0),
          pendingPaise: Number(s.pending_paise),
          manualOpen: Number(s.manual_open),
        }
      : null,
    mapping: ((mapping.data ?? []) as Record<string, unknown>[]).map((m) => ({
      ledger: String(m.ledger),
      gstin: (m.gstin as string | null) ?? null,
      match: m.match as MappingRow["match"],
      customerName: (m.customer_name as string | null) ?? null,
    })),
    runs: ((runs.data ?? []) as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      startedAt: String(r.started_at),
      status: String(r.status),
      counts: (r.counts as Record<string, number>) ?? {},
      errors: (r.errors as SyncRun["errors"]) ?? [],
      error: (r.error as string | null) ?? null,
    })),
    unmatched: ((unmatched.data ?? []) as Record<string, unknown>[]).map((u) => ({
      id: String(u.id),
      customerId: String(u.customer_id),
      customerName: String(u.customer_name),
      amountPaise: Number(u.amount_paise),
      receivedOn: String(u.received_on),
      reference: (u.reference as string | null) ?? null,
    })),
  };
}

function demoSettings(): TallySettings {
  const now = Date.now();
  const iso = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
  return {
    connector: {
      id: "demo",
      keyHint: "Xk3P9a",
      status: "active",
      companyName: "Ankleshwar ChemWorks Pvt. Ltd. (2026-27)",
      companies: ["Ankleshwar ChemWorks Pvt. Ltd. (2026-27)"],
      agentVersion: "0.1.0",
      tallyReachable: true,
      lastSeenAt: iso(1),
      lastSuccessAt: iso(14),
      lastError: null,
      syncRequestedAt: null,
    },
    staged: null,
    mapping: [],
    runs: [
      { id: "r3", startedAt: iso(14), status: "applied", counts: { ledgers_unchanged: 186, bills_unchanged: 409, bills_updated: 3, receipts_created: 2, receipts_matched: 1 }, errors: [], error: null },
      { id: "r2", startedAt: iso(44), status: "applied", counts: { ledgers_unchanged: 186, bills_unchanged: 412, receipts_created: 1, receipts_matched: 0 }, errors: [], error: null },
      { id: "r1", startedAt: iso(74), status: "failed", counts: {}, errors: [], error: "Tally HTTP 503" },
    ],
    unmatched: [],
  };
}

// ---------------------------------------------------------------------------
// TALLY-05 stock items and units
// ---------------------------------------------------------------------------
export type TallyUnit = { tallyUnit: string; unit: string | null; mapped: boolean; items: number };
export type TallyItemPreview = { name: string; unit: string; closing: number | null; match: "tally_id" | "tally_name" | "name" | "new"; itemId: string | null; itemName: string | null };
export type TallyItemsSettings = { connected: boolean; units: TallyUnit[]; items: TallyItemPreview[]; companyUnits: string[]; importStock: boolean };

export async function getTallyItemsSettings(session: Session): Promise<TallyItemsSettings> {
  if (session.demo) {
    return {
      connected: true,
      companyUnits: ["kg", "MT", "L", "KL", "drum", "bag", "nos"],
      importStock: false,
      units: [{ tallyUnit: "kg", unit: "kg", mapped: true, items: 0 }, { tallyUnit: "Bags", unit: null, mapped: false, items: 0 }],
      items: [],
    };
  }
  const supabase = await createSupabaseServerClient();
  const [{ data: connector }, { data: tenant }, units, items] = await Promise.all([
    supabase.from("tally_connectors").select("id").eq("tenant_id", session.tenant.id).is("revoked_at", null).maybeSingle(),
    supabase.from("tenants").select("units, tally_import_stock").eq("id", session.tenant.id).single(),
    supabase.rpc("tally_units", { p_tenant: session.tenant.id }),
    supabase.rpc("tally_item_preview", { p_tenant: session.tenant.id }),
  ]);
  const t = (tenant ?? {}) as { units?: string[]; tally_import_stock?: boolean };
  return {
    connected: Boolean(connector),
    companyUnits: t.units ?? [],
    importStock: Boolean(t.tally_import_stock),
    units: ((units.data ?? []) as Record<string, unknown>[]).map((u) => ({
      tallyUnit: String(u.tally_unit),
      unit: (u.unit as string | null) ?? null,
      mapped: Boolean(u.mapped),
      items: Number(u.items ?? 0),
    })),
    items: ((items.data ?? []) as Record<string, unknown>[]).map((i) => ({
      name: String(i.name),
      unit: String(i.unit ?? ""),
      closing: i.closing === null || i.closing === undefined || i.closing === "" ? null : Number(i.closing),
      match: i.match as TallyItemPreview["match"],
      itemId: (i.item_id as string | null) ?? null,
      itemName: (i.item_name as string | null) ?? null,
    })),
  };
}
