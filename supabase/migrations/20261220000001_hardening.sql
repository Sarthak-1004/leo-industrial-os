-- Leo Industrial OS — hardening fixes found in the full review (December 2026).
-- Applied migrations are never edited; each fix below replaces a function from an earlier phase.
--
--   1. accept_invitation: accepting an invitation never demotes an existing owner (it could leave
--      a company with no owner).
--   2. Tally apply_run: a bill that fails to apply is not treated as "settled in Tally" (its pending
--      amount used to be zeroed, silently marking a real outstanding bill as paid).
--   3. connector_finish_run: a staged (preview) or failed run clears "sync requested", so the
--      connector does not re-read the whole Tally company every minute until someone approves.
--   4. Job-worker locations: long supplier names (over 65 characters) and two suppliers with the
--      same name no longer make every job-work challan fail on the locations name rules.
--   5. Worker: messages stuck in 'sending' after their last attempt are marked failed; one failing
--      report schedule no longer stops everyone else's reports, and the acting user is cleared.

-- ---------------------------------------------------------------------------
-- 1. Invitations
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 2. Tally: failed bills are not "settled"
-- ---------------------------------------------------------------------------
-- The identity apply_bill gives a Tally bill (party + bill name + bill date), or null when the
-- record is too damaged to identify.
create function app.tally_bill_key(p jsonb) returns text
language plpgsql immutable set search_path = '' as $$
begin
  if app.clean(p ->> 'party') is null or app.clean(p ->> 'name') is null or app.clean(p ->> 'date') is null then
    return null;
  end if;
  return 'bill:' || md5(app.clean(p ->> 'party') || '|' || left(app.clean(p ->> 'name'), 60) || '|' || (p ->> 'date')::date::text);
exception when others then
  return null;
end;
$$;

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

  foreach v_kind in array array['ledgers', 'bills', 'receipts'] loop
    for v_item in
      select i from public.sync_chunks c, jsonb_array_elements(c.items) i
      where c.run_id = p_run and c.kind = v_kind order by c.chunk_no
    loop
      begin
        v_result := case v_kind
          when 'ledgers' then app.apply_ledger(v_run.tenant_id, v_item)
          when 'bills' then app.apply_bill(v_run.tenant_id, v_item)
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
    sync_requested_at = null
  where id = v_connector.id;
  -- Raw payloads are not kept once applied.
  delete from public.sync_chunks where run_id = p_run;
  return v_counts;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Connector: a finished run always answers the "sync now" request
