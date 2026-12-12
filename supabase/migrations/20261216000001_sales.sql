-- Leo Industrial OS — Phase 5: items, enquiries, quotations, sales orders
-- (PRD 9.9 ENQ-01…07, 9.10 QUO-01…10, 9.11 ORD-01…05/10, 9.6 CRED-01/02, PLAT-05 numbering, 10.7 rules)
--
-- Rules carried over: RLS for reads, SECURITY DEFINER functions for writes, money in integer paise,
-- quantities numeric(18,3). Totals and GST are always computed here, never taken from the client.
-- A sent quotation version is immutable; revising creates a new version (QUO-04). An accepted
-- quotation converts to exactly one order, enforced by a unique constraint (QUO-10).

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------
alter table public.tenants
  add column doc_prefixes jsonb not null default '{"enquiry": "EN", "quotation": "QT", "order": "SO"}'::jsonb,
  add column quote_validity_days integer not null default 7 check (quote_validity_days between 1 and 180),
  add column default_quote_terms text check (default_quote_terms is null or char_length(default_quote_terms) <= 2000),
  -- CRED-02: warn when the customer has invoices overdue by more than this many days.
  add column credit_overdue_days integer not null default 60 check (credit_overdue_days between 1 and 365);

-- Financial year label for a date: 2026-27 for 01-04-2026 … 31-03-2027.
create function app.financial_year(p_date date) returns text
language sql immutable set search_path = '' as $$
  select case when extract(month from p_date) >= 4
    then extract(year from p_date)::int || '-' || lpad(((extract(year from p_date)::int + 1) % 100)::text, 2, '0')
    else (extract(year from p_date)::int - 1) || '-' || lpad((extract(year from p_date)::int % 100)::text, 2, '0') end
$$;

create table public.document_series (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  doc_type  text not null check (doc_type in ('enquiry', 'quotation', 'order')),
  fy        text not null,
  next_no   integer not null default 1,
  primary key (tenant_id, doc_type, fy)
);

-- PLAT-05 / QUO-02: concurrency-safe numbering. The upsert takes a row lock, so two sessions
-- creating documents at the same time get consecutive, never equal, numbers.
create function app.next_doc_number(p_tenant uuid, p_type text, p_date date) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_fy text := app.financial_year(p_date);
  v_no integer;
  v_prefix text;
begin
  insert into public.document_series (tenant_id, doc_type, fy, next_no) values (p_tenant, p_type, v_fy, 2)
  on conflict (tenant_id, doc_type, fy) do update set next_no = document_series.next_no + 1
  returning next_no - 1 into v_no;
  select coalesce(nullif(btrim(doc_prefixes ->> p_type), ''), upper(left(p_type, 2))) into v_prefix
  from public.tenants where id = p_tenant;
  return v_prefix || '/' || v_fy || '/' || lpad(v_no::text, 4, '0');
end;
$$;

-- ---------------------------------------------------------------------------
-- Items (minimal master; Phase 6 adds stock, batches and unit conversions)
-- ---------------------------------------------------------------------------
create table public.items (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  sku         text check (sku is null or char_length(sku) between 1 and 40),
  name        text not null check (char_length(btrim(name)) between 2 and 200),
  description text check (description is null or char_length(description) <= 500),
  unit        text not null default 'kg' check (char_length(unit) between 1 and 12),
  hsn         text check (hsn is null or hsn ~ '^[0-9]{4,8}$'),
  gst_rate    numeric(5, 2) not null default 18 check (gst_rate in (0, 0.1, 0.25, 1.5, 3, 5, 12, 18, 28)),
  default_rate_paise bigint check (default_rate_paise is null or default_rate_paise >= 0),
  archived_at timestamptz,
  tally_guid  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index items_sku_key on public.items (tenant_id, lower(sku)) where sku is not null;
create index items_tenant_name on public.items (tenant_id, name);

-- ---------------------------------------------------------------------------
-- Enquiries
-- ---------------------------------------------------------------------------
create table public.enquiries (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants (id) on delete cascade,
  number            text not null,
  customer_id       uuid references public.customers (id),
  prospect_name     text check (prospect_name is null or char_length(prospect_name) <= 200),
  prospect_phone    text check (prospect_phone is null or prospect_phone ~ '^[0-9]{10,15}$'),
  source            text not null default 'phone'
                    check (source in ('phone', 'whatsapp', 'email', 'walk_in', 'website', 'referral', 'visit', 'other')),
  requirement       text not null check (char_length(btrim(requirement)) between 2 and 2000),
  expected_value_paise bigint check (expected_value_paise is null or expected_value_paise >= 0),
  owner_id          uuid references auth.users (id) on delete set null,
  stage             text not null default 'new'
                    check (stage in ('new', 'contacted', 'qualified', 'quotation_sent', 'negotiation', 'won', 'lost', 'on_hold')),
  lost_reason       text check (lost_reason is null or char_length(lost_reason) <= 500),
  next_follow_up_on date,
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  closed_at         timestamptz,
  check (customer_id is not null or prospect_name is not null),
  -- ENQ-04: every open enquiry has a next follow-up date, or is on hold.
  check (stage in ('won', 'lost', 'on_hold') or next_follow_up_on is not null),
  -- ENQ-02: lost needs a reason.
  check (stage <> 'lost' or lost_reason is not null)
);
create unique index enquiries_number_key on public.enquiries (tenant_id, number);
create index enquiries_open on public.enquiries (tenant_id, next_follow_up_on) where stage not in ('won', 'lost');

create table public.enquiry_lines (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  enquiry_id  uuid not null references public.enquiries (id) on delete cascade,
  item_id     uuid references public.items (id),
  description text not null check (char_length(btrim(description)) between 1 and 300),
  qty         numeric(18, 3) check (qty is null or qty > 0),
  unit        text check (unit is null or char_length(unit) <= 12),
  position    integer not null default 0
);
create index enquiry_lines_enquiry on public.enquiry_lines (enquiry_id);

-- Append-only history: stage changes, follow-ups and reassignment (ENQ-02/03/04).
create table public.enquiry_events (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants (id) on delete cascade,
  enquiry_id       uuid not null references public.enquiries (id) on delete cascade,
  kind             text not null check (kind in ('created', 'stage', 'call', 'meeting', 'whatsapp', 'email', 'note', 'owner')),
  from_stage       text,
  to_stage         text,
  note             text check (note is null or char_length(note) <= 2000),
  next_follow_up_on date,
  actor_id         uuid references auth.users (id) on delete set null,
  occurred_at      timestamptz not null default now()
);
create index enquiry_events_enquiry on public.enquiry_events (enquiry_id, occurred_at desc);

-- ---------------------------------------------------------------------------
-- Quotations
-- ---------------------------------------------------------------------------
create table public.quotations (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants (id) on delete cascade,
  number           text not null,
  version          integer not null default 1 check (version >= 1),
  parent_id        uuid references public.quotations (id),
  customer_id      uuid not null references public.customers (id),
  enquiry_id       uuid references public.enquiries (id),
  status           text not null default 'draft'
                   check (status in ('draft', 'sent', 'accepted', 'rejected', 'superseded', 'cancelled')),
  quote_date       date not null,
  valid_until      date not null,
  terms            text check (terms is null or char_length(terms) <= 2000),
  notes            text check (notes is null or char_length(notes) <= 2000),
  -- Place of supply decides CGST+SGST (same state) or IGST (other state).
  interstate       boolean not null default false,
  subtotal_paise   bigint not null default 0,
  discount_paise   bigint not null default 0,
  taxable_paise    bigint not null default 0,
  cgst_paise       bigint not null default 0,
  sgst_paise       bigint not null default 0,
  igst_paise       bigint not null default 0,
  total_paise      bigint not null default 0,
  sent_at          timestamptz,
  first_viewed_at  timestamptz,
  decided_at       timestamptz,
  evidence         text check (evidence is null or char_length(evidence) <= 1000),
  reject_reason    text check (reject_reason is null or char_length(reject_reason) <= 500),
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (valid_until >= quote_date),
  check (status <> 'accepted' or evidence is not null)
);
create unique index quotations_version_key on public.quotations (tenant_id, number, version);
create index quotations_customer on public.quotations (customer_id, created_at desc);

create table public.quotation_lines (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id) on delete cascade,
  quotation_id  uuid not null references public.quotations (id) on delete cascade,
  position      integer not null,
  item_id       uuid references public.items (id),
  description   text not null check (char_length(btrim(description)) between 1 and 300),
  hsn           text,
  qty           numeric(18, 3) not null check (qty > 0),
  unit          text not null,
  rate_paise    bigint not null check (rate_paise >= 0),
  discount_pct  numeric(5, 2) not null default 0 check (discount_pct between 0 and 100),
  gst_rate      numeric(5, 2) not null check (gst_rate >= 0 and gst_rate <= 28),
  gross_paise   bigint not null,
  taxable_paise bigint not null,
  tax_paise     bigint not null
);
create index quotation_lines_quotation on public.quotation_lines (quotation_id, position);

