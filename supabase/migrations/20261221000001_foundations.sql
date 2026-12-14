-- Leo Industrial OS — Phase 9: foundations
-- (PRD DATA-06 attachments, NOT-03 email, TALLY-02/04 suppliers and credit notes, PLAT-05 document
--  settings, PLAT-07 onboarding checklist, AUD-03 security events, DATA-05 global search)
--
-- Same security model as before: reads go through RLS, writes only through the SECURITY DEFINER
-- functions below, which re-check identity, company and permission.

-- ===========================================================================
-- 1. Attachments (DATA-06)
-- ===========================================================================
-- Files live in the private Storage bucket `attachments` at <tenant>/<entity type>/<entity>/<id>.
-- Upload is two steps, so a file only counts once Storage really holds it:
--   begin_attachment  → a pending row; Storage accepts exactly that path from exactly that user
--   finish_attachment → the size and type Storage recorded are checked, then the row is ready
-- Downloads use short-lived signed URLs, allowed only for ready files on records the user may view.
-- Removing an attachment hides it (removed, with who and why); nothing is erased.

create table public.attachments (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id) on delete cascade,
  entity_type   text not null check (entity_type in
                  ('customer', 'enquiry', 'quotation', 'sales_order', 'supplier', 'purchase_order', 'job_work_challan', 'item')),
  entity_id     uuid not null,
  file_name     text not null check (char_length(file_name) between 1 and 200),
  mime_type     text not null check (char_length(mime_type) <= 120),
  size_bytes    bigint check (size_bytes is null or size_bytes between 1 and 10485760),
  storage_path  text not null unique,
  status        text not null default 'pending' check (status in ('pending', 'ready', 'removed')),
  uploaded_by   uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  ready_at      timestamptz,
  removed_at    timestamptz,
  removed_by    uuid references auth.users (id) on delete set null,
  remove_reason text check (remove_reason is null or char_length(remove_reason) <= 300)
);
create index attachments_entity on public.attachments (tenant_id, entity_type, entity_id, created_at desc);

create trigger attachments_audit after insert or update of status on public.attachments
  for each row execute function app.audit_row();

-- 10 MB: enough for a scanned PO, a COA or a phone photo; the bucket enforces the same limit.
create function app.attachment_mime_ok(p_mime text) returns boolean
language sql immutable set search_path = '' as $$
  select p_mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'text/csv',
    'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
$$;

