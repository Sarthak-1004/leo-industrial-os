import type { WritebackItem } from "../tally/writeback.ts";

/** HTTPS client for Leo's connector API. Outbound-only: Leo never connects to this machine. */

export type HeartbeatInfo = { agent_version: string; tally_reachable: boolean; companies: { name: string }[] };
export type ConnectorConfig = {
  status: "awaiting_mapping" | "active" | "revoked";
  company: string | null;
  sync_requested: boolean;
  /** Supplier and credit-note watermarks are absent on servers before Phase 9: treat as 0. */
  since: {
    ledgers_alter_id: number;
    vouchers_alter_id: number;
    suppliers_alter_id?: number;
    credit_notes_alter_id?: number;
    /** Absent on servers before Phase 10, which do not accept stock items: then they are not read. */
    stock_items_alter_id?: number;
  };
  interval_minutes: number;
  timezone: string;
  /** TALLY-10: the company enabled write-back in Leo, and how many approved vouchers wait. */
  writeback_enabled?: boolean;
  writeback_pending?: number;
};
export type Kind = "ledgers" | "bills" | "receipts" | "suppliers" | "credit_notes" | "stock_items";

export class LeoApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class LeoApi {
  private readonly baseUrl: string;
  private readonly key: string;
  private readonly fetchImpl: typeof fetch;
  constructor(baseUrl: string, key: string, fetchImpl: typeof fetch = fetch) {
    this.baseUrl = baseUrl;
    this.key = key;
    this.fetchImpl = fetchImpl;
  }

  /** POST with retries on network errors and 5xx/429; 4xx (bad key, wrong company) fail at once. */
  private async post<T>(path: string, body: unknown, attempts = 4): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        const res = await this.fetchImpl(`${this.baseUrl}/api/connector/v1${path}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${this.key}`, "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(60_000),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
        if (res.ok) return data;
        const error = new LeoApiError(res.status, data.error ?? `HTTP ${res.status}`);
        if (res.status < 500 && res.status !== 429) throw error;
        lastError = error;
      } catch (error) {
        if (error instanceof LeoApiError && error.status < 500 && error.status !== 429) throw error;
        lastError = error;
      }
      await sleep(Math.min(30_000, 1000 * 2 ** attempt));
    }
    throw lastError;
  }

  heartbeat(info: HeartbeatInfo) {
    return this.post<ConnectorConfig>("/heartbeat", info);
  }
  startRun(runKey: string, company: string, full: boolean) {
    return this.post<{ run_id: string }>("/runs", { run_key: runKey, company, full });
  }
  putChunk(runId: string, kind: Kind, chunkNo: number, items: unknown[]) {
    return this.post<{ ok: true }>(`/runs/${runId}/chunks`, { kind, chunk_no: chunkNo, items });
  }
  claimWritebacks(limit = 20) {
    return this.post<{ items: WritebackItem[] }>("/writeback/claim", { limit });
  }
  reportWriteback(id: string, ok: boolean, voucherNumber: string | null, error: string | null) {
    return this.post<{ ok: true }>("/writeback/report", { id, ok, voucher_number: voucherNumber, error });
  }
  finishRun(runId: string, ok: boolean, error: string | null, watermarks: Record<string, number>) {
    return this.post<{ status: string; counts?: Record<string, number> }>(`/runs/${runId}/finish`, { ok, error, watermarks });
  }
}
