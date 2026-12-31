-- The monthly board summary: attendance, money and new players on one page, beside the month before and the same month
-- a year earlier. It ends with one good thing that happened to the team, which an admin writes.
--
-- Money uses the Money report's figures and the practice costs admins entered, so the pages agree.
create table public.board_summary_notes (
  month date primary key check (month = date_trunc('month', month::timestamp)::date),
  good_thing text not null check (char_length(btrim(good_thing)) between 1 and 500),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
comment on table public.board_summary_notes is 'The good thing that ends each month''s board summary.';
create index board_summary_notes_updated_by on public.board_summary_notes (updated_by);
alter table public.board_summary_notes enable row level security;
revoke all on table public.board_summary_notes from public, anon, authenticated;

-- One month's figures. Club events aren't practices, so they are left out of attendance and new players.
create function public.board_month(p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  first_at timestamptz := p_month::timestamp at time zone 'America/Los_Angeles';
  next_at timestamptz := (p_month + interval '1 month') at time zone 'America/Los_Angeles';
  last_day date := least((p_month + interval '1 month')::date - 1, (now() at time zone 'America/Los_Angeles')::date);
  attendance jsonb;
  newcomers jsonb;
  cash jsonb;
  costs jsonb;
  teamup_only integer;
begin
  with held as (
    select x.session_key, x.kind, x.came, x.people from public.attendance_sessions(first_at) x
    where x.starts_at < next_at and x.kind <> 'event' and x.came > 0
  )
  select jsonb_build_object('practices', count(*), 'visits', coalesce(sum(h.came), 0),
      'people', (select count(distinct p) from held, unnest(held.people) p)),
    count(*) filter (where h.session_key like 'teamup:%' and h.kind in ('practice', 'bootcamp'))
  into attendance, teamup_only from held h;

  -- A person's days at practice, in the app and in TeamUp's history. New means the first day is in this month.
  with visits as (
    select 'u:' || s.user_id::text as person, (p.starts_at at time zone 'America/Los_Angeles')::date as day
    from public.signups s join public.practices p on p.id = s.practice_id
    where s.status = 'confirmed' and not s.no_show and not p.cancelled and p.kind <> 'event' and p.starts_at < now()
    union
    select coalesce('u:' || c.linked_user::text, 'e:' || a.email),
      (a.starts_at at time zone 'America/Los_Angeles')::date
    from teamup.attendances a left join teamup.customers c on c.email = a.email
    where a.starts_at < now() and teamup.session_status(a.status, a.starts_at) = 'came'
      and teamup.class_kind(teamup.base_class(a.class_type)) <> 'event'
  ), firsts as (
    select v.person, min(v.day) as first_day, count(*) as days from visits v group by v.person
  )
  select jsonb_build_object('new_players', count(*), 'came_again', count(*) filter (where f.days > 1))
  into newcomers from firsts f where f.first_day between p_month and last_day;

  -- Before the app took its first payment there is nothing to report, which isn't the same as $0.
  if exists (select 1 from public.payments p where p.created_at < next_at) then
    select jsonb_build_object(
      'gross_cents', coalesce(sum(m.gross_cents) filter (where m.category <> 'Paid to a coach'), 0),
      'refunds_cents', coalesce(sum(m.refunds_cents), 0), 'fees_cents', coalesce(sum(m.fees_cents), 0),
      'net_cents', coalesce(sum(m.net_cents) filter (where m.category <> 'Paid to a coach'), 0),
      'coach_cents', coalesce(sum(m.net_cents) filter (where m.category = 'Paid to a coach'), 0),
      'fees_unknown', coalesce(sum(m.fees_unknown), 0),
      'categories', coalesce(jsonb_agg(jsonb_build_object('name', m.category, 'net_cents', m.net_cents)
        order by m.net_cents desc, m.category) filter (where m.category <> 'Paid to a coach'), '[]'))
    into cash from public.money_report(p_month, last_day) m;
    cash := cash || jsonb_build_object('outside_cents', case when public.feature_enabled('off_stripe_ledger') then
      (select coalesce(sum(o.amount_cents), 0) from public.off_stripe_entries o
        where o.on_date between p_month and last_day) else 0 end);
  end if;

  -- A practice that is only in TeamUp has no costs to look up, so it counts as missing.
  select jsonb_build_object('practices', count(*) + teamup_only,
    'missing', count(*) filter (where p ->> 'pool_cents' is null or p ->> 'coach_cents' is null) + teamup_only,
    'cents', coalesce(sum((p ->> 'pool_cents')::int + (p ->> 'coach_cents')::int), 0))
  into costs from jsonb_array_elements(public.admin_practice_costs(p_month, last_day) -> 'practices') p;

  return jsonb_build_object('month', p_month, 'through', last_day) || attendance || newcomers
    || jsonb_build_object('money', cash, 'costs', costs);
end;
$$;

create function public.admin_board_summary(p_month date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'America/Los_Angeles')::date;
  teamup_through date;
  result jsonb;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_month is null or not isfinite(p_month) or extract(day from p_month) <> 1 or p_month > today
       or p_month < date '2000-01-01' then
    raise exception 'Pick a month that has started.';
  end if;
  select max((a.starts_at at time zone 'America/Los_Angeles')::date) into teamup_through
    from teamup.attendances a where a.starts_at < now();
  result := jsonb_build_object(
    'months', jsonb_build_array(public.board_month(p_month),
      public.board_month((p_month - interval '1 month')::date),
      public.board_month((p_month - interval '1 year')::date)),
    'finished', (p_month + interval '1 month')::date <= today,
    'teamup_through', teamup_through,
    'good_thing', (select n.good_thing from public.board_summary_notes n where n.month = p_month));
  perform public.log_report_opened('Board summary', p_month, (p_month + interval '1 month')::date - 1);
  return result;
end;
$$;

-- An empty text takes the good thing off the summary.
create function public.admin_save_good_thing(p_month date, p_text text) returns void
language plpgsql security definer set search_path = '' as $$
declare words text := btrim(coalesce(p_text, ''));
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_month is null or not isfinite(p_month) or extract(day from p_month) <> 1
       or p_month > (now() at time zone 'America/Los_Angeles')::date then
    raise exception 'Pick a month that has started.';
  end if;
  if char_length(words) > 500 then raise exception 'Keep it to 500 characters.'; end if;
  if words = '' then
    delete from public.board_summary_notes where month = p_month;
  else
    insert into public.board_summary_notes (month, good_thing, updated_by) values (p_month, words, auth.uid())
    on conflict (month) do update set good_thing = excluded.good_thing, updated_by = excluded.updated_by,
      updated_at = now();
  end if;
  perform public.log_action(auth.uid(), 'board_summary', null, null,
    case when words = '' then 'Removed' else 'Saved' end || ' the good thing in the board summary for '
      || to_char(p_month, 'FMMonth YYYY'));
end;
$$;

revoke all on function public.board_month(date), public.admin_board_summary(date),
  public.admin_save_good_thing(date, text) from public, anon, authenticated;
grant execute on function public.admin_board_summary(date), public.admin_save_good_thing(date, text) to authenticated;
