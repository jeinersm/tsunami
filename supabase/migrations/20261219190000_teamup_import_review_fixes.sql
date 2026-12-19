-- Validate staged TeamUp imports, keep empty replacement reports meaningful, and publish atomically in the database
-- worker rather than holding a PostgREST request open for a large import.

alter table teamup.import_runs alter column created_at set default clock_timestamp();

alter table teamup.import_runs drop constraint if exists import_runs_status_check;
alter table teamup.import_runs add constraint import_runs_status_check
  check (status in ('staging', 'queued', 'publishing', 'published', 'failed'));

create table teamup.import_worker_config (
  singleton boolean primary key default true check (singleton),
  available boolean not null default false,
  last_worker_run_at timestamptz
);
insert into teamup.import_worker_config(singleton, available) values (true, false) on conflict (singleton) do nothing;
revoke all on teamup.import_worker_config from public, anon, authenticated;

-- The publication budget is five minutes. Give a running worker time to finish and
-- commit its heartbeat before treating the scheduler as stalled.
create function teamup.import_worker_healthy() returns boolean
language sql volatile set search_path = '' as $$
  select exists (select 1 from teamup.import_worker_config
    where singleton and available and last_worker_run_at >= clock_timestamp() - interval '7 minutes');
$$;
revoke all on function teamup.import_worker_healthy() from public, anon, authenticated;

create or replace function public.prune_teamup_imports()
returns integer language plpgsql security definer set search_path = public, teamup as $$
declare removed int;
begin
  delete from teamup.import_runs
  where (status in ('staging', 'queued', 'publishing') and created_at < now() - interval '1 day')
     or created_at < now() - interval '30 days';
  get diagnostics removed = row_count;
  return removed;
end;
$$;
revoke all on function public.prune_teamup_imports() from public, anon, authenticated;

create or replace function public.coach_teamup_import_begin(p_files jsonb)
returns uuid language plpgsql security definer set search_path = public, teamup as $$
declare f jsonb; run_id uuid; kinds text[] := '{}'; kind text;
  rows_count bigint; chunks_count bigint; total_rows bigint := 0;
  headers text[]; need text[]; k text;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if jsonb_typeof(p_files) is distinct from 'array' then
    raise exception 'Choose one or more TeamUp reports.';
  end if;
  if jsonb_array_length(p_files) = 0 then raise exception 'Choose one or more TeamUp reports.'; end if;
  if jsonb_array_length(p_files) > 6 then raise exception 'Choose no more than six TeamUp reports.'; end if;

  for f in select value from jsonb_array_elements(p_files) loop
    if jsonb_typeof(f) is distinct from 'object' then raise exception 'Each TeamUp report must be a file entry.'; end if;
    kind := f ->> 'kind';
    if kind is null or kind not in ('customer_list', 'emails', 'memberships', 'attendances', 'invoices', 'account_credits') then
      raise exception 'Unknown TeamUp file type: %', coalesce(kind, '(missing)');
    end if;
    if f ? 'file' and (jsonb_typeof(f -> 'file') is distinct from 'string' or length(f ->> 'file') > 255) then
      raise exception 'The % report has an invalid file name.', kind;
    end if;
    if jsonb_typeof(f -> 'columns') is distinct from 'array' then
      raise exception 'The % report is missing its CSV headers.', kind;
    end if;
    if jsonb_array_length(f -> 'columns') = 0 then
      raise exception 'The % report is missing its CSV headers.', kind;
    end if;
    if exists (select 1 from jsonb_array_elements(f -> 'columns') h where jsonb_typeof(h) is distinct from 'string') then
      raise exception 'The % report has invalid CSV headers.', kind;
    end if;
    select array_agg(value) into headers from jsonb_array_elements_text(f -> 'columns') value;
    if 'Customer Email' = any(headers) and not ('Email' = any(headers)) then headers := array_append(headers, 'Email'); end if;
    if 'Membership Name' = any(headers) and not ('Membership' = any(headers)) then headers := array_append(headers, 'Membership'); end if;
    if 'Offering Type Name' = any(headers) and not ('Class Type' = any(headers)) then headers := array_append(headers, 'Class Type'); end if;
    need := case kind
      when 'customer_list' then array['Full Name', 'Email']
      when 'emails' then array['Name', 'Email']
      when 'memberships' then array['Email', 'Membership', 'Type', 'Status', 'Start Date']
      when 'attendances' then array['Email', 'Class Type', 'Status']
      when 'invoices' then array['Email', 'Status', 'Invoice date', 'Total', 'Description']
      when 'account_credits' then array['Email', 'Balance']
    end;
    foreach k in array need loop
      if not k = any(headers) then
        raise exception 'This does not look like the TeamUp % export: there is no "%" column.',
          replace(kind, '_', ' '), k;
      end if;
    end loop;
    if kind = 'attendances' and not ('Event Starts At' = any(headers)
      or ('Date' = any(headers) and 'Time' = any(headers))) then
      raise exception 'This does not look like the TeamUp attendances export: there is no "Event Starts At" column.';
    end if;
    if kind = any(kinds) then raise exception 'Only one % file can be in one import.', kind; end if;
    kinds := kinds || kind;
    if jsonb_typeof(f -> 'row_count') is distinct from 'number'
       or coalesce(f ->> 'row_count', '') !~ '^(0|[1-9][0-9]*)$'
       or jsonb_typeof(f -> 'chunk_count') is distinct from 'number'
       or coalesce(f ->> 'chunk_count', '') !~ '^(0|[1-9][0-9]*)$' then
      raise exception 'The % report has invalid row or chunk counts.', kind;
    end if;
    rows_count := (f ->> 'row_count')::bigint;
    chunks_count := (f ->> 'chunk_count')::bigint;
    if rows_count > 25000 then raise exception 'The % report is too large to import at once.', kind; end if;
    if chunks_count <> (rows_count + 499) / 500 then
      raise exception 'The % report has an invalid chunk count.', kind;
    end if;
    total_rows := total_rows + rows_count;
  end loop;
  if total_rows > 50000 then raise exception 'These TeamUp reports are too large to import at once.'; end if;

  perform public.prune_teamup_imports();
  insert into teamup.import_runs (imported_by, files) values (auth.uid(), p_files)
    returning id into run_id;
  return run_id;
