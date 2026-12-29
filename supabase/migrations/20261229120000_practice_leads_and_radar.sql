-- Practice leads and attendance follow-up (Wave 6, PR 20): who leads each practice, a club-wide focus for the month,
-- pool notes for players with a spot, regulars and newcomers who stopped coming, and referee levels.
-- Two feature switches: attrition_radar and referee_program. The others show nothing until a coach fills them in.
create or replace function public.feature_defaults() returns jsonb
language sql immutable set search_path = '' as $$
  select '{"tiers": false, "incident_reporting": true, "financial_aid_signpost": true,
    "new_player_dropin_cap": false, "voting_standing": true, "compliance_tracker": true, "club_notices": false,
    "attrition_radar": true, "referee_program": false}'::jsonb
$$;

alter table public.practices
  add column lead_user_id uuid references public.profiles(id) on delete set null;
comment on column public.practices.lead_user_id is 'The coach or admin leading this practice.';
create index practices_lead_user_id_idx on public.practices (lead_user_id);

create function public.practice_lead_is_staff() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles
                 where id = new.lead_user_id and role in ('coach', 'admin') and closed_at is null) then
    raise exception 'Pick a coach or an admin to lead the practice.';
  end if;
  return new;
end;
$$;
create trigger practice_lead_is_staff before insert or update of lead_user_id on public.practices
  for each row when (new.lead_user_id is not null) execute function public.practice_lead_is_staff();

alter table public.venues add column deck_notes text not null default '',
  add constraint venues_deck_notes_check check (char_length(deck_notes) <= 300);
comment on column public.venues.deck_notes is 'What players should know at this pool, shown once they have a spot.';

create table public.monthly_focus (
  month date primary key check (extract(day from month) = 1),
  focus text not null check (char_length(btrim(focus)) between 1 and 200)
);
comment on table public.monthly_focus is 'What the club is working on each month, shown to players with a spot.';
alter table public.monthly_focus enable row level security;
revoke all on public.monthly_focus from public, anon, authenticated;
grant select on public.monthly_focus to authenticated;
grant all on public.monthly_focus to service_role;
create policy monthly_focus_read on public.monthly_focus for select to authenticated using (true);

create function public.coach_set_monthly_focus(p_month date, p_focus text) returns void
language plpgsql security definer set search_path = '' as $$
declare first date := date_trunc('month', p_month)::date; words text := btrim(coalesce(p_focus, ''));
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if first is null then raise exception 'Pick a month.'; end if;
  if char_length(words) > 200 then raise exception 'Keep the focus to 200 characters.'; end if;
  if words = '' then
    delete from public.monthly_focus where month = first;
  else
    insert into public.monthly_focus (month, focus) values (first, words)
      on conflict (month) do update set focus = excluded.focus;
  end if;
  perform public.log_action(auth.uid(), 'monthly_focus', null, null,
    case when words = '' then 'Cleared the focus for ' else 'Set the focus for ' end || to_char(first, 'FMMonth YYYY'));
end;
$$;
revoke all on function public.coach_set_monthly_focus(date, text) from public, anon;
grant execute on function public.coach_set_monthly_focus(date, text) to authenticated;

-- The lead's short name (as on the roster), the pool's notes and the month's focus. Pools match by name, because a
-- practice keeps the pool's name and not a link to it.
create function public.practice_deck_info(p_practices uuid[])
returns table (practice_id uuid, lead_name text, deck_notes text, focus text)
language sql stable security definer set search_path = '' as $$
  select p.id,
    (select nullif(btrim(f.first_name || case when f.last_name <> '' then ' ' || left(f.last_name, 1) || '.'
       else '' end), '')
     from public.profiles f where f.id = p.lead_user_id and f.closed_at is null and f.role in ('coach', 'admin')),
    (select nullif(btrim(v.deck_notes), '') from public.venues v
     where lower(btrim(v.name)) = lower(btrim(p.title)) order by v.sort, v.id limit 1),
    (select m.focus from public.monthly_focus m
     where p.kind = 'practice' and m.month = date_trunc('month', p.starts_at at time zone 'America/Los_Angeles')::date)
  from public.practices p where p.id = any (p_practices)
$$;
revoke all on function public.practice_deck_info(uuid[]) from public, anon;
grant execute on function public.practice_deck_info(uuid[]) to authenticated;

drop function public.practice_card_summaries(uuid[]);
create function public.practice_card_summaries(p_practices uuid[])
returns table (practice_id uuid, field_taken bigint, goalie_taken bigint, field_waitlist bigint,
  goalie_waitlist bigint, preview jsonb, my_waitlist_place bigint, lead_name text, deck_notes text, focus text)
language sql stable set search_path = '' as $$
  with listed as materialized (
    select r.* from public.practice_roster r where r.practice_id=any(p_practices)
  ), ordered as (
    select r.practice_id,r.user_id,r.display_name,
      row_number() over (partition by r.practice_id order by r.role,r.created_at,r.user_id,r.display_name) as position
    from listed r where r.status <> 'waitlist'
  ), previews as (
    select o.practice_id, jsonb_agg(jsonb_build_object('user_id',o.user_id,'display_name',o.display_name)
      order by o.position) as people
    from ordered o where o.position <= 3 group by o.practice_id
  ), my_place as (
    select r.practice_id, r.place from listed r where r.status='waitlist' and r.user_id=auth.uid()
  )
  select c.practice_id,c.field_taken,c.goalie_taken,c.field_waitlist,c.goalie_waitlist,
    coalesce(p.people,'[]'::jsonb),w.place,d.lead_name,d.deck_notes,d.focus
  from public.practice_signup_counts c
  left join previews p on p.practice_id=c.practice_id
  left join my_place w on w.practice_id=c.practice_id
  left join public.practice_deck_info(p_practices) d on d.practice_id=c.practice_id
  where c.practice_id=any(p_practices)
  order by c.practice_id;
