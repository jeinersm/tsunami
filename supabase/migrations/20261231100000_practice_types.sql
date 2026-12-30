-- What kind of practice it is: Foundations, Skills, Conditioning or Scrimmage, one or more of them. Coaches and admins
-- choose; everyone sees them on the schedule, signed in or not. Only practices have types: Olympic Club, bootcamps and
-- events already say what they are.
alter table public.practices add column types text[] not null default '{}',
  add constraint practices_types_check check (
    types <@ array['foundations', 'skills', 'conditioning', 'scrimmage'] and array_position(types, null) is null
    and (kind = 'practice' or types = '{}'));
comment on column public.practices.types is 'What kind of practice it is. Empty: not said.';

create function public.coach_set_practice_types(p_practice uuid, p_types text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  every constant text[] := array['foundations', 'skills', 'conditioning', 'scrimmage'];
  was text[]; is_kind text; chosen text[];
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if p_types is null or not (p_types <@ every) then raise exception 'Choose from the practice types listed.'; end if;
  select types, kind into was, is_kind from public.practices where id = p_practice for update;
  if not found then raise exception 'Practice not found.'; end if;
  if is_kind <> 'practice' then raise exception 'Only practices have a type.'; end if;
  select coalesce(array_agg(x order by n), '{}') into chosen
    from unnest(every) with ordinality as l(x, n) where x = any (p_types);
  if chosen = was then return; end if;
  update public.practices set types = chosen where id = p_practice;
  perform public.log_action(auth.uid(), 'practice_edited', null, p_practice, 'Set the practice type for '
    || public.session_label(p_practice) || ': ' || coalesce(nullif(array_to_string(chosen, ', '), ''), 'none'));
end;
$$;
revoke execute on function public.coach_set_practice_types(uuid, text[]) from public, anon;
grant execute on function public.coach_set_practice_types(uuid, text[]) to authenticated;

-- The signed-out schedule gains the types. A new column in the answer means dropping it first.
drop function public.public_schedule(int);
create function public.public_schedule(p_days int default 28)
returns table (id uuid, kind text, name text, title text, address text, starts_at timestamptz, ends_at timestamptz,
  opens_at timestamptz, fee_cents int, field_cap int, goalie_cap int, field_taken int, goalie_taken int, waiting int,
  cancelled boolean, types text[])
language sql stable security definer set search_path = public as $$
  select p.id, p.kind, p.name, p.title, p.address, p.starts_at, p.ends_at, p.opens_at, p.fee_cents,
         p.field_cap, p.goalie_cap,
         (select count(*) from public.signups s where s.practice_id = p.id and s.role = 'field'
            and s.status in ('pending', 'confirmed'))::int,
         (select count(*) from public.signups s where s.practice_id = p.id and s.role = 'goalie'
            and s.status in ('pending', 'confirmed'))::int,
         (select count(*) from public.signups s where s.practice_id = p.id and s.status = 'waitlist')::int,
         p.cancelled, p.types
  from public.practices p
  where p.ends_at > now()
    and p.starts_at < now() + make_interval(days => least(greatest(coalesce(p_days, 28), 1), 90))
    and coalesce(p.eligibility, 'everyone') = 'everyone'
  order by p.starts_at, p.id;
$$;
revoke all on function public.public_schedule(int) from public;
grant execute on function public.public_schedule(int) to anon, authenticated;