end;
$$;

create or replace function public.coach_teamup_import_chunk(
  p_run uuid, p_kind text, p_chunk int, p_rows jsonb, p_file text default null
) returns jsonb language plpgsql security definer set search_path = public, teamup as $$
declare run teamup.import_runs; entry jsonb; old_digest text; manifest_rows int;
  expected_rows int; r jsonb; normalized jsonb; need text[]; k text;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into run from teamup.import_runs where id = p_run for update;
  if run.id is null then raise exception 'Import run not found.'; end if;
  if run.imported_by is distinct from auth.uid() then raise exception 'You cannot add chunks to someone else''s import.'; end if;
  if run.status <> 'staging' then raise exception 'That import run is already closed.'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Rows must be a list.'; end if;
  if jsonb_array_length(p_rows) = 0 then raise exception 'Empty chunks cannot be staged.'; end if;
  if p_file is not null and length(p_file) > 255 then raise exception 'The TeamUp file name is too long.'; end if;
  select value into entry from jsonb_array_elements(run.files) value where value ->> 'kind' = p_kind;
  if entry is null then raise exception 'The % report is not in this import run.', coalesce(p_kind, '(unknown)'); end if;
  if p_chunk is null or p_chunk < 0 or p_chunk >= (entry ->> 'chunk_count')::int then
    raise exception 'Chunk is outside the report size.';
  end if;
  manifest_rows := (entry ->> 'row_count')::int;
  expected_rows := least(500, manifest_rows - p_chunk * 500);
  if jsonb_array_length(p_rows) <> expected_rows then
    raise exception 'Chunk % for the % report has % rows; expected %.', p_chunk, p_kind,
      jsonb_array_length(p_rows), expected_rows;
  end if;

  need := case p_kind
    when 'customer_list' then array['Full Name', 'Email']
    when 'emails' then array['Name', 'Email']
    when 'memberships' then array['Email', 'Membership', 'Type', 'Status', 'Start Date']
    when 'attendances' then array['Email', 'Class Type', 'Status']
    when 'invoices' then array['Email', 'Status', 'Invoice date', 'Total', 'Description']
    when 'account_credits' then array['Email', 'Balance']
  end;
  for r in select value from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(r) is distinct from 'object' then
      raise exception 'Every row in the % report must be a CSV row.', p_kind;
    end if;
    normalized := teamup.normalize_row(p_kind, r);
    foreach k in array need loop
      if not normalized ? k then
        raise exception 'This does not look like the TeamUp % export: there is no "%" column.',
          replace(p_kind, '_', ' '), k;
      end if;
    end loop;
    if p_kind = 'attendances' and not (normalized ? 'Event Starts At' or (normalized ? 'Date' and normalized ? 'Time')) then
      raise exception 'This does not look like the TeamUp attendances export: there is no "Event Starts At" column.';
    end if;
  end loop;

  select digest into old_digest from teamup.import_chunks
    where run_id = p_run and kind = p_kind and chunk_index = p_chunk;
  if old_digest is not null and old_digest is distinct from md5(p_rows::text) then
    raise exception 'Replayed chunk % for % has different rows.', p_chunk, p_kind;
  end if;
  insert into teamup.import_chunks (run_id, kind, chunk_index, file_name, rows, row_count, digest)
    values (p_run, p_kind, p_chunk, p_file, p_rows, jsonb_array_length(p_rows), md5(p_rows::text))
  on conflict (run_id, kind, chunk_index) do update set file_name = excluded.file_name;
  return jsonb_build_object('run_id', p_run, 'kind', p_kind, 'chunk', p_chunk, 'rows', jsonb_array_length(p_rows));
