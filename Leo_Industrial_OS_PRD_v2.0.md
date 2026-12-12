# Leo Industrial OS — Product Requirements Document v2.0

**KesariX Technology · Product & Engineering**
*A WhatsApp-native, Tally-connected operating layer for Indian manufacturers and industrial distributors.*

| Document control | Details |
|---|---|
| Version | 2.0 (supersedes both v1.0 drafts) |
| Date | 12 December 2026 |
| Status | Draft for stakeholder review: replaces the consolidated v1.0 baseline once approved |
| Classification | Confidential / internal planning |
| Owner | KesariX Product Team |
| Initial market | Bharuch, Ankleshwar, Panoli, Dahej, Vapi, Surat (Gujarat), then wider India |
| Source documents | Leo Industrial OS PRD v1.0 (Part I) and Leo Industrial OS Complete PRD v1.0 (Part II) |

### What changed from v1.0

1. **Strategic repositioning.** v1.0 described a broad "lite ERP". v2.0 enters the market through **collections and owner visibility**, then expands to sales, stock and purchasing.
2. **WhatsApp becomes the input channel, not just a notification channel.** Staff can create enquiries, follow-ups and orders by forwarding messages or sending voice notes.
3. **Tally sync is added.** Receivables, customers and items are pulled from TallyPrime, so nobody enters the same data twice.
4. **New features:** daily owner digest, UPI-linked payment reminders, MSME 45-day (Section 43B(h)) tracking, credit control, price memory, order status links, dispatch details, job-work challans, GSTIN auto-fill, AI-assisted spreadsheet import, Gujarati/Hindi language support and vertical packs.
5. **All conflicts between the two v1.0 drafts are resolved** (Section 10.1). Requirement IDs are now canonical; a v1.0 → v2.0 traceability map is in Appendix A.
6. **The generic AI chat assistant is deferred.** AI is first used in targeted, verifiable places: message and voice parsing, digests, reminder drafts and import mapping.
7. **Pricing and packaging are revised**, and explicit kill criteria are added.

---

## Contents

1. Executive summary
2. Problem, opportunity and competition
3. Strategy: the wedge and the expansion path
4. Goals, non-goals, success metrics and kill criteria
5. Target customer, first vertical, personas and jobs-to-be-done
6. Product principles
7. Roles, permissions and tenancy
8. Release plan
9. Functional requirements
10. Core workflows and business rules
11. Data model
12. Technical architecture and integrations
13. Security, privacy and compliance
14. Non-functional requirements
15. UX, language and design
16. Analytics and reporting
17. Pricing, packaging and onboarding
18. Go-to-market and pilot programme
19. Delivery plan
20. QA strategy and acceptance criteria
21. Risks and mitigations
22. Open decisions
23. Glossary
- Appendix A: v1.0 → v2.0 traceability
- Appendix B: discovery interview guide
- Appendix C: launch checklist
- Appendix D: change control

---

## 1. Executive summary

Leo Industrial OS is a cloud-based, multi-tenant operations platform for small and mid-sized Indian manufacturers, industrial distributors and traders. Today these businesses run on WhatsApp, Excel, paper registers and Tally. Leo connects those tools rather than replacing them:

- **Tally stays the accounting system.** Leo reads from it, so outstanding balances, customers and items appear with no typing.
- **WhatsApp stays the communication channel.** Leo turns forwarded messages and voice notes into structured enquiries, follow-ups and orders, and sends reminders and digests back through WhatsApp.
- **Leo becomes the operational memory.** It records who owes what, which enquiries need follow-up, what was quoted, where each order is, and what is in stock.

**Vision:** the simplest operating system for Indian industrial businesses, one that people actually use because it works the way they already work.

**Positioning:** for Gujarat manufacturers and distributors who run their business on WhatsApp and Tally, Leo is the operations layer that collects payments faster, makes sure no enquiry is forgotten, and gives the owner a daily picture of the business on WhatsApp, without double entry or a heavy ERP project.

**Why we will win**

| Advantage | Why it matters |
|---|---|
| WhatsApp-native input (forwarding, voice notes in Gujarati/Hindi) | Frontline staff adopt it because they don't have to change habits |
| Tally sync | Value appears on day one, with no double entry for accounts staff |
| Collections-first wedge | It targets the owner's most urgent pain (cash), and the value is easy to measure in rupees |
| Local presence in Gujarat clusters | On-site onboarding, Gujarati support and cluster referrals are hard for national players to copy |
| Vertical packs (chemicals first) | Leo speaks the customer's language: batches, drums, COAs, job work |
| Trustworthy foundations | Append-only ledgers, tenant isolation and verifiable AI build trust with owners |

---

## 2. Problem, opportunity and competition

### 2.1 Customer problems

| # | Problem | Who feels it | Business impact |
|---|---|---|---|
| P1 | Payments are collected late; follow-up depends on memory and phone calls | Owner, accounts | Working-capital stress, interest costs, bad debts |
| P2 | Enquiries and quotations are lost in WhatsApp chats and calls | Owner, sales | Lost orders, slow quotes |
| P3 | The owner has to ask several people every day for status updates | Owner | Owner time wasted, decisions made late |
| P4 | Order and dispatch status is unclear; customers keep calling "where is my order?" | Sales, dispatch, customers | Friction, missed delivery dates |
| P5 | Stock figures are out of date or untrusted | Store, sales | Overpromising, emergency purchases |
| P6 | Material at job workers is tracked on paper | Store, owner | Lost material, compliance exposure |
| P7 | ERPs are too expensive, too complex or too slow to implement | Owner | Businesses stay on Excel |
| P8 | Software is English-only and desktop-only; frontline staff won't use it | Staff | Failed adoption |

### 2.2 Opportunity

Gujarat's industrial clusters have a dense population of SME manufacturers and distributors. Most already have Tally for accounting and WhatsApp for everything else; what they lack is the layer between the two. A product that plugs into both, delivers value in the first week and is sold and supported locally can earn a defensible position. Generic national tools serve this segment poorly.

### 2.3 Competitive landscape

| Category | Examples | Their strength | Their gap that Leo exploits |
|---|---|---|---|
| Accounting / billing | TallyPrime, Busy, Marg, Vyapar | Installed base, GST billing, trust | Weak on enquiries, follow-up, collections workflow and mobile staff use |
| Generic CRM | Zoho CRM, LeadSquared, Kylas, Bitrix24 | Mature pipelines | Not industrial; no Tally-native receivables, stock or job work; generic onboarding |
| SME ERP | Zoho Inventory/One, ERPNext, Odoo | Breadth | Implementation effort, complexity, English-first, low frontline adoption |
| WhatsApp tools | Interakt, Wati, AiSensy, Gupshup | Messaging and broadcasts | No operational data model; they send messages but have no business record behind them |
| Local developers | Custom builds | Fully tailored | Unmaintained, costly, single-customer |
| Status quo | Excel + WhatsApp + phone | Free and familiar | The problems listed in Section 2.1 |

**The main threat is the status quo, not a competitor.** Leo must be easier than WhatsApp-plus-Excel for daily tasks, not just better organised.

### 2.4 Assumptions to validate in discovery

| # | Assumption | How we validate | Pass signal |
|---|---|---|---|
| A1 | Late collections rank as a top-2 owner pain | Owner interviews: rank pains | ≥ 60% of owners rank collections in their top 2 |
| A2 | Owners will connect Tally to a cloud tool | Ask for a test connection during the pilot | ≥ 4 of 5 pilots allow read-only sync |
| A3 | Staff will forward WhatsApp messages and send voice notes to a Leo number | Prototype test with sales staff | Staff complete the task without coaching |
| A4 | Gujarati voice transcription is accurate enough for business notes | Technical spike with real recordings | ≥ 85% of key fields correct after AI extraction |
| A5 | Customers will pay ₹5,000–8,000/month plus an onboarding fee | Paid pilot offers | ≥ 2 of 5 pilots commit to paying |
| A6 | The chemicals segment is a good first vertical | Interview mix across segments | Clearer pain and willingness to pay than other segments |

---

## 3. Strategy: the wedge and the expansion path

### 3.1 The wedge: "Collect" (Release 0)

Start where value is fastest and needs the least data entry:

1. Connect Tally, and customers plus outstanding invoices appear automatically.
2. Leo shows ageing, overdue amounts and invoices approaching the 43B(h) 45-day limit.
3. Accounts staff send WhatsApp payment reminders that include a UPI payment link.
4. The owner receives a daily WhatsApp digest: collections due, collected and overdue.

**The first value moment:** within 7 days, the owner sees money collected sooner because of Leo.

### 3.2 Expansion: "Sell", then "Operate"

| Stage | Adds | Why at this point |
|---|---|---|
| R0 Collect | Tally sync, collections, reminders, digest | Fastest, measurable value; builds trust |
| R1 Sell | Enquiries via WhatsApp/voice, quotations, orders, credit control, basic stock, dispatch | The team is already using Leo; extend it to the sales cycle |
| R1.1 Operate | Purchasing, multi-location, job work, batches, approvals | Deeper operations once usage is habitual |
| R2 Intelligence | AI Q&A, reorder suggestions, Tally write-back, customer portal | Built on clean data from earlier releases |

> **Decision gate:** if discovery shows that enquiry loss (P2) clearly outranks collections (P1) for the chosen vertical, swap R0 and R1. The architecture supports either order. This decision must be recorded before the R0 build starts (D-01).

---

## 4. Goals, non-goals, success metrics and kill criteria

### 4.1 Business goals

- Sign 5 design-partner pilots in one vertical and convert at least 3 to paid plans.
- Reach repeatable onboarding: a new tenant live within 3 working days, without engineering help.
- Prove measurable outcomes: days sales outstanding (DSO) reduced, follow-up coverage improved, and the owner's time spent chasing updates reduced.
- Keep gross margin healthy after messaging, AI, hosting and support costs.
- Use service revenue (onboarding, migration) to fund development without fragmenting the roadmap.

### 4.2 Product goals by release

| Release | Product goal |
|---|---|
| R0 | An accounts user and the owner can see, chase and record collections with no double entry |
| R1 | A sales user can take an enquiry from WhatsApp or voice through to order; stock and dispatch are visible |
| R1.1 | Purchase, job work, multi-location and batch operations run inside Leo |
| R2 | Owners get trustworthy AI answers and recommendations |

### 4.3 Non-goals (until explicitly re-prioritised)

