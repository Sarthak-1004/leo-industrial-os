-- Phase 12: subscription and billing (BILL-01…05), vertical packs, business-card capture (CRM-08).
--
-- Prices live only in the plans table, set by the platform admin (BILL-01). A company with no
-- subscription row is "unmanaged" (pilots, development) and keeps full access. Access is derived
-- from dates, so nothing has to run on a schedule: active until paid_until (or the trial end), then
-- a published grace period, then read-only. Data is never deleted for non-payment, and export
-- stays available (BILL-03).

-- ===========================================================================
-- 1. Plans, subscriptions, billing events
-- ===========================================================================
create table app.platform_admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create function app.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from app.platform_admins where user_id = auth.uid())
$$;

create table public.plans (
  id                    uuid primary key default gen_random_uuid(),
  code                  text not null unique check (code ~ '^[a-z0-9_]{2,30}$'),
  name                  text not null check (char_length(btrim(name)) between 2 and 60),
  description           text check (description is null or char_length(description) <= 500),
  monthly_price_paise   bigint check (monthly_price_paise is null or monthly_price_paise >= 0),
  annual_price_paise    bigint check (annual_price_paise is null or annual_price_paise >= 0),
  seats                 integer check (seats is null or seats between 1 and 10000),
  -- Null = every module. Otherwise any of: sales, inventory, purchasing.
  modules               text[] check (modules is null or modules <@ array['sales', 'inventory', 'purchasing']),
  message_allowance     integer check (message_allowance is null or message_allowance >= 0),
  ai_allowance          integer check (ai_allowance is null or ai_allowance >= 0),
  trial_days            integer not null default 14 check (trial_days between 0 and 90),
  -- New companies start a trial of this plan (at most one).
  default_for_new       boolean not null default false,
  razorpay_plan_monthly text check (razorpay_plan_monthly is null or razorpay_plan_monthly ~ '^plan_[A-Za-z0-9]{6,40}$'),
  razorpay_plan_annual  text check (razorpay_plan_annual is null or razorpay_plan_annual ~ '^plan_[A-Za-z0-9]{6,40}$'),
  active                boolean not null default true,
  sort                  integer not null default 0,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create unique index plans_one_default on public.plans (default_for_new) where default_for_new;
alter table public.plans enable row level security;
create policy plans_select on public.plans for select to authenticated using (active or app.is_platform_admin());
revoke all on public.plans from anon, authenticated;
grant select on public.plans to authenticated;

create table public.subscriptions (
  tenant_id                uuid primary key references public.tenants (id) on delete cascade,
  plan_id                  uuid references public.plans (id),
  billing_interval         text check (billing_interval is null or billing_interval in ('month', 'year')),
  trial_ends_on            date,
  -- Paid up to and including this date. Both dates empty = no expiry (complimentary / pilot).
  paid_until               date,
  grace_days               integer not null default 15 check (grace_days between 0 and 90),
  -- Overrides of the plan's limits for this company (null = the plan's).
  seats                    integer check (seats is null or seats between 1 and 10000),
  modules                  text[] check (modules is null or modules <@ array['sales', 'inventory', 'purchasing']),
  message_allowance        integer check (message_allowance is null or message_allowance >= 0),
  ai_allowance             integer check (ai_allowance is null or ai_allowance >= 0),
  provider                 text check (provider is null or provider in ('razorpay')),
  provider_subscription_id text unique check (provider_subscription_id is null or provider_subscription_id ~ '^sub_[A-Za-z0-9]{6,40}$'),
  provider_status          text check (provider_status is null or char_length(provider_status) <= 40),
  pending_plan_id          uuid references public.plans (id),
  pending_interval         text check (pending_interval is null or pending_interval in ('month', 'year')),
  cancelled_at             timestamptz,
  notes                    text check (notes is null or char_length(notes) <= 1000),
  updated_at               timestamptz not null default now()
);
alter table public.subscriptions enable row level security;
revoke all on public.subscriptions from anon, authenticated;
create trigger subscriptions_audit after insert or update on public.subscriptions for each row execute function app.audit_row();

