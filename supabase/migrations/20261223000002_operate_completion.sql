-- Phase 11: finish R1.1 (Operate).
--   1. Custom roles from templates (PLAT-09)
--   2. Branches: users and records, branch-scoped access enforced in the database (PLAT-08, DASH-03)
--   3. Price lists per customer group (QUO-12)
--   4. Approvals: quotation discount/value rules (QUO-11) and credit hold on order confirmation (CRED-03)
--   5. Stock reservation against confirmed orders (ORD-11)
--   6. Payment-gateway links with verified, idempotent webhooks (COL-11)
--   7. Batch documents (COA/MSDS) shared with the order link (INV-10)
--   8. Purchase receipts due in the store/purchase digest (PUR-04)

-- ===========================================================================
-- 1. Custom roles (PLAT-09)
-- ===========================================================================
-- A custom role starts from one of the built-in roles (its template) and lists its own permissions.
-- The member keeps the template as their role, so everything keyed on the role (a sales executive
-- seeing only their own figures, digests, MFA for owners and admins) still applies.
create table public.custom_roles (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 2 and 60),
  base_role   public.app_role not null check (base_role not in ('owner', 'admin')),
  permissions text[] not null default '{}' check (cardinality(permissions) <= 100),
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  archived_at timestamptz
);
create unique index custom_roles_name on public.custom_roles (tenant_id, lower(name)) where archived_at is null;
create trigger custom_roles_audit after insert or update on public.custom_roles for each row execute function app.audit_row();
alter table public.custom_roles enable row level security;
create policy custom_roles_select on public.custom_roles for select to authenticated
  using (app.is_member(tenant_id));
revoke all on public.custom_roles from anon, authenticated;
grant select on public.custom_roles to authenticated;

alter table public.memberships add column custom_role_id uuid references public.custom_roles (id);

-- Effective permissions: the custom role's list while it is active, otherwise the built-in role's.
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
  );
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
$$;

-- Create (p_role null) or change a custom role. Nobody can hand out a permission they do not hold,
-- and billing stays with owners.
create function public.save_custom_role(p_tenant uuid, p_role uuid, p_name text, p_base_role public.app_role, p_permissions text[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_perms text[];
  v_bad text;
  v_id uuid;
begin
  perform app.require_permission(p_tenant, 'users.manage');
  if p_base_role in ('owner', 'admin') then
    raise exception 'a custom role cannot be based on owner or admin' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct p order by p), '{}') into v_perms from unnest(coalesce(p_permissions, '{}')) p;
  select p into v_bad from unnest(v_perms) p
  where p not in (select permission from public.role_permissions) or p = 'billing.manage' limit 1;
  if v_bad is not null then
    raise exception 'unknown permission %', v_bad using errcode = '22023';
  end if;
  select p into v_bad from unnest(v_perms) p where not app.has_permission(p_tenant, p) limit 1;
  if v_bad is not null then
    raise exception 'you cannot grant % because you do not have it', v_bad using errcode = '42501';
  end if;
  if p_role is null then
    insert into public.custom_roles (tenant_id, name, base_role, permissions, created_by)
    values (p_tenant, btrim(p_name), p_base_role, v_perms, auth.uid()) returning id into v_id;
  else
    update public.custom_roles set name = btrim(p_name), base_role = p_base_role, permissions = v_perms, updated_at = now()
    where id = p_role and tenant_id = p_tenant and archived_at is null returning id into v_id;
    if v_id is null then
      raise exception 'role not found' using errcode = 'P0002';
    end if;
    -- Members keep their template in step with the role.
    update public.memberships set role = p_base_role where custom_role_id = v_id and role <> p_base_role and role not in ('owner', 'admin');
  end if;
  return v_id;
end;
$$;

