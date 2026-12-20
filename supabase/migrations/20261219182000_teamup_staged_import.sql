-- TeamUp cutover imports are staged before they touch the live TeamUp dataset.
-- A run owns every chunk and is published once; replaying a chunk is safe.

create table teamup.import_runs (
  id uuid primary key default gen_random_uuid(),
  imported_by uuid references public.profiles(id) on delete set null,
  status text not null default 'staging' check (status in ('staging', 'published', 'failed')),
  files jsonb not null,
  failure text,
  sync_result jsonb,
  published_files jsonb,
  created_at timestamptz not null default now(),
  published_at timestamptz
);

create table teamup.import_chunks (
  run_id uuid not null references teamup.import_runs(id) on delete cascade,
  kind text not null,
  chunk_index int not null check (chunk_index >= 0),
  file_name text,
  rows jsonb not null,
  row_count int not null check (row_count >= 0),
  digest text not null,
  primary key (run_id, kind, chunk_index)
);

create index teamup_import_runs_imported_by_idx on teamup.import_runs(imported_by);

revoke all on teamup.import_runs, teamup.import_chunks from public, anon, authenticated;

create or replace function public.coach_teamup_import_begin(p_files jsonb)
returns uuid language plpgsql security definer set search_path = public, teamup as $$
declare f jsonb; run_id uuid; kinds text[] := '{}'; kind text;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if jsonb_typeof(p_files) is distinct from 'array' or jsonb_array_length(p_files) = 0 then
    raise exception 'Send at least one TeamUp report.';
  end if;
  for f in select value from jsonb_array_elements(p_files) loop
    kind := f ->> 'kind';
    if kind not in ('customer_list', 'emails', 'memberships', 'attendances', 'invoices', 'account_credits') then
      raise exception 'Unknown TeamUp file type: %', kind;
    end if;
    if kind = any(kinds) then raise exception 'Only one % file can be in one import.', kind; end if;
    kinds := kinds || kind;
    if (f ->> 'row_count')::int <= 0 then raise exception 'The % report is empty.', kind; end if;
    if (f ->> 'chunk_count')::int <= 0 then raise exception 'The % report has no chunks.', kind; end if;
  end loop;
  insert into teamup.import_runs (imported_by, files) values (auth.uid(), p_files)
    returning id into run_id;
  return run_id;
end;
$$;

create or replace function public.coach_teamup_import_chunk(
  p_run uuid, p_kind text, p_chunk int, p_rows jsonb, p_file text default null
) returns jsonb language plpgsql security definer set search_path = public, teamup as $$
declare run teamup.import_runs; manifest jsonb; found jsonb;
  old_digest text;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into run from teamup.import_runs where id = p_run for update;
  if run.id is null then raise exception 'Import run not found.'; end if;
  if run.imported_by is distinct from auth.uid() then raise exception 'You cannot add chunks to someone else''s import.'; end if;
  if run.status <> 'staging' then raise exception 'That import run is already closed.'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Rows must be a list.'; end if;
  if jsonb_array_length(p_rows) = 0 then raise exception 'Empty chunks cannot be staged.'; end if;
  select value into found from jsonb_array_elements(run.files) value
    where value ->> 'kind' = p_kind;
  if found is null then raise exception 'The % report is not in this import run.', p_kind; end if;
  if p_chunk < 0 or p_chunk >= (found ->> 'chunk_count')::int then raise exception 'Chunk is outside the report size.'; end if;
  select digest into old_digest from teamup.import_chunks
    where run_id = p_run and kind = p_kind and chunk_index = p_chunk;
  if old_digest is not null and old_digest is distinct from md5(p_rows::text) then
    raise exception 'Replayed chunk % for % has different rows.', p_chunk, p_kind;
  end if;
  insert into teamup.import_chunks (run_id, kind, chunk_index, file_name, rows, row_count, digest)
    values (p_run, p_kind, p_chunk, p_file, p_rows, jsonb_array_length(p_rows), md5(p_rows::text))
  on conflict (run_id, kind, chunk_index) do update
    set file_name = excluded.file_name
  ;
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
  end if;
end;
$$;

