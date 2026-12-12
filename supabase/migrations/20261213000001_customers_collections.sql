-- Leo Industrial OS — Phase 2: customers and collections (PRD 9.5, 9.8, 10.2, 10.7, 11)
--
-- Same security model as Phase 1: RLS for reads, SECURITY DEFINER functions for writes.
-- Money is integer paise (bigint). Balances are DERIVED from receipt allocations, never stored.
-- Receipts, allocations and collection activities are append-only; corrections are
-- compensating actions (cancel a receipt, cancel a receivable without allocations).

-- ---------------------------------------------------------------------------
-- Tenant additions
-- ---------------------------------------------------------------------------
-- Turned on by the Tally connector (Phase 3). While on, receipts recorded in Leo are provisional (COL-03).
alter table public.tenants add column tally_enabled boolean not null default false;

-- Today's date in the tenant's timezone: all ageing and due-date logic uses this (COL-04).
create function app.tenant_today(p_tenant uuid) returns date
language sql stable security definer set search_path = '' as $$
  select (now() at time zone coalesce((select timezone from public.tenants where id = p_tenant), 'Asia/Kolkata'))::date
$$;

-- Comparable form of a company name for duplicate detection (CRM-03).
create function app.normalize_name(p_name text) returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(
    regexp_replace(lower(coalesce(p_name, '')), '\m(m/s|messrs|pvt|private|ltd|limited|llp|co|company|and|the)\M', ' ', 'g'),
    '[^a-z0-9]+', ' ', 'g'))
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.customers (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references public.tenants (id) on delete cascade,
  code                text check (code is null or char_length(code) between 1 and 40),
  name                text not null check (char_length(btrim(name)) between 2 and 200),
  gstin               text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  state_code          text check (state_code is null or state_code ~ '^[0-9]{2}$'),
  billing_address     text check (billing_address is null or char_length(billing_address) <= 500),
  shipping_address    text check (shipping_address is null or char_length(shipping_address) <= 500),
  city                text check (city is null or char_length(city) <= 80),
  payment_terms_days  integer not null default 30 check (payment_terms_days between 0 and 365),
  credit_limit_paise  bigint check (credit_limit_paise is null or credit_limit_paise >= 0),
  -- Days agreed in writing for MSME payment (max 45). Null = no written agreement → 15 days (COL-09).
  msme_agreement_days integer check (msme_agreement_days is null or msme_agreement_days between 1 and 45),
  preferred_locale    text not null default 'en' check (preferred_locale in ('en', 'gu', 'hi')),
  collector_id        uuid references auth.users (id) on delete set null,
  next_action_on      date,
  notes               text check (notes is null or char_length(notes) <= 2000),
  source              text not null default 'manual' check (source in ('manual', 'import', 'tally')),
  tally_guid          text,
  archived_at         timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create unique index customers_code_key on public.customers (tenant_id, lower(code)) where code is not null;
create unique index customers_tally_key on public.customers (tenant_id, tally_guid) where tally_guid is not null;
create index customers_tenant_name on public.customers (tenant_id, name);
create index customers_gstin on public.customers (tenant_id, gstin) where gstin is not null;

create table public.customer_contacts (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id) on delete cascade,
  customer_id     uuid not null references public.customers (id) on delete cascade,
  name            text check (name is null or char_length(name) <= 120),
  designation     text check (designation is null or char_length(designation) <= 80),
  phone           text check (phone is null or phone ~ '^[0-9]{10,15}$'),
  email           text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  is_primary      boolean not null default false,
  whatsapp_opt_in boolean not null default false,
  opt_in_source   text check (opt_in_source is null or char_length(opt_in_source) <= 120),
  opted_out_at    timestamptz,
  archived_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (name is not null or phone is not null or email is not null)
);
create unique index customer_contacts_one_primary on public.customer_contacts (customer_id)
  where is_primary and archived_at is null;
create index customer_contacts_customer on public.customer_contacts (customer_id);
create index customer_contacts_phone on public.customer_contacts (tenant_id, phone) where phone is not null;

create table public.receivables (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id) on delete cascade,
  customer_id   uuid not null references public.customers (id),
  invoice_ref   text not null check (char_length(btrim(invoice_ref)) between 1 and 60),
  invoice_date  date not null,
  due_date      date not null,
  amount_paise  bigint not null check (amount_paise > 0),
  source        text not null default 'manual' check (source in ('manual', 'import', 'tally')),
  tally_guid    text,
  notes         text check (notes is null or char_length(notes) <= 1000),
  cancelled_at  timestamptz,
  cancel_reason text,
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (due_date >= invoice_date)
);
create unique index receivables_invoice_key on public.receivables (tenant_id, lower(invoice_ref));
create unique index receivables_tally_key on public.receivables (tenant_id, tally_guid) where tally_guid is not null;
create index receivables_customer on public.receivables (customer_id);

create table public.receipts (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id) on delete cascade,
  customer_id   uuid not null references public.customers (id),
  amount_paise  bigint not null check (amount_paise > 0),
  received_on   date not null,
  mode          text not null check (mode in ('upi', 'neft_rtgs', 'cheque', 'cash', 'other')),
  reference     text check (reference is null or char_length(reference) <= 80),
  notes         text check (notes is null or char_length(notes) <= 1000),
  status        text not null check (status in ('provisional', 'confirmed', 'cancelled')),
  cancel_reason text,
  tally_guid    text,
  recorded_by   uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index receipts_customer on public.receipts (customer_id);
