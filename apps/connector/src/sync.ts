import { randomUUID } from "node:crypto";
import type { ConnectorConfig, Kind, LeoApi } from "./leo/api.ts";
import type { TallyClient } from "./tally/client.ts";
import { fetchBills, fetchLedgers, fetchReceipts } from "./tally/extract.ts";

export const CHUNK_SIZE = 1000;

export type SyncResult = { status: string; counts?: Record<string, number>; sent: Record<Kind, number> };

/**
 * One sync run: read from Tally (read-only), then upload in chunks. Ledgers and receipts are
 * incremental from the watermarks Leo returned; bills are always a full outstanding snapshot.
 * Watermarks advance only after Leo has applied the run, so a failed run is simply repeated.
 */
export async function runSync(tally: TallyClient, api: LeoApi, config: ConnectorConfig, log: (msg: string) => void = () => {}): Promise<SyncResult> {
  if (!config.company) throw new Error("No Tally company selected in Leo yet");
  const company = config.company;
  const full = config.since.ledgers_alter_id === 0 && config.since.vouchers_alter_id === 0;

  log(`Reading ${company} from Tally (${full ? "full" : "changes only"})`);
  const [ledgers, bills, receipts] = [
    await fetchLedgers(tally, company, config.since.ledgers_alter_id),
    await fetchBills(tally, company),
    await fetchReceipts(tally, company, config.since.vouchers_alter_id),
  ];
  // reduce, not Math.max(...list): spreading 100k+ vouchers as arguments overflows the call stack.
  const highest = (start: number, rows: { alter_id: number }[]) => rows.reduce((max, r) => (r.alter_id > max ? r.alter_id : max), start);
  const watermarks = {
    ledgers_alter_id: highest(config.since.ledgers_alter_id, ledgers),
    vouchers_alter_id: highest(config.since.vouchers_alter_id, receipts),
  };

  const { run_id } = await api.startRun(randomUUID(), company, full);
  try {
    const batches: [Kind, unknown[]][] = [["ledgers", ledgers], ["bills", bills], ["receipts", receipts]];
    for (const [kind, items] of batches) {
      // Bills always get at least one (possibly empty) chunk: an empty snapshot means nothing is outstanding.
      if (items.length === 0 && kind !== "bills") continue;
      for (let i = 0, chunk = 0; i < Math.max(items.length, 1); i += CHUNK_SIZE, chunk++) {
        await api.putChunk(run_id, kind, chunk, items.slice(i, i + CHUNK_SIZE));
      }
    }
    const result = await api.finishRun(run_id, true, null, watermarks);
    log(`Sync ${result.status}: ${ledgers.length} ledgers, ${bills.length} bills, ${receipts.length} receipts`);
    return { ...result, sent: { ledgers: ledgers.length, bills: bills.length, receipts: receipts.length } };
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