end;
$$;

create or replace function public.coach_teamup_import_fail(p_run uuid, p_error text)
returns void language plpgsql security definer set search_path = public, teamup as $$
declare run teamup.import_runs;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into run from teamup.import_runs where id = p_run for update;
  if run.id is null or run.imported_by is distinct from auth.uid() then raise exception 'Import run not found.'; end if;
  if run.status = 'staging' then
    update teamup.import_runs set status = 'failed', failure = left(coalesce(p_error, 'Import failed.'), 1000)
      where id = p_run;
    delete from teamup.import_chunks where run_id = p_run;
  end if;
end;
$$;

create or replace function teamup.publish_import(p_run uuid)
returns jsonb language plpgsql security definer set search_path = public, teamup
  set statement_timeout = '5min' set lock_timeout = '5s' as $$
declare run teamup.import_runs; f jsonb; ch teamup.import_chunks; i int; chunk_count int;
  actual_rows int; sync jsonb; report_files jsonb := '[]';
  kind_order text[] := array['customer_list','emails','memberships','attendances','invoices','account_credits'];
  kind text; requested_kind text; chunk_result jsonb; file_name text;
  matched int; held int; unmatched jsonb; ambiguous jsonb; review jsonb;
begin
  select * into run from teamup.import_runs where id = p_run for update;
  if run.id is null then raise exception 'Import run not found.'; end if;
  if run.status = 'published' then
    return jsonb_build_object('published', true, 'already', true, 'sync', coalesce(run.sync_result, '{}'::jsonb),
      'files', coalesce(run.published_files, '[]'::jsonb));
  end if;
  if run.status <> 'publishing' then raise exception 'That import run is not queued for publication.'; end if;

  perform pg_advisory_xact_lock(hashtextextended('teamup-import-publish', 0));
  if exists (select 1 from teamup.import_runs newer
    where newer.status = 'published' and newer.id <> run.id and newer.published_at >= run.created_at
      and exists (select 1 from jsonb_array_elements(newer.files) n
        join jsonb_array_elements(run.files) incoming on n->>'kind' = incoming->>'kind'))
  then raise exception 'These reports changed after this upload began. Review the current data and stage a fresh export.'; end if;

  for f in select value from jsonb_array_elements(run.files) loop
    requested_kind := f ->> 'kind';
    select count(*), coalesce(sum(row_count), 0) into chunk_count, actual_rows
      from teamup.import_chunks ic where ic.run_id = p_run and ic.kind = requested_kind;
    if chunk_count <> (f ->> 'chunk_count')::int then raise exception 'Missing chunks for the % report.', requested_kind; end if;
    if actual_rows <> (f ->> 'row_count')::int then raise exception 'The staged % row count changed.', requested_kind; end if;
    if chunk_count > 0 then
      for i in 0..((f ->> 'chunk_count')::int - 1) loop
        if not exists (select 1 from teamup.import_chunks ic
          where ic.run_id = p_run and ic.kind = requested_kind and ic.chunk_index = i) then
          raise exception 'Missing chunk % for the % report.', i, requested_kind;
        end if;
      end loop;
    end if;
  end loop;

  for kind in select k from unnest(kind_order) with ordinality as x(k, n) order by n loop
    select value into f from jsonb_array_elements(run.files) value where value ->> 'kind' = kind;
    if f is null then continue; end if;
    requested_kind := kind;
    matched := 0; held := 0; unmatched := '[]'; ambiguous := '[]'; review := '[]';
    file_name := f ->> 'file';
    select (f ->> 'chunk_count')::int into chunk_count;
    if chunk_count = 0 then
      chunk_result := public.coach_teamup_import(requested_kind, '[]'::jsonb, true, file_name);
    else
      i := 0;
      for ch in select * from teamup.import_chunks ic
        where ic.run_id = p_run and ic.kind = requested_kind order by ic.chunk_index loop
        select public.coach_teamup_import(requested_kind, ch.rows, i = 0, ch.file_name) into chunk_result;
        matched := matched + coalesce((chunk_result ->> 'matched')::int, 0);
        held := held + coalesce((chunk_result ->> 'no_email_left_out')::int, 0);
        unmatched := unmatched || coalesce(chunk_result -> 'unmatched', '[]'::jsonb);
        ambiguous := ambiguous || coalesce(chunk_result -> 'ambiguous', '[]'::jsonb);
        review := review || coalesce(chunk_result -> 'review', '[]'::jsonb);
        i := i + 1;
      end loop;
    end if;
    report_files := report_files || jsonb_build_object(
      'kind', requested_kind, 'file', file_name, 'rows', (f ->> 'row_count')::int,
      'matched', matched, 'held', held, 'unmatched', unmatched,
      'ambiguous', ambiguous, 'review', review);
  end loop;

  sync := public.coach_teamup_sync();
  update teamup.import_runs set status = 'published', published_at = clock_timestamp(), sync_result = sync,
    published_files = report_files where id = p_run;
  delete from teamup.import_chunks where run_id = p_run;
  return jsonb_build_object('published', true, 'already', false, 'sync', sync, 'files', report_files);
