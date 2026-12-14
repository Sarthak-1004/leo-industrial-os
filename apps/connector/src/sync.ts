import { randomUUID } from "node:crypto";
import type { ConnectorConfig, Kind, LeoApi } from "./leo/api.ts";
import type { TallyClient } from "./tally/client.ts";
import { fetchBills, fetchCreditNotes, fetchLedgers, fetchReceipts, fetchStockItems, fetchSuppliers } from "./tally/extract.ts";

export const CHUNK_SIZE = 1000;

export type SyncResult = { status: string; counts?: Record<string, number>; sent: Record<Kind, number> };

/**
 * One sync run: read from Tally (read-only), then upload in chunks. Ledgers, suppliers, stock items, receipts and
 * credit notes are incremental from the watermarks Leo returned; bills are always a full outstanding
 * snapshot. Watermarks advance only after Leo has applied the run, so a failed run is simply repeated.
 */
export async function runSync(tally: TallyClient, api: LeoApi, config: ConnectorConfig, log: (msg: string) => void = () => {}): Promise<SyncResult> {
  if (!config.company) throw new Error("No Tally company selected in Leo yet");
  const company = config.company;
  const since = {
    ledgers_alter_id: config.since.ledgers_alter_id,
    vouchers_alter_id: config.since.vouchers_alter_id,
    // Servers before Phase 9 send no supplier/credit-note watermarks: read those in full.
    suppliers_alter_id: config.since.suppliers_alter_id ?? 0,
    credit_notes_alter_id: config.since.credit_notes_alter_id ?? 0,
    stock_items_alter_id: config.since.stock_items_alter_id ?? 0,
  };
  // A server that sends no stock watermark predates stock sync and would refuse the upload.
  const withStock = config.since.stock_items_alter_id !== undefined;
  const full = since.ledgers_alter_id === 0 && since.vouchers_alter_id === 0;

  log(`Reading ${company} from Tally (${full ? "full" : "changes only"})`);
  // Tally is read completely before anything is uploaded, one request at a time.
  const ledgers = await fetchLedgers(tally, company, since.ledgers_alter_id);
  const suppliers = await fetchSuppliers(tally, company, since.suppliers_alter_id);
  const stockItems = withStock ? await fetchStockItems(tally, company, since.stock_items_alter_id) : [];
  const bills = await fetchBills(tally, company);
  const receipts = await fetchReceipts(tally, company, since.vouchers_alter_id);
  const creditNotes = await fetchCreditNotes(tally, company, since.credit_notes_alter_id);
  // reduce, not Math.max(...list): spreading 100k+ vouchers as arguments overflows the call stack.
  const highest = (start: number, rows: { alter_id: number }[]) => rows.reduce((max, r) => (r.alter_id > max ? r.alter_id : max), start);
  const watermarks = {
    ledgers_alter_id: highest(since.ledgers_alter_id, ledgers),
    vouchers_alter_id: highest(since.vouchers_alter_id, receipts),
    suppliers_alter_id: highest(since.suppliers_alter_id, suppliers),
    credit_notes_alter_id: highest(since.credit_notes_alter_id, creditNotes),
    stock_items_alter_id: highest(since.stock_items_alter_id, stockItems),
  };

  const { run_id } = await api.startRun(randomUUID(), company, full);
  try {
    const batches: [Kind, unknown[]][] = [
      ["ledgers", ledgers], ["suppliers", suppliers], ["stock_items", stockItems], ["bills", bills], ["receipts", receipts],
      ["credit_notes", creditNotes],
    ];
    for (const [kind, items] of batches) {
      // Bills always get at least one (possibly empty) chunk: an empty snapshot means nothing is outstanding.
      if (items.length === 0 && kind !== "bills") continue;
      for (let i = 0, chunk = 0; i < Math.max(items.length, 1); i += CHUNK_SIZE, chunk++) {
        await api.putChunk(run_id, kind, chunk, items.slice(i, i + CHUNK_SIZE));
      }
    }
    const result = await api.finishRun(run_id, true, null, watermarks);
    log(`Sync ${result.status}: ${ledgers.length} customers, ${suppliers.length} suppliers, ${stockItems.length} stock items, ` +
      `${bills.length} bills, ${receipts.length} receipts, ${creditNotes.length} credit notes`);
    return {
      ...result,
      sent: {
        ledgers: ledgers.length, suppliers: suppliers.length, stock_items: stockItems.length, bills: bills.length,
        receipts: receipts.length, credit_notes: creditNotes.length,
      },
    };
  } catch (error) {
    await api.finishRun(run_id, false, error instanceof Error ? error.message : String(error), {}).catch(() => {});
    throw error;
  }
}

/** Scheduled sync is due every `interval` minutes inside business hours in the tenant's timezone. */
export function isScheduledSyncDue(now: Date, lastRun: Date | null, config: ConnectorConfig, hours: { start: number; end: number }): boolean {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: config.timezone }).format(now));
  if (hour < hours.start || hour >= hours.end) return false;
  return !lastRun || now.getTime() - lastRun.getTime() >= config.interval_minutes * 60_000;
}
