# Leo Industrial OS

WhatsApp-native, Tally-connected operations platform for Indian manufacturers and industrial distributors, by KesariX Technology.

| Where | What |
|---|---|
| [Leo_Industrial_OS_PRD_v2.0.md](Leo_Industrial_OS_PRD_v2.0.md) | Product requirements: the source of truth for scope |
| [design/stitch_export/](design/stitch_export/stitch_leo_industrial_os_platform/) | Stitch reference screens and design-system tokens |
| [apps/web](apps/web) | Next.js web app (desktop + mobile PWA) |
| [apps/connector](apps/connector) | Leo Connector: read-only TallyPrime → Leo sync agent for the customer's Tally PC |
| [supabase/migrations](supabase/migrations) | Postgres schema, RLS policies and RPC functions |

## Getting started

Requires Node 24 and pnpm.

```bash
pnpm install
pnpm dev          # http://localhost:3000
pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

Without Supabase settings the app runs in **demo mode** (development only): a sample owner session, nothing is saved. Production refuses to start without them.

### Connecting Supabase

1. Create a Supabase project (region: Mumbai, `ap-south-1`).
2. Apply the migrations in `supabase/migrations/` in order: `supabase link` then `supabase db push`, or paste each file into the SQL editor.
3. Copy `apps/web/.env.example` to `apps/web/.env.local` and fill in the project URL and publishable key. Never commit `.env.local`, and never put the service-role key in the app.
4. Sign-in: under Authentication → Providers, enable **Phone** with an SMS provider (MSG91 or Twilio; Indian SMS needs a DLT-registered template) and/or **Email** OTP. Email OTP is enough for development. Leo's login asks for a 6-digit code, so edit Authentication → Email Templates → **Magic Link** to show `{{ .Token }}` instead of (or as well as) the link.
5. Under Authentication → URL Configuration, set the Site URL to the app's address (e.g. `https://leo-industrial-os.vercel.app`) and add `http://localhost:3000/**` to the redirect URLs.
6. On Vercel, add the same values as environment variables (Project → Settings → Environment Variables), plus `NEXT_PUBLIC_APP_URL`, then redeploy.

### WhatsApp and the message worker (Phase 4)

Messages are queued in the database and sent by a worker, so a failed send never undoes a business action.

1. **Worker key.** Generate a random key (e.g. `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`), put it in `WORKER_KEY`, and register its hash once in the Supabase SQL editor:
   `insert into app.worker_keys (key_hash) values (encode(sha256(convert_to('<the key>', 'UTF8')), 'hex'));`
   It unlocks only the `worker_*` functions. The service-role key is never used by the app.
2. **Cron.** `vercel.json` calls `/api/jobs/tick` with `CRON_SECRET` once a day at 09:00 IST, because Vercel's Hobby plan allows only daily cron jobs. On Pro, change the schedule to `*/5 * * * *`; elsewhere, call it every few minutes with `Authorization: Bearer <CRON_SECRET>`.
3. **Meta WhatsApp Cloud API.** Create a Meta app with WhatsApp, add Leo's staff-bot number (`WHATSAPP_BOT_PHONE_NUMBER_ID`) and a permanent system-user token (`WHATSAPP_ACCESS_TOKEN`). Set the webhook to `https://<your-app>/api/whatsapp/webhook` with `WHATSAPP_VERIFY_TOKEN`, subscribe to `messages`, and set `WHATSAPP_APP_SECRET` so every webhook is signature-checked. Company numbers are onboarded under the same app (embedded signup); each company enters its phone number ID in **Settings → WhatsApp**.
4. **Templates.** Submit the templates shown in **Settings → WhatsApp → Message templates** (`src/lib/whatsapp/templates.ts`) for approval, category Utility, in en/gu/hi. Have the Gujarati/Hindi wording reviewed, and the MSME 43B(h) wording approved by a CA (it stays off until a company enables it).
5. Without Meta, `WHATSAPP_PROVIDER=log` prints messages to the server log, and every reminder can still be sent from the user's own WhatsApp with a statement link.

The first person to sign in creates a company on `/onboarding` and becomes its owner. They invite the team from **Settings → Users & roles**; the invite link can be shared on WhatsApp.

## Conventions