end;
$$;

create or replace function public.coach_teamup_import_publish(p_run uuid)
returns jsonb language plpgsql security definer set search_path = public, teamup as $$
declare run teamup.import_runs; f jsonb; report_kind text; chunk_count int; actual_rows int; i int;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into run from teamup.import_runs where id = p_run for update;
  if run.id is null then raise exception 'Import run not found.'; end if;
  if run.imported_by is distinct from auth.uid() then raise exception 'You cannot publish someone else''s import.'; end if;
  if run.status = 'published' then
    return jsonb_build_object('status', 'published', 'published', true, 'already', true,
      'sync', coalesce(run.sync_result, '{}'::jsonb), 'files', coalesce(run.published_files, '[]'::jsonb));
  end if;
  if run.status in ('queued', 'publishing') then
    return jsonb_build_object('status', run.status, 'published', false);
  end if;
  if run.status <> 'staging' then raise exception 'That import run is closed.'; end if;
  if not teamup.import_worker_healthy() then
    raise exception 'The TeamUp publication worker is unavailable. No reports were changed; contact an administrator.';
  end if;

  for f in select value from jsonb_array_elements(run.files) loop
    report_kind := f ->> 'kind';
    select count(*), coalesce(sum(row_count), 0) into chunk_count, actual_rows
      from teamup.import_chunks ic where ic.run_id = p_run and ic.kind = report_kind;
    if chunk_count <> (f ->> 'chunk_count')::int then raise exception 'Missing chunks for the % report.', report_kind; end if;
    if actual_rows <> (f ->> 'row_count')::int then raise exception 'The staged % row count changed.', report_kind; end if;
    if chunk_count > 0 then
      for i in 0..((f ->> 'chunk_count')::int - 1) loop
        if not exists (select 1 from teamup.import_chunks ic
          where ic.run_id = p_run and ic.kind = report_kind and ic.chunk_index = i) then
          raise exception 'Missing chunk % for the % report.', i, report_kind;
        end if;
      end loop;
    end if;
  end loop;
  update teamup.import_runs set status = 'queued' where id = p_run;
  return jsonb_build_object('status', 'queued', 'published', false);
