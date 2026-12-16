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
4. Sign-in uses a one-time code by default. Under Authentication → Providers, enable **Phone** with an SMS provider (MSG91 or Twilio; Indian SMS needs a DLT-registered template) and/or **Email** OTP. Email OTP is enough for development. Leo's login asks for a 6-digit code, so edit Authentication → Email Templates → **Magic Link** to show `{{ .Token }}` instead of (or as well as) the link. `LOGIN_METHOD=email` turns on a temporary email-only sign-in for when no code can be delivered yet, but anyone who types a user's email address is then signed in as that user: use it only for a closed test, never with real data.
5. Under Authentication → URL Configuration, set the Site URL to the app's address (e.g. `https://leo-industrial-os.vercel.app`) and add `http://localhost:3000/**` to the redirect URLs.
6. On Vercel, add the same values as environment variables (Project → Settings → Environment Variables), plus `NEXT_PUBLIC_APP_URL`, then redeploy.

### WhatsApp and the message worker (Phase 4)

Messages are queued in the database and sent by a worker, so a failed send never undoes a business action.

1. **Worker key.** Generate a random key (e.g. `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`), put it in `WORKER_KEY`, and register its hash once in the Supabase SQL editor:
   `insert into app.worker_keys (key_hash) values (encode(sha256(convert_to('<the key>', 'UTF8')), 'hex'));`
   It unlocks only the `worker_*` functions. The service-role key is never used by the app.