-- A sent version is a frozen snapshot (QUO-04, PRD 10.7).
create function app.guard_quotation_lines() returns trigger
language plpgsql as $$
declare
  v_status text;
begin
  select status into v_status from public.quotations where id = coalesce(new.quotation_id, old.quotation_id);
  if v_status is distinct from 'draft' then
    raise exception 'quotation is not a draft; revise it to change' using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;
create trigger quotation_lines_frozen before insert or update or delete on public.quotation_lines
  for each row execute function app.guard_quotation_lines();

-- ---------------------------------------------------------------------------
-- Sales orders
-- ---------------------------------------------------------------------------
create table public.sales_orders (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants (id) on delete cascade,
  number           text not null,
  customer_id      uuid not null references public.customers (id),
  quotation_id     uuid references public.quotations (id),
  enquiry_id       uuid references public.enquiries (id),
  status           text not null default 'draft'
                   check (status in ('draft', 'confirmed', 'in_progress', 'partially_dispatched', 'dispatched', 'completed', 'on_hold', 'cancelled')),
  order_date       date not null,
  requested_date   date,
  customer_po_ref  text check (customer_po_ref is null or char_length(customer_po_ref) <= 80),
  delivery_address text check (delivery_address is null or char_length(delivery_address) <= 500),
  notes            text check (notes is null or char_length(notes) <= 2000),
  interstate       boolean not null default false,
  subtotal_paise   bigint not null default 0,
  discount_paise   bigint not null default 0,
  taxable_paise    bigint not null default 0,
  cgst_paise       bigint not null default 0,
  sgst_paise       bigint not null default 0,
  igst_paise       bigint not null default 0,
  total_paise      bigint not null default 0,
  credit_override  text check (credit_override is null or char_length(credit_override) <= 500),
  confirmed_at     timestamptz,
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create unique index sales_orders_number_key on public.sales_orders (tenant_id, number);
-- QUO-10: one order per quotation, enforced by the database.
create unique index sales_orders_quotation_key on public.sales_orders (quotation_id) where quotation_id is not null;
create index sales_orders_customer on public.sales_orders (customer_id, created_at desc);

create table public.sales_order_lines (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id) on delete cascade,
  order_id       uuid not null references public.sales_orders (id) on delete cascade,
  position       integer not null,
  item_id        uuid references public.items (id),
  description    text not null check (char_length(btrim(description)) between 1 and 300),
  hsn            text,
  qty            numeric(18, 3) not null check (qty > 0),
  unit           text not null,
  rate_paise     bigint not null check (rate_paise >= 0),
  discount_pct   numeric(5, 2) not null default 0 check (discount_pct between 0 and 100),
  gst_rate       numeric(5, 2) not null check (gst_rate >= 0 and gst_rate <= 28),
  gross_paise    bigint not null,
  taxable_paise  bigint not null,
  tax_paise      bigint not null,
  -- Filled by dispatches in Phase 6.
  dispatched_qty numeric(18, 3) not null default 0 check (dispatched_qty >= 0)
);
create index sales_order_lines_order on public.sales_order_lines (order_id, position);

create table public.order_events (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  order_id    uuid not null references public.sales_orders (id) on delete cascade,
  from_status text,
  to_status   text not null,
  note        text check (note is null or char_length(note) <= 1000),
  actor_id    uuid references auth.users (id) on delete set null,
  occurred_at timestamptz not null default now()
);
create index order_events_order on public.order_events (order_id, occurred_at desc);

-- ---------------------------------------------------------------------------
-- Share links for quotations (QUO-08)
-- ---------------------------------------------------------------------------
alter table public.share_links drop constraint share_links_kind_check;
alter table public.share_links add constraint share_links_kind_check check (kind in ('statement', 'quotation'));
alter table public.share_links add column quotation_id uuid references public.quotations (id) on delete cascade;
alter table public.share_links add constraint share_links_quotation_check check (kind <> 'quotation' or quotation_id is not null);

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'follow_up_due', 'promise_broken', 'collector_assigned', 'message_failed', 'customer_replied', 'customer_opted_out',
  'tally_stale', 'enquiry_assigned', 'enquiry_follow_up', 'quotation_viewed'));

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------
create trigger items_updated_at before update on public.items for each row execute function app.set_updated_at();
create trigger enquiries_updated_at before update on public.enquiries for each row execute function app.set_updated_at();
create trigger quotations_updated_at before update on public.quotations for each row execute function app.set_updated_at();
create trigger sales_orders_updated_at before update on public.sales_orders for each row execute function app.set_updated_at();

create trigger items_audit after insert or update on public.items for each row execute function app.audit_row();
create trigger enquiries_audit after insert or update on public.enquiries for each row execute function app.audit_row();
create trigger quotations_audit after insert or update on public.quotations for each row execute function app.audit_row();
create trigger sales_orders_audit after insert or update on public.sales_orders for each row execute function app.audit_row();

create trigger enquiry_events_immutable before update or delete on public.enquiry_events
  for each row execute function app.reject_mutation();
create trigger order_events_immutable before update or delete on public.order_events
  for each row execute function app.reject_mutation();

-- ---------------------------------------------------------------------------
-- Views
-- ---------------------------------------------------------------------------
-- QUO-03: a sent quotation past its validity date is Expired (derived, never stored).
create view public.quotation_status with (security_invoker = true) as
select q.*,
  case when q.status = 'sent' and q.valid_until < app.tenant_today(q.tenant_id) then 'expired' else q.status end as effective_status,
  not exists (select 1 from public.quotations n where n.parent_id = q.id) as is_latest
from public.quotations q;

-- ORD-10: confirmed orders past the requested date with nothing dispatched yet are delayed.
create view public.order_status with (security_invoker = true) as
select o.*,
  (o.status in ('confirmed', 'in_progress', 'partially_dispatched') and o.requested_date is not null
    and o.requested_date < app.tenant_today(o.tenant_id)) as is_delayed
