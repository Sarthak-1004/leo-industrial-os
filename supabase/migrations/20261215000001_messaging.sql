-- Leo Industrial OS — Phase 4: WhatsApp reminders, statements, digests, staff bot, notifications
-- (PRD 9.3 WA-01/02/05/06/08, 9.5 COL-06/07/08/10, 9.7 DIG-01…03, NOT-01/02, TALLY-08 alerts)
--
-- Design:
--   * Every outgoing message is a row in `messages` first. A worker sends it later, so a failed
--     send never rolls back a business record (PRD 10.7). Delivery/read status comes back by webhook.
--   * Consent is checked when a message is queued: no opt-in, opted out, paused customer or no
--     WhatsApp number → the message is stored as 'blocked' with the reason (WA-06: blocked and logged).
--   * Quiet hours (default 19:00–09:00 tenant time) only delay customer messages (COL-07).
--   * The worker (cron route + WhatsApp webhook) authenticates with a worker key whose SHA-256 is in
--     app.worker_keys. Like the Tally connector, it can only call the worker_* functions below.
--   * Statement/pay links carry a random token; only its hash is stored (PRD 13 share links).

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------
alter table public.tenants
  add column upi_vpa text check (upi_vpa is null or upi_vpa ~ '^[A-Za-z0-9._-]{2,200}@[A-Za-z][A-Za-z0-9.]{1,63}$'),
  add column upi_payee_name text check (upi_payee_name is null or char_length(upi_payee_name) <= 100),
  -- The tenant's WhatsApp Business number as registered under Leo's Meta app (embedded signup).
  add column wa_phone_number_id text check (wa_phone_number_id is null or wa_phone_number_id ~ '^[0-9]{5,30}$'),
  add column wa_display_number text check (wa_display_number is null or wa_display_number ~ '^[0-9]{10,15}$'),
  add column quiet_start time not null default '19:00',
  add column quiet_end time not null default '09:00',
  -- COL-07 cadence: days relative to the due date (-3 = three days before). Off until reviewed.
  add column reminder_offsets integer[] not null default '{-3,0,7,15}'
    check (cardinality(reminder_offsets) between 1 and 8 and -30 <= all (reminder_offsets) and 120 >= all (reminder_offsets)),
  add column reminder_tone text not null default 'polite' check (reminder_tone in ('polite', 'firm')),
  add column reminders_active boolean not null default false,
  add column reminders_reviewed_at timestamptz,
  -- COL-10: the MSME-timeline reminder wording is off by default and needs owner approval.
  add column msme_template_enabled boolean not null default false;

create unique index tenants_wa_phone_key on public.tenants (wa_phone_number_id) where wa_phone_number_id is not null;

-- A human can stop reminders for one customer (e.g. during a dispute).
alter table public.customers add column reminders_paused boolean not null default false;

-- Per-member digest preferences (NOT-02). Null digest_enabled = the role default.
alter table public.memberships
  add column digest_enabled boolean,
  add column digest_time time not null default '08:30';

-- Which company the staff bot answers for, for people in several companies (WA-01).
alter table public.profiles add column bot_tenant_id uuid references public.tenants (id) on delete set null;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.messages (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references public.tenants (id) on delete cascade,
  direction           text not null default 'out' check (direction in ('out', 'in')),
  -- tenant = the company's own number (customer messages); bot = Leo's staff bot number.
  sender              text not null check (sender in ('tenant', 'bot')),
  kind                text not null check (kind in ('reminder', 'statement', 'digest', 'alert', 'bot_reply', 'inbound', 'consent_reply')),
  template            text,
  language            text not null default 'en' check (language in ('en', 'gu', 'hi')),
  params              jsonb not null default '{}'::jsonb,
  to_phone            text check (to_phone is null or to_phone ~ '^[0-9]{10,15}$'),
  from_phone          text,
  customer_id         uuid references public.customers (id) on delete set null,
  contact_id          uuid references public.customer_contacts (id) on delete set null,
  user_id             uuid references auth.users (id) on delete set null,
  status              text not null default 'queued'
                      check (status in ('queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'blocked', 'cancelled', 'received')),
  block_reason        text check (block_reason is null or block_reason in
                        ('no_consent', 'opted_out', 'paused', 'no_number', 'no_phone', 'no_balance')),
  send_after          timestamptz not null default now(),
  attempts            integer not null default 0,
  locked_until        timestamptz,
  provider_message_id text,
  error               text,
  cost_paise          numeric(12, 2),
  dedupe_key          text,
  created_by          uuid references auth.users (id) on delete set null,
  created_at          timestamptz not null default now(),
  sent_at             timestamptz,
  delivered_at        timestamptz,
  read_at             timestamptz
);
create unique index messages_dedupe on public.messages (tenant_id, dedupe_key) where dedupe_key is not null;
create unique index messages_provider_id on public.messages (provider_message_id) where provider_message_id is not null;
create index messages_due on public.messages (send_after) where status in ('queued', 'sending');
create index messages_customer on public.messages (customer_id, created_at desc);
create index messages_tenant_month on public.messages (tenant_id, created_at);

create table public.share_links (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id) on delete cascade,
  customer_id    uuid not null references public.customers (id) on delete cascade,
  kind           text not null default 'statement' check (kind in ('statement')),
  token_hash     text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at     timestamptz not null,
  revoked_at     timestamptz,
  message_id     uuid references public.messages (id) on delete set null,
  view_count     integer not null default 0,
  last_viewed_at timestamptz,
  created_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now()
);
create index share_links_customer on public.share_links (customer_id);

create table public.share_link_views (
  id         bigint generated always as identity primary key,
  link_id    uuid not null references public.share_links (id) on delete cascade,
  viewed_at  timestamptz not null default now(),
  ip_hash    text
);

create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  kind       text not null check (kind in ('follow_up_due', 'promise_broken', 'collector_assigned', 'message_failed',
                                             'customer_replied', 'customer_opted_out', 'tally_stale')),
  params     jsonb not null default '{}'::jsonb,
  link       text check (link is null or link ~ '^/'),
  dedupe_key text,
  created_at timestamptz not null default now(),
  read_at    timestamptz
);
create unique index notifications_dedupe on public.notifications (user_id, dedupe_key) where dedupe_key is not null;
create index notifications_user on public.notifications (user_id, created_at desc);

