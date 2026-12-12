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
4. Sign-in: under Authentication → Providers, enable **Phone** with an SMS provider (MSG91 or Twilio; Indian SMS needs a DLT-registered template) and/or **Email** OTP. Email OTP is enough for development.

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
- **Demo mode** reads sample data from `src/lib/data/demo.ts` through the same functions as the live app (`src/lib/data/collections.ts`).

## Build phases

| Phase | Scope | Status |
|---|---|---|
| 0 | Foundation: monorepo, design system, app shell, i18n, CI | **Done** |
| 1 | Platform core: OTP login, tenants, roles, RLS, audit | **Done** (needs a Supabase project to run live) |
| 2 | Customers and collections: customer 360, invoices, receipts with allocation, promises, follow-ups, ageing, MSME 43B(h), CSV import/export, live dashboard | **Done** |
| 3 | Tally connector: read-only agent, key pairing, company lock, mapping preview, incremental sync, provisional-receipt matching, sync health | **Done** (validate against a real TallyPrime in the pilot) |
| 4 | WhatsApp reminders, digest, staff bot → **R0, pilots start** | Next |
| 5 | Sales: enquiries, quotations, orders | |
| 6 | Stock, dispatch, AI capture → **R1** | |
| 7 | Operate (R1.1) | |
| 8 | Intelligence (R2) | |
