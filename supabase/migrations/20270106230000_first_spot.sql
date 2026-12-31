-- A new player can hold a spot at their first practice with a name, a phone number and an emergency contact. Everything
-- else can wait, but not past the pool deck: until it's done, nobody can check them in (James, Dec 30).
alter table public.profiles add column first_spot_at timestamptz;
comment on column public.profiles.first_spot_at is
  'When they gave the short details that hold a first spot. Until the rest is done, they can''t be checked in.';

-- Someone who hasn't been to a practice yet, here or in TeamUp. Staff, anyone marked as not new, and members brought
-- over from TeamUp don't count as new.
create function public.new_to_practice(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = p_user and p.closed_at is null and p.role = 'player'
      and p.new_player is distinct from false)
    and not exists (select 1 from public.memberships m where m.user_id = p_user and m.source = 'teamup')
    and public.first_practice_at(p_user) is null
$$;
revoke all on function public.new_to_practice(uuid) from public, anon, authenticated;

-- What a player still has to do before they get in the water on that day. Empty for anyone who isn't new.
create function public.water_needs(p_user uuid, p_day date) returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare f public.profiles; missing text[]; is_new boolean; swam boolean;
begin
  select * into f from public.profiles where id = p_user;
  if f.id is null or f.role <> 'player' then return '{}'; end if;
  is_new := public.new_to_practice(p_user);
  if not is_new and f.first_spot_at is null then return '{}'; end if;
  -- A held spot can count as a practice before anyone checked them in, so the membership date is asked until they are.
  swam := not is_new and exists (select 1 from public.signups s where s.user_id = p_user and s.checked_in_at is not null);
  missing := public.profile_missing(p_user);
  return array_remove(array[
    case when public.is_under_18(p_user) then 'age' end,
    case when exists (select 1 from public.current_agreements a where a.kind = 'code_of_conduct'
        and not public.agreement_done(p_user, a.kind)) then 'code_of_conduct' end,
    case when exists (select 1 from public.current_agreements a where a.kind = 'usa_water_polo'
        and not public.agreement_done(p_user, a.kind)) then 'usa_water_polo' end,
    case when exists (select 1 from unnest(missing) m where m like 'USA Water Polo%')
        or not swam and f.usaw_expires < p_day then 'membership' end,
    case when f.profile_confirmed_at is null
        or exists (select 1 from unnest(missing) m where m not like 'USA Water Polo%') then 'details' end
  ], null);
end;
$$;
revoke all on function public.water_needs(uuid, date) from public, anon, authenticated;

create function public.agreement_done(p_user uuid, p_kind text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.current_agreements a
    join public.agreements b on b.kind = a.kind and b.version between a.counts_from and a.version
    join public.agreement_acceptances x on x.agreement_id = b.id and x.user_id = p_user
    where a.kind = p_kind)
$$;
revoke all on function public.agreement_done(uuid, text) from public, anon, authenticated;

create function public.water_needs_text(p_needs text[], p_your text) returns text
language sql immutable set search_path = '' as $$
  with named as (
    select n.i, case n.need when 'age' then 'to be 18 or older' when 'code_of_conduct' then 'the code of conduct'
      when 'usa_water_polo' then 'the USA Water Polo agreement'
      when 'membership' then 'a USA Water Polo membership or free trial' else p_your || ' details' end as name,
      cardinality(p_needs) as total
    from unnest(p_needs) with ordinality n(need, i)
  )
  select string_agg(case when i = 1 then '' when i = total then ' and ' else ', ' end || name, '' order by i)
  from named
$$;
revoke all on function public.water_needs_text(text[], text) from public, anon, authenticated;

create function public.practice_day(p_at timestamptz) returns date
language sql stable set search_path = '' as $$ select (p_at at time zone 'America/Los_Angeles')::date $$;
revoke all on function public.practice_day(timestamptz) from public, anon, authenticated;