-- ---------------------------------------------------------------------------
create or replace function public.connector_finish_run(p_key text, p_run uuid, p_ok boolean, p_error text, p_watermarks jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_c public.tally_connectors := app.connector_for_key(p_key);
  v_run public.sync_runs;
begin
  select * into v_run from public.sync_runs where id = p_run and connector_id = v_c.id for update;
  if v_run.id is null then
    raise exception 'run not found' using errcode = 'P0002';
  end if;
  if v_run.status <> 'receiving' then
    return jsonb_build_object('status', v_run.status, 'counts', v_run.counts);  -- retry of a finished run
  end if;
  if not coalesce(p_ok, false) then
    update public.sync_runs set status = 'failed', finished_at = now(), error = left(p_error, 1000) where id = p_run;
    -- The scheduled sync retries; a request must not turn a lasting failure into a minute-by-minute loop.
    update public.tally_connectors set last_error = left(p_error, 1000), sync_requested_at = null where id = v_c.id;
    delete from public.sync_chunks where run_id = p_run;
    return jsonb_build_object('status', 'failed');
  end if;
  update public.sync_runs set finished_at = now(), watermarks = coalesce(p_watermarks, '{}'::jsonb) where id = p_run;
  if v_c.status = 'awaiting_mapping' then
    -- Only the newest staged run is kept for preview.
    update public.sync_runs set status = 'superseded' where connector_id = v_c.id and status = 'staged';
    delete from public.sync_chunks c using public.sync_runs r
      where c.run_id = r.id and r.connector_id = v_c.id and r.status = 'superseded';
    update public.sync_runs set status = 'staged' where id = p_run;
    -- The preview is ready: the request is answered (apply_run clears it for applied runs).
    update public.tally_connectors set sync_requested_at = null where id = v_c.id;
    return jsonb_build_object('status', 'staged');
  end if;
  return jsonb_build_object('status', 'applied', 'counts', app.apply_run(p_run));
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Job-worker locations fit the location name rules
-- ---------------------------------------------------------------------------
create or replace function app.job_worker_location(p_tenant uuid, p_supplier uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_name text;
begin
  select id into v_id from public.locations where supplier_id = p_supplier and tenant_id = p_tenant;
  if v_id is null then
    -- Location names are at most 80 characters and unique per company; suppliers' names are
    -- neither, so long names are cut and a namesake gets a short suffix from its id.
    v_name := left('At job worker: ' || coalesce((select btrim(name) from public.suppliers where id = p_supplier), '?'), 80);
    if exists (select 1 from public.locations where tenant_id = p_tenant and lower(name) = lower(v_name) and archived_at is null) then
      v_name := left(v_name, 70) || ' #' || left(replace(p_supplier::text, '-', ''), 8);
    end if;
    insert into public.locations (tenant_id, name, kind, supplier_id)
    values (p_tenant, v_name, 'job_worker', p_supplier)
    returning id into v_id;
  end if;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Worker
-- ---------------------------------------------------------------------------
-- A message whose last allowed attempt never reported back (worker crashed mid-send) would stay
-- 'sending' forever: worker_claim skips it once attempts reach 5. Mark it failed and tell the sender.
create function app.sweep_stuck_messages() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_m record;
  v_count integer := 0;
begin
  for v_m in
    update public.messages set status = 'failed', locked_until = null,
      error = coalesce(error, 'sending did not complete after 5 attempts')
    where status = 'sending' and attempts >= 5 and locked_until < now()
    returning id, tenant_id, customer_id, created_by, error
  loop
    v_count := v_count + 1;
    if v_m.created_by is not null then
      perform app.notify(v_m.tenant_id, v_m.created_by, 'message_failed',
        jsonb_build_object('customer', (select name from public.customers where id = v_m.customer_id), 'error', left(v_m.error, 200)),
        case when v_m.customer_id is not null then '/customers/' || v_m.customer_id || '?tab=timeline' end, 'failed:' || v_m.id);
    end if;
  end loop;
  return v_count;
end;
$$;

create or replace function public.worker_tick_sales(p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_worker(p_key);
  return jsonb_build_object('enquiry_followups', app.notify_enquiry_followups(), 'stuck_messages_failed', app.sweep_stuck_messages());
end;
$$;

create or replace function public.worker_tick_reports(p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_s record;
  v_today date;
  v_count integer := 0;
  v_failed integer := 0;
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
    -- One schedule failing (bad data, a constraint) must not stop everyone else's reports.
    begin
      -- Figures are computed as the recipient, so permission-aware functions see what they may see.
      perform app.act_as(v_s.user_id);
      insert into public.messages (tenant_id, sender, kind, template, language, params, to_phone, user_id, dedupe_key)
      values (v_s.tenant_id, 'bot', 'report', 'report_' || v_s.report, v_s.preferred_locale,
        app.report_params(v_s.tenant_id, v_s.report, case when v_s.frequency = 'daily' then 1 else 7 end),
        v_s.phone, v_s.user_id, 'report:' || v_s.id || ':' || v_today)
      on conflict (tenant_id, dedupe_key) where dedupe_key is not null do nothing;
      update public.report_schedules set last_sent_on = v_today where id = v_s.id;
      v_count := v_count + 1;
    exception when others then
      v_failed := v_failed + 1;
    end;
  end loop;
  -- Nothing after this runs as the last recipient.
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return jsonb_build_object('reports', v_count, 'reports_failed', v_failed);
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: new helpers are private to the definer functions above.
-- ---------------------------------------------------------------------------
revoke all on function app.tally_bill_key(jsonb), app.sweep_stuck_messages() from public;
