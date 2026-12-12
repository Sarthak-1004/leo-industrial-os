-- Leo Industrial OS — Phase 3: Tally read-sync (PRD 9.2 TALLY-01…09, 10.3, 13 connector security)
--
-- The Leo Connector runs on the customer's Tally PC. It only READS from TallyPrime and pushes
-- data here over HTTPS (outbound-only). It authenticates with a per-company key; only the
-- SHA-256 of the key is stored, and the key can be revoked at any time.
--
-- Rule (PRD 10.3): once Tally sync is on, Tally is the source of truth for invoices and receipts.
--   * Tally bills become receivables (source = 'tally'); their pending amount comes from Tally.
--   * Tally receipt vouchers become receipts (source = 'tally').
--   * Receipts recorded in Leo are provisional until matched to a Tally receipt; once matched they
--     stop counting against Tally bills, so nothing is counted twice.
--   * Every run is idempotent: re-sending the same run, chunk or voucher changes nothing.

-- ---------------------------------------------------------------------------
-- Schema changes to Phase 2 tables
-- ---------------------------------------------------------------------------
alter table public.customers add column tally_name text;
create unique index customers_tally_name_key on public.customers (tenant_id, tally_name) where tally_name is not null;

-- Pending amount of a Tally bill as last synced (null for Leo-owned invoices).
alter table public.receivables add column tally_pending_paise bigint check (tally_pending_paise is null or tally_pending_paise >= 0);
-- Tally bill numbers can repeat across parties and years; uniqueness applies to Leo-owned invoices only.
drop index public.receivables_invoice_key;
create unique index receivables_invoice_key on public.receivables (tenant_id, lower(invoice_ref)) where source <> 'tally';

alter table public.receipts add column source text not null default 'leo' check (source in ('leo', 'tally'));
alter table public.receipts add column matched_receipt_id uuid references public.receipts (id);
create unique index receipts_tally_key on public.receipts (tenant_id, tally_guid) where tally_guid is not null;
-- One Tally receipt confirms at most one Leo receipt.
create unique index receipts_matched_key on public.receipts (matched_receipt_id) where matched_receipt_id is not null;

-- Tally is the source of truth for its own receipts, so their facts may be corrected by sync.
create or replace function app.guard_receipt_update()
returns trigger language plpgsql as $$
begin
  if old.source = 'leo' and (new.amount_paise <> old.amount_paise or new.customer_id <> old.customer_id
     or new.received_on <> old.received_on or new.tenant_id <> old.tenant_id) then
    raise exception 'receipt amounts are append-only; cancel and record again' using errcode = '42501';
  end if;
  if new.source <> old.source then
    raise exception 'receipt source cannot change' using errcode = '42501';
  end if;
  if old.status = 'cancelled' and old.source = 'leo' then
    raise exception 'receipt is cancelled' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Leo receipts are allocated by users; Tally receipts are reflected through bill pending amounts.
create function app.reject_tally_allocation()
returns trigger language plpgsql as $$
begin
  if (select source from public.receipts where id = new.receipt_id) = 'tally' then
    raise exception 'Tally receipts are allocated in Tally' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger receipt_allocations_leo_only before insert on public.receipt_allocations
  for each row execute function app.reject_tally_allocation();

