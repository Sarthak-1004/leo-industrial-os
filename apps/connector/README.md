# Leo Connector

A small background program for the Windows computer that runs **TallyPrime**. It reads customers, outstanding bills and receipts from Tally and sends them to Leo over HTTPS. Optionally, it posts receipts and sales orders that an owner or admin approved in Leo back into Tally (write-back, see below).

- **Read-only by default.** Sync only sends *Export* requests to Tally. Every request is checked before it is sent, and anything else is refused (`src/tally/xml.ts`, `assertReadOnly`).
- **Write-back only when switched on twice.** The company turns it on in Leo → Settings → Tally → Tally write-back, *and* `"writeback": true` is set in this computer's `connector.json`. Only voucher imports tagged by Leo are allowed: no ledgers, stock items or other masters, no deletes or cancellations (`src/tally/writeback.ts`, `assertVoucherImportOnly`).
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
| Suppliers | Ledgers under Sundry Creditors | Only changes since the last sync (by AlterID). Matched to Leo suppliers by Tally ID, then GSTIN, then name |
| Credit notes | Credit Note vouchers of debtors | Only changes since the last sync (by AlterID). Shown on the customer's timeline; balances still come from Tally's pending bills |
| Stock items | Stock items: name, base unit, HSN, closing stock | Only changes since the last sync (by AlterID). Matched to Leo items by Tally ID, then Tally name, then name. Units must be mapped in Leo first |

Connector 0.3.0 added suppliers and credit notes; 0.4.0 added stock items. Deploy the Leo server first: an older server refuses the new upload kinds (0.4.0 reads stock items only when the server asks for them).

Uploads go in chunks of up to 1,000 records, and every step is safe to retry. Leo applies a run only after all of it has arrived. Watermarks advance only after Leo has applied the run, so a failed run is simply repeated.

## Write-back (TALLY-10)

1. In Leo → Settings → Tally → **Tally write-back**, tick *Allow posting approved vouchers*, and enter the exact Tally names of the bank/cash ledger (for receipts) and the sales ledger (for orders).
2. Add `"writeback": true` to `C:\ProgramData\Leo\connector.json` and restart the connector. It logs `write-back allowed on this PC` at start.
3. Staff click **Send to Tally** on a receipt or an order; an owner or admin approves each one. Leo freezes exactly what will be posted at approval.
4. On its next heartbeat the connector posts approved vouchers into the selected company and reports each result. Failures show in Leo with Tally's error and notify owners and admins; they can retry after fixing the cause (for example, creating a missing ledger).

Every voucher carries `REMOTEID="leo-<kind>-<id>"`, so posting the same voucher again alters it instead of creating a duplicate. Receipts posted this way come back in the next sync and match the Leo receipt; the write-back list flags any that do not appear within a day. Sales orders are posted at taxable value (GST is charged on the Tally invoice); stock items must exist in Tally with the item's name or its *Name in Tally*.

**To confirm in the pilot:** the import response fields (`CREATED`, `ALTERED`, `LASTVCHID`), REMOTEID alter behaviour, and the Sales Order voucher layout against the customer's TallyPrime version.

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