2. **Cron.** The worker must run every few minutes: digests go out at each person's digest time, reminders follow their cadence and quiet hours, and queued messages are sent on the next tick. The GitHub Actions workflow `.github/workflows/worker-tick.yml` calls `/api/jobs/tick` every 5 minutes. In the GitHub repository, under Settings → Secrets and variables → Actions, add the secret `CRON_SECRET` (same value as on Vercel) and the variable `LEO_APP_URL` (the app's address). It runs from the default branch only; GitHub may start a run a few minutes late. `vercel.json` also calls the tick once a day at 09:00 IST as a backup (Vercel's Hobby plan allows only daily cron jobs; on Pro, change its schedule to `*/5 * * * *` and the workflow can be removed). Running both is safe.
3. **Meta WhatsApp Cloud API.** Create a Meta app with WhatsApp, add Leo's staff-bot number (`WHATSAPP_BOT_PHONE_NUMBER_ID`) and a permanent system-user token (`WHATSAPP_ACCESS_TOKEN`). Set the webhook to `https://<your-app>/api/whatsapp/webhook` with `WHATSAPP_VERIFY_TOKEN`, subscribe to `messages`, and set `WHATSAPP_APP_SECRET` so every webhook is signature-checked. Company numbers are onboarded under the same app (embedded signup); each company enters its phone number ID in **Settings → WhatsApp**.
4. **Templates.** Submit the templates shown in **Settings → WhatsApp → Message templates** (`src/lib/whatsapp/templates.ts`) for approval, category Utility, in en/gu/hi. Have the Gujarati/Hindi wording reviewed, and the MSME 43B(h) wording approved by a CA (it stays off until a company enables it).
5. Without Meta, `WHATSAPP_PROVIDER=log` prints messages to the server log, and every reminder can still be sent from the user's own WhatsApp with a statement link.

### Email, attachments and search (Phase 9)

1. **Email.** Create a [Resend](https://resend.com) account, verify the sending domain (SPF and DKIM DNS records), and set `RESEND_API_KEY` and `EMAIL_FROM` (an address on that domain). Invitations made with an email address are then emailed automatically, and **Email statement** appears on customers whose contact has an email address. Emails are queued in `messages` and sent by the same worker as WhatsApp, at most 3 per invitation or customer per day. Without a key, development prints emails to the server log instead (`EMAIL_PROVIDER=log` forces this anywhere); in production the email buttons stay hidden.
2. **Attachments.** The migration creates a private Storage bucket `attachments` (10 MB per file; PDF, images, Office files, CSV and text). Browsers upload straight to Storage through a one-time signed URL, so files never pass through Vercel's request-size limit. Storage policies allow a file only under a path the database has approved for that user and record; downloads use links valid for 10 minutes. Removing a file hides it but keeps it in Storage, and the reason is recorded in the audit log.
3. **Tally connector 0.3.0** also syncs suppliers and credit notes. Apply the migration and deploy the web app before updating the connector on customers' PCs.

### Reports, MFA and stock items (Phase 10)

1. **Reports** (`/reports/standard`): collections against a monthly target with month-end DSO, ageing, enquiry funnel, quotation turnaround, orders, stock movement and job work, for any period and (where it applies) salesperson. Figures come from one permission-checked SQL function (`report_data`); CSV exports are logged, and **Print / PDF** uses the browser's print-to-PDF. The dashboard (Today) has the same period and salesperson filter and links each figure to the list behind it. A sales executive always sees only their own figures.
2. **Two-step verification.** In Supabase, enable Authentication → Multi-Factor → **TOTP**. Anyone can add an authenticator app under **Settings → Security**; an owner who has verified with theirs can require it for owners and admins. While required, an owner or admin on a session without the app check has no permissions at all (enforced in `app.has_permission`), and the app sends them to `/mfa`.
3. **Tally connector 0.4.0** also reads stock items (name, base unit, HSN, closing stock). Map Tally units to the company's units under **Settings → Tally → Stock items and units**; an item in an unmapped unit is skipped until its unit is mapped. Closing stock becomes opening stock once, only when turned on and only for items with no stock history. Deploy the web app before updating connectors.
4. **AI drafts and import mapping** use `ANTHROPIC_API_KEY`. Follow-up and payment-reminder drafts are never sent by Leo: the person edits them and sends them from their own WhatsApp. Without a key, a fixed template in the customer's language is used. The invoice importer reads CSV and .xlsx; AI column matching sends only the headers and three sample rows, and the person confirms the columns before importing.
5. **Digests**: sales and store roles get their own daily digest, and owners and admins a Monday summary of the previous week. Add the `sales_digest`, `store_digest` and `owner_weekly` templates in Meta. When WhatsApp fails for a reminder or statement, the customer page offers sending the statement by email instead (no SMS fallback yet).
6. **Data export**: an owner can download all of the company's data as one JSON file from **Settings → Your data**; the export is written to the audit log.

### Branches, approvals and payment links (Phase 11)

1. **Custom roles and branches.** Under **Settings → Custom roles**, build a role from a built-in one and tick exactly what it may do (no one can grant a permission they lack; billing is never grantable). Under **Settings → Branches**, add plants or offices, then limit people to branches on **Settings → Users & roles**. A limited person sees only their branches' customers, invoices, enquiries, quotations and orders; RLS and triggers enforce this in the database, and reports and the dashboard get a branch filter. Stock, items and suppliers stay company-wide.
2. **Approvals.** **Settings → Approval rules** sets the discount and value limits above which a quotation waits for a sales manager or owner, and **credit hold**, under which an order that fails the credit check waits for accounts or the owner. Approvers are notified in the app and decide on `/approvals`. **Settings → Price lists** keeps a rate per item for each customer group; the list rate is shown beside price memory when quoting.
3. **Stock reservation.** A confirmed order can reserve free stock from its page; stock lists show reserved and available quantities.
4. **Payment links (Razorpay).** Each company connects its own Razorpay account in **Settings → Payments** (key ID, key secret, webhook secret). The secrets are never readable through the API: only the server, with `WORKER_KEY`, reads them. In Razorpay → Settings → Webhooks, add the URL shown on that page with the event `payment_link.paid`. A paid link becomes a receipt allocated to the oldest invoices (provisional until Tally confirms it, when Tally is on); repeated webhook deliveries are applied once.
5. **GSTIN auto-fill.** Set `GST_LOOKUP_URL` (with a `{gstin}` placeholder) and `GST_LOOKUP_KEY` for a licensed GST data provider (GSP / API vendor); `GST_LOOKUP_HEADER` names the header for the key if it is not a Bearer token. The customer and supplier forms then offer **Fetch details**. Without it, details are entered by hand.
6. **Batch certificates.** On a batch-tracked item's page, upload each batch's COA / MSDS. Once the batch is dispatched against an order, the order link shows the certificates for download (short-lived signed links, only while the link is live).
7. **Store digest** now counts purchase deliveries due or late. The `store_digest` template gained a parameter, so resubmit it in Meta.

### Billing, industry packs and business cards (Phase 12)

1. **Platform admin.** Make yourself a platform admin once in the Supabase SQL editor: `insert into app.platform_admins (user_id) values ('<your auth user id>');`. A **Platform** tab then appears in Settings (`/platform`). There you create plans (prices, users, modules, WhatsApp and AI allowances, trial days); prices exist only there, never in code. Mark one plan **Trial for new companies** to start every new company on its trial. For each company you can set the plan, trial end, paid-until date, grace days and any overrides. A company with no subscription (all existing companies, pilots) keeps full access.
2. **Access rules (enforced in the database).** The plan's modules (sales, stock, purchasing) limit what members can do. Seats limit invitations and active users. After the paid-until or trial date, a published grace period follows (15 days by default); after that the company is **read-only**: everything can still be viewed and exported, the owner can still pay, nothing is deleted, and queued WhatsApp/email messages wait until payment.
3. **Self-serve checkout (Razorpay Subscriptions).** In Leo's own Razorpay account, create a plan for each monthly/annual price and enter the `plan_…` IDs on the Platform page. Set `LEO_RAZORPAY_KEY_ID`, `LEO_RAZORPAY_KEY_SECRET` and `LEO_RAZORPAY_WEBHOOK_SECRET`, and add a webhook to `https://<your-app>/api/billing/razorpay` with the `subscription.*` events. Owners then pay from **Settings → Plan & billing**; each event is verified, recorded once in the billing history, and the paid-until date follows Razorpay's billing period. Publish the grace and cancellation policy in your terms as well (it is shown on the billing page).
4. **Industry packs.** **Settings → Industry pack** (or the onboarding form) chooses Chemicals, Industrial distribution or General. A pack suggests units and item categories, turns on batch tracking for new items (chemicals), and fills default quotation terms only if the company has none.
5. **Business cards.** **Scan business card** on the new-customer form reads a photo with Claude (`ANTHROPIC_API_KEY`) and fills the empty fields; the person checks and saves. The photo is not stored, and only metadata is logged.

The first person to sign in creates a company on `/onboarding` and becomes its owner. They invite the team from **Settings → Users & roles**; the invite link can be shared on WhatsApp.

## Conventions

- **Design tokens** live in `apps/web/src/app/globals.css` (ported from the Stitch design system). Use token classes (`bg-surface`, `text-danger`, `rounded-card`, `p-md`), never raw hex values.
- **Money** is always an integer number of paise. Format only at display time with `formatINR` / `formatINRCompact` from `src/lib/format.ts`.
- **Dates** display as DD-MM-YYYY in the tenant timezone (default Asia/Kolkata).
- **Every UI string** goes through `src/i18n/messages/{en,gu,hi}.ts`; lint fails on text written straight into JSX (`react/jsx-no-literals`, with a short list of allowed symbols and names in `apps/web/eslint.config.mjs`). Gujarati and Hindi strings are drafts until reviewed by native speakers.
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
| 9 | Shared foundations: file attachments on customers, suppliers and documents; email for invitations and statements; Tally suppliers and credit notes; document settings (GST display, units, default PO terms); setup checklist; sign-in and access log; global search; lint rule that keeps UI text in the dictionaries | **Done** (email needs a verified Resend domain) |
| 10 | Finish R1: sales and store digests and the Monday owner summary, email when WhatsApp fails, standard reports with CSV/PDF and a collection target, dashboard filters and sales/operations widgets, AI-drafted follow-ups and reminders (never auto-sent), quotation decision evidence, dispatch photos, Tally stock items and units, two-step verification for owners and admins, Excel import with AI column matching, full data export | **Done** (TOTP must be enabled in Supabase; new digest templates need Meta approval) |
