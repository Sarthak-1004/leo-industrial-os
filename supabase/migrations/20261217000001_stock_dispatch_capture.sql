-- Leo Industrial OS — Phase 6: stock ledger, dispatch, AI capture drafts
-- (PRD 9.12 INV-01…07/11, 9.11 ORD-06…09, 9.3 WA-03/04, 9.4 VOICE-01…03/05, 9.16 AI-01/02/03/08, 10.6, 10.7)
--
-- Stock: an append-only ledger in base units; on-hand is always derived from it (INV-03/05).
-- Every posting locks the item row first, so concurrent issues are serialised and the
-- negative-stock rule cannot be raced (INV-04). Corrections are compensating entries.
-- AI capture (AI-01): the model only ever produces a *draft*. A person confirms it, and the
-- confirmation runs the normal permission-checked functions as that person.

-- ---------------------------------------------------------------------------
-- Items, units, locations
-- ---------------------------------------------------------------------------
alter table public.items
  add column category text check (category is null or char_length(category) <= 80),
  add column min_stock numeric(18, 3) check (min_stock is null or min_stock >= 0);

alter table public.tenants add column allow_negative_stock boolean not null default false;
alter table public.customers add column dispatch_notifications boolean not null default true;

-- INV-02: 1 drum = 200 kg. The item's own `unit` is its base unit.
create table public.item_units (
  id        uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  item_id   uuid not null references public.items (id) on delete cascade,
  unit      text not null check (char_length(btrim(unit)) between 1 and 12),
  factor    numeric(18, 6) not null check (factor > 0)
);
create unique index item_units_key on public.item_units (item_id, lower(unit));

-- INV-07: location-aware from day one; one default godown per company in R1.
create table public.locations (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 80),
  kind        text not null default 'godown' check (kind in ('godown', 'job_worker', 'virtual')),
  is_default  boolean not null default false,
  archived_at timestamptz,
  created_at  timestamptz not null default now()
);
create unique index locations_one_default on public.locations (tenant_id) where is_default;

create table public.stock_movements (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id) on delete cascade,
  item_id        uuid not null references public.items (id),
  location_id    uuid not null references public.locations (id),
  movement_type  text not null check (movement_type in ('opening', 'receipt', 'issue', 'adjustment', 'dispatch', 'dispatch_reversal')),
  qty_base       numeric(18, 3) not null check (qty_base <> 0),
  unit_entered   text not null,
  qty_entered    numeric(18, 3) not null check (qty_entered > 0),
  factor         numeric(18, 6) not null check (factor > 0),
  balance_after  numeric(18, 3) not null,
  reason         text check (reason is null or char_length(reason) <= 500),
  reference_type text check (reference_type is null or reference_type in ('dispatch', 'manual', 'order')),
  reference_id   uuid,
  actor_id       uuid references auth.users (id) on delete set null,
  channel        text not null default 'web',
  occurred_at    timestamptz not null default now()
);
create index stock_movements_item on public.stock_movements (item_id, occurred_at desc);
create index stock_movements_tenant on public.stock_movements (tenant_id, occurred_at desc);
create trigger stock_movements_immutable before update or delete on public.stock_movements
  for each row execute function app.reject_mutation();

-- ---------------------------------------------------------------------------
-- Dispatch
-- ---------------------------------------------------------------------------
alter table public.document_series drop constraint document_series_doc_type_check;
alter table public.document_series add constraint document_series_doc_type_check
  check (doc_type in ('enquiry', 'quotation', 'order', 'dispatch'));
update public.tenants set doc_prefixes = doc_prefixes || '{"dispatch": "DC"}'::jsonb where not doc_prefixes ? 'dispatch';
alter table public.tenants alter column doc_prefixes set default '{"enquiry": "EN", "quotation": "QT", "order": "SO", "dispatch": "DC"}'::jsonb;

create table public.dispatches (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id) on delete cascade,
  order_id        uuid not null references public.sales_orders (id),
  number          text not null,
  dispatch_date   date not null,
  transporter     text check (transporter is null or char_length(transporter) <= 120),
  lr_number       text check (lr_number is null or char_length(lr_number) <= 60),
  vehicle_no      text check (vehicle_no is null or char_length(vehicle_no) <= 20),
  eway_bill_no    text check (eway_bill_no is null or eway_bill_no ~ '^[0-9 ]{12,14}$'),
  invoice_ref     text check (invoice_ref is null or char_length(invoice_ref) <= 60),
  notes           text check (notes is null or char_length(notes) <= 1000),
  override_reason text check (override_reason is null or char_length(override_reason) <= 500),
  reversed_at     timestamptz,
  reverse_reason  text,
  created_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now()
);
create unique index dispatches_number_key on public.dispatches (tenant_id, number);
create index dispatches_order on public.dispatches (order_id);

