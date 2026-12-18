-- The same query builds each preview and validates it at save time. Schedule writes use the
-- existing practice rows and triggers, so bookings, payments, and waitlist positions stay attached.

-- Bulk edits supply the exact end shown in the preview. Keep the automatic end shift for
-- existing callers that move only starts_at.
create or replace function public.practice_defaults() returns trigger
language plpgsql security definer set search_path = public as $$
declare st public.settings; delta interval;
begin
  select * into st from public.settings;
  if tg_op = 'INSERT' then
    if new.fee_cents is null then
      if new.kind in ('event', 'bootcamp') then raise exception 'Set a price (0 for free).'; end if;
      new.fee_cents := case new.kind when 'olympic_club' then st.olympic_club_cents else st.drop_in_cents end;
    end if;
    if new.opens_at is null then
      new.opens_at := case when new.opens_by_tier then new.starts_at - make_interval(hours => st.opens_hours) else now() end;
    end if;
    if new.cancel_by is null then
      new.cancel_by := public.shift_counting(new.starts_at, -60 * st.cancel_hours);
      new.full_refund_by := coalesce(new.full_refund_by, public.shift_counting(new.starts_at, -60 * st.full_refund_hours));
    end if;
    new.full_refund_by := least(coalesce(new.full_refund_by, new.cancel_by), new.cancel_by);
    new.late_refund_pct := coalesce(new.late_refund_pct, st.late_refund_pct);
    return new;
  end if;

  if (new.fee_cents, new.late_refund_pct, new.refund_policy, new.kind)
       is distinct from (old.fee_cents, old.late_refund_pct, old.refund_policy, old.kind)
     and exists (select 1 from public.signups where practice_id = old.id
                 and (status in ('pending', 'confirmed', 'waitlist') or stripe_payment_intent is not null)) then
    raise exception 'The price, type and refund terms are locked once players have signed up.';
  end if;
  if new.starts_at is distinct from old.starts_at then
    delta := new.starts_at - old.starts_at;
    if new.ends_at = old.ends_at and current_setting('app.keep_practice_end', true) is distinct from 'on' then
      new.ends_at := old.ends_at + delta;
    end if;
    if new.opens_at = old.opens_at then new.opens_at := old.opens_at + delta; end if;
    if new.cancel_by = old.cancel_by then
      new.cancel_by := public.shift_counting(new.starts_at, -public.counting_minutes(old.cancel_by, old.starts_at));
    end if;
    if new.full_refund_by = old.full_refund_by then
      new.full_refund_by := public.shift_counting(new.starts_at, -public.counting_minutes(old.full_refund_by, old.starts_at));
    end if;
  end if;
  new.full_refund_by := least(new.full_refund_by, new.cancel_by);
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;

-- Keep the booking count private. It includes unlinked TeamUp registrations.
create schema practice_scheduling;
revoke all on schema practice_scheduling from public, anon, authenticated;
grant usage on schema practice_scheduling to authenticated;

create function practice_scheduling.occupied(p_practice uuid)
returns table(field_taken int, goalie_taken int)
language sql stable security definer set search_path = '' as $$
  select public.spots_taken(p_practice, 'field'), public.spots_taken(p_practice, 'goalie')
  where public.is_admin();
$$;
revoke execute on function practice_scheduling.occupied(uuid) from public, anon, authenticated;
grant execute on function practice_scheduling.occupied(uuid) to authenticated;

