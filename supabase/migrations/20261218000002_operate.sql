-- Leo Industrial OS — Phase 7 (R1.1 Operate): suppliers, purchasing, godowns & transfers, batches, job work
-- (PRD 9.8 CRM-02, 9.14 PUR-01…06, 9.12 INV-08/09, 9.13 JOB-01…05, 10.6)
--
-- All stock still flows through one posting function and the append-only ledger. Batches add a
-- third key (item, location, batch). Outflows without a chosen batch are allocated
-- first-expiry-first-out (FEFO), skipping expired batches. Transfers and job-work movements are
-- paired entries written in one transaction (INV-08).

-- ---------------------------------------------------------------------------
-- Settings and numbering
-- ---------------------------------------------------------------------------
alter table public.document_series drop constraint document_series_doc_type_check;
alter table public.document_series add constraint document_series_doc_type_check
  check (doc_type in ('enquiry', 'quotation', 'order', 'dispatch', 'purchase', 'grn', 'challan'));
update public.tenants set doc_prefixes = '{"purchase": "PO", "grn": "GRN", "challan": "JW"}'::jsonb || doc_prefixes;
alter table public.tenants alter column doc_prefixes set default
  '{"enquiry": "EN", "quotation": "QT", "order": "SO", "dispatch": "DC", "purchase": "PO", "grn": "GRN", "challan": "JW"}'::jsonb;
-- JOB-04: warn this many days after goods leave for a job worker (1 year for inputs under GST;
-- to be validated by a CA, PRD D-07).
alter table public.tenants add column jobwork_return_days integer not null default 365 check (jobwork_return_days between 30 and 1100);

-- ---------------------------------------------------------------------------
-- Suppliers (CRM-02, JOB-01)
-- ---------------------------------------------------------------------------
create table public.suppliers (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id) on delete cascade,
  name               text not null check (char_length(btrim(name)) between 2 and 200),
  code               text check (code is null or char_length(code) <= 40),
  gstin              text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  state_code         text check (state_code is null or state_code ~ '^[0-9]{2}$'),
  address            text check (address is null or char_length(address) <= 500),
  city               text check (city is null or char_length(city) <= 80),
  contact_name       text check (contact_name is null or char_length(contact_name) <= 120),
  phone              text check (phone is null or phone ~ '^[0-9]{10,15}$'),
  email              text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  payment_terms_days integer not null default 30 check (payment_terms_days between 0 and 365),
  is_job_worker      boolean not null default false,
  notes              text check (notes is null or char_length(notes) <= 2000),
  tally_guid         text,
  archived_at        timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create unique index suppliers_code_key on public.suppliers (tenant_id, lower(code)) where code is not null;
create index suppliers_tenant_name on public.suppliers (tenant_id, name);

-- ---------------------------------------------------------------------------
-- Locations, batches, ledger extensions
-- ---------------------------------------------------------------------------
alter table public.locations add column supplier_id uuid references public.suppliers (id);
create unique index locations_job_worker on public.locations (supplier_id) where supplier_id is not null;
create unique index locations_name_key on public.locations (tenant_id, lower(name)) where archived_at is null;

alter table public.items add column batch_tracked boolean not null default false;

create table public.batches (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  item_id     uuid not null references public.items (id) on delete cascade,
  batch_no    text not null check (char_length(btrim(batch_no)) between 1 and 40),
  mfg_date    date,
  expiry_date date,
  created_at  timestamptz not null default now(),
  check (expiry_date is null or mfg_date is null or expiry_date >= mfg_date)
);
create unique index batches_key on public.batches (item_id, lower(batch_no));

alter table public.stock_movements add column batch_id uuid references public.batches (id);
alter table public.stock_movements drop constraint stock_movements_movement_type_check;
alter table public.stock_movements add constraint stock_movements_movement_type_check check (movement_type in (
  'opening', 'receipt', 'issue', 'adjustment', 'dispatch', 'dispatch_reversal', 'transfer_out', 'transfer_in',
  'purchase_receipt', 'jobwork_out', 'jobwork_in', 'jobwork_consumed', 'jobwork_scrap'));
alter table public.stock_movements drop constraint stock_movements_reference_type_check;
alter table public.stock_movements add constraint stock_movements_reference_type_check check (reference_type is null or reference_type in (
  'dispatch', 'manual', 'order', 'transfer', 'grn', 'challan', 'jobwork_return'));
create index stock_movements_batch on public.stock_movements (batch_id) where batch_id is not null;

-- Stock per item, location and batch.
create or replace view public.stock_levels with (security_invoker = true) as
select m.tenant_id, m.item_id, m.location_id, sum(m.qty_base)::numeric(18, 3) as on_hand
from public.stock_movements m group by m.tenant_id, m.item_id, m.location_id;

create view public.batch_stock with (security_invoker = true) as
select m.tenant_id, m.item_id, m.location_id, l.name as location_name, l.kind as location_kind, m.batch_id,
  b.batch_no, b.mfg_date, b.expiry_date, sum(m.qty_base)::numeric(18, 3) as on_hand,
  (b.expiry_date is not null and b.expiry_date < app.tenant_today(m.tenant_id)) as is_expired
from public.stock_movements m
join public.locations l on l.id = m.location_id
left join public.batches b on b.id = m.batch_id
group by m.tenant_id, m.item_id, m.location_id, l.name, l.kind, m.batch_id, b.batch_no, b.mfg_date, b.expiry_date
having sum(m.qty_base) <> 0;

-- On hand now means in our godowns; stock lying with job workers is shown separately.
create or replace view public.item_stock with (security_invoker = true) as
select i.id as item_id, i.tenant_id, i.name, i.sku, i.unit, i.category, i.min_stock, i.archived_at,
  coalesce(s.on_hand, 0)::numeric(18, 3) as on_hand,
  coalesce(o.pending, 0)::numeric(18, 3) as on_order,
  (i.min_stock is not null and coalesce(s.on_hand, 0) < i.min_stock) as is_low,
  s.last_movement_at,
  coalesce(s.at_job_workers, 0)::numeric(18, 3) as at_job_workers,
  i.batch_tracked
from public.items i
left join lateral (
  select sum(m.qty_base) filter (where l.kind <> 'job_worker') as on_hand,
         sum(m.qty_base) filter (where l.kind = 'job_worker') as at_job_workers,
         max(m.occurred_at) as last_movement_at
  from public.stock_movements m join public.locations l on l.id = m.location_id where m.item_id = i.id) s on true
left join lateral (select sum(greatest(l.qty - l.dispatched_qty, 0)) as pending
                   from public.sales_order_lines l join public.sales_orders o on o.id = l.order_id
                   where l.item_id = i.id and l.unit = i.unit
                     and o.status in ('confirmed', 'in_progress', 'partially_dispatched')) o on true;