-- Archiving a role puts its members back on the built-in template role.
create function public.archive_custom_role(p_role uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid := (select tenant_id from public.custom_roles where id = p_role);
begin
  if v_tenant is null then
    raise exception 'role not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_tenant, 'users.manage');
  update public.memberships set custom_role_id = null where custom_role_id = p_role;
  update public.custom_roles set archived_at = now(), updated_at = now() where id = p_role and archived_at is null;
end;
$$;

create function public.set_member_custom_role(p_membership uuid, p_role uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_role public.custom_roles;
  v_target public.memberships;
begin
  select * into v_role from public.custom_roles where id = p_role and archived_at is null;
  if v_role.id is null then
    raise exception 'role not found' using errcode = 'P0002';
  end if;
  v_target := app.guard_member_change(p_membership, v_role.base_role, (select status from public.memberships where id = p_membership));
  if v_target.tenant_id <> v_role.tenant_id then
    raise exception 'role not found' using errcode = 'P0002';
  end if;
  update public.memberships set role = v_role.base_role, custom_role_id = v_role.id where id = v_target.id;
end;
$$;

-- Choosing a built-in role clears any custom role.
create or replace function public.change_member_role(p_membership uuid, p_role public.app_role) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_target public.memberships;
begin
  v_target := app.guard_member_change(p_membership, p_role, (select status from public.memberships where id = p_membership));
  update public.memberships set role = p_role, custom_role_id = null,
    branch_ids = case when p_role in ('owner', 'admin') then '{}' else branch_ids end
  where id = v_target.id;
end;
$$;

-- ===========================================================================
-- 2. Branches (PLAT-08)
-- ===========================================================================
-- A member with no branches sees every branch. A member limited to branches sees records of those
-- branches and records with no branch (company-wide), and can only create or change records in
-- them. Owners and admins are never limited. Stock, items and suppliers stay company-wide.
create table public.branches (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 2 and 80),
  code        text check (code is null or char_length(code) <= 20),
  created_at  timestamptz not null default now(),
  archived_at timestamptz
);
create unique index branches_name on public.branches (tenant_id, lower(name)) where archived_at is null;
create trigger branches_audit after insert or update on public.branches for each row execute function app.audit_row();
alter table public.branches enable row level security;
create policy branches_select on public.branches for select to authenticated using (app.is_member(tenant_id));
revoke all on public.branches from anon, authenticated;
grant select on public.branches to authenticated;

alter table public.memberships add column branch_ids uuid[] not null default '{}';
alter table public.customers add column branch_id uuid references public.branches (id);
alter table public.enquiries add column branch_id uuid references public.branches (id);
alter table public.quotations add column branch_id uuid references public.branches (id);
alter table public.sales_orders add column branch_id uuid references public.branches (id);
alter table public.purchase_orders add column branch_id uuid references public.branches (id);
create index customers_branch on public.customers (tenant_id, branch_id);
create index enquiries_branch on public.enquiries (tenant_id, branch_id);
create index quotations_branch on public.quotations (tenant_id, branch_id);
create index sales_orders_branch on public.sales_orders (tenant_id, branch_id);
create index purchase_orders_branch on public.purchase_orders (tenant_id, branch_id);

-- The caller's branches in a company ('{}' = all).
create function app.my_branches(p_tenant uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce((select m.branch_ids from public.memberships m
                   where m.tenant_id = p_tenant and m.user_id = auth.uid() and m.status = 'active'), '{}')
$$;

-- May the caller see / write a record of this branch? Background work (no user) always may.
create function app.branch_ok(p_tenant uuid, p_branch uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_branch is null or auth.uid() is null or cardinality(app.my_branches(p_tenant)) = 0
      or p_branch = any (app.my_branches(p_tenant))
$$;

create function app.customer_visible(p_customer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select app.branch_ok(c.tenant_id, c.branch_id) from public.customers c where c.id = p_customer), true)
$$;

-- A report or dashboard filter: the chosen branch (if any), and never outside the caller's branches.
create function app.branch_in_scope(p_tenant uuid, p_row_branch uuid, p_filter uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select (p_filter is null or p_row_branch = p_filter) and app.branch_ok(p_tenant, p_row_branch)
$$;

-- Read access: records outside the caller's branches disappear.
drop policy customers_select on public.customers;
create policy customers_select on public.customers for select to authenticated
  using (app.has_permission(tenant_id, 'customers.view') and app.branch_ok(tenant_id, branch_id));
drop policy customer_contacts_select on public.customer_contacts;
create policy customer_contacts_select on public.customer_contacts for select to authenticated
  using (app.has_permission(tenant_id, 'customers.view') and app.customer_visible(customer_id));
drop policy receivables_select on public.receivables;
create policy receivables_select on public.receivables for select to authenticated
  using (app.has_permission(tenant_id, 'receivables.view') and app.customer_visible(customer_id));
drop policy receipts_select on public.receipts;
create policy receipts_select on public.receipts for select to authenticated
  using (app.has_permission(tenant_id, 'receivables.view') and app.customer_visible(customer_id));
drop policy payment_promises_select on public.payment_promises;
create policy payment_promises_select on public.payment_promises for select to authenticated
  using (app.has_permission(tenant_id, 'receivables.view') and app.customer_visible(customer_id));
drop policy collection_activities_select on public.collection_activities;
create policy collection_activities_select on public.collection_activities for select to authenticated
  using (app.has_permission(tenant_id, 'receivables.view') and app.customer_visible(customer_id));
drop policy enquiries_select on public.enquiries;
create policy enquiries_select on public.enquiries for select to authenticated
  using (app.has_permission(tenant_id, 'enquiries.view') and app.branch_ok(tenant_id, branch_id));
drop policy quotations_select on public.quotations;
create policy quotations_select on public.quotations for select to authenticated
  using (app.has_permission(tenant_id, 'quotations.view') and app.branch_ok(tenant_id, branch_id));
drop policy sales_orders_select on public.sales_orders;
create policy sales_orders_select on public.sales_orders for select to authenticated
  using (app.has_permission(tenant_id, 'orders.view') and app.branch_ok(tenant_id, branch_id));
drop policy purchase_orders_select on public.purchase_orders;
create policy purchase_orders_select on public.purchase_orders for select to authenticated
  using ((app.has_permission(tenant_id, 'purchasing.view') or app.has_permission(tenant_id, 'inventory.move'))
         and app.branch_ok(tenant_id, branch_id));

-- Write access: every insert or update by a person goes through these guards, whichever function
-- does it. New records take their customer's branch, else the person's first branch.
create function app.branch_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_mine uuid[];
begin
  if auth.uid() is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and not app.branch_ok(old.tenant_id, old.branch_id) then
    raise exception 'permission denied: branch' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' and new.branch_id is null then
    v_mine := app.my_branches(new.tenant_id);
    if cardinality(v_mine) > 0 then
      new.branch_id := v_mine[1];
    end if;
  end if;
  if new.branch_id is not null and not exists (
      select 1 from public.branches b where b.id = new.branch_id and b.tenant_id = new.tenant_id) then
    raise exception 'branch not found' using errcode = 'P0002';
  end if;
  if not app.branch_ok(new.tenant_id, new.branch_id) then
    raise exception 'permission denied: branch' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Enquiries, quotations and orders belong to their customer's branch unless set otherwise.
create function app.branch_from_customer() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and new.branch_id is null and new.customer_id is not null then
    select c.branch_id into new.branch_id from public.customers c where c.id = new.customer_id;
  end if;
  return new;
end;
$$;

-- Child records of a customer (invoices, receipts, promises, follow-ups, contacts).
create function app.customer_branch_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not app.customer_visible(new.customer_id) then
    raise exception 'permission denied: branch' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger customers_branch before insert or update on public.customers for each row execute function app.branch_guard();
create trigger purchase_orders_branch before insert or update on public.purchase_orders for each row execute function app.branch_guard();
create trigger enquiries_branch_a before insert on public.enquiries for each row execute function app.branch_from_customer();
create trigger enquiries_branch_b before insert or update on public.enquiries for each row execute function app.branch_guard();
create trigger quotations_branch_a before insert on public.quotations for each row execute function app.branch_from_customer();
create trigger quotations_branch_b before insert or update on public.quotations for each row execute function app.branch_guard();
create trigger sales_orders_branch_a before insert on public.sales_orders for each row execute function app.branch_from_customer();
create trigger sales_orders_branch_b before insert or update on public.sales_orders for each row execute function app.branch_guard();
create trigger receivables_branch before insert or update on public.receivables for each row execute function app.customer_branch_guard();
create trigger receipts_branch before insert or update on public.receipts for each row execute function app.customer_branch_guard();
create trigger payment_promises_branch before insert or update on public.payment_promises for each row execute function app.customer_branch_guard();
create trigger collection_activities_branch before insert or update on public.collection_activities for each row execute function app.customer_branch_guard();
create trigger customer_contacts_branch before insert or update on public.customer_contacts for each row execute function app.customer_branch_guard();

create function public.save_branch(p_tenant uuid, p_branch uuid, p_name text, p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform app.require_permission(p_tenant, 'settings.manage');
  if p_branch is null then
    insert into public.branches (tenant_id, name, code) values (p_tenant, btrim(p_name), app.clean(p_code)) returning id into v_id;
  else
    update public.branches set name = btrim(p_name), code = app.clean(p_code)
    where id = p_branch and tenant_id = p_tenant and archived_at is null returning id into v_id;
    if v_id is null then
      raise exception 'branch not found' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end;
$$;

-- Archiving keeps the branch on old records; members lose it from their list.
create function public.archive_branch(p_branch uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid := (select tenant_id from public.branches where id = p_branch);
begin
  if v_tenant is null then
    raise exception 'branch not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_tenant, 'settings.manage');
  update public.branches set archived_at = now() where id = p_branch and archived_at is null;
  update public.memberships set branch_ids = array_remove(branch_ids, p_branch) where tenant_id = v_tenant and p_branch = any (branch_ids);
end;
$$;

create function public.set_member_branches(p_membership uuid, p_branches uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_target public.memberships;
  v_branches uuid[];
begin
  select * into v_target from public.memberships where id = p_membership;
  v_target := app.guard_member_change(p_membership, v_target.role, v_target.status);
  select coalesce(array_agg(distinct b order by b), '{}') into v_branches from unnest(coalesce(p_branches, '{}')) b;
  if cardinality(v_branches) > 0 and v_target.role in ('owner', 'admin') then
    raise exception 'owners and admins always see every branch' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_branches) b
             where not exists (select 1 from public.branches x where x.id = b and x.tenant_id = v_target.tenant_id and x.archived_at is null)) then
    raise exception 'branch not found' using errcode = 'P0002';
  end if;
  update public.memberships set branch_ids = v_branches where id = v_target.id;
end;
$$;

-- Move a record to another branch (or to company-wide with null).
create function public.set_record_branch(p_type text, p_id uuid, p_branch uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid;
begin
  v_tenant := case p_type
    when 'customer' then (select tenant_id from public.customers where id = p_id)
    when 'enquiry' then (select tenant_id from public.enquiries where id = p_id)
    when 'quotation' then (select tenant_id from public.quotations where id = p_id)
    when 'sales_order' then (select tenant_id from public.sales_orders where id = p_id)
    when 'purchase_order' then (select tenant_id from public.purchase_orders where id = p_id) end;
  if v_tenant is null then
    raise exception 'record not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_tenant, case p_type
    when 'customer' then 'customers.edit' when 'enquiry' then 'enquiries.edit' when 'quotation' then 'quotations.create'
    when 'sales_order' then 'orders.edit' else 'purchasing.create' end);
  case p_type
    when 'customer' then update public.customers set branch_id = p_branch where id = p_id;
    when 'enquiry' then update public.enquiries set branch_id = p_branch where id = p_id;
    when 'quotation' then update public.quotations set branch_id = p_branch where id = p_id;
    when 'sales_order' then update public.sales_orders set branch_id = p_branch where id = p_id;
    else update public.purchase_orders set branch_id = p_branch where id = p_id;
  end case;
end;
$$;

-- ===========================================================================
-- 3. Price lists per customer group (QUO-12)
-- ===========================================================================
-- Customers on the same price list form a group. The list price is shown beside price memory on
-- quotations; it is a reference, never applied silently.
create table public.price_lists (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 2 and 80),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  archived_at timestamptz
);
create unique index price_lists_name on public.price_lists (tenant_id, lower(name)) where archived_at is null;
create table public.price_list_items (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id) on delete cascade,
  price_list_id uuid not null references public.price_lists (id) on delete cascade,
  item_id       uuid not null references public.items (id),
  rate_paise    bigint not null check (rate_paise > 0),
  updated_at    timestamptz not null default now(),
  unique (price_list_id, item_id)
);
create trigger price_lists_audit after insert or update on public.price_lists for each row execute function app.audit_row();
create trigger price_list_items_audit after insert or update or delete on public.price_list_items for each row execute function app.audit_row();
alter table public.customers add column price_list_id uuid references public.price_lists (id);

alter table public.price_lists enable row level security;
alter table public.price_list_items enable row level security;
create policy price_lists_select on public.price_lists for select to authenticated
  using (app.has_permission(tenant_id, 'quotations.view') or app.has_permission(tenant_id, 'customers.view'));
create policy price_list_items_select on public.price_list_items for select to authenticated
  using (app.has_permission(tenant_id, 'quotations.view'));
revoke all on public.price_lists, public.price_list_items from anon, authenticated;
grant select on public.price_lists, public.price_list_items to authenticated;

-- p_items: [{item_id, rate_paise}], the whole list (items left out are removed).
create function public.save_price_list(p_tenant uuid, p_list uuid, p_name text, p_items jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform app.require_permission(p_tenant, 'quotations.approve');
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) > 2000 then
    raise exception 'invalid price list' using errcode = '22023';
  end if;
  if p_list is null then
    insert into public.price_lists (tenant_id, name) values (p_tenant, btrim(p_name)) returning id into v_id;
  else
    update public.price_lists set name = btrim(p_name), updated_at = now()
    where id = p_list and tenant_id = p_tenant and archived_at is null returning id into v_id;
    if v_id is null then
      raise exception 'price list not found' using errcode = 'P0002';
    end if;
  end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x
             where not exists (select 1 from public.items i where i.id = (x ->> 'item_id')::uuid and i.tenant_id = p_tenant)) then
    raise exception 'item not found' using errcode = 'P0002';
  end if;
  delete from public.price_list_items where price_list_id = v_id
    and item_id not in (select (x ->> 'item_id')::uuid from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x);
  insert into public.price_list_items (tenant_id, price_list_id, item_id, rate_paise)
  select p_tenant, v_id, (x ->> 'item_id')::uuid, (x ->> 'rate_paise')::bigint from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x
  on conflict (price_list_id, item_id) do update set rate_paise = excluded.rate_paise, updated_at = now()
  where public.price_list_items.rate_paise <> excluded.rate_paise;
  return v_id;
end;
$$;

create function public.archive_price_list(p_list uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid := (select tenant_id from public.price_lists where id = p_list);
begin
  if v_tenant is null then
    raise exception 'price list not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_tenant, 'quotations.approve');
  update public.customers set price_list_id = null where price_list_id = p_list;
  update public.price_lists set archived_at = now(), updated_at = now() where id = p_list;
end;
$$;

create function public.set_customer_price_list(p_customer uuid, p_list uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid := app.customer_tenant(p_customer);
begin
  perform app.require_permission(v_tenant, 'customers.edit');
  if p_list is not null and not exists (select 1 from public.price_lists where id = p_list and tenant_id = v_tenant and archived_at is null) then
    raise exception 'price list not found' using errcode = 'P0002';
  end if;
  update public.customers set price_list_id = p_list where id = p_customer;
end;
$$;

-- Price memory, now with the customer's list price beside it.
create or replace function public.price_memory(p_customer uuid, p_item uuid) returns jsonb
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
        and app.branch_ok(q.tenant_id, q.branch_id)
      order by q.quote_date desc, q.created_at desc limit 1),
    'list', (
      select jsonb_build_object('price_list', pl.name, 'rate_paise', pli.rate_paise, 'unit', i.unit)
      from public.customers c join public.price_lists pl on pl.id = c.price_list_id and pl.archived_at is null
      join public.price_list_items pli on pli.price_list_id = pl.id and pli.item_id = p_item
      join public.items i on i.id = p_item
      where c.id = p_customer));
end;
$$;

-- ===========================================================================
-- 4. Approvals: quotation rules (QUO-11) and credit hold (CRED-03)
-- ===========================================================================
alter table public.tenants
  add column quote_approval_discount_pct numeric(5, 2) check (quote_approval_discount_pct is null or quote_approval_discount_pct between 0 and 100),
  add column quote_approval_value_paise bigint check (quote_approval_value_paise is null or quote_approval_value_paise > 0),
  add column credit_hold boolean not null default false;

-- An approval covers the quotation exactly as it was approved: changing its total or discounts
-- afterwards needs a new approval.
alter table public.quotations
  add column approved_by uuid references auth.users (id) on delete set null,
  add column approved_at timestamptz,
  add column approved_total_paise bigint,
  add column approved_max_discount numeric(5, 2);

create table public.approval_requests (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id) on delete cascade,
  kind           text not null check (kind in ('quotation', 'order_credit')),
  entity_id      uuid not null,
  status         text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  reason         text not null check (char_length(reason) <= 300),
  request_note   text check (request_note is null or char_length(request_note) <= 500),
  params         jsonb not null default '{}'::jsonb,
  requested_by   uuid references auth.users (id) on delete set null,
  requested_at   timestamptz not null default now(),
  decided_by     uuid references auth.users (id) on delete set null,
  decided_at     timestamptz,
  decision_note  text check (decision_note is null or char_length(decision_note) <= 500)
);
create unique index approval_requests_pending on public.approval_requests (kind, entity_id) where status = 'pending';
create index approval_requests_tenant on public.approval_requests (tenant_id, status, requested_at desc);
create trigger approval_requests_audit after insert or update on public.approval_requests for each row execute function app.audit_row();
alter table public.approval_requests enable row level security;
create policy approval_requests_select on public.approval_requests for select to authenticated
  using (requested_by = auth.uid()
         or app.has_permission(tenant_id, case kind when 'quotation' then 'quotations.approve' else 'credit.approve' end));
