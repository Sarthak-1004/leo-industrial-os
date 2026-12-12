import { loadConfig } from "./config.ts";
import { LeoApi, LeoApiError } from "./leo/api.ts";
import { isScheduledSyncDue, runSync } from "./sync.ts";
import { httpTransport, TallyClient } from "./tally/client.ts";
import { fetchCompanies } from "./tally/extract.ts";
import { runWriteback } from "./writeback.ts";

const VERSION = "0.2.0";
const log = (msg: string) => console.log(`${new Date().toISOString()} ${msg}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const args = new Set(process.argv.slice(2));
  const config = loadConfig();
  const tally = new TallyClient(httpTransport(config.tallyUrl));
  const api = new LeoApi(config.leoUrl, config.key);

  if (args.has("--check")) {
    const companies = await fetchCompanies(tally);
    log(`Tally is reachable. Open companies: ${companies.map((c) => c.name).join(", ") || "(none)"}`);
    const remote = await api.heartbeat({ agent_version: VERSION, tally_reachable: true, companies });
    log(`Leo accepted the key. Status: ${remote.status}; selected company: ${remote.company ?? "(not selected yet)"}`);
    return;
  }

  let stopping = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => (stopping = true));
  let lastRun: Date | null = null;
  log(`Leo Connector ${VERSION} started (${config.writeback ? "write-back allowed on this PC" : "read-only"}). Tally: ${config.tallyUrl}`);

  while (!stopping) {
    try {
      let companies: { name: string }[] = [];
      let reachable = true;
      try {
        companies = await fetchCompanies(tally);
      } catch (error) {
        reachable = false;
        log(`Tally not reachable: ${error instanceof Error ? error.message : error}`);
      }
      const remote = await api.heartbeat({ agent_version: VERSION, tally_reachable: reachable, companies });
      if (remote.status === "revoked") throw new LeoApiError(401, "Key revoked");

      const due = remote.sync_requested || isScheduledSyncDue(new Date(), lastRun, remote, config.businessHours);
      if (reachable && remote.company && (due || args.has("--once"))) {
        if (!companies.some((c) => c.name === remote.company)) {
          log(`Company "${remote.company}" is not open in Tally; open it to sync.`);
        } else {
          lastRun = new Date();
          await runSync(tally, api, remote, log);
        }
      }
      // TALLY-10: only when enabled in Leo AND in this PC's config, and the selected company is open.
      if (reachable && config.writeback && remote.writeback_enabled && (remote.writeback_pending ?? 0) > 0
          && remote.company && companies.some((c) => c.name === remote.company)) {
        await runWriteback(tally, api, remote.company, log);
      }
      if (args.has("--once")) return;
    } catch (error) {
      if (error instanceof LeoApiError && (error.status === 401 || error.status === 403)) {
        log("Leo rejected this connector key. Generate a new key in Leo → Settings → Tally and update the config.");
        process.exitCode = 2;
        return;
      }
      log(`Sync error: ${error instanceof Error ? error.message : error}`);
      if (args.has("--once")) {
        process.exitCode = 1;
        return;
      }
    }
    await sleep(config.heartbeatSeconds * 1000);
  }
  log("Stopped.");
}

main().catch((error) => {
  log(`Fatal: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});