-- ---------------------------------------------------------------------------
-- Balances: Tally bills use Tally's pending amount minus still-unmatched provisional receipts
-- ---------------------------------------------------------------------------
create or replace function app.receivable_balance(p_receivable uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select case
    when r.source = 'tally' then coalesce(r.tally_pending_paise, r.amount_paise) - coalesce((
      select sum(ra.amount_paise) from public.receipt_allocations ra
      join public.receipts rc on rc.id = ra.receipt_id
      where ra.receivable_id = r.id and rc.status = 'provisional'), 0)
    else r.amount_paise - coalesce((
      select sum(ra.amount_paise) from public.receipt_allocations ra
      join public.receipts rc on rc.id = ra.receipt_id
      where ra.receivable_id = r.id and rc.status <> 'cancelled'), 0)
  end
  from public.receivables r where r.id = p_receivable
$$;

create or replace view public.receivable_balances with (security_invoker = true) as
select
  r.id, r.tenant_id, r.customer_id, r.invoice_ref, r.invoice_date, r.due_date, r.amount_paise,
  r.source, r.notes, r.created_at, r.cancelled_at,
  x.paid::bigint                     as paid_paise,
  coalesce(a.provisional, 0)::bigint as provisional_paise,
  (r.amount_paise - x.paid)::bigint  as balance_paise,
  greatest(app.tenant_today(r.tenant_id) - r.due_date, 0) as days_overdue,
  case
    when r.cancelled_at is not null then 'cancelled'
    when r.amount_paise - x.paid <= 0 then 'paid'
    when x.paid > 0 then 'part_paid'
    else 'open'
  end as status,
  case
    when app.tenant_today(r.tenant_id) - r.due_date <= 0 then 'not_due'
    when app.tenant_today(r.tenant_id) - r.due_date <= 30 then '0_30'
    when app.tenant_today(r.tenant_id) - r.due_date <= 60 then '31_60'
    when app.tenant_today(r.tenant_id) - r.due_date <= 90 then '61_90'
    else '90_plus'
  end as bucket,
  case when t.msme_category in ('micro', 'small')
       then r.invoice_date + coalesce(c.msme_agreement_days, 15) end as msme_deadline
from public.receivables r
join public.customers c on c.id = r.customer_id
join public.tenants t on t.id = r.tenant_id
left join lateral (
  select sum(ra.amount_paise) filter (where rc.status <> 'cancelled') as live,
         sum(ra.amount_paise) filter (where rc.status = 'provisional') as provisional
  from public.receipt_allocations ra
  join public.receipts rc on rc.id = ra.receipt_id
  where ra.receivable_id = r.id
) a on true
cross join lateral (
  select case
    when r.source = 'tally'
      then (r.amount_paise - coalesce(r.tally_pending_paise, r.amount_paise)) + coalesce(a.provisional, 0)
    else coalesce(a.live, 0)
  end as paid
) x;

create or replace view public.receipt_balances with (security_invoker = true) as
select
  rc.id, rc.tenant_id, rc.customer_id, rc.amount_paise, rc.received_on, rc.mode, rc.reference, rc.notes,
  rc.status, rc.recorded_by, rc.created_at,
  coalesce((select sum(ra.amount_paise) from public.receipt_allocations ra where ra.receipt_id = rc.id), 0)::bigint
    as allocated_paise,
  case when rc.source = 'tally' then 0
       else (rc.amount_paise - coalesce((select sum(ra.amount_paise) from public.receipt_allocations ra
                                          where ra.receipt_id = rc.id), 0)) end::bigint as unallocated_paise,
  rc.source, rc.matched_receipt_id
from public.receipts rc;

-- Collected figures must not count a Leo receipt and the Tally receipt that confirmed it.
create or replace function public.collections_summary(p_tenant uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with today as (select app.tenant_today(p_tenant) as d),
  open_rows as (
    select * from public.receivable_balances
    where tenant_id = p_tenant and status in ('open', 'part_paid')
  ),
  live_receipts as (
    select * from public.receipts
    where tenant_id = p_tenant and status <> 'cancelled' and matched_receipt_id is null
  ),
  sales_90 as (
    select coalesce(sum(amount_paise), 0) as amount from public.receivables, today
    where tenant_id = p_tenant and cancelled_at is null and invoice_date > today.d - 90
  )
  select jsonb_build_object(
    'today', (select d from today),
    'outstanding_paise', (select coalesce(sum(balance_paise), 0) from open_rows),
    'overdue_paise', (select coalesce(sum(balance_paise), 0) from open_rows where days_overdue > 0),
    'overdue_invoices', (select count(*) from open_rows where days_overdue > 0),
    'overdue_accounts', (select count(distinct customer_id) from open_rows where days_overdue > 0),
    'customers_with_balance', (select count(distinct customer_id) from open_rows),
    'ageing', jsonb_build_object(
      'not_due', (select coalesce(sum(balance_paise), 0) from open_rows where bucket = 'not_due'),
      '0_30',    (select coalesce(sum(balance_paise), 0) from open_rows where bucket = '0_30'),
      '31_60',   (select coalesce(sum(balance_paise), 0) from open_rows where bucket = '31_60'),
      '61_90',   (select coalesce(sum(balance_paise), 0) from open_rows where bucket = '61_90'),
      '90_plus', (select coalesce(sum(balance_paise), 0) from open_rows where bucket = '90_plus')),
    'collected_today_paise', (select coalesce(sum(amount_paise), 0) from live_receipts, today where received_on = today.d),
    'collected_month_paise', (select coalesce(sum(amount_paise), 0) from live_receipts, today
                              where received_on >= date_trunc('month', today.d)::date),
    'provisional_paise', (select coalesce(sum(amount_paise), 0) from live_receipts where status = 'provisional'),
    'promises_today_paise', (select coalesce(sum(amount_paise), 0) from public.payment_promises, today
                             where tenant_id = p_tenant and status = 'open' and promised_on = today.d),
    'broken_promises', (select count(*) from public.payment_promises, today
                        where tenant_id = p_tenant and status = 'open' and promised_on < today.d),
    'msme_at_risk_paise', (select coalesce(sum(balance_paise), 0) from open_rows, today
                           where msme_deadline is not null and msme_deadline <= today.d + 7),
    'dso_days', (select case when sales_90.amount > 0
                   then round((select coalesce(sum(balance_paise), 0) from open_rows) * 90.0 / sales_90.amount)
                 end from sales_90)
  )
$$;

-- Tally receipts are changed in Tally, never cancelled from Leo.
create or replace function public.cancel_receipt(p_receipt uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.receipts;
begin
  select * into v_row from public.receipts where id = p_receipt;
  if v_row.id is null then
    raise exception 'receipt not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_row.tenant_id, 'receivables.edit');
  if v_row.source = 'tally' then
    raise exception 'synced from Tally; change it in Tally' using errcode = '42501';
  end if;
  if app.clean(p_reason) is null then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  update public.receipts set status = 'cancelled', cancel_reason = btrim(p_reason) where id = p_receipt;
end;
$$;

-- ---------------------------------------------------------------------------
-- Connector and sync tables
-- ---------------------------------------------------------------------------
create table public.tally_connectors (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants (id) on delete cascade,
  key_hash          text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  key_hint          text not null check (char_length(key_hint) between 4 and 8),
  -- awaiting_mapping: data arrives but is only previewed until an owner/admin approves (TALLY-02).
  status            text not null default 'awaiting_mapping' check (status in ('awaiting_mapping', 'active', 'revoked')),
  company_name      text check (company_name is null or char_length(company_name) <= 200),
  companies         jsonb not null default '[]'::jsonb,
  agent_version     text,
  tally_reachable   boolean,
  last_seen_at      timestamptz,
  last_success_at   timestamptz,
  last_error        text,
  sync_requested_at timestamptz,
  ledgers_alter_id  bigint not null default 0,
  vouchers_alter_id bigint not null default 0,
  replace_manual    boolean not null default true,
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  revoked_at        timestamptz
);
-- One live connector per company; regenerating a key revokes the old one.
create unique index tally_connectors_live on public.tally_connectors (tenant_id) where revoked_at is null;

create table public.sync_runs (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id) on delete cascade,
  connector_id  uuid not null references public.tally_connectors (id) on delete cascade,
  run_key       text not null check (char_length(run_key) between 8 and 64),
  company_name  text not null,
  full_sync     boolean not null default false,
  status        text not null default 'receiving'
                check (status in ('receiving', 'staged', 'applied', 'failed', 'superseded')),
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  applied_at    timestamptz,
  watermarks    jsonb not null default '{}'::jsonb,
  counts        jsonb not null default '{}'::jsonb,
  errors        jsonb not null default '[]'::jsonb,
  error         text,
  unique (connector_id, run_key)
);
create index sync_runs_tenant on public.sync_runs (tenant_id, started_at desc);

create table public.sync_chunks (
  id          bigint generated always as identity primary key,
  run_id      uuid not null references public.sync_runs (id) on delete cascade,
  kind        text not null check (kind in ('ledgers', 'bills', 'receipts')),
  chunk_no    integer not null check (chunk_no between 0 and 10000),
  items       jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 2000),
  received_at timestamptz not null default now(),
  unique (run_id, kind, chunk_no)
);

-- Secrets never reach the audit log: strip the connector key hash as well as invite token hashes.
create or replace function app.audit_row()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) - 'token_hash' - 'key_hash' end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) - 'token_hash' - 'key_hash' end;
  v_row jsonb := coalesce(v_new, v_old);
  v_tenant uuid := case when tg_table_name = 'tenants' then (v_row ->> 'id')::uuid
                        else (v_row ->> 'tenant_id')::uuid end;