end;
$$;

create or replace function public.coach_teamup_import_status(p_run uuid)
returns jsonb language plpgsql stable security definer set search_path = public, teamup as $$
declare run teamup.import_runs;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into run from teamup.import_runs where id = p_run;
  if run.id is null or run.imported_by is distinct from auth.uid() then raise exception 'Import run not found.'; end if;
  return jsonb_build_object('status', run.status, 'published', run.status = 'published',
    'worker_stalled', run.status in ('queued', 'publishing') and not teamup.import_worker_healthy(),
    'failure', run.failure, 'sync', coalesce(run.sync_result, '{}'::jsonb),
    'files', coalesce(run.published_files, '[]'::jsonb));
end;
$$;

create or replace function public.process_teamup_import_queue()
returns void language plpgsql security definer set search_path = public, teamup set statement_timeout = '5min' set lock_timeout = '5s' as $$
declare target_id uuid; actor uuid; err_msg text;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('teamup-import-worker', 0)) then return; end if;
  update teamup.import_worker_config set last_worker_run_at = clock_timestamp() where singleton;
  select id, imported_by into target_id, actor from teamup.import_runs
    where status = 'queued' order by created_at for update skip locked limit 1;
  if target_id is null then return; end if;
  update teamup.import_runs set status = 'publishing' where id = target_id;
  begin
    if actor is null then raise exception 'The coach who started this import is no longer available.'; end if;
    perform set_config('request.jwt.claim.sub', actor::text, true);
    perform set_config('request.jwt.claims',
      jsonb_build_object('sub', actor, 'role', 'authenticated', 'aal', 'aal2')::text, true);
    perform teamup.publish_import(target_id);
  exception
    when query_canceled then
      update teamup.import_runs set status = 'failed',
        failure = 'The database cancelled publication. No reports were changed; upload again or contact an administrator.'
        where id = target_id;
      delete from teamup.import_chunks ic where ic.run_id = target_id;
    when others then
      get stacked diagnostics err_msg = message_text;
      update teamup.import_runs set status = 'failed', failure = left(coalesce(err_msg, 'Import publication failed.'), 1000)
        where id = target_id;
      delete from teamup.import_chunks ic where ic.run_id = target_id;
  end;
end;
$$;

revoke all on function teamup.publish_import(uuid),
  public.process_teamup_import_queue() from public, anon, authenticated;

revoke all on function public.coach_teamup_import(text,jsonb,boolean,text) from public, anon, authenticated;
revoke all on function public.coach_teamup_import_begin(jsonb),
  public.coach_teamup_import_chunk(uuid,text,int,jsonb,text),
  public.coach_teamup_import_fail(uuid,text),
  public.coach_teamup_import_publish(uuid),
  public.coach_teamup_import_status(uuid) from public, anon;
grant execute on function public.coach_teamup_import_begin(jsonb),
  public.coach_teamup_import_chunk(uuid,text,int,jsonb,text),
  public.coach_teamup_import_fail(uuid,text),
  public.coach_teamup_import_publish(uuid),
  public.coach_teamup_import_status(uuid) to authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('teamup-import-retention', '23 * * * *', 'select public.prune_teamup_imports()');
    perform cron.schedule('teamup-import-publish', '* * * * *', 'set statement_timeout = ''5min''; select public.process_teamup_import_queue()');
    update teamup.import_worker_config set available = true, last_worker_run_at = clock_timestamp() where singleton;
  else
    update teamup.import_worker_config set available = false where singleton;
  end if;
end;
$$;
