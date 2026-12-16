-- Leo Industrial OS — Phase 10: finish R1
-- (PRD DIG-02/04 role digests and the weekly owner summary, ORD-06 dispatch photos, COL-12/ENQ-07/DASH-05
--  reports, DASH-02/03 dashboard widgets and filters, PLAT-06 MFA, AI-04/ENQ-08 drafts, AI-05/DATA-03
--  import mapping, DATA-07 full export, TALLY-05 stock items)
--
-- Same security model as before: reads go through RLS, writes only through SECURITY DEFINER
-- functions that re-check identity, company and permission.

-- ===========================================================================
-- 1. Role digests (DIG-02) and the weekly owner summary (DIG-04)
-- ===========================================================================
-- Each member gets the digest for their role: owners/admins the owner digest, accounts the
-- "collect today" digest, sales their follow-ups and quotes, the store dispatches and stock.
create function app.digest_template(p_role text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_role in ('owner', 'admin') then 'owner_digest'
    when p_role in ('sales_manager', 'sales_executive') then 'sales_digest'
    when p_role in ('store', 'purchase') then 'store_digest'
    else 'accounts_digest'
  end
$$;

create function app.digest_default(p_role text) returns boolean
language sql immutable set search_path = '' as $$
  select p_role in ('owner', 'admin', 'accounts', 'sales_manager', 'sales_executive', 'store')
$$;

-- Digest figures for one member. Null when their role may not see what the digest is about,
-- so nobody receives data they could not open in the app (DIG-02 acceptance).
create function app.digest_params(p_tenant uuid, p_user uuid, p_role text, p_template text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_t public.tenants;
  v_today date := app.tenant_today(p_tenant);
  -- A sales executive sees their own pipeline; managers and owners see everyone's.
  v_all boolean := p_role <> 'sales_executive';
  v_orders boolean := app.user_has_permission(p_user, p_tenant, 'orders.view');
begin
  select * into v_t from public.tenants where id = p_tenant;
  if p_template in ('owner_digest', 'accounts_digest') then
    if not app.user_has_permission(p_user, p_tenant, 'receivables.view') then
      return null;
    end if;
    return jsonb_build_object(
      'company', v_t.name,
      'date', v_today,
      'summary', (select public.collections_summary(p_tenant)),
      'collected_yesterday_paise', (select coalesce(sum(amount_paise), 0) from public.receipts
        where tenant_id = p_tenant and status <> 'cancelled' and matched_receipt_id is null and received_on = v_today - 1),
      'top', coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'overdue_paise', x.overdue_paise, 'days', x.oldest_days))
                       from (select * from public.customer_balances cb
                             where cb.tenant_id = p_tenant and cb.overdue_paise > 0 and cb.archived_at is null
                               and (p_role in ('owner', 'admin') or cb.collector_id = p_user or cb.collector_id is null)
                             order by cb.priority desc limit 5) x), '[]'::jsonb),
      'tally_stale', v_t.tally_enabled and coalesce((select last_success_at < now() - interval '24 hours'
        from public.tally_connectors where tenant_id = p_tenant and revoked_at is null), false));
  elsif p_template = 'sales_digest' then
    if not app.user_has_permission(p_user, p_tenant, 'enquiries.view') then
      return null;
    end if;
    return jsonb_build_object(
      'company', v_t.name,
      'date', v_today,
      'followups', (select count(*) from public.enquiries e
        where e.tenant_id = p_tenant and e.stage not in ('won', 'lost', 'on_hold') and e.next_follow_up_on <= v_today
          and (v_all or e.owner_id = p_user)),
      'follow_list', coalesce((select string_agg(x.who, '; ') from (
          select coalesce(c.name, e.prospect_name) as who from public.enquiries e left join public.customers c on c.id = e.customer_id
          where e.tenant_id = p_tenant and e.stage not in ('won', 'lost', 'on_hold') and e.next_follow_up_on <= v_today
            and (v_all or e.owner_id = p_user)
          order by e.next_follow_up_on, e.expected_value_paise desc nulls last limit 5) x), ''),
      'quotes_expiring', (select count(*) from public.quotations q
        where q.tenant_id = p_tenant and q.status = 'sent' and q.valid_until between v_today and v_today + 3
          and (v_all or q.created_by = p_user)),
      'orders_due', case when v_orders then (select count(*) from public.sales_orders o
        where o.tenant_id = p_tenant and o.status in ('confirmed', 'in_progress', 'partially_dispatched')
          and o.requested_date <= v_today + 2 and (v_all or o.created_by = p_user)) else 0 end);
  elsif p_template = 'store_digest' then
    if not app.user_has_permission(p_user, p_tenant, 'inventory.view') then
      return null;
    end if;
    return jsonb_build_object(
      'company', v_t.name,
      'date', v_today,
      'dispatches_due', case when v_orders then (select count(*) from public.sales_orders o
        where o.tenant_id = p_tenant and o.status in ('confirmed', 'in_progress', 'partially_dispatched')
          and coalesce(o.requested_date, o.order_date) <= v_today) else 0 end,
      'due_list', case when v_orders then coalesce((select string_agg(x.label, '; ') from (
          select o.number || ' ' || c.name as label from public.sales_orders o join public.customers c on c.id = o.customer_id
          where o.tenant_id = p_tenant and o.status in ('confirmed', 'in_progress', 'partially_dispatched')
            and coalesce(o.requested_date, o.order_date) <= v_today
          order by coalesce(o.requested_date, o.order_date) limit 5) x), '') else '' end,
      'low', (select count(*) from public.item_stock where tenant_id = p_tenant and is_low and archived_at is null),
      'low_items', coalesce((select string_agg(x.name, ', ') from (
          select name from public.item_stock where tenant_id = p_tenant and is_low and archived_at is null
          order by on_hand / nullif(min_stock, 0) nulls first limit 3) x), ''),
      'jobwork_near', (select count(distinct challan_id) from public.job_work_pending where tenant_id = p_tenant and deadline_near));
  end if;
  return null;
end;
$$;