-- What the signed-in player still has to do, for their next practice or for today.
create function public.my_water_needs() returns text[]
language sql stable security definer set search_path = '' as $$
  select public.water_needs(auth.uid(), public.practice_day(coalesce((select min(n.starts_at)
    from public.signups s join public.practices n on n.id = s.practice_id
    where s.user_id = auth.uid() and s.status in ('pending', 'confirmed', 'waitlist') and not n.cancelled
      and n.kind <> 'event' and n.ends_at > now()), now())))
$$;
revoke all on function public.my_water_needs() from public, anon;
grant execute on function public.my_water_needs() to authenticated;

-- What a first spot needs: enough to know who is coming and who to call for them.
create function public.first_spot_missing(p_user uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  select array(select m from unnest(public.profile_missing(p_user)) with ordinality x(m, i)
    where m in ('first name', 'last name', 'phone number', 'emergency contact name', 'emergency contact phone number')
    order by i)
$$;
revoke all on function public.first_spot_missing(uuid) from public, anon, authenticated;

create function public.save_first_spot(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); k text; missing text[];
begin
  if me is null then raise exception 'Sign in first.'; end if;
  for k in select jsonb_object_keys(coalesce(p, '{}'::jsonb)) loop
    if k not in ('first_name', 'last_name', 'phone', 'emergency_name', 'emergency_phone') then
      raise exception 'Unknown profile field: %', k;
    end if;
  end loop;
  if not public.new_to_practice(me) then raise exception 'Change your details on your Account page.'; end if;
  update public.profiles set
    first_name = btrim(coalesce(p ->> 'first_name', first_name)),
    last_name = btrim(coalesce(p ->> 'last_name', last_name)),
    phone = nullif(btrim(coalesce(p ->> 'phone', phone)), ''),
    emergency_name = nullif(btrim(coalesce(p ->> 'emergency_name', emergency_name)), ''),
    emergency_phone = nullif(btrim(coalesce(p ->> 'emergency_phone', emergency_phone)), ''),
    first_spot_at = coalesce(first_spot_at, now())
  where id = me;
  missing := public.first_spot_missing(me);
  if cardinality(missing) > 0 then raise exception 'Please fill in: %.', array_to_string(missing, ', '); end if;
end;
$$;
revoke all on function public.save_first_spot(jsonb) from public, anon;
grant execute on function public.save_first_spot(jsonb) to authenticated;

-- A first spot is one practice that hasn't started, with no other booking coming up.
create function public.can_hold_first_spot(p_user uuid, p_practice uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.practices n where n.id = p_practice and n.kind = 'practice'
      and n.starts_at > now())
    and not public.is_under_18(p_user)
    and not exists (select 1 from public.signups s join public.practices n on n.id = s.practice_id
      where s.user_id = p_user and s.practice_id <> p_practice and s.status in ('pending', 'confirmed', 'waitlist')
        and not n.cancelled and n.kind <> 'event' and n.ends_at > now())
    and public.new_to_practice(p_user)
$$;
revoke all on function public.can_hold_first_spot(uuid, uuid) from public, anon, authenticated;

-- Existing functions, changed in place so everything else in them stays as it is.
create function pg_temp.change(p_function regprocedure, p_old text, p_new text) returns void
language plpgsql as $$
declare source text := pg_get_functiondef(p_function);
begin
  if length(source) - length(replace(source, p_old, '')) <> length(p_old) then
    raise exception '% has changed: % was not found once.', p_function, p_old;
  end if;
  execute replace(source, p_old, p_new);
end;
$$;

select pg_temp.change('public.join_problem(uuid,uuid)', $a$  missing := public.missing_agreement(p_user);
$a$, $b$  if (public.missing_agreement(p_user) is not null or public.profile_problem(p_user) is not null)
      and public.can_hold_first_spot(p_user, p_practice) then
    if cardinality(public.first_spot_missing(p_user)) = 0
        and exists (select 1 from public.profiles f where f.id = p_user and f.first_spot_at is not null) then
      return null;
    end if;
    return 'Add your name, phone number and an emergency contact to hold your first spot.';
  end if;
  missing := public.missing_agreement(p_user);
$b$);

select pg_temp.change('public.self_check_in(uuid,text)', 'c text;', 'c text; needs text[];');
select pg_temp.change('public.self_check_in(uuid,text)', $a$  select code into c from public.checkin_codes$a$,
  $b$  needs := public.water_needs(auth.uid(), public.practice_day(pr.starts_at));
  if cardinality(needs) > 0 then
    raise exception 'Before you get in the water, finish on your Account page: %.',
      public.water_needs_text(needs, 'your');
  end if;
  select code into c from public.checkin_codes$b$);

-- Coaches see the same stop. After the practice is over, they can still record who came.
create function public.refuse_unready(p_user uuid, p_practice uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
declare n public.practices; needs text[];
begin
  select * into n from public.practices where id = p_practice;
  if n.kind = 'event' or n.ends_at <= now() then return; end if;
  needs := public.water_needs(p_user, public.practice_day(n.starts_at));
  if cardinality(needs) > 0 then
    raise exception '% can''t get in the water yet. Still needed: %. They can finish on their phone, on their Account page.',
      public.person_name(p_user), public.water_needs_text(needs, 'their');
  end if;
end;
$$;
revoke all on function public.refuse_unready(uuid, uuid) from public, anon, authenticated;

select pg_temp.change('public.staff_check_in(uuid,boolean)', $a$  if p_here then
$a$, $b$  if p_here and s.checked_in_at is null then perform public.refuse_unready(s.user_id, s.practice_id); end if;
  if p_here then
$b$);
select pg_temp.change('public.coach_add_player(uuid,uuid,text,text)',
  $a$raise exception 'No account for that player.'; end if;
$a$, $b$raise exception 'No account for that player.'; end if;
  perform public.refuse_unready(p_user, p_practice);
$b$);

-- The check-in list says what each new player still needs. A new column means making the function again.
do $do$
declare source text := pg_get_functiondef('public.staff_roster(uuid[])'::regprocedure); changed text;
begin
  changed := replace(replace(source, 'emergency_note text)', 'emergency_note text, still_needs text[])'),
    'pf.emergency_note' || chr(10), 'pf.emergency_note,' || chr(10)
    || '    case when pr.kind <> ''event'' and pr.ends_at > now()' || chr(10)
    || '      then public.water_needs(s.user_id, public.practice_day(pr.starts_at)) end' || chr(10));
  if strpos(changed, 'still_needs text[])') = 0 or strpos(changed, 'water_needs(') = 0 then
    raise exception 'The roster was not found.';
  end if;
  drop function public.staff_roster(uuid[]);
  execute changed;
end;
$do$;
revoke all on function public.staff_roster(uuid[]) from public, anon;
grant execute on function public.staff_roster(uuid[]) to authenticated;

select pg_temp.change('public.queue_first_practice_messages()', $a$      || 'Who to look for: '$a$,
  $b$      || coalesce('Before you get in the water, please finish: ' || public.water_needs_text(
           nullif(public.water_needs(r.user_id, public.practice_day(r.starts_at)), '{}'), 'your')
           || '. The coach can''t check you in until it''s done. Finish here: ' || url || '/#account' || br, '')
      || 'Who to look for: '$b$);
select pg_temp.change('public.queue_first_practice_messages()',
  $a$coalesce(public.dropin_exempt(s.user_id), '') not in ('staff', 'lifted')
      and not exists (select 1 from public.memberships m where m.user_id = s.user_id and m.source = 'teamup')
      and public.first_practice_at(s.user_id) is null$a$, 'public.new_to_practice(s.user_id)');
drop function pg_temp.change(regprocedure, text, text);