create table app.worker_keys (
  key_hash   text primary key check (key_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);

create trigger messages_audit after insert on public.messages
  for each row when (new.kind in ('reminder', 'statement')) execute function app.audit_row();
create trigger share_links_audit after insert or update of revoked_at on public.share_links
  for each row execute function app.audit_row();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.messages         enable row level security;
alter table public.share_links      enable row level security;
alter table public.share_link_views enable row level security;
alter table public.notifications    enable row level security;

-- Customer messages follow receivables access; staff messages are visible to their recipient.
create policy messages_select on public.messages for select to authenticated using (
  (customer_id is not null and app.has_permission(tenant_id, 'receivables.view'))
  or user_id = auth.uid()
  or app.has_permission(tenant_id, 'settings.manage')
);
create policy share_links_select on public.share_links for select to authenticated
  using (app.has_permission(tenant_id, 'receivables.view'));
create policy notifications_select on public.notifications for select to authenticated
  using (user_id = auth.uid() and app.is_member(tenant_id));

revoke all on public.messages, public.share_links, public.share_link_views, public.notifications from anon, authenticated;
grant select on public.messages, public.notifications to authenticated;
grant select (id, tenant_id, customer_id, kind, expires_at, revoked_at, message_id, view_count, last_viewed_at, created_by, created_at)
  on public.share_links to authenticated;
revoke all on app.worker_keys from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create function app.user_has_permission(p_user uuid, p_tenant uuid, p_permission text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m join public.role_permissions rp on rp.role = m.role
    where m.tenant_id = p_tenant and m.user_id = p_user and m.status = 'active' and rp.permission = p_permission)
$$;

create function app.require_worker(p_key text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_key is null or char_length(p_key) < 32 or not exists (
    select 1 from app.worker_keys where key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex')) then
    raise exception 'invalid worker key' using errcode = '28000';
  end if;
end;
$$;

-- Earliest moment at or after p_at that is outside the tenant's quiet hours.
create function app.next_send_time(p_tenant uuid, p_at timestamptz) returns timestamptz
language plpgsql stable security definer set search_path = '' as $$
declare
  v_t public.tenants;
  v_local timestamp;
  v_time time;
begin
  select * into v_t from public.tenants where id = p_tenant;
  v_local := p_at at time zone v_t.timezone;
  v_time := v_local::time;
  -- Quiet window wraps midnight when quiet_start > quiet_end (the usual 19:00–09:00 case).
  if (v_t.quiet_start > v_t.quiet_end and (v_time >= v_t.quiet_start or v_time < v_t.quiet_end))
     or (v_t.quiet_start < v_t.quiet_end and v_time >= v_t.quiet_start and v_time < v_t.quiet_end) then
    v_local := (case when v_time >= v_t.quiet_end then v_local::date + 1 else v_local::date end) + v_t.quiet_end;
    return v_local at time zone v_t.timezone;
  end if;
  return p_at;
end;
$$;

create function app.notify(p_tenant uuid, p_user uuid, p_kind text, p_params jsonb, p_link text, p_dedupe text)
returns void language sql security definer set search_path = '' as $$
  insert into public.notifications (tenant_id, user_id, kind, params, link, dedupe_key)
  values (p_tenant, p_user, p_kind, coalesce(p_params, '{}'::jsonb), p_link, p_dedupe)
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing
$$;

-- Owners and admins of a tenant (for alerts).
create function app.tenant_admins(p_tenant uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select user_id from public.memberships where tenant_id = p_tenant and status = 'active' and role in ('owner', 'admin')
$$;

-- Reminder content for one customer: open invoices (overdue first), totals, MSME deadline.
create function app.reminder_params(p_customer uuid, p_receivables uuid[]) returns jsonb
language sql stable security definer set search_path = '' as $$
  with inv as (
    select b.* from public.receivable_balances b
    where b.customer_id = p_customer and b.status in ('open', 'part_paid')
      and (p_receivables is null or cardinality(p_receivables) = 0 or b.id = any (p_receivables))
  )
  select jsonb_build_object(
    'customer_name', c.name,
    'company', t.name,
    'total_paise', (select coalesce(sum(balance_paise), 0) from inv),
    'overdue_paise', (select coalesce(sum(balance_paise), 0) from inv where days_overdue > 0),
    'oldest_days', (select coalesce(max(days_overdue), 0) from inv),
    'msme_deadline', (select min(msme_deadline) from inv),
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('ref', invoice_ref, 'due', due_date, 'balance_paise', balance_paise,
                                                              'days_overdue', days_overdue) order by due_date)
                          from (select * from inv order by due_date limit 5) x), '[]'::jsonb),
    'invoice_count', (select count(*) from inv),
    'has_upi', t.upi_vpa is not null)
  from public.customers c join public.tenants t on t.id = c.tenant_id
  where c.id = p_customer
$$;

-- Queue (or log as blocked) one customer message. Consent is checked here, at queue time.
create function app.queue_customer_message(
  p_customer uuid, p_contact uuid, p_kind text, p_template text, p_language text, p_params jsonb,
  p_send_at timestamptz, p_dedupe text, p_actor uuid
) returns public.messages
language plpgsql security definer set search_path = '' as $$
declare
  v_c public.customers;
  v_t public.tenants;
  v_contact public.customer_contacts;
  v_reason text;
  v_row public.messages;
begin
  select * into v_c from public.customers where id = p_customer;
  select * into v_t from public.tenants where id = v_c.tenant_id;
  if p_contact is not null then
    select * into v_contact from public.customer_contacts where id = p_contact and customer_id = p_customer and archived_at is null;
  else
    select * into v_contact from public.customer_contacts
    where customer_id = p_customer and archived_at is null and phone is not null and whatsapp_opt_in
    order by is_primary desc, created_at limit 1;
  end if;

  v_reason := case
    when v_t.wa_phone_number_id is null then 'no_number'
    when v_c.reminders_paused and p_kind = 'reminder' then 'paused'
    when v_contact.id is null or v_contact.phone is null then 'no_phone'
    when v_contact.opted_out_at is not null and not v_contact.whatsapp_opt_in then 'opted_out'
    when not v_contact.whatsapp_opt_in then 'no_consent'
    when p_kind = 'reminder' and coalesce((p_params ->> 'total_paise')::bigint, 0) <= 0 then 'no_balance'
  end;

  insert into public.messages (tenant_id, sender, kind, template, language, params, to_phone, customer_id, contact_id,
    status, block_reason, send_after, dedupe_key, created_by)
  values (v_c.tenant_id, 'tenant', p_kind, p_template, coalesce(p_language, v_c.preferred_locale), coalesce(p_params, '{}'::jsonb),
    v_contact.phone, p_customer, v_contact.id,
    case when v_reason is null then 'queued' else 'blocked' end, v_reason,
    app.next_send_time(v_c.tenant_id, coalesce(p_send_at, now())), p_dedupe, p_actor)
  on conflict (tenant_id, dedupe_key) where dedupe_key is not null do nothing
  returning * into v_row;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- User API
-- ---------------------------------------------------------------------------

-- WhatsApp number, UPI ID and quiet hours (settings.manage).
create function public.update_messaging_settings(p_tenant uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_permission(p_tenant, 'settings.manage');
  update public.tenants set
    upi_vpa = app.clean(p ->> 'upi_vpa'),
    upi_payee_name = app.clean(p ->> 'upi_payee_name'),
    wa_phone_number_id = app.clean(p ->> 'wa_phone_number_id'),
    wa_display_number = app.clean(p ->> 'wa_display_number'),
    quiet_start = coalesce((p ->> 'quiet_start')::time, quiet_start),
    quiet_end = coalesce((p ->> 'quiet_end')::time, quiet_end),
    msme_template_enabled = coalesce((p ->> 'msme_template_enabled')::boolean, msme_template_enabled)
  where id = p_tenant;
end;
$$;

-- COL-07: cadence rules. Turning them on requires the reviewer to confirm the preview.
create function public.save_reminder_rules(p_tenant uuid, p_offsets integer[], p_tone text, p_active boolean, p_reviewed boolean)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_t public.tenants;
begin
  perform app.require_permission(p_tenant, 'settings.manage');
  select * into v_t from public.tenants where id = p_tenant for update;
  if p_active and not coalesce(p_reviewed, false) then
    raise exception 'review the reminder preview before turning automatic reminders on' using errcode = '22023';
  end if;
  if p_active and v_t.wa_phone_number_id is null then
    raise exception 'connect a WhatsApp number first' using errcode = '22023';
  end if;
  update public.tenants set
    reminder_offsets = (select array_agg(distinct o order by o) from unnest(p_offsets) o),
    reminder_tone = p_tone,
    reminders_active = p_active,
    reminders_reviewed_at = case when p_active then now() else reminders_reviewed_at end
  where id = p_tenant;
end;
$$;

-- Who automatic reminders would go to today: the review step before activation (COL-07).
create function public.preview_cadence(p_tenant uuid, p_offsets integer[])
returns table (customer_id uuid, customer_name text, invoices integer, amount_paise bigint, blocked_reason text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform app.require_permission(p_tenant, 'receivables.view');
  return query
  with hits as (
    select b.customer_id, count(*)::integer as n, sum(b.balance_paise)::bigint as amount
    from public.receivable_balances b
    where b.tenant_id = p_tenant and b.status in ('open', 'part_paid')
      and (app.tenant_today(p_tenant) - b.due_date) = any (p_offsets)
    group by b.customer_id
  )
  select h.customer_id, c.name, h.n, h.amount,
    case
      when c.reminders_paused then 'paused'
      when not exists (select 1 from public.customer_contacts cc where cc.customer_id = c.id and cc.archived_at is null
                       and cc.phone is not null and cc.whatsapp_opt_in) then 'no_consent'
    end
  from hits h join public.customers c on c.id = h.customer_id
  where c.archived_at is null
  order by h.amount desc;
end;
$$;

-- COL-06: send (or schedule) a reminder to one customer. Returns the message id; check its status.
create function public.queue_reminder(
  p_customer uuid, p_contact uuid, p_tone text, p_language text, p_receivables uuid[], p_send_at timestamptz
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid := app.customer_tenant(p_customer);
  v_row public.messages;
begin
  perform app.require_permission(v_tenant, 'reminders.send');
  if p_tone not in ('polite', 'firm', 'msme') then
    raise exception 'unknown tone' using errcode = '22023';
  end if;
  if p_tone = 'msme' and not (select msme_template_enabled from public.tenants where id = v_tenant) then
    raise exception 'MSME reminder wording is not enabled' using errcode = '22023';
  end if;
  v_row := app.queue_customer_message(p_customer, p_contact, 'reminder', 'payment_reminder_' || p_tone, p_language,
    app.reminder_params(p_customer, p_receivables), p_send_at, null, auth.uid());
  return v_row.id;
end;
$$;

-- Bulk reminders for the selected customers, each to its primary consenting contact.
create function public.queue_bulk_reminders(p_tenant uuid, p_customers uuid[], p_tone text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_row public.messages;
  v_queued integer := 0;
  v_blocked jsonb := '{}'::jsonb;
begin
  perform app.require_permission(p_tenant, 'reminders.send');
  if p_tone not in ('polite', 'firm') or cardinality(p_customers) > 500 then
    raise exception 'invalid bulk reminder' using errcode = '22023';
  end if;
  foreach v_id in array p_customers loop
    if (select tenant_id from public.customers where id = v_id) is distinct from p_tenant then
      continue;
    end if;
    v_row := app.queue_customer_message(v_id, null, 'reminder', 'payment_reminder_' || p_tone, null,
      app.reminder_params(v_id, null), null, null, auth.uid());
    if v_row.status = 'queued' then
      v_queued := v_queued + 1;
    else
      v_blocked := jsonb_set(v_blocked, array[v_row.block_reason], to_jsonb(coalesce((v_blocked ->> v_row.block_reason)::integer, 0) + 1));
    end if;
  end loop;
  return jsonb_build_object('queued', v_queued, 'blocked', v_blocked);
end;
$$;

create function public.cancel_message(p_message uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
begin
  select tenant_id into v_tenant from public.messages where id = p_message;
  if v_tenant is null then
    raise exception 'message not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_tenant, 'reminders.send');
  update public.messages set status = 'cancelled' where id = p_message and status = 'queued';
end;
$$;

create function public.set_reminders_paused(p_customer uuid, p_paused boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_permission(app.customer_tenant(p_customer), 'customers.edit');
  update public.customers set reminders_paused = p_paused where id = p_customer;
end;
$$;

-- COL-08: a statement/pay link to share manually (the app keeps the token, only the hash is stored).
create function public.create_statement_link(p_customer uuid, p_token_hash text, p_days integer default 30) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid := app.customer_tenant(p_customer);
  v_id uuid;
begin
  perform app.require_permission(v_tenant, 'receivables.view');
  if p_days not between 1 and 90 then
    raise exception 'invalid validity period' using errcode = '22023';
  end if;
  insert into public.share_links (tenant_id, customer_id, token_hash, expires_at, created_by)
  values (v_tenant, p_customer, p_token_hash, now() + make_interval(days => p_days), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create function public.revoke_share_link(p_link uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
begin
  select tenant_id into v_tenant from public.share_links where id = p_link;
  if v_tenant is null then
    raise exception 'link not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_tenant, 'receivables.edit');
  update public.share_links set revoked_at = now() where id = p_link and revoked_at is null;
end;
$$;

-- Public statement page (anon). Only the one customer's open invoices; every view is logged.
create function public.public_statement(p_token text, p_ip_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_link public.share_links;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    return null;
  end if;
  select * into v_link from public.share_links
  where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    and revoked_at is null and expires_at > now();
  if v_link.id is null then
    return null;
  end if;
  update public.share_links set view_count = view_count + 1, last_viewed_at = now() where id = v_link.id;
  insert into public.share_link_views (link_id, ip_hash) values (v_link.id, left(p_ip_hash, 64));
  return (
    select jsonb_build_object(
      'company', t.name, 'company_gstin', t.gstin, 'company_address', t.address,
      'upi_vpa', t.upi_vpa, 'upi_payee_name', coalesce(t.upi_payee_name, t.name),
      'customer', c.name, 'customer_gstin', c.gstin, 'locale', c.preferred_locale, 'timezone', t.timezone,
      'today', app.tenant_today(t.id), 'expires_at', v_link.expires_at,
      'invoices', coalesce((
        select jsonb_agg(jsonb_build_object('ref', b.invoice_ref, 'date', b.invoice_date, 'due', b.due_date,
          'amount_paise', b.amount_paise, 'balance_paise', b.balance_paise, 'days_overdue', b.days_overdue,
          'bucket', b.bucket) order by b.due_date)
        from public.receivable_balances b where b.customer_id = c.id and b.status in ('open', 'part_paid')), '[]'::jsonb))
    from public.customers c join public.tenants t on t.id = c.tenant_id where c.id = v_link.customer_id);
end;
$$;

-- NOT-02: the caller's own digest preferences in one company.
create function public.update_my_digest(p_tenant uuid, p_enabled boolean, p_time time) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_member(p_tenant) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  update public.memberships set digest_enabled = p_enabled, digest_time = coalesce(p_time, digest_time)
  where tenant_id = p_tenant and user_id = auth.uid();
end;
$$;

create function public.mark_notifications_read(p_tenant uuid, p_ids uuid[]) returns void
language sql security definer set search_path = '' as $$
  update public.notifications set read_at = now()
  where tenant_id = p_tenant and user_id = auth.uid() and read_at is null
    and (p_ids is null or id = any (p_ids))
$$;

-- Monthly WhatsApp cost for the owner (WA-08).
create function public.message_costs(p_tenant uuid, p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_permission(p_tenant, 'settings.manage');
  return (
    select jsonb_build_object(
      'sent', count(*) filter (where status in ('sent', 'delivered', 'read')),
      'delivered', count(*) filter (where status in ('delivered', 'read')),
      'read', count(*) filter (where status = 'read'),
      'failed', count(*) filter (where status = 'failed'),
      'blocked', count(*) filter (where status = 'blocked'),
      'cost_paise', coalesce(sum(cost_paise), 0))
    from public.messages
    where tenant_id = p_tenant and direction = 'out' and sender = 'tenant'
      and created_at >= date_trunc('month', p_month) and created_at < date_trunc('month', p_month) + interval '1 month');
end;
$$;

-- Notify a newly assigned collector (NOT-01).
create function app.notify_collector() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.collector_id is not null and new.collector_id is distinct from old.collector_id
     and new.collector_id is distinct from auth.uid() then
    perform app.notify(new.tenant_id, new.collector_id, 'collector_assigned', jsonb_build_object('customer', new.name),
      '/customers/' || new.id, 'assigned:' || new.id || ':' || new.collector_id);
  end if;
  return new;
end;
$$;
create trigger customers_notify_collector after update of collector_id on public.customers
  for each row execute function app.notify_collector();

-- ---------------------------------------------------------------------------
-- Worker API (cron tick + WhatsApp webhook, authenticated by worker key)
-- ---------------------------------------------------------------------------

-- Scheduled work: cadence reminders, digests and notifications. Safe to call every few minutes:
-- every item has a per-day dedupe key.
create function public.worker_tick(p_key text) returns jsonb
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
  v_summary jsonb;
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

    -- DIG-01/02: daily digests on the staff bot, at each member's chosen time.
    for v_m in
      select m.*, p.phone, p.preferred_locale
      from public.memberships m join public.profiles p on p.id = m.user_id
      where m.tenant_id = v_t.id and m.status = 'active' and p.phone is not null
        and coalesce(m.digest_enabled, m.role in ('owner', 'admin', 'accounts'))
        and app.user_has_permission(m.user_id, v_t.id, 'receivables.view')
        and (now() at time zone v_t.timezone)::time >= m.digest_time
    loop
      v_summary := public.collections_summary(v_t.id);
      insert into public.messages (tenant_id, sender, kind, template, language, params, to_phone, user_id, dedupe_key)
      values (v_t.id, 'bot', 'digest',
        case when v_m.role in ('owner', 'admin') then 'owner_digest' else 'accounts_digest' end,
        v_m.preferred_locale,
        jsonb_build_object(
          'company', v_t.name,
          'date', v_today,
          'summary', v_summary,
          'collected_yesterday_paise', (select coalesce(sum(amount_paise), 0) from public.receipts
            where tenant_id = v_t.id and status <> 'cancelled' and matched_receipt_id is null and received_on = v_today - 1),
          'top', coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'overdue_paise', x.overdue_paise, 'days', x.oldest_days))
                           from (select * from public.customer_balances cb
                                 where cb.tenant_id = v_t.id and cb.overdue_paise > 0 and cb.archived_at is null
                                   and (v_m.role in ('owner', 'admin') or cb.collector_id = v_m.user_id or cb.collector_id is null)
                                 order by cb.priority desc limit 5) x), '[]'::jsonb),
          'tally_stale', v_t.tally_enabled and coalesce((select last_success_at < now() - interval '24 hours'
            from public.tally_connectors where tenant_id = v_t.id and revoked_at is null), false)),
        v_m.phone, v_m.user_id, 'digest:' || v_m.id || ':' || v_today)
      on conflict (tenant_id, dedupe_key) where dedupe_key is not null do nothing;
      if found then v_digests := v_digests + 1; end if;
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

-- Claim messages that are due. A claimed message is leased for 5 minutes; after 5 attempts it fails.
create function public.worker_claim(p_key text, p_limit integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ids uuid[];
begin
  perform app.require_worker(p_key);
  select array_agg(id) into v_ids from (
    select id from public.messages
    where direction = 'out' and send_after <= now() and attempts < 5
      and (status = 'queued' or (status = 'sending' and locked_until < now()))
    order by send_after
    limit least(greatest(p_limit, 1), 100)
    for update skip locked) x;
  update public.messages set status = 'sending', attempts = attempts + 1, locked_until = now() + interval '5 minutes'
  where id = any (coalesce(v_ids, '{}'));
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', m.id, 'tenant_id', m.tenant_id, 'sender', m.sender, 'kind', m.kind, 'template', m.template, 'language', m.language,
      'params', m.params, 'to', m.to_phone, 'customer_id', m.customer_id, 'attempts', m.attempts,
      'phone_number_id', t.wa_phone_number_id, 'upi_vpa', t.upi_vpa, 'upi_payee_name', coalesce(t.upi_payee_name, t.name)))
    from public.messages m join public.tenants t on t.id = m.tenant_id
    where m.id = any (coalesce(v_ids, '{}'))), '[]'::jsonb);
end;
$$;

-- The worker creates the statement link at send time, so the raw token is never stored anywhere.
create function public.worker_attach_link(p_key text, p_message uuid, p_token_hash text, p_days integer) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_m public.messages;
begin
  perform app.require_worker(p_key);
  select * into v_m from public.messages where id = p_message and status = 'sending';
  if v_m.customer_id is null then
    raise exception 'message has no customer' using errcode = '22023';
  end if;
  insert into public.share_links (tenant_id, customer_id, token_hash, expires_at, message_id, created_by)
  values (v_m.tenant_id, v_m.customer_id, p_token_hash, now() + make_interval(days => least(greatest(p_days, 1), 90)), p_message, v_m.created_by);
end;
$$;

-- Result of a send attempt. Permanent failures (or the 5th attempt) notify whoever sent it (WA-09).
create function public.worker_report(p_key text, p_message uuid, p_ok boolean, p_provider_id text, p_error text,
  p_permanent boolean, p_cost_paise numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_m public.messages;
begin
  perform app.require_worker(p_key);
  select * into v_m from public.messages where id = p_message for update;
  if p_ok then
    update public.messages set status = 'sent', sent_at = now(), provider_message_id = p_provider_id, error = null,
      cost_paise = p_cost_paise, locked_until = null
    where id = p_message;
    return;
  end if;
  if coalesce(p_permanent, false) or v_m.attempts >= 5 then
    update public.messages set status = 'failed', error = left(p_error, 500), locked_until = null where id = p_message;
    if v_m.created_by is not null then
      perform app.notify(v_m.tenant_id, v_m.created_by, 'message_failed',
        jsonb_build_object('customer', (select name from public.customers where id = v_m.customer_id), 'error', left(p_error, 200)),
        case when v_m.customer_id is not null then '/customers/' || v_m.customer_id || '?tab=timeline' end, 'failed:' || p_message);
    end if;
  else
    -- Retry with backoff: 2, 4, 8, 16 minutes.
    update public.messages set status = 'queued', error = left(p_error, 500), locked_until = null,
      send_after = now() + make_interval(mins => power(2, v_m.attempts)::integer)
    where id = p_message;
  end if;
end;
$$;

-- Delivery receipts from the provider webhook. Status only moves forward.
create function public.worker_status(p_key text, p_provider_id text, p_status text, p_error text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_worker(p_key);
  update public.messages set
    status = case
      when p_status = 'failed' then 'failed'
      when p_status = 'read' then 'read'
      when p_status = 'delivered' and status <> 'read' then 'delivered'
      else status end,
    delivered_at = case when p_status in ('delivered', 'read') then coalesce(delivered_at, now()) else delivered_at end,
    read_at = case when p_status = 'read' then coalesce(read_at, now()) else read_at end,
    error = case when p_status = 'failed' then left(p_error, 500) else error end
  where provider_message_id = p_provider_id;
end;
$$;

-- A customer wrote to the tenant's number. STOP/START change consent immediately (WA-06).
create function public.worker_inbound_customer(p_key text, p_phone_number_id text, p_from text, p_text text, p_provider_id text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_t public.tenants;
  v_contact public.customer_contacts;
  v_word text := lower(btrim(coalesce(p_text, '')));
  v_action text := 'logged';
  v_locale text;
begin
  perform app.require_worker(p_key);
  select * into v_t from public.tenants where wa_phone_number_id = p_phone_number_id;
  if v_t.id is null then
    return jsonb_build_object('action', 'unknown_number');
  end if;
  select * into v_contact from public.customer_contacts
  where tenant_id = v_t.id and phone = p_from and archived_at is null order by is_primary desc limit 1;
  v_locale := coalesce((select preferred_locale from public.customers where id = v_contact.customer_id), v_t.default_locale);

  insert into public.messages (tenant_id, direction, sender, kind, language, params, from_phone, customer_id, contact_id,
    status, provider_message_id)
  values (v_t.id, 'in', 'tenant', 'inbound', v_locale, jsonb_build_object('text', left(p_text, 2000)), p_from,
    v_contact.customer_id, v_contact.id, 'received', p_provider_id)
  on conflict (provider_message_id) where provider_message_id is not null do nothing;
  if not found then
    return jsonb_build_object('action', 'duplicate');
  end if;

  if v_word in ('stop', 'unsubscribe', 'બંધ', 'બંધ કરો', 'रोकें', 'बंद', 'बंद करें') then
    update public.customer_contacts set whatsapp_opt_in = false, opted_out_at = now()
    where tenant_id = v_t.id and phone = p_from and archived_at is null;
    -- Anything still queued for this number is not sent.
    update public.messages set status = 'blocked', block_reason = 'opted_out'
    where tenant_id = v_t.id and to_phone = p_from and status = 'queued';
    v_action := 'opted_out';
    perform app.notify(v_t.id, coalesce(c.collector_id, a), 'customer_opted_out', jsonb_build_object('customer', c.name),
      '/customers/' || c.id || '?tab=contacts', 'optout:' || p_provider_id)
    from public.customers c, app.tenant_admins(v_t.id) a where c.id = v_contact.customer_id;
  elsif v_word in ('start', 'subscribe', 'શરૂ', 'शुरू') then
    update public.customer_contacts set whatsapp_opt_in = true, opted_out_at = null,
      opt_in_source = 'Customer sent START on WhatsApp ' || to_char(now(), 'YYYY-MM-DD')
    where tenant_id = v_t.id and phone = p_from and archived_at is null;
    v_action := 'opted_in';
  elsif v_contact.customer_id is not null then
    perform app.notify(v_t.id, coalesce(c.collector_id, a), 'customer_replied',
      jsonb_build_object('customer', c.name, 'text', left(p_text, 140)), '/customers/' || c.id || '?tab=timeline', 'reply:' || p_provider_id)
    from public.customers c, app.tenant_admins(v_t.id) a where c.id = v_contact.customer_id;
  end if;
  return jsonb_build_object('action', v_action, 'locale', v_locale, 'tenant_id', v_t.id, 'company', v_t.name,
    'phone_number_id', v_t.wa_phone_number_id);
end;
$$;

-- WA-01: who is writing to the staff bot. Unknown numbers get nothing.
create function public.worker_bot_identify(p_key text, p_phone text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_p public.profiles;
begin
  perform app.require_worker(p_key);
  select * into v_p from public.profiles where phone = p_phone;
  if v_p.id is null or not exists (select 1 from public.memberships where user_id = v_p.id and status = 'active') then
    return null;
  end if;
  return jsonb_build_object(
    'user_id', v_p.id, 'name', v_p.display_name, 'locale', v_p.preferred_locale,
    'active_tenant', coalesce(
      (select m.tenant_id from public.memberships m where m.user_id = v_p.id and m.tenant_id = v_p.bot_tenant_id and m.status = 'active'),
      (select m.tenant_id from public.memberships m where m.user_id = v_p.id and m.status = 'active' order by m.created_at limit 1)),
    'tenants', (select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'role', m.role) order by m.created_at)
                from public.memberships m join public.tenants t on t.id = m.tenant_id
                where m.user_id = v_p.id and m.status = 'active'));
end;
$$;

create function public.worker_bot_set_tenant(p_key text, p_user uuid, p_tenant uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_worker(p_key);
  update public.profiles set bot_tenant_id = p_tenant
  where id = p_user and exists (select 1 from public.memberships where user_id = p_user and tenant_id = p_tenant and status = 'active');
  return found;
end;
$$;

-- WA-02: bot queries. Every answer re-checks the user's permission in that company.
create function public.worker_bot_query(p_key text, p_user uuid, p_tenant uuid, p_query text, p_arg text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_arg text := app.normalize_name(p_arg);
begin
  perform app.require_worker(p_key);
  if not app.user_has_permission(p_user, p_tenant, 'receivables.view') then
    return jsonb_build_object('denied', true);
  end if;
  return case p_query
    when 'today' then jsonb_build_object('summary', public.collections_summary(p_tenant))
    when 'overdue' then jsonb_build_object('customers', coalesce((
      select jsonb_agg(jsonb_build_object('name', name, 'overdue_paise', overdue_paise, 'days', oldest_days))
      from (select * from public.customer_balances where tenant_id = p_tenant and overdue_paise > 0 and archived_at is null
            order by priority desc limit 10) x), '[]'::jsonb))
    when 'balance' then jsonb_build_object('customers', coalesce((
      select jsonb_agg(jsonb_build_object('name', name, 'outstanding_paise', outstanding_paise, 'overdue_paise', overdue_paise,
                                          'days', oldest_days))
      from (select * from public.customer_balances where tenant_id = p_tenant and archived_at is null
              and char_length(v_arg) >= 2 and app.normalize_name(name) like '%' || v_arg || '%'
            order by outstanding_paise desc limit 5) x), '[]'::jsonb))
    when 'followups' then jsonb_build_object('customers', coalesce((
      select jsonb_agg(jsonb_build_object('name', name, 'overdue_paise', overdue_paise, 'next', next_action_on))
      from (select * from public.customer_balances where tenant_id = p_tenant and archived_at is null
              and collector_id = p_user and next_action_on <= app.tenant_today(p_tenant)
            order by next_action_on, priority desc limit 10) x), '[]'::jsonb))
    else jsonb_build_object('unknown', true)
  end;
end;
$$;

-- Log a bot reply so staff conversations are auditable (sent directly within WhatsApp's 24 h window).
create function public.worker_log_bot_message(p_key text, p_tenant uuid, p_user uuid, p_to text, p_direction text, p_text text,
  p_provider_id text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_worker(p_key);
  insert into public.messages (tenant_id, direction, sender, kind, params, to_phone, from_phone, user_id, status, provider_message_id, sent_at)
  values (p_tenant, p_direction, 'bot', case when p_direction = 'in' then 'inbound' else 'bot_reply' end,
    jsonb_build_object('text', left(p_text, 2000)), case when p_direction = 'out' then p_to end,
    case when p_direction = 'in' then p_to end, p_user, case when p_direction = 'in' then 'received' else 'sent' end,
    p_provider_id, now())
  on conflict (provider_message_id) where provider_message_id is not null do nothing;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke all on all functions in schema app from public;
grant execute on function app.is_member(uuid), app.member_role(uuid), app.has_permission(uuid, text),
  app.tenant_today(uuid), app.normalize_name(text) to authenticated;

revoke all on function
  public.update_messaging_settings(uuid, jsonb),
  public.save_reminder_rules(uuid, integer[], text, boolean, boolean),
  public.preview_cadence(uuid, integer[]),
  public.queue_reminder(uuid, uuid, text, text, uuid[], timestamptz),
  public.queue_bulk_reminders(uuid, uuid[], text),
  public.cancel_message(uuid),
  public.set_reminders_paused(uuid, boolean),
  public.create_statement_link(uuid, text, integer),
  public.revoke_share_link(uuid),
  public.public_statement(text, text),
  public.update_my_digest(uuid, boolean, time),
  public.mark_notifications_read(uuid, uuid[]),
  public.message_costs(uuid, date),
  public.worker_tick(text),
  public.worker_claim(text, integer),
  public.worker_attach_link(text, uuid, text, integer),
  public.worker_report(text, uuid, boolean, text, text, boolean, numeric),
  public.worker_status(text, text, text, text),
  public.worker_inbound_customer(text, text, text, text, text),
  public.worker_bot_identify(text, text),
  public.worker_bot_set_tenant(text, uuid, uuid),
  public.worker_bot_query(text, uuid, uuid, text, text),
  public.worker_log_bot_message(text, uuid, uuid, text, text, text, text)
from public;

grant execute on function
  public.update_messaging_settings(uuid, jsonb),
  public.save_reminder_rules(uuid, integer[], text, boolean, boolean),
  public.preview_cadence(uuid, integer[]),
  public.queue_reminder(uuid, uuid, text, text, uuid[], timestamptz),
  public.queue_bulk_reminders(uuid, uuid[], text),
  public.cancel_message(uuid),
  public.set_reminders_paused(uuid, boolean),
  public.create_statement_link(uuid, text, integer),
  public.revoke_share_link(uuid),
  public.update_my_digest(uuid, boolean, time),
  public.mark_notifications_read(uuid, uuid[]),
  public.message_costs(uuid, date)
to authenticated;

-- Public statement page and the worker have no user session.
grant execute on function
  public.public_statement(text, text),
  public.worker_tick(text),
  public.worker_claim(text, integer),
  public.worker_attach_link(text, uuid, text, integer),
  public.worker_report(text, uuid, boolean, text, text, boolean, numeric),
  public.worker_status(text, text, text, text),
  public.worker_inbound_customer(text, text, text, text, text),
  public.worker_bot_identify(text, text),
  public.worker_bot_set_tenant(text, uuid, uuid),
  public.worker_bot_query(text, uuid, uuid, text, text),
  public.worker_log_bot_message(text, uuid, uuid, text, text, text, text)
to anon, authenticated;