-- BILL-04: what happened, from the gateway and from the platform admin. Gateway events are applied once.
create table public.billing_events (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid references public.tenants (id) on delete cascade,
  provider     text not null check (provider in ('razorpay', 'platform', 'leo')),
  event_id     text check (event_id is null or char_length(event_id) <= 120),
  kind         text not null check (char_length(kind) <= 60),
  amount_paise bigint,
  details      jsonb not null default '{}'::jsonb,
  outcome      text,
  created_at   timestamptz not null default now(),
  unique (provider, event_id)
);
create index billing_events_tenant on public.billing_events (tenant_id, created_at desc);
alter table public.billing_events enable row level security;
revoke all on public.billing_events from anon, authenticated;

-- ===========================================================================
-- 2. Access from the subscription: state, modules, seats
-- ===========================================================================
-- unmanaged | trial | active | grace | suspended
create function app.billing_state(p_tenant uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when s.tenant_id is null then 'unmanaged'
    when s.paid_until is null and s.trial_ends_on is null then 'active'
    when s.paid_until >= app.tenant_today(p_tenant) then 'active'
    when s.trial_ends_on >= app.tenant_today(p_tenant) then 'trial'
    when greatest(s.paid_until, s.trial_ends_on) + s.grace_days >= app.tenant_today(p_tenant) then 'grace'
    else 'suspended' end
  from (select 1) one left join public.subscriptions s on s.tenant_id = p_tenant
$$;

create function app.billing_modules(p_tenant uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(s.modules, p.modules) from public.subscriptions s left join public.plans p on p.id = s.plan_id
  where s.tenant_id = p_tenant
$$;

create function app.seat_limit(p_tenant uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(s.seats, p.seats) from public.subscriptions s left join public.plans p on p.id = s.plan_id
  where s.tenant_id = p_tenant
$$;

-- What a permission needs from the plan. Suspended companies are read-only, but may still pay,
-- export and see everything (never lose their data).
create function app.billing_allows(p_tenant uuid, p_permission text) returns boolean
language sql stable security definer set search_path = '' as $$
  select (
      v.mods is null
      or case split_part(p_permission, '.', 1)
           when 'enquiries' then 'sales' when 'quotations' then 'sales' when 'orders' then 'sales'
           when 'inventory' then 'inventory' when 'purchasing' then 'purchasing' end is null
      or case split_part(p_permission, '.', 1)
           when 'enquiries' then 'sales' when 'quotations' then 'sales' when 'orders' then 'sales'
           when 'inventory' then 'inventory' when 'purchasing' then 'purchasing' end = any (v.mods))
    and (v.state <> 'suspended' or p_permission like '%.view' or p_permission like '%.export' or p_permission = 'billing.manage')
  from (select app.billing_state(p_tenant) as state, app.billing_modules(p_tenant) as mods) v
$$;

create or replace function app.has_permission(p_tenant uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.memberships m
    left join public.custom_roles cr on cr.id = m.custom_role_id and cr.archived_at is null
    where m.tenant_id = p_tenant and m.user_id = auth.uid() and m.status = 'active'
      and case when cr.id is not null then p_permission = any (cr.permissions)
               else exists (select 1 from public.role_permissions rp where rp.role = m.role and rp.permission = p_permission) end
      and not (m.role in ('owner', 'admin') and coalesce(app.jwt_aal() = 'aal1', false)
               and exists (select 1 from public.tenants t where t.id = p_tenant and t.mfa_required))
  ) and app.billing_allows(p_tenant, p_permission);
$$;

create or replace function app.user_has_permission(p_user uuid, p_tenant uuid, p_permission text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.memberships m
    left join public.custom_roles cr on cr.id = m.custom_role_id and cr.archived_at is null
    where m.tenant_id = p_tenant and m.user_id = p_user and m.status = 'active'
      and case when cr.id is not null then p_permission = any (cr.permissions)
               else exists (select 1 from public.role_permissions rp where rp.role = m.role and rp.permission = p_permission) end)
    and app.billing_allows(p_tenant, p_permission)
$$;

-- Seats: active members, plus invitations still open when inviting.
create function app.seat_guard_membership() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_limit integer := app.seat_limit(new.tenant_id);
begin
  if v_limit is not null and new.status = 'active' and (tg_op = 'INSERT' or old.status <> 'active')
     and (select count(*) from public.memberships where tenant_id = new.tenant_id and status = 'active' and id <> new.id) >= v_limit then
    raise exception 'seat limit reached' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger memberships_seats before insert or update of status on public.memberships
  for each row execute function app.seat_guard_membership();

create function app.seat_guard_invitation() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_limit integer := app.seat_limit(new.tenant_id);
begin
  if v_limit is not null
     and (select count(*) from public.memberships where tenant_id = new.tenant_id and status = 'active')
       + (select count(*) from public.invitations where tenant_id = new.tenant_id and accepted_at is null
            and revoked_at is null and expires_at > now()) >= v_limit then
    raise exception 'seat limit reached' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger invitations_seats before insert on public.invitations for each row execute function app.seat_guard_invitation();

-- New companies start the default plan's trial, when the platform has one.
create function app.start_default_trial() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_plan public.plans;
begin
  select * into v_plan from public.plans where default_for_new and active;
  if v_plan.id is not null then
    insert into public.subscriptions (tenant_id, plan_id, trial_ends_on)
    values (new.id, v_plan.id, app.tenant_today(new.id) + v_plan.trial_days);
    insert into public.billing_events (tenant_id, provider, kind, details)
    values (new.id, 'leo', 'trial.started', jsonb_build_object('plan', v_plan.code, 'days', v_plan.trial_days));
  end if;
  return new;
end;
$$;
create trigger tenants_default_trial after insert on public.tenants for each row execute function app.start_default_trial();

-- A suspended company's queued messages wait; nothing is deleted.
create or replace function public.worker_claim(p_key text, p_limit integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ids uuid[];
begin
  perform app.require_worker(p_key);
  select array_agg(id) into v_ids from (
    select id from public.messages
    where direction = 'out' and send_after <= now() and attempts < 5
      and (status = 'queued' or (status = 'sending' and locked_until < now()))
      and app.billing_state(tenant_id) <> 'suspended'
    order by send_after
    limit least(greatest(p_limit, 1), 100)
    for update skip locked) x;
  update public.messages set status = 'sending', attempts = attempts + 1, locked_until = now() + interval '5 minutes'
  where id = any (coalesce(v_ids, '{}'));
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', m.id, 'tenant_id', m.tenant_id, 'channel', m.channel, 'sender', m.sender, 'kind', m.kind, 'template', m.template,
      'language', m.language, 'params', m.params, 'to', m.to_phone, 'to_email', m.to_email, 'customer_id', m.customer_id,
      'attempts', m.attempts, 'company', t.name,
      'phone_number_id', t.wa_phone_number_id, 'upi_vpa', t.upi_vpa, 'upi_payee_name', coalesce(t.upi_payee_name, t.name)))
    from public.messages m join public.tenants t on t.id = m.tenant_id
    where m.id = any (coalesce(v_ids, '{}'))), '[]'::jsonb);
