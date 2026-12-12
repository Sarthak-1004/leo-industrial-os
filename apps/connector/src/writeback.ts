import type { LeoApi } from "./leo/api.ts";
import type { TallyClient } from "./tally/client.ts";
import { voucherFor } from "./tally/writeback.ts";

/**
 * TALLY-10: post approved vouchers into the selected Tally company, one by one, and report each
 * result to Leo. A failure on one voucher does not stop the others.
 */
export async function runWriteback(tally: TallyClient, api: LeoApi, company: string, log: (msg: string) => void = () => {}) {
  const { items } = await api.claimWritebacks(20);
  let posted = 0;
  let failed = 0;
  for (const item of items ?? []) {
    let result: { ok: boolean; voucherId: string | null; error: string | null };
    try {
      result = await tally.importVoucher(voucherFor(company, item));
    } catch (error) {
      result = { ok: false, voucherId: null, error: error instanceof Error ? error.message : String(error) };
    }
    await api.reportWriteback(item.id, result.ok, result.voucherId, result.error);
    if (result.ok) posted++;
    else failed++;
    log(`Write-back ${item.kind} ${item.remote_id}: ${result.ok ? `posted (${result.voucherId ?? "no id"})` : `failed: ${result.error}`}`);
  }
  return { posted, failed };
}