$$;
revoke all on function public.practice_card_summaries(uuid[]) from public, anon;
grant execute on function public.practice_card_summaries(uuid[]) to authenticated, service_role;

-- Players worth a message (Bylaws 7.8). Regulars came at least 8 times in the 8 weeks up to their last practice and
-- have been away for 30 to 60 days. Newcomers came once, 7 to 60 days ago. Anyone with a spot coming up, on a break or
-- a pause, or blocked from signing up is left out. TeamUp's history counts as far as it has been imported.
create function public.coach_checkin_radar()
returns table (user_id uuid, name text, reason text, last_on date, times integer)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  if not public.feature_enabled('attrition_radar') then
    raise exception 'Check-in radar is off. An admin can turn it on in Coach tools, Setup, Features.';
  end if;
  return query
  with came as (
    select substr(who, 3)::uuid as person, s.starts_at
    from public.attendance_sessions('2000-01-01') s cross join lateral unnest(s.people) who
    where s.kind <> 'event' and who like 'u:%'
  ), latest as (
    select person, max(starts_at) as last_at from came group by person
  ), seen as (
    select l.person, l.last_at, count(*)::int as total,
      count(*) filter (where c.starts_at > l.last_at - interval '56 days')::int as lately
    from latest l join came c using (person) group by l.person, l.last_at
  ), found as (
    select x.person, x.last_at, x.lately, case
      when x.lately >= 8 and x.last_at between now() - interval '60 days' and now() - interval '30 days' then 'regular'
      when x.total = 1 and x.last_at between now() - interval '60 days' and now() - interval '7 days' then 'newcomer'
      end as reason
    from seen x
  )
  select f.person, public.person_name(f.person), f.reason, (f.last_at at time zone 'America/Los_Angeles')::date,
    f.lately
  from found f join public.profiles p on p.id = f.person
  where f.reason is not null and p.closed_at is null and p.member_status = 'active'
    and not public.paused_on(f.person, now())
    and coalesce((select t.can_sign_up from public.tier_of(f.person, now()) t), true)
    and not exists (select 1 from public.signups s join public.practices n on n.id = s.practice_id
                    where s.user_id = f.person and s.status in ('pending', 'confirmed', 'waitlist')
                      and n.ends_at > now() and not n.cancelled)
  order by f.reason desc, f.last_at desc, 2;
end;
$$;
revoke all on function public.coach_checkin_radar() from public, anon;
grant execute on function public.coach_checkin_radar() to authenticated;

-- Referee levels, so a coach can pair someone learning with a mentor at practice.
create table public.referees (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  level text not null check (level in ('trainee', 'mentor'))
);
comment on table public.referees is 'Members learning to referee, and those who can mentor them.';
alter table public.referees enable row level security;
revoke all on public.referees from public, anon, authenticated;
grant all on public.referees to service_role;

create function public.staff_referees(p_practice uuid) returns table (user_id uuid, level text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  if not public.feature_enabled('referee_program') then
    raise exception 'Referee levels are off. An admin can turn them on in Coach tools, Setup, Features.';
  end if;
  return query select r.user_id, r.level from public.referees r
    where exists (select 1 from public.signups s
                  where s.practice_id = p_practice and s.user_id = r.user_id and s.status = 'confirmed');
end;
$$;
revoke all on function public.staff_referees(uuid) from public, anon;
grant execute on function public.staff_referees(uuid) to authenticated;

create function public.staff_set_referee(p_user uuid, p_level text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  if not public.feature_enabled('referee_program') then
    raise exception 'Referee levels are off. An admin can turn them on in Coach tools, Setup, Features.';
  end if;
  if p_level is not null and p_level not in ('trainee', 'mentor') then raise exception 'Pick a referee level.'; end if;
  if not exists (select 1 from public.profiles where id = p_user and closed_at is null) then
    raise exception 'That account is closed.';
  end if;
  if p_level is null then
    delete from public.referees where user_id = p_user;
  else
    insert into public.referees (user_id, level) values (p_user, p_level)
      on conflict (user_id) do update set level = excluded.level;
  end if;
  perform public.log_action(auth.uid(), 'referee', p_user, null, case p_level
    when 'trainee' then 'Marked ' || public.person_name(p_user) || ' as learning to referee'
    when 'mentor' then 'Marked ' || public.person_name(p_user) || ' as a mentor referee'
    else 'Cleared ' || public.person_name(p_user) || '''s referee level' end);
end;
$$;
revoke all on function public.staff_set_referee(uuid, text) from public, anon;
grant execute on function public.staff_set_referee(uuid, text) to authenticated;

create function public.forget_closed_referee() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.referees where user_id = new.id;
  update public.practices set lead_user_id = null where lead_user_id = new.id and ends_at > now();
  return new;
end;
$$;
create trigger forget_closed_referee after update of closed_at on public.profiles
  for each row when (new.closed_at is not null) execute function public.forget_closed_referee();

create or replace function public.my_club_records() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x.record order by x.title), '[]'::jsonb) from (
    select i.title, jsonb_build_object('record', i.title, 'expires_on', i.due_on, 'note', i.note) as record
    from public.compliance_items() i where i.person_id = auth.uid()
    union all
    select 'Referee level', jsonb_build_object('record', 'Referee level', 'expires_on', null, 'note',
      case r.level when 'mentor' then 'Mentor' else 'Learning' end)
    from public.referees r where r.user_id = auth.uid()) x
$$;