- General ledger, P&L, balance sheet, GST return filing, e-invoice or e-way bill **generation**. Leo stores reference numbers only.
- Writing back to Tally in R0 or R1 (read-only sync first).
- Payroll, HRMS, biometric attendance.
- MRP, BOM explosion, production scheduling, shop-floor or machine integration.
- Barcode/RFID hardware workflows (camera barcode scanning may be considered in R2).
- Native iOS/Android apps: Leo is a PWA plus WhatsApp.
- Autonomous AI that changes data or sends external messages without human confirmation.
- Public API marketplace or third-party app store.
- WhatsApp marketing broadcasts. Leo sends operational (utility) messages only.

### 4.4 Success metrics

| Metric | Definition | Target |
|---|---|---|
| Activation | Tally connected, plus first reminder sent or first enquiry captured | ≤ 7 days from signup |
| Time to first value | Signup → first useful digest received by the owner | ≤ 3 working days (median) |
| Frontline weekly active | Non-owner users with ≥ 3 meaningful actions per week | ≥ 60% of seats |
| WhatsApp capture share | Enquiries and follow-ups created via WhatsApp/voice ÷ total | ≥ 40% by pilot week 4 |
| Collections coverage | Overdue invoices with an owner and a next action | ≥ 90% |
| DSO change | Days sales outstanding, pilot start vs. week 8 | Downward trend; baseline per tenant |
| Enquiry follow-up coverage | Open enquiries with an owner and a next follow-up date | ≥ 90% |
| Quote turnaround | Enquiry → quotation sent (median) | Baseline per tenant, then improve |
| Digest engagement | Digests opened or acted on ÷ digests sent | ≥ 70% |
| Pilot conversion | Pilots converting to paid | ≥ 3 of 5 |
| Logo churn | Paying tenants lost per month | Investigate every churn; target < 3%/month |
| Support load | Support hours per tenant per month | Decreasing by cohort |

### 4.5 Kill / pivot criteria (agreed in advance)

After 6–8 weeks of pilots, **stop and rethink the product** if any of these is true:

1. Fewer than 3 of 5 pilots have **non-owner staff** using Leo weekly.
2. No pilot agrees to pay at least ₹3,000/month.
3. Owners still ask staff for updates on WhatsApp rather than reading Leo's digest.
4. Tally sync is refused by most pilots (this invalidates the wedge; reconsider the import-only approach).

---

## 5. Target customer, first vertical, personas and jobs-to-be-done

### 5.1 Ideal customer profile

| Attribute | Definition (discovery filter, not a hard rule) |
|---|---|
| Business type | Manufacturer, industrial distributor, stockist or B2B trader |
| Size | ~20–200 employees; 3–30 Leo users |
| Turnover | ~₹2–100 crore |
| Current tools | TallyPrime (or Busy/Marg), Excel, WhatsApp |
| Pain signals | 50+ active B2B customers on credit; 30+ enquiries/month; repeated "where's my order?" calls |
| Buyer | Owner / managing director |
| Champion | Accounts head or sales head |
| Geography | Bharuch, Ankleshwar, Panoli, Dahej, Vapi, Surat |

### 5.2 First vertical (proposed): chemicals and allied industries

Ankleshwar, Dahej and Panoli are major chemical clusters. The proposed first segment is **chemical manufacturers, traders and stockists**. This is decision D-02, to be confirmed in discovery.

Vertical needs this implies: batch/lot numbers, manufacturing and expiry dates, packing units (drums, bags, IBCs, tankers) with unit conversions, COA/MSDS documents per batch, and frequent job work (toll manufacturing).

Alternative verticals with packs planned later: engineering and fabrication (drawings, job cards), and industrial distributors (price lists, schemes, multiple godowns).

### 5.3 Personas

| Persona | Needs | Primary surface |
|---|---|---|
| Owner / Director | Cash position, overdue risk, team accountability, a daily picture | WhatsApp digest, mobile dashboard |
| Accounts / Collections | Overdue list, reminders, receipt recording, Tally consistency | Web (desktop) plus WhatsApp |
| Sales Executive | Fast enquiry capture, follow-up reminders, fast quotes, order status | WhatsApp bot, voice notes, mobile PWA |
| Sales Manager | Pipeline, team follow-up discipline, pricing control | Web |
| Store / Dispatch | Stock movements, dispatch details, job-work challans | Mobile PWA (Gujarati) |
| Purchase User | Supplier POs, expected receipts | Web |
| Tenant Admin | Users, roles, Tally connection, settings | Web |
| Customer (external) | Order status, quotation, payment link | Secure link (no login) |

### 5.4 Jobs-to-be-done

- When an invoice becomes overdue, remind the customer politely with a one-tap payment link, and record what they promised.
- When I wake up, see on WhatsApp what was collected, what is overdue and what needs my attention today.
- When a customer messages or calls with a requirement, capture it in seconds by forwarding the message or speaking a voice note.
- When I quote, see what I last quoted this customer for this item so my pricing stays consistent.
- When a customer with overdue dues places an order, warn me before I commit stock.
- When a customer asks "where is my order?", send a link instead of making phone calls.
- When material goes to a job worker, know what is pending with whom and for how long.

---

## 6. Product principles

1. **Meet users where they are.** WhatsApp and voice come first for frontline staff; the web is for depth.
2. **No double entry.** If data exists in Tally or WhatsApp, import it; don't ask anyone to retype it.
3. **Value in week one.** Every release must deliver a visible outcome within 7 days of onboarding.
4. **Operational truth.** Every important change has an actor, a timestamp and history. Ledgers are append-only.
5. **Tenant safety first.** A user must never see another company's data, by any path: web, API, WhatsApp bot, AI or share links.
6. **Human-confirmed automation.** AI drafts, parses, summarises and recommends; a human confirms anything consequential.
7. **AI with evidence.** Numbers come from deterministic queries; AI answers link to their source records.
8. **Local language, local practice.** Gujarati, Hindi and English, INR, Indian number formats (lakh/crore), and Indian business documents.
9. **Configuration before customisation.** Settings and vertical packs come before any customer-specific code.
10. **Simple before comprehensive.** Do fewer workflows, completely.

---

## 7. Roles, permissions and tenancy

### 7.1 Multi-tenancy

- Every customer organisation is a tenant. Every tenant-owned record carries `tenant_id`.
- Isolation is enforced server-side on every read and write, and also by Postgres row-level security (RLS).
- The WhatsApp bot, background jobs, AI retrieval, exports and share links must all resolve and enforce the tenant **before** accessing data.
- One user may belong to several tenants (for example a consultant). The active tenant is always explicit.

### 7.2 Default roles

| Role | Default access |
|---|---|
| Platform Super Admin (KesariX) | Platform operations; customer data only through time-limited, logged, consented support access |
| Owner | Everything in the tenant, including billing, Tally connection and exports |
| Admin | Users, roles, settings and masters; billing only if granted |
| Sales Manager | All sales records, quotations, orders, pricing approvals and team reports |
| Sales Executive | Own/assigned enquiries, quotations and orders; view-only customer balances (configurable) |
| Accounts | Receivables, receipts, reminders, credit control, collections reports and exports |
| Store / Dispatch | Items, stock movements, dispatch and job work; no pricing or receivables by default |
| Purchase | Suppliers, POs and goods receipts |
| Read-only / Auditor | View permitted modules; no changes |

### 7.3 Permission model

- Role-based access control (RBAC) with module × action permissions: view, create, edit, archive, approve, export, manage settings.
- Optional record-level scope: own/assigned records, team, or location.
- Deny by default. Hiding something in the UI is not security.
- Bot permissions mirror web permissions: a store user cannot create a quotation through WhatsApp.
- Custom roles from templates: R1.1.

### 7.4 User lifecycle

1. The owner or admin invites a user by **mobile number** (primary) or email.
2. The user verifies by OTP, then links their WhatsApp number to the Leo bot.
3. A role is assigned. Deactivation revokes sessions and bot access immediately; history stays attributed to the user.
4. Role changes, exports and privileged actions are audit-logged.

---

## 8. Release plan

| Release | Theme | Scope summary | Exit gate |
|---|---|---|---|
| **R0 — Collect** (MVP) | Collections and owner visibility | Platform, tenancy and RBAC; Tally read-sync (customers, outstanding, receipts); collections workspace; ageing; 43B(h) tracking; WhatsApp reminders with UPI link; promise-to-pay; daily owner digest; staff bot (basic); collections dashboard; Gujarati mobile screens; audit; CSV import/export | 3+ pilots using R0 weekly; reminders sent; owners reading digests |
| **R1 — Sell** | Enquiry to dispatch | Customers/suppliers (full); enquiries via web/WhatsApp/voice; follow-ups; quotations with PDF, versions, price memory and share link; sales orders; credit control; items and single-location stock ledger; dispatch details; order status link; AI spreadsheet import; GSTIN validation | End-to-end enquiry → dispatch used by pilot sales teams |
| **R1.1 — Operate** | Deeper operations | Purchase orders and goods receipt; multi-location and transfers; job-work challans; chemicals pack (batches, COA/MSDS, packing units); approvals; GSTIN lookup; payment-gateway auto-reconciliation; Hindi UI; custom roles | Paid conversions; operations users active |
| **R2 — Intelligence** | Insight and automation | AI Q&A with citations; reorder suggestions; next-best-action; Tally write-back (receipts/orders); customer portal; scheduled reports; camera barcode scan; second vertical pack | Measured AI usefulness; expansion revenue |

Requirement release tags in Section 9 use **R0 / R1 / R1.1 / R2**.

---

## 9. Functional requirements

Each requirement must become an engineering ticket with design, implementation, tests and release status. IDs are canonical for v2.0.

### 9.1 Platform: authentication, tenant setup and users (PLAT)