-- DIG-04: last week (Monday to Sunday) against the week before.
create function app.weekly_params(p_tenant uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with d as (select app.tenant_today(p_tenant) as today),
  live as (select r.amount_paise, r.received_on from public.receipts r
           where r.tenant_id = p_tenant and r.status <> 'cancelled' and r.matched_receipt_id is null),
  booked as (select o.total_paise, o.order_date from public.sales_orders o
             where o.tenant_id = p_tenant and o.status not in ('draft', 'cancelled')),
  enq as (select (e.created_at at time zone t.timezone)::date as day from public.enquiries e
          join public.tenants t on t.id = e.tenant_id where e.tenant_id = p_tenant)
  select jsonb_build_object(
    'company', (select name from public.tenants where id = p_tenant),
    'week_from', d.today - 7, 'week_to', d.today - 1,
    'summary', public.collections_summary(p_tenant),
    'collected_week_paise', (select coalesce(sum(amount_paise), 0) from live where received_on between d.today - 7 and d.today - 1),
    'collected_prev_paise', (select coalesce(sum(amount_paise), 0) from live where received_on between d.today - 14 and d.today - 8),
    'orders_week_paise', (select coalesce(sum(total_paise), 0) from booked where order_date between d.today - 7 and d.today - 1),
    'orders_prev_paise', (select coalesce(sum(total_paise), 0) from booked where order_date between d.today - 14 and d.today - 8),
    'enquiries_week', (select count(*) from enq where day between d.today - 7 and d.today - 1),
    'enquiries_prev', (select count(*) from enq where day between d.today - 14 and d.today - 8))
  from d
$$;

-- worker_tick (Phase 4) with role digests and the Monday summary. Everything else is unchanged.
create or replace function public.worker_tick(p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_t record;
  v_c record;
  v_m record;
  v_today date;
  v_row public.messages;
  v_reminders integer := 0;
  v_digests integer := 0;
  v_notes integer := 0;
  v_params jsonb;
begin
  perform app.require_worker(p_key);
  perform set_config('app.channel', 'system', true);

  for v_t in select * from public.tenants loop
    v_today := app.tenant_today(v_t.id);

    -- COL-07 cadence reminders: one message per customer per day, listing the invoices due.
    if v_t.reminders_active and v_t.wa_phone_number_id is not null then
      for v_c in
        select b.customer_id, array_agg(b.id) as ids
        from public.receivable_balances b join public.customers c on c.id = b.customer_id
        where b.tenant_id = v_t.id and b.status in ('open', 'part_paid') and c.archived_at is null
          and (v_today - b.due_date) = any (v_t.reminder_offsets)
        group by b.customer_id
      loop
        v_row := app.queue_customer_message(v_c.customer_id, null, 'reminder', 'payment_reminder_' || v_t.reminder_tone, null,
          app.reminder_params(v_c.customer_id, null), null, 'cadence:' || v_c.customer_id || ':' || v_today, null);
        if v_row.id is not null then v_reminders := v_reminders + 1; end if;
      end loop;
    end if;

    -- DIG-01/02/04: daily digests on the staff bot at each member's chosen time, per role.
    for v_m in
      select m.*, p.phone, p.preferred_locale, app.digest_template(m.role::text) as template
      from public.memberships m join public.profiles p on p.id = m.user_id
      where m.tenant_id = v_t.id and m.status = 'active' and p.phone is not null
        and coalesce(m.digest_enabled, app.digest_default(m.role::text))
        and (now() at time zone v_t.timezone)::time >= m.digest_time
    loop
      v_params := app.digest_params(v_t.id, v_m.user_id, v_m.role::text, v_m.template);
      if v_params is not null then
        insert into public.messages (tenant_id, sender, kind, template, language, params, to_phone, user_id, dedupe_key)
        values (v_t.id, 'bot', 'digest', v_m.template, v_m.preferred_locale, v_params, v_m.phone, v_m.user_id,
          'digest:' || v_m.id || ':' || v_today)
        on conflict (tenant_id, dedupe_key) where dedupe_key is not null do nothing;
        if found then v_digests := v_digests + 1; end if;
      end if;
      -- Monday morning: last week against the week before, for owners and admins.
      if v_m.role in ('owner', 'admin') and extract(isodow from v_today) = 1
         and app.user_has_permission(v_m.user_id, v_t.id, 'receivables.view') then
        insert into public.messages (tenant_id, sender, kind, template, language, params, to_phone, user_id, dedupe_key)
        values (v_t.id, 'bot', 'digest', 'owner_weekly', v_m.preferred_locale, app.weekly_params(v_t.id), v_m.phone,
          v_m.user_id, 'weekly:' || v_m.id || ':' || v_today)
        on conflict (tenant_id, dedupe_key) where dedupe_key is not null do nothing;
        if found then v_digests := v_digests + 1; end if;
      end if;
    end loop;

    -- NOT-01: follow-ups due today for the assigned collector.
    for v_c in select id, name, collector_id from public.customers
               where tenant_id = v_t.id and collector_id is not null and next_action_on = v_today and archived_at is null loop
      perform app.notify(v_t.id, v_c.collector_id, 'follow_up_due', jsonb_build_object('customer', v_c.name),
        '/customers/' || v_c.id || '?tab=timeline', 'followup:' || v_c.id || ':' || v_today);
      v_notes := v_notes + 1;
    end loop;

    -- Broken promises (the day after the promised date) to the collector, else owners/admins.
    for v_c in select p.id, p.customer_id, c.name, c.collector_id, p.amount_paise
               from public.payment_promises p join public.customers c on c.id = p.customer_id
               where p.tenant_id = v_t.id and p.status = 'open' and p.promised_on = v_today - 1 loop
      perform app.notify(v_t.id, u, 'promise_broken', jsonb_build_object('customer', v_c.name, 'amount_paise', v_c.amount_paise),
        '/customers/' || v_c.customer_id || '?tab=timeline', 'broken:' || v_c.id)
      from (select coalesce(v_c.collector_id, a) as u from app.tenant_admins(v_t.id) a) x;
    end loop;

    -- TALLY-08: no successful sync for 24 h → owners/admins, once a day.
    if v_t.tally_enabled and exists (select 1 from public.tally_connectors where tenant_id = v_t.id and revoked_at is null
                                     and coalesce(last_success_at, created_at) < now() - interval '24 hours') then
      perform app.notify(v_t.id, a, 'tally_stale', '{}'::jsonb, '/settings/tally', 'tally_stale:' || v_today)
      from app.tenant_admins(v_t.id) a;
    end if;
  end loop;

  return jsonb_build_object('reminders', v_reminders, 'digests', v_digests, 'notifications', v_notes);
end;
$$;

-- ===========================================================================
-- 2. Dispatch photos (ORD-06): dispatches can carry files like any other record.
-- ===========================================================================
alter table public.attachments drop constraint attachments_entity_type_check;
alter table public.attachments add constraint attachments_entity_type_check check (entity_type in
  ('customer', 'enquiry', 'quotation', 'sales_order', 'supplier', 'purchase_order', 'job_work_challan', 'item', 'dispatch'));

create or replace function app.can_attach(p_tenant uuid, p_entity_type text, p_write boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select case p_entity_type
    when 'customer' then app.has_permission(p_tenant, case when p_write then 'customers.edit' else 'customers.view' end)
    when 'enquiry' then app.has_permission(p_tenant, case when p_write then 'enquiries.edit' else 'enquiries.view' end)
    when 'quotation' then app.has_permission(p_tenant, case when p_write then 'quotations.create' else 'quotations.view' end)
    when 'sales_order' then case when p_write
      then app.has_permission(p_tenant, 'orders.create') or app.has_permission(p_tenant, 'orders.edit')
      else app.has_permission(p_tenant, 'orders.view') end
    -- Whoever records dispatches (orders.edit) adds the photos.
    when 'dispatch' then app.has_permission(p_tenant, case when p_write then 'orders.edit' else 'orders.view' end)
    when 'supplier' then case when p_write
      then app.has_permission(p_tenant, 'purchasing.create') or app.has_permission(p_tenant, 'inventory.move')
      else app.has_permission(p_tenant, 'purchasing.view') or app.has_permission(p_tenant, 'inventory.view') end
    when 'purchase_order' then app.has_permission(p_tenant, case when p_write then 'purchasing.create' else 'purchasing.view' end)
    when 'job_work_challan' then app.has_permission(p_tenant, case when p_write then 'inventory.move' else 'inventory.view' end)
    when 'item' then app.has_permission(p_tenant, case when p_write then 'inventory.move' else 'inventory.view' end)
    else false
  end
$$;

create or replace function app.attachment_entity_exists(p_tenant uuid, p_entity_type text, p_entity_id uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return case p_entity_type
    when 'customer' then exists (select 1 from public.customers where id = p_entity_id and tenant_id = p_tenant)
    when 'enquiry' then exists (select 1 from public.enquiries where id = p_entity_id and tenant_id = p_tenant)
    when 'quotation' then exists (select 1 from public.quotations where id = p_entity_id and tenant_id = p_tenant)
    when 'sales_order' then exists (select 1 from public.sales_orders where id = p_entity_id and tenant_id = p_tenant)
    when 'dispatch' then exists (select 1 from public.dispatches where id = p_entity_id and tenant_id = p_tenant)
    when 'supplier' then exists (select 1 from public.suppliers where id = p_entity_id and tenant_id = p_tenant)
    when 'purchase_order' then exists (select 1 from public.purchase_orders where id = p_entity_id and tenant_id = p_tenant)
    when 'job_work_challan' then exists (select 1 from public.job_work_challans where id = p_entity_id and tenant_id = p_tenant)
    when 'item' then exists (select 1 from public.items where id = p_entity_id and tenant_id = p_tenant)
    else false
  end;
end;
$$;

-- ===========================================================================
-- 3. Reports (COL-12, ENQ-07, DASH-05) and dashboard widgets with filters (DASH-02/03)
-- ===========================================================================
-- Monthly collection target, shown against what was collected (COL-12).
alter table public.tenants add column collection_target_paise bigint
  check (collection_target_paise is null or collection_target_paise between 0 and 100000000000000);

create function public.set_collection_target(p_tenant uuid, p_target_paise bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_permission(p_tenant, 'settings.manage');
  if p_target_paise is not null and p_target_paise < 0 then
    raise exception 'invalid target' using errcode = '22023';
  end if;
  update public.tenants set collection_target_paise = nullif(p_target_paise, 0) where id = p_tenant;
end;
$$;

create function app.report_view_permission(p_report text) returns text
language sql immutable set search_path = '' as $$
  select case p_report
    when 'collections' then 'receivables.view'
    when 'ageing' then 'receivables.view'
    when 'funnel' then 'enquiries.view'
    when 'quote_turnaround' then 'quotations.view'
    when 'orders' then 'orders.view'
    when 'stock_movement' then 'inventory.view'
    when 'job_work' then 'inventory.view'
  end
$$;

-- Standard reports. Returns {sections: {name: [rows]}, totals: {...}}: every number is computed
-- here, the app only lays it out and exports it. p_person narrows to one salesperson/collector.
-- Ranges are capped at two years.
create function public.report_data(p_tenant uuid, p_report text, p_from date, p_to date, p_person uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_perm text := app.report_view_permission(p_report);
  v_today date := app.tenant_today(p_tenant);
  v_tz text := (select timezone from public.tenants where id = p_tenant);
  v_target bigint := (select collection_target_paise from public.tenants where id = p_tenant);
  v_from date := coalesce(p_from, date_trunc('month', app.tenant_today(p_tenant))::date);
  v_to date := least(coalesce(p_to, app.tenant_today(p_tenant)), app.tenant_today(p_tenant));
begin
  if v_perm is null then
    raise exception 'unknown report' using errcode = '22023';
  end if;
  perform app.require_permission(p_tenant, v_perm);
  -- A sales executive's figures are their own, whatever person they ask for.
  if app.member_role(p_tenant) = 'sales_executive' then
    p_person := auth.uid();
  end if;
  if v_from > v_to or v_to - v_from > 731 then
    raise exception 'invalid date range' using errcode = '22023';
  end if;

  if p_report = 'collections' then
    return (
      with cust as (
        select c.id, c.name, c.collector_id from public.customers c
        where c.tenant_id = p_tenant and (p_person is null or c.collector_id = p_person)),
      live as (
        select r.customer_id, r.amount_paise, r.received_on from public.receipts r join cust on cust.id = r.customer_id
        where r.tenant_id = p_tenant and r.status <> 'cancelled' and r.matched_receipt_id is null),
      inv as (
        select r.customer_id, r.amount_paise, r.invoice_date from public.receivables r join cust on cust.id = r.customer_id
        where r.tenant_id = p_tenant and r.cancelled_at is null),
      bal as (
        select b.* from public.customer_balances b join cust on cust.id = b.customer_id where b.tenant_id = p_tenant),
      months as (
        select m::date as month_start, least((m + interval '1 month - 1 day')::date, v_today) as month_end
        from generate_series(date_trunc('month', v_from), date_trunc('month', v_to), interval '1 month') m),
      monthly as (
        select mo.month_start,
          (select coalesce(sum(amount_paise), 0) from live where received_on between greatest(mo.month_start, v_from) and least(mo.month_end, v_to)) as collected_paise,
          (select coalesce(sum(amount_paise), 0) from inv where invoice_date between greatest(mo.month_start, v_from) and least(mo.month_end, v_to)) as invoiced_paise,
          -- Month-end DSO, estimated: billed minus received up to that day, against the 90 days of sales before it.
          (select case when s90 > 0 then round(greatest(billed - received, 0) * 90.0 / s90) end from (
             select (select coalesce(sum(amount_paise), 0) from inv where invoice_date <= mo.month_end) as billed,
                    (select coalesce(sum(amount_paise), 0) from live where received_on <= mo.month_end) as received,
                    (select coalesce(sum(amount_paise), 0) from inv where invoice_date > mo.month_end - 90 and invoice_date <= mo.month_end) as s90) x
          ) as dso_days
        from months mo)
      select jsonb_build_object(
        'sections', jsonb_build_object(
          'months', coalesce((select jsonb_agg(jsonb_build_object('month', month_start, 'collected_paise', collected_paise,
              'target_paise', v_target, 'achieved_pct', case when v_target > 0 then round(collected_paise * 100.0 / v_target) end,
              'invoiced_paise', invoiced_paise, 'dso_days', dso_days) order by month_start) from monthly), '[]'::jsonb),
          'collectors', coalesce((select jsonb_agg(x order by x.collected_paise desc, x.collector) from (
              select coalesce(p.display_name, p.email, p.phone) as collector, cust.collector_id,
                count(distinct cust.id) filter (where b.outstanding_paise > 0) as customers,
                coalesce(sum(cl.collected), 0)::bigint as collected_paise,
                coalesce(sum(b.outstanding_paise), 0)::bigint as outstanding_paise,
                coalesce(sum(b.overdue_paise), 0)::bigint as overdue_paise
              from cust
              left join public.profiles p on p.id = cust.collector_id
              left join bal b on b.customer_id = cust.id
              left join lateral (select sum(amount_paise) as collected from live
                                 where live.customer_id = cust.id and received_on between v_from and v_to) cl on true
              group by cust.collector_id, p.display_name, p.email, p.phone) x), '[]'::jsonb),
          'customers', coalesce((select jsonb_agg(x order by x.collected_paise desc, x.outstanding_paise desc) from (
              select cust.id as customer_id, cust.name as customer,
                coalesce((select sum(amount_paise) from live where live.customer_id = cust.id and received_on between v_from and v_to), 0)::bigint as collected_paise,
                coalesce(b.outstanding_paise, 0)::bigint as outstanding_paise, coalesce(b.overdue_paise, 0)::bigint as overdue_paise,
                b.oldest_days
              from cust left join bal b on b.customer_id = cust.id) x
              where x.collected_paise > 0 or x.outstanding_paise > 0 limit 500), '[]'::jsonb)),
        'totals', jsonb_build_object(
          'collected_paise', (select coalesce(sum(amount_paise), 0) from live where received_on between v_from and v_to),
          'invoiced_paise', (select coalesce(sum(amount_paise), 0) from inv where invoice_date between v_from and v_to),
          'outstanding_paise', (select coalesce(sum(outstanding_paise), 0) from bal),
          'overdue_paise', (select coalesce(sum(overdue_paise), 0) from bal),
          'target_paise', v_target)));
  elsif p_report = 'ageing' then
    return (
      with rows as (
        select b.customer_id, c.name as customer, b.bucket, b.balance_paise
        from public.receivable_balances b join public.customers c on c.id = b.customer_id
        where b.tenant_id = p_tenant and b.status in ('open', 'part_paid')
          and (p_person is null or c.collector_id = p_person))
      select jsonb_build_object(
        'sections', jsonb_build_object('customers', coalesce((select jsonb_agg(x order by x.total_paise desc) from (
          select customer_id, customer,
            coalesce(sum(balance_paise) filter (where bucket = 'not_due'), 0)::bigint as not_due_paise,
            coalesce(sum(balance_paise) filter (where bucket = '0_30'), 0)::bigint as d0_30_paise,
            coalesce(sum(balance_paise) filter (where bucket = '31_60'), 0)::bigint as d31_60_paise,
            coalesce(sum(balance_paise) filter (where bucket = '61_90'), 0)::bigint as d61_90_paise,
            coalesce(sum(balance_paise) filter (where bucket = '90_plus'), 0)::bigint as d90_plus_paise,
            coalesce(sum(balance_paise), 0)::bigint as total_paise
          from rows group by customer_id, customer) x), '[]'::jsonb)),
        'totals', (select jsonb_build_object(
            'not_due_paise', coalesce(sum(balance_paise) filter (where bucket = 'not_due'), 0),
            'd0_30_paise', coalesce(sum(balance_paise) filter (where bucket = '0_30'), 0),
            'd31_60_paise', coalesce(sum(balance_paise) filter (where bucket = '31_60'), 0),
            'd61_90_paise', coalesce(sum(balance_paise) filter (where bucket = '61_90'), 0),
            'd90_plus_paise', coalesce(sum(balance_paise) filter (where bucket = '90_plus'), 0),
            'total_paise', coalesce(sum(balance_paise), 0)) from rows)));
  elsif p_report = 'funnel' then
    return (
      with e as (
        select e.*, coalesce(p.display_name, p.email, p.phone) as owner_name from public.enquiries e
        left join public.profiles p on p.id = e.owner_id
        where e.tenant_id = p_tenant and (e.created_at at time zone v_tz)::date between v_from and v_to
          and (p_person is null or e.owner_id = p_person))
      select jsonb_build_object(
        'sections', jsonb_build_object(
          'stages', coalesce((select jsonb_agg(jsonb_build_object('stage', stage, 'count', n, 'value_paise', v) order by ord) from (
              select stage, count(*) as n, coalesce(sum(expected_value_paise), 0)::bigint as v,
                array_position(array['new', 'contacted', 'qualified', 'quotation_sent', 'negotiation', 'won', 'lost', 'on_hold'], stage) as ord
              from e group by stage) x), '[]'::jsonb),
          'owners', coalesce((select jsonb_agg(x order by x.total desc) from (
              select owner_name as owner, count(*) as total, count(*) filter (where stage = 'won') as won,
                count(*) filter (where stage = 'lost') as lost, count(*) filter (where stage not in ('won', 'lost')) as open,
                round(count(*) filter (where stage = 'won') * 100.0 / nullif(count(*) filter (where stage in ('won', 'lost')), 0)) as win_pct
              from e group by owner_id, owner_name) x), '[]'::jsonb),
          'sources', coalesce((select jsonb_agg(x order by x.total desc) from (
              select source, count(*) as total, count(*) filter (where stage = 'won') as won,
                round(count(*) filter (where stage = 'won') * 100.0 / nullif(count(*) filter (where stage in ('won', 'lost')), 0)) as win_pct
              from e group by source) x), '[]'::jsonb),
          'lost_reasons', coalesce((select jsonb_agg(x order by x.count desc) from (
              select lost_reason as reason, count(*) as count from e where stage = 'lost' group by lost_reason) x), '[]'::jsonb)),
        'totals', jsonb_build_object(
          'total', (select count(*) from e), 'won', (select count(*) from e where stage = 'won'),
          'lost', (select count(*) from e where stage = 'lost'),
          'win_pct', (select round(count(*) filter (where stage = 'won') * 100.0 / nullif(count(*) filter (where stage in ('won', 'lost')), 0)) from e),
          'open_value_paise', (select coalesce(sum(expected_value_paise), 0) from e where stage not in ('won', 'lost')))));
  elsif p_report = 'quote_turnaround' then
    return (
      with q as (
        select q.id, q.number, q.version, c.name as customer, q.status, q.total_paise,
          (en.created_at at time zone v_tz)::date as enquiry_on, (q.sent_at at time zone v_tz)::date as sent_on,
          (q.decided_at at time zone v_tz)::date as decided_on
        from public.quotations q join public.customers c on c.id = q.customer_id
        left join public.enquiries en on en.id = q.enquiry_id
        where q.tenant_id = p_tenant and q.sent_at is not null
          and (q.sent_at at time zone v_tz)::date between v_from and v_to
          and (p_person is null or q.created_by = p_person))
      select jsonb_build_object(
        'sections', jsonb_build_object('quotations', coalesce((select jsonb_agg(jsonb_build_object(
            'quotation_id', id, 'number', number || case when version > 1 then ' v' || version else '' end, 'customer', customer,
            'enquiry_on', enquiry_on, 'sent_on', sent_on, 'days_to_quote', sent_on - enquiry_on,
            'decided_on', decided_on, 'days_to_decision', decided_on - sent_on, 'status', status, 'total_paise', total_paise)
          order by sent_on desc, number) from q), '[]'::jsonb)),
        'totals', jsonb_build_object(
          'sent', (select count(*) from q),
          'accepted', (select count(*) from q where status = 'accepted'),
          'rejected', (select count(*) from q where status = 'rejected'),
          'avg_days_to_quote', (select round(avg(sent_on - enquiry_on), 1) from q where enquiry_on is not null),
          'avg_days_to_decision', (select round(avg(decided_on - sent_on), 1) from q where decided_on is not null),
          'value_paise', (select coalesce(sum(total_paise), 0) from q))));
  elsif p_report = 'orders' then
    return (
      with o as (
        select o.id, o.number, c.name as customer, o.order_date, o.requested_date, o.status, o.total_paise,
          (select round(sum(least(l.dispatched_qty, l.qty)) * 100.0 / nullif(sum(l.qty), 0)) from public.sales_order_lines l where l.order_id = o.id) as dispatched_pct,
          (o.status in ('confirmed', 'in_progress', 'partially_dispatched') and o.requested_date < v_today) as late
        from public.sales_orders o join public.customers c on c.id = o.customer_id
        where o.tenant_id = p_tenant and o.status <> 'draft' and o.order_date between v_from and v_to
          and (p_person is null or o.created_by = p_person))
      select jsonb_build_object(
        'sections', jsonb_build_object('orders', coalesce((select jsonb_agg(jsonb_build_object('order_id', id, 'number', number,
            'customer', customer, 'order_date', order_date, 'requested_date', requested_date, 'status', status,
            'total_paise', total_paise, 'dispatched_pct', dispatched_pct, 'late', late) order by order_date desc, number) from o), '[]'::jsonb)),
        'totals', jsonb_build_object(
          'orders', (select count(*) from o where status <> 'cancelled'),
          'value_paise', (select coalesce(sum(total_paise), 0) from o where status <> 'cancelled'),
          'late', (select count(*) from o where late),
          'cancelled', (select count(*) from o where status = 'cancelled'))));
  elsif p_report = 'stock_movement' then
    return (
      with m as (
        select m.item_id, m.qty_base, (m.occurred_at at time zone v_tz)::date as day
        from public.stock_movements m join public.locations l on l.id = m.location_id
        where m.tenant_id = p_tenant and l.kind <> 'job_worker'),
      x as (
        select i.id as item_id, i.name as item, i.unit,
          coalesce(sum(m.qty_base) filter (where m.day < v_from), 0) as opening,
          coalesce(sum(m.qty_base) filter (where m.day between v_from and v_to and m.qty_base > 0), 0) as inward,
          coalesce(-sum(m.qty_base) filter (where m.day between v_from and v_to and m.qty_base < 0), 0) as outward,
          coalesce(sum(m.qty_base) filter (where m.day <= v_to), 0) as closing
        from public.items i left join m on m.item_id = i.id
        where i.tenant_id = p_tenant
        group by i.id, i.name, i.unit)
      select jsonb_build_object(
        'sections', jsonb_build_object('items', coalesce((select jsonb_agg(x order by x.item) from x
          where x.opening <> 0 or x.inward <> 0 or x.outward <> 0 or x.closing <> 0), '[]'::jsonb)),
        'totals', jsonb_build_object('items', (select count(*) from x where x.inward <> 0 or x.outward <> 0))));
  else -- job_work
    return (
      with j as (
        select c.id, c.number, s.name as supplier, c.process, c.sent_on, c.expected_return_on, c.status,
          (select min(p.return_deadline) from public.job_work_pending p where p.challan_id = c.id) as return_deadline,
          case when c.status in ('open', 'partially_returned') then v_today - c.sent_on end as days_out,
          coalesce((select bool_or(p.is_overdue) from public.job_work_pending p where p.challan_id = c.id), false) as overdue
        from public.job_work_challans c join public.suppliers s on s.id = c.supplier_id
        where c.tenant_id = p_tenant and c.sent_on between v_from and v_to)
      select jsonb_build_object(
        'sections', jsonb_build_object('challans', coalesce((select jsonb_agg(jsonb_build_object('challan_id', id, 'number', number,
            'supplier', supplier, 'process', process, 'sent_on', sent_on, 'expected_return_on', expected_return_on,
            'return_deadline', return_deadline, 'days_out', days_out, 'status', status, 'overdue', overdue)
          order by sent_on desc, number) from j), '[]'::jsonb)),
        'totals', jsonb_build_object(
          'challans', (select count(*) from j where status <> 'cancelled'),
          'open', (select count(*) from j where status in ('open', 'partially_returned')),
          'overdue', (select count(*) from j where overdue))));
  end if;
end;
$$;

-- DASH-02/03: dashboard figures for a period and (optionally) one salesperson. Each block is
-- present only when the caller may see it. Point-in-time figures (outstanding, open enquiries)
-- follow the person filter; flows (collected, booked) follow both filters.
create function public.dashboard_overview(p_tenant uuid, p_from date, p_to date, p_person uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := app.tenant_today(p_tenant);
  v_tz text := (select timezone from public.tenants where id = p_tenant);
  v_from date := coalesce(p_from, date_trunc('month', app.tenant_today(p_tenant))::date);
  v_to date := least(coalesce(p_to, app.tenant_today(p_tenant)), app.tenant_today(p_tenant));
  v_result jsonb := jsonb_build_object('from', v_from, 'to', v_to);
begin
  if not app.is_member(p_tenant) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  -- A sales executive's figures are their own, whatever person they ask for.
  if app.member_role(p_tenant) = 'sales_executive' then
    p_person := auth.uid();
  end if;
  if v_from > v_to or v_to - v_from > 731 then
    raise exception 'invalid date range' using errcode = '22023';
  end if;

  if app.has_permission(p_tenant, 'receivables.view') then
    v_result := v_result || jsonb_build_object('collections', (
      with cust as (select id from public.customers where tenant_id = p_tenant and (p_person is null or collector_id = p_person)),
      open_rows as (select b.* from public.receivable_balances b join cust on cust.id = b.customer_id
                    where b.tenant_id = p_tenant and b.status in ('open', 'part_paid'))
      select jsonb_build_object(
        'collected_paise', (select coalesce(sum(r.amount_paise), 0) from public.receipts r join cust on cust.id = r.customer_id
          where r.tenant_id = p_tenant and r.status <> 'cancelled' and r.matched_receipt_id is null and r.received_on between v_from and v_to),
        'invoiced_paise', (select coalesce(sum(r.amount_paise), 0) from public.receivables r join cust on cust.id = r.customer_id
          where r.tenant_id = p_tenant and r.cancelled_at is null and r.invoice_date between v_from and v_to),
        'outstanding_paise', (select coalesce(sum(balance_paise), 0) from open_rows),
        'overdue_paise', (select coalesce(sum(balance_paise), 0) from open_rows where days_overdue > 0),
        'overdue_invoices', (select count(*) from open_rows where days_overdue > 0),
        'overdue_accounts', (select count(distinct customer_id) from open_rows where days_overdue > 0),
        'customers_with_balance', (select count(distinct customer_id) from open_rows),
        'ageing', jsonb_build_object(
          'not_due', (select coalesce(sum(balance_paise), 0) from open_rows where bucket = 'not_due'),
          '0_30', (select coalesce(sum(balance_paise), 0) from open_rows where bucket = '0_30'),
          '31_60', (select coalesce(sum(balance_paise), 0) from open_rows where bucket = '31_60'),
          '61_90', (select coalesce(sum(balance_paise), 0) from open_rows where bucket = '61_90'),
          '90_plus', (select coalesce(sum(balance_paise), 0) from open_rows where bucket = '90_plus')),
        'follow_ups_due', (select count(*) from public.customers c join cust on cust.id = c.id
          where c.archived_at is null and c.next_action_on <= v_today))));
  end if;

  if app.has_permission(p_tenant, 'enquiries.view') then
    v_result := v_result || jsonb_build_object('enquiries', (
      with e as (select * from public.enquiries where tenant_id = p_tenant and (p_person is null or owner_id = p_person))
      select jsonb_build_object(
        'open_by_stage', coalesce((select jsonb_object_agg(stage, n) from (select stage, count(*) n from e
          where stage not in ('won', 'lost') group by stage) x), '{}'::jsonb),
        'open', (select count(*) from e where stage not in ('won', 'lost', 'on_hold')),
        'open_value_paise', (select coalesce(sum(expected_value_paise), 0) from e where stage not in ('won', 'lost', 'on_hold')),
        'new_in_period', (select count(*) from e where (created_at at time zone v_tz)::date between v_from and v_to),
        'won_in_period', (select count(*) from e where stage = 'won' and (closed_at at time zone v_tz)::date between v_from and v_to),
        'follow_ups_due', (select count(*) from e where stage not in ('won', 'lost', 'on_hold') and next_follow_up_on <= v_today))));
  end if;

  if app.has_permission(p_tenant, 'quotations.view') then
    v_result := v_result || jsonb_build_object('quotations', (
      with q as (select * from public.quotations where tenant_id = p_tenant and (p_person is null or created_by = p_person))
      select jsonb_build_object(
        'open', (select count(*) from q where status = 'sent' and valid_until >= v_today),
        'open_value_paise', (select coalesce(sum(total_paise), 0) from q where status = 'sent' and valid_until >= v_today),
        'sent_in_period', (select count(*) from q where sent_at is not null and (sent_at at time zone v_tz)::date between v_from and v_to),
        'expiring_soon', (select count(*) from q where status = 'sent' and valid_until between v_today and v_today + 3))));
  end if;

  if app.has_permission(p_tenant, 'orders.view') then
    v_result := v_result || jsonb_build_object('orders', (
      with o as (select * from public.sales_orders where tenant_id = p_tenant and (p_person is null or created_by = p_person))
      select jsonb_build_object(
        'open', (select count(*) from o where status in ('confirmed', 'in_progress', 'partially_dispatched')),
        'delayed', (select count(*) from o where status in ('confirmed', 'in_progress', 'partially_dispatched') and requested_date < v_today),
        'booked', (select count(*) from o where status not in ('draft', 'cancelled') and order_date between v_from and v_to),
        'booked_value_paise', (select coalesce(sum(total_paise), 0) from o where status not in ('draft', 'cancelled')
                               and order_date between v_from and v_to))));
  end if;

  if app.has_permission(p_tenant, 'inventory.view') then
    v_result := v_result || jsonb_build_object('stock', jsonb_build_object(
      'low', (select count(*) from public.item_stock where tenant_id = p_tenant and is_low and archived_at is null)));
  end if;
  return v_result;
end;
$$;

-- Exports (DASH-05) of a report are permission-checked and audit-logged like the other exports.
create or replace function public.record_export(p_tenant uuid, p_entity text, p_row_count integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_entity in ('customers', 'receivables') then
    perform app.require_permission(p_tenant, p_entity || '.export');
  elsif p_entity = 'inventory' then
    perform app.require_permission(p_tenant, 'reports.export');
  elsif p_entity like 'report:%' and app.report_view_permission(substr(p_entity, 8)) is not null then
    perform app.require_permission(p_tenant, 'reports.export');
    perform app.require_permission(p_tenant, app.report_view_permission(substr(p_entity, 8)));
  elsif p_entity = 'all' then
    -- DATA-07: the full company export is for the owner only.
    if app.member_role(p_tenant) is distinct from 'owner' then
      raise exception 'only an owner can export all data' using errcode = '42501';
    end if;
  else
    raise exception 'unknown export' using errcode = '22023';
  end if;
  insert into public.audit_events (tenant_id, actor_id, channel, action, entity_type, after)
  values (p_tenant, auth.uid(), coalesce(nullif(current_setting('app.channel', true), ''), 'web'), 'export',
    p_entity, jsonb_build_object('rows', p_row_count));
end;
$$;

-- ===========================================================================
-- 4. MFA for owners and admins, enforceable per company (PLAT-06)
-- ===========================================================================
-- Supabase Auth puts the session's assurance level in the JWT: aal1 after a code or link,
-- aal2 once an authenticator-app code has also been verified. When a company requires MFA,
-- owners and admins on an aal1 session hold no permissions at all, in RLS and in every function,
-- until they verify. Sessions without the claim (the worker acting as a user) are unaffected.
alter table public.tenants add column mfa_required boolean not null default false;

create function app.jwt_aal() returns text
language sql stable set search_path = '' as $$
  select nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'aal'
$$;

create or replace function app.has_permission(p_tenant uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.memberships m
    join public.role_permissions rp on rp.role = m.role
    where m.tenant_id = p_tenant and m.user_id = auth.uid() and m.status = 'active'
      and rp.permission = p_permission
      and not (m.role in ('owner', 'admin') and coalesce(app.jwt_aal() = 'aal1', false)
               and exists (select 1 from public.tenants t where t.id = p_tenant and t.mfa_required))
  );
$$;

-- Only an owner turns this on, and only from a session that has itself passed MFA, so the
-- owner cannot lock themselves out.
create function public.set_mfa_required(p_tenant uuid, p_required boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if app.member_role(p_tenant) is distinct from 'owner' then
    raise exception 'only an owner can change this' using errcode = '42501';
  end if;
  if p_required and app.jwt_aal() is distinct from 'aal2' then
    raise exception 'set up your authenticator app first' using errcode = '22023';
  end if;
  update public.tenants set mfa_required = p_required where id = p_tenant;
end;
$$;

-- ===========================================================================
-- 5. AI drafts (AI-04, ENQ-08) and import mapping (AI-05): logged like every AI call
-- ===========================================================================
alter table public.ai_requests drop constraint ai_requests_feature_check;
alter table public.ai_requests add constraint ai_requests_feature_check
  check (feature in ('capture_extract', 'voice_transcribe', 'qa', 'draft', 'import_mapping'));

create function public.my_ai_usage_last_hour(p_tenant uuid, p_feature text) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.ai_requests
  where tenant_id = p_tenant and user_id = auth.uid() and feature = p_feature and created_at > now() - interval '1 hour'
$$;

-- ===========================================================================
-- 6. Tally stock items, units and closing stock (TALLY-05)
-- ===========================================================================
-- Stock items come in like ledgers: matched to Leo items by Tally ID, then Tally name, then name.
-- Tally units must be mapped to the company's units explicitly; a unit first seen is mapped only
-- when it is exactly one of the company's units, otherwise it waits (and its items fail) until
-- someone maps it. Closing stock becomes opening stock, once, for items with no stock history,
-- and only when the company asks for it.
alter table public.tally_connectors add column stock_items_alter_id bigint not null default 0;
alter table public.tenants add column tally_import_stock boolean not null default false;

alter table public.sync_chunks drop constraint sync_chunks_kind_check;
alter table public.sync_chunks add constraint sync_chunks_kind_check
  check (kind in ('ledgers', 'bills', 'receipts', 'suppliers', 'credit_notes', 'stock_items'));

create table public.tally_unit_map (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  tally_unit  text not null check (char_length(btrim(tally_unit)) between 1 and 40),
  unit        text check (unit is null or char_length(unit) between 1 and 12),
  updated_at  timestamptz not null default now()
);
create unique index tally_unit_map_key on public.tally_unit_map (tenant_id, lower(tally_unit));
create trigger tally_unit_map_audit after insert or update or delete on public.tally_unit_map
  for each row execute function app.audit_row();

alter table public.tally_unit_map enable row level security;
create policy tally_unit_map_select on public.tally_unit_map for select to authenticated
  using (app.has_permission(tenant_id, 'tally.manage') or app.has_permission(tenant_id, 'inventory.view'));
revoke all on public.tally_unit_map from anon, authenticated;
grant select on public.tally_unit_map to authenticated;

-- The company unit a Tally unit maps to, or null.
create function app.tally_unit(p_tenant uuid, p_unit text) returns text
language sql stable security definer set search_path = '' as $$
  select unit from public.tally_unit_map where tenant_id = p_tenant and lower(tally_unit) = lower(btrim(p_unit))
$$;

-- Remembers units seen in Tally; one that is exactly a company unit is mapped to it.
create function app.note_tally_units(p_tenant uuid, p_units text[]) returns void
language sql security definer set search_path = '' as $$
  insert into public.tally_unit_map (tenant_id, tally_unit, unit)
  select p_tenant, u, (select x from unnest((select units from public.tenants where id = p_tenant)) x where lower(x) = lower(u) limit 1)
  from (select distinct btrim(u) as u from unnest(p_units) u where nullif(btrim(u), '') is not null) s
  on conflict (tenant_id, lower(tally_unit)) do nothing
$$;

-- p: {"<Tally unit>": "<company unit or null>"}.
create function public.save_tally_unit_map(p_tenant uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_key text;
  v_unit text;
  v_units text[] := (select units from public.tenants where id = p_tenant);
begin
  perform app.require_permission(p_tenant, 'tally.manage');
  if jsonb_typeof(p) <> 'object' or (select count(*) from jsonb_object_keys(p)) > 200 then
    raise exception 'invalid unit mapping' using errcode = '22023';
  end if;
  for v_key, v_unit in select key, app.clean(value #>> '{}') from jsonb_each(p) loop
    if v_unit is not null and not (v_unit = any (v_units)) then
      raise exception 'unknown unit %', v_unit using errcode = '22023';
    end if;
    insert into public.tally_unit_map (tenant_id, tally_unit, unit) values (p_tenant, left(btrim(v_key), 40), v_unit)
    on conflict (tenant_id, lower(tally_unit)) do update set unit = excluded.unit, updated_at = now()
    where public.tally_unit_map.unit is distinct from excluded.unit;
  end loop;
end;
$$;

create function public.set_tally_import_stock(p_tenant uuid, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_permission(p_tenant, 'tally.manage');
  update public.tenants set tally_import_stock = coalesce(p_on, false) where id = p_tenant;
end;
$$;

create function app.apply_stock_item(p_tenant uuid, p jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_guid text := app.clean(p ->> 'guid');
  v_name text := left(app.clean(p ->> 'name'), 200);
  v_tally_unit text := app.clean(p ->> 'unit');
  v_unit text;
  v_hsn text := nullif(regexp_replace(coalesce(p ->> 'hsn', ''), '\s', '', 'g'), '');
  v_closing numeric;
  v_item public.items;
  v_result text;
begin
  if v_guid is null or v_name is null or char_length(v_name) < 2 then
    raise exception 'stock item without guid or name';
  end if;
  v_unit := app.tally_unit(p_tenant, v_tally_unit);
  if v_unit is null then
    raise exception 'unit "%" is not mapped', coalesce(v_tally_unit, '');
  end if;
  if v_hsn is not null and v_hsn !~ '^[0-9]{4,8}$' then
    v_hsn := null;
  end if;
  begin
    v_closing := round(nullif(regexp_replace(coalesce(p ->> 'closing_qty', ''), '[^0-9.\-]', '', 'g'), '')::numeric, 3);
  exception when others then
    v_closing := null;
  end;

  select * into v_item from public.items where tenant_id = p_tenant and tally_guid = v_guid;
  if v_item.id is null then
    select * into v_item from public.items
    where tenant_id = p_tenant and tally_guid is null and lower(tally_name) = lower(v_name) order by created_at limit 1;
  end if;
  if v_item.id is null then
    select * into v_item from public.items
    where tenant_id = p_tenant and tally_guid is null and app.normalize_name(name) = app.normalize_name(v_name)
    order by created_at limit 1;
  end if;

  if v_item.id is null then
    insert into public.items (tenant_id, name, unit, hsn, tally_guid, tally_name)
    values (p_tenant, v_name, v_unit, v_hsn, v_guid, v_name)
    returning * into v_item;
    v_result := 'created';
  else
    -- Leo keeps its own item name, rates, GST and unit; Tally's name is kept for write-back.
    update public.items i set tally_guid = v_guid, tally_name = v_name, hsn = coalesce(i.hsn, v_hsn), archived_at = null
    where i.id = v_item.id
      and (i.tally_guid, i.tally_name, i.hsn, i.archived_at) is distinct from (v_guid, v_name, coalesce(i.hsn, v_hsn), null::timestamptz);
    v_result := case when found then 'updated' else 'unchanged' end;
  end if;

  -- Opening stock from Tally's closing balance: once, into the main godown, for items with no history.
  if (select tally_import_stock from public.tenants where id = p_tenant)
     and v_closing > 0 and v_item.unit = v_unit and not v_item.batch_tracked
     and not exists (select 1 from public.stock_movements where item_id = v_item.id) then
    perform app.post_movement(p_tenant, v_item.id, app.default_location(p_tenant), 'opening', v_closing, v_unit, 1,
      'Closing stock from Tally', null, null, null);
    if v_result = 'unchanged' then
      v_result := 'updated';
    end if;
  end if;
  return v_result;
end;
$$;

-- apply_run (Phase 9) with stock items. Stock items run after suppliers and before the vouchers.
create or replace function app.apply_run(p_run uuid) returns jsonb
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
  v_key text;
  v_matched integer;
  v_first boolean;
begin
  select * into v_run from public.sync_runs where id = p_run for update;
  select * into v_connector from public.tally_connectors where id = v_run.connector_id for update;
  v_first := not exists (select 1 from public.sync_runs where connector_id = v_connector.id and status = 'applied');
  perform set_config('app.channel', 'sync', true);

  perform app.note_tally_units(v_run.tenant_id, array(
    select i ->> 'unit' from public.sync_chunks c, jsonb_array_elements(c.items) i where c.run_id = p_run and c.kind = 'stock_items'));

  foreach v_kind in array array['ledgers', 'suppliers', 'stock_items', 'bills', 'receipts', 'credit_notes'] loop
    for v_item in
      select i from public.sync_chunks c, jsonb_array_elements(c.items) i
      where c.run_id = p_run and c.kind = v_kind order by c.chunk_no
    loop
      begin
        v_result := case v_kind
          when 'ledgers' then app.apply_ledger(v_run.tenant_id, v_item)
          when 'suppliers' then app.apply_supplier(v_run.tenant_id, v_item)
          when 'stock_items' then app.apply_stock_item(v_run.tenant_id, v_item)
          when 'bills' then app.apply_bill(v_run.tenant_id, v_item)
          when 'credit_notes' then app.apply_credit_note(v_run.tenant_id, v_item)
          else app.apply_receipt(v_run.tenant_id, v_item)
        end;
        if v_kind = 'bills' and v_result in ('created', 'updated', 'unchanged') then
          v_key := app.tally_bill_key(v_item);
          if v_key is not null then
            v_seen_bills := v_seen_bills || v_key;
          end if;
        end if;
        v_counts := jsonb_set(v_counts, array[v_kind || '_' || v_result],
          to_jsonb(coalesce((v_counts ->> (v_kind || '_' || v_result))::integer, 0) + 1));
      exception when others then
        if jsonb_array_length(v_errors) < 200 then
          v_errors := v_errors || jsonb_build_object('kind', v_kind, 'item', left(coalesce(v_item ->> 'name', v_item ->> 'guid', ''), 120), 'error', sqlerrm);
        end if;
        v_counts := jsonb_set(v_counts, array[v_kind || '_failed'],
          to_jsonb(coalesce((v_counts ->> (v_kind || '_failed'))::integer, 0) + 1));
        if v_kind = 'bills' then
          v_key := app.tally_bill_key(v_item);
          if v_key is not null then
            v_seen_bills := v_seen_bills || v_key;
          end if;
        end if;
      end;
    end loop;
  end loop;

  if exists (select 1 from public.sync_chunks where run_id = p_run and kind = 'bills') then
    update public.receivables set tally_pending_paise = 0
    where tenant_id = v_run.tenant_id and source = 'tally' and cancelled_at is null
      and coalesce(tally_pending_paise, 1) > 0 and not (tally_guid = any (v_seen_bills));
  end if;

  v_matched := app.match_provisional_receipts(v_run.tenant_id);
  v_counts := v_counts || jsonb_build_object('receipts_matched', v_matched);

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
  update public.tally_connectors set status = 'active' where id = v_connector.id and status <> 'active';
  -- A stock item that failed (an unmapped unit) must be read again once the unit is mapped, so
  -- the stock watermark only moves when every stock item went in.
  update public.tally_connectors set
    last_success_at = now(),
    last_error = case when jsonb_array_length(v_errors) > 0 then jsonb_array_length(v_errors) || ' records failed' end,
    ledgers_alter_id = greatest(ledgers_alter_id, coalesce((v_run.watermarks ->> 'ledgers_alter_id')::bigint, 0)),
    vouchers_alter_id = greatest(vouchers_alter_id, coalesce((v_run.watermarks ->> 'vouchers_alter_id')::bigint, 0)),
    suppliers_alter_id = greatest(suppliers_alter_id, coalesce((v_run.watermarks ->> 'suppliers_alter_id')::bigint, 0)),
    credit_notes_alter_id = greatest(credit_notes_alter_id, coalesce((v_run.watermarks ->> 'credit_notes_alter_id')::bigint, 0)),
    stock_items_alter_id = case when coalesce((v_counts ->> 'stock_items_failed')::integer, 0) > 0 then stock_items_alter_id
      else greatest(stock_items_alter_id, coalesce((v_run.watermarks ->> 'stock_items_alter_id')::bigint, 0)) end,
    sync_requested_at = null
  where id = v_connector.id;
  delete from public.sync_chunks where run_id = p_run;
  return v_counts;
end;
$$;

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
    'since', jsonb_build_object('ledgers_alter_id', v_c.ledgers_alter_id, 'vouchers_alter_id', v_c.vouchers_alter_id,
      'suppliers_alter_id', v_c.suppliers_alter_id, 'credit_notes_alter_id', v_c.credit_notes_alter_id,
      'stock_items_alter_id', v_c.stock_items_alter_id),
    'interval_minutes', 30,
    'timezone', (select timezone from public.tenants where id = v_c.tenant_id),
    'writeback_enabled', v_c.writeback_enabled,
    'writeback_pending', (select count(*) from public.tally_writebacks where tenant_id = v_c.tenant_id
                          and (status = 'approved' or (status = 'sending' and locked_until < now())))
  );
end;
$$;

create or replace function public.tally_staged_summary(p_tenant uuid) returns jsonb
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
    'suppliers', (select coalesce(sum(jsonb_array_length(items)), 0) from public.sync_chunks where run_id = v_run.id and kind = 'suppliers'),
    'stock_items', (select coalesce(sum(jsonb_array_length(items)), 0) from public.sync_chunks where run_id = v_run.id and kind = 'stock_items'),
    'bills', (select coalesce(sum(jsonb_array_length(items)), 0) from public.sync_chunks where run_id = v_run.id and kind = 'bills'),
    'receipts', (select coalesce(sum(jsonb_array_length(items)), 0) from public.sync_chunks where run_id = v_run.id and kind = 'receipts'),
    'credit_notes', (select coalesce(sum(jsonb_array_length(items)), 0) from public.sync_chunks where run_id = v_run.id and kind = 'credit_notes'),
    'pending_paise', (select coalesce(sum(app.tally_paise(i ->> 'pending')), 0)
                      from public.sync_chunks ch, jsonb_array_elements(ch.items) i where ch.run_id = v_run.id and ch.kind = 'bills'),
    'manual_open', (select count(*) from public.receivables where tenant_id = p_tenant and source <> 'tally' and cancelled_at is null)
  );
end;
$$;

-- Units for the mapping screen: every Tally unit seen (staged or synced), with its mapping
-- (or the company unit it would map to on its own) and how many staged items use it.
create function public.tally_units(p_tenant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_run uuid;
  v_units text[] := (select units from public.tenants where id = p_tenant);
begin
  perform app.require_permission(p_tenant, 'tally.manage');
  select r.id into v_run from public.sync_runs r join public.tally_connectors c on c.id = r.connector_id
  where r.tenant_id = p_tenant and r.status = 'staged' and c.revoked_at is null order by r.started_at desc limit 1;
  return coalesce((
    with staged as (
      select btrim(i ->> 'unit') as u from public.sync_chunks ch, jsonb_array_elements(ch.items) i
      where ch.run_id = v_run and ch.kind = 'stock_items' and nullif(btrim(i ->> 'unit'), '') is not null),
    names as (
      select distinct on (lower(u)) u from (select u from staged union all select tally_unit from public.tally_unit_map where tenant_id = p_tenant) x
      order by lower(u), u)
    select jsonb_agg(jsonb_build_object(
      'tally_unit', n.u,
      'unit', coalesce(m.unit, case when m.id is null then (select x from unnest(v_units) x where lower(x) = lower(n.u) limit 1) end),
      'mapped', m.unit is not null or (m.id is null and exists (select 1 from unnest(v_units) x where lower(x) = lower(n.u))),
      'items', (select count(*) from staged s where lower(s.u) = lower(n.u))) order by lower(n.u))
    from names n left join public.tally_unit_map m on m.tenant_id = p_tenant and lower(m.tally_unit) = lower(n.u)), '[]'::jsonb);
end;
$$;

-- Item mapping preview (TALLY-05): how each staged stock item will match.
create function public.tally_item_preview(p_tenant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_run uuid;
begin
  perform app.require_permission(p_tenant, 'tally.manage');
  select r.id into v_run from public.sync_runs r join public.tally_connectors c on c.id = r.connector_id
  where r.tenant_id = p_tenant and r.status = 'staged' and c.revoked_at is null order by r.started_at desc limit 1;
  return coalesce((
    with s as (
      select i ->> 'name' as name, i ->> 'guid' as guid, btrim(i ->> 'unit') as unit, i ->> 'closing_qty' as closing
      from public.sync_chunks ch, jsonb_array_elements(ch.items) i where ch.run_id = v_run and ch.kind = 'stock_items')
    select jsonb_agg(jsonb_build_object('name', s.name, 'unit', s.unit, 'closing', s.closing,
        'match', case when g.id is not null then 'tally_id' when t.id is not null then 'tally_name' when n.id is not null then 'name' else 'new' end,
        'item_id', coalesce(g.id, t.id, n.id), 'item_name', coalesce(g.name, t.name, n.name))
      order by (g.id is null and t.id is null and n.id is null), s.name)
    from s
    left join lateral (select i.id, i.name from public.items i where i.tenant_id = p_tenant and i.tally_guid = s.guid limit 1) g on true
    left join lateral (select i.id, i.name from public.items i where i.tenant_id = p_tenant and i.tally_guid is null
                       and lower(i.tally_name) = lower(s.name) order by i.created_at limit 1) t on g.id is null
    left join lateral (select i.id, i.name from public.items i where i.tenant_id = p_tenant and i.tally_guid is null
                       and app.normalize_name(i.name) = app.normalize_name(s.name) order by i.created_at limit 1) n
      on g.id is null and t.id is null), '[]'::jsonb);
end;
$$;

-- ===========================================================================
-- Grants
-- ===========================================================================
revoke all on all functions in schema app from public;
grant execute on function app.is_member(uuid), app.member_role(uuid), app.has_permission(uuid, text),
  app.tenant_today(uuid), app.normalize_name(text), app.can_attach(uuid, text, boolean),
  app.attachment_upload_allowed(text), app.attachment_read_allowed(text) to authenticated;

revoke all on function
  public.set_collection_target(uuid, bigint), public.report_data(uuid, text, date, date, uuid),
  public.dashboard_overview(uuid, date, date, uuid), public.record_export(uuid, text, integer),
  public.set_mfa_required(uuid, boolean), public.my_ai_usage_last_hour(uuid, text),
  public.save_tally_unit_map(uuid, jsonb), public.set_tally_import_stock(uuid, boolean),
  public.tally_units(uuid), public.tally_item_preview(uuid), public.tally_staged_summary(uuid),
  public.worker_tick(text), public.connector_heartbeat(text, jsonb)
from public;
grant execute on function
  public.set_collection_target(uuid, bigint), public.report_data(uuid, text, date, date, uuid),
  public.dashboard_overview(uuid, date, date, uuid), public.record_export(uuid, text, integer),
  public.set_mfa_required(uuid, boolean), public.my_ai_usage_last_hour(uuid, text),
  public.save_tally_unit_map(uuid, jsonb), public.set_tally_import_stock(uuid, boolean),
  public.tally_units(uuid), public.tally_item_preview(uuid), public.tally_staged_summary(uuid)
to authenticated;
-- The worker and the connector authenticate with their own keys, checked inside the functions.
grant execute on function public.worker_tick(text), public.connector_heartbeat(text, jsonb) to anon, authenticated;