begin
  if tg_op = 'UPDATE' and v_old = v_new then
    return new;
  end if;
  insert into public.audit_events (tenant_id, actor_id, channel, action, entity_type, entity_id, before, after)
  values (
    v_tenant,
    auth.uid(),
    coalesce(nullif(current_setting('app.channel', true), ''), 'web'),
    lower(tg_op),
    tg_table_name,
    v_row ->> 'id',
    v_old,
    v_new
  );
  return coalesce(new, old);
end;
$$;

create trigger tally_connectors_audit after insert or update of status, company_name, revoked_at, replace_manual
  on public.tally_connectors for each row execute function app.audit_row();

alter table public.tally_connectors enable row level security;
alter table public.sync_runs        enable row level security;
alter table public.sync_chunks      enable row level security;

create policy tally_connectors_select on public.tally_connectors
  for select to authenticated using (app.has_permission(tenant_id, 'tally.manage'));
create policy sync_runs_select on public.sync_runs
  for select to authenticated using (app.has_permission(tenant_id, 'tally.manage'));
-- sync_chunks hold raw connector payloads: no client access at all.

revoke all on public.tally_connectors, public.sync_runs, public.sync_chunks from anon, authenticated;
-- key_hash is never readable by clients, even by the owner.
grant select (id, tenant_id, key_hint, status, company_name, companies, agent_version, tally_reachable, last_seen_at,
              last_success_at, last_error, sync_requested_at, replace_manual, created_by, created_at, revoked_at)
  on public.tally_connectors to authenticated;
grant select on public.sync_runs to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create function app.connector_for_key(p_key text) returns public.tally_connectors
language plpgsql stable security definer set search_path = '' as $$
declare
  v_row public.tally_connectors;
begin
  if p_key is null or p_key !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'invalid connector key' using errcode = '28000';
  end if;
  select * into v_row from public.tally_connectors
  where key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex') and revoked_at is null;
  if v_row.id is null then
    raise exception 'invalid connector key' using errcode = '28000';
  end if;
  return v_row;
end;
$$;

-- Tally amounts come as signed decimal rupees ("-125000.00" = debit). Returns absolute paise.
create function app.tally_paise(p_value text) returns bigint
language sql immutable set search_path = '' as $$
  select round(abs(nullif(regexp_replace(coalesce(p_value, ''), '[^0-9.\-]', '', 'g'), '')::numeric) * 100)::bigint
$$;

-- "30 Days", "30", "45 days" → 30/45. Anything unparseable → null.
create function app.tally_days(p_value text) returns integer
language sql immutable set search_path = '' as $$
  select least(nullif(substring(coalesce(p_value, '') from '(\d+)'), '')::integer, 365)
$$;

-- ---------------------------------------------------------------------------
-- Applying synced data
-- ---------------------------------------------------------------------------

