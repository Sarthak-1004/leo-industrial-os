# Leo Connector

A small background program for the Windows computer that runs **TallyPrime**. It reads customers, outstanding bills and receipts from Tally and sends them to Leo over HTTPS.

- **Read-only.** It only sends *Export* requests to Tally. Every request is checked before it is sent, and anything else is refused (`src/tally/xml.ts`, `assertReadOnly`). It never changes Tally data.
- **Outbound only.** It calls Leo; Leo never connects to the Tally computer. Tally's XML port is only used on `localhost`.
- **One key per company.** The key is shown once in Leo → Settings → Tally. Leo stores only its SHA-256, and the key can be revoked at any time.

## Install (about 10 minutes)

1. **Turn on Tally's XML port.** In TallyPrime: F1 Help → Settings → Connectivity → Client/Server configuration → *TallyPrime acts as* **Both**, port **9000**. Keep the company you want to sync open in Tally.
2. **Install Node.js 24 LTS** from nodejs.org.
3. **Copy this folder** to `C:\Leo\connector`, then run `npm install --omit=dev` in it.
4. In Leo, open **Settings → Tally → Generate connector key**, and save the configuration it shows as `C:\ProgramData\Leo\connector.json`:
   ```json
   { "leoUrl": "https://your-leo-address", "key": "…43 characters…" }
   ```
   Optional settings: `"tallyUrl"` (default `http://127.0.0.1:9000`) and `"businessHours": { "start": 8, "end": 21 }`.
5. **Check it:** `npm run check` should list your open Tally companies and confirm that Leo accepted the key.
6. In Leo, **choose the Tally company**, wait for the first data (the connector sends it within a minute), review the ledger mapping, and click **Start first sync**.

### Run it in the background

Run `npm start` to keep it running in a window. To run it as a Windows service that starts with the computer, use [NSSM](https://nssm.cc):

```bat
nssm install LeoConnector "C:\Program Files\nodejs\node.exe" "C:\Leo\connector\src\main.ts"
nssm set LeoConnector AppDirectory C:\Leo\connector
nssm set LeoConnector AppStdout C:\ProgramData\Leo\connector.log
nssm set LeoConnector AppStderr C:\ProgramData\Leo\connector.log
nssm start LeoConnector
```

## What it does

Every 60 seconds it sends a heartbeat (version, whether Tally is reachable, which companies are open) and receives its instructions. It syncs:

- every 30 minutes during business hours (in the company's timezone), and
- within a minute when someone clicks **Sync now** in Leo.

| Data | From Tally | How |
|---|---|---|
| Customers | Ledgers under Sundry Debtors | Only changes since the last sync (by AlterID) |
| Outstanding invoices | Pending debit bills of debtors | Full list every time, so settled bills are detected |
| Receipts | Receipt vouchers | Only changes since the last sync (by AlterID) |

Uploads go in chunks of up to 1,000 records, and every step is safe to retry. Leo applies a run only after all of it has arrived. Watermarks advance only after Leo has applied the run, so a failed run is simply repeated.

## Commands

| Command | Purpose |
|---|---|
| `npm start` | Run continuously |
| `npm run check` | Test Tally and Leo connectivity, then exit |
| `npm run once` | One heartbeat and one sync, then exit |
| `npm test` | Unit tests (sample Tally XML in `test/fixtures`) |

## To confirm in the pilot

The parsing is tested against sample responses written from TallyPrime's XML export format. Before the first customer goes live, run `npm run check` and a staged first sync against a real TallyPrime company. Then compare Leo's preview totals with Tally's **Bills Receivable** report, and confirm three things:

- the field names the connector requests (GSTIN in TallyPrime 3+, bill credit period, bill opening amount);
- that debit bills are exported with a negative sign;
- that receipt vouchers report the party amount as expected.

Adjust `src/tally/xml.ts` and `src/tally/extract.ts` if a TallyPrime version differs, and add the real response as a new fixture.

Still to do before wide rollout: package it as a signed `.exe` with auto-update (PRD 12.1) so customers don't need Node.js.