-- Who may see (p_write = false) or add/remove (p_write = true) files on a kind of record.
create function app.can_attach(p_tenant uuid, p_entity_type text, p_write boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select case p_entity_type
    when 'customer' then app.has_permission(p_tenant, case when p_write then 'customers.edit' else 'customers.view' end)
    when 'enquiry' then app.has_permission(p_tenant, case when p_write then 'enquiries.edit' else 'enquiries.view' end)
    when 'quotation' then app.has_permission(p_tenant, case when p_write then 'quotations.create' else 'quotations.view' end)
    when 'sales_order' then case when p_write
      then app.has_permission(p_tenant, 'orders.create') or app.has_permission(p_tenant, 'orders.edit')
      else app.has_permission(p_tenant, 'orders.view') end
    -- Suppliers are also job workers, managed by the store (same rule as suppliers_select / save_supplier).
    when 'supplier' then case when p_write
      then app.has_permission(p_tenant, 'purchasing.create') or app.has_permission(p_tenant, 'inventory.move')
      else app.has_permission(p_tenant, 'purchasing.view') or app.has_permission(p_tenant, 'inventory.view') end
    when 'purchase_order' then app.has_permission(p_tenant, case when p_write then 'purchasing.create' else 'purchasing.view' end)
    when 'job_work_challan' then app.has_permission(p_tenant, case when p_write then 'inventory.move' else 'inventory.view' end)
    when 'item' then app.has_permission(p_tenant, case when p_write then 'inventory.move' else 'inventory.view' end)
    else false
  end
$$;

create function app.attachment_entity_exists(p_tenant uuid, p_entity_type text, p_entity_id uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return case p_entity_type
    when 'customer' then exists (select 1 from public.customers where id = p_entity_id and tenant_id = p_tenant)
    when 'enquiry' then exists (select 1 from public.enquiries where id = p_entity_id and tenant_id = p_tenant)
    when 'quotation' then exists (select 1 from public.quotations where id = p_entity_id and tenant_id = p_tenant)
    when 'sales_order' then exists (select 1 from public.sales_orders where id = p_entity_id and tenant_id = p_tenant)
    when 'supplier' then exists (select 1 from public.suppliers where id = p_entity_id and tenant_id = p_tenant)
    when 'purchase_order' then exists (select 1 from public.purchase_orders where id = p_entity_id and tenant_id = p_tenant)
    when 'job_work_challan' then exists (select 1 from public.job_work_challans where id = p_entity_id and tenant_id = p_tenant)
    when 'item' then exists (select 1 from public.items where id = p_entity_id and tenant_id = p_tenant)
    else false
  end;
end;
$$;

-- Storage policies call these two (as the signed-in user).
create function app.attachment_upload_allowed(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.attachments a
    where a.storage_path = p_path and a.status = 'pending' and a.uploaded_by = auth.uid()
      and a.created_at > now() - interval '1 hour' and app.can_attach(a.tenant_id, a.entity_type, true))
$$;

create function app.attachment_read_allowed(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.attachments a
    where a.storage_path = p_path and a.status = 'ready' and app.can_attach(a.tenant_id, a.entity_type, false))
$$;

alter table public.attachments enable row level security;
create policy attachments_select on public.attachments for select to authenticated
  using (status = 'ready' and app.can_attach(tenant_id, entity_type, false));
revoke all on public.attachments from anon, authenticated;
grant select on public.attachments to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('attachments', 'attachments', false, 10485760, array[
  'application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'text/csv',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do nothing;

-- No update or delete policy: a stored file is never overwritten or erased through the API.
create policy leo_attachments_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments' and app.attachment_upload_allowed(name));
create policy leo_attachments_select on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and app.attachment_read_allowed(name));

-- Step 1: reserve a path. Returns {id, path}.
create function public.begin_attachment(p_tenant uuid, p_entity_type text, p_entity_id uuid, p_file_name text,
  p_mime text, p_size bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := gen_random_uuid();
  v_path text;
  v_name text := left(btrim(regexp_replace(coalesce(p_file_name, ''), '[\x00-\x1f/\\]', '_', 'g')), 200);
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if not app.can_attach(p_tenant, p_entity_type, true) then
    raise exception 'permission denied: attachments' using errcode = '42501';
  end if;
  if not app.attachment_entity_exists(p_tenant, p_entity_type, p_entity_id) then
    raise exception 'record not found' using errcode = 'P0002';
  end if;
  if not app.attachment_mime_ok(p_mime) then
    raise exception 'file type not allowed' using errcode = '22023';
  end if;
  if p_size is null or p_size < 1 or p_size > 10485760 then
    raise exception 'file too large' using errcode = '22023';
  end if;
  if v_name = '' then
    raise exception 'file name required' using errcode = '22023';
  end if;
  if (select count(*) from public.attachments where uploaded_by = auth.uid() and status = 'pending'
      and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'too many uploads in progress' using errcode = '54000';
  end if;
  v_path := p_tenant || '/' || p_entity_type || '/' || p_entity_id || '/' || v_id;
  insert into public.attachments (id, tenant_id, entity_type, entity_id, file_name, mime_type, storage_path, uploaded_by)
  values (v_id, p_tenant, p_entity_type, p_entity_id, v_name, p_mime, v_path, auth.uid());
  return jsonb_build_object('id', v_id, 'path', v_path);
end;
$$;

-- Step 2: the file is in Storage. Its recorded size and type are what count, not the browser's claim.
create function public.finish_attachment(p_attachment uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_a public.attachments;
  v_size bigint;
  v_mime text;
begin
  select * into v_a from public.attachments where id = p_attachment for update;
  if v_a.id is null or v_a.uploaded_by is distinct from auth.uid() or not app.can_attach(v_a.tenant_id, v_a.entity_type, true) then
    raise exception 'attachment not found' using errcode = 'P0002';
  end if;
  if v_a.status = 'ready' then
    return;
  end if;
  if v_a.status <> 'pending' then
    raise exception 'attachment not found' using errcode = 'P0002';
  end if;
  select (o.metadata ->> 'size')::bigint, lower(split_part(o.metadata ->> 'mimetype', ';', 1))
  into v_size, v_mime
  from storage.objects o where o.bucket_id = 'attachments' and o.name = v_a.storage_path;
  if not found then
    raise exception 'file not uploaded' using errcode = 'P0002';
  end if;
  if v_size is null or v_size < 1 or v_size > 10485760 then
    raise exception 'file too large' using errcode = '22023';
  end if;
  if v_mime is not null and not app.attachment_mime_ok(v_mime) then
    raise exception 'file type not allowed' using errcode = '22023';
  end if;
  update public.attachments set status = 'ready', ready_at = now(), size_bytes = v_size,
    mime_type = coalesce(v_mime, mime_type)
  where id = p_attachment;
end;
$$;

create function public.remove_attachment(p_attachment uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_a public.attachments;
begin
  select * into v_a from public.attachments where id = p_attachment and status = 'ready' for update;
  if v_a.id is null or not app.can_attach(v_a.tenant_id, v_a.entity_type, false) then
    raise exception 'attachment not found' using errcode = 'P0002';
  end if;
  if not app.can_attach(v_a.tenant_id, v_a.entity_type, true) then
    raise exception 'permission denied: attachments' using errcode = '42501';
  end if;
  update public.attachments set status = 'removed', removed_at = now(), removed_by = auth.uid(),
    remove_reason = left(app.clean(p_reason), 300)
  where id = p_attachment;
end;
$$;

-- ===========================================================================
-- 2. Email (NOT-03): invitations and customer statements
-- ===========================================================================
-- Emails are messages like WhatsApp ones: a row first, sent by the worker, failures never undo the
-- business action. Links are created by the worker at send time; only their hashes are stored.

alter table public.messages
  add column channel text not null default 'whatsapp' check (channel in ('whatsapp', 'email')),
  add column to_email text check (to_email is null or to_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$');
alter table public.messages drop constraint messages_kind_check;
alter table public.messages add constraint messages_kind_check
  check (kind in ('reminder', 'statement', 'digest', 'alert', 'bot_reply', 'inbound', 'consent_reply', 'dispatch', 'report',
                  'invitation'));
alter table public.messages add constraint messages_email_check check (channel <> 'email' or to_email is not null);

-- The emailed invitation carries its own token (made by the worker), so the link shown to the
-- inviter and the one in the email both work, and neither raw token is stored.
alter table public.invitations add column email_token_hash text unique
  check (email_token_hash is null or email_token_hash ~ '^[0-9a-f]{64}$');

-- Secrets never reach the audit log: the emailed token's hash is stripped like the others. (Setting
-- it at send time then changes nothing visible, so it leaves no audit entry.)
create or replace function app.audit_row()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) - 'token_hash' - 'key_hash' - 'email_token_hash' end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) - 'token_hash' - 'key_hash' - 'email_token_hash' end;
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

create or replace function public.accept_invitation(p_token_hash text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_inv public.invitations;
  v_phone text;
  v_email text;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select * into v_inv from public.invitations
  where (token_hash = p_token_hash or email_token_hash = p_token_hash)
    and accepted_at is null and revoked_at is null and expires_at > now()
  for update;
  if not found then
    raise exception 'invitation is invalid or expired' using errcode = 'P0002';
  end if;

  select regexp_replace(coalesce(u.phone, ''), '\D', '', 'g'), lower(u.email)
  into v_phone, v_email
  from auth.users u where u.id = auth.uid();

  if not ((v_inv.phone is not null and v_inv.phone = v_phone)
       or (v_inv.email is not null and v_inv.email = v_email)) then
    raise exception 'invitation was sent to a different phone or email' using errcode = '42501';
  end if;

  -- An existing owner keeps ownership: role changes for owners go through change_member_role,
  -- which refuses to remove a company's last owner.
  insert into public.memberships (tenant_id, user_id, role)
  values (v_inv.tenant_id, auth.uid(), v_inv.role)
  on conflict (tenant_id, user_id) do update
    set role = case when public.memberships.role = 'owner' then public.memberships.role else excluded.role end,
        status = 'active';

  update public.invitations set accepted_at = now(), accepted_by = auth.uid() where id = v_inv.id;
  return v_inv.tenant_id;
end;
$$;

-- Email an invitation that was made for an email address (users.manage). At most 3 a day each.
create function public.queue_invite_email(p_invitation uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_inv public.invitations;
  v_t public.tenants;
  v_id uuid;
begin
  select * into v_inv from public.invitations where id = p_invitation;
  if v_inv.id is null then
    raise exception 'invitation not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_inv.tenant_id, 'users.manage');
  if v_inv.email is null then
    raise exception 'invitation has no email address' using errcode = '22023';
  end if;
  if v_inv.accepted_at is not null or v_inv.revoked_at is not null or v_inv.expires_at <= now() then
    raise exception 'invitation is invalid or expired' using errcode = 'P0002';
  end if;
  if (select count(*) from public.messages where tenant_id = v_inv.tenant_id and kind = 'invitation'
      and params ->> 'invitation_id' = p_invitation::text and created_at > now() - interval '1 day') >= 3 then
    raise exception 'too many emails' using errcode = '54000';
  end if;
  select * into v_t from public.tenants where id = v_inv.tenant_id;
  insert into public.messages (tenant_id, channel, sender, kind, language, params, to_email, user_id, created_by)
  values (v_inv.tenant_id, 'email', 'bot', 'invitation', v_t.default_locale,
    jsonb_build_object('invitation_id', v_inv.id, 'company', v_t.name, 'role', v_inv.role, 'expires_at', v_inv.expires_at,
      'inviter', (select coalesce(display_name, email, phone) from public.profiles where id = auth.uid())),
    v_inv.email, null, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- Email a customer their statement with a link to it (reminders.send). Goes to the chosen contact,
-- or the first contact with an email address, primary first. At most 3 a day per customer.
create function public.queue_statement_email(p_customer uuid, p_contact uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_c public.customers;
  v_contact public.customer_contacts;
  v_id uuid;
begin
  select * into v_c from public.customers where id = p_customer;
  if v_c.id is null then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_c.tenant_id, 'reminders.send');
  select * into v_contact from public.customer_contacts
  where customer_id = p_customer and archived_at is null and email is not null
    and (p_contact is null or id = p_contact)
  order by is_primary desc, created_at limit 1;
  if v_contact.id is null then
    raise exception 'no email address for this customer' using errcode = '22023';
  end if;
  if (select count(*) from public.messages where customer_id = p_customer and channel = 'email' and kind = 'statement'
      and created_at > now() - interval '1 day') >= 3 then
    raise exception 'too many emails' using errcode = '54000';
  end if;
  insert into public.messages (tenant_id, channel, sender, kind, language, params, to_email, customer_id, contact_id, created_by)
  values (v_c.tenant_id, 'email', 'tenant', 'statement', v_c.preferred_locale,
    app.reminder_params(p_customer, null) || jsonb_build_object('contact_name', v_contact.name),
    v_contact.email, p_customer, v_contact.id, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- The worker sees the channel and email address too.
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

create function public.worker_attach_invite_link(p_key text, p_message uuid, p_token_hash text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_m public.messages;
begin
  perform app.require_worker(p_key);
  select * into v_m from public.messages where id = p_message and status = 'sending' and kind = 'invitation';
  if v_m.id is null then
    raise exception 'message not found' using errcode = 'P0002';
  end if;
  update public.invitations set email_token_hash = p_token_hash
  where id = (v_m.params ->> 'invitation_id')::uuid and tenant_id = v_m.tenant_id
    and accepted_at is null and revoked_at is null and expires_at > now();
  if not found then
    raise exception 'invitation is no longer pending' using errcode = 'P0002';
  end if;
end;
$$;

-- ===========================================================================
-- 3. Tally: suppliers and credit notes (TALLY-02, TALLY-04)
-- ===========================================================================
-- Sundry Creditors become suppliers, matched like customers (Tally id, then GSTIN, then name).
-- Credit notes are recorded for the customer's history. They do not change balances: Tally's
-- pending amount on each bill already includes them, so counting them again would double-count.

alter table public.suppliers add column tally_name text;
create unique index suppliers_tally_guid_key on public.suppliers (tenant_id, tally_guid) where tally_guid is not null;

alter table public.tally_connectors
  add column suppliers_alter_id bigint not null default 0,
  add column credit_notes_alter_id bigint not null default 0;

alter table public.sync_chunks drop constraint sync_chunks_kind_check;
alter table public.sync_chunks add constraint sync_chunks_kind_check
  check (kind in ('ledgers', 'bills', 'receipts', 'suppliers', 'credit_notes'));

create table public.credit_notes (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id) on delete cascade,
  customer_id  uuid not null references public.customers (id) on delete cascade,
  tally_guid   text not null,
  number       text check (number is null or char_length(number) <= 80),
  note_date    date not null,
  amount_paise bigint not null check (amount_paise > 0),
  narration    text check (narration is null or char_length(narration) <= 1000),
  status       text not null default 'confirmed' check (status in ('confirmed', 'cancelled')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (tenant_id, tally_guid)
);
create index credit_notes_customer on public.credit_notes (customer_id, note_date desc);
create trigger credit_notes_updated_at before update on public.credit_notes
  for each row execute function app.set_updated_at();

alter table public.credit_notes enable row level security;
create policy credit_notes_select on public.credit_notes for select to authenticated
  using (app.has_permission(tenant_id, 'receivables.view'));
revoke all on public.credit_notes from anon, authenticated;
grant select on public.credit_notes to authenticated;

create function app.apply_supplier(p_tenant uuid, p jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_guid text := app.clean(p ->> 'guid');
  v_name text := left(app.clean(p ->> 'name'), 200);
  v_gstin text := upper(app.clean(p ->> 'gstin'));
  v_phone text := regexp_replace(coalesce(p ->> 'phone', ''), '\D', '', 'g');
  v_email text := lower(app.clean(p ->> 'email'));
  v_address text := left(app.clean(p ->> 'address'), 500);
  v_contact text := left(app.clean(p ->> 'contact_person'), 120);
  v_days integer := app.tally_days(p ->> 'credit_period');
  v_id uuid;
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
  if v_days is not null and v_days not between 0 and 365 then v_days := null; end if;

  select id into v_id from public.suppliers where tenant_id = p_tenant and tally_guid = v_guid;
  if v_id is null and v_gstin is not null then
    select id into v_id from public.suppliers
    where tenant_id = p_tenant and tally_guid is null and gstin = v_gstin order by created_at limit 1;
  end if;
  if v_id is null then
    select id into v_id from public.suppliers
    where tenant_id = p_tenant and tally_guid is null and app.normalize_name(name) = app.normalize_name(v_name)
    order by created_at limit 1;
  end if;

  if v_id is null then
    insert into public.suppliers (tenant_id, name, gstin, state_code, address, contact_name, phone, email,
      payment_terms_days, tally_guid, tally_name)
    values (p_tenant, v_name, v_gstin, left(v_gstin, 2), v_address, v_contact, v_phone, v_email,
      coalesce(v_days, 30), v_guid, v_name);
    return 'created';
  end if;
  -- Tally owns the accounting identity; Leo keeps notes, code and the job-worker flag.
  update public.suppliers s set
    name = v_name,
    gstin = coalesce(v_gstin, s.gstin),
    state_code = coalesce(left(v_gstin, 2), s.state_code),
    address = coalesce(v_address, s.address),
    contact_name = coalesce(v_contact, s.contact_name),
    phone = coalesce(v_phone, s.phone),
    email = coalesce(v_email, s.email),
    payment_terms_days = coalesce(v_days, s.payment_terms_days),
    tally_guid = v_guid,
    tally_name = v_name,
    archived_at = null
  where s.id = v_id
    and (s.name, s.gstin, s.address, s.contact_name, s.phone, s.email, s.payment_terms_days, s.tally_guid, s.tally_name, s.archived_at)
        is distinct from (v_name, coalesce(v_gstin, s.gstin), coalesce(v_address, s.address), coalesce(v_contact, s.contact_name),
                          coalesce(v_phone, s.phone), coalesce(v_email, s.email), coalesce(v_days, s.payment_terms_days),
                          v_guid, v_name, null::timestamptz);
  return case when found then 'updated' else 'unchanged' end;
end;
$$;

create function app.apply_credit_note(p_tenant uuid, p jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_guid text := app.clean(p ->> 'guid');
  v_customer uuid;
  v_amount bigint := app.tally_paise(p ->> 'amount');
  v_cancelled boolean := coalesce((p ->> 'cancelled')::boolean, false);
  v_status text := case when coalesce((p ->> 'cancelled')::boolean, false) then 'cancelled' else 'confirmed' end;
begin
  if v_guid is null or (p ->> 'date') is null then
    raise exception 'credit note without guid or date';
  end if;
  select id into v_customer from public.customers where tenant_id = p_tenant and tally_name = app.clean(p ->> 'party');
  if v_customer is null or v_amount <= 0 then
    return 'skipped';  -- not against a customer (e.g. a supplier's credit note)
  end if;
  if not exists (select 1 from public.credit_notes where tenant_id = p_tenant and tally_guid = v_guid) then
    if v_cancelled then
      return 'skipped';
    end if;
    insert into public.credit_notes (tenant_id, customer_id, tally_guid, number, note_date, amount_paise, narration)
    values (p_tenant, v_customer, v_guid, left(app.clean(p ->> 'number'), 80), (p ->> 'date')::date, v_amount,
      left(app.clean(p ->> 'narration'), 1000));
    return 'created';
  end if;
  update public.credit_notes n set customer_id = v_customer, number = left(app.clean(p ->> 'number'), 80),
    note_date = (p ->> 'date')::date, amount_paise = v_amount, narration = left(app.clean(p ->> 'narration'), 1000),
    status = v_status
  where n.tenant_id = p_tenant and n.tally_guid = v_guid
    and (n.customer_id, n.number, n.note_date, n.amount_paise, n.narration, n.status)
        is distinct from (v_customer, left(app.clean(p ->> 'number'), 80), (p ->> 'date')::date, v_amount,
                          left(app.clean(p ->> 'narration'), 1000), v_status);
  return case when found then 'updated' else 'unchanged' end;
end;
$$;

-- apply_run (from the hardening migration) with the two new kinds and their watermarks.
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

  foreach v_kind in array array['ledgers', 'suppliers', 'bills', 'receipts', 'credit_notes'] loop
    for v_item in
      select i from public.sync_chunks c, jsonb_array_elements(c.items) i
      where c.run_id = p_run and c.kind = v_kind order by c.chunk_no
    loop
      begin
        v_result := case v_kind
          when 'ledgers' then app.apply_ledger(v_run.tenant_id, v_item)
          when 'suppliers' then app.apply_supplier(v_run.tenant_id, v_item)
          when 'bills' then app.apply_bill(v_run.tenant_id, v_item)
          when 'credit_notes' then app.apply_credit_note(v_run.tenant_id, v_item)
          else app.apply_receipt(v_run.tenant_id, v_item)
        end;
        if v_kind = 'bills' and v_result in ('created', 'updated', 'unchanged') then
          -- Never append a null: "not (x = any (array with a null))" is null, which would stop
          -- every settled bill from being detected.
          v_key := app.tally_bill_key(v_item);
          if v_key is not null then
            v_seen_bills := v_seen_bills || v_key;
          end if;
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
        -- Tally still lists this bill as outstanding: it was not settled, so keep what Leo has.
        if v_kind = 'bills' then
          v_key := app.tally_bill_key(v_item);
          if v_key is not null then
            v_seen_bills := v_seen_bills || v_key;
          end if;
        end if;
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
    suppliers_alter_id = greatest(suppliers_alter_id, coalesce((v_run.watermarks ->> 'suppliers_alter_id')::bigint, 0)),
    credit_notes_alter_id = greatest(credit_notes_alter_id, coalesce((v_run.watermarks ->> 'credit_notes_alter_id')::bigint, 0)),
    sync_requested_at = null
  where id = v_connector.id;
  -- Raw payloads are not kept once applied.
  delete from public.sync_chunks where run_id = p_run;
  return v_counts;
end;
$$;

-- The connector learns the new watermarks; older connectors simply ignore them.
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
      'suppliers_alter_id', v_c.suppliers_alter_id, 'credit_notes_alter_id', v_c.credit_notes_alter_id),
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
    'bills', (select coalesce(sum(jsonb_array_length(items)), 0) from public.sync_chunks where run_id = v_run.id and kind = 'bills'),
    'receipts', (select coalesce(sum(jsonb_array_length(items)), 0) from public.sync_chunks where run_id = v_run.id and kind = 'receipts'),
    'credit_notes', (select coalesce(sum(jsonb_array_length(items)), 0) from public.sync_chunks where run_id = v_run.id and kind = 'credit_notes'),
    'pending_paise', (select coalesce(sum(app.tally_paise(i ->> 'pending')), 0)
                      from public.sync_chunks ch, jsonb_array_elements(ch.items) i where ch.run_id = v_run.id and ch.kind = 'bills'),
    'manual_open', (select count(*) from public.receivables where tenant_id = p_tenant and source <> 'tally' and cancelled_at is null)
  );
end;
$$;

-- ===========================================================================
-- 4. Document settings (PLAT-05)
-- ===========================================================================
alter table public.tenants
  -- detailed = CGST/SGST/IGST lines on documents; summary = one "GST" line.
  add column tax_display text not null default 'detailed' check (tax_display in ('detailed', 'summary')),
  -- Units offered when creating items (any other unit can still be typed).
  add column units text[] not null default '{kg,ltr,nos,MT,KL,drum,bag,box,can,mtr}'
    check (cardinality(units) between 1 and 30),
  add column default_po_terms text check (default_po_terms is null or char_length(default_po_terms) <= 2000);

create function public.update_document_settings(p_tenant uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_units text[];
begin
  perform app.require_permission(p_tenant, 'settings.manage');
  if p ? 'units' then
    select array_agg(distinct u order by u) into v_units
    from (select btrim(x) as u from jsonb_array_elements_text(p -> 'units') x) y where u <> '';
    if v_units is null or cardinality(v_units) > 30
       or exists (select 1 from unnest(v_units) u where char_length(u) > 12) then
      raise exception 'invalid units' using errcode = '22023';
    end if;
  end if;
  if p ? 'tax_display' and p ->> 'tax_display' not in ('detailed', 'summary') then
    raise exception 'invalid tax display' using errcode = '22023';
  end if;
  update public.tenants set
    tax_display = coalesce(p ->> 'tax_display', tax_display),
    units = coalesce(v_units, units),
    default_po_terms = case when p ? 'default_po_terms' then app.clean(p ->> 'default_po_terms') else default_po_terms end
  where id = p_tenant;
end;
$$;

-- The public quotation and PO pages show GST the way the company chose. The original functions move
-- to the private schema unchanged (they still count the view); thin wrappers add tax_display.
alter function public.public_quotation(text, text) set schema app;
alter function public.public_purchase_order(text, text) set schema app;
revoke all on function app.public_quotation(text, text), app.public_purchase_order(text, text) from public, anon, authenticated;

create function app.link_tax_display(p_token text) returns text
language sql stable security definer set search_path = '' as $$
  select t.tax_display from public.share_links l join public.tenants t on t.id = l.tenant_id
  where l.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
$$;

create function public.public_quotation(p_token text, p_ip_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb := app.public_quotation(p_token, p_ip_hash);
begin
  return case when v is null then null else v || jsonb_build_object('tax_display', app.link_tax_display(p_token)) end;
end;
$$;

create function public.public_purchase_order(p_token text, p_ip_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb := app.public_purchase_order(p_token, p_ip_hash);
begin
  return case when v is null then null else v || jsonb_build_object('tax_display', app.link_tax_display(p_token)) end;
end;
$$;

-- A new purchase order without terms gets the company's default PO terms.
create function app.default_po_terms() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.terms is null then
    new.terms := (select default_po_terms from public.tenants where id = new.tenant_id);
  end if;
  return new;
end;
$$;
create trigger purchase_orders_default_terms before insert on public.purchase_orders
  for each row execute function app.default_po_terms();

-- ===========================================================================
-- 5. Onboarding checklist (PLAT-07)
-- ===========================================================================
alter table public.tenants add column onboarding_dismissed_at timestamptz;

-- Progress is derived from real data, so a step is done however it was done.
create function public.onboarding_progress(p_tenant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_t public.tenants;
begin
  perform app.require_permission(p_tenant, 'settings.view');
  select * into v_t from public.tenants where id = p_tenant;
  return jsonb_build_object(
    'dismissed', v_t.onboarding_dismissed_at is not null,
    'company', v_t.gstin is not null or v_t.address is not null,
    -- Companies without Tally complete this step by importing their outstanding invoices (TALLY-11).
    'tally', v_t.tally_enabled
      or exists (select 1 from public.tally_connectors where tenant_id = p_tenant and revoked_at is null)
      or exists (select 1 from public.receivables where tenant_id = p_tenant),
    'team', (select count(*) from public.memberships where tenant_id = p_tenant) > 1
      or exists (select 1 from public.invitations where tenant_id = p_tenant and revoked_at is null),
    'whatsapp', v_t.wa_phone_number_id is not null,
    'reminder', exists (select 1 from public.messages where tenant_id = p_tenant and kind = 'reminder'
                        and status in ('queued', 'sending', 'sent', 'delivered', 'read'))
  );
end;
$$;

create function public.set_onboarding_dismissed(p_tenant uuid, p_dismissed boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_permission(p_tenant, 'settings.manage');
  update public.tenants set onboarding_dismissed_at = case when p_dismissed then coalesce(onboarding_dismissed_at, now()) end
  where id = p_tenant;
end;
$$;

-- ===========================================================================
-- 6. Security events (AUD-03): sign-ins and failed sign-ins, visible to the owner
-- ===========================================================================
-- Role changes, invitations and exports are already in the audit log. Sign-ins are written to the
-- log of every company the person is an active member of.

create index audit_events_actor_action on public.audit_events (actor_id, action, occurred_at desc);

create function public.record_sign_in(p_method text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  -- One entry per sign-in, not per page load: repeat calls within a minute are ignored.
  if exists (select 1 from public.audit_events where actor_id = auth.uid() and action = 'sign_in'
             and occurred_at > now() - interval '1 minute') then
    return;
  end if;
  insert into public.audit_events (tenant_id, actor_id, channel, action, entity_type, after)
  select m.tenant_id, auth.uid(), 'web', 'sign_in', 'session',
    jsonb_build_object('method', case when p_method in ('phone', 'email', 'link', 'password') then p_method else 'other' end)
  from public.memberships m where m.user_id = auth.uid() and m.status = 'active';
end;
$$;

-- Called without a session after a wrong code. Logs against the matching user's companies only;
-- says nothing back, so it cannot be used to find out who has an account. At most 20 an hour each.
create function public.record_sign_in_failure(p_identifier text, p_method text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
  v_id text := lower(btrim(coalesce(p_identifier, '')));
begin
  if p_method = 'phone' then
    v_id := regexp_replace(v_id, '\D', '', 'g');
    if v_id !~ '^[0-9]{10,15}$' then return; end if;
    select id into v_user from auth.users where regexp_replace(coalesce(phone, ''), '\D', '', 'g') = v_id limit 1;
  elsif p_method = 'email' then
    if v_id !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_id) > 254 then return; end if;
    select id into v_user from auth.users where lower(email) = v_id limit 1;
  else
    return;
  end if;
  if v_user is null or (select count(*) from public.audit_events where actor_id = v_user and action = 'sign_in_failed'
                         and occurred_at > now() - interval '1 hour') >= 20 then
    return;
  end if;
  insert into public.audit_events (tenant_id, actor_id, channel, action, entity_type, after)
  select m.tenant_id, v_user, 'web', 'sign_in_failed', 'session', jsonb_build_object('method', p_method)
  from public.memberships m where m.user_id = v_user and m.status = 'active';
end;
$$;

-- ===========================================================================
-- 7. Global search (DATA-05)
-- ===========================================================================
-- Runs as the caller (security invoker): row-level security decides which kinds of record they see.
create function public.global_search(p_tenant uuid, p_q text, p_limit integer default 5) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  v_q text := btrim(coalesce(p_q, ''));
  v_like text;
  v_digits text;
  v_n integer := least(greatest(coalesce(p_limit, 5), 1), 20);
begin
  if char_length(v_q) < 2 or not app.is_member(p_tenant) then
    return '[]'::jsonb;
  end if;
  v_like := '%' || replace(replace(replace(left(v_q, 80), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_digits := regexp_replace(v_q, '\D', '', 'g');
  return coalesce((
    select jsonb_agg(r) from (
      (select 'customer' as type, c.id, c.name as title, concat_ws(' · ', c.code, c.city, c.gstin) as subtitle
       from public.customers c
       where c.tenant_id = p_tenant and c.archived_at is null
         and (c.name ilike v_like or c.code ilike v_like or c.gstin ilike v_like or c.city ilike v_like
              or (char_length(v_digits) >= 6 and exists (
                select 1 from public.customer_contacts cc
                where cc.customer_id = c.id and cc.archived_at is null and cc.phone like '%' || v_digits || '%')))
       order by c.name limit v_n)
      union all
      -- An invoice opens its customer's page, so it carries the customer's id.
      (select 'invoice', c.id, r.invoice_ref, concat_ws(' · ', c.name, to_char(r.invoice_date, 'DD-MM-YYYY'))
       from public.receivables r join public.customers c on c.id = r.customer_id
       where r.tenant_id = p_tenant and r.cancelled_at is null and r.invoice_ref ilike v_like
       order by r.invoice_date desc limit v_n)
      union all
      (select 'supplier', s.id, s.name, concat_ws(' · ', s.code, s.city, s.gstin)
       from public.suppliers s
       where s.tenant_id = p_tenant and s.archived_at is null
         and (s.name ilike v_like or s.code ilike v_like or s.gstin ilike v_like or s.city ilike v_like)
       order by s.name limit v_n)
      union all
      (select 'enquiry', e.id, e.number, concat_ws(' · ', coalesce(c.name, e.prospect_name), left(e.requirement, 80))
       from public.enquiries e left join public.customers c on c.id = e.customer_id
       where e.tenant_id = p_tenant
         and (e.number ilike v_like or e.prospect_name ilike v_like or e.requirement ilike v_like)
       order by e.created_at desc limit v_n)
      union all
      (select 'quotation', q.id, q.number || case when q.version > 1 then ' v' || q.version else '' end, c.name
       from public.quotations q join public.customers c on c.id = q.customer_id
       where q.tenant_id = p_tenant and q.number ilike v_like
       order by q.created_at desc limit v_n)
      union all
      (select 'order', o.id, o.number, concat_ws(' · ', c.name, o.customer_po_ref)
       from public.sales_orders o join public.customers c on c.id = o.customer_id
       where o.tenant_id = p_tenant and (o.number ilike v_like or o.customer_po_ref ilike v_like)
       order by o.created_at desc limit v_n)
      union all
      (select 'purchase_order', po.id, po.number, s.name
       from public.purchase_orders po join public.suppliers s on s.id = po.supplier_id
       where po.tenant_id = p_tenant and po.number ilike v_like
       order by po.created_at desc limit v_n)
      union all
      (select 'item', i.id, i.name, concat_ws(' · ', i.sku, i.unit)
       from public.items i
       where i.tenant_id = p_tenant and i.archived_at is null and (i.name ilike v_like or i.sku ilike v_like)
       order by i.name limit v_n)
      union all
      (select 'job_work', j.id, j.number, concat_ws(' · ', s.name, j.process)
       from public.job_work_challans j join public.suppliers s on s.id = j.supplier_id
       where j.tenant_id = p_tenant and (j.number ilike v_like or j.process ilike v_like)
       order by j.created_at desc limit v_n)
    ) r), '[]'::jsonb);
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
  public.begin_attachment(uuid, text, uuid, text, text, bigint), public.finish_attachment(uuid),
  public.remove_attachment(uuid, text), public.queue_invite_email(uuid), public.queue_statement_email(uuid, uuid),
  public.worker_claim(text, integer), public.worker_attach_invite_link(text, uuid, text),
  public.connector_heartbeat(text, jsonb), public.tally_staged_summary(uuid), public.update_document_settings(uuid, jsonb),
  public.onboarding_progress(uuid), public.set_onboarding_dismissed(uuid, boolean), public.record_sign_in(text),
  public.record_sign_in_failure(text, text), public.global_search(uuid, text, integer), public.accept_invitation(text)
from public, anon;
grant execute on function
  public.begin_attachment(uuid, text, uuid, text, text, bigint), public.finish_attachment(uuid),
  public.remove_attachment(uuid, text), public.queue_invite_email(uuid), public.queue_statement_email(uuid, uuid),
  public.tally_staged_summary(uuid), public.update_document_settings(uuid, jsonb), public.onboarding_progress(uuid),
  public.set_onboarding_dismissed(uuid, boolean), public.record_sign_in(text), public.global_search(uuid, text, integer),
  public.accept_invitation(text)
to authenticated;
-- No user session: the worker and connector use their own keys; a failed sign-in has no session yet;
-- share links are opened by customers and suppliers.
revoke all on function public.public_quotation(text, text), public.public_purchase_order(text, text) from public;
grant execute on function public.worker_claim(text, integer), public.worker_attach_invite_link(text, uuid, text),
  public.connector_heartbeat(text, jsonb), public.record_sign_in_failure(text, text),
  public.public_quotation(text, text), public.public_purchase_order(text, text)
to anon, authenticated;
