-- Whoever checks people in sees everyone who signed up in TeamUp, also those without an account here (issue 468).
alter table teamup.attendances
  add column here_at timestamptz,
  add column here_by uuid references public.profiles(id) on delete set null;
create index attendances_here_by_idx on teamup.attendances (here_by) where here_by is not null;
comment on column teamup.attendances.here_at is
  'When someone here checked them in. Only for a person with no spot in the app, who can''t be checked in on one.';

-- The people TeamUp has at a practice who don't have a spot here, one row each. Someone with an
-- account goes by their name here. The other details are the ones TeamUp's
-- uploaded reports gave, which is what the same helpers see for everyone else on the list.
create function public.staff_teamup_roster(p_practice uuid) returns table(
  attendance bigint, name text, role text, here_at timestamptz, has_account boolean, phone text, emergency_name text,
  emergency_relationship text, emergency_phone text, staff_note text
) language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return query
    select distinct on (a.email) a.id,
      coalesce(nullif(btrim(pf.first_name || ' ' || pf.last_name), ''), nullif(btrim(c.name), ''),
        nullif(btrim(a.customer_name), ''), 'Someone from TeamUp'), a.role, a.here_at,
      c.linked_user is not null, c.phone, c.emergency_name, c.emergency_relationship, c.emergency_phone,
      'From TeamUp: ' || nullif(btrim(c.notes), '')
    from teamup.attendances a left join teamup.customers c on c.email = a.email
      left join public.profiles pf on pf.id = c.linked_user
    where a.practice_id = p_practice and a.status in ('registered', 'attended', 'no show')
      and not exists (select 1 from public.signups s where s.practice_id = a.practice_id and s.user_id = c.linked_user
        and s.status in ('pending', 'confirmed'))
    order by a.email, a.here_at nulls last, a.id;
end;
$$;

create function public.staff_check_in_teamup(p_attendance bigint, p_here boolean) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare a teamup.attendances; pr public.practices;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  if p_here is null then raise exception 'Choose here or not here.'; end if;
  select * into a from teamup.attendances where id = p_attendance for update;
  if not found or a.practice_id is null or a.status not in ('registered', 'attended', 'no show') then
    raise exception 'They are not on TeamUp''s list anymore. Reload the page.';
  end if;
  if exists (select 1 from public.signups s join teamup.customers c on c.linked_user = s.user_id and c.email = a.email
      where s.practice_id = a.practice_id and s.status in ('pending', 'confirmed')) then
    raise exception 'They have a spot here now. Reload the page to check them in.';
  end if;
  select * into pr from public.practices where id = a.practice_id;
  if pr.cancelled then raise exception 'This was canceled.'; end if;
  if now() < public.checkin_opens(pr.starts_at) then
    raise exception 'Check-in opens 30 minutes before the start.';
  end if;
  if now() > public.checkin_closes(pr.ends_at) then raise exception 'Check-in closed a day after this ended.'; end if;
  update teamup.attendances set here_at = case when p_here then coalesce(here_at, now()) end,
      here_by = case when p_here then coalesce(here_by, (select auth.uid())) end
    where id = a.id returning * into a;
  return a.here_at;
end;
$$;
revoke all on function public.staff_teamup_roster(uuid), public.staff_check_in_teamup(bigint, boolean)
  from public, anon;
grant execute on function public.staff_teamup_roster(uuid), public.staff_check_in_teamup(bigint, boolean)
  to authenticated, service_role;

create or replace function pg_temp.edit(p_function regprocedure, p_old text, p_new text) returns void
language plpgsql as $$
declare source text := pg_get_functiondef(p_function);
begin
  if (length(source) - length(replace(source, p_old, ''))) <> length(p_old) then
    raise exception 'Expected this once in %: %', p_function, p_old;
  end if;
  execute replace(source, p_old, p_new);
end;
$$;
do $do$
begin
  -- Practice signups in TeamUp (20270107260000) had gaps. A spot someone was still paying for, or waiting for, isn't
  -- confirmed here afterward: the card already sends them to TeamUp. Money owed for a confirmed spot still works.
  perform pg_temp.edit('public.use_account_credit(uuid)',
    E'  if exists (select 1 from public.booking_checkout_reservations\n',
    E'  if s.status = ''pending'' and public.teamup_url_for(s.user_id) is not null then\n'
      || E'    return jsonb_build_object(''paid'', false, ''amount_cents'', s.amount_cents,\n'
      || E'      ''credit_cents'', s.credit_cents, ''used'', 0,\n'
      || E'      ''problem'', public.teamup_signup_message(s.user_id));\n'
      || E'  end if;\n'
      || E'  if exists (select 1 from public.booking_checkout_reservations\n');
  perform pg_temp.edit('public.membership_activated(uuid)',
    E'si.hold_expires_at > now()\n', E'si.hold_expires_at > now()\n      and public.teamup_url_for(p_user) is null\n');
  perform pg_temp.edit('public.coach_mark_paid(uuid)',
    E'    if pr.cancelled then raise exception ''This has been canceled.''; end if;\n',
    E'    if pr.cancelled then raise exception ''This has been canceled.''; end if;\n'
      || E'    if public.teamup_url_for(s.user_id) is not null then\n'
      || E'      raise exception ''Practice signups are in TeamUp right now, so add them there.'';\n    end if;\n');
  -- TeamUp would still hold the other role.
  perform pg_temp.edit('public.switch_role(uuid)',
    E'  select * into pr from public.practices where id = s.practice_id for update;\n',
    E'  if public.teamup_cancel_url(s.id) is not null then\n'
      || E'    raise exception ''You signed up for this in TeamUp, so change it there: %'',\n'
      || E'      public.teamup_cancel_url(s.id);\n  end if;\n'
      || E'  select * into pr from public.practices where id = s.practice_id for update;\n');
  -- Someone who signs up here again is next for spots that opened while they couldn't take one. The practices come
  -- first, as when closing an account, so neither holds the profile while it waits for the other.
  perform pg_temp.edit('public.coach_set_teamup_exception(uuid, boolean)', E'\nbegin\n',
    E'\ndeclare places uuid[];\nbegin\n');
  perform pg_temp.edit('public.coach_set_teamup_exception(uuid, boolean)',
    E'  if p_here then\n    perform 1 from public.profiles',
    E'  if p_here then\n'
      || E'    places := array(select p.id from public.practices p where not p.cancelled and p.starts_at > now()\n'
      || E'      and p.id in (select s.practice_id from public.signups s where s.user_id = p_user\n'
      || E'        and s.status = ''waitlist'') order by p.id for update);\n'
      || E'    perform public.lock_waitlists(places);\n'
      || E'    perform 1 from public.profiles');
  perform pg_temp.edit('public.coach_set_teamup_exception(uuid, boolean)',
    E'else ''Signs up where everyone else does'' end);\n',
    E'else ''Signs up where everyone else does'' end);\n'
      || E'    if p_here then perform public.promote_waitlist(w) from unnest(places) w; end if;\n');
end;
$do$;