-- ---------------------------------------------------------------------------
-- Purchasing (PUR-01…06)
-- ---------------------------------------------------------------------------
create table public.purchase_orders (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references public.tenants (id) on delete cascade,
  number               text not null,
  supplier_id          uuid not null references public.suppliers (id),
  status               text not null default 'draft'
                       check (status in ('draft', 'approved', 'sent', 'partially_received', 'received', 'closed', 'cancelled')),
  order_date           date not null,
  expected_date        date,
  terms                text check (terms is null or char_length(terms) <= 2000),
  notes                text check (notes is null or char_length(notes) <= 2000),
  interstate           boolean not null default false,
  subtotal_paise       bigint not null default 0,
  discount_paise       bigint not null default 0,
  taxable_paise        bigint not null default 0,
  cgst_paise           bigint not null default 0,
  sgst_paise           bigint not null default 0,
  igst_paise           bigint not null default 0,
  total_paise          bigint not null default 0,
  approved_by          uuid references auth.users (id) on delete set null,
  approved_at          timestamptz,
  created_by           uuid references auth.users (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create unique index purchase_orders_number_key on public.purchase_orders (tenant_id, number);
create index purchase_orders_supplier on public.purchase_orders (supplier_id, created_at desc);

create table public.purchase_order_lines (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id) on delete cascade,
  po_id          uuid not null references public.purchase_orders (id) on delete cascade,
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
  received_qty   numeric(18, 3) not null default 0 check (received_qty >= 0)
);
create index purchase_order_lines_po on public.purchase_order_lines (po_id, position);

create table public.po_events (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  po_id       uuid not null references public.purchase_orders (id) on delete cascade,
  from_status text,
  to_status   text not null,
  note        text check (note is null or char_length(note) <= 1000),
  actor_id    uuid references auth.users (id) on delete set null,
  occurred_at timestamptz not null default now()
);
create trigger po_events_immutable before update or delete on public.po_events for each row execute function app.reject_mutation();

create table public.goods_receipts (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references public.tenants (id) on delete cascade,
  po_id                uuid not null references public.purchase_orders (id),
  number               text not null,
  received_on          date not null,
  location_id          uuid not null references public.locations (id),
  supplier_invoice_ref text check (supplier_invoice_ref is null or char_length(supplier_invoice_ref) <= 60),
  notes                text check (notes is null or char_length(notes) <= 1000),
  override_reason      text check (override_reason is null or char_length(override_reason) <= 500),
  created_by           uuid references auth.users (id) on delete set null,
  created_at           timestamptz not null default now()
);
create unique index goods_receipts_number_key on public.goods_receipts (tenant_id, number);
create index goods_receipts_po on public.goods_receipts (po_id);

create table public.goods_receipt_lines (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants (id) on delete cascade,
  grn_id     uuid not null references public.goods_receipts (id) on delete cascade,
  po_line_id uuid not null references public.purchase_order_lines (id),
  qty        numeric(18, 3) not null check (qty > 0),
  batch_id   uuid references public.batches (id)
);
create trigger goods_receipt_lines_immutable before update or delete on public.goods_receipt_lines for each row execute function app.reject_mutation();

-- ---------------------------------------------------------------------------
-- Job work (JOB-01…05)
-- ---------------------------------------------------------------------------
create table public.job_work_challans (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id) on delete cascade,
  number             text not null,
  supplier_id        uuid not null references public.suppliers (id),
  process            text not null check (char_length(btrim(process)) between 2 and 200),
  sent_on            date not null,
  expected_return_on date,
  from_location_id   uuid not null references public.locations (id),
  status             text not null default 'open' check (status in ('open', 'partially_returned', 'closed', 'cancelled')),
  charges_ref        text check (charges_ref is null or char_length(charges_ref) <= 200),
  notes              text check (notes is null or char_length(notes) <= 1000),
  vehicle_no         text check (vehicle_no is null or char_length(vehicle_no) <= 20),
  created_by         uuid references auth.users (id) on delete set null,
  created_at         timestamptz not null default now()
);
create unique index job_work_challans_number_key on public.job_work_challans (tenant_id, number);

create table public.job_work_lines (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id) on delete cascade,
  challan_id   uuid not null references public.job_work_challans (id) on delete cascade,
  position     integer not null,
  item_id      uuid not null references public.items (id),
  qty_sent     numeric(18, 3) not null check (qty_sent > 0),
  unit         text not null,
  qty_base     numeric(18, 3) not null check (qty_base > 0),
  settled_base numeric(18, 3) not null default 0 check (settled_base >= 0),
  scrap_base   numeric(18, 3) not null default 0 check (scrap_base >= 0),
  check (settled_base + scrap_base <= qty_base)
);

create table public.job_work_returns (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id) on delete cascade,
  challan_id      uuid not null references public.job_work_challans (id),
  line_id         uuid not null references public.job_work_lines (id),
  received_on     date not null,
  consumed_base   numeric(18, 3) not null default 0 check (consumed_base >= 0),
  scrap_base      numeric(18, 3) not null default 0 check (scrap_base >= 0),
  output_item_id  uuid references public.items (id),
  output_qty      numeric(18, 3) check (output_qty is null or output_qty > 0),
  output_unit     text,
  output_batch_id uuid references public.batches (id),
  to_location_id  uuid references public.locations (id),
  notes           text check (notes is null or char_length(notes) <= 1000),
  created_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now()
);
create trigger job_work_returns_immutable before update or delete on public.job_work_returns for each row execute function app.reject_mutation();

-- JOB-04: what is still with job workers, with ageing and the statutory return deadline.
create view public.job_work_pending with (security_invoker = true) as
select c.tenant_id, c.id as challan_id, c.number, c.supplier_id, s.name as supplier_name, c.process, c.sent_on,
  c.expected_return_on, l.id as line_id, l.item_id, i.name as item_name, i.unit as base_unit,
  (l.qty_base - l.settled_base - l.scrap_base)::numeric(18, 3) as pending_base,
  app.tenant_today(c.tenant_id) - c.sent_on as days_out,
  c.sent_on + t.jobwork_return_days as return_deadline,
  (c.expected_return_on is not null and c.expected_return_on < app.tenant_today(c.tenant_id)) as is_overdue,
  (c.sent_on + t.jobwork_return_days - app.tenant_today(c.tenant_id) <= 30) as deadline_near
from public.job_work_challans c
join public.job_work_lines l on l.challan_id = c.id
join public.items i on i.id = l.item_id
join public.suppliers s on s.id = c.supplier_id
join public.tenants t on t.id = c.tenant_id
where c.status in ('open', 'partially_returned') and l.qty_base - l.settled_base - l.scrap_base > 0;

-- PUR-04: open purchase orders past their expected date.
create view public.purchase_order_status with (security_invoker = true) as
select p.*, (p.status in ('approved', 'sent', 'partially_received') and p.expected_date is not null
             and p.expected_date < app.tenant_today(p.tenant_id)) as is_overdue
from public.purchase_orders p;

-- Shareable PO link (PUR-06).
alter table public.share_links drop constraint share_links_kind_check;
alter table public.share_links add constraint share_links_kind_check check (kind in ('statement', 'quotation', 'order', 'purchase_order'));
alter table public.share_links add column po_id uuid references public.purchase_orders (id) on delete cascade;
alter table public.share_links alter column customer_id drop not null;
alter table public.share_links add constraint share_links_po_check check (kind <> 'purchase_order' or po_id is not null);

-- ---------------------------------------------------------------------------
-- Triggers, RLS, grants
-- ---------------------------------------------------------------------------
create trigger suppliers_updated_at before update on public.suppliers for each row execute function app.set_updated_at();
create trigger purchase_orders_updated_at before update on public.purchase_orders for each row execute function app.set_updated_at();
create trigger suppliers_audit after insert or update on public.suppliers for each row execute function app.audit_row();
create trigger purchase_orders_audit after insert or update on public.purchase_orders for each row execute function app.audit_row();
create trigger goods_receipts_audit after insert on public.goods_receipts for each row execute function app.audit_row();
create trigger job_work_challans_audit after insert or update on public.job_work_challans for each row execute function app.audit_row();
create trigger locations_audit after insert or update on public.locations for each row execute function app.audit_row();