- **Design tokens** live in `apps/web/src/app/globals.css` (ported from the Stitch design system). Use token classes (`bg-surface`, `text-danger`, `rounded-card`, `p-md`), never raw hex values.
- **Money** is always an integer number of paise. Format only at display time with `formatINR` / `formatINRCompact` from `src/lib/format.ts`.
- **Dates** display as DD-MM-YYYY in the tenant timezone (default Asia/Kolkata).
- **Every UI string** goes through `src/i18n/messages/{en,gu,hi}.ts`. Gujarati and Hindi strings are drafts until reviewed by native speakers.
- **Cache Components is on.** Anything that reads cookies, the session or the current time must render inside a `<Suspense>` boundary; the `(app)` route group's `loading.tsx` provides one per page.
- **Security:** every table has row-level security. The app reads through RLS and writes only through `SECURITY DEFINER` functions that re-check the caller's permission. The role → permission matrix in `src/lib/auth/permissions.ts` is the source of truth; after changing it run `pnpm --filter web gen:permissions` to regenerate the SQL seed (a test fails if they drift).
- **Database tests** run the real migrations in PGlite (`apps/web/test/db`), so RLS and the functions are tested without a live database.
- **Balances are derived**, never stored: `receivable_balances` and `customer_balances` are views over invoices and receipt allocations. Receipts, allocations and follow-up history are append-only; mistakes are corrected by cancelling (with a reason), which keeps the record.
- **Tally is the source of truth once connected** (PRD 10.3): Tally bills carry Tally's pending amount; receipts recorded in Leo stay provisional until matched to a Tally receipt, then stop counting so nothing is counted twice. The connector authenticates with a per-company key (only its SHA-256 is stored) through `/api/connector/v1/*`.
- **Sales documents**: totals and GST (CGST+SGST within the state, IGST across states) are computed only in the database; a sent quotation version is frozen and revising creates a new version. Document numbers are per company and financial year (`QT/2026-27/0001`), generated with a row lock so concurrent users never collide.
- **Stock** is an append-only ledger in each item's base unit (`stock_movements`), keyed by item, godown and (for batch-tracked items) batch; on-hand is derived. Every posting goes through `app.post_movement`, which locks the item row, so concurrent issues cannot drive stock negative unless the company allows it. Outflows without a chosen batch are allocated first-expiry-first-out, skipping expired batches. Transfers and job-work movements are paired entries in one transaction; stock lying with job workers sits in a virtual location per job worker and is not counted as on hand.
- **Intelligence** (Phase 8): every number shown or spoken comes from deterministic SQL run with the user's permissions. Ask Leo gives Claude only read-only tools the user may use, lists the sources (with date ranges) of the tools actually called, logs no question text, and takes 👍/👎 feedback. Recommendations (`next_best_actions`) explain their evidence and say how sure they are; reorder suggestions never create a purchase order.
- **Purchasing**: only owners and admins (`purchasing.approve`) approve purchase orders or accept more than was ordered; every PO status change is logged (`po_events`), and goods receipts are immutable.
- **AI never writes records** (PRD AI-01): Claude (`claude-opus-5-5`, structured outputs, server-side refusal fallback) turns a message into a *draft*; confirming it runs the normal permission-checked functions as the confirming person — on the web or through the staff bot's Confirm button. Every AI call is logged without message text (`ai_requests`). Voice notes are transcribed and the audio is discarded.
- **Demo mode** reads sample data from `src/lib/data/demo.ts` through the same functions as the live app (`src/lib/data/collections.ts`).

## Build phases

| Phase | Scope | Status |
|---|---|---|
| 0 | Foundation: monorepo, design system, app shell, i18n, CI | **Done** |
| 1 | Platform core: OTP login, tenants, roles, RLS, audit | **Done** (needs a Supabase project to run live) |
| 2 | Customers and collections: customer 360, invoices, receipts with allocation, promises, follow-ups, ageing, MSME 43B(h), CSV import/export, live dashboard | **Done** |
| 3 | Tally connector: read-only agent, key pairing, company lock, mapping preview, incremental sync, provisional-receipt matching, sync health | **Done** (validate against a real TallyPrime in the pilot) |
| 4 | WhatsApp reminders (manual, bulk, automatic with review), consent and STOP, statement + UPI pay links, daily digests, staff bot, notifications, cost tracking → **R0** | **Done** (needs Meta templates approved to send live) |
| 5 | Sales: items, enquiry pipeline with follow-up rules, versioned quotations with server-side GST, price memory, share/print, accept → exactly-one order, credit checks, numbering | **Done** |
| 6 | Stock ledger with units and low-stock alerts, dispatch with partial/over-dispatch rules and reversal, order status links and WhatsApp dispatch messages, AI capture from pasted/forwarded messages and voice notes (drafts confirmed by a person) → **R1** | **Done** (AI needs `ANTHROPIC_API_KEY`; voice needs a speech-to-text provider) |
| 7 | Operate (R1.1): suppliers, purchase orders with approval, supplier links and print, goods receipts (partial, over-receipt with reason), godowns and transfers, batches with FEFO and expiry, job-work challans with returns, scrap and statutory-deadline warnings | **Done** (job-work return period needs CA validation, PRD D-07) |
| 8 | Intelligence (R2): Ask Leo (AI Q&A over the user's own data, with sources and "could not verify"), next-best actions with evidence and confidence, reorder suggestions with the formula shown, scheduled WhatsApp reports, customer portal link, Tally write-back of receipts and sales orders (opt-in on both sides, approval, idempotent, reconciliation), camera barcode lookup | **Done** (write-back and AI need validating in the pilot; email delivery and the second vertical pack are not built) |
