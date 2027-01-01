-- A setting that sends practice signups to TeamUp (James, Dec 31). It starts off, and only an admin turns it on in Club
-- tools, Setup. While it is on, nobody can take, claim or pay for a new spot at a practice here, join a waitlist, be
-- added by staff, or buy a membership or a bootcamp pack. Every message says where to sign up instead.
-- Spots people already have stay as they are: they can still cancel, get their refund and be checked in, and money owed
-- can still be paid. A spot that came from TeamUp is canceled there. Waitlists stop moving. Tournaments and everything
-- else work as before. An admin can name players who sign up and pay here anyway, to try it with a small group.
alter table public.settings
  add column teamup_signups_at timestamptz,
  add column teamup_signups_by uuid references public.profiles(id) on delete set null,
  add column teamup_url text,
  add constraint settings_teamup_url_check
    check (teamup_url ~ '^https://[^[:space:]]+$' and char_length(teamup_url) <= 300),
  add constraint settings_teamup_signups_need_url check (teamup_signups_at is null or teamup_url is not null);
comment on column public.settings.teamup_signups_at is
  'When practice signups moved to TeamUp; null while people sign up here. Only coach_set_teamup_signups() changes it.';
comment on column public.settings.teamup_url is 'Where people sign up in TeamUp. Kept when the setting is turned off.';
create index settings_teamup_signups_by_idx on public.settings (teamup_signups_by);

create function public.guard_teamup_signups() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.teamup_signups_at, new.teamup_signups_by, new.teamup_url)
       is distinct from (old.teamup_signups_at, old.teamup_signups_by, old.teamup_url)
     and (select auth.uid()) is not null
     and coalesce(current_setting('tsunami.teamup_switch', true), '') <> 'on' then
    raise exception 'Use "Practice signups in TeamUp" in Club tools, Setup.';
  end if;
  return new;
end;
$$;
create trigger settings_guard_teamup_signups before update on public.settings
  for each row execute function public.guard_teamup_signups();

-- Tsunami's own page in TeamUp, so an admin doesn't have to look it up (James, Jan 1). Setup can change it.
update public.settings set teamup_url = 'https://goteamup.com/p/4721647-sf-tsunami-water-polo' where id = 1;