create index receipts_tenant_date on public.receipts (tenant_id, received_on);

create table public.receipt_allocations (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id) on delete cascade,
  receipt_id    uuid not null references public.receipts (id),
  receivable_id uuid not null references public.receivables (id),
  amount_paise  bigint not null check (amount_paise > 0),
  created_at    timestamptz not null default now()
);
create index receipt_allocations_receipt on public.receipt_allocations (receipt_id);
create index receipt_allocations_receivable on public.receipt_allocations (receivable_id);

create table public.payment_promises (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id) on delete cascade,
  customer_id   uuid not null references public.customers (id),
  receivable_id uuid references public.receivables (id),
  promised_on   date not null,
  amount_paise  bigint not null check (amount_paise > 0),
  note          text check (note is null or char_length(note) <= 1000),
  -- 'broken' is derived (open and past the promised date), never stored (COL-05).
  status        text not null default 'open' check (status in ('open', 'kept', 'cancelled')),
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index payment_promises_customer on public.payment_promises (customer_id);
create index payment_promises_open on public.payment_promises (tenant_id, promised_on) where status = 'open';

-- Follow-up history: calls, visits, notes. Append-only (COL-05).
create table public.collection_activities (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id) on delete cascade,
  customer_id    uuid not null references public.customers (id),
  receivable_id  uuid references public.receivables (id),
  kind           text not null check (kind in ('call', 'visit', 'whatsapp', 'email', 'note', 'promise')),
  outcome        text check (outcome is null or outcome in
                   ('reached', 'no_answer', 'promised', 'disputed', 'will_pay', 'wrong_number', 'other')),
  note           text check (note is null or char_length(note) <= 2000),
  next_action_on date,
  actor_id       uuid references auth.users (id) on delete set null,
  channel        text not null default 'web',
  occurred_at    timestamptz not null default now()
);
create index collection_activities_customer on public.collection_activities (customer_id, occurred_at desc);

-- ---------------------------------------------------------------------------
-- Triggers: updated_at, audit, append-only
-- ---------------------------------------------------------------------------
create trigger customers_updated_at before update on public.customers
  for each row execute function app.set_updated_at();
create trigger customer_contacts_updated_at before update on public.customer_contacts
  for each row execute function app.set_updated_at();
create trigger receivables_updated_at before update on public.receivables
  for each row execute function app.set_updated_at();
create trigger receipts_updated_at before update on public.receipts
  for each row execute function app.set_updated_at();
create trigger payment_promises_updated_at before update on public.payment_promises
  for each row execute function app.set_updated_at();

create trigger customers_audit after insert or update on public.customers
  for each row execute function app.audit_row();
create trigger customer_contacts_audit after insert or update on public.customer_contacts
  for each row execute function app.audit_row();
create trigger receivables_audit after insert or update on public.receivables
  for each row execute function app.audit_row();
create trigger receipts_audit after insert or update on public.receipts
  for each row execute function app.audit_row();
create trigger receipt_allocations_audit after insert on public.receipt_allocations
  for each row execute function app.audit_row();
create trigger payment_promises_audit after insert or update on public.payment_promises
  for each row execute function app.audit_row();

create function app.reject_mutation()
returns trigger language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = '42501';
end;
$$;
create trigger receipt_allocations_immutable before update or delete on public.receipt_allocations
  for each row execute function app.reject_mutation();
create trigger collection_activities_immutable before update or delete on public.collection_activities
  for each row execute function app.reject_mutation();
create trigger receipts_no_delete before delete on public.receipts
  for each row execute function app.reject_mutation();

-- A receipt's money facts never change; only its status moves forward (COL-02/03).
create function app.guard_receipt_update()
returns trigger language plpgsql as $$
begin
  if new.amount_paise <> old.amount_paise or new.customer_id <> old.customer_id
     or new.received_on <> old.received_on or new.tenant_id <> old.tenant_id then
    raise exception 'receipt amounts are append-only; cancel and record again' using errcode = '42501';
  end if;
  if old.status = 'cancelled' then
    raise exception 'receipt is cancelled' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger receipts_guard before update on public.receipts
  for each row execute function app.guard_receipt_update();