revoke all on public.approval_requests from anon, authenticated;
grant select on public.approval_requests to authenticated;

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'follow_up_due', 'promise_broken', 'collector_assigned', 'message_failed', 'customer_replied', 'customer_opted_out',
  'tally_stale', 'enquiry_assigned', 'enquiry_follow_up', 'quotation_viewed', 'low_stock', 'tally_writeback_failed',
  'approval_requested', 'approval_decided', 'payment_received'));

-- Why a quotation needs approval under the company's rules, or null.
create function app.quotation_approval_reason(p_q public.quotations) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when t.quote_approval_discount_pct is not null
         and (select coalesce(max(l.discount_pct), 0) from public.quotation_lines l where l.quotation_id = p_q.id) > t.quote_approval_discount_pct
      then 'discount above ' || t.quote_approval_discount_pct || '%'
    when t.quote_approval_value_paise is not null and p_q.total_paise > t.quote_approval_value_paise
      then 'value above ' || (t.quote_approval_value_paise / 100) || ' rupees'
  end
  from public.tenants t where t.id = p_q.tenant_id
$$;

create function app.quotation_max_discount(p_quotation uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(max(discount_pct), 0)::numeric(5, 2) from public.quotation_lines where quotation_id = p_quotation
$$;

-- Ask the approvers (in-app; the bell links to the approval queue).
create function app.request_approval(p_tenant uuid, p_kind text, p_entity uuid, p_reason text, p_note text, p_params jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_perm text := case p_kind when 'quotation' then 'quotations.approve' else 'credit.approve' end;
begin
  select id into v_id from public.approval_requests where kind = p_kind and entity_id = p_entity and status = 'pending';
  if v_id is not null then
    return v_id;
  end if;
  insert into public.approval_requests (tenant_id, kind, entity_id, reason, request_note, params, requested_by)
  values (p_tenant, p_kind, p_entity, p_reason, app.clean(p_note), coalesce(p_params, '{}'::jsonb), auth.uid())
  returning id into v_id;
  perform app.notify(p_tenant, m.user_id, 'approval_requested', coalesce(p_params, '{}'::jsonb) || jsonb_build_object('kind', p_kind, 'reason', p_reason),
    '/approvals', 'approval:' || v_id)
  from public.memberships m
  where m.tenant_id = p_tenant and m.status = 'active' and m.user_id is distinct from auth.uid()
    and app.user_has_permission(m.user_id, p_tenant, v_perm);
  return v_id;
end;
$$;

-- Mark sent, after the approval rules (QUO-11). Returns {ok} or {ok: false, approval: 'pending', reason}.
drop function public.send_quotation(uuid);
create function public.send_quotation(p_quotation uuid, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_q public.quotations;
  v_reason text;
  v_disc numeric;
begin
  select * into v_q from public.quotations where id = p_quotation for update;
  if v_q.id is null then
    raise exception 'quotation not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_q.tenant_id, 'quotations.create');
  if v_q.status <> 'draft' then
    return jsonb_build_object('ok', true);  -- already sent: re-sending the link is fine
  end if;
  if v_q.total_paise <= 0 then
    raise exception 'add at least one line' using errcode = '22023';
  end if;
  v_reason := app.quotation_approval_reason(v_q);
  v_disc := app.quotation_max_discount(v_q.id);
  if v_reason is not null and not (v_q.approved_at is not null and v_q.approved_total_paise = v_q.total_paise
                                   and v_q.approved_max_discount = v_disc) then
    if app.has_permission(v_q.tenant_id, 'quotations.approve') then
      -- An approver sending their own quotation approves it, and that is recorded.
      update public.quotations set approved_by = auth.uid(), approved_at = now(), approved_total_paise = v_q.total_paise,
        approved_max_discount = v_disc where id = v_q.id;
    else
      perform app.request_approval(v_q.tenant_id, 'quotation', v_q.id, v_reason, p_note,
        jsonb_build_object('number', v_q.number, 'version', v_q.version, 'total_paise', v_q.total_paise, 'max_discount', v_disc,
          'customer', (select name from public.customers where id = v_q.customer_id)));
      return jsonb_build_object('ok', false, 'approval', 'pending', 'reason', v_reason);
    end if;
  end if;
  update public.quotations set status = 'sent', sent_at = now() where id = p_quotation;
  update public.quotations set status = 'superseded'
  where tenant_id = v_q.tenant_id and number = v_q.number and version < v_q.version and status in ('draft', 'sent');
  if v_q.enquiry_id is not null then
    update public.enquiries set stage = 'quotation_sent'
    where id = v_q.enquiry_id and stage in ('new', 'contacted', 'qualified', 'on_hold')
      and next_follow_up_on is not null;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- A link is only made for a quotation that could be sent.
create or replace function public.create_quotation_link(p_quotation uuid, p_token_hash text, p_days integer default 30) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_q public.quotations;
  v_id uuid;
  v_sent jsonb;
begin
  select * into v_q from public.quotations where id = p_quotation;
  if v_q.id is null then
    raise exception 'quotation not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_q.tenant_id, 'quotations.create');
  if v_q.status = 'draft' then
    v_sent := public.send_quotation(p_quotation);
    if not (v_sent ->> 'ok')::boolean then
      raise exception 'quotation needs approval before it is sent' using errcode = '42501';
    end if;
  end if;
  insert into public.share_links (tenant_id, customer_id, kind, quotation_id, token_hash, expires_at, created_by)
  values (v_q.tenant_id, v_q.customer_id, 'quotation', p_quotation, p_token_hash,
    now() + make_interval(days => least(greatest(p_days, 1), 90)), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- ORD-03 + CRED-02/03: with credit hold on, only someone with credit.approve can confirm an order
-- that fails the credit check; anyone else's confirmation waits for their approval.
create or replace function public.set_order_status(p_order uuid, p_status text, p_note text, p_credit_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_o public.sales_orders;
  v_credit jsonb;
  v_allowed text[];
  v_hold boolean;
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
    if (v_credit ->> 'over_limit')::boolean or (v_credit ->> 'overdue_too_long')::boolean then
      v_hold := (select credit_hold from public.tenants where id = v_o.tenant_id);
      if v_hold and not app.has_permission(v_o.tenant_id, 'credit.approve') then
        if app.clean(p_credit_reason) is null then
          return jsonb_build_object('ok', false, 'credit', v_credit, 'hold', true);
        end if;
        perform app.request_approval(v_o.tenant_id, 'order_credit', v_o.id, 'credit check failed', p_credit_reason,
          jsonb_build_object('number', v_o.number, 'total_paise', v_o.total_paise, 'credit', v_credit,
            'customer', (select name from public.customers where id = v_o.customer_id)));
        return jsonb_build_object('ok', false, 'approval', 'pending', 'credit', v_credit);
      end if;
      if app.clean(p_credit_reason) is null then
        return jsonb_build_object('ok', false, 'credit', v_credit, 'hold', coalesce(v_hold, false));
      end if;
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

-- Approve or reject. Approving a quotation lets it be sent as it stands; approving an order's
-- credit confirms the order. The requester is told either way.
create function public.decide_approval(p_request uuid, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_r public.approval_requests;
  v_q public.quotations;
  v_o public.sales_orders;
begin
  select * into v_r from public.approval_requests where id = p_request for update;
  if v_r.id is null then
    raise exception 'request not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_r.tenant_id, case v_r.kind when 'quotation' then 'quotations.approve' else 'credit.approve' end);
  if v_r.status <> 'pending' then
    raise exception 'this request was already decided' using errcode = '22023';
  end if;
  if not p_approve and app.clean(p_note) is null then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  if p_approve and v_r.kind = 'quotation' then
    select * into v_q from public.quotations where id = v_r.entity_id for update;
    if v_q.status <> 'draft' then
      raise exception 'the quotation is no longer a draft' using errcode = '22023';
    end if;
    update public.quotations set approved_by = auth.uid(), approved_at = now(), approved_total_paise = v_q.total_paise,
      approved_max_discount = app.quotation_max_discount(v_q.id) where id = v_q.id;
  elsif p_approve then
    select * into v_o from public.sales_orders where id = v_r.entity_id for update;
    if v_o.status <> 'draft' then
      raise exception 'the order is no longer a draft' using errcode = '22023';
    end if;
    update public.sales_orders set status = 'confirmed', confirmed_at = now(),
      credit_override = left('Approved: ' || coalesce(app.clean(p_note), v_r.request_note, 'credit approved'), 500)
    where id = v_o.id;
    insert into public.order_events (tenant_id, order_id, from_status, to_status, note, actor_id)
    values (v_o.tenant_id, v_o.id, 'draft', 'confirmed', left('Credit approved: ' || coalesce(app.clean(p_note), v_r.request_note, ''), 500), auth.uid());
  end if;
  update public.approval_requests set status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = auth.uid(), decided_at = now(), decision_note = app.clean(p_note)
  where id = v_r.id;
  if v_r.requested_by is not null then
    perform app.notify(v_r.tenant_id, v_r.requested_by, 'approval_decided',
      v_r.params || jsonb_build_object('kind', v_r.kind, 'approved', p_approve, 'note', app.clean(p_note)),
      case v_r.kind when 'quotation' then '/sales/quotations/' || v_r.entity_id else '/sales/orders/' || v_r.entity_id end,
      'approval-decided:' || v_r.id);
  end if;
end;
$$;

-- The requester can withdraw a request that is still waiting.
create function public.cancel_approval(p_request uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.approval_requests set status = 'cancelled', decided_at = now()
  where id = p_request and status = 'pending' and requested_by = auth.uid();
  if not found then
    raise exception 'request not found' using errcode = 'P0002';
  end if;
end;
$$;

create function public.save_approval_rules(p_tenant uuid, p_discount_pct numeric, p_value_paise bigint, p_credit_hold boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_permission(p_tenant, 'settings.manage');
  update public.tenants set quote_approval_discount_pct = p_discount_pct, quote_approval_value_paise = p_value_paise,
    credit_hold = coalesce(p_credit_hold, false)
  where id = p_tenant;
end;
$$;

-- ===========================================================================
-- 5. Stock reservation against confirmed orders (ORD-11)
-- ===========================================================================
-- Each order line can hold stock back for itself. What it holds shrinks as it is dispatched and
-- stops counting when the order is cancelled, completed or fully dispatched.
alter table public.sales_order_lines add column reserved_qty numeric(18, 3) not null default 0 check (reserved_qty >= 0);

create function app.line_reserved_base(p_line public.sales_order_lines) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(least(p_line.reserved_qty, greatest(p_line.qty - p_line.dispatched_qty, 0))
         * (select f.factor from (select case when lower(btrim(p_line.unit)) = lower(i.unit) then 1::numeric
                                              else (select u.factor from public.item_units u where u.item_id = i.id and lower(u.unit) = lower(btrim(p_line.unit))) end as factor
                                  from public.items i where i.id = p_line.item_id) f), 0)
$$;

create or replace view public.item_stock with (security_invoker = true) as
select i.id as item_id, i.tenant_id, i.name, i.sku, i.unit, i.category, i.min_stock, i.archived_at,
  coalesce(s.on_hand, 0)::numeric(18, 3) as on_hand,
  coalesce(o.pending, 0)::numeric(18, 3) as on_order,
  (i.min_stock is not null and coalesce(s.on_hand, 0) < i.min_stock) as is_low,
  s.last_movement_at,
  coalesce(s.at_job_workers, 0)::numeric(18, 3) as at_job_workers,
  i.batch_tracked,
  coalesce(r.reserved, 0)::numeric(18, 3) as reserved,
  (coalesce(s.on_hand, 0) - coalesce(r.reserved, 0))::numeric(18, 3) as available
from public.items i
left join lateral (
  select sum(m.qty_base) filter (where l.kind <> 'job_worker') as on_hand,
         sum(m.qty_base) filter (where l.kind = 'job_worker') as at_job_workers,
         max(m.occurred_at) as last_movement_at
  from public.stock_movements m join public.locations l on l.id = m.location_id where m.item_id = i.id) s on true
left join lateral (select sum(greatest(l.qty - l.dispatched_qty, 0)) as pending
                   from public.sales_order_lines l join public.sales_orders o on o.id = l.order_id
                   where l.item_id = i.id and l.unit = i.unit
                     and o.status in ('confirmed', 'in_progress', 'partially_dispatched')) o on true
left join lateral (select sum(app.line_reserved_base(l)) as reserved
                   from public.sales_order_lines l join public.sales_orders o on o.id = l.order_id
                   where l.item_id = i.id and l.reserved_qty > 0
                     and o.status in ('confirmed', 'in_progress', 'partially_dispatched', 'on_hold')) r on true;

-- Reserve what is free for each line of the order, up to what the line still needs. Items are
-- locked so two people reserving at once cannot hold the same stock.
create function public.reserve_order_stock(p_order uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_o public.sales_orders;
  v_line public.sales_order_lines;
  v_factor numeric;
  v_free numeric;
  v_need numeric;
  v_add numeric;
  v_out jsonb := '[]'::jsonb;
begin
  select * into v_o from public.sales_orders where id = p_order for update;
  if v_o.id is null then
    raise exception 'order not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_o.tenant_id, 'orders.edit');
  if v_o.status not in ('confirmed', 'in_progress', 'partially_dispatched', 'on_hold') then
    raise exception 'only a confirmed order can reserve stock' using errcode = '22023';
  end if;
  perform 1 from public.items where id in (select item_id from public.sales_order_lines where order_id = p_order and item_id is not null)
  order by id for update;
  for v_line in select * from public.sales_order_lines where order_id = p_order and item_id is not null order by position for update loop
    begin
      v_factor := app.unit_factor(v_line.item_id, v_line.unit);
    exception when others then
      v_out := v_out || jsonb_build_object('line_id', v_line.id, 'reserved', v_line.reserved_qty, 'short', null);
      continue;
    end;
    v_need := greatest(v_line.qty - v_line.dispatched_qty, 0) - least(v_line.reserved_qty, greatest(v_line.qty - v_line.dispatched_qty, 0));
    select available into v_free from public.item_stock where item_id = v_line.item_id;
    v_add := greatest(least(v_need, floor(greatest(coalesce(v_free, 0), 0) / v_factor * 1000) / 1000), 0);
    update public.sales_order_lines
    set reserved_qty = least(reserved_qty, greatest(qty - dispatched_qty, 0)) + v_add
    where id = v_line.id returning * into v_line;
    v_out := v_out || jsonb_build_object('line_id', v_line.id, 'reserved', v_line.reserved_qty, 'short', v_need - v_add);
  end loop;
  insert into public.order_events (tenant_id, order_id, from_status, to_status, note, actor_id)
  values (v_o.tenant_id, v_o.id, v_o.status, v_o.status, 'Stock reserved', auth.uid());
  return v_out;
end;
$$;

create function public.release_order_stock(p_order uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_o public.sales_orders;
begin
  select * into v_o from public.sales_orders where id = p_order for update;
  if v_o.id is null then
    raise exception 'order not found' using errcode = 'P0002';
  end if;
  perform app.require_permission(v_o.tenant_id, 'orders.edit');
  update public.sales_order_lines set reserved_qty = 0 where order_id = p_order and reserved_qty > 0;
  insert into public.order_events (tenant_id, order_id, from_status, to_status, note, actor_id)
  values (v_o.tenant_id, v_o.id, v_o.status, v_o.status, 'Stock reservation released', auth.uid());
end;
$$;

-- ===========================================================================
-- 6. Payment-gateway links (COL-11)
-- ===========================================================================
-- Each company connects its own Razorpay account. The secrets are never readable through the
-- API: only the Leo server, holding the worker key, reads them to create links and to verify
-- webhook signatures. Payments arrive as receipts that stay provisional until Tally confirms them.
create table public.payment_gateways (
  tenant_id      uuid primary key references public.tenants (id) on delete cascade,
  provider       text not null default 'razorpay' check (provider in ('razorpay')),
  key_id         text not null check (char_length(key_id) between 8 and 80),
  key_secret     text not null check (char_length(key_secret) between 8 and 200),
  webhook_secret text not null check (char_length(webhook_secret) between 8 and 200),
  enabled        boolean not null default true,
  updated_by     uuid references auth.users (id) on delete set null,
  updated_at     timestamptz not null default now()
);
alter table public.payment_gateways enable row level security;
revoke all on public.payment_gateways from anon, authenticated;

create table public.payment_links (
  id               uuid primary key,
  tenant_id        uuid not null references public.tenants (id) on delete cascade,
  customer_id      uuid not null references public.customers (id),
  provider         text not null check (provider in ('razorpay')),
  provider_link_id text not null check (char_length(provider_link_id) <= 80),
  short_url        text not null check (short_url ~ '^https://' and char_length(short_url) <= 300),
  amount_paise     bigint not null check (amount_paise > 0),
  description      text check (description is null or char_length(description) <= 200),
  status           text not null default 'created' check (status in ('created', 'paid', 'cancelled', 'expired')),
  payment_id       text,
  receipt_id       uuid references public.receipts (id),
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  paid_at          timestamptz,
  unique (provider, provider_link_id)
);
create index payment_links_customer on public.payment_links (customer_id, created_at desc);
create trigger payment_links_audit after insert or update on public.payment_links for each row execute function app.audit_row();
alter table public.payment_links enable row level security;
create policy payment_links_select on public.payment_links for select to authenticated
  using (app.has_permission(tenant_id, 'receivables.view') and app.customer_visible(customer_id));
revoke all on public.payment_links from anon, authenticated;
grant select on public.payment_links to authenticated;

-- Each webhook event is applied once, however often the gateway retries it.
create table public.gateway_events (
  provider    text not null,
  event_id    text not null check (char_length(event_id) <= 120),
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  received_at timestamptz not null default now(),
  outcome     text,
  primary key (provider, event_id)
);
alter table public.gateway_events enable row level security;
revoke all on public.gateway_events from anon, authenticated;

-- Secrets passed as null keep the stored ones. The audit log records the change, never the secrets.
create function public.save_payment_gateway(p_tenant uuid, p_key_id text, p_key_secret text, p_webhook_secret text, p_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_old public.payment_gateways;
begin
  perform app.require_permission(p_tenant, 'settings.manage');
  select * into v_old from public.payment_gateways where tenant_id = p_tenant;
  if v_old.tenant_id is null and (app.clean(p_key_secret) is null or app.clean(p_webhook_secret) is null) then
    raise exception 'enter the key secret and the webhook secret' using errcode = '22023';
  end if;
  insert into public.payment_gateways (tenant_id, key_id, key_secret, webhook_secret, enabled, updated_by)
  values (p_tenant, btrim(p_key_id), coalesce(app.clean(p_key_secret), v_old.key_secret),
    coalesce(app.clean(p_webhook_secret), v_old.webhook_secret), coalesce(p_enabled, true), auth.uid())
  on conflict (tenant_id) do update set key_id = excluded.key_id,
    key_secret = coalesce(app.clean(p_key_secret), public.payment_gateways.key_secret),
    webhook_secret = coalesce(app.clean(p_webhook_secret), public.payment_gateways.webhook_secret),
    enabled = excluded.enabled, updated_by = auth.uid(), updated_at = now();
  insert into public.audit_events (tenant_id, actor_id, action, entity_type, entity_id, before, after)
  values (p_tenant, auth.uid(), case when v_old.tenant_id is null then 'insert' else 'update' end, 'payment_gateways', p_tenant::text,
    case when v_old.tenant_id is not null then jsonb_build_object('key_id', v_old.key_id, 'enabled', v_old.enabled) end,
    jsonb_build_object('key_id', btrim(p_key_id), 'enabled', coalesce(p_enabled, true),
      'key_secret_changed', app.clean(p_key_secret) is not null, 'webhook_secret_changed', app.clean(p_webhook_secret) is not null));
end;
$$;

create function public.payment_gateway_status(p_tenant uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when app.is_member(p_tenant) then coalesce((
    select jsonb_build_object('configured', true, 'enabled', g.enabled, 'provider', g.provider, 'key_id', g.key_id)
    from public.payment_gateways g where g.tenant_id = p_tenant), jsonb_build_object('configured', false, 'enabled', false)) end
$$;

-- For the Leo server only (worker key).
create function public.gateway_secret(p_key text, p_tenant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_worker(p_key);
  return (select jsonb_build_object('provider', provider, 'key_id', key_id, 'key_secret', key_secret,
            'webhook_secret', webhook_secret, 'enabled', enabled)
          from public.payment_gateways where tenant_id = p_tenant);
end;
$$;

-- Record a link the server has just created at the gateway, as the person who asked for it.
create function public.record_payment_link(p_id uuid, p_customer uuid, p_amount_paise bigint, p_provider_link_id text,
  p_short_url text, p_description text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid := app.customer_tenant(p_customer);
begin
  perform app.require_permission(v_tenant, 'reminders.send');
  if not app.customer_visible(p_customer) then
    raise exception 'permission denied: branch' using errcode = '42501';
  end if;
  insert into public.payment_links (id, tenant_id, customer_id, provider, provider_link_id, short_url, amount_paise, description, created_by)
  values (p_id, v_tenant, p_customer, 'razorpay', p_provider_link_id, p_short_url, p_amount_paise, app.clean(p_description), auth.uid());
end;
$$;

-- A verified "paid" event: one receipt, allocated to the oldest open invoices.
create function public.gateway_payment(p_key text, p_tenant uuid, p_provider text, p_event_id text, p_link_id text,
  p_payment_id text, p_amount_paise bigint, p_paid_on date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_link public.payment_links;
  v_receipt uuid;
  v_left bigint;
  v_alloc jsonb := '[]'::jsonb;
  v_inv record;
begin
  perform app.require_worker(p_key);
  insert into public.gateway_events (provider, event_id, tenant_id) values (p_provider, p_event_id, p_tenant)
  on conflict do nothing;
  if not found then
    return jsonb_build_object('status', 'duplicate');
  end if;
  select * into v_link from public.payment_links
  where tenant_id = p_tenant and provider = p_provider and provider_link_id = p_link_id for update;
  if v_link.id is null then
    update public.gateway_events set outcome = 'unknown_link' where provider = p_provider and event_id = p_event_id;
    return jsonb_build_object('status', 'unknown_link');
  end if;
  if v_link.status = 'paid' then
    update public.gateway_events set outcome = 'already_paid' where provider = p_provider and event_id = p_event_id;
    return jsonb_build_object('status', 'already_paid', 'receipt_id', v_link.receipt_id);
  end if;
  if p_amount_paise is null or p_amount_paise <= 0 then
    raise exception 'invalid amount' using errcode = '22023';
  end if;

  insert into public.receipts (tenant_id, customer_id, amount_paise, received_on, mode, reference, notes, status, recorded_by)
  values (p_tenant, v_link.customer_id, p_amount_paise, least(coalesce(p_paid_on, app.tenant_today(p_tenant)), app.tenant_today(p_tenant)),
    'other', left(p_payment_id, 80), 'Paid online through payment link',
    case when (select tally_enabled from public.tenants where id = p_tenant) then 'provisional' else 'confirmed' end, null)
  returning id into v_receipt;

  v_left := p_amount_paise;
  for v_inv in
    select b.id as receivable_id, b.balance_paise from public.receivable_balances b
    where b.customer_id = v_link.customer_id and b.status in ('open', 'part_paid') and b.balance_paise > 0
    order by b.due_date, b.invoice_date, b.id
  loop
    exit when v_left <= 0;
    v_alloc := v_alloc || jsonb_build_object('receivable_id', v_inv.receivable_id, 'amount_paise', least(v_left, v_inv.balance_paise));
    v_left := v_left - least(v_left, v_inv.balance_paise);
  end loop;
  if jsonb_array_length(v_alloc) > 0 then
    perform app.apply_allocations(v_receipt, v_alloc);
  end if;

  update public.payment_links set status = 'paid', paid_at = now(), payment_id = left(p_payment_id, 80), receipt_id = v_receipt
  where id = v_link.id;
  update public.gateway_events set outcome = 'recorded' where provider = p_provider and event_id = p_event_id;
  if v_link.created_by is not null then
    perform app.notify(p_tenant, v_link.created_by, 'payment_received',
      jsonb_build_object('customer', (select name from public.customers where id = v_link.customer_id), 'amount_paise', p_amount_paise),
      '/customers/' || v_link.customer_id || '?tab=receipts', 'paid:' || v_link.id);
  end if;
  return jsonb_build_object('status', 'recorded', 'receipt_id', v_receipt);
end;
$$;

-- ===========================================================================
-- 7. Batch documents (INV-10)
-- ===========================================================================
alter table public.attachments drop constraint attachments_entity_type_check;
alter table public.attachments add constraint attachments_entity_type_check check (entity_type in
  ('customer', 'enquiry', 'quotation', 'sales_order', 'supplier', 'purchase_order', 'job_work_challan', 'item', 'dispatch', 'batch'));

create or replace function app.can_attach(p_tenant uuid, p_entity_type text, p_write boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select case p_entity_type
    when 'customer' then app.has_permission(p_tenant, case when p_write then 'customers.edit' else 'customers.view' end)
    when 'enquiry' then app.has_permission(p_tenant, case when p_write then 'enquiries.edit' else 'enquiries.view' end)
    when 'quotation' then app.has_permission(p_tenant, case when p_write then 'quotations.create' else 'quotations.view' end)
    when 'sales_order' then case when p_write
      then app.has_permission(p_tenant, 'orders.create') or app.has_permission(p_tenant, 'orders.edit')
      else app.has_permission(p_tenant, 'orders.view') end
    when 'dispatch' then app.has_permission(p_tenant, case when p_write then 'orders.edit' else 'orders.view' end)
    when 'supplier' then case when p_write
      then app.has_permission(p_tenant, 'purchasing.create') or app.has_permission(p_tenant, 'inventory.move')
      else app.has_permission(p_tenant, 'purchasing.view') or app.has_permission(p_tenant, 'inventory.view') end
    when 'purchase_order' then app.has_permission(p_tenant, case when p_write then 'purchasing.create' else 'purchasing.view' end)
    when 'job_work_challan' then app.has_permission(p_tenant, case when p_write then 'inventory.move' else 'inventory.view' end)
    when 'item' then app.has_permission(p_tenant, case when p_write then 'inventory.move' else 'inventory.view' end)
    -- COA / MSDS: kept by the store, seen by anyone who sees stock or orders.
    when 'batch' then case when p_write then app.has_permission(p_tenant, 'inventory.move')
      else app.has_permission(p_tenant, 'inventory.view') or app.has_permission(p_tenant, 'orders.view') end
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
    when 'batch' then exists (select 1 from public.batches where id = p_entity_id and tenant_id = p_tenant)
    else false
  end;
end;
$$;

-- Batch documents for the batches dispatched against an order.
create function app.order_batch_documents(p_order uuid) returns setof public.attachments
language sql stable security definer set search_path = '' as $$
  select a.* from public.attachments a
  where a.entity_type = 'batch' and a.status = 'ready'
    and a.entity_id in (
      select m.batch_id from public.stock_movements m join public.dispatches d on d.id = m.reference_id
      where m.reference_type = 'dispatch' and d.order_id = p_order and d.reversed_at is null and m.batch_id is not null)
$$;

-- A batch document may be read without signing in only while some order it was dispatched
-- against has a live share link; the page that lists it requires that link's token.
create function app.attachment_public_read_allowed(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.attachments a
    join public.stock_movements m on m.batch_id = a.entity_id and m.reference_type = 'dispatch'
    join public.dispatches d on d.id = m.reference_id and d.reversed_at is null
    join public.share_links l on l.order_id = d.order_id and l.kind = 'order' and l.revoked_at is null and l.expires_at > now()
    where a.storage_path = p_path and a.entity_type = 'batch' and a.status = 'ready')
$$;
create policy leo_attachments_public_select on storage.objects for select to anon
  using (bucket_id = 'attachments' and app.attachment_public_read_allowed(name));

-- The order link page, now with the COA / MSDS of the batches sent.
create or replace function public.public_order(p_token text, p_ip_hash text) returns jsonb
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
                  from public.dispatches d where d.order_id = o.id and d.reversed_at is null), '[]'::jsonb),
      'documents', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'file_name', a.file_name, 'batch_no', b.batch_no,
                  'item', i.name) order by i.name, b.batch_no, a.file_name)
                  from app.order_batch_documents(o.id) a join public.batches b on b.id = a.entity_id
                  join public.items i on i.id = b.item_id), '[]'::jsonb))
    from public.sales_orders o join public.tenants t on t.id = o.tenant_id join public.customers c on c.id = o.customer_id
    where o.id = v_link.order_id);
end;
$$;

-- The storage path of one of those documents, for the order link's download route.
create function public.public_order_document(p_token text, p_attachment uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_order uuid;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    return null;
  end if;
  select order_id into v_order from public.share_links
  where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') and kind = 'order'
    and revoked_at is null and expires_at > now();
  if v_order is null then
    return null;
  end if;
  return (select jsonb_build_object('path', a.storage_path, 'file_name', a.file_name)
          from app.order_batch_documents(v_order) a where a.id = p_attachment);
end;
$$;

-- ===========================================================================
-- 8. Branch filter on reports and the dashboard (DASH-03), and PUR-04 in the store digest
-- ===========================================================================
drop function public.report_data(uuid, text, date, date, uuid);
create function public.report_data(p_tenant uuid, p_report text, p_from date, p_to date, p_person uuid default null,
  p_branch uuid default null)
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
        where c.tenant_id = p_tenant and (p_person is null or c.collector_id = p_person)
          and app.branch_in_scope(p_tenant, c.branch_id, p_branch)),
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
          and (p_person is null or c.collector_id = p_person) and app.branch_in_scope(p_tenant, c.branch_id, p_branch))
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
          and (p_person is null or e.owner_id = p_person) and app.branch_in_scope(p_tenant, e.branch_id, p_branch))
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
          and (p_person is null or q.created_by = p_person) and app.branch_in_scope(p_tenant, q.branch_id, p_branch))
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
          and (p_person is null or o.created_by = p_person) and app.branch_in_scope(p_tenant, o.branch_id, p_branch))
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

drop function public.dashboard_overview(uuid, date, date, uuid);
create function public.dashboard_overview(p_tenant uuid, p_from date, p_to date, p_person uuid default null,
  p_branch uuid default null)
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
      with cust as (select id from public.customers where tenant_id = p_tenant and (p_person is null or collector_id = p_person)
                    and app.branch_in_scope(p_tenant, branch_id, p_branch)),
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
      with e as (select * from public.enquiries where tenant_id = p_tenant and (p_person is null or owner_id = p_person)
                 and app.branch_in_scope(p_tenant, branch_id, p_branch))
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
      with q as (select * from public.quotations where tenant_id = p_tenant and (p_person is null or created_by = p_person)
                 and app.branch_in_scope(p_tenant, branch_id, p_branch))
      select jsonb_build_object(
        'open', (select count(*) from q where status = 'sent' and valid_until >= v_today),
        'open_value_paise', (select coalesce(sum(total_paise), 0) from q where status = 'sent' and valid_until >= v_today),
        'sent_in_period', (select count(*) from q where sent_at is not null and (sent_at at time zone v_tz)::date between v_from and v_to),
        'expiring_soon', (select count(*) from q where status = 'sent' and valid_until between v_today and v_today + 3))));
  end if;

  if app.has_permission(p_tenant, 'orders.view') then
    v_result := v_result || jsonb_build_object('orders', (
      with o as (select * from public.sales_orders where tenant_id = p_tenant and (p_person is null or created_by = p_person)
                 and app.branch_in_scope(p_tenant, branch_id, p_branch))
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

create or replace function app.digest_params(p_tenant uuid, p_user uuid, p_role text, p_template text) returns jsonb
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
      'jobwork_near', (select count(distinct challan_id) from public.job_work_pending where tenant_id = p_tenant and deadline_near),
      -- PUR-04: purchase orders whose goods are expected by today and not fully received.
      'receipts_due', (select count(*) from public.purchase_orders po where po.tenant_id = p_tenant
        and po.status in ('approved', 'sent', 'partially_received') and po.expected_date <= v_today));
  end if;
  return null;
end;
$$;

-- ===========================================================================
-- Grants
-- ===========================================================================
revoke all on all functions in schema app from public;
grant execute on function app.is_member(uuid), app.member_role(uuid), app.has_permission(uuid, text),
  app.tenant_today(uuid), app.normalize_name(text), app.can_attach(uuid, text, boolean),
  app.attachment_upload_allowed(text), app.attachment_read_allowed(text),
  app.my_branches(uuid), app.branch_ok(uuid, uuid), app.customer_visible(uuid),
  app.line_reserved_base(public.sales_order_lines) to authenticated;
grant execute on function app.attachment_public_read_allowed(text) to anon, authenticated;

revoke all on function
  public.save_custom_role(uuid, uuid, text, public.app_role, text[]), public.archive_custom_role(uuid),
  public.set_member_custom_role(uuid, uuid), public.change_member_role(uuid, public.app_role),
  public.save_branch(uuid, uuid, text, text), public.archive_branch(uuid), public.set_member_branches(uuid, uuid[]),
  public.set_record_branch(text, uuid, uuid),
  public.save_price_list(uuid, uuid, text, jsonb), public.archive_price_list(uuid), public.set_customer_price_list(uuid, uuid),
  public.price_memory(uuid, uuid), public.send_quotation(uuid, text), public.create_quotation_link(uuid, text, integer),
  public.set_order_status(uuid, text, text, text), public.decide_approval(uuid, boolean, text), public.cancel_approval(uuid),
  public.save_approval_rules(uuid, numeric, bigint, boolean),
  public.reserve_order_stock(uuid), public.release_order_stock(uuid),
  public.save_payment_gateway(uuid, text, text, text, boolean), public.payment_gateway_status(uuid),
  public.gateway_secret(text, uuid), public.record_payment_link(uuid, uuid, bigint, text, text, text),
  public.gateway_payment(text, uuid, text, text, text, text, bigint, date),
  public.public_order(text, text), public.public_order_document(text, uuid),
  public.report_data(uuid, text, date, date, uuid, uuid), public.dashboard_overview(uuid, date, date, uuid, uuid)
from public;
grant execute on function
  public.save_custom_role(uuid, uuid, text, public.app_role, text[]), public.archive_custom_role(uuid),
  public.set_member_custom_role(uuid, uuid), public.change_member_role(uuid, public.app_role),
  public.save_branch(uuid, uuid, text, text), public.archive_branch(uuid), public.set_member_branches(uuid, uuid[]),
  public.set_record_branch(text, uuid, uuid),
  public.save_price_list(uuid, uuid, text, jsonb), public.archive_price_list(uuid), public.set_customer_price_list(uuid, uuid),
  public.price_memory(uuid, uuid), public.send_quotation(uuid, text), public.create_quotation_link(uuid, text, integer),
  public.set_order_status(uuid, text, text, text), public.decide_approval(uuid, boolean, text), public.cancel_approval(uuid),
  public.save_approval_rules(uuid, numeric, bigint, boolean),
  public.reserve_order_stock(uuid), public.release_order_stock(uuid),
  public.save_payment_gateway(uuid, text, text, text, boolean), public.payment_gateway_status(uuid),
  public.record_payment_link(uuid, uuid, bigint, text, text, text),
  public.report_data(uuid, text, date, date, uuid, uuid), public.dashboard_overview(uuid, date, date, uuid, uuid)
to authenticated;
-- Public pages and the server's own calls (worker key checked inside).
grant execute on function public.public_order(text, text), public.public_order_document(text, uuid) to anon, authenticated;
grant execute on function public.gateway_secret(text, uuid), public.gateway_payment(text, uuid, text, text, text, text, bigint, date)
  to anon, authenticated;