-- Named players who sign up and pay here while everyone else is in TeamUp, so a small group can try it with real
-- practices first. Only an admin changes the list.
create table public.teamup_exceptions (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  added_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index teamup_exceptions_added_by_idx on public.teamup_exceptions (added_by);
comment on table public.teamup_exceptions is
  'Players who sign up and pay in the app while practice signups are in TeamUp. Read and changed only by functions.';
alter table public.teamup_exceptions enable row level security;
revoke all on public.teamup_exceptions from public, anon, authenticated;
grant all on public.teamup_exceptions to service_role;

-- Where this player signs up in TeamUp, or null when they sign up here.
create function public.teamup_url_for(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select st.teamup_url from public.settings st where st.id = 1 and st.teamup_signups_at is not null
    and not exists (select 1 from public.teamup_exceptions e where e.user_id = p_user);
$$;
-- The same for whoever is asking. Signed-out visitors may ask too, because the page they see lists the practices.
create function public.teamup_signup_url() returns text
language sql stable security definer set search_path = '' as $$
  select public.teamup_url_for((select auth.uid()));
$$;
create function public.teamup_signup_message(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select 'Practice signups are in TeamUp right now. Sign up there: ' || public.teamup_url_for(p_user);
$$;
create function public.refuse_if_teamup_signups(p_user uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
declare msg text := public.teamup_signup_message(p_user);
begin
  if msg is not null then raise exception '%', msg; end if;
end;
$$;

-- Where to cancel a spot that came from TeamUp, or null when it is canceled here. Canceled only here, TeamUp would
-- still hold it. This doesn't depend on who the player is: TeamUp has the spot either way.
create function public.teamup_cancel_url(p_signup uuid) returns text
language sql stable security definer set search_path = '' as $$
  select st.teamup_url from public.settings st join public.signups s on s.id = p_signup and s.from_teamup
  where st.id = 1 and st.teamup_signups_at is not null;
$$;

-- Why a Checkout can't open while practices are in TeamUp. Null for a tournament, and for money someone already owes.
create function public.teamup_checkout_problem(p_kind text, p_user uuid, p_booking uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when p_kind = 'tournament' then null
    when p_kind = 'practice' and exists (select 1 from public.signups s where s.id = p_booking
      and s.status = 'confirmed') then null
    when p_kind = 'practice' then public.teamup_signup_message(p_user)
    else 'Memberships and packs are sold in TeamUp right now: ' || public.teamup_url_for(p_user)
  end;
$$;
create function public.refuse_teamup_checkout(p_kind text, p_user uuid, p_booking uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
declare msg text := public.teamup_checkout_problem(p_kind, p_user, p_booking);
begin
  if msg is not null then raise exception '%', msg; end if;
end;
$$;
revoke all on function public.guard_teamup_signups(), public.teamup_url_for(uuid), public.teamup_signup_url(),
  public.teamup_signup_message(uuid), public.refuse_if_teamup_signups(uuid), public.teamup_cancel_url(uuid),
  public.teamup_checkout_problem(text, uuid, uuid),
  public.refuse_teamup_checkout(text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.teamup_signup_url() to anon, authenticated, service_role;
grant execute on function public.guard_teamup_signups(), public.teamup_url_for(uuid),
  public.teamup_signup_message(uuid), public.refuse_if_teamup_signups(uuid), public.teamup_cancel_url(uuid),
  public.teamup_checkout_problem(text, uuid, uuid),
  public.refuse_teamup_checkout(text, uuid, uuid) to service_role;

-- What Setup shows: who still has a spot or is waiting for one here, and who signs up here anyway.
create function public.coach_teamup_signups() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return (select jsonb_build_object(
      'spots', count(*) filter (where s.status = 'confirmed'),
      'waiting', count(*) filter (where s.status = 'waitlist'),
      'practices', count(distinct s.practice_id))
    from public.signups s join public.practices p on p.id = s.practice_id
    where not p.cancelled and p.ends_at > now() and not s.from_teamup and s.status in ('confirmed', 'waitlist'))
    || jsonb_build_object('here', coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'name', btrim(f.first_name || ' ' || f.last_name))
        order by f.first_name, f.last_name, f.id)
      from public.teamup_exceptions e join public.profiles f on f.id = e.user_id), '[]'::jsonb));
end;
$$;

-- Let one player sign up and pay here while practices are in TeamUp, or stop that.
create function public.coach_set_teamup_exception(p_user uuid, p_here boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_here is null then raise exception 'Choose on or off.'; end if;
  if p_here then
    perform 1 from public.profiles where id = p_user and closed_at is null for key share;
    if not found then raise exception 'No account for that player.'; end if;
    insert into public.teamup_exceptions (user_id, added_by) values (p_user, (select auth.uid()))
      on conflict do nothing;
  else
    delete from public.teamup_exceptions where user_id = p_user;
  end if;
  if found then
    perform public.log_action((select auth.uid()), 'teamup_signups', p_user, null,
      case when p_here then 'Signs up here while practices are in TeamUp' else 'Signs up where everyone else does' end);
  end if;
end;
$$;

create function public.coach_set_teamup_signups(p_on boolean, p_url text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare st public.settings; url text := nullif(btrim(coalesce(p_url, '')), ''); practice uuid;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select * into st from public.settings where id = 1 for update;
  if p_on is null then raise exception 'Choose on or off.'; end if;
  if not p_on and st.teamup_signups_at is null then
    raise exception 'People already sign up for practices here.';
  end if;
  if p_on and url is null then raise exception 'Add the TeamUp address people sign up at.'; end if;
  if p_on and (url !~ '^https://[^[:space:]]+$' or char_length(url) > 300) then
    raise exception 'Copy the whole TeamUp address. It starts with https://.';
  end if;
  perform set_config('tsunami.teamup_switch', 'on', true);
  if p_on then
    update public.settings set teamup_signups_at = coalesce(st.teamup_signups_at, now()), teamup_url = url,
      teamup_signups_by = (select auth.uid()) where id = 1;
  else
    update public.settings set teamup_signups_at = null, teamup_signups_by = null where id = 1;
  end if;
  perform set_config('tsunami.teamup_switch', '', true);
  perform public.log_action((select auth.uid()), 'teamup_signups', null, null,
    case when not p_on then 'Practice signups are back in the app'
      when st.teamup_signups_at is null then 'Practice signups moved to TeamUp: ' || url
      else 'Changed the TeamUp address: ' || url end);
  if not p_on then
    -- Spots that opened meanwhile go to whoever is still waiting.
    for practice in
      select p.id from public.practices p where not p.cancelled and p.starts_at > now()
        and exists (select 1 from public.signups w where w.practice_id = p.id and w.status = 'waitlist')
      order by p.id
    loop
      perform public.promote_waitlist(practice);
    end loop;
  end if;
  return jsonb_build_object('on', p_on);
end;
$$;
revoke all on function public.coach_teamup_signups(), public.coach_set_teamup_exception(uuid, boolean),
  public.coach_set_teamup_signups(boolean, text) from public, anon;
grant execute on function public.coach_teamup_signups(), public.coach_set_teamup_exception(uuid, boolean),
  public.coach_set_teamup_signups(boolean, text)
  to authenticated, service_role;

create or replace function public.pack_problem(p_user uuid) returns text
language sql stable security definer set search_path = 'public' as $$
  select case when public.is_under_18(p_user) then public.under_18_message()
              when public.teamup_url_for(p_user) is not null then public.teamup_checkout_problem('pack', p_user, null)
              when not (select pack_on_sale from public.settings) then 'The bootcamp pack is not on sale right now.'
              when not public.bootcamp_scheduled() then 'The bootcamp pack goes on sale when a bootcamp is scheduled.'
              else public.pack_owned(p_user) end;
$$;

-- The rest gain a line or two each. Each stops here if the text it looks for has changed.
create function pg_temp.edit(p_function regprocedure, p_old text, p_new text) returns void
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
declare
  paused constant text := E'  perform public.refuse_if_bookings_paused();\n';
  moved constant text := paused || E'  perform public.refuse_if_teamup_signups(auth.uid());\n';
begin
  perform pg_temp.edit('public.claim_spot(uuid, text)', paused, moved);
  perform pg_temp.edit('public.claim_held_spot(uuid)', paused, moved);
  perform pg_temp.edit('public.claim_open_spot(uuid)', paused, moved);
  perform pg_temp.edit('public.start_pack_purchase(uuid)', paused,
    paused || E'  perform public.refuse_teamup_checkout(''pack'', p_user, null);\n');
  perform pg_temp.edit('public.reserve_booking_checkout(text, uuid, jsonb, text, uuid)',
    E'  if p_kind = ''pack'' and owner_id is not null then',
    E'  perform public.refuse_teamup_checkout(p_kind, owner_id, p_booking);\n'
      || E'  if p_kind = ''pack'' and owner_id is not null then');
  perform pg_temp.edit('public.reserve_recurring_checkout(uuid, uuid, jsonb, jsonb, uuid)', paused,
    paused || E'  perform public.refuse_teamup_checkout(''membership'', p_user, null);\n');
  -- What the card says, and why it can't be tapped.
  perform pg_temp.edit('public.join_problem(uuid, uuid)',
    E'  select * into pr from public.practices where id = p_practice;\n',
    E'  if public.teamup_url_for(p_user) is not null then return public.teamup_signup_message(p_user); end if;\n'
      || E'  select * into pr from public.practices where id = p_practice;\n');
  perform pg_temp.edit('public.membership_purchase_terms(uuid, uuid)',
    E'    problem := public.under_18_message();\n',
    E'    problem := public.under_18_message();\n  elsif public.teamup_url_for(p_user) is not null then\n'
      || E'    problem := public.teamup_checkout_problem(''membership'', p_user, null);\n');
  -- Nobody is moved off a waitlist, or told a spot opened, while they couldn't take it. They keep their place.
  perform pg_temp.edit('public.promote_waitlist(uuid)',
    E'not public.owes(user_id)\n            and (open_told_at',
    E'not public.owes(user_id)\n            and public.teamup_url_for(user_id) is null and (open_told_at');
  perform pg_temp.edit('public.promote_waitlist(uuid)',
    E'not public.owes(user_id)\n        order by',
    E'not public.owes(user_id)\n          and public.teamup_url_for(user_id) is null\n        order by');
  -- Someone added here would owe the drop-in price here too. Practices from before the change can still be put right.
  perform pg_temp.edit('public.coach_add_player(uuid, uuid, text, text)',
    E'  if pr.cancelled then raise exception ''This was canceled.''; end if;\n',
    E'  if pr.cancelled then raise exception ''This was canceled.''; end if;\n'
      || E'  if public.teamup_url_for(p_user) is not null\n'
      || E'    and pr.starts_at > (select st1.teamup_signups_at from public.settings st1 where st1.id = 1) then\n'
      || E'    raise exception ''Practice signups are in TeamUp right now, so add them there.'';\n  end if;\n');
  perform pg_temp.edit('public.coach_invite(uuid, text)',
    E'  insert into public.invites',
    E'  if public.teamup_url_for(p.id) is not null then\n'
      || E'    raise exception ''Practice signups are in TeamUp right now, so invite them there.'';\n  end if;\n'
      || E'  insert into public.invites');
  perform pg_temp.edit('public.claim_comeback_practice()',
    E'  perform public.require_feature(''comeback_practice'', ''Free practices'');\n',
    E'  perform public.require_feature(''comeback_practice'', ''Free practices'');\n'
      || E'  perform public.refuse_if_teamup_signups(me);\n');
  -- A new player's invitation sends them to TeamUp.
  perform pg_temp.edit('public.coach_invite_new_player(uuid, uuid)',
    $old$'You can book this practice now. The invitation doesn''t hold a spot, so book soon.' || chr(10) || chr(10)
      || 'Book here: ' || address || '/#practice-' || p_practice || chr(10) || chr(10)$old$,
    $new$coalesce('Sign up for this practice in TeamUp. The invitation doesn''t hold a spot, so sign up soon.'
        || chr(10) || chr(10) || 'Sign up here: ' || public.teamup_url_for(p_user),
      'You can book this practice now. The invitation doesn''t hold a spot, so book soon.' || chr(10) || chr(10)
        || 'Book here: ' || address || '/#practice-' || p_practice) || chr(10) || chr(10)$new$);
  -- A spot that came from TeamUp is canceled there.
  perform pg_temp.edit('public.cancel_signup_db(uuid, uuid, boolean)',
    E'  if s.status = ''cancelled'' then raise exception ''Already canceled.''; end if;\n',
    E'  if s.status = ''cancelled'' then raise exception ''Already canceled.''; end if;\n'
      || E'  if s.user_id = p_actor and not coach and public.teamup_cancel_url(s.id) is not null then\n'
      || E'    raise exception ''You signed up for this in TeamUp, so cancel it there: %'',\n'
      || E'      public.teamup_cancel_url(s.id);\n'
      || E'  end if;\n');
  perform pg_temp.edit('public.queue_first_practice_messages()',
    $old$'Can''t make it? Cancel your spot here: ' || url || '/#practice-' || r.practice, r.practice);$old$,
    $new$'Can''t make it? Cancel your spot here: '
        || coalesce(public.teamup_cancel_url(r.id), url || '/#practice-' || r.practice), r.practice);$new$);
  perform pg_temp.edit('public.queue_practice_reminders()',
    $old$      || case when r.refund_policy <> 'none'$old$,
    $new$      || case when public.teamup_cancel_url(r.id) is not null then 'Cancel it in TeamUp, where you signed up.'
           when r.refund_policy <> 'none'$new$);
  -- Nobody is asked to renew, or to book, here while they do that in TeamUp.
  perform pg_temp.edit('public.queue_membership_reminders()',
    E'      and m.current_period_end is not null and m.reminded_at is null\n',
    E'      and m.current_period_end is not null and m.reminded_at is null\n'
      || E'      and public.teamup_url_for(m.user_id) is null\n');
  perform pg_temp.edit('public.queue_membership_reminders()',
    E'\n      and m.reminded_at is null and m.current_period_end > now()',
    E'\n      and public.teamup_url_for(m.user_id) is null'
      || E'\n      and m.reminded_at is null and m.current_period_end > now()');
  perform pg_temp.edit('public.queue_membership_reminders()',
    E'      and (m.status = ''canceled'' or m.current_period_end <= now())\n',
    E'      and (m.status = ''canceled'' or m.current_period_end <= now())\n'
      || E'      and public.teamup_url_for(m.user_id) is null\n');
  perform pg_temp.edit('public.queue_goalie_calls()',
    E'      where f.closed_at is null and ''goalies'' = any (f.news_about)',
    E'      where f.closed_at is null and public.teamup_url_for(f.id) is null and ''goalies'' = any (f.news_about)');
  -- A host is asked why their new player hasn't been back, which only TeamUp would know.
  perform pg_temp.edit('public.queue_host_questions()',
    E'  if not public.feature_enabled(''waitlist_intake'') then return 0; end if;\n',
    E'  if not public.feature_enabled(''waitlist_intake'') \n'
      || E'    or public.teamup_url_for(null) is not null then return 0; end if;\n');
end;
$do$;
