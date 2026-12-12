import { readFileSync } from "node:fs";
import { join } from "node:path";

export type Config = {
  /** Leo base URL, e.g. https://app.leo.kesarix.com */
  leoUrl: string;
  /** Connector key shown once in Leo → Settings → Tally. */
  key: string;
  /** TallyPrime's local XML/HTTP port (Gateway of Tally → F1 Help → Settings → Connectivity). */
  tallyUrl: string;
  /** Scheduled sync window in the tenant's local hours (inclusive start, exclusive end). */
  businessHours: { start: number; end: number };
  heartbeatSeconds: number;
  /** TALLY-10: allow writing approved receipts/sales orders into Tally. Off unless set on this PC. */
  writeback: boolean;
};

const DEFAULTS = { tallyUrl: "http://127.0.0.1:9000", businessHours: { start: 8, end: 21 }, heartbeatSeconds: 60 };

/** Default config location: %ProgramData%\Leo\connector.json on Windows. Env vars override the file. */
export function configPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.LEO_CONFIG ?? join(env.ProgramData ?? env.PROGRAMDATA ?? "C:\\ProgramData", "Leo", "connector.json");
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, read: (path: string) => string = (p) => readFileSync(p, "utf8")): Config {
  let file: Partial<Config> = {};
  try {
    file = JSON.parse(read(configPath(env))) as Partial<Config>;
  } catch {
    // No file: environment variables only.
  }
  const config: Config = {
    leoUrl: (env.LEO_URL ?? file.leoUrl ?? "").replace(/\/+$/, ""),
    key: env.LEO_CONNECTOR_KEY ?? file.key ?? "",
    tallyUrl: env.TALLY_URL ?? file.tallyUrl ?? DEFAULTS.tallyUrl,
    businessHours: file.businessHours ?? DEFAULTS.businessHours,
    heartbeatSeconds: file.heartbeatSeconds ?? DEFAULTS.heartbeatSeconds,
    writeback: env.LEO_WRITEBACK === "1" || file.writeback === true,
  };
  if (!/^https:\/\//.test(config.leoUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(config.leoUrl)) {
    throw new Error("leoUrl must be an https:// address (http is allowed only for localhost testing)");
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(config.key)) throw new Error("key is missing or malformed: copy it from Leo → Settings → Tally");
  if (!/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(config.tallyUrl.replace(/\/+$/, ""))) {
    // Tally's XML port has no authentication; only talk to it on this machine.
    throw new Error("tallyUrl must point to this machine (localhost)");
  }
  return config;
}
