-- The check-in radar remembers people for a year (it was 60 days), says who has already written to someone, and leaves
-- out anyone who asked not to be contacted. The app sends nothing: a teammate writes the message.
alter table public.profiles add column no_check_ins text
  constraint profiles_no_check_ins_check check (no_check_ins in ('player', 'staff'));
comment on column public.profiles.no_check_ins is
  'Asked not to be contacted when they stop coming. Who saved it: the player, or the staff they told. Empty: fine.';

create table public.player_contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  contacted_by uuid references public.profiles(id) on delete set null,
  contacted_at timestamptz not null default now()
);
comment on table public.player_contacts is
  'When a coach or admin wrote to someone on the check-in radar. Kept for a year.';
create index player_contacts_user_id_idx on public.player_contacts (user_id, contacted_at desc);
create index player_contacts_contacted_by_idx on public.player_contacts (contacted_by);
alter table public.player_contacts enable row level security;
revoke all on public.player_contacts from public, anon, authenticated;
grant all on public.player_contacts to service_role;

create function public.set_my_no_check_ins(p_no boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set no_check_ins = case when p_no then 'player' end
    where id = auth.uid() and closed_at is null;
  if not found then raise exception 'Sign in first.'; end if;
end;
$$;
revoke all on function public.set_my_no_check_ins(boolean) from public, anon;
grant execute on function public.set_my_no_check_ins(boolean) to authenticated;

-- For someone who told a coach. Staff can take back only what staff saved, never the player's own choice.
create function public.staff_set_no_check_ins(p_user uuid, p_no boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  perform public.require_feature('attrition_radar', 'Check-in lists');
  update public.profiles set no_check_ins = case when p_no then 'staff' end
    where id = p_user and closed_at is null and no_check_ins is distinct from 'player'
      and no_check_ins is distinct from case when p_no then 'staff' end;
  if found then
    perform public.log_action(auth.uid(), 'check_in', p_user, null, public.person_name(p_user)
      || case when p_no then ' asked not to be contacted about coming back'
         else ' can be contacted about coming back again' end);
  elsif not p_no and exists (select 1 from public.profiles where id = p_user and no_check_ins = 'player') then
    raise exception 'They chose this themselves, so only they can change it.';
  end if;
end;
$$;
revoke all on function public.staff_set_no_check_ins(uuid, boolean) from public, anon;
grant execute on function public.staff_set_no_check_ins(uuid, boolean) to authenticated;

-- Say you wrote to someone, or take back the latest note that anyone did.
create function public.staff_mark_contacted(p_user uuid, p_contacted boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare pf public.profiles;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  perform public.require_feature('attrition_radar', 'Check-in lists');
  select * into pf from public.profiles where id = p_user and closed_at is null for update;
  if not found then raise exception 'That account is closed.'; end if;
  delete from public.player_contacts where contacted_at < now() - interval '1 year';
  if p_contacted then
    if pf.no_check_ins is not null then raise exception 'They asked not to be contacted.'; end if;
    insert into public.player_contacts (user_id, contacted_by) values (p_user, auth.uid());
  else
    delete from public.player_contacts where id = (select c.id from public.player_contacts c
      where c.user_id = p_user order by c.contacted_at desc, c.id limit 1);
    if not found then return; end if;
  end if;
  perform public.log_action(auth.uid(), 'check_in', p_user, null, case when p_contacted
    then 'Contacted ' || public.person_name(p_user) || ' about coming back'
    else 'Took back the note that someone contacted ' || public.person_name(p_user) end);
end;
$$;
revoke all on function public.staff_mark_contacted(uuid, boolean) from public, anon;
grant execute on function public.staff_mark_contacted(uuid, boolean) to authenticated;

-- The same people as before (20261229120000), for a year instead of 60 days. contacted_on and contacted_by are the
-- latest contact since their last practice. no_contact: they told staff not to be contacted; anyone who chose that
-- themselves isn't listed at all.
drop function public.coach_checkin_radar();
create function public.coach_checkin_radar()
returns table (user_id uuid, name text, reason text, last_on date, times integer, email text, contacted_on date,
  contacted_by text, no_contact boolean)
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
      when x.lately >= 8 and x.last_at between now() - interval '1 year' and now() - interval '30 days' then 'regular'
      when x.total = 1 and x.last_at between now() - interval '1 year' and now() - interval '7 days' then 'newcomer'
      end as reason
    from seen x
  )
  select f.person, public.person_name(f.person), f.reason, (f.last_at at time zone 'America/Los_Angeles')::date,
    f.lately, p.email, (k.contacted_at at time zone 'America/Los_Angeles')::date,
    case when k.contacted_by is not null then public.person_name(k.contacted_by) end, p.no_check_ins is not null
  from found f join public.profiles p on p.id = f.person
  left join lateral (select c.contacted_at, c.contacted_by from public.player_contacts c
    where c.user_id = f.person and c.contacted_at > f.last_at order by c.contacted_at desc, c.id limit 1) k on true
  where f.reason is not null and p.closed_at is null and p.member_status = 'active'
    and p.no_check_ins is distinct from 'player'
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

-- A closed account keeps no choice and no contacts, and its name leaves the ones it made.
create function public.forget_closed_check_ins() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.player_contacts where user_id = new.id;
  update public.player_contacts set contacted_by = null where contacted_by = new.id;
  new.no_check_ins := null;
  return new;
end;
$$;
revoke all on function public.forget_closed_check_ins() from public, anon, authenticated;
create trigger forget_closed_check_ins before update of closed_at on public.profiles
  for each row when (new.closed_at is not null) execute function public.forget_closed_check_ins();