from public.sales_orders o;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.items             enable row level security;
alter table public.document_series   enable row level security;
alter table public.enquiries         enable row level security;
alter table public.enquiry_lines     enable row level security;
alter table public.enquiry_events    enable row level security;
alter table public.quotations        enable row level security;
alter table public.quotation_lines   enable row level security;
alter table public.sales_orders      enable row level security;
alter table public.sales_order_lines enable row level security;
alter table public.order_events      enable row level security;

create policy items_select on public.items for select to authenticated using (app.is_member(tenant_id));
create policy enquiries_select on public.enquiries for select to authenticated using (app.has_permission(tenant_id, 'enquiries.view'));
create policy enquiry_lines_select on public.enquiry_lines for select to authenticated using (app.has_permission(tenant_id, 'enquiries.view'));
create policy enquiry_events_select on public.enquiry_events for select to authenticated using (app.has_permission(tenant_id, 'enquiries.view'));
create policy quotations_select on public.quotations for select to authenticated using (app.has_permission(tenant_id, 'quotations.view'));
create policy quotation_lines_select on public.quotation_lines for select to authenticated using (app.has_permission(tenant_id, 'quotations.view'));
create policy sales_orders_select on public.sales_orders for select to authenticated using (app.has_permission(tenant_id, 'orders.view'));
create policy sales_order_lines_select on public.sales_order_lines for select to authenticated using (app.has_permission(tenant_id, 'orders.view'));
create policy order_events_select on public.order_events for select to authenticated using (app.has_permission(tenant_id, 'orders.view'));

revoke all on public.items, public.document_series, public.enquiries, public.enquiry_lines, public.enquiry_events,
  public.quotations, public.quotation_lines, public.sales_orders, public.sales_order_lines, public.order_events,
  public.quotation_status, public.order_status from anon, authenticated;
grant select on public.items, public.enquiries, public.enquiry_lines, public.enquiry_events,
  public.quotations, public.quotation_lines, public.sales_orders, public.sales_order_lines, public.order_events,
  public.quotation_status, public.order_status to authenticated;

-- ---------------------------------------------------------------------------
-- Line pricing (shared by quotations and orders)
-- ---------------------------------------------------------------------------
-- One line: gross = qty × rate; taxable = gross − discount%; tax = taxable × GST%. Rounded to paise.
create function app.price_line(p_qty numeric, p_rate bigint, p_discount numeric, p_gst numeric,
  out gross bigint, out taxable bigint, out tax bigint)
language plpgsql immutable set search_path = '' as $$
begin
  gross := round(p_qty * p_rate);
  taxable := round(gross * (100 - coalesce(p_discount, 0)) / 100);
  tax := round(taxable * p_gst / 100);
end;
$$;