create table public.dispatch_lines (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id) on delete cascade,
  dispatch_id   uuid not null references public.dispatches (id) on delete cascade,
  order_line_id uuid not null references public.sales_order_lines (id),
  qty           numeric(18, 3) not null check (qty > 0)
);
create trigger dispatch_lines_immutable before update or delete on public.dispatch_lines
  for each row execute function app.reject_mutation();
create trigger dispatches_audit after insert or update on public.dispatches for each row execute function app.audit_row();

-- Share links and messages for orders (ORD-08/09).
alter table public.share_links drop constraint share_links_kind_check;
alter table public.share_links add constraint share_links_kind_check check (kind in ('statement', 'quotation', 'order'));
alter table public.share_links add column order_id uuid references public.sales_orders (id) on delete cascade;
alter table public.share_links add constraint share_links_order_check check (kind <> 'order' or order_id is not null);

alter table public.messages drop constraint messages_kind_check;
alter table public.messages add constraint messages_kind_check
  check (kind in ('reminder', 'statement', 'digest', 'alert', 'bot_reply', 'inbound', 'consent_reply', 'dispatch'));

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'follow_up_due', 'promise_broken', 'collector_assigned', 'message_failed', 'customer_replied', 'customer_opted_out',
  'tally_stale', 'enquiry_assigned', 'enquiry_follow_up', 'quotation_viewed', 'low_stock'));

-- ---------------------------------------------------------------------------
-- AI capture
-- ---------------------------------------------------------------------------
create table public.capture_drafts (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references public.tenants (id) on delete cascade,
  user_id             uuid not null references auth.users (id) on delete cascade,
  channel             text not null check (channel in ('web', 'whatsapp', 'voice')),
  -- The forwarded text or the voice transcript. Audio itself is never stored (VOICE-05).
  source_text         text not null check (char_length(source_text) between 1 and 8000),
  kind                text not null check (kind in ('enquiry', 'promise', 'note', 'unknown')),
  extracted           jsonb not null default '{}'::jsonb,
  customer_id         uuid references public.customers (id) on delete set null,
  confidence          numeric(4, 3) check (confidence is null or confidence between 0 and 1),
  status              text not null default 'pending' check (status in ('pending', 'confirmed', 'discarded')),
  result_type         text,
  result_id           uuid,
  provider_message_id text,
  created_at          timestamptz not null default now(),
  decided_at          timestamptz
);
create unique index capture_drafts_provider on public.capture_drafts (provider_message_id) where provider_message_id is not null;
create index capture_drafts_user on public.capture_drafts (user_id, created_at desc);