| ID | Requirement | Rel | Acceptance criteria |
|---|---|---|---|
| PLAT-01 | Sign in by mobile OTP (primary) or email + password; secure session handling | R0 | OTPs expire and are rate-limited; reset links are single-use and expire |
| PLAT-02 | Create a company: legal/display name, GSTIN (optional), Udyam number and MSME category (optional), address, state, timezone, currency, logo | R0 | Tenant created; all initial records are tenant-scoped |
| PLAT-03 | Invite, edit role, deactivate users | R0 | Only authorised roles can do this; deactivation revokes web and bot sessions immediately |
| PLAT-04 | Server-enforced module/action permissions; users see only permitted navigation | R0 | Automated tests cover the permission matrix for every role |
| PLAT-05 | Company settings: document prefixes, financial-year numbering, default terms, tax display, units, language default | R0 (prefixes/terms), R1 (the rest) | Settings are reflected in generated documents |
| PLAT-06 | Optional MFA for owner/admin | R1 | Enforceable per tenant |
| PLAT-07 | Guided onboarding checklist (connect Tally → invite team → link WhatsApp → first reminder) | R0 | Progress visible to owner; each step deep-links to its screen |
| PLAT-08 | Multi-branch / location dimension on users and records | R1.1 | Branch-scoped permissions enforced server-side |
| PLAT-09 | Custom roles from permission templates | R1.1 | Changes audit-logged |

### 9.2 Tally integration (TALLY)