end;
$$;

-- ===========================================================================
-- 3. What the company sees (BILL-02)
-- ===========================================================================
-- For every member: enough to show the right banner and hide modules the plan does not include.
create function public.my_billing(p_tenant uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when app.is_member(p_tenant) then jsonb_build_object(
    'state', app.billing_state(p_tenant),
    'modules', app.billing_modules(p_tenant),
    'grace_ends_on', (select greatest(s.paid_until, s.trial_ends_on) + s.grace_days from public.subscriptions s where s.tenant_id = p_tenant),
    'trial_ends_on', (select s.trial_ends_on from public.subscriptions s where s.tenant_id = p_tenant)) end
$$;

-- Owner (billing.manage): plan, renewal, seats, usage this month, allowances, history.
create function public.billing_overview(p_tenant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_month date := date_trunc('month', app.tenant_today(p_tenant))::date;
  v_from timestamptz;
begin
  perform app.require_permission(p_tenant, 'billing.manage');
  v_from := (v_month::timestamp at time zone (select timezone from public.tenants where id = p_tenant));
  return (
    select jsonb_build_object(
      'state', app.billing_state(p_tenant),
      'plan', case when p.id is not null then jsonb_build_object('id', p.id, 'code', p.code, 'name', p.name) end,
      'interval', s.billing_interval,
      'trial_ends_on', s.trial_ends_on,
      'paid_until', s.paid_until,
      'grace_days', coalesce(s.grace_days, 15),
      'grace_ends_on', greatest(s.paid_until, s.trial_ends_on) + s.grace_days,
      'online', s.provider_subscription_id is not null,
      'provider_status', s.provider_status,
      'cancelled_at', s.cancelled_at,
      'pending_plan', (select name from public.plans where id = s.pending_plan_id),
      'modules', app.billing_modules(p_tenant),
      'seats', jsonb_build_object(
        'used', (select count(*) from public.memberships where tenant_id = p_tenant and status = 'active'),
        'invited', (select count(*) from public.invitations where tenant_id = p_tenant and accepted_at is null and revoked_at is null and expires_at > now()),
        'limit', app.seat_limit(p_tenant)),
      'usage', jsonb_build_object(
        'month', v_month,
        'whatsapp', (select count(*) from public.messages where tenant_id = p_tenant and channel = 'whatsapp' and direction = 'out'
                       and status in ('sent', 'delivered', 'read') and created_at >= v_from),
        'whatsapp_cost_paise', (select coalesce(sum(cost_paise), 0) from public.messages where tenant_id = p_tenant and channel = 'whatsapp'
                       and direction = 'out' and created_at >= v_from),
        'email', (select count(*) from public.messages where tenant_id = p_tenant and channel = 'email' and direction = 'out'
                       and status in ('sent', 'delivered', 'read') and created_at >= v_from),
        'ai', (select count(*) from public.ai_requests where tenant_id = p_tenant and created_at >= v_from)),
      'allowances', jsonb_build_object(
        'messages', coalesce(s.message_allowance, p.message_allowance),
        'ai', coalesce(s.ai_allowance, p.ai_allowance)),
      'events', coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'amount_paise', e.amount_paise, 'at', e.created_at,
                  'details', e.details) order by e.created_at desc)
                from (select * from public.billing_events where tenant_id = p_tenant order by created_at desc limit 50) e), '[]'::jsonb))
    from (select 1) one
    left join public.subscriptions s on s.tenant_id = p_tenant
    left join public.plans p on p.id = s.plan_id);