-- ---------------------------------------------------------------------------
-- Derived balances (views run with the caller's rights, so RLS applies)
-- ---------------------------------------------------------------------------
create view public.receivable_balances with (security_invoker = true) as
select
  r.id, r.tenant_id, r.customer_id, r.invoice_ref, r.invoice_date, r.due_date, r.amount_paise,
  r.source, r.notes, r.created_at, r.cancelled_at,
  coalesce(a.paid, 0)::bigint                     as paid_paise,
  coalesce(a.provisional, 0)::bigint              as provisional_paise,
  (r.amount_paise - coalesce(a.paid, 0))::bigint  as balance_paise,
  greatest(app.tenant_today(r.tenant_id) - r.due_date, 0) as days_overdue,
  case
    when r.cancelled_at is not null then 'cancelled'
    when r.amount_paise - coalesce(a.paid, 0) <= 0 then 'paid'
    when coalesce(a.paid, 0) > 0 then 'part_paid'
    else 'open'
  end as status,
  case
    when app.tenant_today(r.tenant_id) - r.due_date <= 0 then 'not_due'
    when app.tenant_today(r.tenant_id) - r.due_date <= 30 then '0_30'
    when app.tenant_today(r.tenant_id) - r.due_date <= 60 then '31_60'
    when app.tenant_today(r.tenant_id) - r.due_date <= 90 then '61_90'
    else '90_plus'
  end as bucket,
  -- MSME 43B(h): only for micro/small tenants; 15 days, or the written agreement (max 45) (COL-09).
  case when t.msme_category in ('micro', 'small')
       then r.invoice_date + coalesce(c.msme_agreement_days, 15) end as msme_deadline
from public.receivables r
join public.customers c on c.id = r.customer_id
join public.tenants t on t.id = r.tenant_id
left join lateral (
  select sum(ra.amount_paise) as paid,
         sum(ra.amount_paise) filter (where rc.status = 'provisional') as provisional
  from public.receipt_allocations ra
  join public.receipts rc on rc.id = ra.receipt_id
  where ra.receivable_id = r.id and rc.status <> 'cancelled'
) a on true;

create view public.customer_balances with (security_invoker = true) as
select
  c.id as customer_id, c.tenant_id, c.name, c.code, c.city, c.gstin, c.collector_id, c.next_action_on,
  c.credit_limit_paise, c.archived_at,
  coalesce(sum(b.balance_paise), 0)::bigint as outstanding_paise,
  coalesce(sum(b.balance_paise) filter (where b.days_overdue > 0), 0)::bigint as overdue_paise,
  coalesce(max(b.days_overdue), 0) as oldest_days,
  count(b.id) as open_invoices,
  count(b.id) filter (where b.days_overdue > 0) as overdue_invoices,
  coalesce(sum(b.balance_paise) filter (where b.bucket = 'not_due'), 0)::bigint as not_due_paise,
  coalesce(sum(b.balance_paise) filter (where b.bucket = '0_30'), 0)::bigint as d0_30_paise,
  coalesce(sum(b.balance_paise) filter (where b.bucket = '31_60'), 0)::bigint as d31_60_paise,
  coalesce(sum(b.balance_paise) filter (where b.bucket = '61_90'), 0)::bigint as d61_90_paise,
  coalesce(sum(b.balance_paise) filter (where b.bucket = '90_plus'), 0)::bigint as d90_plus_paise,
  min(b.msme_deadline) as next_msme_deadline,
  -- "Collect today" sort key: amount × days overdue (PRD 10.2 step 3).
  coalesce(sum(b.balance_paise::numeric * b.days_overdue), 0) as priority
from public.customers c
left join public.receivable_balances b
  on b.customer_id = c.id and b.status in ('open', 'part_paid')
group by c.id;

-- Money received but not yet allocated to invoices ("on account").
create view public.receipt_balances with (security_invoker = true) as
select
  rc.id, rc.tenant_id, rc.customer_id, rc.amount_paise, rc.received_on, rc.mode, rc.reference, rc.notes,
  rc.status, rc.recorded_by, rc.created_at,
  coalesce((select sum(ra.amount_paise) from public.receipt_allocations ra where ra.receipt_id = rc.id), 0)::bigint
    as allocated_paise,
  (rc.amount_paise - coalesce((select sum(ra.amount_paise) from public.receipt_allocations ra
                                where ra.receipt_id = rc.id), 0))::bigint as unallocated_paise
from public.receipts rc;

create view public.promise_status with (security_invoker = true) as
select p.*,
  case when p.status = 'open' and p.promised_on < app.tenant_today(p.tenant_id) then 'broken' else p.status end
    as effective_status
from public.payment_promises p;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
alter table public.customers             enable row level security;
alter table public.customer_contacts     enable row level security;
alter table public.receivables           enable row level security;
alter table public.receipts              enable row level security;
alter table public.receipt_allocations   enable row level security;
alter table public.payment_promises      enable row level security;
alter table public.collection_activities enable row level security;

create policy customers_select on public.customers
  for select to authenticated using (app.has_permission(tenant_id, 'customers.view'));
create policy customer_contacts_select on public.customer_contacts
  for select to authenticated using (app.has_permission(tenant_id, 'customers.view'));
create policy receivables_select on public.receivables
  for select to authenticated using (app.has_permission(tenant_id, 'receivables.view'));
create policy receipts_select on public.receipts
  for select to authenticated using (app.has_permission(tenant_id, 'receivables.view'));
create policy receipt_allocations_select on public.receipt_allocations
  for select to authenticated using (app.has_permission(tenant_id, 'receivables.view'));
create policy payment_promises_select on public.payment_promises
  for select to authenticated using (app.has_permission(tenant_id, 'receivables.view'));
create policy collection_activities_select on public.collection_activities
  for select to authenticated using (app.has_permission(tenant_id, 'receivables.view'));

revoke all on public.customers, public.customer_contacts, public.receivables, public.receipts,
              public.receipt_allocations, public.payment_promises, public.collection_activities,
              public.receivable_balances, public.customer_balances, public.receipt_balances,
              public.promise_status
  from anon, authenticated;
grant select on public.customers, public.customer_contacts, public.receivables, public.receipts,
                public.receipt_allocations, public.payment_promises, public.collection_activities,
                public.receivable_balances, public.customer_balances, public.receipt_balances,
                public.promise_status
  to authenticated;

-- ---------------------------------------------------------------------------
-- Internal helpers for the write API
-- ---------------------------------------------------------------------------
create function app.customer_tenant(p_customer uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tenant uuid;
begin
  select tenant_id into v_tenant from public.customers where id = p_customer;
  if v_tenant is null then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;
  return v_tenant;
end;
$$;

create function app.require_collector(p_tenant uuid, p_user uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user is not null and not exists (
    select 1 from public.memberships where tenant_id = p_tenant and user_id = p_user and status = 'active'
  ) then
    raise exception 'collector is not an active member' using errcode = '22023';
  end if;
end;
$$;

create function app.clean(p_value text) returns text
language sql immutable set search_path = '' as $$ select nullif(btrim(p_value), '') $$;

-- Remaining balance of one receivable, counting only live receipts. Caller must hold a row lock.
create function app.receivable_balance(p_receivable uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select r.amount_paise - coalesce((
    select sum(ra.amount_paise) from public.receipt_allocations ra
    join public.receipts rc on rc.id = ra.receipt_id
    where ra.receivable_id = r.id and rc.status <> 'cancelled'), 0)
  from public.receivables r where r.id = p_receivable
$$;

-- Allocate part of a receipt to invoices of the same customer. Never over-allocates (COL-02).
create function app.apply_allocations(p_receipt uuid, p_allocations jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_receipt public.receipts;
  v_item jsonb;
  v_receivable public.receivables;
  v_amount bigint;
  v_available bigint;
begin
  select * into v_receipt from public.receipts where id = p_receipt for update;
  if v_receipt.status = 'cancelled' then
    raise exception 'receipt is cancelled' using errcode = '42501';
  end if;
  v_available := v_receipt.amount_paise
    - coalesce((select sum(amount_paise) from public.receipt_allocations where receipt_id = p_receipt), 0);

  for v_item in select * from jsonb_array_elements(coalesce(p_allocations, '[]'::jsonb)) loop
    v_amount := (v_item ->> 'amount_paise')::bigint;
    if v_amount is null or v_amount <= 0 then
      raise exception 'invalid allocation amount' using errcode = '22023';
    end if;
    select * into v_receivable from public.receivables
      where id = (v_item ->> 'receivable_id')::uuid for update;
    if v_receivable.id is null or v_receivable.customer_id <> v_receipt.customer_id
       or v_receivable.tenant_id <> v_receipt.tenant_id or v_receivable.cancelled_at is not null then
      raise exception 'invoice does not belong to this customer' using errcode = '22023';
    end if;
    if v_amount > app.receivable_balance(v_receivable.id) then
      raise exception 'allocation exceeds outstanding on %', v_receivable.invoice_ref using errcode = '22023';
    end if;
    if v_amount > v_available then
      raise exception 'allocation exceeds receipt amount' using errcode = '22023';
    end if;
    insert into public.receipt_allocations (tenant_id, receipt_id, receivable_id, amount_paise)
    values (v_receipt.tenant_id, p_receipt, v_receivable.id, v_amount);
    v_available := v_available - v_amount;
  end loop;
end;
$$;

-- Fields shared by create/update customer, read from a jsonb payload.
create function app.customer_fields(p jsonb, out name text, out code text, out gstin text, out state_code text,
  out billing_address text, out shipping_address text, out city text, out payment_terms_days integer,
  out credit_limit_paise bigint, out msme_agreement_days integer, out preferred_locale text, out notes text,
  out collector_id uuid)
language plpgsql immutable set search_path = '' as $$
begin
  name := app.clean(p ->> 'name');
  code := app.clean(p ->> 'code');
  gstin := upper(app.clean(p ->> 'gstin'));
  state_code := coalesce(app.clean(p ->> 'state_code'), left(gstin, 2));
  billing_address := app.clean(p ->> 'billing_address');
  shipping_address := app.clean(p ->> 'shipping_address');
  city := app.clean(p ->> 'city');
  payment_terms_days := coalesce((p ->> 'payment_terms_days')::integer, 30);
  credit_limit_paise := (p ->> 'credit_limit_paise')::bigint;
  msme_agreement_days := (p ->> 'msme_agreement_days')::integer;
  preferred_locale := coalesce(app.clean(p ->> 'preferred_locale'), 'en');
  notes := app.clean(p ->> 'notes');
  collector_id := (app.clean(p ->> 'collector_id'))::uuid;
end;
$$;

-- ---------------------------------------------------------------------------
-- Write API: customers and contacts (CRM-01, CRM-03, CRM-07)
-- ---------------------------------------------------------------------------

-- Possible duplicates by name, phone or GSTIN. Read-only; the caller decides whether to proceed.
create function public.find_customer_duplicates(
  p_tenant uuid, p_name text, p_phone text default null, p_gstin text default null, p_exclude uuid default null
) returns table (id uuid, name text, reason text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform app.require_permission(p_tenant, 'customers.view');
  return query
  select c.id, c.name,
    case
      when p_gstin is not null and c.gstin = upper(btrim(p_gstin)) then 'gstin'
      when p_phone is not null and exists (
        select 1 from public.customer_contacts cc
        where cc.customer_id = c.id and cc.phone = p_phone and cc.archived_at is null) then 'phone'
      else 'name'
    end
  from public.customers c
  where c.tenant_id = p_tenant and c.archived_at is null and (p_exclude is null or c.id <> p_exclude)
    and (
      (app.clean(p_gstin) is not null and c.gstin = upper(btrim(p_gstin)))
      or (app.clean(p_phone) is not null and exists (
            select 1 from public.customer_contacts cc
            where cc.customer_id = c.id and cc.phone = p_phone and cc.archived_at is null))
      or (char_length(app.normalize_name(p_name)) >= 3 and (
            app.normalize_name(c.name) = app.normalize_name(p_name)
            or app.normalize_name(c.name) like app.normalize_name(p_name) || ' %'
            or app.normalize_name(p_name) like app.normalize_name(c.name) || ' %'))
    )
  limit 5;
end;
$$;

-- p: {name, code, gstin, billing_address, shipping_address, city, payment_terms_days, credit_limit_paise,
--     msme_agreement_days, preferred_locale, notes, collector_id,
--     contact: {name, designation, phone, email, whatsapp_opt_in, opt_in_source}}
create function public.create_customer(p_tenant uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  f record;
  v_id uuid;
  v_contact jsonb := p -> 'contact';
begin
  perform app.require_permission(p_tenant, 'customers.create');
  select * into f from app.customer_fields(p);
  perform app.require_collector(p_tenant, f.collector_id);
  insert into public.customers (tenant_id, name, code, gstin, state_code, billing_address, shipping_address, city,
    payment_terms_days, credit_limit_paise, msme_agreement_days, preferred_locale, notes, collector_id,
    source)
  values (p_tenant, f.name, f.code, f.gstin, f.state_code, f.billing_address, f.shipping_address, f.city,
    f.payment_terms_days, f.credit_limit_paise, f.msme_agreement_days, f.preferred_locale, f.notes, f.collector_id,
    case when p ->> 'source' = 'import' then 'import' else 'manual' end)
  returning id into v_id;

  if v_contact is not null and coalesce(app.clean(v_contact ->> 'name'), app.clean(v_contact ->> 'phone'),
                                        app.clean(v_contact ->> 'email')) is not null then
    insert into public.customer_contacts (tenant_id, customer_id, name, designation, phone, email, is_primary,
      whatsapp_opt_in, opt_in_source)
    values (p_tenant, v_id, app.clean(v_contact ->> 'name'), app.clean(v_contact ->> 'designation'),
      app.clean(v_contact ->> 'phone'), lower(app.clean(v_contact ->> 'email')), true,
      coalesce((v_contact ->> 'whatsapp_opt_in')::boolean, false), app.clean(v_contact ->> 'opt_in_source'));
  end if;
  return v_id;
end;
$$;

create function public.update_customer(p_customer uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid := app.customer_tenant(p_customer);
  f record;
begin
  perform app.require_permission(v_tenant, 'customers.edit');
  select * into f from app.customer_fields(p);
  perform app.require_collector(v_tenant, f.collector_id);
  update public.customers set
    name = f.name, code = f.code, gstin = f.gstin, state_code = f.state_code,
    billing_address = f.billing_address, shipping_address = f.shipping_address, city = f.city,
    payment_terms_days = f.payment_terms_days, credit_limit_paise = f.credit_limit_paise,
    msme_agreement_days = f.msme_agreement_days, preferred_locale = f.preferred_locale, notes = f.notes,
    collector_id = f.collector_id
  where id = p_customer;
end;
$$;

-- Master records are archived, never deleted (PRD 10.7).
create function public.set_customer_archived(p_customer uuid, p_archived boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_permission(app.customer_tenant(p_customer), 'customers.archive');
  update public.customers set archived_at = case when p_archived then coalesce(archived_at, now()) end
  where id = p_customer;
end;
$$;

-- Create (p_contact null) or update a contact. Opting out is recorded with a timestamp (CRM-07).
create function public.save_contact(p_customer uuid, p_contact uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid := app.customer_tenant(p_customer);
  v_id uuid := p_contact;
  v_primary boolean := coalesce((p ->> 'is_primary')::boolean, false);
  v_opt_in boolean := coalesce((p ->> 'whatsapp_opt_in')::boolean, false);
begin
  perform app.require_permission(v_tenant, 'customers.edit');
  if v_primary then
    update public.customer_contacts set is_primary = false
    where customer_id = p_customer and is_primary and (v_id is null or id <> v_id);
  end if;
  if v_id is null then
    insert into public.customer_contacts (tenant_id, customer_id, name, designation, phone, email, is_primary,
      whatsapp_opt_in, opt_in_source)
    values (v_tenant, p_customer, app.clean(p ->> 'name'), app.clean(p ->> 'designation'), app.clean(p ->> 'phone'),
      lower(app.clean(p ->> 'email')), v_primary, v_opt_in, app.clean(p ->> 'opt_in_source'))
    returning id into v_id;
  else
    update public.customer_contacts set
      name = app.clean(p ->> 'name'), designation = app.clean(p ->> 'designation'),
      phone = app.clean(p ->> 'phone'), email = lower(app.clean(p ->> 'email')), is_primary = v_primary,
      opted_out_at = case when whatsapp_opt_in and not v_opt_in then now()
                          when v_opt_in then null else opted_out_at end,
      whatsapp_opt_in = v_opt_in,
      opt_in_source = coalesce(app.clean(p ->> 'opt_in_source'), opt_in_source)
    where id = v_id and customer_id = p_customer;
    if not found then
      raise exception 'contact not found' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end;
$$;

create function public.archive_contact(p_contact uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_customer uuid;
begin
  select customer_id into v_customer from public.customer_contacts where id = p_contact;
  if v_customer is null then
    raise exception 'contact not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(app.customer_tenant(v_customer), 'customers.edit');
  update public.customer_contacts set archived_at = now(), is_primary = false where id = p_contact;
end;
$$;

-- ---------------------------------------------------------------------------
-- Write API: receivables, receipts, promises, follow-ups (COL-01…05, COL-13)
-- ---------------------------------------------------------------------------

-- Manual (non-Tally) invoice. Due date defaults to invoice date + the customer's payment terms.
create function public.create_receivable(
  p_customer uuid, p_invoice_ref text, p_invoice_date date, p_due_date date, p_amount_paise bigint,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid := app.customer_tenant(p_customer);
  v_id uuid;
begin
  perform app.require_permission(v_tenant, 'receivables.edit');
  if exists (select 1 from public.receivables where tenant_id = v_tenant and lower(invoice_ref) = lower(btrim(p_invoice_ref))) then
    raise exception 'duplicate invoice number' using errcode = '23505';
  end if;
  insert into public.receivables (tenant_id, customer_id, invoice_ref, invoice_date, due_date, amount_paise, notes,
    created_by)
  values (v_tenant, p_customer, btrim(p_invoice_ref), p_invoice_date,
    coalesce(p_due_date, p_invoice_date + (select payment_terms_days from public.customers where id = p_customer)),
    p_amount_paise, app.clean(p_notes), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- Only an invoice with nothing allocated to it can be cancelled; otherwise cancel the receipts first.
create function public.cancel_receivable(p_receivable uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.receivables;
begin
  select * into v_row from public.receivables where id = p_receivable for update;
  if v_row.id is null then
    raise exception 'invoice not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_row.tenant_id, 'receivables.edit');
  if v_row.source = 'tally' then
    raise exception 'synced from Tally; change it in Tally' using errcode = '42501';
  end if;
  if app.receivable_balance(p_receivable) <> v_row.amount_paise then
    raise exception 'invoice has payments allocated' using errcode = '22023';
  end if;
  if app.clean(p_reason) is null then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  update public.receivables set cancelled_at = now(), cancel_reason = btrim(p_reason) where id = p_receivable;
end;
$$;

-- Record money received and allocate it. Unallocated remainder stays "on account".
-- Provisional while Tally sync is on (COL-03). Open promises it covers are marked kept.
create function public.record_receipt(
  p_customer uuid, p_amount_paise bigint, p_received_on date, p_mode text, p_reference text, p_notes text,
  p_allocations jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid := app.customer_tenant(p_customer);
  v_id uuid;
  v_left bigint := p_amount_paise;
  v_promise record;
begin
  perform app.require_permission(v_tenant, 'receipts.create');
  if p_received_on > app.tenant_today(v_tenant) then
    raise exception 'receipt date is in the future' using errcode = '22023';
  end if;
  insert into public.receipts (tenant_id, customer_id, amount_paise, received_on, mode, reference, notes, status,
    recorded_by)
  values (v_tenant, p_customer, p_amount_paise, p_received_on, p_mode, app.clean(p_reference), app.clean(p_notes),
    case when (select tally_enabled from public.tenants where id = v_tenant) then 'provisional' else 'confirmed' end,
    auth.uid())
  returning id into v_id;

  perform app.apply_allocations(v_id, p_allocations);

  for v_promise in
    select id, amount_paise from public.payment_promises
    where customer_id = p_customer and status = 'open' order by promised_on, created_at for update
  loop
    exit when v_promise.amount_paise > v_left;
    update public.payment_promises set status = 'kept' where id = v_promise.id;
    v_left := v_left - v_promise.amount_paise;
  end loop;
  return v_id;
end;
$$;

-- Allocate on-account money from an earlier receipt.
create function public.allocate_receipt(p_receipt uuid, p_allocations jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
begin
  select tenant_id into v_tenant from public.receipts where id = p_receipt;
  if v_tenant is null then
    raise exception 'receipt not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_tenant, 'receipts.create');
  perform app.apply_allocations(p_receipt, p_allocations);
end;
$$;

-- Compensating action: the receipt and its allocations stay on record but stop counting.
create function public.cancel_receipt(p_receipt uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
begin
  select tenant_id into v_tenant from public.receipts where id = p_receipt;
  if v_tenant is null then
    raise exception 'receipt not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_tenant, 'receivables.edit');
  if app.clean(p_reason) is null then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  update public.receipts set status = 'cancelled', cancel_reason = btrim(p_reason) where id = p_receipt;
end;
$$;

-- Promise-to-pay. Schedules the follow-up for the day after the promise (PRD 10.2 step 5).
create function public.create_promise(
  p_customer uuid, p_promised_on date, p_amount_paise bigint, p_note text, p_receivable uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid := app.customer_tenant(p_customer);
  v_id uuid;
begin
  perform app.require_permission(v_tenant, 'receivables.edit');
  if p_promised_on < app.tenant_today(v_tenant) then
    raise exception 'promise date is in the past' using errcode = '22023';
  end if;
  if p_receivable is not null and not exists (
    select 1 from public.receivables where id = p_receivable and customer_id = p_customer) then
    raise exception 'invoice does not belong to this customer' using errcode = '22023';
  end if;
  insert into public.payment_promises (tenant_id, customer_id, receivable_id, promised_on, amount_paise, note,
    created_by)
  values (v_tenant, p_customer, p_receivable, p_promised_on, p_amount_paise, app.clean(p_note), auth.uid())
  returning id into v_id;
  insert into public.collection_activities (tenant_id, customer_id, receivable_id, kind, outcome, note,
    next_action_on, actor_id, channel)
  values (v_tenant, p_customer, p_receivable, 'promise', 'promised', app.clean(p_note), p_promised_on + 1,
    auth.uid(), coalesce(nullif(current_setting('app.channel', true), ''), 'web'));
  update public.customers set next_action_on = p_promised_on + 1 where id = p_customer;
  return v_id;
end;
$$;

create function public.cancel_promise(p_promise uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
begin
  select tenant_id into v_tenant from public.payment_promises where id = p_promise;
  if v_tenant is null then
    raise exception 'promise not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_tenant, 'receivables.edit');
  update public.payment_promises set status = 'cancelled' where id = p_promise and status = 'open';
end;
$$;

-- Log a call, visit or note, and set the next action date (COL-05).
create function public.log_activity(
  p_customer uuid, p_kind text, p_outcome text, p_note text, p_next_action_on date, p_receivable uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid := app.customer_tenant(p_customer);
  v_id uuid;
begin
  perform app.require_permission(v_tenant, 'receivables.edit');
  if p_kind = 'promise' then
    raise exception 'use create_promise' using errcode = '22023';
  end if;
  if p_receivable is not null and not exists (
    select 1 from public.receivables where id = p_receivable and customer_id = p_customer) then
    raise exception 'invoice does not belong to this customer' using errcode = '22023';
  end if;
  insert into public.collection_activities (tenant_id, customer_id, receivable_id, kind, outcome, note,
    next_action_on, actor_id, channel)
  values (v_tenant, p_customer, p_receivable, p_kind, app.clean(p_outcome), app.clean(p_note), p_next_action_on,
    auth.uid(), coalesce(nullif(current_setting('app.channel', true), ''), 'web'))
  returning id into v_id;
  update public.customers set next_action_on = p_next_action_on where id = p_customer;
  return v_id;
end;
$$;

-- Assign a collector to customers (COL-13). Null unassigns.
create function public.assign_collector(p_tenant uuid, p_customers uuid[], p_collector uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  perform app.require_permission(p_tenant, 'receivables.edit');
  perform app.require_collector(p_tenant, p_collector);
  update public.customers set collector_id = p_collector
  where tenant_id = p_tenant and id = any (p_customers);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Outstanding-invoice import for tenants without Tally (TALLY-11, DATA-02)
-- ---------------------------------------------------------------------------
-- p_rows: [{row, customer_name, gstin, phone, invoice_ref, invoice_date, due_date, amount_paise}]
-- Customers are matched by GSTIN, then by normalised name, else created. Invoice numbers already
-- present are skipped, so re-running the same file is safe. Returns a per-row report.
create function public.import_receivables(p_tenant uuid, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb;
  v_customer uuid;
  v_gstin text;
  v_name text;
  v_created_customers integer := 0;
  v_created_invoices integer := 0;
  v_skipped jsonb := '[]'::jsonb;
  v_failed jsonb := '[]'::jsonb;
  v_invoice_date date;
  v_due_date date;
  v_new_customer boolean;
begin
  perform app.require_permission(p_tenant, 'receivables.edit');
  perform app.require_permission(p_tenant, 'customers.create');
  if jsonb_array_length(p_rows) > 5000 then
    raise exception 'too many rows (max 5000)' using errcode = '22023';
  end if;

  for v_row in select * from jsonb_array_elements(p_rows) loop
    begin
      v_name := app.clean(v_row ->> 'customer_name');
      v_gstin := upper(app.clean(v_row ->> 'gstin'));
      if exists (select 1 from public.receivables
                 where tenant_id = p_tenant and lower(invoice_ref) = lower(btrim(v_row ->> 'invoice_ref'))) then
        v_skipped := v_skipped || jsonb_build_object('row', v_row -> 'row', 'reason', 'duplicate_invoice');
        continue;
      end if;

      v_customer := null;
      v_new_customer := false;
      if v_gstin is not null then
        select id into v_customer from public.customers
        where tenant_id = p_tenant and gstin = v_gstin and archived_at is null order by created_at limit 1;
      end if;
      if v_customer is null then
        select id into v_customer from public.customers
        where tenant_id = p_tenant and archived_at is null and app.normalize_name(name) = app.normalize_name(v_name)
        order by created_at limit 1;
      end if;
      if v_customer is null then
        insert into public.customers (tenant_id, name, gstin, state_code, source)
        values (p_tenant, v_name, v_gstin, left(v_gstin, 2), 'import')
        returning id into v_customer;
        if app.clean(v_row ->> 'phone') is not null then
          insert into public.customer_contacts (tenant_id, customer_id, phone, is_primary)
          values (p_tenant, v_customer, app.clean(v_row ->> 'phone'), true);
        end if;
        v_new_customer := true;
      end if;

      v_invoice_date := (v_row ->> 'invoice_date')::date;
      v_due_date := coalesce((v_row ->> 'due_date')::date,
        v_invoice_date + (select payment_terms_days from public.customers where id = v_customer));
      insert into public.receivables (tenant_id, customer_id, invoice_ref, invoice_date, due_date, amount_paise,
        source, created_by)
      values (p_tenant, v_customer, btrim(v_row ->> 'invoice_ref'), v_invoice_date, v_due_date,
        (v_row ->> 'amount_paise')::bigint, 'import', auth.uid());
      -- Counted only once the whole row has succeeded (a failed row rolls back its customer too).
      v_created_invoices := v_created_invoices + 1;
      if v_new_customer then
        v_created_customers := v_created_customers + 1;
      end if;
    exception when others then
      -- One bad row never loses the others (DATA-02); it is reported back instead.
      v_failed := v_failed || jsonb_build_object('row', v_row -> 'row', 'reason', sqlerrm);
    end;
  end loop;

  return jsonb_build_object('created_customers', v_created_customers, 'created_invoices', v_created_invoices,
    'skipped', v_skipped, 'failed', v_failed);
end;
$$;

-- ---------------------------------------------------------------------------
-- Dashboard figures in one round trip (DASH-01). Runs with the caller's rights (RLS applies).
-- ---------------------------------------------------------------------------
create function public.collections_summary(p_tenant uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with today as (select app.tenant_today(p_tenant) as d),
  open_rows as (
    select * from public.receivable_balances
    where tenant_id = p_tenant and status in ('open', 'part_paid')
  ),
  live_receipts as (
    select * from public.receipts where tenant_id = p_tenant and status <> 'cancelled'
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
    -- Days sales outstanding over the last 90 days of invoicing.
    'dso_days', (select case when sales_90.amount > 0
                   then round((select coalesce(sum(balance_paise), 0) from open_rows) * 90.0 / sales_90.amount)
                 end from sales_90)
  )
$$;

-- ---------------------------------------------------------------------------
-- Exports are permission-checked and written to the audit log (COL-12, DATA-04)
-- ---------------------------------------------------------------------------
create function public.record_export(p_tenant uuid, p_entity text, p_row_count integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_entity not in ('customers', 'receivables') then
    raise exception 'unknown export' using errcode = '22023';
  end if;
  perform app.require_permission(p_tenant, p_entity || '.export');
  insert into public.audit_events (tenant_id, actor_id, channel, action, entity_type, after)
  values (p_tenant, auth.uid(), coalesce(nullif(current_setting('app.channel', true), ''), 'web'), 'export',
    p_entity, jsonb_build_object('rows', p_row_count));
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
-- Helpers in `app` are private; only what views and policies need is granted.
revoke all on all functions in schema app from public;
grant execute on function app.tenant_today(uuid), app.normalize_name(text) to authenticated;

revoke all on function
  public.find_customer_duplicates(uuid, text, text, text, uuid),
  public.create_customer(uuid, jsonb),
  public.update_customer(uuid, jsonb),
  public.set_customer_archived(uuid, boolean),
  public.save_contact(uuid, uuid, jsonb),
  public.archive_contact(uuid),
  public.create_receivable(uuid, text, date, date, bigint, text),
  public.cancel_receivable(uuid, text),
  public.record_receipt(uuid, bigint, date, text, text, text, jsonb),
  public.allocate_receipt(uuid, jsonb),
  public.cancel_receipt(uuid, text),
  public.create_promise(uuid, date, bigint, text, uuid),
  public.cancel_promise(uuid),
  public.log_activity(uuid, text, text, text, date, uuid),
  public.assign_collector(uuid, uuid[], uuid),
  public.import_receivables(uuid, jsonb),
  public.collections_summary(uuid),
  public.record_export(uuid, text, integer)
from public, anon;
grant execute on function
  public.find_customer_duplicates(uuid, text, text, text, uuid),
  public.create_customer(uuid, jsonb),
  public.update_customer(uuid, jsonb),
  public.set_customer_archived(uuid, boolean),
  public.save_contact(uuid, uuid, jsonb),
  public.archive_contact(uuid),
  public.create_receivable(uuid, text, date, date, bigint, text),
  public.cancel_receivable(uuid, text),
  public.record_receipt(uuid, bigint, date, text, text, text, jsonb),
  public.allocate_receipt(uuid, jsonb),
  public.cancel_receipt(uuid, text),
  public.create_promise(uuid, date, bigint, text, uuid),
  public.cancel_promise(uuid),
  public.log_activity(uuid, text, text, text, date, uuid),
  public.assign_collector(uuid, uuid[], uuid),
  public.import_receivables(uuid, jsonb),
  public.collections_summary(uuid),
  public.record_export(uuid, text, integer)
to authenticated;