create or replace function public.coach_teamup_import_publish(p_run uuid)
returns jsonb language plpgsql security definer set search_path = public, teamup as $$
declare run teamup.import_runs; f jsonb; ch teamup.import_chunks; i int; count int;
  actual_rows int; sync jsonb; report_files jsonb := '[]';
  kind_order text[] := array['customer_list','emails','memberships','attendances','invoices','account_credits'];
  kind text; requested_kind text; chunk_result jsonb;
  matched int; held int; unmatched jsonb; ambiguous jsonb; review jsonb;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into run from teamup.import_runs where id = p_run for update;
  if run.id is null then raise exception 'Import run not found.'; end if;
  if run.imported_by is distinct from auth.uid() then raise exception 'You cannot publish someone else''s import.'; end if;
  if run.status = 'published' then
    return jsonb_build_object('published', true, 'already', true, 'sync', coalesce(run.sync_result, '{}'::jsonb),
      'files', coalesce(run.published_files, '[]'::jsonb));
  end if;
  if run.status <> 'staging' then raise exception 'That import run is closed.'; end if;

  perform pg_advisory_xact_lock(hashtextextended('teamup-import-publish', 0));

  for f in select value from jsonb_array_elements(run.files) loop
    requested_kind := f ->> 'kind';
    select count(*), coalesce(sum(row_count), 0) into count, actual_rows
      from teamup.import_chunks ic where ic.run_id = p_run and ic.kind = requested_kind;
    if count <> (f ->> 'chunk_count')::int then raise exception 'Missing chunks for the % report.', requested_kind; end if;
    if actual_rows <> (f ->> 'row_count')::int then raise exception 'The staged % row count changed.', requested_kind; end if;
    for i in 0..((f ->> 'chunk_count')::int - 1) loop
      if not exists (select 1 from teamup.import_chunks ic where ic.run_id = p_run and ic.kind = requested_kind and ic.chunk_index = i)
      then raise exception 'Missing chunk % for the % report.', i, requested_kind; end if;
    end loop;
  end loop;

  for kind in select k from unnest(kind_order) with ordinality as x(k, n)
    order by n loop
    i := 0;
    requested_kind := kind;
    matched := 0; held := 0; unmatched := '[]'; ambiguous := '[]'; review := '[]';
    for ch in select * from teamup.import_chunks ic
      where ic.run_id = p_run and ic.kind = requested_kind order by ic.chunk_index loop
      select public.coach_teamup_import(requested_kind, ch.rows, i = 0, ch.file_name)
        into chunk_result;
      matched := matched + coalesce((chunk_result ->> 'matched')::int, 0);
      held := held + coalesce((chunk_result ->> 'no_email_left_out')::int, 0);
      unmatched := unmatched || coalesce(chunk_result -> 'unmatched', '[]'::jsonb);
      ambiguous := ambiguous || coalesce(chunk_result -> 'ambiguous', '[]'::jsonb);
      review := review || coalesce(chunk_result -> 'review', '[]'::jsonb);
      i := i + 1;
    end loop;
    if i > 0 then
      select value into f from jsonb_array_elements(run.files) value
        where value ->> 'kind' = requested_kind;
      select coalesce(sum(row_count), 0) into actual_rows
        from teamup.import_chunks ic where ic.run_id = p_run and ic.kind = requested_kind;
      report_files := report_files || jsonb_build_object(
        'kind', requested_kind, 'file', f ->> 'file', 'rows', actual_rows,
        'matched', matched, 'held', held, 'unmatched', unmatched,
        'ambiguous', ambiguous, 'review', review);
    end if;
  end loop;

  sync := public.coach_teamup_sync();
  update teamup.import_runs set status = 'published', published_at = now(), sync_result = sync,
    published_files = report_files
    where id = p_run;
  delete from teamup.import_chunks where run_id = p_run;
  return jsonb_build_object('published', true, 'already', false, 'sync', sync, 'files', report_files);
end;
$$;

revoke all on function public.coach_teamup_import_begin(jsonb),
  public.coach_teamup_import_chunk(uuid,text,int,jsonb,text),
  public.coach_teamup_import_fail(uuid,text),
  public.coach_teamup_import_publish(uuid) from public, anon;
grant execute on function public.coach_teamup_import_begin(jsonb),
  public.coach_teamup_import_chunk(uuid,text,int,jsonb,text),
  public.coach_teamup_import_fail(uuid,text),
  public.coach_teamup_import_publish(uuid) to authenticated;