-- Interstate supply = the customer's state differs from ours (unknown states count as same state).
create function app.is_interstate(p_tenant uuid, p_customer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(t.state_code is not null and c.state_code is not null and t.state_code <> c.state_code, false)
  from public.tenants t, public.customers c where t.id = p_tenant and c.id = p_customer
$$;

-- Validates and normalises a jsonb array of lines; returns the priced lines as jsonb.
create function app.priced_lines(p_tenant uuid, p_lines jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_line jsonb;
  v_item public.items;
  v_out jsonb := '[]'::jsonb;
  v_qty numeric;
  v_rate bigint;
  v_disc numeric;
  v_gst numeric;
  v_desc text;
  v_p record;
  v_pos integer := 0;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'add at least one line' using errcode = '22023';
  end if;
  if jsonb_array_length(p_lines) > 100 then
    raise exception 'too many lines' using errcode = '22023';
  end if;
  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_item := null;
    if app.clean(v_line ->> 'item_id') is not null then
      select * into v_item from public.items where id = (v_line ->> 'item_id')::uuid and tenant_id = p_tenant;
      if v_item.id is null then
        raise exception 'unknown item' using errcode = '22023';
      end if;
    end if;
    v_qty := (v_line ->> 'qty')::numeric;
    v_rate := (v_line ->> 'rate_paise')::bigint;
    v_disc := coalesce((v_line ->> 'discount_pct')::numeric, 0);
    v_gst := coalesce((v_line ->> 'gst_rate')::numeric, v_item.gst_rate, 18);
    v_desc := coalesce(app.clean(v_line ->> 'description'), v_item.name);
    if v_qty is null or v_qty <= 0 or v_rate is null or v_rate < 0 or v_disc < 0 or v_disc > 100 or v_desc is null then
      raise exception 'invalid line' using errcode = '22023';
    end if;
    select * into v_p from app.price_line(round(v_qty, 3), v_rate, v_disc, v_gst);
    v_pos := v_pos + 1;
    v_out := v_out || jsonb_build_object(
      'position', v_pos, 'item_id', v_item.id, 'description', left(v_desc, 300),
      'hsn', coalesce(app.clean(v_line ->> 'hsn'), v_item.hsn), 'qty', round(v_qty, 3),
      'unit', coalesce(app.clean(v_line ->> 'unit'), v_item.unit, 'nos'), 'rate_paise', v_rate,
      'discount_pct', v_disc, 'gst_rate', v_gst, 'gross_paise', v_p.gross, 'taxable_paise', v_p.taxable, 'tax_paise', v_p.tax);
  end loop;
  return v_out;
end;
$$;

-- Document totals from priced lines. Intra-state tax splits into CGST/SGST per line.
create function app.document_totals(p_lines jsonb, p_interstate boolean,
  out subtotal bigint, out discount bigint, out taxable bigint, out cgst bigint, out sgst bigint, out igst bigint, out total bigint)
language plpgsql immutable set search_path = '' as $$
declare
  v_line jsonb;
  v_tax bigint;
begin
  subtotal := 0; discount := 0; taxable := 0; cgst := 0; sgst := 0; igst := 0;
  for v_line in select * from jsonb_array_elements(p_lines) loop
    subtotal := subtotal + (v_line ->> 'gross_paise')::bigint;
    taxable := taxable + (v_line ->> 'taxable_paise')::bigint;
    v_tax := (v_line ->> 'tax_paise')::bigint;
    if p_interstate then
      igst := igst + v_tax;
    else
      cgst := cgst + v_tax / 2;
      sgst := sgst + (v_tax - v_tax / 2);
    end if;
  end loop;
  discount := subtotal - taxable;
  total := taxable + cgst + sgst + igst;
end;
$$;

-- ---------------------------------------------------------------------------
-- API: items
-- ---------------------------------------------------------------------------
create function public.save_item(p_tenant uuid, p_item uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_item;
begin
  if not (app.has_permission(p_tenant, 'quotations.create') or app.has_permission(p_tenant, 'inventory.move')) then
    raise exception 'permission denied: items' using errcode = '42501';
  end if;
  if v_id is null then
    insert into public.items (tenant_id, sku, name, description, unit, hsn, gst_rate, default_rate_paise)
    values (p_tenant, app.clean(p ->> 'sku'), app.clean(p ->> 'name'), app.clean(p ->> 'description'),
      coalesce(app.clean(p ->> 'unit'), 'kg'), app.clean(p ->> 'hsn'), coalesce((p ->> 'gst_rate')::numeric, 18),
      (p ->> 'default_rate_paise')::bigint)
    returning id into v_id;
  else
    update public.items set sku = app.clean(p ->> 'sku'), name = app.clean(p ->> 'name'),
      description = app.clean(p ->> 'description'), unit = coalesce(app.clean(p ->> 'unit'), unit),
      hsn = app.clean(p ->> 'hsn'), gst_rate = coalesce((p ->> 'gst_rate')::numeric, gst_rate),
      default_rate_paise = (p ->> 'default_rate_paise')::bigint,
      archived_at = case when (p ->> 'archived')::boolean then coalesce(archived_at, now()) else null end
    where id = v_id and tenant_id = p_tenant;
    if not found then
      raise exception 'item not found' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end;
$$;

-- QUO-06: the last 3 rates quoted or sold to this customer, and the last rate to anyone.
create function public.price_memory(p_customer uuid, p_item uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tenant uuid := app.customer_tenant(p_customer);
begin
  perform app.require_permission(v_tenant, 'quotations.view');
  return jsonb_build_object(
    'customer', coalesce((
      select jsonb_agg(x order by x.on_date desc) from (
        select 'quoted' as kind, q.number as doc, q.quote_date as on_date, l.rate_paise, l.unit
        from public.quotation_lines l join public.quotations q on q.id = l.quotation_id
        where q.customer_id = p_customer and l.item_id = p_item and q.status in ('sent', 'accepted', 'rejected', 'superseded')
        union all
        select 'sold', o.number, o.order_date, l.rate_paise, l.unit
        from public.sales_order_lines l join public.sales_orders o on o.id = l.order_id
        where o.customer_id = p_customer and l.item_id = p_item and o.status not in ('draft', 'cancelled')
        order by on_date desc limit 3) x), '[]'::jsonb),
    'any', (
      select jsonb_build_object('doc', q.number, 'on_date', q.quote_date, 'rate_paise', l.rate_paise, 'unit', l.unit, 'customer', c.name)
      from public.quotation_lines l join public.quotations q on q.id = l.quotation_id join public.customers c on c.id = q.customer_id
      where q.tenant_id = v_tenant and l.item_id = p_item and q.status in ('sent', 'accepted', 'rejected', 'superseded')
      order by q.quote_date desc, q.created_at desc limit 1));
end;
$$;

-- CRED-02: credit position used to warn on quotes and gate order confirmation.
create function public.credit_status(p_customer uuid, p_extra_paise bigint default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tenant uuid := app.customer_tenant(p_customer);
  v_b record;
  v_limit bigint;
  v_days integer;
begin
  if not (app.has_permission(v_tenant, 'quotations.view') or app.has_permission(v_tenant, 'orders.view')
          or app.has_permission(v_tenant, 'receivables.view')) then
    raise exception 'permission denied: credit' using errcode = '42501';
  end if;
  select outstanding_paise, overdue_paise, oldest_days into v_b from public.customer_balances where customer_id = p_customer;
  select credit_limit_paise into v_limit from public.customers where id = p_customer;
  select credit_overdue_days into v_days from public.tenants where id = v_tenant;
  return jsonb_build_object(
    'outstanding_paise', coalesce(v_b.outstanding_paise, 0),
    'overdue_paise', coalesce(v_b.overdue_paise, 0),
    'oldest_days', coalesce(v_b.oldest_days, 0),
    'limit_paise', v_limit,
    'over_limit', v_limit is not null and coalesce(v_b.outstanding_paise, 0) + coalesce(p_extra_paise, 0) > v_limit,
    'overdue_too_long', coalesce(v_b.oldest_days, 0) > v_days,
    'overdue_days_threshold', v_days);
end;
$$;

-- ---------------------------------------------------------------------------
-- API: enquiries
-- ---------------------------------------------------------------------------
create function app.write_enquiry_lines(p_tenant uuid, p_enquiry uuid, p_lines jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_line jsonb;
  v_pos integer := 0;
begin
  delete from public.enquiry_lines where enquiry_id = p_enquiry;
  for v_line in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    v_pos := v_pos + 1;
    insert into public.enquiry_lines (tenant_id, enquiry_id, item_id, description, qty, unit, position)
    values (p_tenant, p_enquiry,
      (select id from public.items where id = (nullif(v_line ->> 'item_id', ''))::uuid and tenant_id = p_tenant),
      coalesce(app.clean(v_line ->> 'description'), (select name from public.items where id = (nullif(v_line ->> 'item_id', ''))::uuid)),
      (v_line ->> 'qty')::numeric, app.clean(v_line ->> 'unit'), v_pos);
  end loop;
end;
$$;

-- p: {customer_id | prospect_name+prospect_phone, source, requirement, expected_value_paise, owner_id,
--     next_follow_up_on, lines:[{item_id, description, qty, unit}]}
create function public.create_enquiry(p_tenant uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_owner uuid := coalesce((app.clean(p ->> 'owner_id'))::uuid, auth.uid());
  v_customer uuid := (app.clean(p ->> 'customer_id'))::uuid;
begin
  perform app.require_permission(p_tenant, 'enquiries.create');
  perform app.require_collector(p_tenant, v_owner);
  if v_customer is not null and app.customer_tenant(v_customer) <> p_tenant then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;
  insert into public.enquiries (tenant_id, number, customer_id, prospect_name, prospect_phone, source, requirement,
    expected_value_paise, owner_id, next_follow_up_on, created_by)
  values (p_tenant, app.next_doc_number(p_tenant, 'enquiry', app.tenant_today(p_tenant)), v_customer,
    case when v_customer is null then app.clean(p ->> 'prospect_name') end,
    case when v_customer is null then app.clean(p ->> 'prospect_phone') end,
    coalesce(app.clean(p ->> 'source'), 'phone'), app.clean(p ->> 'requirement'),
    (p ->> 'expected_value_paise')::bigint, v_owner, (p ->> 'next_follow_up_on')::date, auth.uid())
  returning id into v_id;
  perform app.write_enquiry_lines(p_tenant, v_id, p -> 'lines');
  insert into public.enquiry_events (tenant_id, enquiry_id, kind, to_stage, next_follow_up_on, actor_id)
  values (p_tenant, v_id, 'created', 'new', (p ->> 'next_follow_up_on')::date, auth.uid());
  if v_owner is distinct from auth.uid() then
    perform app.notify(p_tenant, v_owner, 'enquiry_assigned', jsonb_build_object('enquiry', app.clean(p ->> 'requirement')),
      '/sales/enquiries/' || v_id, 'enq_assigned:' || v_id || ':' || v_owner);
  end if;
  return v_id;
end;
$$;

create function public.update_enquiry(p_enquiry uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_e public.enquiries;
begin
  select * into v_e from public.enquiries where id = p_enquiry for update;
  if v_e.id is null then
    raise exception 'enquiry not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_e.tenant_id, 'enquiries.edit');
  update public.enquiries set
    customer_id = coalesce((app.clean(p ->> 'customer_id'))::uuid, customer_id),
    prospect_name = case when coalesce((app.clean(p ->> 'customer_id'))::uuid, customer_id) is null then app.clean(p ->> 'prospect_name') end,
    prospect_phone = case when coalesce((app.clean(p ->> 'customer_id'))::uuid, customer_id) is null then app.clean(p ->> 'prospect_phone') end,
    source = coalesce(app.clean(p ->> 'source'), source),
    requirement = coalesce(app.clean(p ->> 'requirement'), requirement),
    expected_value_paise = (p ->> 'expected_value_paise')::bigint
  where id = p_enquiry;
  if p ? 'lines' then
    perform app.write_enquiry_lines(v_e.tenant_id, p_enquiry, p -> 'lines');
  end if;
end;
$$;

-- ENQ-02/04: move stage, log follow-up and set the next follow-up in one step.
create function public.move_enquiry(p_enquiry uuid, p_stage text, p_note text, p_lost_reason text, p_next date)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_e public.enquiries;
begin
  select * into v_e from public.enquiries where id = p_enquiry for update;
  if v_e.id is null then
    raise exception 'enquiry not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_e.tenant_id, 'enquiries.edit');
  if v_e.stage in ('won', 'lost') and p_stage not in ('won', 'lost') and p_next is null then
    raise exception 'reopening needs a next follow-up date' using errcode = '22023';
  end if;
  update public.enquiries set
    stage = p_stage,
    lost_reason = case when p_stage = 'lost' then app.clean(p_lost_reason) end,
    next_follow_up_on = case when p_stage in ('won', 'lost') then null else coalesce(p_next, next_follow_up_on) end,
    closed_at = case when p_stage in ('won', 'lost') then coalesce(closed_at, now()) end
  where id = p_enquiry;
  insert into public.enquiry_events (tenant_id, enquiry_id, kind, from_stage, to_stage, note, next_follow_up_on, actor_id)
  values (v_e.tenant_id, p_enquiry, 'stage', v_e.stage, p_stage,
    coalesce(app.clean(p_note), case when p_stage = 'lost' then app.clean(p_lost_reason) end), p_next, auth.uid());
end;
$$;

create function public.log_enquiry_followup(p_enquiry uuid, p_kind text, p_note text, p_next date) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_e public.enquiries;
begin
  select * into v_e from public.enquiries where id = p_enquiry for update;
  if v_e.id is null then
    raise exception 'enquiry not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_e.tenant_id, 'enquiries.edit');
  if p_kind not in ('call', 'meeting', 'whatsapp', 'email', 'note') then
    raise exception 'invalid follow-up type' using errcode = '22023';
  end if;
  if v_e.stage not in ('won', 'lost', 'on_hold') and p_next is null then
    raise exception 'set the next follow-up date' using errcode = '22023';
  end if;
  update public.enquiries set next_follow_up_on = coalesce(p_next, next_follow_up_on) where id = p_enquiry;
  insert into public.enquiry_events (tenant_id, enquiry_id, kind, note, next_follow_up_on, actor_id)
  values (v_e.tenant_id, p_enquiry, p_kind, app.clean(p_note), p_next, auth.uid());
end;
$$;

-- ENQ-03: reassign; the new owner is notified.
create function public.assign_enquiry(p_enquiry uuid, p_owner uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_e public.enquiries;
begin
  select * into v_e from public.enquiries where id = p_enquiry for update;
  if v_e.id is null then
    raise exception 'enquiry not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_e.tenant_id, 'enquiries.edit');
  perform app.require_collector(v_e.tenant_id, p_owner);
  update public.enquiries set owner_id = p_owner where id = p_enquiry;
  insert into public.enquiry_events (tenant_id, enquiry_id, kind, note, actor_id)
  values (v_e.tenant_id, p_enquiry, 'owner', p_owner::text, auth.uid());
  if p_owner is distinct from auth.uid() then
    perform app.notify(v_e.tenant_id, p_owner, 'enquiry_assigned', jsonb_build_object('enquiry', left(v_e.requirement, 80)),
      '/sales/enquiries/' || p_enquiry, 'enq_assigned:' || p_enquiry || ':' || p_owner);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- API: quotations
-- ---------------------------------------------------------------------------
create function app.write_quotation_lines(p_q public.quotations, p_lines jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_priced jsonb := app.priced_lines(p_q.tenant_id, p_lines);
  v_t record;
  v_line jsonb;
begin
  delete from public.quotation_lines where quotation_id = p_q.id;
  for v_line in select * from jsonb_array_elements(v_priced) loop
    insert into public.quotation_lines (tenant_id, quotation_id, position, item_id, description, hsn, qty, unit, rate_paise,
      discount_pct, gst_rate, gross_paise, taxable_paise, tax_paise)
    values (p_q.tenant_id, p_q.id, (v_line ->> 'position')::int, (v_line ->> 'item_id')::uuid, v_line ->> 'description',
      v_line ->> 'hsn', (v_line ->> 'qty')::numeric, v_line ->> 'unit', (v_line ->> 'rate_paise')::bigint,
      (v_line ->> 'discount_pct')::numeric, (v_line ->> 'gst_rate')::numeric, (v_line ->> 'gross_paise')::bigint,
      (v_line ->> 'taxable_paise')::bigint, (v_line ->> 'tax_paise')::bigint);
  end loop;
  select * into v_t from app.document_totals(v_priced, p_q.interstate);
  update public.quotations set subtotal_paise = v_t.subtotal, discount_paise = v_t.discount, taxable_paise = v_t.taxable,
    cgst_paise = v_t.cgst, sgst_paise = v_t.sgst, igst_paise = v_t.igst, total_paise = v_t.total
  where id = p_q.id;
end;
$$;

-- QUO-01: create (p_quotation null) or edit a draft. p: {customer_id, enquiry_id, quote_date, valid_until, terms, notes, lines}
create function public.save_quotation(p_tenant uuid, p_quotation uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_q public.quotations;
  v_customer uuid := (app.clean(p ->> 'customer_id'))::uuid;
  v_date date := coalesce((p ->> 'quote_date')::date, app.tenant_today(p_tenant));
  v_enquiry uuid := (app.clean(p ->> 'enquiry_id'))::uuid;
begin
  perform app.require_permission(p_tenant, 'quotations.create');
  if v_customer is null or app.customer_tenant(v_customer) <> p_tenant then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;
  if v_enquiry is not null and not exists (select 1 from public.enquiries where id = v_enquiry and tenant_id = p_tenant) then
    raise exception 'enquiry not found' using errcode = 'P0002';
  end if;
  if p_quotation is null then
    insert into public.quotations (tenant_id, number, customer_id, enquiry_id, quote_date, valid_until, terms, notes, interstate, created_by)
    values (p_tenant, app.next_doc_number(p_tenant, 'quotation', v_date), v_customer, v_enquiry, v_date,
      coalesce((p ->> 'valid_until')::date, v_date + (select quote_validity_days from public.tenants where id = p_tenant)),
      coalesce(app.clean(p ->> 'terms'), (select default_quote_terms from public.tenants where id = p_tenant)),
      app.clean(p ->> 'notes'), app.is_interstate(p_tenant, v_customer), auth.uid())
    returning * into v_q;
  else
    select * into v_q from public.quotations where id = p_quotation and tenant_id = p_tenant for update;
    if v_q.id is null then
      raise exception 'quotation not found' using errcode = 'P0002';
    end if;
    if v_q.status <> 'draft' then
      raise exception 'quotation is not a draft; revise it to change' using errcode = '42501';
    end if;
    update public.quotations set customer_id = v_customer, enquiry_id = coalesce(v_enquiry, enquiry_id), quote_date = v_date,
      valid_until = coalesce((p ->> 'valid_until')::date, valid_until), terms = app.clean(p ->> 'terms'),
      notes = app.clean(p ->> 'notes'), interstate = app.is_interstate(p_tenant, v_customer)
    where id = v_q.id
    returning * into v_q;
  end if;
  perform app.write_quotation_lines(v_q, p -> 'lines');
  return v_q.id;
end;
$$;

-- Mark sent: freezes this version, supersedes older versions and advances the enquiry (QUO-03/04).
create function public.send_quotation(p_quotation uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_q public.quotations;
begin
  select * into v_q from public.quotations where id = p_quotation for update;
  if v_q.id is null then
    raise exception 'quotation not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_q.tenant_id, 'quotations.create');
  if v_q.status <> 'draft' then
    return;  -- already sent: re-sending the link is fine
  end if;
  if v_q.total_paise <= 0 then
    raise exception 'add at least one line' using errcode = '22023';
  end if;
  update public.quotations set status = 'sent', sent_at = now() where id = p_quotation;
  update public.quotations set status = 'superseded'
  where tenant_id = v_q.tenant_id and number = v_q.number and version < v_q.version and status in ('draft', 'sent');
  if v_q.enquiry_id is not null then
    update public.enquiries set stage = 'quotation_sent'
    where id = v_q.enquiry_id and stage in ('new', 'contacted', 'qualified', 'on_hold')
      and next_follow_up_on is not null;
  end if;
end;
$$;

-- QUO-04: a new draft version with the same number; the sent one stays until the revision is sent.
create function public.revise_quotation(p_quotation uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_q public.quotations;
  v_id uuid;
begin
  select * into v_q from public.quotations where id = p_quotation for update;
  if v_q.id is null then
    raise exception 'quotation not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_q.tenant_id, 'quotations.create');
  if v_q.status not in ('sent', 'rejected') then
    raise exception 'only a sent or rejected quotation can be revised' using errcode = '22023';
  end if;
  if exists (select 1 from public.quotations where parent_id = p_quotation) then
    raise exception 'this version has already been revised' using errcode = '22023';
  end if;
  insert into public.quotations (tenant_id, number, version, parent_id, customer_id, enquiry_id, quote_date, valid_until,
    terms, notes, interstate, created_by)
  values (v_q.tenant_id, v_q.number, v_q.version + 1, v_q.id, v_q.customer_id, v_q.enquiry_id, app.tenant_today(v_q.tenant_id),
    app.tenant_today(v_q.tenant_id) + (select quote_validity_days from public.tenants where id = v_q.tenant_id),
    v_q.terms, v_q.notes, v_q.interstate, auth.uid())
  returning id into v_id;
  perform app.write_quotation_lines((select q from public.quotations q where q.id = v_id),
    (select jsonb_agg(jsonb_build_object('item_id', item_id, 'description', description, 'hsn', hsn, 'qty', qty, 'unit', unit,
       'rate_paise', rate_paise, 'discount_pct', discount_pct, 'gst_rate', gst_rate) order by position)
     from public.quotation_lines where quotation_id = p_quotation));
  return v_id;
end;
$$;

-- QUO-07: duplicate into a fresh draft with a new number.
create function public.duplicate_quotation(p_quotation uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_q public.quotations;
begin
  select * into v_q from public.quotations where id = p_quotation;
  if v_q.id is null then
    raise exception 'quotation not found' using errcode = 'P0002';
  end if;
  return public.save_quotation(v_q.tenant_id, null, jsonb_build_object(
    'customer_id', v_q.customer_id, 'terms', v_q.terms, 'notes', v_q.notes,
    'lines', (select jsonb_agg(jsonb_build_object('item_id', item_id, 'description', description, 'hsn', hsn, 'qty', qty,
               'unit', unit, 'rate_paise', rate_paise, 'discount_pct', discount_pct, 'gst_rate', gst_rate) order by position)
              from public.quotation_lines where quotation_id = p_quotation)));
end;
$$;

-- QUO-09: decision with evidence (accept) or reason (reject).
create function public.decide_quotation(p_quotation uuid, p_accept boolean, p_text text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_q public.quotations;
begin
  select * into v_q from public.quotations where id = p_quotation for update;
  if v_q.id is null then
    raise exception 'quotation not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_q.tenant_id, 'quotations.create');
  if v_q.status <> 'sent' then
    raise exception 'only a sent quotation can be accepted or rejected' using errcode = '22023';
  end if;
  if app.clean(p_text) is null then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  update public.quotations set
    status = case when p_accept then 'accepted' else 'rejected' end,
    evidence = case when p_accept then btrim(p_text) end,
    reject_reason = case when p_accept then null else btrim(p_text) end,
    decided_at = now()
  where id = p_quotation;
  if v_q.enquiry_id is not null and p_accept then
    update public.enquiries set stage = 'negotiation'
    where id = v_q.enquiry_id and stage in ('new', 'contacted', 'qualified', 'quotation_sent') and next_follow_up_on is not null;
  end if;
end;
$$;

-- QUO-08: share link to one quotation version.
create function public.create_quotation_link(p_quotation uuid, p_token_hash text, p_days integer default 30) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_q public.quotations;
  v_id uuid;
begin
  select * into v_q from public.quotations where id = p_quotation;
  if v_q.id is null then
    raise exception 'quotation not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_q.tenant_id, 'quotations.create');
  if v_q.status = 'draft' then
    perform public.send_quotation(p_quotation);
  end if;
  insert into public.share_links (tenant_id, customer_id, kind, quotation_id, token_hash, expires_at, created_by)
  values (v_q.tenant_id, v_q.customer_id, 'quotation', p_quotation, p_token_hash,
    now() + make_interval(days => least(greatest(p_days, 1), 90)), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- Public quotation page (anon): that version only; first view notifies the author (QUO-08).
create function public.public_quotation(p_token text, p_ip_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_link public.share_links;
  v_q public.quotations;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    return null;
  end if;
  select * into v_link from public.share_links
  where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') and kind = 'quotation'
    and revoked_at is null and expires_at > now();
  if v_link.id is null then
    return null;
  end if;
  select * into v_q from public.quotations where id = v_link.quotation_id;
  update public.share_links set view_count = view_count + 1, last_viewed_at = now() where id = v_link.id;
  insert into public.share_link_views (link_id, ip_hash) values (v_link.id, left(p_ip_hash, 64));
  if v_q.first_viewed_at is null then
    update public.quotations set first_viewed_at = now() where id = v_q.id;
    if v_q.created_by is not null then
      perform app.notify(v_q.tenant_id, v_q.created_by, 'quotation_viewed',
        jsonb_build_object('number', v_q.number, 'customer', (select name from public.customers where id = v_q.customer_id)),
        '/sales/quotations/' || v_q.id, 'qviewed:' || v_q.id);
    end if;
  end if;
  return (
    select jsonb_build_object(
      'number', v_q.number, 'version', v_q.version, 'status',
      case when v_q.status = 'sent' and v_q.valid_until < app.tenant_today(v_q.tenant_id) then 'expired' else v_q.status end,
      'quote_date', v_q.quote_date, 'valid_until', v_q.valid_until, 'terms', v_q.terms, 'interstate', v_q.interstate,
      'subtotal_paise', v_q.subtotal_paise, 'discount_paise', v_q.discount_paise, 'taxable_paise', v_q.taxable_paise,
      'cgst_paise', v_q.cgst_paise, 'sgst_paise', v_q.sgst_paise, 'igst_paise', v_q.igst_paise, 'total_paise', v_q.total_paise,
      'company', t.name, 'company_legal_name', t.legal_name, 'company_gstin', t.gstin, 'company_address', t.address,
      'customer', c.name, 'customer_gstin', c.gstin, 'customer_address', c.billing_address, 'locale', c.preferred_locale,
      'lines', (select jsonb_agg(jsonb_build_object('description', l.description, 'hsn', l.hsn, 'qty', l.qty, 'unit', l.unit,
                  'rate_paise', l.rate_paise, 'discount_pct', l.discount_pct, 'gst_rate', l.gst_rate, 'taxable_paise', l.taxable_paise)
                  order by l.position) from public.quotation_lines l where l.quotation_id = v_q.id))
    from public.tenants t, public.customers c where t.id = v_q.tenant_id and c.id = v_q.customer_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- API: sales orders
-- ---------------------------------------------------------------------------
create function app.write_order_lines(p_o public.sales_orders, p_lines jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_priced jsonb := app.priced_lines(p_o.tenant_id, p_lines);
  v_t record;
  v_line jsonb;
begin
  delete from public.sales_order_lines where order_id = p_o.id;
  for v_line in select * from jsonb_array_elements(v_priced) loop
    insert into public.sales_order_lines (tenant_id, order_id, position, item_id, description, hsn, qty, unit, rate_paise,
      discount_pct, gst_rate, gross_paise, taxable_paise, tax_paise)
    values (p_o.tenant_id, p_o.id, (v_line ->> 'position')::int, (v_line ->> 'item_id')::uuid, v_line ->> 'description',
      v_line ->> 'hsn', (v_line ->> 'qty')::numeric, v_line ->> 'unit', (v_line ->> 'rate_paise')::bigint,
      (v_line ->> 'discount_pct')::numeric, (v_line ->> 'gst_rate')::numeric, (v_line ->> 'gross_paise')::bigint,
      (v_line ->> 'taxable_paise')::bigint, (v_line ->> 'tax_paise')::bigint);
  end loop;
  select * into v_t from app.document_totals(v_priced, p_o.interstate);
  update public.sales_orders set subtotal_paise = v_t.subtotal, discount_paise = v_t.discount, taxable_paise = v_t.taxable,
    cgst_paise = v_t.cgst, sgst_paise = v_t.sgst, igst_paise = v_t.igst, total_paise = v_t.total
  where id = p_o.id;
end;
$$;

-- ORD-01 (direct, with permission): create or edit a draft order.
create function public.save_order(p_tenant uuid, p_order uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_o public.sales_orders;
  v_customer uuid := (app.clean(p ->> 'customer_id'))::uuid;
  v_date date := coalesce((p ->> 'order_date')::date, app.tenant_today(p_tenant));
begin
  perform app.require_permission(p_tenant, 'orders.create');
  if v_customer is null or app.customer_tenant(v_customer) <> p_tenant then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;
  if p_order is null then
    insert into public.sales_orders (tenant_id, number, customer_id, order_date, requested_date, customer_po_ref,
      delivery_address, notes, interstate, created_by)
    values (p_tenant, app.next_doc_number(p_tenant, 'order', v_date), v_customer, v_date, (p ->> 'requested_date')::date,
      app.clean(p ->> 'customer_po_ref'),
      coalesce(app.clean(p ->> 'delivery_address'), (select coalesce(shipping_address, billing_address) from public.customers where id = v_customer)),
      app.clean(p ->> 'notes'), app.is_interstate(p_tenant, v_customer), auth.uid())
    returning * into v_o;
    insert into public.order_events (tenant_id, order_id, to_status, actor_id) values (p_tenant, v_o.id, 'draft', auth.uid());
  else
    select * into v_o from public.sales_orders where id = p_order and tenant_id = p_tenant for update;
    if v_o.id is null then
      raise exception 'order not found' using errcode = 'P0002';
    end if;
    if v_o.status <> 'draft' then
      raise exception 'only a draft order can be edited' using errcode = '42501';
    end if;
    if v_o.quotation_id is not null and (p ? 'lines') then
      raise exception 'lines come from the accepted quotation' using errcode = '42501';
    end if;
    update public.sales_orders set customer_id = case when quotation_id is null then v_customer else customer_id end,
      order_date = v_date, requested_date = (p ->> 'requested_date')::date, customer_po_ref = app.clean(p ->> 'customer_po_ref'),
      delivery_address = app.clean(p ->> 'delivery_address'), notes = app.clean(p ->> 'notes'),
      interstate = app.is_interstate(p_tenant, case when quotation_id is null then v_customer else customer_id end)
    where id = v_o.id
    returning * into v_o;
  end if;
  if p ? 'lines' then
    perform app.write_order_lines(v_o, p -> 'lines');
  end if;
  return v_o.id;
end;
$$;

-- QUO-10 / PRD 20.2: converting twice (double click, retry) returns the same single order.
create function public.convert_quotation_to_order(p_quotation uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_q public.quotations;
  v_id uuid;
begin
  select * into v_q from public.quotations where id = p_quotation for update;
  if v_q.id is null then
    raise exception 'quotation not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_q.tenant_id, 'orders.create');
  select id into v_id from public.sales_orders where quotation_id = p_quotation;
  if v_id is not null then
    return v_id;
  end if;
  if v_q.status <> 'accepted' then
    raise exception 'only an accepted quotation can become an order' using errcode = '22023';
  end if;
  insert into public.sales_orders (tenant_id, number, customer_id, quotation_id, enquiry_id, order_date, requested_date,
    customer_po_ref, delivery_address, notes, interstate, subtotal_paise, discount_paise, taxable_paise, cgst_paise,
    sgst_paise, igst_paise, total_paise, created_by)
  select v_q.tenant_id, app.next_doc_number(v_q.tenant_id, 'order', app.tenant_today(v_q.tenant_id)), v_q.customer_id,
    v_q.id, v_q.enquiry_id, app.tenant_today(v_q.tenant_id), (p ->> 'requested_date')::date,
    coalesce(app.clean(p ->> 'customer_po_ref'), v_q.evidence),
    coalesce(app.clean(p ->> 'delivery_address'), coalesce(c.shipping_address, c.billing_address)), v_q.notes, v_q.interstate,
    v_q.subtotal_paise, v_q.discount_paise, v_q.taxable_paise, v_q.cgst_paise, v_q.sgst_paise, v_q.igst_paise, v_q.total_paise,
    auth.uid()
  from public.customers c where c.id = v_q.customer_id
  returning id into v_id;
  insert into public.sales_order_lines (tenant_id, order_id, position, item_id, description, hsn, qty, unit, rate_paise,
    discount_pct, gst_rate, gross_paise, taxable_paise, tax_paise)
  select tenant_id, v_id, position, item_id, description, hsn, qty, unit, rate_paise, discount_pct, gst_rate, gross_paise,
    taxable_paise, tax_paise
  from public.quotation_lines where quotation_id = p_quotation;
  insert into public.order_events (tenant_id, order_id, to_status, note, actor_id)
  values (v_q.tenant_id, v_id, 'draft', 'From ' || v_q.number || ' v' || v_q.version, auth.uid());
  if v_q.enquiry_id is not null then
    update public.enquiries set stage = 'won', next_follow_up_on = null, closed_at = now()
    where id = v_q.enquiry_id and stage not in ('won', 'lost');
    insert into public.enquiry_events (tenant_id, enquiry_id, kind, to_stage, note, actor_id)
    select v_q.tenant_id, v_q.enquiry_id, 'stage', 'won', 'Order created', auth.uid();
  end if;
  return v_id;
end;
$$;

-- ORD-03: status changes, each logged. Confirmation runs the credit check (CRED-02, ORD-05).
create function public.set_order_status(p_order uuid, p_status text, p_note text, p_credit_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_o public.sales_orders;
  v_credit jsonb;
  v_allowed text[];
begin
  select * into v_o from public.sales_orders where id = p_order for update;
  if v_o.id is null then
    raise exception 'order not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_o.tenant_id, case when v_o.status = 'draft' and p_status = 'confirmed' then 'orders.create' else 'orders.edit' end);
  v_allowed := case v_o.status
    when 'draft' then array['confirmed', 'cancelled']
    when 'confirmed' then array['in_progress', 'on_hold', 'cancelled']
    when 'in_progress' then array['on_hold', 'cancelled']
    when 'on_hold' then array['confirmed', 'in_progress', 'cancelled']
    when 'partially_dispatched' then array['on_hold']
    when 'dispatched' then array['completed']
    else array[]::text[] end;
  if not (p_status = any (v_allowed)) then
    raise exception 'cannot change an order from % to %', v_o.status, p_status using errcode = '22023';
  end if;
  if p_status = 'cancelled' and app.clean(p_note) is null then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  if p_status = 'confirmed' and v_o.status = 'draft' then
    if v_o.total_paise <= 0 then
      raise exception 'add at least one line' using errcode = '22023';
    end if;
    v_credit := public.credit_status(v_o.customer_id, v_o.total_paise);
    if ((v_credit ->> 'over_limit')::boolean or (v_credit ->> 'overdue_too_long')::boolean) and app.clean(p_credit_reason) is null then
      return jsonb_build_object('ok', false, 'credit', v_credit);
    end if;
    update public.sales_orders set confirmed_at = now(), credit_override = app.clean(p_credit_reason) where id = p_order;
  end if;
  update public.sales_orders set status = p_status where id = p_order;
  insert into public.order_events (tenant_id, order_id, from_status, to_status, note, actor_id)
  values (v_o.tenant_id, p_order, v_o.status, p_status,
    coalesce(app.clean(p_note), case when app.clean(p_credit_reason) is not null then 'Credit override: ' || btrim(p_credit_reason) end),
    auth.uid());
  return jsonb_build_object('ok', true);
end;
$$;

-- Settings → Numbering (PLAT-05).
create function public.update_sales_settings(p_tenant uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_permission(p_tenant, 'settings.manage');
  if exists (select 1 from jsonb_each_text(coalesce(p -> 'doc_prefixes', '{}'::jsonb)) e
             where e.key not in ('enquiry', 'quotation', 'order') or e.value !~ '^[A-Z0-9-]{1,8}$') then
    raise exception 'invalid prefix' using errcode = '22023';
  end if;
  update public.tenants set
    doc_prefixes = doc_prefixes || coalesce(p -> 'doc_prefixes', '{}'::jsonb),
    quote_validity_days = coalesce((p ->> 'quote_validity_days')::integer, quote_validity_days),
    default_quote_terms = case when p ? 'default_quote_terms' then app.clean(p ->> 'default_quote_terms') else default_quote_terms end,
    credit_overdue_days = coalesce((p ->> 'credit_overdue_days')::integer, credit_overdue_days)
  where id = p_tenant;
end;
$$;

-- ENQ-07: funnel by stage, owner and source for a period.
create function public.enquiry_funnel(p_tenant uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_permission(p_tenant, 'enquiries.view');
  return (
    with e as (
      select * from public.enquiries
      where tenant_id = p_tenant
        and (created_at at time zone (select timezone from public.tenants where id = p_tenant))::date between p_from and p_to)
    select jsonb_build_object(
      'total', (select count(*) from e),
      'won', (select count(*) from e where stage = 'won'),
      'lost', (select count(*) from e where stage = 'lost'),
      'open_value_paise', (select coalesce(sum(expected_value_paise), 0) from e where stage not in ('won', 'lost')),
      'by_stage', (select coalesce(jsonb_object_agg(stage, n), '{}'::jsonb) from (select stage, count(*) n from e group by stage) x),
      'by_source', (select coalesce(jsonb_agg(jsonb_build_object('source', source, 'total', n, 'won', w) order by n desc), '[]'::jsonb)
                    from (select source, count(*) n, count(*) filter (where stage = 'won') w from e group by source) x),
      'by_owner', (select coalesce(jsonb_agg(jsonb_build_object('owner_id', owner_id, 'total', n, 'won', w) order by n desc), '[]'::jsonb)
                   from (select owner_id, count(*) n, count(*) filter (where stage = 'won') w from e group by owner_id) x),
      'lost_reasons', (select coalesce(jsonb_agg(jsonb_build_object('reason', lost_reason, 'count', n) order by n desc), '[]'::jsonb)
                       from (select lost_reason, count(*) n from e where stage = 'lost' group by lost_reason) x)));
end;
$$;

-- Enquiry follow-ups due today → owner notification (extends the Phase 4 worker tick).
create function app.notify_enquiry_followups() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_count integer := 0;
  v_e record;
begin
  for v_e in
    select e.id, e.tenant_id, e.owner_id, coalesce(c.name, e.prospect_name) as who
    from public.enquiries e left join public.customers c on c.id = e.customer_id
    where e.owner_id is not null and e.stage not in ('won', 'lost', 'on_hold')
      and e.next_follow_up_on = app.tenant_today(e.tenant_id)
  loop
    perform app.notify(v_e.tenant_id, v_e.owner_id, 'enquiry_follow_up', jsonb_build_object('customer', v_e.who),
      '/sales/enquiries/' || v_e.id, 'enq_follow:' || v_e.id || ':' || app.tenant_today(v_e.tenant_id));
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

create or replace function public.worker_tick_sales(p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_worker(p_key);
  return jsonb_build_object('enquiry_followups', app.notify_enquiry_followups());
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on all functions in schema app from public;
grant execute on function app.is_member(uuid), app.member_role(uuid), app.has_permission(uuid, text),
  app.tenant_today(uuid), app.normalize_name(text) to authenticated;

revoke all on function
  public.save_item(uuid, uuid, jsonb), public.price_memory(uuid, uuid), public.credit_status(uuid, bigint),
  public.create_enquiry(uuid, jsonb), public.update_enquiry(uuid, jsonb), public.move_enquiry(uuid, text, text, text, date),
  public.log_enquiry_followup(uuid, text, text, date), public.assign_enquiry(uuid, uuid),
  public.save_quotation(uuid, uuid, jsonb), public.send_quotation(uuid), public.revise_quotation(uuid),
  public.duplicate_quotation(uuid), public.decide_quotation(uuid, boolean, text), public.create_quotation_link(uuid, text, integer),
  public.public_quotation(text, text), public.save_order(uuid, uuid, jsonb), public.convert_quotation_to_order(uuid, jsonb),
  public.set_order_status(uuid, text, text, text), public.update_sales_settings(uuid, jsonb), public.enquiry_funnel(uuid, date, date),
  public.worker_tick_sales(text)
from public;
grant execute on function
  public.save_item(uuid, uuid, jsonb), public.price_memory(uuid, uuid), public.credit_status(uuid, bigint),
  public.create_enquiry(uuid, jsonb), public.update_enquiry(uuid, jsonb), public.move_enquiry(uuid, text, text, text, date),
  public.log_enquiry_followup(uuid, text, text, date), public.assign_enquiry(uuid, uuid),
  public.save_quotation(uuid, uuid, jsonb), public.send_quotation(uuid), public.revise_quotation(uuid),
  public.duplicate_quotation(uuid), public.decide_quotation(uuid, boolean, text), public.create_quotation_link(uuid, text, integer),
  public.save_order(uuid, uuid, jsonb), public.convert_quotation_to_order(uuid, jsonb),
  public.set_order_status(uuid, text, text, text), public.update_sales_settings(uuid, jsonb), public.enquiry_funnel(uuid, date, date)
to authenticated;
grant execute on function public.public_quotation(text, text), public.worker_tick_sales(text) to anon, authenticated;