| ID | Requirement | Rel | Acceptance criteria |
|---|---|---|---|
| TALLY-01 | **Leo Connector**: a lightweight Windows agent installed on the Tally machine that reads data from TallyPrime (via Tally's XML/HTTP interface) and pushes it to Leo over HTTPS | R0 | Installs in < 10 minutes by a non-technical user with a guided wizard; runs as a background service |
| TALLY-02 | Read sync: ledgers under Sundry Debtors/Creditors → customers/suppliers (name, GSTIN, address, contacts, credit period) | R0 | Mapping preview before first sync; duplicates matched on GSTIN or name |
| TALLY-03 | Read sync: outstanding sales invoices (bill-wise details) → receivables | R0 | Leo's outstanding totals match Tally's bill-wise outstanding report for the same date |
| TALLY-04 | Read sync: receipts and credit notes → payments/adjustments against receivables | R0 | Balances reconcile with Tally after sync |
| TALLY-05 | Read sync: stock items, units and (optionally) closing stock → items/opening stock | R1 | Item mapping preview; units mapped explicitly |
| TALLY-06 | Scheduled incremental sync (default every 30 min during business hours) plus a manual "Sync now" | R0 | Only changes since last sync are transferred; sync is idempotent |
| TALLY-07 | Multiple Tally companies → choose which company maps to the tenant | R0 | Wrong-company sync is prevented by an explicit selection |
| TALLY-08 | Sync health: last sync time, record counts, errors, connector offline alert | R0 | Owner/admin is alerted if no successful sync for 24 h |
| TALLY-09 | Read-only by default; the connector never writes to Tally in R0/R1 | R0 | Verified by connector code review and testing |
| TALLY-10 | Write-back of receipts and sales orders to Tally (with approval) | R2 | Requires customer opt-in, duplicate prevention and reconciliation report |
| TALLY-11 | Tenants without Tally: CSV import of outstanding invoices from Busy/Marg/Excel exports | R0 | Same validation and preview as DATA-02 |

### 9.3 WhatsApp platform (WA)

Two distinct channels:

- **Staff bot**: a Leo-operated WhatsApp number that tenant **users** talk to (capture, queries, confirmations).
- **Customer messaging**: messages to the tenant's **customers**, sent from the tenant's own WhatsApp Business number via an approved WhatsApp Business provider.

| ID | Requirement | Rel | Acceptance criteria |
|---|---|---|---|
| WA-01 | Staff bot identifies the sender by verified mobile number → user → tenant → role | R0 | Unknown numbers get no data; users in multiple tenants choose the active tenant |
| WA-02 | Staff bot commands with reply buttons/lists: "today", "overdue", "customer <name> balance", "my follow-ups" | R0 | Responses respect permissions; amounts come from deterministic queries |
| WA-03 | **Forward-to-capture**: a user forwards a customer message, image or PDF to the bot → AI extracts customer, items, quantities and requirement → creates a **draft** enquiry/order/follow-up | R1 | Draft shown back for confirm/edit; nothing is saved as final without confirmation; original message stored as an attachment |
| WA-04 | Bot confirmations use interactive buttons (Confirm / Edit on web / Discard) | R1 | Edit link opens the pre-filled web form |
| WA-05 | Customer messaging via tenant's number through an approved provider; utility templates for reminders, quotation sharing and order status | R0 | Templates approved before use; delivery and read status stored per message |
| WA-06 | Consent and opt-out: record customer opt-in source; honour STOP/opt-out immediately | R0 | Opted-out contacts cannot be messaged; attempts are blocked and logged |
| WA-07 | Investigate WhatsApp Business app + API "coexistence" so tenants can keep using their existing number in the app | R0 (spike) | Decision recorded (D-05) with provider support confirmed |
| WA-08 | Message cost tracking per tenant (conversation/template charges) | R0 | Visible to the owner; feeds billing pass-through |
| WA-09 | Fallback: if WhatsApp delivery fails, notify the sender in-app and offer SMS/email | R1 | A failed message never rolls back the business record |

### 9.4 Voice capture (VOICE)

| ID | Requirement | Rel | Acceptance criteria |
|---|---|---|---|
| VOICE-01 | Users send voice notes (Gujarati, Hindi, English or mixed) to the staff bot or record them in the PWA | R1 | Audio up to 2 minutes accepted |
| VOICE-02 | Speech-to-text + AI extraction → draft follow-up, enquiry, note or promise-to-pay | R1 | Draft shows the transcript and extracted fields; the user confirms |
| VOICE-03 | Entity matching to existing customers/items with a confidence indicator; ambiguous matches ask the user to choose | R1 | No silent wrong-customer assignment |
| VOICE-04 | Accuracy spike with real cluster recordings before build | R0 (spike) | ≥ 85% of key fields correct, or redesign the feature (assumption A4) |
| VOICE-05 | Audio retention policy (configurable; default: delete audio after 90 days, keep the transcript) | R1 | Policy enforced by a scheduled job |

### 9.5 Collections and receivables (COL)

| ID | Requirement | Rel | Acceptance criteria |
|---|---|---|---|
| COL-01 | Receivable record: customer, invoice ref, invoice date, due date, amount, balance, source (Tally / manual / import) | R0 | Manual records are clearly labelled "operational, not accounting" |
| COL-02 | Record receipts (amount, date, mode, transaction reference, notes) and **allocate** one receipt across one or more invoices | R0 | Allocation cannot exceed outstanding without an authorised adjustment; balances derived from allocations |
| COL-03 | When Tally sync is on, receipts recorded in Leo are **provisional** until matched to a Tally receipt | R0 | Provisional vs confirmed shown clearly; no double counting after sync (Section 10.3) |
| COL-04 | Ageing buckets: not due, 0–30, 31–60, 61–90, 90+ days (configurable) by customer and in total | R0 | Calculated from the due date in the tenant timezone; matches Tally ageing for synced data |
| COL-05 | Follow-up owner, next action date, promise-to-pay date and amount, outcome notes; history is append-only | R0 | Broken promises are flagged automatically the day after the promise date |
| COL-06 | **WhatsApp payment reminder** with invoice details and a **UPI payment link** (tenant's UPI ID; amount and reference pre-filled) | R0 | Human sends or schedules; template approved; sent reminder logged on the customer timeline |
| COL-07 | Reminder cadence rules (e.g. 3 days before due, on due date, +7, +15), always with a review step before first activation | R0 | Each reminder respects opt-out and quiet hours (default 9 AM–7 PM) |
| COL-08 | Customer statement PDF (outstanding invoices + ageing), shareable via WhatsApp/link | R0 | Totals match the collections screen |
| COL-09 | **MSME 43B(h) tracker**: if the tenant is a registered micro/small enterprise, compute each invoice's statutory payment deadline (15 days with no written agreement, up to 45 days with one) and flag invoices approaching or past it | R0 | Rules and template wording validated by a CA before release (D-06); feature hidden for tenants not eligible |
| COL-10 | Polite reminder template referencing the MSME payment timeline (optional, owner-approved) | R0 | Disabled by default; legal wording approved |
| COL-11 | Payment-gateway payment links with webhook auto-matching of payments to invoices | R1.1 | Webhooks signature-verified and idempotent; matched payments remain provisional until the Tally receipt |
| COL-12 | Collections reports and CSV export: collected vs target, DSO trend, by salesperson/customer | R0 (export), R1 (reports) | Exports permission-controlled and audit-logged |
| COL-13 | Collector assignment: assign customers or invoices to a collector; "my collections today" view | R0 | Appears in the collector's digest |

### 9.6 Credit control (CRED)

| ID | Requirement | Rel | Acceptance criteria |
|---|---|---|---|
| CRED-01 | Credit limit and credit days per customer (from Tally where available) | R1 | Editable by permitted roles; changes audit-logged |
| CRED-02 | Warning when creating a quotation/order for a customer over the limit or with overdue > X days ("₹4.2L overdue, oldest 67 days") | R1 | Warning shown; user can proceed with a reason |
| CRED-03 | Optional credit hold: order confirmation requires approval when the customer is over limit | R1.1 | Approver notified via WhatsApp/in-app; decision logged |

### 9.7 Daily digest and notifications (DIG / NOT)

| ID | Requirement | Rel | Acceptance criteria |
|---|---|---|---|
| DIG-01 | **Owner daily digest on WhatsApp** at a configured time: collected yesterday, overdue total and change, top 5 overdue customers, promises due today, 43B(h) alerts | R0 | Figures match the dashboard for the same cut-off time; a link opens the detail |
| DIG-02 | Role digests: accounts ("collect today"), sales ("follow-ups today, quotes expiring"), store ("dispatches due, low stock") | R0 (accounts), R1 (sales/store) | Each user receives only permitted data |
| DIG-03 | Digest language follows user preference (Gujarati/Hindi/English) | R0 | Templates approved in each language |
| DIG-04 | Weekly owner summary (trend vs last week) | R1 | Sent Monday morning by default |
| NOT-01 | In-app notifications: assignments, due follow-ups, approvals, status changes; deep-link to the record | R0 | Respects permissions |
| NOT-02 | Per-user notification preferences (channel, quiet hours) | R0 | Applied to all channels |
| NOT-03 | Email for invitations, statements and selected events | R0 | Verified sender domain |

### 9.8 Customers and suppliers (CRM)

| ID | Requirement | Rel | Acceptance criteria |
|---|---|---|---|
| CRM-01 | Create, view, edit, archive and search customers: name, code, contacts, phones, email, billing/shipping addresses, GSTIN, state, payment terms, credit limit, notes | R0 (synced/basic), R1 (full) | Required: name; everything else optional |
| CRM-02 | Supplier records with the same structure | R1 | — |
| CRM-03 | Duplicate warnings on similar name, phone, email or GSTIN | R0 | Authorised user can proceed; used during import and sync |
| CRM-04 | **Customer timeline**: enquiries, quotations, orders, invoices, receipts, reminders, WhatsApp captures, notes | R0 (collections events), R1 (all) | Chronological, permission-aware |
| CRM-05 | GSTIN format and check-digit validation; state derived from GSTIN | R1 | Invalid GSTINs blocked with a clear error |
| CRM-06 | **GSTIN auto-fill**: enter a GSTIN → legal name, trade name, address and registration status fetched from a licensed GST lookup provider | R1.1 | User confirms before saving; lookup failures never block manual entry |
| CRM-07 | Multiple contacts per customer, with WhatsApp opt-in status per contact | R0 | Reminder recipient selectable per customer |
| CRM-08 | Business card photo → draft contact (AI) | R2 | User confirms |

### 9.9 Enquiries and follow-ups (ENQ)

| ID | Requirement | Rel | Acceptance criteria |
|---|---|---|---|
| ENQ-01 | Create an enquiry (customer or new prospect, source, requirement, items/qty, expected value, owner, next follow-up) via web, mobile, WhatsApp forward or voice | R1 | All channels produce the same record type; source channel recorded |
| ENQ-02 | Stages: New → Contacted → Qualified → Quotation Sent → Negotiation → Won / Lost; On Hold available at any open stage | R1 | Transitions logged with actor and time; Lost requires a reason |
| ENQ-03 | Assign/reassign the owner (subject to permissions) | R1 | New owner is notified |
| ENQ-04 | Follow-up notes (call/meeting/WhatsApp), outcome and next action | R1 | Every open enquiry must have a next follow-up date or be On Hold |
| ENQ-05 | Overdue, due-today and "no next action" views, filterable by owner/stage/date | R1 | Timezone-aware |
| ENQ-06 | Convert to quotation (or directly to order, with permission) without re-entering data | R1 | Customer, items and requirement carried over |
| ENQ-07 | Lost-reason and conversion reporting | R1 | Funnel by stage, owner and source |
| ENQ-08 | AI-drafted follow-up message for user review | R1 | Never auto-sent |

### 9.10 Quotations (QUO)

| ID | Requirement | Rel | Acceptance criteria |
|---|---|---|---|
| QUO-01 | Create a quotation from an enquiry or customer: line items, qty, unit, rate, discount, tax display, terms, validity | R1 | Server-calculated totals with a visible breakdown |
| QUO-02 | Unique, concurrency-safe number per tenant (prefix + financial year configurable) | R1 | No collisions under concurrent creation (tested) |
| QUO-03 | Statuses: Draft, Pending Approval, Sent, Accepted, Rejected, Expired, Superseded | R1 | Expired set automatically after the validity date |
| QUO-04 | **Revisions**: revising a sent quotation creates a new immutable version; the previous version becomes Superseded | R1 | All versions retrievable and comparable |
| QUO-05 | Branded PDF (logo, company and customer details, GSTINs, lines, tax display, totals in figures and words, terms, validity) | R1 | PDF totals match server values exactly |
| QUO-06 | **Price memory**: when adding an item, show the last 3 rates quoted/sold to this customer and the last rate to any customer | R1 | Displayed inline; requires price-view permission |
| QUO-07 | Duplicate a previous quotation in one click | R1 | Creates a new draft with fresh numbering |
| QUO-08 | Share via WhatsApp/secure link; link records **viewed** events | R1 | Link is revocable, expires and shows only that quotation |
| QUO-09 | Accept/reject capture with evidence (customer PO, message or note) | R1 | Evidence attached to the quotation |
| QUO-10 | Convert an accepted quotation to exactly one sales order | R1 | Duplicate conversion is prevented in the database (unique constraint plus transaction) |
| QUO-11 | Approval rules for discount % or quote value thresholds | R1.1 | Only designated approvers; approval via WhatsApp button or web |
| QUO-12 | Price lists per customer group | R1.1 | Price memory and price lists shown side by side |

### 9.11 Sales orders and dispatch (ORD)

| ID | Requirement | Rel | Acceptance criteria |
|---|---|---|---|
| ORD-01 | Create an order from an accepted quotation, or directly with permission | R1 | Customer and lines required; unique order number |
| ORD-02 | Fields: order date, requested delivery date, customer PO ref, delivery address, notes | R1 | Searchable and filterable |
| ORD-03 | Statuses: Draft, Confirmed, In Progress, Partially Dispatched, Dispatched, Completed, On Hold, Cancelled | R1 | Changes require permission; logged with actor, time and note |
| ORD-04 | Show stock availability per line without silently reserving stock | R1 | On-hand shown; reservation is R1.1 |
| ORD-05 | Credit check on confirmation (CRED-02) | R1 | — |
| ORD-06 | **Dispatch record**: date, lines/quantities, transporter, LR/docket number, vehicle number, e-way bill number (reference), invoice number (reference), dispatch photos | R1 | Dispatch issues stock via the ledger; quantities cannot exceed the ordered quantity without override |
| ORD-07 | Partial dispatches with remaining quantities tracked | R1 | Status auto-moves to Partially Dispatched / Dispatched |
| ORD-08 | **Order status link** for customers: secure link showing status, dispatches, LR/vehicle numbers and documents | R1 | Revocable, expiring, shows only that order; access logged |
| ORD-09 | Automatic WhatsApp dispatch notification to the customer (opted-in) with the status link | R1 | Uses an approved template; human can disable per customer |
| ORD-10 | Delayed-order flag: confirmed orders past the requested date without dispatch | R1 | Appears on dashboard and digest |
| ORD-11 | Stock reservation against confirmed orders | R1.1 | Reserved, available and on-hand quantities are distinguished |

### 9.12 Items and inventory (INV)

| ID | Requirement | Rel | Acceptance criteria |
|---|---|---|---|
| INV-01 | Items: SKU/code, name, description, category, base unit, HSN (optional), min stock, active | R1 | SKU unique within tenant |
| INV-02 | **Unit conversions** per item (e.g. 1 drum = 200 kg; 1 bag = 25 kg) | R1 | Conversions explicit; ledger stores the base unit |
| INV-03 | Append-only stock ledger: opening, receipt, issue, adjustment (and transfer in R1.1) with qty, location, reason, reference, actor, time | R1 | Stock on hand derived from the ledger; corrections via compensating entries |
| INV-04 | Negative stock blocked by default; tenant may allow it with a warning and audit | R1 | Ledger stays consistent under concurrent issues (tested) |
| INV-05 | Stock overview and item movement history | R1 | Balances reconcile to the ledger |
| INV-06 | Low-stock threshold, list and alerts | R1 | Included in store/owner digest |
| INV-07 | Single default location in R1; data model location-aware from day one | R1 | No schema change needed for R1.1 |
| INV-08 | Multiple locations/godowns and inter-location transfers | R1.1 | A transfer creates paired ledger entries in one transaction |
| INV-09 | **Batch/lot tracking** (chemicals pack): batch number, mfg date, expiry date, per-batch stock; batch selected on issue/dispatch | R1.1 | FEFO suggestion (first-expiry-first-out); expired batches flagged |
| INV-10 | Batch documents: COA and MSDS attachments, shareable with the dispatch | R1.1 | Private storage, signed links |
| INV-11 | Stock reports and CSV export | R1 | Follow user permissions and filters |
| INV-12 | Reorder suggestions from consumption and open orders | R2 | Explains the calculation; never auto-creates a PO |

### 9.13 Job work (JOB)

Tax treatment of job-work challans (including return timelines and ITC-04 reporting) must be validated by a CA before release (D-07). Leo records and tracks operations; it does not file returns.

| ID | Requirement | Rel | Acceptance criteria |
|---|---|---|---|
| JOB-01 | Job worker master (supplier flagged as a job worker) | R1.1 | — |
| JOB-02 | **Outward challan**: items, qty, batch, purpose/process, expected return date; prints a delivery challan PDF | R1.1 | Stock moves to a virtual location "At job worker: <name>" via ledger entries |
| JOB-03 | **Inward receipt** against a challan: processed goods returned, scrap/loss, partial returns | R1.1 | Pending quantity per challan tracked |
| JOB-04 | Pending-at-job-worker report with ageing and statutory return-deadline warnings | R1.1 | Included in owner/store digest |
| JOB-05 | Job-work charges reference per challan | R1.1 | Reference only, not accounting |

### 9.14 Purchasing (PUR)

| ID | Requirement | Rel | Acceptance criteria |
|---|---|---|---|
| PUR-01 | Purchase orders: supplier, lines, qty, rate, expected date, terms | R1.1 | Unique PO number |
| PUR-02 | Statuses: Draft, Approved, Sent, Partially Received, Received, Closed, Cancelled | R1.1 | Transitions logged and permission-controlled |
| PUR-03 | Goods receipt against a PO (partial allowed), updating the stock ledger | R1.1 | Receipt qty > ordered requires override |
| PUR-04 | Expected receipts and overdue POs view | R1.1 | Included in purchase/store digest |
| PUR-05 | Supplier invoice reference for reconciliation | R1.1 | Reference only |
| PUR-06 | Share PO PDF with the supplier via WhatsApp/email | R1.1 | Logged on the supplier timeline |

### 9.15 Dashboard and reports (DASH)

| ID | Requirement | Rel | Acceptance criteria |
|---|---|---|---|
| DASH-01 | Owner dashboard (mobile-first): collections KPIs, overdue, promises, 43B(h) alerts | R0 | Numbers reconcile with filtered source records |
| DASH-02 | Adds: open enquiries by stage/owner, quotation value, open/delayed orders, low stock, follow-ups due | R1 | Click-through to records |
| DASH-03 | Filters: date range, salesperson, branch (R1.1) | R0/R1 | Filters apply consistently to all widgets |
| DASH-04 | Data freshness: "Tally synced 14 min ago" and dashboard computed time | R0 | Always visible |
| DASH-05 | Reports: collections, ageing, DSO, pipeline/funnel, quote turnaround, orders, stock movement, job work | R0–R1.1 | Each exportable to CSV/PDF with permissions and audit |
| DASH-06 | Scheduled report delivery (email/WhatsApp) | R2 | — |

### 9.16 AI (AI)

| ID | Requirement | Rel | Acceptance criteria |
|---|---|---|---|
| AI-01 | **Guardrail**: AI never saves records, changes stock or pricing, records payments or sends external messages without explicit authorised confirmation | R0 | Approval gate and audit event mandatory (applies to every AI feature) |
| AI-02 | Message/image/PDF parsing for forward-to-capture (WA-03) | R1 | Shows extracted fields and confidence; user confirms |
| AI-03 | Voice extraction (VOICE-02) | R1 | As above |
| AI-04 | Draft reminders, follow-ups and summaries in the user's language | R0 (reminders), R1 | Editable; never auto-sent |
| AI-05 | AI column mapping for spreadsheet import (DATA-03) | R1 | User approves mapping before import |
| AI-06 | Natural-language Q&A over authorised data, with source links and date range | R2 | Numbers come from deterministic queries; says "I could not verify this" when evidence is missing |
| AI-07 | Next-best-action recommendations (who to chase, what to reorder) | R2 | Explains evidence and uncertainty |
| AI-08 | AI logging: provider/model, request metadata, sources, user feedback (👍/👎) | R1 | No secrets in prompts; stored content is treated as untrusted input |

### 9.17 Data import, export, search and attachments (DATA)

| ID | Requirement | Rel | Acceptance criteria |
|---|---|---|---|
| DATA-01 | Downloadable CSV/XLSX templates for customers, suppliers, items, outstanding invoices, opening stock | R0 | — |
| DATA-02 | Import with validation, preview, row-level errors and retry of failed rows; no silent partial loss | R0 | Summary report of created/updated/failed rows |
| DATA-03 | **AI-assisted import**: upload the customer's own messy Excel; AI proposes the column mapping and data cleanup (phone formats, GSTIN, units) | R1 | Mapping and changes previewed and approved before import |
| DATA-04 | Export selected records/reports to CSV | R0 | Permission-controlled, rate-limited and audit-logged |
| DATA-05 | Global search across permitted customers, suppliers, enquiries, quotations, orders, items, invoices | R0 (customers/invoices), R1 (all) | Tenant- and permission-scoped |
| DATA-06 | Secure attachments on records (type/size limits, private storage, signed URLs) | R0 | Malware scanning where the provider supports it |
| DATA-07 | Full tenant data export (portability) | R1 | Owner only; logged |

### 9.18 Localisation (LANG)

| ID | Requirement | Rel | Acceptance criteria |
|---|---|---|---|
| LANG-01 | i18n architecture from day one: no hard-coded UI strings | R0 | Lint rule enforces it |
| LANG-02 | **Gujarati** for mobile core screens, the staff bot and digests | R0 | Reviewed by native speakers from pilot businesses |
| LANG-03 | Hindi for mobile core screens, bot and digests | R1.1 | — |
| LANG-04 | Full Gujarati/Hindi web UI | R2 | — |
| LANG-05 | Indian number formatting (₹1,25,000; lakh/crore display option) and DD-MM-YYYY dates | R0 | Consistent across UI, PDF and digests |
| LANG-06 | Customer-facing documents and messages in a per-customer preferred language | R1 | Template exists in each language |

### 9.19 Audit and activity (AUD)

| ID | Requirement | Rel | Acceptance criteria |
|---|---|---|---|
| AUD-01 | Immutable audit events: actor, tenant, action, entity, before/after, channel (web/bot/API/AI/sync), timestamp | R0 | Audit log cannot be modified by tenant users |
| AUD-02 | Human-readable activity timeline on key records | R0 | Permission-aware |
| AUD-03 | Security events: logins, failed OTPs, role changes, exports, support access | R0 | Visible to owner |

### 9.20 Subscription and billing (BILL)

| ID | Requirement | Rel | Acceptance criteria |
|---|---|---|---|
| BILL-01 | Platform admin assigns plan, trial, seats, module entitlements and message allowances | R0 | No hard-coded prices in product logic |
| BILL-02 | Owner sees plan, renewal date, seat use and WhatsApp/AI usage | R1 | — |
| BILL-03 | Grace and suspension policy: read-only after a published grace period; **never delete data** for non-payment; export remains available | R1 | Policy published in the terms |
| BILL-04 | Subscription and payment event history; idempotent provider events | R1 | — |
| BILL-05 | Self-serve checkout and recurring billing via a payment gateway | R1.1 | Webhooks verified and idempotent |

---

## 10. Core workflows and business rules

### 10.1 Resolved conflicts from v1.0

| Topic | v1.0 Part I | v1.0 Part II | **v2.0 decision** |
|---|---|---|---|
| Duplicate warnings | P0 | P1 | **R0**: needed for sync and import quality |
| Customer timeline | P1 | P0 | **R0** (collections events), full in R1 |
| Quotation revisions | P1 | P0 | **R1 core**: immutable versions + Superseded status |
| Receivables ageing | P1 | P0 | **R0**: central to the wedge |
| CSV export | P1 | P0 | **R0**, with audit and rate limits |
| Enquiry stages | Had Negotiation | Had On Hold | **Both**: New, Contacted, Qualified, Quotation Sent, Negotiation, Won, Lost + On Hold |
| Quotation statuses | 5 | 7 incl. "Revised" | Draft, Pending Approval, Sent, Accepted, Rejected, Expired, **Superseded** |
| Order statuses | Had On Hold | No On Hold | **Includes On Hold** |
| PO statuses | No Approved | Had Approved | Draft, Approved, Sent, Partially Received, Received, Closed, Cancelled |
| Payment model | Payment per receivable | Receipt + allocation | **Receipt + ReceiptAllocation** |
| Receivable balance | Derived | Stored | **Derived** from allocations; a cached column is allowed only with a nightly reconciliation job |
| Stock transfers | Not P0 | P0 | **R1.1** with multi-location; the model is location-aware from day one |
| Performance target | p95 ≤ 2.5 s | p95 < 800 ms | **API p95 < 800 ms; page interactive p95 < 2.5 s on 4G** |
| Starter package | Includes orders/stock | CRM + quotes | Replaced by new packaging (Section 17) |
| Discovery | 20 interviews, 2 weeks | 10–15 interviews, 2–3 weeks | **15 interviews + 5 workflow observations, 3 weeks** |

### 10.2 Workflow: collections (R0)

1. The connector syncs customers, outstanding invoices and receipts from Tally (or an outstanding CSV is imported).
2. Leo computes ageing, overdue amounts, broken promises and 43B(h) deadlines.
3. The accounts user opens "Collect today" (web or digest), sorted by amount × days overdue.
4. The user sends a WhatsApp reminder with the UPI link (single, or bulk with review), or calls and logs the outcome by voice note.
5. The customer's promise-to-pay date and amount are recorded; a follow-up is auto-scheduled.
6. When the customer pays, the user records a provisional receipt (or the gateway webhook does, in R1.1).
7. On the next Tally sync, the Tally receipt is matched and the provisional receipt is confirmed; the balance updates.
8. The owner's digest the next morning shows collections, overdue changes and promises due.

### 10.3 Rule: Tally as source of truth

- When Tally sync is enabled, **Tally is the source of truth for invoices and receipts**.
- Receipts recorded in Leo are marked *provisional*. When a matching Tally receipt arrives (customer + amount ± tolerance + date window + reference), the provisional receipt is linked and marked *confirmed*. It is never counted twice.
- Unmatched provisional receipts older than 7 days appear in a "reconcile" list for the accounts user.
- Manual receivables (tenants without Tally) behave as Leo-owned records.

### 10.4 Workflow: WhatsApp forward-to-capture (R1)

1. A customer sends a requirement to the salesperson's personal WhatsApp.
2. The salesperson forwards it to the Leo staff bot.
3. Leo identifies the user and tenant, parses the message (AI), matches the customer and items, and replies with a draft: "New enquiry: Patel Chemicals, 50 drums MEG, follow-up tomorrow 11 AM. [Confirm] [Edit] [Discard]".
4. On Confirm, the enquiry is created with the source channel = WhatsApp and the original message attached.
5. Follow-up reminders reach the salesperson through the bot and their digest.

### 10.5 Workflow: enquiry to dispatch (R1)

1. Enquiry captured (web, WhatsApp or voice), assigned, with a follow-up date.
2. Quotation created from the enquiry using price memory; approval if over threshold (R1.1); PDF sent via WhatsApp link; viewed events tracked.
3. Revisions create new versions; the old version is Superseded.
4. Accepted with evidence → converted to exactly one sales order; credit check warns if needed.
5. Order confirmed → dispatch recorded (transporter, LR, vehicle, e-way bill reference) → stock issued via the ledger.
6. The customer receives a WhatsApp dispatch notification with the status link.
7. The invoice is raised in Tally → synced to Leo → enters the collections workflow.

### 10.6 Workflow: stock movement

1. User selects item, location (and batch in R1.1).
2. Chooses movement type: opening, receipt, issue, adjustment, transfer (R1.1), job-work out/in (R1.1).
3. Enters qty (in any configured unit, converted to the base unit), reason and reference.
4. Server validates permissions, positive quantity, negative-stock rule and batch expiry.
5. Ledger entries are written in one transaction; on-hand is derived; low-stock is re-evaluated.

### 10.7 Business rules

- Every business record belongs to exactly one tenant; `tenant_id` is mandatory and indexed.
- Document numbers are unique per tenant and document type, configurable by prefix and financial year, and generated in a concurrency-safe way.
- Money uses fixed-precision decimal (`numeric(18,2)`, rates `numeric(18,4)`); never floating point. Currency is explicit.
- Quantities use `numeric(18,3)` in base units; conversions are explicit and stored.
- Quotation versions are immutable snapshots, including item descriptions and rates at the time.
- Stock and payments are append-only; corrections are compensating entries.
- Receipts cannot over-allocate without an authorised adjustment.
- All timestamps are stored in UTC and displayed in the tenant timezone (default Asia/Kolkata).
- Totals and taxes are calculated server-side; client values are never trusted.
- Master records referenced by transactions are archived, never hard-deleted.
- External messages are sent asynchronously; a failed message never rolls back a saved business record.
- Every external webhook and sync batch is processed idempotently.

---

## 11. Data model

Logical baseline. Every table uses UUID primary keys, `tenant_id` (except global tables), `created_at`/`updated_at`, and archive flags where needed.

| Entity | Key fields / relationships |
|---|---|
| Tenant | name, legal_name, GSTIN, udyam_number, msme_category, state, timezone, currency, settings, vertical_pack, status |
| User | mobile, email, display_name, language, status |
| Membership | tenant_id, user_id, role_id, branch_scope, whatsapp_linked, status |
| Role / Permission | role_id, module, action, scope |
| Customer | code, name, GSTIN, state, addresses, payment_terms, credit_limit, credit_days, preferred_language, source (tally/manual/import), tally_guid, status |
| Contact | customer_id/supplier_id, name, phone, email, whatsapp_opt_in, opt_in_source, opted_out_at |
| Supplier | code, name, GSTIN, addresses, is_job_worker, tally_guid, status |
| Item | SKU, name, category, base_unit, HSN, min_stock, batch_tracked, active, tally_guid |
| ItemUnitConversion | item_id, unit, factor_to_base |
| Location | name, code, type (godown / job_worker / virtual), branch_id, active |
| Batch | item_id, batch_no, mfg_date, expiry_date |
| StockMovement | item_id, location_id, batch_id, movement_type, qty_base, unit_entered, qty_entered, reference_type/id, reason, actor_id, channel, occurred_at |
| Enquiry | customer_id / prospect, owner_id, source_channel, requirement, expected_value, stage, lost_reason, next_follow_up_at |
| EnquiryLine | enquiry_id, item_id, description, qty, unit |
| Activity / FollowUp | entity_type, entity_id, actor_id, type (call/meeting/whatsapp/voice/note), note, outcome, due_at, status |
| Quotation | number, version, parent_quotation_id, customer_id, enquiry_id, status, quote_date, valid_until, totals, terms |
| QuotationLine | quotation_id, item_id, description_snapshot, qty, unit, rate, discount, tax |
| SalesOrder | number, customer_id, quotation_id (unique when set), status, order_date, requested_date, customer_po_ref, delivery_address |
| SalesOrderLine | order_id, item_id, description_snapshot, qty, unit, rate, tax, dispatched_qty (derived) |
| Dispatch / DispatchLine | order_id, dispatch_date, transporter, lr_number, vehicle_no, eway_bill_no, invoice_ref; lines with batch and qty |
| PurchaseOrder / Line | number, supplier_id, status, expected_date; item, qty, rate |
| GoodsReceipt / Line | purchase_order_id, received_at, received_by; lines |
| JobWorkChallan / Line | number, job_worker_id, process, sent_at, expected_return_at, status; lines (item, batch, qty_sent, qty_returned, scrap) |
| Receivable | customer_id, invoice_ref, invoice_date, due_date, amount, source, tally_guid, msme_deadline, status (derived) |
| Receipt | customer_id, amount, date, mode, txn_reference, status (provisional/confirmed), tally_guid, recorded_by |
| ReceiptAllocation | receipt_id, receivable_id, allocated_amount |
| PromiseToPay | receivable_id/customer_id, promised_date, promised_amount, status (open/kept/broken) |
| MessageLog | channel (whatsapp/email/sms), direction, template, recipient, related entity, provider_message_id, status, cost |
| CaptureDraft | user_id, channel (whatsapp/voice), raw_content_ref, transcript, extracted_json, confidence, status (pending/confirmed/discarded), result_entity |
| ShareLink | entity_type, entity_id, token_hash, expires_at, revoked_at, view_count |
| ShareLinkView | share_link_id, viewed_at, ip_hash |
| SyncConnector | tenant_id, tally_company, agent_version, last_seen_at, last_success_at |
| SyncRun | connector_id, started_at, finished_at, entity_counts, errors, idempotency_key |
| Notification | user_id, type, payload, channel, read_at |
| Digest | user_id, type, scheduled_for, sent_at, snapshot_json |
| AuditEvent | actor_id, channel, action, entity, before/after, timestamp |
| Plan / Subscription | plan_id, status, period, seats, message_allowance, renewal_at, provider_ref |
| AIRequestLog | user_id, feature, provider, model, sources, latency, feedback |

---

## 12. Technical architecture and integrations

### 12.1 Stack

| Layer | Choice | Notes |
|---|---|---|
| Frontend | Next.js + TypeScript, PWA | Mobile-first screens for store/sales; installable; offline queue for stock entries (R1) |
| Backend | Next.js server actions/API routes; separate worker service for jobs | All business rules server-side in a domain layer |
| Database | PostgreSQL (Supabase-managed or equivalent) | RLS on every tenant table, plus server checks; migrations version-controlled |
| Auth | Supabase Auth or equivalent | Phone OTP + email; MFA for owner/admin |
| Jobs / queues | Postgres-backed queue or managed queue | Digests, reminders, sync processing, PDF, AI tasks |
| Storage | Private S3-compatible buckets | Signed short-lived URLs; attachments, audio, PDFs |
| Tally Connector | Small Windows service (e.g. .NET or Go), talks to TallyPrime's XML-over-HTTP interface locally and pushes over HTTPS | Auto-update, signed binaries, outbound-only connection, per-tenant connector key |
| WhatsApp | Meta WhatsApp Business Platform (Cloud API) via an approved provider | Provider adapter layer; template management; webhooks |
| Speech-to-text | Provider supporting Gujarati/Hindi/English code-mixed audio | Chosen after the VOICE-04 accuracy spike |
| LLM | Provider-agnostic gateway | Extraction, drafts, mapping; deterministic queries for all numbers |
| Payments | UPI deep links (R0); payment-gateway links + webhooks (R1.1) | Idempotent, signature-verified |
| GST lookup | Licensed GSP/API provider | R1.1; graceful failure |
| Email | Transactional email provider | Verified domain |
| Hosting | Vercel/cloud with Indian or nearby region for database | Data-location decision D-08 |
| Observability | Error tracking, structured logs, uptime, queue and sync dashboards | Alerts on sync failures, message failures, latency |

### 12.2 Architecture principles

- Separate UI, domain services, data access and integration adapters; every provider sits behind an adapter so it can be swapped.
- Every channel (web, bot, connector, webhook, AI) goes through the same domain services and permission checks. There is no side door.
- Transactions for order conversion, receipt allocation, stock movement, dispatch and job-work movements.
- Idempotency keys on sync batches, webhooks, message sends and payment events.
- Feature flags for releases, vertical packs and pilot-only features.
- Separate dev, staging and production environments with separate secrets and data.
- Automation tools (e.g. n8n) only for non-critical integrations, never for core transactional logic.

### 12.3 Integration roadmap

| Integration | Release | Controls |
|---|---|---|
| Tally read-sync | R0 | Read-only, signed agent, reconciliation checks, sync health alerts |
| CSV/XLSX import | R0 (templates), R1 (AI mapping) | Preview, validation, retry |
| WhatsApp staff bot | R0 (queries), R1 (capture) | Verified numbers, permission mirroring |
| WhatsApp customer messages | R0 | Approved templates, opt-in/opt-out, quiet hours, cost tracking |
| UPI deep links | R0 | Tenant's UPI ID verified by the owner |
| Email | R0 | Verified domain |
| Speech-to-text | R1 | Accuracy spike first; retention policy |
| Payment gateway links | R1.1 | Webhook verification, idempotency |
| GST lookup | R1.1 | Licensed provider; manual fallback |
| Tally write-back | R2 | Opt-in, approval, duplicate prevention |
| Busy/Marg connectors | R2 (demand-led) | Same adapter pattern |

---

## 13. Security, privacy and compliance

- HTTPS/TLS everywhere; encryption at rest; encrypted, access-controlled, restore-tested backups.
- Server-side authorisation on every endpoint, query, job, bot command and AI retrieval; RLS as a second layer.
- Automated cross-tenant (IDOR) tests on every entity, API, bot command and share link.
- **Tally Connector security:** outbound-only connection, signed binaries, per-tenant revocable keys, minimal data scope, connector activity logged.
- **WhatsApp bot security:** a sender is trusted only via a verified, linked mobile number; re-verification on SIM/number change; no data is returned to unknown numbers.
- **Share links:** high-entropy tokens stored hashed, expiry and revocation, single-entity scope, rate limiting, view logging.
- Secrets in managed secret stores; never in client bundles or repositories; rotated.
- Rate limits on OTP, login, exports, AI, bot and public links.
- Input validation and sanitisation (SQL injection, XSS, CSRF); file type/size limits and scanning.
- **Privacy:** comply with India's **Digital Personal Data Protection Act, 2023** and its rules as notified. Leo acts as a data processor for tenant customer data. Requirements: purpose limitation, a consent record for WhatsApp messaging, retention and deletion schedules, breach response, and a published privacy policy and data processing agreement. Legal counsel to review before commercial launch.
- **AI:** permission-filtered retrieval only; stored content treated as untrusted (prompt-injection defence); no customer data used for model training without explicit agreement; provider data-processing terms reviewed.
- **Messaging compliance:** WhatsApp Business policies (templates, opt-in, opt-out, utility vs marketing categories). No marketing broadcasts.
- **Tax and statutory features** (43B(h), job work, GST fields) are informational; Leo makes no claim of statutory compliance unless reviewed by a qualified CA.
- Support access to tenant data: time-limited, owner-consented, fully logged.

### 13.1 Security release gate (every release)

- Cross-tenant tests pass for all entities, APIs, bot commands and share links.
- No unresolved critical/high vulnerabilities without an approved mitigation.
- Backup restore tested within the last 30 days.
- Privileged actions and exports are logged.
- Connector binary signed; update channel verified.

---

## 14. Non-functional requirements

| Area | Requirement |
|---|---|
| Availability | 99.5% monthly (excluding announced maintenance) for early commercial service |
| Performance | API p95 < 800 ms for normal database operations; page interactive p95 < 2.5 s on a mid-range Android phone over 4G; bot reply < 5 s for queries, < 20 s for AI capture drafts |
| Sync | Incremental Tally sync for a typical tenant (≤ 5,000 open invoices) completes in < 2 min |
| Scalability | Hundreds of tenants and up to 200 users/tenant without schema redesign |
| Concurrency | No duplicate document numbers, double-posted stock, receipts or messages under concurrency and retries |
| Reliability | Retries with backoff for integrations; dead-letter queue with alerting |
| Recovery | RPO ≤ 24 h, RTO ≤ 8 h at launch; improve with maturity |
| Mobile | Core flows usable on a 5.5" Android phone; PWA installable; tolerant of poor connectivity (queued writes for stock and dispatch in R1) |
| Accessibility | WCAG 2.1 AA practices on core workflows |
| Browsers | Current Chrome, Edge, Firefox, Safari; Android Chrome, iOS Safari |
| Localisation | Gujarati and English at R0; Hindi at R1.1 |
| Maintainability | TypeScript, linting, tests, code review, migrations, documented deployment |
| Observability | Structured logs, error reporting, latency metrics, sync and message-delivery dashboards |
| Portability | Owner can export all core business data |

---

## 15. UX, language and design

### 15.1 Navigation (web)

| Area | Screens | Release |
|---|---|---|
| Today | Owner dashboard, my tasks, alerts | R0 |
| Collections | Collect today, outstanding, ageing, promises, receipts, reconcile, statements | R0 |
| Sales | Enquiries, follow-ups, quotations, orders, dispatch | R1 |
| Customers | Directory, customer 360° (balance, timeline, orders, quotes) | R0 / R1 |
| Inventory | Items, stock, movements, low stock, batches, locations | R1 / R1.1 |
| Purchasing | Suppliers, POs, goods receipts | R1.1 |
| Job work | Challans, pending at job workers | R1.1 |
| Reports | Collections, sales, inventory, job work | R0+ |
| Settings | Company, users, roles, Tally connection, WhatsApp, templates, numbering, billing | R0 |

### 15.2 Mobile PWA (bottom navigation)

**Today · Collect · Sales · Stock · More.** Large tap targets, Gujarati labels, voice-note button on every record, camera upload for documents and dispatch photos.

### 15.3 Staff bot conversation design

- Short, button-driven replies; no long menus.
- Always confirm before saving; always offer "Edit on web".
- Replies in the user's language; amounts in Indian format.
- If the bot is unsure, it asks; it never guesses a customer.

### 15.4 UX requirements

- Plain business language; no ERP jargon.
- Every list has search, filters, sorting, pagination, empty states and a clear create action.
- Inline validation; forms keep entered data after recoverable errors.
- Confirmation for consequential actions; clear success/failure feedback.
- Consistent status labels and colours across list, detail, digest and PDF.
- Every screen designed for loading, empty, error, success and permission-denied states.
- Contextual help and the onboarding checklist (PLAT-07).

### 15.5 Visual direction

Professional industrial SaaS: light neutral surfaces, readable typography (with good Gujarati script support, e.g. Noto Sans Gujarati), restrained KesariX orange accent (#E85C0D), dark navy text and clear status colours. Prefer dense-but-readable operational tables over decorative charts.

### 15.6 Key screens to design first

Owner dashboard (mobile) · Collect today · Customer 360° · Reminder composer with UPI preview · Tally connection wizard · Staff bot flows · Enquiry quick-capture · Quotation builder with price memory · Order + dispatch · Order status link (customer view) · Stock movement (mobile) · Import preview.

---

## 16. Analytics and reporting

### 16.1 Product events

| Event | Purpose |
|---|---|
| tenant_created, onboarding_step_completed | Setup funnel |
| tally_connected, sync_succeeded/failed | Integration health |
| user_invited, user_activated, whatsapp_linked | Team adoption |
| reminder_sent, reminder_delivered/read, promise_recorded, promise_kept/broken | Collections effectiveness |
| receipt_recorded (provisional/confirmed) | Collections outcome |
| digest_sent, digest_opened, digest_link_clicked | Owner engagement |
| capture_draft_created, capture_confirmed/discarded (channel) | WhatsApp/voice adoption and AI quality |
| enquiry_created (channel), stage_changed | Sales usage |
| quotation_created/sent/viewed/accepted | Quote funnel |
| order_created, dispatch_recorded, status_link_viewed | Operations usage |
| stock_movement_created | Inventory engagement |
| ai_feedback | AI quality |
| subscription_started/renewed/cancelled | Revenue |

Collect event metadata, not message contents. Aggregate where possible; restrict access to identifiable data.

### 16.2 Customer-facing value report

A monthly "Leo impact" summary for each owner: amount collected after reminders, DSO change, promises kept, enquiries captured, quote turnaround. This is a retention and renewal tool.

---

## 17. Pricing, packaging and onboarding

All prices are **hypotheses** to be validated in paid pilots. Prices are configured by the platform admin, never hard-coded.

| Plan | Indicative price (per month, billed annually) | Includes |
|---|---|---|
| **Collect** | ₹2,999 | Tally sync, collections, WhatsApp reminders + UPI, 43B(h), owner digest; up to 3 users |
| **Business** | ₹6,999 | Collect + enquiries, WhatsApp/voice capture, quotations, orders, dispatch, basic stock; up to 10 users |
| **Pro** | ₹14,999 | Business + purchasing, multi-location, job work, vertical pack, approvals; up to 25 users |
| **Enterprise** | Custom (₹40,000+) | Custom integrations, Tally write-back, SLAs, dedicated onboarding |

- **Onboarding fee:** ₹15,000–25,000 one-time (Tally connection, data clean-up, configuration, on-site training). This keeps early unit economics viable.
- **WhatsApp charges:** passed through at cost plus a small handling margin, or bundled allowances per plan.
- **AI usage:** fair-use allowance per plan.
- **Annual upfront** preferred (e.g. 2 months free) to reduce churn and fund onboarding.
- **Pilot pricing:** paid pilot at a discounted fee credited to the first year if they convert.

### 17.1 Onboarding playbook (target: live in 3 working days)

1. **Day 0, kickoff call:** map collections and sales workflow; agree on what Leo will and won't replace; set success metrics (DSO, follow-up coverage).
2. **Day 1, on-site:** install the Tally Connector; first sync; review the mapping with the accounts head.
3. **Day 1:** connect WhatsApp (provider onboarding, templates submitted); configure UPI ID.
4. **Day 2:** invite users; link WhatsApp numbers; Gujarati training using their real overdue list.
5. **Day 3:** first reminders sent; owner digest live.
6. **Weeks 1–4:** weekly check-in on usage, blockers and outcomes; parallel check of Leo balances against Tally.
7. **Week 6:** value review using the impact report; conversion decision.

---

## 18. Go-to-market and pilot programme

### 18.1 Go-to-market

- **Channel:** founder-led direct sales in Ankleshwar, Bharuch, Dahej and Panoli; then partnerships with **Tally partners/resellers and CA firms** who already serve these businesses.
- **Message:** "Collect payments faster from WhatsApp, straight from your Tally data. Live in 3 days."
- **Proof:** case studies with rupee outcomes from pilots; demos using the prospect's own (anonymised) overdue data.
- **Cluster referrals:** referral credit for introductions; presence at industry association events (local chemical and industrial associations).
- **Service revenue:** onboarding, data migration and Tally clean-up services fund early development, provided customisation does not fork the product.

### 18.2 Pilot programme

- **Cohort:** 5 businesses from **one** vertical (proposed: chemicals).
- **Length:** 6 weeks after go-live.
- **Before:** baseline DSO, overdue amount, follow-up coverage, owner's time spent chasing updates.
- **During:** named champion per company; weekly review; issue triage within 48 h.
- **End:** value review and paid conversion decision; written feedback.
- **Never:** promise custom features without product-owner approval and an estimate.

### 18.3 Pilot success gate

- ≥ 3 of 5 pilots with weekly non-owner usage for 4+ consecutive weeks.
- Owners report digest usage and a measurable collections or follow-up improvement.
- No unresolved critical defects in tenant isolation, data loss, sync reconciliation or financial calculation.
- ≥ 3 pilots agree to paid plans at a price that covers delivery and support.

---

## 19. Delivery plan

Indicative; depends on team capacity. Do not promise dates to customers until team allocation is confirmed.

| Phase | Duration | Deliverables | Gate |
|---|---|---|---|
| **Discovery & spikes** | Weeks 1–3 | 15 interviews + 5 observations; vertical decision; clickable prototype; **Tally Connector spike**; **Gujarati voice spike**; WhatsApp provider selection and coexistence check; CA review of 43B(h) rules | Wedge confirmed (D-01); 5 pilot commitments; spikes pass |
| **Design & architecture** | Weeks 3–4 | Final UX for R0; schema; threat model; template submissions | Design and architecture review |
| **R0 build** | Weeks 5–12 | Platform, connector, collections, reminders, digest, staff bot (queries), dashboard, Gujarati mobile, audit, import/export | R0 acceptance tests pass; security gate |
| **R0 pilot** | Weeks 13–18 | 5 pilots live; weekly iterations | Pilot success gate (Section 18.3) |
| **R1 build** | Weeks 15–24 (overlapping) | Enquiries, capture, voice, quotations, orders, dispatch, stock, credit control | R1 acceptance; pilot sales teams using it |
| **Commercial launch** | After pilot gate | Paid plans, support process, docs, monitoring, release checklist | Appendix C complete |
| **R1.1** | ~ +10 weeks | Purchasing, multi-location, job work, chemicals pack, approvals, gateway, Hindi | Driven by pilot demand |

---

## 20. QA strategy and acceptance criteria

### 20.1 Definition of done

- Implemented against approved acceptance criteria.
- Designed for loading, empty, error, success and permission-denied states (web, mobile and bot).
- Server-side validation and authorisation; RLS policies in place.
- Unit and integration tests for business logic; end-to-end tests for critical workflows.
- Audit events and logs are meaningful and contain no secrets.
- Accessibility, responsive and Gujarati-text checks done.
- Docs and release notes updated; deployed to staging before production.

### 20.2 Critical acceptance scenarios

| Scenario | Expected result |
|---|---|
| Tenant A user requests a Tenant B record via URL, API, bot command or share-link token tampering | Denied; no metadata leaked; security event logged |
| Unknown phone number messages the staff bot | No data returned; prompted to contact admin |
| Tally sync runs twice for the same period (retry) | No duplicate invoices or receipts |
| Leo totals vs Tally bill-wise outstanding for the same date | Match exactly (excluding provisional receipts, which are shown separately) |
| Provisional receipt recorded, then the Tally receipt syncs | Matched and confirmed; balance reduced once |
| Reminder sent to an opted-out contact | Blocked and logged |
| Forwarded message parsed with an ambiguous customer | Bot asks the user to choose; nothing saved without confirmation |
| AI capture confirmed | Record created with channel = WhatsApp/voice and the original attached |
| Two users create quotations concurrently | Unique numbers, no collision |
| Accepted quotation converted twice (double-click/retry) | Exactly one sales order |
| Revision of a sent quotation | New version; old version Superseded and retrievable |
| Issue more stock than available | Blocked by default; ledger consistent |
| Dispatch exceeds ordered qty | Blocked without authorised override |
| Order status link after revocation/expiry | Access denied |
| Receipt allocation exceeds outstanding | Blocked without authorised adjustment |
| Digest figures vs dashboard for the same cut-off | Identical |
| User without export permission exports | Denied and logged |
| Tenant suspended for non-payment | Read-only per policy; data intact; export available |
| Backup restore in test environment | Service restored within RTO |

### 20.3 Test layers

- **Unit:** totals, tax display, ageing, 43B(h) deadlines, status transitions, unit conversions, ledger, allocation, permissions.
- **Integration:** RLS policies, transactions, sync ingestion, WhatsApp/payment webhooks, PDF generation, imports.
- **Contract:** Tally XML responses across TallyPrime versions (fixture library from pilot data, with permission).
- **End-to-end:** collections loop, forward-to-capture, enquiry → dispatch, stock, user admin.
- **AI evaluation:** fixed test set of real (anonymised) messages and voice notes in Gujarati/Hindi/English; track extraction accuracy per release.
- **Security:** tenant isolation, IDOR, role escalation, bot spoofing, share-link brute force, injection, upload validation, rate limits.
- **Usability:** real accounts/sales/store users complete top tasks in Gujarati without coaching.
- **Load:** realistic concurrency, sync volumes and digest fan-out at 7–9 AM.
- **Regression:** every release candidate and migration.

---

## 21. Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Owners refuse a cloud connection to Tally | Wedge fails | Read-only, transparent scope, on-site install, CSV fallback (TALLY-11); kill criterion 4 |
| Tally version/data variability | Sync errors, mistrust | Contract-test fixture library; reconciliation report; sync health alerts |
| Gujarati voice accuracy too low | Capture feature fails | Spike before build (VOICE-04); fall back to forward-text capture |
| WhatsApp policy, pricing or provider changes | Messaging cost or failure | Provider adapter; utility templates only; cost tracking; in-app/email fallback |
| Staff won't link WhatsApp or use the bot | Low frontline adoption | Make the bot useful on day 1 (queries, digests); training in Gujarati; champion programme |
| Crowded market, price pressure | Low conversion | Sell outcomes (collections in ₹), not features; vertical focus; local service |
| Low price vs onboarding cost | Negative unit economics | Onboarding fee; annual upfront; measure margin per tenant |
| Scope creep / customisation | Delays, services trap | Release gates; change control (Appendix D); paid custom work kept separate |
| Tax/legal feature errors (43B(h), job work) | Compliance exposure, trust loss | CA review before release; informational labelling; disabled by default |
| AI errors | Wrong records, lost trust | Draft-and-confirm only; confidence display; evaluation set; feedback loop |
| Tenant data leakage | Severe legal and reputational harm | RLS + server checks; automated cross-tenant tests on all channels; security review |
| Key-person dependency | Delivery and support bottlenecks | Docs, runbooks, code review, shared ownership |
| Cash runway | Company risk | Service revenue, paid pilots, trigger-based cost controls |

---

## 22. Open decisions

| ID | Decision | Options | Owner | Needed by |
|---|---|---|---|---|
| D-01 | Wedge order | Collect-first (recommended) vs Sell-first | Product owner | End of discovery (week 3) |
| D-02 | First vertical | Chemicals (proposed), engineering, distributors | Product owner | Week 3 |
| D-03 | Tally Connector tech | .NET vs Go; auto-update approach | Engineering | Week 2 (spike) |
| D-04 | WhatsApp provider | Shortlist approved providers; compare pricing, coexistence and template tooling | Product + engineering | Week 3 |
| D-05 | Customer messaging number | Tenant's existing number (coexistence) vs new dedicated number | Product + provider | Week 3 |
| D-06 | 43B(h) rules and wording | CA-validated rule set and templates | Founder + CA | Before R0 release |
| D-07 | Job-work rules | CA-validated challan rules and deadlines | Founder + CA | Before R1.1 |
| D-08 | Hosting and data region | India region vs nearby; provider | Engineering | Week 4 |
| D-09 | Speech-to-text provider | Based on spike results | Engineering | Week 3 |
| D-10 | Document numbering format | Prefix/financial-year scheme per pilot | Pilot customers | R1 design |
| D-11 | Pricing and onboarding fee | Validate in paid pilots | Founder | Pilot end |
| D-12 | Support promise | Hours, response targets, Gujarati support | Founder/ops | Before commercial launch |
| D-13 | Audio/data retention periods | Defaults per data type | Product + legal | Before R1 |

---

## 23. Glossary

| Term | Meaning |
|---|---|
| Tenant | A customer company and its isolated data space |
| Leo Connector | Windows agent that reads data from TallyPrime and syncs it to Leo |
| Staff bot | Leo's WhatsApp number that tenant users interact with |
| Forward-to-capture | Forwarding a WhatsApp message to the bot to create a draft record |
| Digest | Scheduled WhatsApp summary for a user's role |
| Provisional receipt | A payment recorded in Leo that is awaiting confirmation by a Tally receipt |
| Promise-to-pay | A customer's committed payment date and amount |
| 43B(h) | Income Tax Act provision linking a buyer's expense deduction to timely payment to registered micro/small enterprises |
| DSO | Days sales outstanding: average days to collect receivables |
| Ageing | Grouping of outstanding amounts by days past due |
| Stock ledger | Append-only record of stock movements; on-hand is derived from it |
| Job work | Sending material to another party for processing and receiving it back |
| COA / MSDS | Certificate of Analysis / Material Safety Data Sheet |
| FEFO | First-expiry-first-out batch selection |
| LR | Lorry receipt / transporter docket number |
| RLS | Row-level security in PostgreSQL |
| RPO / RTO | Recovery point / recovery time objectives |
| R0 / R1 / R1.1 / R2 | Release tags defined in Section 8 |

---

## Appendix A: v1.0 → v2.0 traceability

| v1.0 Part I | v1.0 Part II | v2.0 |
|---|---|---|
| AUTH-001…006 | AUTH-01…03 | PLAT-01…04 |
| AUTH-002 / AUTH-04 (settings) | AUTH-04 | PLAT-02, PLAT-05 |
| AUTH-005 (MFA) | — | PLAT-06 |
| — | AUTH-05 (branches) | PLAT-08 |
| USER-001…005 | AUTH-03 | PLAT-03, PLAT-04, PLAT-09, AUD-01 |
| CRM-001…003 | CRM-01, CRM-02 | CRM-01, CRM-02 |
| CRM-004 | CRM-03 | CRM-03 |
| CRM-005 | CRM-05 | DATA-02 |
| CRM-006 | DATA-03 | DATA-04 |
| CRM-007 | CRM-04 | CRM-04 |
| SALE-001…008 | ENQ-01…06 | ENQ-01…08 |
| QUO-001…008 | QUO-01…07 | QUO-01…12 |
| ORD-001…007 | ORD-01…05 | ORD-01…11 |
| INV-001…010 | INV-01…07 | INV-01…12 |
| PUR-001…005 | PUR-01…04 | PUR-01…06 |
| REC-001…008 | REC-01…06 | COL-01…13 |
| DASH-001…006 | DASH-01…05 | DASH-01…06 |
| NOT-001…005 | NOT-01…03, AUD-01…02 | NOT-01…03, DIG-01…04, WA-05, AUD-01…03 |
| AI-001…008 | AI-01…06 | AI-01…08 |
| DATA-001…005 | DATA-01…03 | DATA-01…07 |
| BILL-001…005 | BILL-01…02 | BILL-01…05 |
| — | — | **New:** TALLY-01…11, WA-01…09, VOICE-01…05, CRED-01…03, DIG-01…04, JOB-01…05, LANG-01…06, COL-06…11, QUO-06…08, ORD-06…10, INV-02, INV-09…10, CRM-05…08, DATA-03, PLAT-07 |

## Appendix B: discovery interview guide (summary)

**Owner (45 min)**
1. Walk me through yesterday: what did you need to know, and whom did you ask?
2. Rank these pains: late payments, lost enquiries, slow quotations, order status calls, stock accuracy, job-work tracking.
3. What is overdue right now? How do you know? Who follows up?
4. Show me your Tally outstanding report. How often is it checked, and by whom?
5. Would you allow a read-only connection from Tally to a cloud tool? What would worry you?
6. What have you tried before (software, Excel, staff)? Why did it stop?
7. If payments came in 10 days sooner on average, what would that be worth to you?
8. Would you pay ₹X/month plus setup for that outcome? (Test price bands.)

**Accounts / sales / store staff (30 min, observe the work)**
1. Show me how you chase a payment today, step by step.
2. Show me how an enquiry arrives and becomes a quotation.
3. Do you send voice notes on WhatsApp for work? In which language?
4. Try this prototype task: forward this message to Leo and confirm the enquiry.

**Record:** pains ranked, tools used, data volumes (customers, invoices/month, enquiries/month), language preference, Tally version, willingness to pay, pilot interest.

## Appendix C: launch checklist

- [ ] Scope and release notes approved
- [ ] Tenant isolation tests pass on web, API, bot and share links
- [ ] Tally Connector signed, auto-update verified, reconciliation tested on pilot data
- [ ] WhatsApp templates approved in English, Gujarati (and Hindi when ready)
- [ ] 43B(h) logic and wording approved by a CA
- [ ] Backup restore tested; RPO/RTO documented
- [ ] Monitoring and alerting live for app, sync, queue and messaging
- [ ] Terms, privacy policy (DPDP Act), data processing agreement reviewed by counsel
- [ ] Pricing, taxes, trial, grace and cancellation policy published
- [ ] Onboarding playbook, CSV templates and Gujarati training material ready
- [ ] Support process and escalation owner defined
- [ ] Rollback plan and release owner assigned

## Appendix D: change control

Every scope change must state: the customer problem, evidence (which pilot, how often), affected persona, expected outcome and metric, release, effort estimate, security/data impact, dependencies and **what will be deferred to make room**. The product owner approves scope; the engineering lead reviews technical impact; security-sensitive changes need explicit security review. Customer-specific requests are either generalised into configuration or quoted as paid services, never silently built into the core.

---
*— End of document —*