end;
$$;

-- ===========================================================================
-- 4. Self-serve checkout and recurring billing (BILL-05)
-- ===========================================================================
-- The Razorpay plan to subscribe to; the server then creates the subscription at Razorpay.
create function public.start_checkout(p_tenant uuid, p_plan uuid, p_interval text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_plan public.plans;
  v_ref text;
begin
  perform app.require_permission(p_tenant, 'billing.manage');
  select * into v_plan from public.plans where id = p_plan and active;
  v_ref := case p_interval when 'month' then v_plan.razorpay_plan_monthly when 'year' then v_plan.razorpay_plan_annual end;
  if v_plan.id is null or v_ref is null then
    raise exception 'plan not available online' using errcode = '22023';
  end if;
  return jsonb_build_object('razorpay_plan_id', v_ref, 'plan', v_plan.name,
    'amount_paise', case p_interval when 'month' then v_plan.monthly_price_paise else v_plan.annual_price_paise end);
end;
$$;

-- Remember the subscription just created at Razorpay; the plan changes when the first charge arrives.
create function public.record_checkout(p_tenant uuid, p_plan uuid, p_interval text, p_provider_subscription_id text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_permission(p_tenant, 'billing.manage');
  if p_interval not in ('month', 'year') or not exists (select 1 from public.plans where id = p_plan and active) then
    raise exception 'plan not available online' using errcode = '22023';
  end if;
  insert into public.subscriptions (tenant_id, provider, provider_subscription_id, provider_status, pending_plan_id, pending_interval)
  values (p_tenant, 'razorpay', p_provider_subscription_id, 'created', p_plan, p_interval)
  on conflict (tenant_id) do update set provider = 'razorpay', provider_subscription_id = excluded.provider_subscription_id,
    provider_status = 'created', pending_plan_id = p_plan, pending_interval = p_interval, cancelled_at = null, updated_at = now();
  insert into public.billing_events (tenant_id, provider, kind, details)
  values (p_tenant, 'leo', 'checkout.started', jsonb_build_object('plan', (select code from public.plans where id = p_plan),
    'interval', p_interval, 'by', auth.uid()));
end;
$$;

-- The online subscription, for cancelling it at Razorpay (owner only).
create function public.billing_subscription_ref(p_tenant uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_permission(p_tenant, 'billing.manage');
  return (select provider_subscription_id from public.subscriptions where tenant_id = p_tenant);
end;
$$;

-- A verified Razorpay subscription event (Leo's own account), applied once.
create function public.worker_billing_event(p_key text, p_event_id text, p_type text, p_subscription_id text,
  p_period_end date, p_amount_paise bigint, p_payment_id text, p_provider_status text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_sub public.subscriptions;
  v_outcome text := 'ignored';
begin
  perform app.require_worker(p_key);
  select * into v_sub from public.subscriptions where provider_subscription_id = p_subscription_id for update;
  insert into public.billing_events (tenant_id, provider, event_id, kind, amount_paise, details)
  values (v_sub.tenant_id, 'razorpay', p_event_id, left(p_type, 60), p_amount_paise,
    jsonb_strip_nulls(jsonb_build_object('payment_id', left(p_payment_id, 80), 'period_end', p_period_end, 'status', left(p_provider_status, 40))))
  on conflict (provider, event_id) do nothing;
  if not found then
    return jsonb_build_object('status', 'duplicate');
  end if;
  if v_sub.tenant_id is null then
    update public.billing_events set outcome = 'unknown_subscription' where provider = 'razorpay' and event_id = p_event_id;
    return jsonb_build_object('status', 'unknown_subscription');
  end if;

  if p_type in ('subscription.activated', 'subscription.charged') then
    update public.subscriptions set
      plan_id = coalesce(pending_plan_id, plan_id), billing_interval = coalesce(pending_interval, billing_interval),
      pending_plan_id = null, pending_interval = null,
      paid_until = case when p_period_end is null then paid_until else greatest(coalesce(paid_until, p_period_end), p_period_end) end,
      provider_status = left(p_provider_status, 40), cancelled_at = null, updated_at = now()
    where tenant_id = v_sub.tenant_id;
    v_outcome := 'applied';
  elsif p_type in ('subscription.halted', 'subscription.pending') then
    update public.subscriptions set provider_status = left(p_provider_status, 40), updated_at = now() where tenant_id = v_sub.tenant_id;
    perform app.notify(v_sub.tenant_id, m.user_id, 'billing_issue', jsonb_build_object('status', p_provider_status), '/settings/billing',
      'billing:' || p_event_id)
    from public.memberships m where m.tenant_id = v_sub.tenant_id and m.status = 'active' and m.role = 'owner';
    v_outcome := 'notified';
  elsif p_type in ('subscription.cancelled', 'subscription.completed') then
    update public.subscriptions set provider_status = left(p_provider_status, 40), cancelled_at = now(), updated_at = now()
    where tenant_id = v_sub.tenant_id;
    v_outcome := 'cancelled';
  end if;
  update public.billing_events set outcome = v_outcome where provider = 'razorpay' and event_id = p_event_id;
  return jsonb_build_object('status', v_outcome);
end;
$$;

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'follow_up_due', 'promise_broken', 'collector_assigned', 'message_failed', 'customer_replied', 'customer_opted_out',
  'tally_stale', 'enquiry_assigned', 'enquiry_follow_up', 'quotation_viewed', 'low_stock', 'tally_writeback_failed',
  'approval_requested', 'approval_decided', 'payment_received', 'billing_issue'));

-- ===========================================================================
-- 5. Platform admin (BILL-01). Added by hand in SQL: insert into app.platform_admins values ('<user id>');
-- ===========================================================================
create function public.am_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$ select app.is_platform_admin() $$;

create function app.require_platform_admin() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then
    raise exception 'permission denied' using errcode = '42501';
  end if;
end;
$$;

create function public.platform_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_platform_admin();
  return jsonb_build_object(
    'plans', coalesce((select jsonb_agg(to_jsonb(p) order by p.sort, p.name) from public.plans p), '[]'::jsonb),
    'tenants', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'name', t.name, 'created_at', t.created_at, 'state', app.billing_state(t.id),
        'members', (select count(*) from public.memberships m where m.tenant_id = t.id and m.status = 'active'),
        'plan_id', s.plan_id, 'trial_ends_on', s.trial_ends_on, 'paid_until', s.paid_until, 'grace_days', s.grace_days,
        'seats', s.seats, 'modules', s.modules, 'message_allowance', s.message_allowance, 'ai_allowance', s.ai_allowance,
        'notes', s.notes, 'online', s.provider_subscription_id is not null, 'provider_status', s.provider_status,
        'managed', s.tenant_id is not null) order by t.created_at desc)
      from public.tenants t left join public.subscriptions s on s.tenant_id = t.id), '[]'::jsonb));
