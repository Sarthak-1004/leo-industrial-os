-- Leo Industrial OS — Phase 1: platform core
-- Tenants, profiles, memberships, roles/permissions, invitations, audit log.
--
-- Security model (PRD 7, 13):
--   * Every tenant-owned row carries tenant_id and is protected by RLS.
--   * Clients may READ through RLS; every WRITE goes through a SECURITY DEFINER
--     function below that re-checks identity, tenant and permission.
--   * Helper functions live in the private `app` schema (not exposed by the API).
--   * audit_events is append-only and written only by triggers.

create schema if not exists app;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.app_role as enum (
  'owner', 'admin', 'sales_manager', 'sales_executive', 'accounts', 'store', 'purchase', 'read_only'
);
create type public.membership_status as enum ('active', 'disabled');

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.tenants (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (char_length(btrim(name)) between 2 and 120),
  legal_name    text check (legal_name is null or char_length(legal_name) <= 200),
  gstin         text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  udyam_number  text check (udyam_number is null or udyam_number ~ '^UDYAM-[A-Z]{2}-[0-9]{2}-[0-9]{7}$'),
  msme_category text check (msme_category is null or msme_category in ('micro', 'small', 'medium')),
  state_code    text check (state_code is null or state_code ~ '^[0-9]{2}$'),
  address       text check (address is null or char_length(address) <= 500),
  timezone      text not null default 'Asia/Kolkata',
  currency      char(3) not null default 'INR',
  default_locale text not null default 'en' check (default_locale in ('en', 'gu', 'hi')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table public.profiles (
  id               uuid primary key references auth.users (id) on delete cascade,
  display_name     text check (display_name is null or char_length(display_name) <= 120),
  phone            text,
  email            text,
  preferred_locale text not null default 'en' check (preferred_locale in ('en', 'gu', 'hi')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table public.memberships (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  role       public.app_role not null,
  status     public.membership_status not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, user_id)
);
create index memberships_user_idx on public.memberships (user_id) where status = 'active';

create table public.role_permissions (
  role       public.app_role not null,
  permission text not null check (permission ~ '^[a-z_]+\.[a-z_]+$'),
  primary key (role, permission)
);

create table public.invitations (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  phone       text check (phone is null or phone ~ '^91[6-9][0-9]{9}$'),
  email       text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role        public.app_role not null check (role <> 'owner'),
  invited_by  uuid references auth.users (id) on delete set null,
  token_hash  text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at  timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id) on delete set null,
  revoked_at  timestamptz,
  created_at  timestamptz not null default now(),
  check (phone is not null or email is not null)
);
create index invitations_tenant_idx on public.invitations (tenant_id);

create table public.audit_events (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  actor_id    uuid,
  channel     text not null default 'web',
  action      text not null,
  entity_type text not null,
  entity_id   text,
  before      jsonb,
  after       jsonb,
  occurred_at timestamptz not null default now()
);
create index audit_events_tenant_time_idx on public.audit_events (tenant_id, occurred_at desc);

-- ---------------------------------------------------------------------------
-- Private helpers (schema `app`)
-- ---------------------------------------------------------------------------
create function app.is_member(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m
    where m.tenant_id = p_tenant and m.user_id = auth.uid() and m.status = 'active'
  );
$$;

create function app.member_role(p_tenant uuid)
returns public.app_role language sql stable security definer set search_path = '' as $$
  select m.role from public.memberships m
  where m.tenant_id = p_tenant and m.user_id = auth.uid() and m.status = 'active';
$$;

create function app.has_permission(p_tenant uuid, p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.memberships m
    join public.role_permissions rp on rp.role = m.role
    where m.tenant_id = p_tenant and m.user_id = auth.uid() and m.status = 'active'
      and rp.permission = p_permission
  );
$$;

create function app.require_permission(p_tenant uuid, p_permission text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if not app.has_permission(p_tenant, p_permission) then
    raise exception 'permission denied: %', p_permission using errcode = '42501';
  end if;
end;
$$;

create function app.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Generic audit trigger. Secrets (token_hash) are never copied into the log.
create function app.audit_row()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) - 'token_hash' end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) - 'token_hash' end;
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

create trigger tenants_updated_at before update on public.tenants
  for each row execute function app.set_updated_at();
create trigger profiles_updated_at before update on public.profiles
  for each row execute function app.set_updated_at();
create trigger memberships_updated_at before update on public.memberships
  for each row execute function app.set_updated_at();

create trigger tenants_audit after insert or update on public.tenants
  for each row execute function app.audit_row();
create trigger memberships_audit after insert or update or delete on public.memberships
  for each row execute function app.audit_row();
create trigger invitations_audit after insert or update on public.invitations
  for each row execute function app.audit_row();

-- Audit log is append-only, even for the table owner path.
create function app.reject_change()
returns trigger language plpgsql as $$
begin
  raise exception 'audit_events is append-only' using errcode = '42501';
end;
$$;
create trigger audit_events_immutable before update or delete on public.audit_events
  for each row execute function app.reject_change();

-- ---------------------------------------------------------------------------
-- Profiles are created automatically for every auth user
-- ---------------------------------------------------------------------------
create function app.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, phone, email, display_name)
  values (new.id, new.phone, new.email, nullif(new.raw_user_meta_data ->> 'display_name', ''))
  on conflict (id) do nothing;
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function app.handle_new_user();

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
alter table public.tenants          enable row level security;
alter table public.profiles         enable row level security;
alter table public.memberships      enable row level security;
alter table public.role_permissions enable row level security;
alter table public.invitations      enable row level security;
alter table public.audit_events     enable row level security;