alter table public.suppliers            enable row level security;
alter table public.batches              enable row level security;
alter table public.purchase_orders      enable row level security;
alter table public.purchase_order_lines enable row level security;
alter table public.po_events            enable row level security;
alter table public.goods_receipts       enable row level security;
alter table public.goods_receipt_lines  enable row level security;
alter table public.job_work_challans    enable row level security;
alter table public.job_work_lines       enable row level security;
alter table public.job_work_returns     enable row level security;

create policy suppliers_select on public.suppliers for select to authenticated
  using (app.has_permission(tenant_id, 'purchasing.view') or app.has_permission(tenant_id, 'inventory.view'));
create policy batches_select on public.batches for select to authenticated using (app.is_member(tenant_id));
create policy purchase_orders_select on public.purchase_orders for select to authenticated
  using (app.has_permission(tenant_id, 'purchasing.view') or app.has_permission(tenant_id, 'inventory.move'));
create policy purchase_order_lines_select on public.purchase_order_lines for select to authenticated
  using (app.has_permission(tenant_id, 'purchasing.view') or app.has_permission(tenant_id, 'inventory.move'));
create policy po_events_select on public.po_events for select to authenticated using (app.has_permission(tenant_id, 'purchasing.view'));
create policy goods_receipts_select on public.goods_receipts for select to authenticated
  using (app.has_permission(tenant_id, 'purchasing.view') or app.has_permission(tenant_id, 'inventory.view'));
create policy goods_receipt_lines_select on public.goods_receipt_lines for select to authenticated
  using (app.has_permission(tenant_id, 'purchasing.view') or app.has_permission(tenant_id, 'inventory.view'));
create policy job_work_challans_select on public.job_work_challans for select to authenticated using (app.has_permission(tenant_id, 'inventory.view'));
create policy job_work_lines_select on public.job_work_lines for select to authenticated using (app.has_permission(tenant_id, 'inventory.view'));
create policy job_work_returns_select on public.job_work_returns for select to authenticated using (app.has_permission(tenant_id, 'inventory.view'));

revoke all on public.suppliers, public.batches, public.purchase_orders, public.purchase_order_lines, public.po_events,
  public.goods_receipts, public.goods_receipt_lines, public.job_work_challans, public.job_work_lines, public.job_work_returns,
  public.batch_stock, public.job_work_pending, public.purchase_order_status from anon, authenticated;
grant select on public.suppliers, public.batches, public.purchase_orders, public.purchase_order_lines, public.po_events,
  public.goods_receipts, public.goods_receipt_lines, public.job_work_challans, public.job_work_lines, public.job_work_returns,
  public.batch_stock, public.job_work_pending, public.purchase_order_status to authenticated;