end;
$$;

create function public.platform_save_plan(p_plan uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_modules text[] := case when jsonb_typeof(p -> 'modules') = 'array'
                           then array(select jsonb_array_elements_text(p -> 'modules')) end;
begin
  perform app.require_platform_admin();
  if coalesce((p ->> 'default_for_new')::boolean, false) then
    update public.plans set default_for_new = false where default_for_new and id is distinct from p_plan;
  end if;
  if p_plan is null then
    insert into public.plans (code, name) values (lower(btrim(p ->> 'code')), btrim(p ->> 'name')) returning id into v_id;
  else
    v_id := p_plan;
  end if;
  update public.plans set
    code = lower(btrim(p ->> 'code')), name = btrim(p ->> 'name'), description = app.clean(p ->> 'description'),
    monthly_price_paise = (p ->> 'monthly_price_paise')::bigint, annual_price_paise = (p ->> 'annual_price_paise')::bigint,
    seats = (p ->> 'seats')::integer, modules = v_modules,
    message_allowance = (p ->> 'message_allowance')::integer, ai_allowance = (p ->> 'ai_allowance')::integer,
    trial_days = coalesce((p ->> 'trial_days')::integer, 14), default_for_new = coalesce((p ->> 'default_for_new')::boolean, false),
    razorpay_plan_monthly = app.clean(p ->> 'razorpay_plan_monthly'), razorpay_plan_annual = app.clean(p ->> 'razorpay_plan_annual'),
    active = coalesce((p ->> 'active')::boolean, true), sort = coalesce((p ->> 'sort')::integer, 0), updated_at = now()
  where id = v_id;
  if not found then
    raise exception 'plan not found' using errcode = 'P0002';
  end if;
  return v_id;
end;
$$;

-- Assign a plan, trial, paid-up date, seats, modules and allowances (BILL-01). p.remove = true
-- returns the company to unmanaged (full access, no billing).
create function public.platform_set_subscription(p_tenant uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_modules text[] := case when jsonb_typeof(p -> 'modules') = 'array'
                           then array(select jsonb_array_elements_text(p -> 'modules')) end;
begin
  perform app.require_platform_admin();
  if not exists (select 1 from public.tenants where id = p_tenant) then
    raise exception 'company not found' using errcode = 'P0002';
  end if;
  if coalesce((p ->> 'remove')::boolean, false) then
    delete from public.subscriptions where tenant_id = p_tenant;
  else
    insert into public.subscriptions (tenant_id) values (p_tenant) on conflict (tenant_id) do nothing;
    update public.subscriptions set
      plan_id = (app.clean(p ->> 'plan_id'))::uuid, trial_ends_on = (app.clean(p ->> 'trial_ends_on'))::date,
      paid_until = (app.clean(p ->> 'paid_until'))::date, grace_days = coalesce((p ->> 'grace_days')::integer, 15),
      seats = (p ->> 'seats')::integer, modules = v_modules,
      message_allowance = (p ->> 'message_allowance')::integer, ai_allowance = (p ->> 'ai_allowance')::integer,
      notes = app.clean(p ->> 'notes'), updated_at = now()
    where tenant_id = p_tenant;
  end if;
  insert into public.billing_events (tenant_id, provider, kind, details)
  values (p_tenant, 'platform', case when coalesce((p ->> 'remove')::boolean, false) then 'admin.removed' else 'admin.updated' end,
    jsonb_strip_nulls(jsonb_build_object('plan', (select code from public.plans where id = (app.clean(p ->> 'plan_id'))::uuid),
      'trial_ends_on', app.clean(p ->> 'trial_ends_on'), 'paid_until', app.clean(p ->> 'paid_until'), 'by', auth.uid())));
end;
$$;

-- ===========================================================================
-- 6. Vertical packs and business cards
-- ===========================================================================
alter table public.tenants add column vertical_pack text not null default 'general'
  check (vertical_pack in ('general', 'chemicals', 'distribution'));

-- Choose the pack; its default quotation terms fill in only when the company has none yet.
create function public.set_vertical_pack(p_tenant uuid, p_pack text, p_terms text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_permission(p_tenant, 'settings.manage');
  update public.tenants set vertical_pack = p_pack,
    default_quote_terms = coalesce(default_quote_terms, left(app.clean(p_terms), 2000)), updated_at = now()
  where id = p_tenant;
end;
$$;

alter table public.ai_requests drop constraint ai_requests_feature_check;
alter table public.ai_requests add constraint ai_requests_feature_check
  check (feature in ('capture_extract', 'voice_transcribe', 'qa', 'draft', 'import_mapping', 'business_card'));

-- ===========================================================================
-- Grants
-- ===========================================================================
revoke all on all functions in schema app from public;
grant execute on function app.is_member(uuid), app.member_role(uuid), app.has_permission(uuid, text),
  app.tenant_today(uuid), app.normalize_name(text), app.can_attach(uuid, text, boolean),
  app.attachment_upload_allowed(text), app.attachment_read_allowed(text),
  app.my_branches(uuid), app.branch_ok(uuid, uuid), app.customer_visible(uuid),
  app.line_reserved_base(public.sales_order_lines), app.is_platform_admin() to authenticated;
grant execute on function app.attachment_public_read_allowed(text) to anon, authenticated;

revoke all on function
  public.my_billing(uuid), public.billing_overview(uuid), public.start_checkout(uuid, uuid, text),
  public.record_checkout(uuid, uuid, text, text), public.billing_subscription_ref(uuid),
  public.worker_billing_event(text, text, text, text, date, bigint, text, text), public.worker_claim(text, integer),
  public.am_platform_admin(), public.platform_overview(), public.platform_save_plan(uuid, jsonb),
  public.platform_set_subscription(uuid, jsonb), public.set_vertical_pack(uuid, text, text)
from public;
grant execute on function
  public.my_billing(uuid), public.billing_overview(uuid), public.start_checkout(uuid, uuid, text),
  public.record_checkout(uuid, uuid, text, text), public.billing_subscription_ref(uuid),
  public.am_platform_admin(), public.platform_overview(), public.platform_save_plan(uuid, jsonb),
  public.platform_set_subscription(uuid, jsonb), public.set_vertical_pack(uuid, text, text)
to authenticated;
grant execute on function public.worker_billing_event(text, text, text, text, date, bigint, text, text),
  public.worker_claim(text, integer) to anon, authenticated;