create function public.coach_edit_practices(
  p_from date, p_through date, p_weekdays int[], p_pool text, p_current_start time,
  p_new_pool uuid, p_start time, p_end time, p_field_cap int, p_goalie_cap int, p_token text default null
) returns jsonb
language plpgsql security invoker set search_path = '' set timezone = 'UTC' as $$
declare
  pacific constant text := 'America/Los_Angeles';
  pool public.venues;
  rows jsonb;
  token text;
  ready boolean;
  keep_end text;
  changed int;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_from is null or not isfinite(p_from) or (p_through is not null and (not isfinite(p_through) or p_through < p_from)) then
    raise exception 'Choose a start date and, if needed, an end date on or after it.';
  end if;
  if exists (select 1 from unnest(p_weekdays) as d(day) where d.day is null or d.day not between 1 and 7) then
    raise exception 'Choose valid weekdays.';
  end if;
  if p_field_cap < 0 or p_goalie_cap < 0 then raise exception 'Spot limits must be zero or more.'; end if;
  if p_new_pool is null and p_start is null and p_end is null and p_field_cap is null and p_goalie_cap is null then
    raise exception 'Enter at least one change.';
  end if;

  if p_token is not null then
    -- Serialize both batch writers and lock practices in the same order used by hold expiry.
    perform pg_advisory_xact_lock(hashtextextended('tsunami practice scheduling', 0));
  end if;
  if p_new_pool is not null then
    select * into pool from public.venues where id = p_new_pool;
    if not found then raise exception 'Choose a saved pool.'; end if;
  end if;

  with matched as materialized (
    select id
    from public.practices
    where kind = 'practice' and not cancelled and starts_at > now()
      and starts_at >= (p_from::timestamp at time zone pacific)
      and (p_through is null or (starts_at at time zone pacific)::date <= p_through)
      and (coalesce(cardinality(p_weekdays), 0) = 0 or extract(isodow from starts_at at time zone pacific) = any(p_weekdays))
      and (p_pool is null or title = p_pool)
      and (p_current_start is null or date_trunc('minute', starts_at at time zone pacific)::time = p_current_start)
  ), proposed as (
    select pr.id, pr.title as old_title, pr.address as old_address, pr.starts_at as old_start, pr.ends_at as old_end,
      pr.field_cap as old_field_cap, pr.goalie_cap as old_goalie_cap,
      coalesce(pool.name, pr.title) as title, coalesce(pool.address, pr.address) as address,
      coalesce(((pr.starts_at at time zone pacific)::date + p_start) at time zone pacific, pr.starts_at) as starts_at,
      coalesce(((pr.ends_at at time zone pacific)::date + p_end) at time zone pacific, pr.ends_at) as ends_at,
      coalesce(p_field_cap, pr.field_cap) as field_cap, coalesce(p_goalie_cap, pr.goalie_cap) as goalie_cap
    from public.practices pr join matched using (id)
  ), edits as materialized (
    select proposed.*, occupied.*
    from proposed cross join lateral practice_scheduling.occupied(proposed.id) occupied
    where (title, address, starts_at, ends_at, field_cap, goalie_cap)
       is distinct from (old_title, old_address, old_start, old_end, old_field_cap, old_goalie_cap)
  ), checked as (
    select edit.*,
      case
        when starts_at <= now() then 'The new start time has already passed.'
        when ends_at <= starts_at then 'End time must be after the start time.'
        when (p_start is not null and (starts_at at time zone pacific)::time <> p_start)
          or (p_end is not null and (ends_at at time zone pacific)::time <> p_end)
          then 'That time is unavailable on this daylight saving date.'
        when field_cap < old_field_cap and field_cap < field_taken then 'Field limit is below the number of booked or held spots.'
        when goalie_cap < old_goalie_cap and goalie_cap < goalie_taken then 'Goalie limit is below the number of booked or held spots.'
        when (title, starts_at) is distinct from (old_title, old_start) and (
          exists (select 1 from edits other where other.id <> edit.id and other.title = edit.title and other.starts_at = edit.starts_at)
          or exists (select 1 from public.practices other
            where other.kind = 'practice' and not other.cancelled and other.title = edit.title and other.starts_at = edit.starts_at
              and not exists (select 1 from edits moving where moving.id = other.id))
        ) then 'A practice at this pool already starts at the proposed time.'
      end as problem
    from edits edit
  )
  select coalesce(jsonb_agg(to_jsonb(checked) order by old_start, id), '[]'),
    count(*) > 0 and count(problem) = 0
  into rows, ready from checked;

  token := md5(rows::text);
  if p_token is null then
    return jsonb_build_object('rows', rows, 'token', token, 'ready', ready);
  end if;
  if token <> p_token then raise exception 'The schedule or bookings changed. Preview the changes again.'; end if;
  if not ready then raise exception 'Resolve the issues in the preview before saving.'; end if;

  -- Re-read the preview under the same practice locks taken by normal bookings.
  perform pr.id from public.practices pr
    join jsonb_to_recordset(rows) as edit(id uuid) using (id) order by pr.id for update of pr;
  if (public.coach_edit_practices(p_from, p_through, p_weekdays, p_pool, p_current_start, p_new_pool,
        p_start, p_end, p_field_cap, p_goalie_cap) ->> 'token') <> p_token then
    raise exception 'The schedule or bookings changed. Preview the changes again.';
  end if;

  keep_end := current_setting('app.keep_practice_end', true);
  perform set_config('app.keep_practice_end', 'on', true);
  update public.practices pr
    set title = edit.title, address = edit.address, starts_at = edit.starts_at, ends_at = edit.ends_at,
        field_cap = edit.field_cap, goalie_cap = edit.goalie_cap
    from jsonb_to_recordset(rows) as edit(id uuid, title text, address text, starts_at timestamptz,
                                        ends_at timestamptz, field_cap int, goalie_cap int)
    where pr.id = edit.id;
  get diagnostics changed = row_count;
  perform set_config('app.keep_practice_end', coalesce(keep_end, ''), true);
  return jsonb_build_object('count', changed);