-- Ledgers under Sundry Debtors → customers (TALLY-02). Match: Tally GUID, then GSTIN, then name.
create function app.apply_ledger(p_tenant uuid, p jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_guid text := app.clean(p ->> 'guid');
  v_name text := left(app.clean(p ->> 'name'), 200);
  v_gstin text := upper(app.clean(p ->> 'gstin'));
  v_phone text := regexp_replace(coalesce(p ->> 'phone', ''), '\D', '', 'g');
  v_email text := lower(app.clean(p ->> 'email'));
  v_id uuid;
  v_result text := 'updated';
begin
  if v_guid is null or v_name is null or char_length(v_name) < 2 then
    raise exception 'ledger without guid or name';
  end if;
  if v_gstin is not null and v_gstin !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' then
    v_gstin := null;
  end if;
  if v_phone ~ '^[6-9][0-9]{9}$' then v_phone := '91' || v_phone; end if;
  if v_phone !~ '^[0-9]{10,15}$' then v_phone := null; end if;
  if v_email is not null and v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_email := null; end if;

  select id into v_id from public.customers where tenant_id = p_tenant and tally_guid = v_guid;
  if v_id is null and v_gstin is not null then
    select id into v_id from public.customers
    where tenant_id = p_tenant and tally_guid is null and gstin = v_gstin order by created_at limit 1;
  end if;
  if v_id is null then
    select id into v_id from public.customers
    where tenant_id = p_tenant and tally_guid is null and app.normalize_name(name) = app.normalize_name(v_name)
    order by created_at limit 1;
  end if;

  if v_id is null then
    insert into public.customers (tenant_id, name, gstin, state_code, billing_address, payment_terms_days, source,
      tally_guid, tally_name)
    values (p_tenant, v_name, v_gstin, left(v_gstin, 2), left(app.clean(p ->> 'address'), 500),
      coalesce(app.tally_days(p ->> 'credit_period'), 30), 'tally', v_guid, v_name)
    returning id into v_id;
    v_result := 'created';
  else
    -- Tally owns the accounting identity; Leo keeps collector, notes, MSME terms and contacts.
    update public.customers c set
      name = v_name,
      gstin = coalesce(v_gstin, c.gstin),
      state_code = coalesce(left(v_gstin, 2), c.state_code),
      billing_address = coalesce(left(app.clean(p ->> 'address'), 500), c.billing_address),
      payment_terms_days = coalesce(app.tally_days(p ->> 'credit_period'), c.payment_terms_days),
      tally_guid = v_guid,
      tally_name = v_name,
      archived_at = null
    where c.id = v_id
      and (c.name, c.gstin, c.billing_address, c.payment_terms_days, c.tally_guid, c.tally_name, c.archived_at)
          is distinct from (v_name, coalesce(v_gstin, c.gstin), coalesce(left(app.clean(p ->> 'address'), 500), c.billing_address),
                            coalesce(app.tally_days(p ->> 'credit_period'), c.payment_terms_days), v_guid, v_name, null::timestamptz);
    if not found then
      v_result := 'unchanged';
    end if;
  end if;

  if (v_phone is not null or v_email is not null) and not exists (
    select 1 from public.customer_contacts
    where customer_id = v_id and archived_at is null
      and ((v_phone is not null and phone = v_phone) or (v_email is not null and email = v_email))
  ) then
    insert into public.customer_contacts (tenant_id, customer_id, name, phone, email, is_primary, opt_in_source)
    values (p_tenant, v_id, app.clean(p ->> 'contact_person'), v_phone, v_email,
      not exists (select 1 from public.customer_contacts where customer_id = v_id and is_primary and archived_at is null),
      null);
  end if;
  return v_result;
end;
$$;

-- Bill-wise outstanding → receivables (TALLY-03). Bill identity = party + bill name + bill date.
create function app.apply_bill(p_tenant uuid, p jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_party text := app.clean(p ->> 'party');
  v_ref text := left(app.clean(p ->> 'name'), 60);
  v_date date := (p ->> 'date')::date;
  v_due date := (p ->> 'due_date')::date;
  v_pending bigint := app.tally_paise(p ->> 'pending');
  v_amount bigint := greatest(app.tally_paise(p ->> 'amount'), v_pending);
  v_customer uuid;
  v_key text;
  v_id uuid;
begin
  if v_party is null or v_ref is null or v_date is null then
    raise exception 'bill without party, name or date';
  end if;
  select id into v_customer from public.customers where tenant_id = p_tenant and tally_name = v_party;
  if v_customer is null then
    raise exception 'unknown party ledger: %', v_party;
  end if;
  if v_amount <= 0 then
    return 'skipped';
  end if;
  if v_due is null or v_due < v_date then
    v_due := v_date + (select payment_terms_days from public.customers where id = v_customer);
  end if;
  v_key := 'bill:' || md5(v_party || '|' || v_ref || '|' || v_date::text);

  select id into v_id from public.receivables where tenant_id = p_tenant and tally_guid = v_key;
  if v_id is null then
    insert into public.receivables (tenant_id, customer_id, invoice_ref, invoice_date, due_date, amount_paise, source,
      tally_guid, tally_pending_paise)
    values (p_tenant, v_customer, v_ref, v_date, v_due, v_amount, 'tally', v_key, v_pending);
    return 'created';
  end if;
  -- Written only when something changed, so repeated syncs do not flood the audit log.
  update public.receivables set
    customer_id = v_customer, invoice_ref = v_ref, invoice_date = v_date, due_date = v_due,
    amount_paise = v_amount, tally_pending_paise = v_pending, cancelled_at = null, cancel_reason = null
  where id = v_id
    and (customer_id, invoice_ref, invoice_date, due_date, amount_paise, tally_pending_paise, cancelled_at)
        is distinct from (v_customer, v_ref, v_date, v_due, v_amount, v_pending, null::timestamptz);
  if not found then
    return 'unchanged';
  end if;
  return 'updated';
end;
$$;

-- Receipt vouchers → receipts (TALLY-04). Cancelled/deleted-in-Tally vouchers are marked cancelled.
create function app.apply_receipt(p_tenant uuid, p jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_guid text := app.clean(p ->> 'guid');
  v_party text := app.clean(p ->> 'party');
  v_customer uuid;
  v_amount bigint := app.tally_paise(p ->> 'amount');
  v_cancelled boolean := coalesce((p ->> 'cancelled')::boolean, false);
  v_id uuid;
begin
  if v_guid is null or (p ->> 'date') is null then
    raise exception 'receipt without guid or date';
  end if;
  select id into v_customer from public.customers where tenant_id = p_tenant and tally_name = v_party;
  if v_customer is null then
    return 'skipped';  -- not a customer receipt (e.g. a bank transfer or a supplier refund)
  end if;
  if v_amount <= 0 then
    return 'skipped';
  end if;

  select id into v_id from public.receipts where tenant_id = p_tenant and tally_guid = v_guid and source = 'tally';
  if v_id is null then
    if v_cancelled then
      return 'skipped';
    end if;
    insert into public.receipts (tenant_id, customer_id, amount_paise, received_on, mode, reference, notes, status,
      source, tally_guid)
    values (p_tenant, v_customer, v_amount, (p ->> 'date')::date, 'other', left(app.clean(p ->> 'number'), 80),
      left(app.clean(p ->> 'narration'), 1000), 'confirmed', 'tally', v_guid);
    return 'created';
  end if;
  update public.receipts r set
    customer_id = v_customer, amount_paise = v_amount, received_on = (p ->> 'date')::date,
    reference = left(app.clean(p ->> 'number'), 80), notes = left(app.clean(p ->> 'narration'), 1000),
    status = case when v_cancelled then 'cancelled' else 'confirmed' end,
    cancel_reason = case when v_cancelled then 'Cancelled in Tally' end
  where r.id = v_id
    and (r.customer_id, r.amount_paise, r.received_on, r.reference, r.notes, r.status)
        is distinct from (v_customer, v_amount, (p ->> 'date')::date, left(app.clean(p ->> 'number'), 80),
                          left(app.clean(p ->> 'narration'), 1000), case when v_cancelled then 'cancelled' else 'confirmed' end);
  if not found then
    return 'unchanged';
  end if;
  if v_cancelled then
    -- A Leo receipt confirmed by this voucher goes back to provisional.
    update public.receipts set status = 'provisional', matched_receipt_id = null
    where matched_receipt_id = v_id;
  end if;
  return 'updated';
end;
$$;

-- Match provisional Leo receipts to Tally receipts (PRD 10.3): same customer, amount within
-- ₹1 or 0.5%, Tally date from 3 days before to 15 days after; an equal reference wins, then the
-- closest amount and date. Matched receipts become confirmed and stop counting against Tally bills.
create function app.match_provisional_receipts(p_tenant uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_leo record;
  v_tally uuid;
  v_count integer := 0;
begin
  for v_leo in
    select * from public.receipts
    where tenant_id = p_tenant and source = 'leo' and status = 'provisional'
    order by received_on, created_at
    for update
  loop
    select t.id into v_tally
    from public.receipts t
    where t.tenant_id = p_tenant and t.source = 'tally' and t.status = 'confirmed'
      and t.customer_id = v_leo.customer_id
      and abs(t.amount_paise - v_leo.amount_paise) <= greatest(100, v_leo.amount_paise / 200)
      and t.received_on between v_leo.received_on - 3 and v_leo.received_on + 15
      and not exists (select 1 from public.receipts m where m.matched_receipt_id = t.id)
    order by
      (v_leo.reference is not null and t.reference is not null
        and (strpos(lower(t.reference), lower(v_leo.reference)) > 0 or strpos(lower(coalesce(t.notes, '')), lower(v_leo.reference)) > 0)) desc,
      abs(t.amount_paise - v_leo.amount_paise),
      abs(t.received_on - v_leo.received_on)
    limit 1;
    if v_tally is not null then
      update public.receipts set status = 'confirmed', matched_receipt_id = v_tally where id = v_leo.id;
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

-- Apply one received run: ledgers, then bills (a full snapshot of what is outstanding), then receipts.
create function app.apply_run(p_run uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_run public.sync_runs;
  v_connector public.tally_connectors;
  v_item jsonb;
  v_result text;
  v_counts jsonb := '{}'::jsonb;
  v_errors jsonb := '[]'::jsonb;
  v_kind text;
  v_seen_bills text[] := '{}';
  v_matched integer;
  v_first boolean;
begin
  select * into v_run from public.sync_runs where id = p_run for update;
  select * into v_connector from public.tally_connectors where id = v_run.connector_id for update;
  v_first := not exists (select 1 from public.sync_runs where connector_id = v_connector.id and status = 'applied');
  perform set_config('app.channel', 'sync', true);

  foreach v_kind in array array['ledgers', 'bills', 'receipts'] loop
    for v_item in
      select i from public.sync_chunks c, jsonb_array_elements(c.items) i
      where c.run_id = p_run and c.kind = v_kind order by c.chunk_no
    loop
      begin
        v_result := case v_kind
          when 'ledgers' then app.apply_ledger(v_run.tenant_id, v_item)
          when 'bills' then app.apply_bill(v_run.tenant_id, v_item)
          else app.apply_receipt(v_run.tenant_id, v_item)
        end;
        if v_kind = 'bills' and v_result in ('created', 'updated', 'unchanged') then
          v_seen_bills := v_seen_bills || ('bill:' || md5(app.clean(v_item ->> 'party') || '|'
            || left(app.clean(v_item ->> 'name'), 60) || '|' || (v_item ->> 'date')::date::text));
        end if;
        v_counts := jsonb_set(v_counts, array[v_kind || '_' || v_result],
          to_jsonb(coalesce((v_counts ->> (v_kind || '_' || v_result))::integer, 0) + 1));
      exception when others then
        -- One bad record never blocks the rest; it is reported on the run (TALLY-08).
        if jsonb_array_length(v_errors) < 200 then
          v_errors := v_errors || jsonb_build_object('kind', v_kind, 'item', left(coalesce(v_item ->> 'name', v_item ->> 'guid', ''), 120), 'error', sqlerrm);
        end if;
        v_counts := jsonb_set(v_counts, array[v_kind || '_failed'],
          to_jsonb(coalesce((v_counts ->> (v_kind || '_failed'))::integer, 0) + 1));
      end;
    end loop;
  end loop;

  -- Bills absent from the outstanding snapshot have been settled in Tally.
  if exists (select 1 from public.sync_chunks where run_id = p_run and kind = 'bills') then
    update public.receivables set tally_pending_paise = 0
    where tenant_id = v_run.tenant_id and source = 'tally' and cancelled_at is null
      and coalesce(tally_pending_paise, 1) > 0 and not (tally_guid = any (v_seen_bills));
  end if;

  v_matched := app.match_provisional_receipts(v_run.tenant_id);
  v_counts := v_counts || jsonb_build_object('receipts_matched', v_matched);

  -- First applied sync: Tally takes over. Imported/manual invoices without payments are replaced.
  if v_first then
    update public.tenants set tally_enabled = true where id = v_run.tenant_id;
    if v_connector.replace_manual then
      update public.receivables r set cancelled_at = now(), cancel_reason = 'Replaced by Tally sync'
      where r.tenant_id = v_run.tenant_id and r.source <> 'tally' and r.cancelled_at is null
        and not exists (select 1 from public.receipt_allocations ra where ra.receivable_id = r.id);
    end if;
  end if;

  update public.sync_runs set status = 'applied', applied_at = now(), counts = v_counts, errors = v_errors
  where id = p_run;
  -- Status is set separately so routine syncs (status already active) leave no audit entry.
  update public.tally_connectors set status = 'active' where id = v_connector.id and status <> 'active';
  update public.tally_connectors set
    last_success_at = now(),
    last_error = case when jsonb_array_length(v_errors) > 0 then jsonb_array_length(v_errors) || ' records failed' end,
    ledgers_alter_id = greatest(ledgers_alter_id, coalesce((v_run.watermarks ->> 'ledgers_alter_id')::bigint, 0)),
    vouchers_alter_id = greatest(vouchers_alter_id, coalesce((v_run.watermarks ->> 'vouchers_alter_id')::bigint, 0)),
    sync_requested_at = null
  where id = v_connector.id;
  -- Raw payloads are not kept once applied.
  delete from public.sync_chunks where run_id = p_run;
  return v_counts;
end;
$$;

-- ---------------------------------------------------------------------------
-- Connector API (called by the Leo Connector through /api/connector/v1/*, as anon + key)
-- ---------------------------------------------------------------------------

-- Heartbeat: records liveness and the Tally companies seen; returns what the connector should do.
create function public.connector_heartbeat(p_key text, p_info jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_c public.tally_connectors := app.connector_for_key(p_key);
  v_companies jsonb := coalesce(p_info -> 'companies', '[]'::jsonb);
begin
  if jsonb_typeof(v_companies) <> 'array' or jsonb_array_length(v_companies) > 50 then
    v_companies := '[]'::jsonb;
  end if;
  update public.tally_connectors set
    last_seen_at = now(),
    agent_version = left(p_info ->> 'agent_version', 40),
    tally_reachable = coalesce((p_info ->> 'tally_reachable')::boolean, false),
    companies = v_companies
  where id = v_c.id
  returning * into v_c;
  return jsonb_build_object(
    'status', v_c.status,
    'company', v_c.company_name,
    'sync_requested', v_c.sync_requested_at is not null,
    'since', jsonb_build_object('ledgers_alter_id', v_c.ledgers_alter_id, 'vouchers_alter_id', v_c.vouchers_alter_id),
    'interval_minutes', 30,
    'timezone', (select timezone from public.tenants where id = v_c.tenant_id)
  );
end;
$$;

-- Start (or resume) a run. The same run_key returns the same run, so retries are safe.
create function public.connector_start_run(p_key text, p_run_key text, p_company text, p_full boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_c public.tally_connectors := app.connector_for_key(p_key);
  v_id uuid;
begin
  if v_c.company_name is null then
    raise exception 'no Tally company selected' using errcode = '22023';
  end if;
  -- TALLY-07: data from any other Tally company is refused.
  if p_company is distinct from v_c.company_name then
    raise exception 'company mismatch' using errcode = '22023';
  end if;
  select id into v_id from public.sync_runs where connector_id = v_c.id and run_key = p_run_key;
  if v_id is not null then
    return v_id;
  end if;
  insert into public.sync_runs (tenant_id, connector_id, run_key, company_name, full_sync)
  values (v_c.tenant_id, v_c.id, p_run_key, p_company, coalesce(p_full, false))
  returning id into v_id;
  return v_id;
end;
$$;

-- Upload one chunk. Re-sending the same chunk number replaces nothing and is accepted.
create function public.connector_put_chunk(p_key text, p_run uuid, p_kind text, p_chunk_no integer, p_items jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_c public.tally_connectors := app.connector_for_key(p_key);
begin
  if not exists (select 1 from public.sync_runs where id = p_run and connector_id = v_c.id and status = 'receiving') then
    raise exception 'run not open' using errcode = '22023';
  end if;
  insert into public.sync_chunks (run_id, kind, chunk_no, items)
  values (p_run, p_kind, p_chunk_no, p_items)
  on conflict (run_id, kind, chunk_no) do nothing;
end;
$$;

-- Finish a run. While the mapping is unapproved the run is staged for preview; otherwise applied.
create function public.connector_finish_run(p_key text, p_run uuid, p_ok boolean, p_error text, p_watermarks jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_c public.tally_connectors := app.connector_for_key(p_key);
  v_run public.sync_runs;
begin
  select * into v_run from public.sync_runs where id = p_run and connector_id = v_c.id for update;
  if v_run.id is null then
    raise exception 'run not found' using errcode = 'P0002';
  end if;
  if v_run.status <> 'receiving' then
    return jsonb_build_object('status', v_run.status, 'counts', v_run.counts);  -- retry of a finished run
  end if;
  if not coalesce(p_ok, false) then
    update public.sync_runs set status = 'failed', finished_at = now(), error = left(p_error, 1000) where id = p_run;
    update public.tally_connectors set last_error = left(p_error, 1000) where id = v_c.id;
    delete from public.sync_chunks where run_id = p_run;
    return jsonb_build_object('status', 'failed');
  end if;
  update public.sync_runs set finished_at = now(), watermarks = coalesce(p_watermarks, '{}'::jsonb) where id = p_run;
  if v_c.status = 'awaiting_mapping' then
    -- Only the newest staged run is kept for preview.
    update public.sync_runs set status = 'superseded' where connector_id = v_c.id and status = 'staged';
    delete from public.sync_chunks c using public.sync_runs r
      where c.run_id = r.id and r.connector_id = v_c.id and r.status = 'superseded';
    update public.sync_runs set status = 'staged' where id = p_run;
    return jsonb_build_object('status', 'staged');
  end if;
  return jsonb_build_object('status', 'applied', 'counts', app.apply_run(p_run));
end;
$$;

-- ---------------------------------------------------------------------------
-- Owner/admin API (tally.manage)
-- ---------------------------------------------------------------------------

-- Register a connector key (generated by the app; only its hash arrives here). Revokes any old key.
create function public.create_tally_connector(p_tenant uuid, p_key_hash text, p_key_hint text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_old public.tally_connectors;
  v_id uuid;
begin
  perform app.require_permission(p_tenant, 'tally.manage');
  select * into v_old from public.tally_connectors where tenant_id = p_tenant and revoked_at is null;
  update public.tally_connectors set revoked_at = now(), status = 'revoked' where id = v_old.id;
  insert into public.tally_connectors (tenant_id, key_hash, key_hint, status, company_name, ledgers_alter_id,
    vouchers_alter_id, last_success_at, replace_manual, created_by)
  values (p_tenant, p_key_hash, p_key_hint,
    -- A replacement key keeps the approved mapping and sync position; a first key starts in preview.
    case when v_old.status = 'active' then 'active' else 'awaiting_mapping' end,
    v_old.company_name, coalesce(v_old.ledgers_alter_id, 0), coalesce(v_old.vouchers_alter_id, 0),
    v_old.last_success_at, coalesce(v_old.replace_manual, true), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create function public.revoke_tally_connector(p_tenant uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_permission(p_tenant, 'tally.manage');
  update public.tally_connectors set revoked_at = now(), status = 'revoked'
  where tenant_id = p_tenant and revoked_at is null;
end;
$$;

-- TALLY-07: the owner picks which Tally company feeds this Leo company.
create function public.select_tally_company(p_tenant uuid, p_company text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_c public.tally_connectors;
begin
  perform app.require_permission(p_tenant, 'tally.manage');
  select * into v_c from public.tally_connectors where tenant_id = p_tenant and revoked_at is null for update;
  if v_c.id is null then
    raise exception 'no connector' using errcode = 'P0002';
  end if;
  if not exists (select 1 from jsonb_array_elements(v_c.companies) c where c ->> 'name' = p_company) then
    raise exception 'company not reported by the connector' using errcode = '22023';
  end if;
  if v_c.status = 'active' and v_c.company_name is distinct from p_company then
    raise exception 'company already linked; generate a new key to change it' using errcode = '22023';
  end if;
  update public.tally_connectors set company_name = p_company, sync_requested_at = now() where id = v_c.id;
end;
$$;

create function public.request_tally_sync(p_tenant uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_permission(p_tenant, 'tally.manage');
  update public.tally_connectors set sync_requested_at = now() where tenant_id = p_tenant and revoked_at is null;
end;
$$;

-- TALLY-02 preview: how the staged ledgers would map to Leo customers.
create function public.tally_mapping_preview(p_tenant uuid)
returns table (ledger text, gstin text, match text, customer_id uuid, customer_name text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_run uuid;
begin
  perform app.require_permission(p_tenant, 'tally.manage');
  select r.id into v_run from public.sync_runs r join public.tally_connectors c on c.id = r.connector_id
  where r.tenant_id = p_tenant and r.status = 'staged' and c.revoked_at is null order by r.started_at desc limit 1;
  return query
  with ledgers as (
    select i ->> 'name' as name, upper(nullif(btrim(i ->> 'gstin'), '')) as gstin, i ->> 'guid' as guid
    from public.sync_chunks ch, jsonb_array_elements(ch.items) i
    where ch.run_id = v_run and ch.kind = 'ledgers'
  )
  select l.name, l.gstin,
    case when g.id is not null then 'tally_id' when s.id is not null then 'gstin' when n.id is not null then 'name' else 'new' end,
    coalesce(g.id, s.id, n.id), coalesce(g.name, s.name, n.name)
  from ledgers l
  left join lateral (select c.id, c.name from public.customers c where c.tenant_id = p_tenant and c.tally_guid = l.guid limit 1) g on true
  left join lateral (select c.id, c.name from public.customers c where c.tenant_id = p_tenant and c.tally_guid is null
                     and l.gstin is not null and c.gstin = l.gstin order by c.created_at limit 1) s on g.id is null
  left join lateral (select c.id, c.name from public.customers c where c.tenant_id = p_tenant and c.tally_guid is null
                     and app.normalize_name(c.name) = app.normalize_name(l.name) order by c.created_at limit 1) n
    on g.id is null and s.id is null
  order by 3 desc, 1;
end;
$$;

-- Summary of the staged run for the preview screen.
create function public.tally_staged_summary(p_tenant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_run public.sync_runs;
begin
  perform app.require_permission(p_tenant, 'tally.manage');
  select r.* into v_run from public.sync_runs r join public.tally_connectors c on c.id = r.connector_id
  where r.tenant_id = p_tenant and r.status = 'staged' and c.revoked_at is null order by r.started_at desc limit 1;
  if v_run.id is null then
    return null;
  end if;
  return jsonb_build_object(
    'run_id', v_run.id,
    'company', v_run.company_name,
    'received_at', v_run.finished_at,
    'ledgers', (select coalesce(sum(jsonb_array_length(items)), 0) from public.sync_chunks where run_id = v_run.id and kind = 'ledgers'),
    'bills', (select coalesce(sum(jsonb_array_length(items)), 0) from public.sync_chunks where run_id = v_run.id and kind = 'bills'),
    'receipts', (select coalesce(sum(jsonb_array_length(items)), 0) from public.sync_chunks where run_id = v_run.id and kind = 'receipts'),
    'pending_paise', (select coalesce(sum(app.tally_paise(i ->> 'pending')), 0)
                      from public.sync_chunks ch, jsonb_array_elements(ch.items) i where ch.run_id = v_run.id and ch.kind = 'bills'),
    'manual_open', (select count(*) from public.receivables where tenant_id = p_tenant and source <> 'tally' and cancelled_at is null)
  );
end;
$$;

-- Approve the mapping and apply the staged run. From now on runs apply automatically.
create function public.approve_tally_mapping(p_tenant uuid, p_replace_manual boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_c public.tally_connectors;
  v_run uuid;
begin
  perform app.require_permission(p_tenant, 'tally.manage');
  select * into v_c from public.tally_connectors where tenant_id = p_tenant and revoked_at is null for update;
  select id into v_run from public.sync_runs where connector_id = v_c.id and status = 'staged'
  order by started_at desc limit 1;
  if v_run is null then
    raise exception 'nothing to approve' using errcode = 'P0002';
  end if;
  update public.tally_connectors set replace_manual = coalesce(p_replace_manual, true) where id = v_c.id;
  return app.apply_run(v_run);
end;
$$;

-- Freshness for every member (DASH-04), without exposing connector details.
create function public.tally_status(p_tenant uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when app.is_member(p_tenant) then (
    select jsonb_build_object(
      'enabled', t.tally_enabled,
      'connector', c.status,
      'last_success_at', c.last_success_at,
      'last_seen_at', c.last_seen_at)
    from public.tenants t
    left join public.tally_connectors c on c.tenant_id = t.id and c.revoked_at is null
    where t.id = p_tenant)
  end
$$;

-- Provisional receipts still unmatched after 7 days: the accounts "reconcile" list (PRD 10.3).
create function public.unmatched_provisional_receipts(p_tenant uuid)
returns table (id uuid, customer_id uuid, customer_name text, amount_paise bigint, received_on date, reference text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform app.require_permission(p_tenant, 'receivables.view');
  return query
  select r.id, r.customer_id, c.name, r.amount_paise, r.received_on, r.reference
  from public.receipts r join public.customers c on c.id = r.customer_id
  where r.tenant_id = p_tenant and r.source = 'leo' and r.status = 'provisional'
    and r.received_on < app.tenant_today(p_tenant) - 7
  order by r.received_on;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on all functions in schema app from public;
grant execute on function app.is_member(uuid), app.member_role(uuid), app.has_permission(uuid, text),
  app.tenant_today(uuid), app.normalize_name(text) to authenticated;

revoke all on function
  public.connector_heartbeat(text, jsonb),
  public.connector_start_run(text, text, text, boolean),
  public.connector_put_chunk(text, uuid, text, integer, jsonb),
  public.connector_finish_run(text, uuid, boolean, text, jsonb),
  public.create_tally_connector(uuid, text, text),
  public.revoke_tally_connector(uuid),
  public.select_tally_company(uuid, text),
  public.request_tally_sync(uuid),
  public.tally_mapping_preview(uuid),
  public.tally_staged_summary(uuid),
  public.approve_tally_mapping(uuid, boolean),
  public.tally_status(uuid),
  public.unmatched_provisional_receipts(uuid)
from public;
-- The connector has no user session: these four authenticate by key alone.
grant execute on function
  public.connector_heartbeat(text, jsonb),
  public.connector_start_run(text, text, text, boolean),
  public.connector_put_chunk(text, uuid, text, integer, jsonb),
  public.connector_finish_run(text, uuid, boolean, text, jsonb)
to anon, authenticated;
grant execute on function
  public.create_tally_connector(uuid, text, text),
  public.revoke_tally_connector(uuid),
  public.select_tally_company(uuid, text),
  public.request_tally_sync(uuid),
  public.tally_mapping_preview(uuid),
  public.tally_staged_summary(uuid),
  public.approve_tally_mapping(uuid, boolean),
  public.tally_status(uuid),
  public.unmatched_provisional_receipts(uuid)
to authenticated;
