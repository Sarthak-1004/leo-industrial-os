-- Leo Industrial OS — Phase 8 (R2 Intelligence)
-- (PRD 9.12 INV-12, 9.16 AI-06/07/08, 9.15 DASH-06, 9.2 TALLY-10, customer portal, camera barcode scan)
--
-- Every number shown to a user comes from deterministic SQL. AI only phrases answers from what
-- these functions return, and never writes (AI-01). Recommendations explain their evidence.

-- ---------------------------------------------------------------------------
-- Item and company settings
-- ---------------------------------------------------------------------------
alter table public.items add column lead_time_days integer not null default 7 check (lead_time_days between 0 and 365);
alter table public.items add column barcode text check (barcode is null or barcode ~ '^[0-9A-Za-z.\-]{4,64}$');
alter table public.items add column tally_name text check (tally_name is null or char_length(tally_name) <= 200);
create unique index items_barcode_key on public.items (tenant_id, barcode) where barcode is not null;
-- Days of consumption a reorder should cover after the supplier's lead time.
alter table public.tenants add column reorder_cover_days integer not null default 30 check (reorder_cover_days between 7 and 180);

-- Barcode, lead time and Tally stock-item name (INV-12, camera scan, TALLY-10).
create function public.set_item_details(p_item uuid, p jsonb) returns void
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
  update public.items set
    barcode = app.clean(p ->> 'barcode'),
    lead_time_days = coalesce((p ->> 'lead_time_days')::int, lead_time_days),
    tally_name = app.clean(p ->> 'tally_name')
  where id = p_item;
end;
$$;

-- ---------------------------------------------------------------------------
-- INV-12: reorder suggestions. Never creates a PO; every figure is shown with the formula.
--   avg_daily      = consumption (dispatches net of reversals, issues, job-work consumption) in the last 90 days / 90
--   projected      = on hand + incoming (open POs) − open sales-order demand
--   reorder_point  = avg_daily × lead time + minimum stock
--   suggested_qty  = avg_daily × (lead time + cover days) + minimum stock − projected   (when projected < reorder point)
-- ---------------------------------------------------------------------------
create view public.reorder_suggestions with (security_invoker = true) as
select b.*,
  (b.on_hand + b.incoming - b.open_demand)::numeric(18, 3) as projected,
  ceil(b.avg_daily * b.lead_time_days + coalesce(b.min_stock, 0))::numeric(18, 3) as reorder_point,
  case when b.avg_daily > 0 then floor(greatest(b.on_hand, 0) / b.avg_daily)::integer end as days_of_cover,
  case when (b.on_hand + b.incoming - b.open_demand) < ceil(b.avg_daily * b.lead_time_days + coalesce(b.min_stock, 0))
         or (b.on_hand + b.incoming - b.open_demand) < 0
    then greatest(ceil(b.avg_daily * (b.lead_time_days + b.cover_days) + coalesce(b.min_stock, 0)
                       - (b.on_hand + b.incoming - b.open_demand)), 0)
    else 0 end::numeric(18, 3) as suggested_qty,
  ((b.on_hand + b.incoming - b.open_demand) < ceil(b.avg_daily * b.lead_time_days + coalesce(b.min_stock, 0))
    or (b.on_hand + b.incoming - b.open_demand) < 0) as needs_reorder
from (
  select s.item_id, s.tenant_id, s.name, s.sku, s.unit, s.min_stock, i.lead_time_days, t.reorder_cover_days as cover_days,
    s.on_hand, s.on_order as open_demand,
    coalesce(inc.incoming, 0)::numeric(18, 3) as incoming,
    greatest(coalesce(us.used_90d, 0), 0)::numeric(18, 3) as used_90d,
    coalesce(us.movements_90d, 0)::integer as movements_90d,
    round(greatest(coalesce(us.used_90d, 0), 0) / 90.0, 3) as avg_daily,
    lp.supplier_id as last_supplier_id, lp.rate_paise as last_rate_paise, lp.unit as last_unit, lp.order_date as last_po_date
  from public.item_stock s
  join public.items i on i.id = s.item_id
  join public.tenants t on t.id = s.tenant_id
  left join lateral (
    select -sum(m.qty_base) as used_90d, count(*) as movements_90d from public.stock_movements m
    where m.item_id = s.item_id and m.movement_type in ('dispatch', 'dispatch_reversal', 'issue', 'jobwork_consumed')
      and m.occurred_at >= now() - interval '90 days') us on true
  left join lateral (
    select sum((l.qty - l.received_qty) * coalesce(case when lower(l.unit) = lower(i.unit) then 1 end, u.factor)) as incoming
    from public.purchase_order_lines l
    join public.purchase_orders p on p.id = l.po_id
    left join public.item_units u on u.item_id = l.item_id and lower(u.unit) = lower(l.unit)
    where l.item_id = s.item_id and p.status in ('approved', 'sent', 'partially_received') and l.received_qty < l.qty) inc on true
  left join lateral (
    select p.supplier_id, l.rate_paise, l.unit, p.order_date from public.purchase_order_lines l
    join public.purchase_orders p on p.id = l.po_id
    where l.item_id = s.item_id and p.status <> 'cancelled'
    order by p.order_date desc, p.created_at desc limit 1) lp on true
  where s.archived_at is null
) b;