end;
$$;

create function public.coach_add_practices(
  p_pool uuid, p_start time, p_end time, p_field_cap int, p_goalie_cap int,
  p_from date, p_through date, p_weekdays int[], p_dates date[], p_token text default null
) returns jsonb
language plpgsql security invoker set search_path = '' set timezone = 'UTC' as $$
declare
  pacific constant text := 'America/Los_Angeles';
  pool public.venues;
  defaults public.settings;
  dates date[];
  rows jsonb;
  token text;
  ready boolean;
  added int;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_start is null or p_end is null or p_end <= p_start then raise exception 'Set a start time and a later end time.'; end if;
  if p_field_cap < 0 or p_goalie_cap < 0 then raise exception 'Spot limits must be zero or more.'; end if;

  if p_dates is not null then
    if cardinality(p_dates) = 0 or exists (select 1 from unnest(p_dates) as d(day) where not coalesce(isfinite(d.day), false)) then
      raise exception 'Pick one or more calendar dates.';
    end if;
    select array_agg(distinct d.day order by d.day) into dates from unnest(p_dates) as d(day);
  else
    if p_from is null or p_through is null or not isfinite(p_from) or not isfinite(p_through) or p_through < p_from then
      raise exception 'Choose a first date and a permit end date on or after it.';
    end if;
    if coalesce(cardinality(p_weekdays), 0) = 0
      or exists (select 1 from unnest(p_weekdays) as d(day) where d.day is null or d.day not between 1 and 7) then
      raise exception 'Pick one or more weekdays.';
    end if;
    if p_through - p_from > 366 * 7 then raise exception 'Choose up to 366 dates at a time.'; end if;
    select array_agg(p_from + n order by n) into dates
      from generate_series(0, p_through - p_from) as g(n)
      where extract(isodow from p_from + n) = any(p_weekdays);
  end if;
  if cardinality(dates) > 366 then raise exception 'Choose up to 366 dates at a time.'; end if;

  if p_token is not null then
    perform pg_advisory_xact_lock(hashtextextended('tsunami practice scheduling', 0));
  end if;
  select * into pool from public.venues where id = p_pool;
  if not found then raise exception 'Choose a saved pool.'; end if;
  select * into defaults from public.settings where id = 1;

  with proposed as (
    select d.day, pool.name as title, pool.address,
      (d.day + p_start) at time zone pacific as starts_at, (d.day + p_end) at time zone pacific as ends_at,
      coalesce(p_field_cap, defaults.field_cap) as field_cap, coalesce(p_goalie_cap, defaults.goalie_cap) as goalie_cap
    from unnest(dates) as d(day)
  ), checked as (
    select proposed.*,
      exists (select 1 from public.practices pr where pr.kind = 'practice' and pr.title = proposed.title
        and pr.starts_at = proposed.starts_at) as existing,
      case
        when starts_at <= now() then 'The start time has already passed.'
        when (starts_at at time zone pacific)::time <> p_start or (ends_at at time zone pacific)::time <> p_end
          then 'That time is unavailable on this daylight saving date.'
      end as problem
    from proposed
  )
  select coalesce(jsonb_agg(to_jsonb(checked) order by day), '[]'),
    count(*) filter (where not existing) > 0 and count(problem) filter (where not existing) = 0
  into rows, ready from checked;

  token := md5(rows::text);
  if p_token is null then
    return jsonb_build_object('rows', rows, 'token', token, 'ready', ready);
  end if;
  if token <> p_token then raise exception 'The schedule changed. Preview the dates again.'; end if;
  if not ready then raise exception 'Resolve the issues in the preview before adding practices.'; end if;

  insert into public.practices (kind, title, address, starts_at, ends_at, field_cap, goalie_cap)
    select 'practice', title, address, starts_at, ends_at, field_cap, goalie_cap
    from jsonb_to_recordset(rows) as proposed(title text, address text, starts_at timestamptz, ends_at timestamptz,
                                              field_cap int, goalie_cap int, existing boolean)
    where not existing order by starts_at;
  get diagnostics added = row_count;
  return jsonb_build_object('count', added);
end;
$$;

revoke execute on function public.coach_edit_practices(date, date, int[], text, time, uuid, time, time, int, int, text),
  public.coach_add_practices(uuid, time, time, int, int, date, date, int[], date[], text) from public, anon, authenticated;
grant execute on function public.coach_edit_practices(date, date, int[], text, time, uuid, time, time, int, int, text),
  public.coach_add_practices(uuid, time, time, int, int, date, date, int[], date[], text) to authenticated;