-- AI-08: every model call is logged (no prompt text: it may contain customer data).
create table public.ai_requests (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id) on delete cascade,
  user_id       uuid references auth.users (id) on delete set null,
  feature       text not null check (feature in ('capture_extract', 'voice_transcribe')),
  provider      text not null,
  model         text,
  latency_ms    integer,
  input_tokens  integer,
  output_tokens integer,
  status        text not null check (status in ('ok', 'refused', 'error')),
  error         text,
  draft_id      uuid references public.capture_drafts (id) on delete set null,
  feedback      smallint check (feedback is null or feedback in (-1, 1)),
  created_at    timestamptz not null default now()
);
create index ai_requests_tenant on public.ai_requests (tenant_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Views
-- ---------------------------------------------------------------------------
create view public.stock_levels with (security_invoker = true) as
select m.tenant_id, m.item_id, m.location_id, sum(m.qty_base)::numeric(18, 3) as on_hand
from public.stock_movements m group by m.tenant_id, m.item_id, m.location_id;

create view public.item_stock with (security_invoker = true) as
select i.id as item_id, i.tenant_id, i.name, i.sku, i.unit, i.category, i.min_stock, i.archived_at,
  coalesce(s.on_hand, 0)::numeric(18, 3) as on_hand,
  coalesce(o.pending, 0)::numeric(18, 3) as on_order,
  (i.min_stock is not null and coalesce(s.on_hand, 0) < i.min_stock) as is_low,
  s.last_movement_at
from public.items i
left join lateral (select sum(qty_base) as on_hand, max(occurred_at) as last_movement_at
                   from public.stock_movements where item_id = i.id) s on true
-- Open sales-order quantity still to dispatch (shown, never reserved: ORD-04).
left join lateral (select sum(greatest(l.qty - l.dispatched_qty, 0)) as pending
                   from public.sales_order_lines l join public.sales_orders o on o.id = l.order_id
                   where l.item_id = i.id and l.unit = i.unit
                     and o.status in ('confirmed', 'in_progress', 'partially_dispatched')) o on true;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.item_units      enable row level security;
alter table public.locations       enable row level security;
alter table public.stock_movements enable row level security;
alter table public.dispatches      enable row level security;
alter table public.dispatch_lines  enable row level security;
alter table public.capture_drafts  enable row level security;
alter table public.ai_requests     enable row level security;

create policy item_units_select on public.item_units for select to authenticated using (app.is_member(tenant_id));
create policy locations_select on public.locations for select to authenticated using (app.is_member(tenant_id));
create policy stock_movements_select on public.stock_movements for select to authenticated using (app.has_permission(tenant_id, 'inventory.view'));
create policy dispatches_select on public.dispatches for select to authenticated using (app.has_permission(tenant_id, 'orders.view'));
create policy dispatch_lines_select on public.dispatch_lines for select to authenticated using (app.has_permission(tenant_id, 'orders.view'));
create policy capture_drafts_select on public.capture_drafts for select to authenticated
  using (app.is_member(tenant_id) and (user_id = auth.uid() or app.has_permission(tenant_id, 'settings.manage')));
create policy ai_requests_select on public.ai_requests for select to authenticated using (app.has_permission(tenant_id, 'settings.manage'));

revoke all on public.item_units, public.locations, public.stock_movements, public.dispatches, public.dispatch_lines,
  public.capture_drafts, public.ai_requests, public.stock_levels, public.item_stock from anon, authenticated;
grant select on public.item_units, public.locations, public.stock_movements, public.dispatches, public.dispatch_lines,
  public.capture_drafts, public.ai_requests, public.stock_levels, public.item_stock to authenticated;

-- ---------------------------------------------------------------------------
-- Stock helpers
-- ---------------------------------------------------------------------------
create function app.default_location(p_tenant uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  select id into v_id from public.locations where tenant_id = p_tenant and is_default;
  if v_id is null then
    insert into public.locations (tenant_id, name, is_default) values (p_tenant, 'Main godown', true)
    on conflict (tenant_id) where is_default do nothing
    returning id into v_id;
    if v_id is null then
      select id into v_id from public.locations where tenant_id = p_tenant and is_default;
    end if;
  end if;
  return v_id;
end;
$$;

-- Factor from an entered unit to the item's base unit (INV-02).
create function app.unit_factor(p_item uuid, p_unit text) returns numeric
language plpgsql stable security definer set search_path = '' as $$
declare
  v_base text;
  v_factor numeric;
begin
  select unit into v_base from public.items where id = p_item;
  if p_unit is null or lower(btrim(p_unit)) = lower(v_base) then
    return 1;
  end if;
  select factor into v_factor from public.item_units where item_id = p_item and lower(unit) = lower(btrim(p_unit));
  if v_factor is null then
    raise exception 'no conversion from % to %', p_unit, v_base using errcode = '22023';
  end if;
  return v_factor;
end;
$$;

-- The single posting path. Locks the item so concurrent postings are serialised (INV-04).
create function app.post_movement(p_tenant uuid, p_item uuid, p_location uuid, p_type text, p_qty_entered numeric,
  p_unit text, p_sign integer, p_reason text, p_ref_type text, p_ref_id uuid, p_actor uuid) returns public.stock_movements
language plpgsql security definer set search_path = '' as $$
declare
  v_item public.items;
  v_factor numeric;
  v_delta numeric;
  v_balance numeric;
  v_row public.stock_movements;
begin
  select * into v_item from public.items where id = p_item and tenant_id = p_tenant for update;
  if v_item.id is null then
    raise exception 'unknown item' using errcode = '22023';
  end if;
  if p_qty_entered is null or p_qty_entered <= 0 then
    raise exception 'quantity must be positive' using errcode = '22023';
  end if;
  v_factor := app.unit_factor(p_item, p_unit);
  v_delta := round(p_qty_entered * v_factor, 3) * p_sign;
  select coalesce(sum(qty_base), 0) into v_balance from public.stock_movements
  where item_id = p_item and location_id = p_location;
  v_balance := v_balance + v_delta;
  if v_balance < 0 and not (select allow_negative_stock from public.tenants where id = p_tenant) then
    raise exception 'insufficient stock for %: % % short', v_item.name, -v_balance, v_item.unit using errcode = '22023';
  end if;
  insert into public.stock_movements (tenant_id, item_id, location_id, movement_type, qty_base, unit_entered, qty_entered,
    factor, balance_after, reason, reference_type, reference_id, actor_id, channel)
  values (p_tenant, p_item, p_location, p_type, v_delta, coalesce(app.clean(p_unit), v_item.unit), p_qty_entered, v_factor,
    v_balance, app.clean(p_reason), p_ref_type, p_ref_id, p_actor, coalesce(nullif(current_setting('app.channel', true), ''), 'web'))
  returning * into v_row;
  -- INV-06: tell store staff when an item falls below its minimum.
  if v_item.min_stock is not null and v_balance < v_item.min_stock and v_balance - v_delta >= v_item.min_stock then
    perform app.notify(p_tenant, m.user_id, 'low_stock', jsonb_build_object('item', v_item.name, 'on_hand', v_balance, 'unit', v_item.unit),
      '/inventory/' || v_item.id, 'low:' || v_item.id || ':' || app.tenant_today(p_tenant))
    from public.memberships m
    where m.tenant_id = p_tenant and m.status = 'active' and app.user_has_permission(m.user_id, p_tenant, 'inventory.move');
  end if;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- Stock API
-- ---------------------------------------------------------------------------
-- p: {item_id, type: opening|receipt|issue|adjustment, direction: in|out (adjustment), qty, unit, reason}
create function public.record_stock_movement(p_tenant uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_type text := p ->> 'type';
  v_sign integer;
  v_row public.stock_movements;
begin
  perform app.require_permission(p_tenant, 'inventory.move');
  if v_type not in ('opening', 'receipt', 'issue', 'adjustment') then
    raise exception 'invalid movement type' using errcode = '22023';
  end if;
  v_sign := case
    when v_type in ('opening', 'receipt') then 1
    when v_type = 'issue' then -1
    when p ->> 'direction' = 'out' then -1
    else 1 end;
  if v_type in ('issue', 'adjustment') and app.clean(p ->> 'reason') is null then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  v_row := app.post_movement(p_tenant, (p ->> 'item_id')::uuid, app.default_location(p_tenant), v_type,
    (p ->> 'qty')::numeric, p ->> 'unit', v_sign, p ->> 'reason', 'manual', null, auth.uid());
  return v_row.id;
end;
$$;

create function public.save_item_unit(p_item uuid, p_unit text, p_factor numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
begin
  select tenant_id into v_tenant from public.items where id = p_item;
  if v_tenant is null then
    raise exception 'item not found' using errcode = 'P0002';
  end if;
  if not (app.has_permission(v_tenant, 'inventory.move') or app.has_permission(v_tenant, 'quotations.create')) then
    raise exception 'permission denied: items' using errcode = '42501';
  end if;
  if lower(btrim(p_unit)) = lower((select unit from public.items where id = p_item)) then
    raise exception 'that is already the base unit' using errcode = '22023';
  end if;
  if p_factor is null then
    delete from public.item_units where item_id = p_item and lower(unit) = lower(btrim(p_unit));
  else
    insert into public.item_units (tenant_id, item_id, unit, factor) values (v_tenant, p_item, btrim(p_unit), p_factor)
    on conflict (item_id, lower(unit)) do update set factor = excluded.factor;
  end if;
end;
$$;

-- Items gain category and minimum stock.
create or replace function public.save_item(p_tenant uuid, p_item uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_item;
begin
  if not (app.has_permission(p_tenant, 'quotations.create') or app.has_permission(p_tenant, 'inventory.move')) then
    raise exception 'permission denied: items' using errcode = '42501';
  end if;
  if v_id is null then
    insert into public.items (tenant_id, sku, name, description, unit, hsn, gst_rate, default_rate_paise, category, min_stock)
    values (p_tenant, app.clean(p ->> 'sku'), app.clean(p ->> 'name'), app.clean(p ->> 'description'),
      coalesce(app.clean(p ->> 'unit'), 'kg'), app.clean(p ->> 'hsn'), coalesce((p ->> 'gst_rate')::numeric, 18),
      (p ->> 'default_rate_paise')::bigint, app.clean(p ->> 'category'), (p ->> 'min_stock')::numeric)
    returning id into v_id;
  else
    update public.items set sku = app.clean(p ->> 'sku'), name = app.clean(p ->> 'name'),
      description = app.clean(p ->> 'description'),
      -- The base unit cannot change once stock has been posted in it.
      unit = case when exists (select 1 from public.stock_movements where item_id = v_id) then unit
                  else coalesce(app.clean(p ->> 'unit'), unit) end,
      hsn = app.clean(p ->> 'hsn'), gst_rate = coalesce((p ->> 'gst_rate')::numeric, gst_rate),
      default_rate_paise = (p ->> 'default_rate_paise')::bigint,
      category = app.clean(p ->> 'category'), min_stock = (p ->> 'min_stock')::numeric,
      archived_at = case when (p ->> 'archived')::boolean then coalesce(archived_at, now()) else null end
    where id = v_id and tenant_id = p_tenant;
    if not found then
      raise exception 'item not found' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end;
$$;

-- INV-11 / DATA-04: stock exports are permission-checked and audit-logged like the others.
create or replace function public.record_export(p_tenant uuid, p_entity text, p_row_count integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_entity not in ('customers', 'receivables', 'inventory') then
    raise exception 'unknown export' using errcode = '22023';
  end if;
  perform app.require_permission(p_tenant, case when p_entity = 'inventory' then 'reports.export' else p_entity || '.export' end);
  insert into public.audit_events (tenant_id, actor_id, channel, action, entity_type, after)
  values (p_tenant, auth.uid(), coalesce(nullif(current_setting('app.channel', true), ''), 'web'), 'export',
    p_entity, jsonb_build_object('rows', p_row_count));
end;
$$;

-- ---------------------------------------------------------------------------
-- Dispatch API (ORD-06/07/09)
-- ---------------------------------------------------------------------------
create function app.recompute_order_status(p_order uuid, p_actor uuid, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_o public.sales_orders;
  v_new text;
begin
  select * into v_o from public.sales_orders where id = p_order;
  v_new := case
    when not exists (select 1 from public.sales_order_lines where order_id = p_order and dispatched_qty > 0) then
      case when v_o.status in ('partially_dispatched', 'dispatched') then 'in_progress' else v_o.status end
    when exists (select 1 from public.sales_order_lines where order_id = p_order and dispatched_qty < qty) then 'partially_dispatched'
    else 'dispatched' end;
  if v_new is distinct from v_o.status then
    update public.sales_orders set status = v_new where id = p_order;
    insert into public.order_events (tenant_id, order_id, from_status, to_status, note, actor_id)
    values (v_o.tenant_id, p_order, v_o.status, v_new, p_note, p_actor);
  end if;
end;
$$;

-- p: {dispatch_date, transporter, lr_number, vehicle_no, eway_bill_no, invoice_ref, notes, override_reason,
--     lines: [{order_line_id, qty}]}  (qty in the order line's unit)
create function public.record_dispatch(p_order uuid, p jsonb) returns uuid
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
  v_number := app.next_doc_number(v_o.tenant_id, 'dispatch', coalesce((p ->> 'dispatch_date')::date, app.tenant_today(v_o.tenant_id)));
  insert into public.dispatches (tenant_id, order_id, number, dispatch_date, transporter, lr_number, vehicle_no, eway_bill_no,
    invoice_ref, notes, override_reason, created_by)
  values (v_o.tenant_id, p_order, v_number, coalesce((p ->> 'dispatch_date')::date, app.tenant_today(v_o.tenant_id)),
    app.clean(p ->> 'transporter'), app.clean(p ->> 'lr_number'), upper(app.clean(p ->> 'vehicle_no')),
    app.clean(p ->> 'eway_bill_no'), app.clean(p ->> 'invoice_ref'), app.clean(p ->> 'notes'), app.clean(p ->> 'override_reason'),
    auth.uid())
  returning id into v_id;
  v_location := app.default_location(v_o.tenant_id);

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
    -- Stock leaves through the ledger (free-text lines without an item carry no stock).
    if v_ol.item_id is not null then
      perform app.post_movement(v_o.tenant_id, v_ol.item_id, v_location, 'dispatch', v_qty, v_ol.unit, -1,
        'Dispatch ' || v_number, 'dispatch', v_id, auth.uid());
    end if;
    v_summary := v_summary || case when v_summary = '' then '' else ', ' end || left(v_ol.description, 40) || ' ' || v_qty || ' ' || v_ol.unit;
  end loop;
  if not exists (select 1 from public.dispatch_lines where dispatch_id = v_id) then
    raise exception 'add at least one line' using errcode = '22023';
  end if;
  -- ORD-06: more than ordered only with an authorised override and a reason.
  if v_over and (app.clean(p ->> 'override_reason') is null or not app.has_permission(v_o.tenant_id, 'orders.create')) then
    raise exception 'dispatch exceeds the ordered quantity' using errcode = '22023';
  end if;
  perform app.recompute_order_status(p_order, auth.uid(), 'Dispatch ' || v_number);

  -- ORD-09: WhatsApp dispatch message to a consenting contact (unless turned off for this customer).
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

-- Compensating correction: stock comes back, dispatched quantities go down, the record stays.
create function public.reverse_dispatch(p_dispatch uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_d public.dispatches;
  v_l record;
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
  for v_l in select dl.qty, ol.id as line_id, ol.item_id, ol.unit from public.dispatch_lines dl
             join public.sales_order_lines ol on ol.id = dl.order_line_id where dl.dispatch_id = p_dispatch loop
    update public.sales_order_lines set dispatched_qty = greatest(dispatched_qty - v_l.qty, 0) where id = v_l.line_id;
    if v_l.item_id is not null then
      perform app.post_movement(v_d.tenant_id, v_l.item_id, app.default_location(v_d.tenant_id), 'dispatch_reversal', v_l.qty,
        v_l.unit, 1, 'Reversed ' || v_d.number || ': ' || btrim(p_reason), 'dispatch', p_dispatch, auth.uid());
    end if;
  end loop;
  update public.dispatches set reversed_at = now(), reverse_reason = btrim(p_reason) where id = p_dispatch;
  perform app.recompute_order_status(v_d.order_id, auth.uid(), 'Reversed ' || v_d.number);
end;
$$;

create function public.create_order_link(p_order uuid, p_token_hash text, p_days integer default 60) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_o public.sales_orders;
  v_id uuid;
begin
  select * into v_o from public.sales_orders where id = p_order;
  if v_o.id is null then
    raise exception 'order not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_o.tenant_id, 'orders.view');
  insert into public.share_links (tenant_id, customer_id, kind, order_id, token_hash, expires_at, created_by)
  values (v_o.tenant_id, v_o.customer_id, 'order', p_order, p_token_hash, now() + make_interval(days => least(greatest(p_days, 1), 90)), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- ORD-08: public order status (anon): that order only; every view is logged.
create function public.public_order(p_token text, p_ip_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_link public.share_links;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    return null;
  end if;
  select * into v_link from public.share_links
  where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') and kind = 'order'
    and revoked_at is null and expires_at > now();
  if v_link.id is null then
    return null;
  end if;
  update public.share_links set view_count = view_count + 1, last_viewed_at = now() where id = v_link.id;
  insert into public.share_link_views (link_id, ip_hash) values (v_link.id, left(p_ip_hash, 64));
  return (
    select jsonb_build_object(
      'number', o.number, 'status', o.status, 'order_date', o.order_date, 'requested_date', o.requested_date,
      'customer_po_ref', o.customer_po_ref, 'company', t.name, 'customer', c.name, 'locale', c.preferred_locale,
      'lines', (select jsonb_agg(jsonb_build_object('description', l.description, 'qty', l.qty, 'unit', l.unit,
                  'dispatched', l.dispatched_qty) order by l.position) from public.sales_order_lines l where l.order_id = o.id),
      'dispatches', coalesce((select jsonb_agg(jsonb_build_object('number', d.number, 'date', d.dispatch_date,
                  'transporter', d.transporter, 'lr_number', d.lr_number, 'vehicle_no', d.vehicle_no, 'eway_bill_no', d.eway_bill_no)
                  order by d.dispatch_date desc, d.created_at desc)
                  from public.dispatches d where d.order_id = o.id and d.reversed_at is null), '[]'::jsonb))
    from public.sales_orders o join public.tenants t on t.id = o.tenant_id join public.customers c on c.id = o.customer_id
    where o.id = v_link.order_id);
end;
$$;

-- The worker creates the order link at send time for dispatch messages (token never stored).
create function public.worker_attach_order_link(p_key text, p_message uuid, p_token_hash text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_m public.messages;
begin
  perform app.require_worker(p_key);
  select * into v_m from public.messages where id = p_message and status = 'sending' and kind = 'dispatch';
  if v_m.id is null then
    raise exception 'message is not a dispatch being sent' using errcode = '22023';
  end if;
  insert into public.share_links (tenant_id, customer_id, kind, order_id, token_hash, expires_at, message_id, created_by)
  values (v_m.tenant_id, v_m.customer_id, 'order', (v_m.params ->> 'order_id')::uuid, p_token_hash, now() + interval '60 days',
    p_message, v_m.created_by);
end;
$$;

-- ---------------------------------------------------------------------------
-- AI capture API (AI-01: drafts only; confirmation runs as the confirming person)
-- ---------------------------------------------------------------------------
create function app.can_capture(p_user uuid, p_tenant uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.user_has_permission(p_user, p_tenant, 'enquiries.create') or app.user_has_permission(p_user, p_tenant, 'receivables.edit')
$$;

create function public.create_capture_draft(p_tenant uuid, p_channel text, p_text text, p_kind text, p_extracted jsonb,
  p_customer uuid, p_confidence numeric) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if auth.uid() is null or not app.can_capture(auth.uid(), p_tenant) then
    raise exception 'permission denied: capture' using errcode = '42501';
  end if;
  if p_customer is not null and app.customer_tenant(p_customer) <> p_tenant then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;
  insert into public.capture_drafts (tenant_id, user_id, channel, source_text, kind, extracted, customer_id, confidence,
    provider_message_id)
  values (p_tenant, auth.uid(), p_channel, left(p_text, 8000), p_kind, coalesce(p_extracted, '{}'::jsonb), p_customer,
    p_confidence, nullif(current_setting('app.provider_message_id', true), ''))
  on conflict (provider_message_id) where provider_message_id is not null do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.capture_drafts where provider_message_id = current_setting('app.provider_message_id', true);
  end if;
  return v_id;
end;
$$;

-- Confirm with the reviewer's edits (p overrides the extracted fields). Creates the real record
-- through the normal functions, so their permission checks and audit apply unchanged.
create function public.confirm_capture(p_draft uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_d public.capture_drafts;
  v_data jsonb;
  v_customer uuid;
  v_id uuid;
  v_type text;
begin
  select * into v_d from public.capture_drafts where id = p_draft for update;
  if v_d.id is null or v_d.user_id <> auth.uid() then
    raise exception 'draft not found' using errcode = 'P0002';
  end if;
  if v_d.status <> 'pending' then
    return jsonb_build_object('type', v_d.result_type, 'id', v_d.result_id);  -- double confirm: same result
  end if;
  v_data := v_d.extracted || coalesce(p, '{}'::jsonb);
  v_customer := coalesce((app.clean(v_data ->> 'customer_id'))::uuid, v_d.customer_id);
  perform set_config('app.channel', case when v_d.channel = 'web' then 'ai' else v_d.channel end, true);

  if coalesce(v_data ->> 'kind', v_d.kind) = 'enquiry' then
    v_type := 'enquiry';
    v_id := public.create_enquiry(v_d.tenant_id, jsonb_build_object(
      'customer_id', v_customer,
      'prospect_name', case when v_customer is null then coalesce(app.clean(v_data ->> 'prospect_name'), app.clean(v_data ->> 'customer_name')) end,
      'prospect_phone', case when v_customer is null then app.clean(v_data ->> 'customer_phone') end,
      'source', case when v_d.channel = 'web' then 'other' else 'whatsapp' end,
      'requirement', coalesce(app.clean(v_data ->> 'requirement'), left(v_d.source_text, 500)),
      'expected_value_paise', (v_data ->> 'expected_value_paise')::bigint,
      'next_follow_up_on', coalesce((v_data ->> 'follow_up_date')::date, app.tenant_today(v_d.tenant_id) + 1),
      'lines', coalesce(v_data -> 'lines', '[]'::jsonb)));
  elsif coalesce(v_data ->> 'kind', v_d.kind) = 'promise' then
    v_type := 'promise';
    if v_customer is null then
      raise exception 'choose the customer' using errcode = '22023';
    end if;
    v_id := public.create_promise(v_customer, (v_data ->> 'promise_date')::date, (v_data ->> 'promise_amount_paise')::bigint,
      coalesce(app.clean(v_data ->> 'note'), left(v_d.source_text, 500)), null);
  elsif coalesce(v_data ->> 'kind', v_d.kind) = 'note' then
    v_type := 'note';
    if v_customer is null then
      raise exception 'choose the customer' using errcode = '22023';
    end if;
    v_id := public.log_activity(v_customer, 'note', null, coalesce(app.clean(v_data ->> 'note'), left(v_d.source_text, 2000)),
      (v_data ->> 'follow_up_date')::date, null);
  else
    raise exception 'choose what this is' using errcode = '22023';
  end if;

  update public.capture_drafts set status = 'confirmed', decided_at = now(), result_type = v_type, result_id = v_id,
    customer_id = v_customer, extracted = v_data
  where id = p_draft;
  return jsonb_build_object('type', v_type, 'id', v_id);
end;
$$;

create function public.discard_capture(p_draft uuid) returns void
language sql security definer set search_path = '' as $$
  update public.capture_drafts set status = 'discarded', decided_at = now()
  where id = p_draft and user_id = auth.uid() and status = 'pending'
$$;

create function public.log_ai_request(p_tenant uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if not app.is_member(p_tenant) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  insert into public.ai_requests (tenant_id, user_id, feature, provider, model, latency_ms, input_tokens, output_tokens, status, error, draft_id)
  values (p_tenant, auth.uid(), p ->> 'feature', p ->> 'provider', p ->> 'model', (p ->> 'latency_ms')::int,
    (p ->> 'input_tokens')::int, (p ->> 'output_tokens')::int, p ->> 'status', left(p ->> 'error', 500), (app.clean(p ->> 'draft_id'))::uuid)
  returning id into v_id;
  return v_id;
end;
$$;

create function public.rate_ai_request(p_draft uuid, p_feedback smallint) returns void
language sql security definer set search_path = '' as $$
  update public.ai_requests set feedback = p_feedback
  where draft_id = p_draft and exists (select 1 from public.capture_drafts d where d.id = p_draft and d.user_id = auth.uid())
$$;

-- The staff bot acts *as* the verified user: these run the user functions above with that
-- user's identity, so permissions are exactly what the person has on the web (WA-01, AI-01).
create function app.act_as(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_user::text, true);
end;
$$;

create function public.worker_capture(p_key text, p_user uuid, p_tenant uuid, p_channel text, p_text text, p_kind text,
  p_extracted jsonb, p_customer uuid, p_confidence numeric, p_provider_id text, p_ai jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform app.require_worker(p_key);
  perform app.act_as(p_user);
  perform set_config('app.provider_message_id', coalesce(p_provider_id, ''), true);
  v_id := public.create_capture_draft(p_tenant, p_channel, p_text, p_kind, p_extracted, p_customer, p_confidence);
  if p_ai is not null then
    perform public.log_ai_request(p_tenant, p_ai || jsonb_build_object('draft_id', v_id));
  end if;
  return v_id;
end;
$$;

create function public.worker_decide_capture(p_key text, p_user uuid, p_draft uuid, p_confirm boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_worker(p_key);
  perform app.act_as(p_user);
  if p_confirm then
    return public.confirm_capture(p_draft, null);
  end if;
  perform public.discard_capture(p_draft);
  return jsonb_build_object('type', 'discarded');
end;
$$;

-- Customers and items the extractor's names are matched against (for this user's company).
create function public.worker_capture_context(p_key text, p_user uuid, p_tenant uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_worker(p_key);
  if not app.can_capture(p_user, p_tenant) then
    return null;
  end if;
  return jsonb_build_object(
    'today', app.tenant_today(p_tenant),
    'customers', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'city', c.city,
        'phones', (select coalesce(jsonb_agg(cc.phone), '[]'::jsonb) from public.customer_contacts cc
                   where cc.customer_id = c.id and cc.archived_at is null and cc.phone is not null)))
      from public.customers c where c.tenant_id = p_tenant and c.archived_at is null), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'unit', i.unit))
      from public.items i where i.tenant_id = p_tenant and i.archived_at is null), '[]'::jsonb));
end;
$$;

-- Low-stock items for the worker's store digest/notifications are raised in post_movement.

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on all functions in schema app from public;
grant execute on function app.is_member(uuid), app.member_role(uuid), app.has_permission(uuid, text),
  app.tenant_today(uuid), app.normalize_name(text) to authenticated;

revoke all on function
  public.record_stock_movement(uuid, jsonb), public.save_item_unit(uuid, text, numeric),
  public.record_dispatch(uuid, jsonb), public.reverse_dispatch(uuid, text), public.create_order_link(uuid, text, integer),
  public.public_order(text, text), public.worker_attach_order_link(text, uuid, text),
  public.create_capture_draft(uuid, text, text, text, jsonb, uuid, numeric), public.confirm_capture(uuid, jsonb),
  public.discard_capture(uuid), public.log_ai_request(uuid, jsonb), public.rate_ai_request(uuid, smallint),
  public.worker_capture(text, uuid, uuid, text, text, text, jsonb, uuid, numeric, text, jsonb),
  public.worker_decide_capture(text, uuid, uuid, boolean), public.worker_capture_context(text, uuid, uuid)
from public;
grant execute on function
  public.record_stock_movement(uuid, jsonb), public.save_item_unit(uuid, text, numeric),
  public.record_dispatch(uuid, jsonb), public.reverse_dispatch(uuid, text), public.create_order_link(uuid, text, integer),
  public.create_capture_draft(uuid, text, text, text, jsonb, uuid, numeric), public.confirm_capture(uuid, jsonb),
  public.discard_capture(uuid), public.log_ai_request(uuid, jsonb), public.rate_ai_request(uuid, smallint)
to authenticated;
grant execute on function
  public.public_order(text, text), public.worker_attach_order_link(text, uuid, text),
  public.worker_capture(text, uuid, uuid, text, text, text, jsonb, uuid, numeric, text, jsonb),
  public.worker_decide_capture(text, uuid, uuid, boolean), public.worker_capture_context(text, uuid, uuid)
to anon, authenticated;