create policy tenants_select on public.tenants
  for select to authenticated using (app.is_member(id));

create policy profiles_select on public.profiles
  for select to authenticated using (
    id = auth.uid()
    or exists (
      select 1
      from public.memberships mine
      join public.memberships theirs on theirs.tenant_id = mine.tenant_id
      where mine.user_id = auth.uid() and mine.status = 'active' and theirs.user_id = profiles.id
    )
  );
create policy profiles_update_own on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

create policy memberships_select on public.memberships
  for select to authenticated using (app.is_member(tenant_id));

create policy role_permissions_select on public.role_permissions
  for select to authenticated using (true);

create policy invitations_select on public.invitations
  for select to authenticated using (app.has_permission(tenant_id, 'users.manage'));

create policy audit_events_select on public.audit_events
  for select to authenticated using (app.has_permission(tenant_id, 'audit.view'));

-- Table privileges: read through RLS, write only through functions.
revoke all on public.tenants, public.profiles, public.memberships, public.role_permissions,
              public.invitations, public.audit_events from anon, authenticated;
grant select on public.tenants, public.profiles, public.memberships, public.role_permissions,
                public.invitations, public.audit_events to authenticated;
grant update (display_name, preferred_locale) on public.profiles to authenticated;

grant usage on schema app to authenticated;
revoke all on all functions in schema app from public;
grant execute on function app.is_member(uuid), app.member_role(uuid), app.has_permission(uuid, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Write API (called via RPC). Each function re-checks everything itself.
-- ---------------------------------------------------------------------------

-- Create a company; the caller becomes its owner (PLAT-02).
create function public.create_tenant(
  p_name text,
  p_legal_name text default null,
  p_gstin text default null,
  p_state_code text default null,
  p_address text default null,
  p_default_locale text default 'en'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  insert into public.tenants (name, legal_name, gstin, state_code, address, default_locale)
  values (btrim(p_name), nullif(btrim(p_legal_name), ''), nullif(upper(btrim(p_gstin)), ''),
          coalesce(nullif(btrim(p_state_code), ''), left(nullif(upper(btrim(p_gstin)), ''), 2)),
          nullif(btrim(p_address), ''), coalesce(p_default_locale, 'en'))
  returning id into v_tenant;

  insert into public.memberships (tenant_id, user_id, role) values (v_tenant, auth.uid(), 'owner');
  return v_tenant;
end;
$$;

-- Update company profile (settings.manage).
create function public.update_tenant(
  p_tenant uuid,
  p_name text,
  p_legal_name text,
  p_gstin text,
  p_state_code text,
  p_address text,
  p_udyam_number text,
  p_msme_category text,
  p_default_locale text
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_permission(p_tenant, 'settings.manage');
  update public.tenants set
    name = btrim(p_name),
    legal_name = nullif(btrim(p_legal_name), ''),
    gstin = nullif(upper(btrim(p_gstin)), ''),
    state_code = coalesce(nullif(btrim(p_state_code), ''), left(nullif(upper(btrim(p_gstin)), ''), 2)),
    address = nullif(btrim(p_address), ''),
    udyam_number = nullif(upper(btrim(p_udyam_number)), ''),
    msme_category = nullif(btrim(p_msme_category), ''),
    default_locale = coalesce(p_default_locale, default_locale)
  where id = p_tenant;
end;
$$;

-- Invite a user. The app generates the token and passes only its SHA-256 hex hash (PLAT-03).
create function public.create_invitation(
  p_tenant uuid,
  p_phone text,
  p_email text,
  p_role public.app_role,
  p_token_hash text,
  p_valid_days integer default 7
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform app.require_permission(p_tenant, 'users.manage');
  if p_role = 'owner' then
    raise exception 'owners cannot be invited' using errcode = '22023';
  end if;
  if p_role = 'admin' and app.member_role(p_tenant) <> 'owner' then
    raise exception 'only an owner can invite an admin' using errcode = '42501';
  end if;
  if p_valid_days not between 1 and 30 then
    raise exception 'invalid validity period' using errcode = '22023';
  end if;
  insert into public.invitations (tenant_id, phone, email, role, invited_by, token_hash, expires_at)
  values (p_tenant, nullif(p_phone, ''), nullif(lower(btrim(p_email)), ''), p_role, auth.uid(),
          p_token_hash, now() + make_interval(days => p_valid_days))
  returning id into v_id;
  return v_id;
end;
$$;

create function public.revoke_invitation(p_invitation uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
begin
  select tenant_id into v_tenant from public.invitations where id = p_invitation;
  if v_tenant is null then
    raise exception 'invitation not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_tenant, 'users.manage');
  update public.invitations set revoked_at = now()
  where id = p_invitation and accepted_at is null and revoked_at is null;
end;
$$;

-- Accept an invitation. The signed-in user's verified phone/email must match it.
create function public.accept_invitation(p_token_hash text) returns uuid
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
  where token_hash = p_token_hash and accepted_at is null and revoked_at is null and expires_at > now()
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

  insert into public.memberships (tenant_id, user_id, role)
  values (v_inv.tenant_id, auth.uid(), v_inv.role)
  on conflict (tenant_id, user_id) do update set role = excluded.role, status = 'active';

  update public.invitations set accepted_at = now(), accepted_by = auth.uid() where id = v_inv.id;
  return v_inv.tenant_id;
end;
$$;

-- Shared guard for changing someone else's membership.
create function app.guard_member_change(p_membership uuid, p_new_role public.app_role, p_new_status public.membership_status)
returns public.memberships
language plpgsql security definer set search_path = '' as $$
declare
  v_target public.memberships;
  v_actor_role public.app_role;
  v_owner_count integer;
begin
  select * into v_target from public.memberships where id = p_membership for update;
  if not found then
    raise exception 'member not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_target.tenant_id, 'users.manage');
  if v_target.user_id = auth.uid() then
    raise exception 'you cannot change your own access' using errcode = '42501';
  end if;

  v_actor_role := app.member_role(v_target.tenant_id);
  if (v_target.role in ('owner', 'admin') or p_new_role in ('owner', 'admin')) and v_actor_role <> 'owner' then
    raise exception 'only an owner can change owners or admins' using errcode = '42501';
  end if;

  if v_target.role = 'owner' and v_target.status = 'active'
     and (p_new_role <> 'owner' or p_new_status <> 'active') then
    select count(*) into v_owner_count from public.memberships
    where tenant_id = v_target.tenant_id and role = 'owner' and status = 'active';
    if v_owner_count <= 1 then
      raise exception 'a company must keep at least one active owner' using errcode = '42501';
    end if;
  end if;
  return v_target;
end;
$$;

create function public.change_member_role(p_membership uuid, p_role public.app_role) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_target public.memberships;
begin
  v_target := app.guard_member_change(p_membership, p_role, (select status from public.memberships where id = p_membership));
  update public.memberships set role = p_role where id = v_target.id;
end;
$$;

-- Disabling takes effect immediately: every RLS check requires status = 'active' (PLAT-03).
create function public.set_member_status(p_membership uuid, p_status public.membership_status) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_target public.memberships;
begin
  v_target := app.guard_member_change(p_membership, (select role from public.memberships where id = p_membership), p_status);
  update public.memberships set status = p_status where id = v_target.id;
end;
$$;

revoke all on function
  public.create_tenant(text, text, text, text, text, text),
  public.update_tenant(uuid, text, text, text, text, text, text, text, text),
  public.create_invitation(uuid, text, text, public.app_role, text, integer),
  public.revoke_invitation(uuid),
  public.accept_invitation(text),
  public.change_member_role(uuid, public.app_role),
  public.set_member_status(uuid, public.membership_status)
from public, anon;
grant execute on function
  public.create_tenant(text, text, text, text, text, text),
  public.update_tenant(uuid, text, text, text, text, text, text, text, text),
  public.create_invitation(uuid, text, text, public.app_role, text, integer),
  public.revoke_invitation(uuid),
  public.accept_invitation(text),
  public.change_member_role(uuid, public.app_role),
  public.set_member_status(uuid, public.membership_status)
to authenticated;