-- ---------------------------------------------------------------------------
-- AI-07: next-best actions for the caller. Deterministic, permission-aware, with evidence and a
-- confidence level. Runs as the caller (RLS applies to every view used).
-- ---------------------------------------------------------------------------
create function public.next_best_actions(p_tenant uuid, p_limit integer default 20) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  v_today date := app.tenant_today(p_tenant);
  v_out jsonb := '[]'::jsonb;
begin
  if not app.is_member(p_tenant) then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  if app.has_permission(p_tenant, 'receivables.view') then
    -- Who to chase: overdue customers, weighted by age and broken promises.
    v_out := v_out || coalesce((select jsonb_agg(x.a) from (
      select jsonb_build_object('kind', 'chase', 'id', cb.customer_id, 'title', cb.name, 'href', '/customers/' || cb.customer_id,
        'priority', (50 + least(30, cb.oldest_days / 4) + case when bp.n > 0 then 15 else 0 end)::int,
        'confidence', case when bp.n > 0 or cb.oldest_days > 60 then 'high' else 'medium' end,
        'evidence', jsonb_build_object('overdue_paise', cb.overdue_paise, 'oldest_days', cb.oldest_days,
          'overdue_invoices', cb.overdue_invoices, 'broken_promises', bp.n, 'last_contact_days', lc.days)) as a
      from public.customer_balances cb
      cross join lateral (select count(*)::int as n from public.promise_status ps where ps.customer_id = cb.customer_id
                          and ps.effective_status = 'broken' and ps.promised_on >= v_today - 30) bp
      left join lateral (select (v_today - max(ca.occurred_at)::date) as days from public.collection_activities ca
                         where ca.customer_id = cb.customer_id) lc on true
      where cb.tenant_id = p_tenant and cb.overdue_paise > 0 and cb.archived_at is null
      order by cb.priority desc limit 10) x), '[]'::jsonb);

    -- MSME 43B(h) deadlines within 7 days.
    v_out := v_out || coalesce((select jsonb_agg(x.a) from (
      select jsonb_build_object('kind', 'msme', 'id', b.customer_id, 'title', c.name, 'href', '/customers/' || b.customer_id,
        'priority', (95 - greatest(min(b.msme_deadline) - v_today, 0))::int, 'confidence', 'high',
        'evidence', jsonb_build_object('deadline', min(b.msme_deadline), 'amount_paise', sum(b.balance_paise))) as a
      from public.receivable_balances b join public.customers c on c.id = b.customer_id
      where b.tenant_id = p_tenant and b.status in ('open', 'part_paid') and b.msme_deadline is not null
        and b.msme_deadline <= v_today + 7
      group by b.customer_id, c.name order by min(b.msme_deadline) limit 5) x), '[]'::jsonb);

    -- Promises due today: call to confirm.
    v_out := v_out || coalesce((select jsonb_agg(x.a) from (
      select jsonb_build_object('kind', 'promise_today', 'id', p.customer_id, 'title', c.name, 'href', '/customers/' || p.customer_id,
        'priority', 75, 'confidence', 'high', 'evidence', jsonb_build_object('amount_paise', p.amount_paise)) as a
      from public.payment_promises p join public.customers c on c.id = p.customer_id
      where p.tenant_id = p_tenant and p.status = 'open' and p.promised_on = v_today limit 10) x), '[]'::jsonb);
  end if;

  if app.has_permission(p_tenant, 'enquiries.view') then
    v_out := v_out || coalesce((select jsonb_agg(x.a) from (
      select jsonb_build_object('kind', 'follow_up', 'id', e.id, 'title', coalesce(c.name, e.prospect_name, e.number),
        'href', '/sales/enquiries/' || e.id,
        'priority', (55 + least(20, (v_today - e.next_follow_up_on) * 2))::int,
        'confidence', case when e.owner_id = auth.uid() then 'high' else 'medium' end,
        'evidence', jsonb_build_object('due', e.next_follow_up_on, 'days_late', v_today - e.next_follow_up_on, 'stage', e.stage,
          'number', e.number)) as a
      from public.enquiries e left join public.customers c on c.id = e.customer_id
      where e.tenant_id = p_tenant and e.stage in ('new', 'contacted', 'qualified', 'quotation_sent', 'negotiation')
        and e.next_follow_up_on <= v_today
      order by e.next_follow_up_on limit 10) x), '[]'::jsonb);
  end if;

  if app.has_permission(p_tenant, 'quotations.view') then
    v_out := v_out || coalesce((select jsonb_agg(x.a) from (
      select jsonb_build_object('kind', 'quote_expiring', 'id', q.id, 'title', c.name, 'href', '/sales/quotations/' || q.id,
        'priority', (62 - (q.valid_until - v_today))::int, 'confidence', 'high',
        'evidence', jsonb_build_object('number', q.number, 'valid_until', q.valid_until, 'total_paise', q.total_paise)) as a
      from public.quotations q join public.customers c on c.id = q.customer_id
      where q.tenant_id = p_tenant and q.status = 'sent' and q.valid_until between v_today and v_today + 3
      order by q.valid_until limit 10) x), '[]'::jsonb);
  end if;

  if app.has_permission(p_tenant, 'orders.view') then
    v_out := v_out || coalesce((select jsonb_agg(x.a) from (
      select jsonb_build_object('kind', 'delayed_order', 'id', o.id, 'title', c.name, 'href', '/sales/orders/' || o.id,
        'priority', (65 + least(20, v_today - o.requested_date))::int, 'confidence', 'high',
        'evidence', jsonb_build_object('number', o.number, 'requested_date', o.requested_date, 'days_late', v_today - o.requested_date,
          'status', o.status)) as a
      from public.order_status o join public.customers c on c.id = o.customer_id
      where o.tenant_id = p_tenant and o.is_delayed
      order by o.requested_date limit 10) x), '[]'::jsonb);
  end if;

  if app.has_permission(p_tenant, 'inventory.view') then
    -- What to reorder. Confidence depends on how much movement history there is.
    v_out := v_out || coalesce((select jsonb_agg(x.a) from (
      select jsonb_build_object('kind', 'reorder', 'id', r.item_id, 'title', r.name, 'href', '/reports/reorder#' || r.item_id,
        'priority', (60 + case when r.days_of_cover is not null and r.days_of_cover < r.lead_time_days then 20 else 0 end
                         + case when r.projected < 0 then 10 else 0 end)::int,
        'confidence', case when r.movements_90d >= 10 then 'high' when r.movements_90d >= 3 then 'medium' else 'low' end,
        'evidence', jsonb_build_object('on_hand', r.on_hand, 'projected', r.projected, 'reorder_point', r.reorder_point,
          'suggested_qty', r.suggested_qty, 'unit', r.unit, 'days_of_cover', r.days_of_cover, 'lead_time_days', r.lead_time_days,
          'movements_90d', r.movements_90d)) as a
      from public.reorder_suggestions r
      where r.tenant_id = p_tenant and r.needs_reorder
      order by r.days_of_cover nulls last limit 10) x), '[]'::jsonb);

    -- Job-work goods near the statutory return deadline (JOB-04).
    v_out := v_out || coalesce((select jsonb_agg(x.a) from (
      select jsonb_build_object('kind', 'jobwork_deadline', 'id', j.challan_id, 'title', j.supplier_name, 'href', '/job-work/' || j.challan_id,
        'priority', 90, 'confidence', 'high',
        'evidence', jsonb_build_object('number', j.number, 'item', j.item_name, 'pending', j.pending_base, 'unit', j.base_unit,
          'deadline', j.return_deadline)) as a
      from public.job_work_pending j
      where j.tenant_id = p_tenant and j.deadline_near
      order by j.return_deadline limit 10) x), '[]'::jsonb);
  end if;

  if app.has_permission(p_tenant, 'purchasing.view') then
    v_out := v_out || coalesce((select jsonb_agg(x.a) from (
      select jsonb_build_object('kind', 'po_overdue', 'id', p.id, 'title', s.name, 'href', '/purchasing/orders/' || p.id,
        'priority', (50 + least(20, v_today - p.expected_date))::int, 'confidence', 'high',
        'evidence', jsonb_build_object('number', p.number, 'expected_date', p.expected_date, 'days_late', v_today - p.expected_date)) as a
      from public.purchase_order_status p join public.suppliers s on s.id = p.supplier_id
      where p.tenant_id = p_tenant and p.is_overdue
      order by p.expected_date limit 10) x), '[]'::jsonb);
  end if;

  return coalesce((select jsonb_agg(e order by (e ->> 'priority')::int desc, e ->> 'title')
                   from (select e from jsonb_array_elements(v_out) e
                         order by (e ->> 'priority')::int desc, e ->> 'title' limit greatest(least(p_limit, 100), 1)) s), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- AI-06/08: Q&A logging. The question text is not stored; the sources (which deterministic
-- queries were used, with their date range) are, so answers can be audited.
-- ---------------------------------------------------------------------------
alter table public.ai_requests drop constraint ai_requests_feature_check;
alter table public.ai_requests add constraint ai_requests_feature_check check (feature in ('capture_extract', 'voice_transcribe', 'qa'));
alter table public.ai_requests add column sources jsonb;
create policy ai_requests_own on public.ai_requests for select to authenticated using (user_id = auth.uid());

create or replace function public.log_ai_request(p_tenant uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if not app.is_member(p_tenant) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  insert into public.ai_requests (tenant_id, user_id, feature, provider, model, latency_ms, input_tokens, output_tokens, status, error,
    draft_id, sources)
  values (p_tenant, auth.uid(), p ->> 'feature', p ->> 'provider', p ->> 'model', (p ->> 'latency_ms')::int,
    (p ->> 'input_tokens')::int, (p ->> 'output_tokens')::int, p ->> 'status', left(p ->> 'error', 500), (app.clean(p ->> 'draft_id'))::uuid,
    case when jsonb_typeof(p -> 'sources') = 'array' and jsonb_array_length(p -> 'sources') <= 20 then p -> 'sources' end)
  returning id into v_id;
  return v_id;
end;
$$;

-- 👍/👎 on one's own answer.
create function public.rate_ai_answer(p_request uuid, p_feedback smallint) returns void
language sql security definer set search_path = '' as $$
  update public.ai_requests set feedback = p_feedback
  where id = p_request and user_id = auth.uid() and feature = 'qa' and p_feedback in (-1, 1)
$$;

-- Abuse guard for Q&A: questions by this user in the last hour.
create function public.my_ai_questions_last_hour(p_tenant uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.ai_requests
  where tenant_id = p_tenant and user_id = auth.uid() and feature = 'qa' and created_at > now() - interval '1 hour'
$$;

-- ---------------------------------------------------------------------------
-- DASH-06: scheduled reports on WhatsApp (staff bot), per member.
-- ---------------------------------------------------------------------------
create table public.report_schedules (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  report       text not null check (report in ('collections', 'sales', 'stock', 'actions')),
  frequency    text not null default 'weekly' check (frequency in ('daily', 'weekly')),
  weekday      integer not null default 1 check (weekday between 1 and 7),
  send_time    time not null default '08:00',
  active       boolean not null default true,
  last_sent_on date,
  created_at   timestamptz not null default now(),
  unique (tenant_id, user_id, report)
);
alter table public.report_schedules enable row level security;
create policy report_schedules_select on public.report_schedules for select to authenticated
  using (user_id = auth.uid() or app.has_permission(tenant_id, 'settings.manage'));
revoke all on public.report_schedules from anon, authenticated;
grant select on public.report_schedules to authenticated;

alter table public.messages drop constraint messages_kind_check;
alter table public.messages add constraint messages_kind_check
  check (kind in ('reminder', 'statement', 'digest', 'alert', 'bot_reply', 'inbound', 'consent_reply', 'dispatch', 'report'));

create function app.report_permission(p_report text) returns text
language sql immutable set search_path = '' as $$
  select case p_report when 'collections' then 'receivables.view' when 'sales' then 'orders.view'
    when 'stock' then 'inventory.view' else 'reports.view' end
$$;

create function public.save_report_schedule(p_tenant uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_report text := p ->> 'report';
  v_id uuid;
begin
  perform app.require_permission(p_tenant, 'reports.view');
  if v_report not in ('collections', 'sales', 'stock', 'actions') then
    raise exception 'unknown report' using errcode = '22023';
  end if;
  perform app.require_permission(p_tenant, app.report_permission(v_report));
  insert into public.report_schedules (tenant_id, user_id, report, frequency, weekday, send_time, active)
  values (p_tenant, auth.uid(), v_report, coalesce(p ->> 'frequency', 'weekly'), coalesce((p ->> 'weekday')::int, 1),
    coalesce((p ->> 'send_time')::time, '08:00'), coalesce((p ->> 'active')::boolean, true))
  on conflict (tenant_id, user_id, report) do update set frequency = excluded.frequency, weekday = excluded.weekday,
    send_time = excluded.send_time, active = excluded.active
  returning id into v_id;
  return v_id;
end;
$$;

-- The figures for one report, as of today (computed for the recipient's permissions).
create function app.report_params(p_tenant uuid, p_report text, p_days integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := app.tenant_today(p_tenant);
  v_from date := v_today - p_days;
  v_name text := (select name from public.tenants where id = p_tenant);
begin
  if p_report = 'collections' then
    return jsonb_build_object('company', v_name, 'date', v_today, 'period_days', p_days,
      'summary', public.collections_summary(p_tenant),
      'collected_paise', (select coalesce(sum(amount_paise), 0) from public.receipts
        where tenant_id = p_tenant and status <> 'cancelled' and matched_receipt_id is null and received_on > v_from and received_on <= v_today),
      'top', coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'overdue_paise', x.overdue_paise, 'days', x.oldest_days))
        from (select * from public.customer_balances where tenant_id = p_tenant and overdue_paise > 0 and archived_at is null
              order by priority desc limit 3) x), '[]'::jsonb));
  elsif p_report = 'sales' then
    return jsonb_build_object('company', v_name, 'date', v_today, 'period_days', p_days,
      'enquiries', (select count(*) from public.enquiries where tenant_id = p_tenant and created_at::date > v_from),
      'quotes', (select count(*) from public.quotations where tenant_id = p_tenant and status in ('sent', 'accepted', 'rejected', 'superseded')
        and quote_date > v_from),
      'orders_paise', (select coalesce(sum(total_paise), 0) from public.sales_orders where tenant_id = p_tenant
        and status not in ('draft', 'cancelled') and order_date > v_from),
      'orders', (select count(*) from public.sales_orders where tenant_id = p_tenant and status not in ('draft', 'cancelled') and order_date > v_from),
      'dispatches', (select count(*) from public.dispatches where tenant_id = p_tenant and reversed_at is null and dispatch_date > v_from),
      'delayed', (select count(*) from public.order_status where tenant_id = p_tenant and is_delayed));
  elsif p_report = 'stock' then
    return jsonb_build_object('company', v_name, 'date', v_today,
      'low', (select count(*) from public.item_stock where tenant_id = p_tenant and is_low and archived_at is null),
      'reorder', (select count(*) from public.reorder_suggestions where tenant_id = p_tenant and needs_reorder),
      'reorder_items', coalesce((select string_agg(x.name, ', ') from (select name from public.reorder_suggestions
        where tenant_id = p_tenant and needs_reorder order by days_of_cover nulls last limit 3) x), ''),
      'expiring', (select count(*) from public.batch_stock where tenant_id = p_tenant and on_hand > 0 and expiry_date is not null
        and expiry_date <= v_today + 30),
      'jobwork_near', (select count(distinct challan_id) from public.job_work_pending where tenant_id = p_tenant and deadline_near));
  end if;
  return jsonb_build_object('company', v_name, 'date', v_today,
    'actions', coalesce((select string_agg(e ->> 'title', '; ') from (select e from jsonb_array_elements(public.next_best_actions(p_tenant, 5)) e) x), ''),
    'action_count', jsonb_array_length(public.next_best_actions(p_tenant, 100)));
end;
$$;

-- Worker: queue due reports. Runs every few minutes; each schedule is sent at most once a day.
create function public.worker_tick_reports(p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_s record;
  v_today date;
  v_count integer := 0;
begin
  perform app.require_worker(p_key);
  perform set_config('app.channel', 'system', true);
  for v_s in
    select r.*, t.timezone, p.phone, p.preferred_locale
    from public.report_schedules r
    join public.tenants t on t.id = r.tenant_id
    join public.memberships m on m.tenant_id = r.tenant_id and m.user_id = r.user_id and m.status = 'active'
    join public.profiles p on p.id = r.user_id
    where r.active and p.phone is not null
  loop
    v_today := app.tenant_today(v_s.tenant_id);
    continue when v_s.last_sent_on is not distinct from v_today;
    continue when (now() at time zone v_s.timezone)::time < v_s.send_time;
    continue when v_s.frequency = 'weekly' and extract(isodow from v_today)::int <> v_s.weekday;
    continue when not app.user_has_permission(v_s.user_id, v_s.tenant_id, app.report_permission(v_s.report));
    -- Figures are computed as the recipient, so permission-aware functions see what they may see.
    perform app.act_as(v_s.user_id);
    insert into public.messages (tenant_id, sender, kind, template, language, params, to_phone, user_id, dedupe_key)
    values (v_s.tenant_id, 'bot', 'report', 'report_' || v_s.report, v_s.preferred_locale,
      app.report_params(v_s.tenant_id, v_s.report, case when v_s.frequency = 'daily' then 1 else 7 end),
      v_s.phone, v_s.user_id, 'report:' || v_s.id || ':' || v_today)
    on conflict (tenant_id, dedupe_key) where dedupe_key is not null do nothing;
    update public.report_schedules set last_sent_on = v_today where id = v_s.id;
    v_count := v_count + 1;
  end loop;
  perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('reports', v_count);
end;
$$;

-- ---------------------------------------------------------------------------
-- Customer portal: one expiring link per customer with statement, orders, quotations, payments.
-- ---------------------------------------------------------------------------
alter table public.share_links drop constraint share_links_kind_check;
alter table public.share_links add constraint share_links_kind_check check (kind in ('statement', 'quotation', 'order', 'purchase_order', 'portal'));
alter table public.share_links add constraint share_links_portal_check check (kind <> 'portal' or customer_id is not null);

create function public.create_portal_link(p_customer uuid, p_token_hash text, p_days integer default 90) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid := app.customer_tenant(p_customer);
  v_id uuid;
begin
  perform app.require_permission(v_tenant, 'receivables.view');
  perform app.require_permission(v_tenant, 'customers.view');
  if p_days not between 1 and 180 then
    raise exception 'invalid validity period' using errcode = '22023';
  end if;
  insert into public.share_links (tenant_id, customer_id, kind, token_hash, expires_at, created_by)
  values (v_tenant, p_customer, 'portal', p_token_hash, now() + make_interval(days => p_days), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create function public.public_portal(p_token text, p_ip_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_link public.share_links;
  v_today date;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    return null;
  end if;
  select * into v_link from public.share_links
  where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') and kind = 'portal'
    and revoked_at is null and expires_at > now();
  if v_link.id is null then
    return null;
  end if;
  update public.share_links set view_count = view_count + 1, last_viewed_at = now() where id = v_link.id;
  insert into public.share_link_views (link_id, ip_hash) values (v_link.id, left(p_ip_hash, 64));
  v_today := app.tenant_today(v_link.tenant_id);
  return (
    select jsonb_build_object(
      'company', t.name, 'company_gstin', t.gstin, 'company_address', t.address,
      'upi_vpa', t.upi_vpa, 'upi_payee_name', coalesce(t.upi_payee_name, t.name),
      'customer', c.name, 'customer_gstin', c.gstin, 'locale', c.preferred_locale, 'today', v_today, 'expires_at', v_link.expires_at,
      'invoices', coalesce((
        select jsonb_agg(jsonb_build_object('ref', b.invoice_ref, 'date', b.invoice_date, 'due', b.due_date,
          'amount_paise', b.amount_paise, 'balance_paise', b.balance_paise, 'days_overdue', b.days_overdue) order by b.due_date)
        from public.receivable_balances b where b.customer_id = c.id and b.status in ('open', 'part_paid')), '[]'::jsonb),
      'payments', coalesce((
        select jsonb_agg(jsonb_build_object('date', x.received_on, 'amount_paise', x.amount_paise, 'mode', x.mode, 'reference', x.reference)
                         order by x.received_on desc)
        from (select * from public.receipts r where r.customer_id = c.id and r.status <> 'cancelled' and r.matched_receipt_id is null
              order by r.received_on desc limit 10) x), '[]'::jsonb),
      'orders', coalesce((
        select jsonb_agg(jsonb_build_object('number', o.number, 'status', o.status, 'order_date', o.order_date,
          'requested_date', o.requested_date, 'total_paise', o.total_paise, 'customer_po_ref', o.customer_po_ref,
          'lines', (select jsonb_agg(jsonb_build_object('description', l.description, 'qty', l.qty, 'unit', l.unit, 'dispatched', l.dispatched_qty)
                                     order by l.position) from public.sales_order_lines l where l.order_id = o.id))
          order by o.order_date desc)
        from public.sales_orders o where o.customer_id = c.id and o.status <> 'draft'
          and (o.status in ('confirmed', 'in_progress', 'partially_dispatched', 'on_hold') or o.order_date >= v_today - 90)), '[]'::jsonb),
      'quotations', coalesce((
        select jsonb_agg(jsonb_build_object('number', q.number, 'version', q.version, 'status', q.status, 'quote_date', q.quote_date,
          'valid_until', q.valid_until, 'total_paise', q.total_paise) order by q.quote_date desc)
        from public.quotations q where q.customer_id = c.id and q.status in ('sent', 'accepted', 'rejected')
          and q.quote_date >= v_today - 90), '[]'::jsonb))
    from public.customers c join public.tenants t on t.id = c.tenant_id where c.id = v_link.customer_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- TALLY-10: write-back of receipts and sales orders, opt-in, owner/admin approval, idempotent.
-- Each voucher carries REMOTEID "leo-<kind>-<id>", so a repeated import alters rather than
-- duplicates. The connector writes only when the company enabled it here AND on the Tally PC.
-- ---------------------------------------------------------------------------
alter table public.tally_connectors add column writeback_enabled boolean not null default false;
alter table public.tally_connectors add column writeback_bank_ledger text check (writeback_bank_ledger is null or char_length(writeback_bank_ledger) <= 200);
alter table public.tally_connectors add column writeback_sales_ledger text check (writeback_sales_ledger is null or char_length(writeback_sales_ledger) <= 200);

create table public.tally_writebacks (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references public.tenants (id) on delete cascade,
  kind                 text not null check (kind in ('receipt', 'sales_order')),
  source_id            uuid not null,
  remote_id            text not null,
  status               text not null default 'pending'
                       check (status in ('pending', 'approved', 'sending', 'posted', 'failed', 'rejected')),
  payload              jsonb,
  requested_by         uuid references auth.users (id) on delete set null,
  requested_at         timestamptz not null default now(),
  decided_by           uuid references auth.users (id) on delete set null,
  decided_at           timestamptz,
  reason               text check (reason is null or char_length(reason) <= 500),
  attempts             integer not null default 0,
  locked_until         timestamptz,
  last_error           text,
  tally_voucher_number text,
  posted_at            timestamptz
);
-- Duplicate prevention: one live write-back per record.
create unique index tally_writebacks_source on public.tally_writebacks (tenant_id, kind, source_id) where status <> 'rejected';
create index tally_writebacks_queue on public.tally_writebacks (tenant_id, status);
alter table public.tally_writebacks enable row level security;
create policy tally_writebacks_select on public.tally_writebacks for select to authenticated
  using (app.has_permission(tenant_id, 'tally.manage') or requested_by = auth.uid());
revoke all on public.tally_writebacks from anon, authenticated;
grant select on public.tally_writebacks to authenticated;
create trigger tally_writebacks_audit after insert or update on public.tally_writebacks for each row execute function app.audit_row();

-- Reconciliation (TALLY-10): has a posted receipt come back from Tally and matched?
create view public.tally_writeback_status with (security_invoker = true) as
select w.*,
  case w.kind when 'receipt' then (select c.name from public.receipts r join public.customers c on c.id = r.customer_id where r.id = w.source_id)
              else (select c.name from public.sales_orders o join public.customers c on c.id = o.customer_id where o.id = w.source_id) end as party,
  case w.kind when 'receipt' then (select r.amount_paise from public.receipts r where r.id = w.source_id)
              else (select o.total_paise from public.sales_orders o where o.id = w.source_id) end as amount_paise,
  case w.kind when 'receipt' then (select coalesce(r.reference, r.received_on::text) from public.receipts r where r.id = w.source_id)
              else (select o.number from public.sales_orders o where o.id = w.source_id) end as source_label,
  (w.kind = 'receipt' and exists (select 1 from public.receipts t where t.matched_receipt_id = w.source_id)) as confirmed_in_tally,
  (w.status = 'posted' and w.kind = 'receipt' and w.posted_at < now() - interval '24 hours'
   and not exists (select 1 from public.receipts t where t.matched_receipt_id = w.source_id)) as needs_attention
from public.tally_writebacks w;
revoke all on public.tally_writeback_status from anon, authenticated;
grant select on public.tally_writeback_status to authenticated;

create function public.set_tally_writeback(p_tenant uuid, p_enabled boolean, p_bank_ledger text, p_sales_ledger text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_permission(p_tenant, 'tally.manage');
  update public.tally_connectors set writeback_enabled = coalesce(p_enabled, false),
    writeback_bank_ledger = app.clean(p_bank_ledger), writeback_sales_ledger = app.clean(p_sales_ledger)
  where tenant_id = p_tenant and revoked_at is null;
  if not found then
    raise exception 'connect Tally first' using errcode = '22023';
  end if;
end;
$$;

create function public.request_tally_writeback(p_tenant uuid, p_kind text, p_source uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_party text;
begin
  if p_kind = 'receipt' then
    perform app.require_permission(p_tenant, 'receipts.create');
    select c.tally_name into v_party from public.receipts r join public.customers c on c.id = r.customer_id
    where r.id = p_source and r.tenant_id = p_tenant and r.source = 'leo' and r.status <> 'cancelled';
    if not found then
      raise exception 'only a Leo receipt that is not cancelled can be sent to Tally' using errcode = '22023';
    end if;
    if exists (select 1 from public.receipts t where t.matched_receipt_id = p_source) then
      raise exception 'this receipt is already in Tally' using errcode = '22023';
    end if;
  elsif p_kind = 'sales_order' then
    perform app.require_permission(p_tenant, 'orders.edit');
    select c.tally_name into v_party from public.sales_orders o join public.customers c on c.id = o.customer_id
    where o.id = p_source and o.tenant_id = p_tenant and o.status not in ('draft', 'cancelled');
    if not found then
      raise exception 'only a confirmed order can be sent to Tally' using errcode = '22023';
    end if;
  else
    raise exception 'unknown write-back kind' using errcode = '22023';
  end if;
  if v_party is null then
    raise exception 'customer is not linked to a Tally ledger' using errcode = '22023';
  end if;
  insert into public.tally_writebacks (tenant_id, kind, source_id, remote_id, requested_by)
  values (p_tenant, p_kind, p_source, 'leo-' || p_kind || '-' || p_source, auth.uid())
  returning id into v_id;
  return v_id;
exception when unique_violation then
  raise exception 'already queued for Tally' using errcode = '23505';
end;
$$;

-- Approval snapshots exactly what will be written, so later edits in Leo cannot change it silently.
create function public.decide_tally_writeback(p_id uuid, p_approve boolean, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_w public.tally_writebacks;
  v_c public.tally_connectors;
  v_payload jsonb;
begin
  select * into v_w from public.tally_writebacks where id = p_id for update;
  if v_w.id is null then
    raise exception 'write-back not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_w.tenant_id, 'tally.manage');
  if v_w.status not in ('pending', 'failed') then
    raise exception 'this write-back was already decided' using errcode = '22023';
  end if;
  if not p_approve then
    if app.clean(p_reason) is null then
      raise exception 'a reason is required' using errcode = '22023';
    end if;
    update public.tally_writebacks set status = 'rejected', decided_by = auth.uid(), decided_at = now(), reason = app.clean(p_reason)
    where id = p_id;
    return;
  end if;
  select * into v_c from public.tally_connectors where tenant_id = v_w.tenant_id and revoked_at is null;
  if v_c.id is null or not v_c.writeback_enabled then
    raise exception 'Tally write-back is not enabled' using errcode = '22023';
  end if;
  if v_w.kind = 'receipt' then
    if v_c.writeback_bank_ledger is null then
      raise exception 'choose the bank or cash ledger for receipts first' using errcode = '22023';
    end if;
    select jsonb_build_object('date', r.received_on, 'party', c.tally_name, 'amount_paise', r.amount_paise, 'bank_ledger', v_c.writeback_bank_ledger,
      'mode', r.mode, 'reference', r.reference, 'narration', 'Leo receipt' || coalesce(' ' || r.reference, ''))
    into v_payload from public.receipts r join public.customers c on c.id = r.customer_id where r.id = v_w.source_id;
  else
    if v_c.writeback_sales_ledger is null then
      raise exception 'choose the sales ledger for orders first' using errcode = '22023';
    end if;
    select jsonb_build_object('date', o.order_date, 'number', o.number, 'party', c.tally_name, 'sales_ledger', v_c.writeback_sales_ledger,
      'due_date', o.requested_date, 'reference', o.customer_po_ref, 'total_paise', o.taxable_paise,
      'lines', (select jsonb_agg(jsonb_build_object('item', coalesce(i.tally_name, i.name, l.description), 'qty', l.qty, 'unit', l.unit,
                  'rate_paise', l.rate_paise, 'amount_paise', l.taxable_paise) order by l.position)
                from public.sales_order_lines l left join public.items i on i.id = l.item_id where l.order_id = o.id))
    into v_payload from public.sales_orders o join public.customers c on c.id = o.customer_id where o.id = v_w.source_id;
  end if;
  if v_payload is null or v_payload ->> 'party' is null then
    raise exception 'customer is not linked to a Tally ledger' using errcode = '22023';
  end if;
  update public.tally_writebacks set status = 'approved', payload = v_payload, decided_by = auth.uid(), decided_at = now(),
    reason = app.clean(p_reason), last_error = null, locked_until = null
  where id = p_id;
end;
$$;

-- Connector: claim approved write-backs (only when enabled), then report each result.
create function public.connector_claim_writebacks(p_key text, p_limit integer default 20) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_c public.tally_connectors := app.connector_for_key(p_key);
  v_ids uuid[];
begin
  if v_c.status <> 'active' or not v_c.writeback_enabled then
    return '[]'::jsonb;
  end if;
  select array_agg(id) into v_ids from (
    select id from public.tally_writebacks
    where tenant_id = v_c.tenant_id and (status = 'approved' or (status = 'sending' and locked_until < now()))
    order by decided_at limit greatest(least(p_limit, 50), 1) for update skip locked) x;
  if v_ids is null then
    return '[]'::jsonb;
  end if;
  update public.tally_writebacks set status = 'sending', attempts = attempts + 1, locked_until = now() + interval '10 minutes'
  where id = any (v_ids);
  return (select jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'remote_id', remote_id, 'payload', payload) order by decided_at)
          from public.tally_writebacks where id = any (v_ids));
end;
$$;

create function public.connector_report_writeback(p_key text, p_id uuid, p_ok boolean, p_voucher_number text, p_error text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_c public.tally_connectors := app.connector_for_key(p_key);
begin
  update public.tally_writebacks set
    status = case when p_ok then 'posted' else 'failed' end,
    tally_voucher_number = case when p_ok then left(app.clean(p_voucher_number), 60) end,
    posted_at = case when p_ok then now() end,
    last_error = case when p_ok then null else left(coalesce(p_error, 'unknown error'), 500) end,
    locked_until = null
  where id = p_id and tenant_id = v_c.tenant_id and status = 'sending';
  if not found then
    raise exception 'write-back not found' using errcode = 'P0002';
  end if;
  if not p_ok then
    perform app.notify(v_c.tenant_id, a, 'tally_writeback_failed', jsonb_build_object('error', left(p_error, 200)),
      '/settings/tally/writeback', 'twb_failed:' || p_id || ':' || (select attempts from public.tally_writebacks where id = p_id))
    from app.tenant_admins(v_c.tenant_id) a;
  end if;
end;
$$;

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'follow_up_due', 'promise_broken', 'collector_assigned', 'message_failed', 'customer_replied', 'customer_opted_out',
  'tally_stale', 'enquiry_assigned', 'enquiry_follow_up', 'quotation_viewed', 'low_stock', 'tally_writeback_failed'));

-- Heartbeat now also says whether write-backs are waiting (the connector only acts if enabled locally too).
create or replace function public.connector_heartbeat(p_key text, p_info jsonb) returns jsonb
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
    'timezone', (select timezone from public.tenants where id = v_c.tenant_id),
    'writeback_enabled', v_c.writeback_enabled,
    'writeback_pending', (select count(*) from public.tally_writebacks where tenant_id = v_c.tenant_id
                          and (status = 'approved' or (status = 'sending' and locked_until < now())))
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on all functions in schema app from public;
grant execute on function app.is_member(uuid), app.member_role(uuid), app.has_permission(uuid, text),
  app.tenant_today(uuid), app.normalize_name(text) to authenticated;

revoke all on public.reorder_suggestions from anon, authenticated;
grant select on public.reorder_suggestions to authenticated;

revoke all on function
  public.set_item_details(uuid, jsonb), public.next_best_actions(uuid, integer), public.log_ai_request(uuid, jsonb),
  public.rate_ai_answer(uuid, smallint), public.my_ai_questions_last_hour(uuid), public.save_report_schedule(uuid, jsonb),
  public.worker_tick_reports(text), public.create_portal_link(uuid, text, integer), public.public_portal(text, text),
  public.set_tally_writeback(uuid, boolean, text, text), public.request_tally_writeback(uuid, text, uuid),
  public.decide_tally_writeback(uuid, boolean, text), public.connector_claim_writebacks(text, integer),
  public.connector_report_writeback(text, uuid, boolean, text, text), public.connector_heartbeat(text, jsonb)
from public, anon;
grant execute on function
  public.set_item_details(uuid, jsonb), public.next_best_actions(uuid, integer), public.log_ai_request(uuid, jsonb),
  public.rate_ai_answer(uuid, smallint), public.my_ai_questions_last_hour(uuid), public.save_report_schedule(uuid, jsonb),
  public.create_portal_link(uuid, text, integer), public.set_tally_writeback(uuid, boolean, text, text),
  public.request_tally_writeback(uuid, text, uuid), public.decide_tally_writeback(uuid, boolean, text)
to authenticated;
grant execute on function public.public_portal(text, text), public.worker_tick_reports(text),
  public.connector_claim_writebacks(text, integer), public.connector_report_writeback(text, uuid, boolean, text, text),
  public.connector_heartbeat(text, jsonb)
to anon, authenticated;