-- ---------------------------------------------------------------------------
-- Stock posting with batches and FEFO
-- ---------------------------------------------------------------------------
create function app.ensure_batch(p_tenant uuid, p_item uuid, p_batch_no text, p_mfg date, p_expiry date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if app.clean(p_batch_no) is null then
    raise exception 'batch number required for %', (select name from public.items where id = p_item) using errcode = '22023';
  end if;
  select id into v_id from public.batches where item_id = p_item and lower(batch_no) = lower(btrim(p_batch_no));
  if v_id is null then
    insert into public.batches (tenant_id, item_id, batch_no, mfg_date, expiry_date)
    values (p_tenant, p_item, btrim(p_batch_no), p_mfg, p_expiry) returning id into v_id;
  end if;
  return v_id;
end;
$$;

-- FEFO allocation of an outflow across batches at one location; expired batches are skipped (INV-09).
create function app.fefo_allocate(p_item uuid, p_location uuid, p_qty_base numeric)
returns table (batch_id uuid, qty_base numeric)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_left numeric := p_qty_base;
  v_row record;
begin
  for v_row in
    select m.batch_id as id, sum(m.qty_base) as available
    from public.stock_movements m join public.batches b on b.id = m.batch_id
    where m.item_id = p_item and m.location_id = p_location
      and (b.expiry_date is null or b.expiry_date >= app.tenant_today(b.tenant_id))
    group by m.batch_id, b.expiry_date, b.mfg_date, b.created_at
    having sum(m.qty_base) > 0
    order by b.expiry_date nulls last, b.mfg_date nulls last, b.created_at
  loop
    exit when v_left <= 0;
    batch_id := v_row.id;
    qty_base := least(v_left, v_row.available);
    v_left := v_left - qty_base;
    return next;
  end loop;
  if v_left > 0 then
    raise exception 'insufficient stock for %: % % short in unexpired batches',
      (select name from public.items where id = p_item), v_left, (select unit from public.items where id = p_item) using errcode = '22023';
  end if;
end;
$$;

-- The single posting path, now batch-aware. Returns the last row written (an FEFO outflow may write several).
create function app.post_movement(p_tenant uuid, p_item uuid, p_location uuid, p_type text, p_qty_entered numeric,
  p_unit text, p_sign integer, p_reason text, p_ref_type text, p_ref_id uuid, p_actor uuid, p_batch uuid)
returns public.stock_movements
language plpgsql security definer set search_path = '' as $$
declare
  v_item public.items;
  v_factor numeric;
  v_total numeric;
  v_delta numeric;
  v_balance numeric;
  v_batch_balance numeric;
  v_row public.stock_movements;
  v_alloc record;
begin
  select * into v_item from public.items where id = p_item and tenant_id = p_tenant for update;
  if v_item.id is null then
    raise exception 'unknown item' using errcode = '22023';
  end if;
  if p_qty_entered is null or p_qty_entered <= 0 then
    raise exception 'quantity must be positive' using errcode = '22023';
  end if;
  if not exists (select 1 from public.locations where id = p_location and tenant_id = p_tenant) then
    raise exception 'unknown location' using errcode = '22023';
  end if;
  v_factor := app.unit_factor(p_item, p_unit);
  v_total := round(p_qty_entered * v_factor, 3);

  if v_item.batch_tracked and p_batch is null then
    if p_sign > 0 then
      raise exception 'batch number required for %', v_item.name using errcode = '22023';
    end if;
    -- FEFO: one ledger row per batch drawn from. Quantities entered are recorded in base units.
    for v_alloc in select * from app.fefo_allocate(p_item, p_location, v_total) loop
      v_row := app.post_movement(p_tenant, p_item, p_location, p_type, v_alloc.qty_base, v_item.unit, p_sign, p_reason,
        p_ref_type, p_ref_id, p_actor, v_alloc.batch_id);
    end loop;
    return v_row;
  end if;
  if p_batch is not null and not exists (select 1 from public.batches where id = p_batch and item_id = p_item) then
    raise exception 'batch does not belong to this item' using errcode = '22023';
  end if;

  v_delta := v_total * p_sign;
  select coalesce(sum(qty_base), 0) into v_balance from public.stock_movements where item_id = p_item and location_id = p_location;
  v_balance := v_balance + v_delta;
  if p_batch is not null then
    select coalesce(sum(qty_base), 0) + v_delta into v_batch_balance from public.stock_movements
    where item_id = p_item and location_id = p_location and batch_id = p_batch;
  end if;
  if (v_balance < 0 or coalesce(v_batch_balance, 0) < 0) and not (select allow_negative_stock from public.tenants where id = p_tenant) then
    raise exception 'insufficient stock for %: % % short', v_item.name, -least(v_balance, coalesce(v_batch_balance, 0)), v_item.unit using errcode = '22023';
  end if;
  insert into public.stock_movements (tenant_id, item_id, location_id, movement_type, qty_base, unit_entered, qty_entered,
    factor, balance_after, reason, reference_type, reference_id, actor_id, channel, batch_id)
  values (p_tenant, p_item, p_location, p_type, v_delta, coalesce(app.clean(p_unit), v_item.unit), p_qty_entered, v_factor,
    v_balance, app.clean(p_reason), p_ref_type, p_ref_id, p_actor, coalesce(nullif(current_setting('app.channel', true), ''), 'web'), p_batch)
  returning * into v_row;

  -- INV-06 low-stock alert, judged on godown stock (stock at job workers does not count).
  if v_item.min_stock is not null and p_sign < 0 and (select kind from public.locations where id = p_location) <> 'job_worker' then
    select coalesce(sum(m.qty_base), 0) into v_balance from public.stock_movements m join public.locations l on l.id = m.location_id
    where m.item_id = p_item and l.kind <> 'job_worker';
    if v_balance < v_item.min_stock and v_balance - v_delta >= v_item.min_stock then
      perform app.notify(p_tenant, m.user_id, 'low_stock', jsonb_build_object('item', v_item.name, 'on_hand', v_balance, 'unit', v_item.unit),
        '/inventory/' || v_item.id, 'low:' || v_item.id || ':' || app.tenant_today(p_tenant))
      from public.memberships m
      where m.tenant_id = p_tenant and m.status = 'active' and app.user_has_permission(m.user_id, p_tenant, 'inventory.move');
    end if;
  end if;
  return v_row;
end;
$$;

-- The Phase 6 signature now delegates (dispatch and manual entries without a batch).
create or replace function app.post_movement(p_tenant uuid, p_item uuid, p_location uuid, p_type text, p_qty_entered numeric,
  p_unit text, p_sign integer, p_reason text, p_ref_type text, p_ref_id uuid, p_actor uuid) returns public.stock_movements
language sql security definer set search_path = '' as $$
  select app.post_movement(p_tenant, p_item, p_location, p_type, p_qty_entered, p_unit, p_sign, p_reason, p_ref_type, p_ref_id, p_actor, null::uuid)
$$;

create function app.tenant_location(p_tenant uuid, p_location uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_location is null then
    return app.default_location(p_tenant);
  end if;
  if not exists (select 1 from public.locations where id = p_location and tenant_id = p_tenant and archived_at is null and kind = 'godown') then
    raise exception 'unknown location' using errcode = '22023';
  end if;
  return p_location;
end;
$$;

-- Manual entries now take a godown and a batch (existing id, or a new batch number with dates).
-- p: {item_id, type, direction, qty, unit, reason, location_id, batch_id, batch_no, mfg_date, expiry_date}
create or replace function public.record_stock_movement(p_tenant uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_type text := p ->> 'type';
  v_sign integer;
  v_batch uuid := (app.clean(p ->> 'batch_id'))::uuid;
  v_row public.stock_movements;
begin
  perform app.require_permission(p_tenant, 'inventory.move');
  if v_type not in ('opening', 'receipt', 'issue', 'adjustment') then
    raise exception 'invalid movement type' using errcode = '22023';
  end if;
  v_sign := case when v_type in ('opening', 'receipt') then 1 when v_type = 'issue' then -1 when p ->> 'direction' = 'out' then -1 else 1 end;
  if v_type in ('issue', 'adjustment') and app.clean(p ->> 'reason') is null then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  if v_batch is null and app.clean(p ->> 'batch_no') is not null then
    v_batch := app.ensure_batch(p_tenant, (p ->> 'item_id')::uuid, p ->> 'batch_no', (p ->> 'mfg_date')::date, (p ->> 'expiry_date')::date);
  end if;
  v_row := app.post_movement(p_tenant, (p ->> 'item_id')::uuid, app.tenant_location(p_tenant, (app.clean(p ->> 'location_id'))::uuid),
    v_type, (p ->> 'qty')::numeric, p ->> 'unit', v_sign, p ->> 'reason', 'manual', null, auth.uid(), v_batch);
  return v_row.id;
end;
$$;

-- A paired movement (out of one location, into another) for the given batch, or FEFO across batches.
create function app.post_pair(p_tenant uuid, p_item uuid, p_from uuid, p_to uuid, p_out_type text, p_in_type text,
  p_qty_base numeric, p_reason text, p_ref_type text, p_ref_id uuid, p_batch uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_alloc record;
begin
  if p_batch is null and (select batch_tracked from public.items where id = p_item) then
    for v_alloc in select * from app.fefo_allocate(p_item, p_from, p_qty_base) loop
      perform app.post_movement(p_tenant, p_item, p_from, p_out_type, v_alloc.qty_base, null, -1, p_reason, p_ref_type, p_ref_id, auth.uid(), v_alloc.batch_id);
      perform app.post_movement(p_tenant, p_item, p_to, p_in_type, v_alloc.qty_base, null, 1, p_reason, p_ref_type, p_ref_id, auth.uid(), v_alloc.batch_id);
    end loop;
  else
    perform app.post_movement(p_tenant, p_item, p_from, p_out_type, p_qty_base, null, -1, p_reason, p_ref_type, p_ref_id, auth.uid(), p_batch);
    perform app.post_movement(p_tenant, p_item, p_to, p_in_type, p_qty_base, null, 1, p_reason, p_ref_type, p_ref_id, auth.uid(), p_batch);
  end if;
end;
$$;

-- INV-08: a transfer is a pair of ledger entries in one transaction, batch for batch.
create function public.transfer_stock(p_tenant uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := gen_random_uuid();
  v_item uuid := (p ->> 'item_id')::uuid;
  v_from uuid := app.tenant_location(p_tenant, (p ->> 'from_location_id')::uuid);
  v_to uuid := app.tenant_location(p_tenant, (p ->> 'to_location_id')::uuid);
  v_batch uuid := (app.clean(p ->> 'batch_id'))::uuid;
  v_total numeric;
begin
  perform app.require_permission(p_tenant, 'inventory.move');
  if v_from = v_to then
    raise exception 'choose two different godowns' using errcode = '22023';
  end if;
  perform 1 from public.items where id = v_item and tenant_id = p_tenant for update;
  v_total := round((p ->> 'qty')::numeric * app.unit_factor(v_item, p ->> 'unit'), 3);
  perform app.post_pair(p_tenant, v_item, v_from, v_to, 'transfer_out', 'transfer_in', v_total, p ->> 'reason', 'transfer', v_id, v_batch);
  return v_id;
end;
$$;

create function public.save_location(p_tenant uuid, p_location uuid, p_name text, p_default boolean, p_archived boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_location;
begin
  perform app.require_permission(p_tenant, 'settings.manage');
  perform app.default_location(p_tenant);
  if v_id is null then
    insert into public.locations (tenant_id, name) values (p_tenant, btrim(p_name)) returning id into v_id;
  else
    if coalesce(p_archived, false) and exists (
      select 1 from public.stock_movements where location_id = v_id group by location_id having sum(qty_base) <> 0) then
      raise exception 'move the stock out before archiving this godown' using errcode = '22023';
    end if;
    update public.locations set name = btrim(p_name), archived_at = case when p_archived then now() end
    where id = v_id and tenant_id = p_tenant and kind = 'godown';
  end if;
  if coalesce(p_default, false) then
    update public.locations set is_default = false where tenant_id = p_tenant and is_default and id <> v_id;
    update public.locations set is_default = true where id = v_id;
  end if;
  return v_id;
end;
$$;

-- Items: batch tracking can be switched only before any stock is posted.
create function public.set_item_batch_tracking(p_item uuid, p_tracked boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
begin
  select tenant_id into v_tenant from public.items where id = p_item;
  if v_tenant is null then
    raise exception 'item not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_tenant, 'inventory.move');
  if exists (select 1 from public.stock_movements where item_id = p_item) then
    raise exception 'batch tracking can only change before stock is posted' using errcode = '22023';
  end if;
  update public.items set batch_tracked = p_tracked where id = p_item;
end;
$$;

-- Dispatch now takes a godown and optional batches per line (FEFO otherwise).
create or replace function public.record_dispatch(p_order uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_o public.sales_orders;
  v_id uuid;
  v_line jsonb;
  v_ol public.sales_order_lines;
  v_qty numeric;
  v_over boolean := false;
  v_number text;
  v_summary text := '';
  v_location uuid;
begin
  select * into v_o from public.sales_orders where id = p_order for update;
  if v_o.id is null then
    raise exception 'order not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_o.tenant_id, 'orders.edit');
  if v_o.status not in ('confirmed', 'in_progress', 'partially_dispatched') then
    raise exception 'only a confirmed order can be dispatched' using errcode = '22023';
  end if;
  if p -> 'lines' is null or jsonb_array_length(p -> 'lines') = 0 then
    raise exception 'add at least one line' using errcode = '22023';
  end if;
  v_location := app.tenant_location(v_o.tenant_id, (app.clean(p ->> 'location_id'))::uuid);
  v_number := app.next_doc_number(v_o.tenant_id, 'dispatch', coalesce((p ->> 'dispatch_date')::date, app.tenant_today(v_o.tenant_id)));
  insert into public.dispatches (tenant_id, order_id, number, dispatch_date, transporter, lr_number, vehicle_no, eway_bill_no,
    invoice_ref, notes, override_reason, created_by)
  values (v_o.tenant_id, p_order, v_number, coalesce((p ->> 'dispatch_date')::date, app.tenant_today(v_o.tenant_id)),
    app.clean(p ->> 'transporter'), app.clean(p ->> 'lr_number'), upper(app.clean(p ->> 'vehicle_no')),
    app.clean(p ->> 'eway_bill_no'), app.clean(p ->> 'invoice_ref'), app.clean(p ->> 'notes'), app.clean(p ->> 'override_reason'),
    auth.uid())
  returning id into v_id;

  for v_line in select * from jsonb_array_elements(p -> 'lines') loop
    v_qty := (v_line ->> 'qty')::numeric;
    if v_qty is null or v_qty = 0 then
      continue;
    end if;
    select * into v_ol from public.sales_order_lines where id = (v_line ->> 'order_line_id')::uuid and order_id = p_order for update;
    if v_ol.id is null or v_qty < 0 then
      raise exception 'invalid line' using errcode = '22023';
    end if;
    if v_ol.dispatched_qty + v_qty > v_ol.qty then
      v_over := true;
    end if;
    insert into public.dispatch_lines (tenant_id, dispatch_id, order_line_id, qty) values (v_o.tenant_id, v_id, v_ol.id, v_qty);
    update public.sales_order_lines set dispatched_qty = dispatched_qty + v_qty where id = v_ol.id;
    if v_ol.item_id is not null then
      perform app.post_movement(v_o.tenant_id, v_ol.item_id, v_location, 'dispatch', v_qty, v_ol.unit, -1,
        'Dispatch ' || v_number, 'dispatch', v_id, auth.uid(), (app.clean(v_line ->> 'batch_id'))::uuid);
    end if;
    v_summary := v_summary || case when v_summary = '' then '' else ', ' end || left(v_ol.description, 40) || ' ' || v_qty || ' ' || v_ol.unit;
  end loop;
  if not exists (select 1 from public.dispatch_lines where dispatch_id = v_id) then
    raise exception 'add at least one line' using errcode = '22023';
  end if;
  if v_over and (app.clean(p ->> 'override_reason') is null or not app.has_permission(v_o.tenant_id, 'orders.create')) then
    raise exception 'dispatch exceeds the ordered quantity' using errcode = '22023';
  end if;
  perform app.recompute_order_status(p_order, auth.uid(), 'Dispatch ' || v_number);
  if (select dispatch_notifications from public.customers where id = v_o.customer_id) then
    perform app.queue_customer_message(v_o.customer_id, null, 'dispatch', 'dispatch_update', null,
      jsonb_build_object('customer_name', c.name, 'company', t.name, 'order_id', v_o.id, 'order_number', v_o.number,
        'dispatch_number', v_number, 'items', left(v_summary, 300), 'transporter', app.clean(p ->> 'transporter'),
        'lr_number', app.clean(p ->> 'lr_number'), 'vehicle_no', upper(app.clean(p ->> 'vehicle_no'))),
      null, 'dispatch:' || v_id, auth.uid())
    from public.customers c, public.tenants t where c.id = v_o.customer_id and t.id = v_o.tenant_id;
  end if;
  return v_id;
end;
$$;

-- Reversal mirrors the exact ledger rows of the dispatch (same godown and batches).
create or replace function public.reverse_dispatch(p_dispatch uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_d public.dispatches;
  v_l record;
  v_m record;
begin
  select * into v_d from public.dispatches where id = p_dispatch for update;
  if v_d.id is null then
    raise exception 'dispatch not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_d.tenant_id, 'orders.create');
  if v_d.reversed_at is not null then
    return;
  end if;
  if app.clean(p_reason) is null then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  for v_l in select dl.qty, dl.order_line_id from public.dispatch_lines dl where dl.dispatch_id = p_dispatch loop
    update public.sales_order_lines set dispatched_qty = greatest(dispatched_qty - v_l.qty, 0) where id = v_l.order_line_id;
  end loop;
  for v_m in select item_id, location_id, batch_id, -qty_base as qty from public.stock_movements
             where reference_type = 'dispatch' and reference_id = p_dispatch and movement_type = 'dispatch' loop
    perform app.post_movement(v_d.tenant_id, v_m.item_id, v_m.location_id, 'dispatch_reversal', v_m.qty, null, 1,
      'Reversed ' || v_d.number || ': ' || btrim(p_reason), 'dispatch', p_dispatch, auth.uid(), v_m.batch_id);
  end loop;
  update public.dispatches set reversed_at = now(), reverse_reason = btrim(p_reason) where id = p_dispatch;
  perform app.recompute_order_status(v_d.order_id, auth.uid(), 'Reversed ' || v_d.number);
end;
$$;

-- ---------------------------------------------------------------------------
-- Suppliers API
-- ---------------------------------------------------------------------------
create function public.save_supplier(p_tenant uuid, p_supplier uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_supplier;
  v_gstin text := upper(app.clean(p ->> 'gstin'));
begin
  if not (app.has_permission(p_tenant, 'purchasing.create') or app.has_permission(p_tenant, 'inventory.move')) then
    raise exception 'permission denied: suppliers' using errcode = '42501';
  end if;
  if v_id is null then
    insert into public.suppliers (tenant_id, name, code, gstin, state_code, address, city, contact_name, phone, email,
      payment_terms_days, is_job_worker, notes)
    values (p_tenant, app.clean(p ->> 'name'), app.clean(p ->> 'code'), v_gstin, left(v_gstin, 2), app.clean(p ->> 'address'),
      app.clean(p ->> 'city'), app.clean(p ->> 'contact_name'), app.clean(p ->> 'phone'), lower(app.clean(p ->> 'email')),
      coalesce((p ->> 'payment_terms_days')::int, 30), coalesce((p ->> 'is_job_worker')::boolean, false), app.clean(p ->> 'notes'))
    returning id into v_id;
  else
    update public.suppliers set name = app.clean(p ->> 'name'), code = app.clean(p ->> 'code'), gstin = v_gstin,
      state_code = left(v_gstin, 2), address = app.clean(p ->> 'address'), city = app.clean(p ->> 'city'),
      contact_name = app.clean(p ->> 'contact_name'), phone = app.clean(p ->> 'phone'), email = lower(app.clean(p ->> 'email')),
      payment_terms_days = coalesce((p ->> 'payment_terms_days')::int, payment_terms_days),
      is_job_worker = coalesce((p ->> 'is_job_worker')::boolean, is_job_worker), notes = app.clean(p ->> 'notes'),
      archived_at = case when (p ->> 'archived')::boolean then coalesce(archived_at, now()) end
    where id = v_id and tenant_id = p_tenant;
    if not found then
      raise exception 'supplier not found' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Purchasing API
-- ---------------------------------------------------------------------------
create function app.write_po_lines(p_po public.purchase_orders, p_lines jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_priced jsonb := app.priced_lines(p_po.tenant_id, p_lines);
  v_t record;
  v_line jsonb;
begin
  delete from public.purchase_order_lines where po_id = p_po.id;
  for v_line in select * from jsonb_array_elements(v_priced) loop
    insert into public.purchase_order_lines (tenant_id, po_id, position, item_id, description, hsn, qty, unit, rate_paise,
      discount_pct, gst_rate, gross_paise, taxable_paise, tax_paise)
    values (p_po.tenant_id, p_po.id, (v_line ->> 'position')::int, (v_line ->> 'item_id')::uuid, v_line ->> 'description',
      v_line ->> 'hsn', (v_line ->> 'qty')::numeric, v_line ->> 'unit', (v_line ->> 'rate_paise')::bigint,
      (v_line ->> 'discount_pct')::numeric, (v_line ->> 'gst_rate')::numeric, (v_line ->> 'gross_paise')::bigint,
      (v_line ->> 'taxable_paise')::bigint, (v_line ->> 'tax_paise')::bigint);
  end loop;
  select * into v_t from app.document_totals(v_priced, p_po.interstate);
  update public.purchase_orders set subtotal_paise = v_t.subtotal, discount_paise = v_t.discount, taxable_paise = v_t.taxable,
    cgst_paise = v_t.cgst, sgst_paise = v_t.sgst, igst_paise = v_t.igst, total_paise = v_t.total
  where id = p_po.id;
end;
$$;

-- PUR-01: create or edit a draft PO. p: {supplier_id, order_date, expected_date, terms, notes, lines}
create function public.save_purchase_order(p_tenant uuid, p_po uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_po public.purchase_orders;
  v_supplier uuid := (app.clean(p ->> 'supplier_id'))::uuid;
  v_date date := coalesce((p ->> 'order_date')::date, app.tenant_today(p_tenant));
  v_interstate boolean;
begin
  perform app.require_permission(p_tenant, 'purchasing.create');
  if not exists (select 1 from public.suppliers where id = v_supplier and tenant_id = p_tenant) then
    raise exception 'supplier not found' using errcode = 'P0002';
  end if;
  select coalesce(t.state_code is not null and s.state_code is not null and t.state_code <> s.state_code, false) into v_interstate
  from public.tenants t, public.suppliers s where t.id = p_tenant and s.id = v_supplier;
  if p_po is null then
    insert into public.purchase_orders (tenant_id, number, supplier_id, order_date, expected_date, terms, notes, interstate, created_by)
    values (p_tenant, app.next_doc_number(p_tenant, 'purchase', v_date), v_supplier, v_date, (p ->> 'expected_date')::date,
      app.clean(p ->> 'terms'), app.clean(p ->> 'notes'), v_interstate, auth.uid())
    returning * into v_po;
    insert into public.po_events (tenant_id, po_id, to_status, actor_id) values (p_tenant, v_po.id, 'draft', auth.uid());
  else
    select * into v_po from public.purchase_orders where id = p_po and tenant_id = p_tenant for update;
    if v_po.id is null then
      raise exception 'purchase order not found' using errcode = 'P0002';
    end if;
    if v_po.status <> 'draft' then
      raise exception 'only a draft purchase order can be edited' using errcode = '42501';
    end if;
    update public.purchase_orders set supplier_id = v_supplier, order_date = v_date, expected_date = (p ->> 'expected_date')::date,
      terms = app.clean(p ->> 'terms'), notes = app.clean(p ->> 'notes'), interstate = v_interstate
    where id = v_po.id returning * into v_po;
  end if;
  perform app.write_po_lines(v_po, p -> 'lines');
  return v_po.id;
end;
$$;

-- PUR-02: approve (purchasing.approve), send, close, cancel; every change logged.
create function public.set_po_status(p_po uuid, p_status text, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_po public.purchase_orders;
  v_allowed text[];
begin
  select * into v_po from public.purchase_orders where id = p_po for update;
  if v_po.id is null then
    raise exception 'purchase order not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_po.tenant_id, case when p_status = 'approved' then 'purchasing.approve' else 'purchasing.create' end);
  v_allowed := case v_po.status
    when 'draft' then array['approved', 'cancelled']
    when 'approved' then array['sent', 'cancelled']
    when 'sent' then array['cancelled', 'closed']
    when 'partially_received' then array['closed']
    when 'received' then array['closed']
    else array[]::text[] end;
  if not (p_status = any (v_allowed)) then
    raise exception 'cannot change a purchase order from % to %', v_po.status, p_status using errcode = '22023';
  end if;
  if p_status in ('cancelled', 'closed') and v_po.status <> 'received' and app.clean(p_note) is null then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  if p_status = 'approved' and v_po.total_paise <= 0 then
    raise exception 'add at least one line' using errcode = '22023';
  end if;
  update public.purchase_orders set status = p_status,
    approved_by = case when p_status = 'approved' then auth.uid() else approved_by end,
    approved_at = case when p_status = 'approved' then now() else approved_at end
  where id = p_po;
  insert into public.po_events (tenant_id, po_id, from_status, to_status, note, actor_id)
  values (v_po.tenant_id, p_po, v_po.status, p_status, app.clean(p_note), auth.uid());
end;
$$;

-- PUR-03: goods receipt against an approved/sent PO. Over-receipt needs purchasing.approve and a reason.
-- p: {received_on, location_id, supplier_invoice_ref, notes, override_reason,
--     lines: [{po_line_id, qty, batch_no, mfg_date, expiry_date}]}
create function public.record_goods_receipt(p_po uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_po public.purchase_orders;
  v_id uuid;
  v_number text;
  v_line jsonb;
  v_pl public.purchase_order_lines;
  v_qty numeric;
  v_batch uuid;
  v_over boolean := false;
  v_location uuid;
  v_new text;
begin
  select * into v_po from public.purchase_orders where id = p_po for update;
  if v_po.id is null then
    raise exception 'purchase order not found' using errcode = 'P0002';
  end if;
  if not (app.has_permission(v_po.tenant_id, 'inventory.move') or app.has_permission(v_po.tenant_id, 'purchasing.create')) then
    raise exception 'permission denied: goods receipt' using errcode = '42501';
  end if;
  if v_po.status not in ('approved', 'sent', 'partially_received') then
    raise exception 'only an approved purchase order can be received' using errcode = '22023';
  end if;
  v_location := app.tenant_location(v_po.tenant_id, (app.clean(p ->> 'location_id'))::uuid);
  v_number := app.next_doc_number(v_po.tenant_id, 'grn', coalesce((p ->> 'received_on')::date, app.tenant_today(v_po.tenant_id)));
  insert into public.goods_receipts (tenant_id, po_id, number, received_on, location_id, supplier_invoice_ref, notes, override_reason, created_by)
  values (v_po.tenant_id, p_po, v_number, coalesce((p ->> 'received_on')::date, app.tenant_today(v_po.tenant_id)), v_location,
    app.clean(p ->> 'supplier_invoice_ref'), app.clean(p ->> 'notes'), app.clean(p ->> 'override_reason'), auth.uid())
  returning id into v_id;

  for v_line in select * from jsonb_array_elements(coalesce(p -> 'lines', '[]'::jsonb)) loop
    v_qty := (v_line ->> 'qty')::numeric;
    if v_qty is null or v_qty = 0 then
      continue;
    end if;
    select * into v_pl from public.purchase_order_lines where id = (v_line ->> 'po_line_id')::uuid and po_id = p_po for update;
    if v_pl.id is null or v_qty < 0 then
      raise exception 'invalid line' using errcode = '22023';
    end if;
    if v_pl.received_qty + v_qty > v_pl.qty then
      v_over := true;
    end if;
    v_batch := null;
    if v_pl.item_id is not null and (select batch_tracked from public.items where id = v_pl.item_id) then
      v_batch := app.ensure_batch(v_po.tenant_id, v_pl.item_id, v_line ->> 'batch_no', (v_line ->> 'mfg_date')::date, (v_line ->> 'expiry_date')::date);
    end if;
    insert into public.goods_receipt_lines (tenant_id, grn_id, po_line_id, qty, batch_id) values (v_po.tenant_id, v_id, v_pl.id, v_qty, v_batch);
    update public.purchase_order_lines set received_qty = received_qty + v_qty where id = v_pl.id;
    if v_pl.item_id is not null then
      perform app.post_movement(v_po.tenant_id, v_pl.item_id, v_location, 'purchase_receipt', v_qty, v_pl.unit, 1,
        'GRN ' || v_number, 'grn', v_id, auth.uid(), v_batch);
    end if;
  end loop;
  if not exists (select 1 from public.goods_receipt_lines where grn_id = v_id) then
    raise exception 'add at least one line' using errcode = '22023';
  end if;
  if v_over and (app.clean(p ->> 'override_reason') is null or not app.has_permission(v_po.tenant_id, 'purchasing.approve')) then
    raise exception 'receipt exceeds the ordered quantity' using errcode = '22023';
  end if;
  v_new := case when exists (select 1 from public.purchase_order_lines where po_id = p_po and received_qty < qty) then 'partially_received' else 'received' end;
  if v_new <> v_po.status then
    update public.purchase_orders set status = v_new where id = p_po;
    insert into public.po_events (tenant_id, po_id, from_status, to_status, note, actor_id)
    values (v_po.tenant_id, p_po, v_po.status, v_new, 'GRN ' || v_number, auth.uid());
  end if;
  return v_id;
end;
$$;

create function public.create_po_link(p_po uuid, p_token_hash text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_po public.purchase_orders;
  v_id uuid;
begin
  select * into v_po from public.purchase_orders where id = p_po;
  if v_po.id is null then
    raise exception 'purchase order not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_po.tenant_id, 'purchasing.create');
  if v_po.status not in ('approved', 'sent', 'partially_received', 'received') then
    raise exception 'approve the purchase order before sharing it' using errcode = '22023';
  end if;
  insert into public.share_links (tenant_id, kind, po_id, token_hash, expires_at, created_by)
  values (v_po.tenant_id, 'purchase_order', p_po, p_token_hash, now() + interval '30 days', auth.uid())
  returning id into v_id;
  if v_po.status = 'approved' then
    perform public.set_po_status(p_po, 'sent', 'Shared with supplier');
  end if;
  return v_id;
end;
$$;

-- Public PO page for the supplier (anon). That PO only; views logged.
create function public.public_purchase_order(p_token text, p_ip_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_link public.share_links;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    return null;
  end if;
  select * into v_link from public.share_links
  where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') and kind = 'purchase_order'
    and revoked_at is null and expires_at > now();
  if v_link.id is null then
    return null;
  end if;
  update public.share_links set view_count = view_count + 1, last_viewed_at = now() where id = v_link.id;
  insert into public.share_link_views (link_id, ip_hash) values (v_link.id, left(p_ip_hash, 64));
  return (
    select jsonb_build_object('number', p.number, 'status', p.status, 'order_date', p.order_date, 'expected_date', p.expected_date,
      'terms', p.terms, 'interstate', p.interstate, 'subtotal_paise', p.subtotal_paise, 'discount_paise', p.discount_paise,
      'taxable_paise', p.taxable_paise, 'cgst_paise', p.cgst_paise, 'sgst_paise', p.sgst_paise, 'igst_paise', p.igst_paise,
      'total_paise', p.total_paise, 'company', t.name, 'company_legal_name', t.legal_name, 'company_gstin', t.gstin,
      'company_address', t.address, 'supplier', s.name, 'supplier_gstin', s.gstin, 'supplier_address', s.address,
      'lines', (select jsonb_agg(jsonb_build_object('description', l.description, 'hsn', l.hsn, 'qty', l.qty, 'unit', l.unit,
                 'rate_paise', l.rate_paise, 'discount_pct', l.discount_pct, 'gst_rate', l.gst_rate, 'taxable_paise', l.taxable_paise)
                 order by l.position) from public.purchase_order_lines l where l.po_id = p.id))
    from public.purchase_orders p join public.tenants t on t.id = p.tenant_id join public.suppliers s on s.id = p.supplier_id
    where p.id = v_link.po_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Job work API
-- ---------------------------------------------------------------------------
-- The virtual "At job worker: <name>" location for a supplier (JOB-02).
create function app.job_worker_location(p_tenant uuid, p_supplier uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  select id into v_id from public.locations where supplier_id = p_supplier;
  if v_id is null then
    insert into public.locations (tenant_id, name, kind, supplier_id)
    values (p_tenant, 'At job worker: ' || (select name from public.suppliers where id = p_supplier), 'job_worker', p_supplier)
    returning id into v_id;
  end if;
  return v_id;
end;
$$;

-- p: {supplier_id, process, sent_on, expected_return_on, from_location_id, charges_ref, notes, vehicle_no,
--     lines: [{item_id, qty, unit, batch_id}]}
create function public.create_job_work_challan(p_tenant uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_supplier uuid := (p ->> 'supplier_id')::uuid;
  v_from uuid;
  v_to uuid;
  v_line jsonb;
  v_item public.items;
  v_base numeric;
  v_pos integer := 0;
  v_batch uuid;
  v_number text;
begin
  perform app.require_permission(p_tenant, 'inventory.move');
  if not exists (select 1 from public.suppliers where id = v_supplier and tenant_id = p_tenant and is_job_worker and archived_at is null) then
    raise exception 'choose a job worker' using errcode = '22023';
  end if;
  if p -> 'lines' is null or jsonb_array_length(p -> 'lines') = 0 then
    raise exception 'add at least one line' using errcode = '22023';
  end if;
  v_from := app.tenant_location(p_tenant, (app.clean(p ->> 'from_location_id'))::uuid);
  v_to := app.job_worker_location(p_tenant, v_supplier);
  v_number := app.next_doc_number(p_tenant, 'challan', coalesce((p ->> 'sent_on')::date, app.tenant_today(p_tenant)));
  insert into public.job_work_challans (tenant_id, number, supplier_id, process, sent_on, expected_return_on, from_location_id,
    charges_ref, notes, vehicle_no, created_by)
  values (p_tenant, v_number, v_supplier, app.clean(p ->> 'process'), coalesce((p ->> 'sent_on')::date, app.tenant_today(p_tenant)),
    (p ->> 'expected_return_on')::date, v_from, app.clean(p ->> 'charges_ref'), app.clean(p ->> 'notes'),
    upper(app.clean(p ->> 'vehicle_no')), auth.uid())
  returning id into v_id;

  for v_line in select * from jsonb_array_elements(p -> 'lines') loop
    select * into v_item from public.items where id = (v_line ->> 'item_id')::uuid and tenant_id = p_tenant for update;
    if v_item.id is null or (v_line ->> 'qty')::numeric is null or (v_line ->> 'qty')::numeric <= 0 then
      raise exception 'invalid line' using errcode = '22023';
    end if;
    v_pos := v_pos + 1;
    v_base := round((v_line ->> 'qty')::numeric * app.unit_factor(v_item.id, v_line ->> 'unit'), 3);
    insert into public.job_work_lines (tenant_id, challan_id, position, item_id, qty_sent, unit, qty_base)
    values (p_tenant, v_id, v_pos, v_item.id, (v_line ->> 'qty')::numeric, coalesce(app.clean(v_line ->> 'unit'), v_item.unit), v_base);
    v_batch := (app.clean(v_line ->> 'batch_id'))::uuid;
    -- Out of the godown and into the job worker's location, batch for batch.
    perform app.post_pair(p_tenant, v_item.id, v_from, v_to, 'jobwork_out', 'jobwork_out', v_base, 'Challan ' || v_number, 'challan', v_id, v_batch);
  end loop;
  return v_id;
end;
$$;

-- JOB-03: goods back from the job worker. Inputs consumed and scrap leave the job worker's
-- location; the processed output (same or another item) comes into a godown. Partial returns allowed.
-- p: {received_on, to_location_id, notes, lines: [{line_id, consumed_qty, scrap_qty, output_item_id, output_qty,
--     output_unit, output_batch_no, output_mfg_date, output_expiry_date}]}  (consumed/scrap in the input's base unit)
create function public.record_job_work_return(p_challan uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_c public.job_work_challans;
  v_line jsonb;
  v_l public.job_work_lines;
  v_consumed numeric;
  v_scrap numeric;
  v_jw uuid;
  v_to uuid;
  v_out_item uuid;
  v_out_batch uuid;
  v_ret uuid;
begin
  select * into v_c from public.job_work_challans where id = p_challan for update;
  if v_c.id is null then
    raise exception 'challan not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_c.tenant_id, 'inventory.move');
  if v_c.status not in ('open', 'partially_returned') then
    raise exception 'this challan is closed' using errcode = '22023';
  end if;
  v_jw := app.job_worker_location(v_c.tenant_id, v_c.supplier_id);
  v_to := app.tenant_location(v_c.tenant_id, (app.clean(p ->> 'to_location_id'))::uuid);

  for v_line in select * from jsonb_array_elements(coalesce(p -> 'lines', '[]'::jsonb)) loop
    select * into v_l from public.job_work_lines where id = (v_line ->> 'line_id')::uuid and challan_id = p_challan for update;
    if v_l.id is null then
      raise exception 'invalid line' using errcode = '22023';
    end if;
    v_consumed := coalesce((v_line ->> 'consumed_qty')::numeric, 0);
    v_scrap := coalesce((v_line ->> 'scrap_qty')::numeric, 0);
    if v_consumed < 0 or v_scrap < 0 or v_l.settled_base + v_l.scrap_base + v_consumed + v_scrap > v_l.qty_base then
      raise exception 'more than is pending with the job worker' using errcode = '22023';
    end if;
    v_out_item := coalesce((app.clean(v_line ->> 'output_item_id'))::uuid, v_l.item_id);
    v_out_batch := null;
    if (v_line ->> 'output_qty')::numeric > 0 and (select batch_tracked from public.items where id = v_out_item) then
      v_out_batch := app.ensure_batch(v_c.tenant_id, v_out_item, v_line ->> 'output_batch_no', (v_line ->> 'output_mfg_date')::date,
        (v_line ->> 'output_expiry_date')::date);
    end if;
    insert into public.job_work_returns (tenant_id, challan_id, line_id, received_on, consumed_base, scrap_base, output_item_id,
      output_qty, output_unit, output_batch_id, to_location_id, notes, created_by)
    values (v_c.tenant_id, p_challan, v_l.id, coalesce((p ->> 'received_on')::date, app.tenant_today(v_c.tenant_id)), v_consumed, v_scrap,
      v_out_item, nullif((v_line ->> 'output_qty')::numeric, 0), app.clean(v_line ->> 'output_unit'), v_out_batch, v_to,
      app.clean(p ->> 'notes'), auth.uid())
    returning id into v_ret;
    if v_consumed > 0 then
      perform app.post_movement(v_c.tenant_id, v_l.item_id, v_jw, 'jobwork_consumed', v_consumed, null, -1, 'Return ' || v_c.number, 'jobwork_return', v_ret, auth.uid());
    end if;
    if v_scrap > 0 then
      perform app.post_movement(v_c.tenant_id, v_l.item_id, v_jw, 'jobwork_scrap', v_scrap, null, -1, 'Scrap/loss ' || v_c.number, 'jobwork_return', v_ret, auth.uid());
    end if;
    if (v_line ->> 'output_qty')::numeric > 0 then
      perform app.post_movement(v_c.tenant_id, v_out_item, v_to, 'jobwork_in', (v_line ->> 'output_qty')::numeric, v_line ->> 'output_unit', 1,
        'Return ' || v_c.number, 'jobwork_return', v_ret, auth.uid(), v_out_batch);
    end if;
    update public.job_work_lines set settled_base = settled_base + v_consumed, scrap_base = scrap_base + v_scrap where id = v_l.id;
  end loop;
  update public.job_work_challans set status = case
    when not exists (select 1 from public.job_work_lines where challan_id = p_challan and settled_base + scrap_base < qty_base) then 'closed'
    else 'partially_returned' end
  where id = p_challan;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on all functions in schema app from public;
grant execute on function app.is_member(uuid), app.member_role(uuid), app.has_permission(uuid, text),
  app.tenant_today(uuid), app.normalize_name(text) to authenticated;

revoke all on function
  public.transfer_stock(uuid, jsonb), public.save_location(uuid, uuid, text, boolean, boolean),
  public.set_item_batch_tracking(uuid, boolean), public.save_supplier(uuid, uuid, jsonb),
  public.save_purchase_order(uuid, uuid, jsonb), public.set_po_status(uuid, text, text),
  public.record_goods_receipt(uuid, jsonb), public.create_po_link(uuid, text), public.public_purchase_order(text, text),
  public.create_job_work_challan(uuid, jsonb), public.record_job_work_return(uuid, jsonb)
from public;
grant execute on function
  public.transfer_stock(uuid, jsonb), public.save_location(uuid, uuid, text, boolean, boolean),
  public.set_item_batch_tracking(uuid, boolean), public.save_supplier(uuid, uuid, jsonb),
  public.save_purchase_order(uuid, uuid, jsonb), public.set_po_status(uuid, text, text),
  public.record_goods_receipt(uuid, jsonb), public.create_po_link(uuid, text),
  public.create_job_work_challan(uuid, jsonb), public.record_job_work_return(uuid, jsonb)
to authenticated;
grant execute on function public.public_purchase_order(text, text) to anon, authenticated;
