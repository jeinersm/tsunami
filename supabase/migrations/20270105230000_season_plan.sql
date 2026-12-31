-- Season planning for coaches: for each month of a season (a calendar year, as in my_season), what the team works on,
-- up to 6 skills and a note only coaches see, next to that month's tournaments, events and practice plans. What the
-- team works on stays in monthly_focus, which players with a spot already see on their practice. Coaches can set it
-- here, not only admins. coach_set_monthly_focus stays for pages left open on the version before this one.
create table public.season_months (
  month date primary key,
  skills text[] not null default '{}',
  note text not null default '',
  updated_at timestamptz not null default now(),
  constraint season_months_month_check check (extract(day from month) = 1),
  constraint season_months_skills_check check (cardinality(skills) <= 6),
  constraint season_months_note_check check (char_length(note) <= 500)
);
comment on table public.season_months is
  'What coaches plan for a month: skills to cover and a note for each other. Read and written only through '
  'coach_season_plan and coach_save_season_month.';
alter table public.season_months enable row level security;
revoke all on public.season_months from public, anon, authenticated;
grant all on public.season_months to service_role;

-- A year's twelve months. covered counts the practices whose plan has each skill, planned the practices with any plan.
create function public.coach_season_plan(p_year integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if p_year is null or p_year not between 2020 and 2100 then raise exception 'Pick a year.'; end if;
  return (
    with months as (
      select make_date(p_year, n, 1) as month from generate_series(1, 12) n
    ), held as (
      select date_trunc('month', pr.starts_at at time zone 'America/Los_Angeles')::date as month,
        coalesce(pl.skills, '{}') as skills,
        pl.practice_id is not null or exists (select 1 from public.practice_plays pp
          join public.plays p on p.id = pp.play_id and p.removed_at is null where pp.practice_id = pr.id) as planned
      from public.practices pr left join public.practice_plans pl on pl.practice_id = pr.id
      where pr.kind = 'practice' and not pr.cancelled
        and pr.starts_at >= make_date(p_year, 1, 1)::timestamp at time zone 'America/Los_Angeles'
        and pr.starts_at < make_date(p_year + 1, 1, 1)::timestamp at time zone 'America/Los_Angeles'
    ), dates as (
      select t.name as title, t.starts_on, t.ends_on, true as tournament from public.tournaments t
      union all
      select case when pr.name <> '' then pr.name else pr.title end,
        (pr.starts_at at time zone 'America/Los_Angeles')::date,
        (pr.starts_at at time zone 'America/Los_Angeles')::date,
        false
      from public.practices pr where pr.kind in ('event', 'bootcamp') and not pr.cancelled
      union all
      select e.title, (e.starts_at at time zone 'America/Los_Angeles')::date,
        greatest((e.starts_at at time zone 'America/Los_Angeles')::date,
          ((e.ends_at - interval '6 hours') at time zone 'America/Los_Angeles')::date), false
      from public.club_events e
      where e.cancelled_at is null and e.kind <> 'meeting' and public.feature_enabled('club_events')
    )
    select jsonb_agg(jsonb_build_object('month', m.month, 'focus', coalesce(f.focus, ''),
        'skills', to_jsonb(coalesce(s.skills, '{}')), 'note', coalesce(s.note, ''),
        'practices', (select count(*) from held h where h.month = m.month),
        'planned', (select count(*) from held h where h.month = m.month and h.planned),
        'covered', (select coalesce(jsonb_object_agg(c.skill, c.times), '{}'::jsonb)
          from (select x as skill, count(*) as times from held h cross join unnest(h.skills) x
                where h.month = m.month group by x) c),
        'dates', (select coalesce(jsonb_agg(jsonb_build_object('title', d.title, 'starts_on', d.starts_on,
            'ends_on', d.ends_on, 'tournament', d.tournament) order by d.starts_on, d.title), '[]'::jsonb)
          from dates d where date_trunc('month', d.starts_on)::date = m.month)) order by m.month)
    from months m
    left join public.monthly_focus f on f.month = m.month
    left join public.season_months s on s.month = m.month);
end;
$$;
revoke all on function public.coach_season_plan(integer) from public, anon;
grant execute on function public.coach_season_plan(integer) to authenticated;

-- How the team rates itself on each skill, from the checklists of players who came in the last 90 days. Only totals,
-- and only for a skill at least 5 of them have rated.
create function public.coach_team_skills()
returns table (skill_id text, not_yet integer, working integer, rated integer)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  return query
  with came as (
    select distinct substr(who, 3)::uuid as person
    from public.attendance_sessions(now() - interval '90 days') s cross join lateral unnest(s.people) who
    where s.kind <> 'event' and who like 'u:%'
  )
  select st.skill_id, (count(*) filter (where st.status = 'not_yet'))::int,
    (count(*) filter (where st.status = 'working'))::int, count(*)::int
  from came
  join public.profiles p on p.id = came.person and p.closed_at is null
  join public.player_skill_status st on st.user_id = p.id
  group by st.skill_id having count(*) >= 5;
end;
$$;
revoke all on function public.coach_team_skills() from public, anon;
grant execute on function public.coach_team_skills() to authenticated;

create function public.coach_save_season_month(p_month date, p_plan jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare first date := date_trunc('month', p_month)::date; words text; wanted text[]; private text;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if first is null or first not between date '2020-01-01' and date '2100-12-01' then
    raise exception 'Pick a month.';
  end if;
  if jsonb_typeof(p_plan) is distinct from 'object' or jsonb_typeof(p_plan -> 'focus') is distinct from 'string'
    or jsonb_typeof(p_plan -> 'note') is distinct from 'string'
    or jsonb_typeof(p_plan -> 'skills') is distinct from 'array' then
    raise exception 'Couldn''t read that plan. Reload and try again.';
  end if;
  words := btrim(p_plan ->> 'focus');
  private := btrim(p_plan ->> 'note');
  if char_length(words) > 200 then raise exception 'Keep the focus to 200 characters.'; end if;
  if char_length(private) > 500 then raise exception 'Keep the note to 500 characters.'; end if;
  select coalesce(array_agg(x order by n), '{}') into wanted
  from (select x, min(n) as n from jsonb_array_elements_text(p_plan -> 'skills') with ordinality as l(x, n)
        group by x) l;
  if cardinality(wanted) > 6 then raise exception 'Choose up to 6 skills for a month.'; end if;
  if exists (select 1 from unnest(wanted) x where not exists (select 1 from public.skills where id = x)) then
    raise exception 'Skill not found.';
  end if;

  if words = '' then
    delete from public.monthly_focus where month = first;
  else
    insert into public.monthly_focus (month, focus) values (first, words)
      on conflict (month) do update set focus = excluded.focus;
  end if;
  if wanted = '{}' and private = '' then
    delete from public.season_months where month = first;
  else
    insert into public.season_months (month, skills, note) values (first, wanted, private)
      on conflict (month) do update set skills = excluded.skills, note = excluded.note, updated_at = now();
  end if;
  perform public.log_action(auth.uid(), 'monthly_focus', null, null,
    case when words = '' and wanted = '{}' and private = '' then 'Cleared the season plan for '
      else 'Changed the season plan for ' end || to_char(first, 'FMMonth YYYY'));
end;
$$;
revoke all on function public.coach_save_season_month(date, jsonb) from public, anon;
grant execute on function public.coach_save_season_month(date, jsonb) to authenticated;
