-- A setting that sends practice signups to TeamUp (James, Dec 31). It starts off, and only an admin turns it on in Club
-- tools, Setup. While it is on, nobody can take, claim or pay for a new spot at a practice here, join a waitlist, be
-- added by staff, or buy a membership or a bootcamp pack. Every message says where to sign up instead.
-- Spots people already have stay as they are: they can still cancel, get their refund and be checked in, and money owed
-- can still be paid. Waitlists stop moving. Tournaments and everything else work as before.
alter table public.settings
  add column teamup_signups_at timestamptz,
  add column teamup_signups_by uuid references public.profiles(id) on delete set null,
  add column teamup_url text,
  add constraint settings_teamup_url_check check (teamup_url ~ '^https://[^[:space:]]+$' and char_length(teamup_url) <= 300),
  add constraint settings_teamup_signups_need_url check (teamup_signups_at is null or teamup_url is not null);
comment on column public.settings.teamup_signups_at is
  'When practice signups moved to TeamUp; null while people sign up here. Change it only with coach_set_teamup_signups().';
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

-- Where to sign up while practices are in TeamUp, or null. Anyone may ask, because the page people see before they sign
-- in lists the practices too.
create function public.teamup_signup_url() returns text
language sql stable security definer set search_path = '' as $$
  select st.teamup_url from public.settings st where st.id = 1 and st.teamup_signups_at is not null;
$$;
create function public.teamup_signup_message() returns text
language sql stable security definer set search_path = '' as $$
  select 'Practice signups are in TeamUp right now. Sign up there: ' || public.teamup_signup_url();
$$;
create function public.refuse_if_teamup_signups() returns void
language plpgsql stable security definer set search_path = '' as $$
declare msg text := public.teamup_signup_message();
begin
  if msg is not null then raise exception '%', msg; end if;
end;
$$;

-- Why a Checkout can't open while practices are in TeamUp. Null for a tournament, and for money someone already owes.
create function public.teamup_checkout_problem(p_kind text, p_booking uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when public.teamup_signup_url() is null or p_kind = 'tournament' then null
    when p_kind = 'practice' and exists (select 1 from public.signups s where s.id = p_booking
      and s.status = 'confirmed') then null
    when p_kind = 'practice' then public.teamup_signup_message()
    else 'Memberships and packs are sold in TeamUp right now: ' || public.teamup_signup_url()
  end;
$$;
create function public.refuse_teamup_checkout(p_kind text, p_booking uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
declare msg text := public.teamup_checkout_problem(p_kind, p_booking);
begin
  if msg is not null then raise exception '%', msg; end if;
end;
$$;
revoke all on function public.guard_teamup_signups(), public.teamup_signup_url(), public.teamup_signup_message(),
  public.refuse_if_teamup_signups(), public.teamup_checkout_problem(text, uuid),
  public.refuse_teamup_checkout(text, uuid) from public, anon, authenticated;
grant execute on function public.teamup_signup_url() to anon, authenticated, service_role;
grant execute on function public.guard_teamup_signups(), public.teamup_signup_message(),
  public.refuse_if_teamup_signups(), public.teamup_checkout_problem(text, uuid),
  public.refuse_teamup_checkout(text, uuid) to service_role;

-- Who still has a spot, or is waiting for one, at a practice that hasn't ended: what the admin has to sort out.
create function public.coach_spots_here() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return (select jsonb_build_object(
      'spots', count(*) filter (where s.status = 'confirmed'),
      'waiting', count(*) filter (where s.status = 'waitlist'),
      'practices', count(distinct s.practice_id))
    from public.signups s join public.practices p on p.id = s.practice_id
    where not p.cancelled and p.ends_at > now() and not s.from_teamup and s.status in ('confirmed', 'waitlist'));
end;
$$;

create function public.coach_set_teamup_signups(p_on boolean, p_url text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare st public.settings; url text := nullif(btrim(coalesce(p_url, '')), ''); practice uuid;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select * into st from public.settings where id = 1 for update;
  if p_on is null then raise exception 'Choose on or off.'; end if;
  if not p_on and st.teamup_signups_at is null then raise exception 'People already sign up for practices here.'; end if;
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
revoke all on function public.coach_spots_here(), public.coach_set_teamup_signups(boolean, text) from public, anon;
grant execute on function public.coach_spots_here(), public.coach_set_teamup_signups(boolean, text)
  to authenticated, service_role;

create or replace function public.pack_problem(p_user uuid) returns text
language sql stable security definer set search_path = 'public' as $$
  select case when public.is_under_18(p_user) then public.under_18_message()
              when public.teamup_signup_url() is not null then public.teamup_checkout_problem('pack', null)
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
  moved constant text := paused || E'  perform public.refuse_if_teamup_signups();\n';
begin
  perform pg_temp.edit('public.claim_spot(uuid, text)', paused, moved);
  perform pg_temp.edit('public.claim_held_spot(uuid)', paused, moved);
  perform pg_temp.edit('public.claim_open_spot(uuid)', paused, moved);
  perform pg_temp.edit('public.start_pack_purchase(uuid)', paused,
    paused || E'  perform public.refuse_teamup_checkout(''pack'', null);\n');
  perform pg_temp.edit('public.reserve_booking_checkout(text, uuid, jsonb, text, uuid)', paused,
    paused || E'  perform public.refuse_teamup_checkout(p_kind, p_booking);\n');
  perform pg_temp.edit('public.reserve_recurring_checkout(uuid, uuid, jsonb, jsonb, uuid)', paused,
    paused || E'  perform public.refuse_teamup_checkout(''membership'', null);\n');
  -- What the card says, and why it can't be tapped.
  perform pg_temp.edit('public.join_problem(uuid, uuid)',
    E'  select * into pr from public.practices where id = p_practice;\n',
    E'  if public.teamup_signup_url() is not null then return public.teamup_signup_message(); end if;\n'
      || E'  select * into pr from public.practices where id = p_practice;\n');
  perform pg_temp.edit('public.membership_purchase_terms(uuid, uuid)',
    E'    problem := public.under_18_message();\n',
    E'    problem := public.under_18_message();\n  elsif public.teamup_signup_url() is not null then\n'
      || E'    problem := public.teamup_checkout_problem(''membership'', null);\n');
  -- Nobody is moved off a waitlist, or told a spot opened, while they couldn't take it.
  perform pg_temp.edit('public.promote_waitlist(uuid)',
    'if public.bookings_paused_message() is not null then return; end if;',
    E'if public.bookings_paused_message() is not null or public.teamup_signup_url() is not null then return; end if;');
  -- Someone added here would owe the drop-in price here too. Practices from before the change can still be put right.
  perform pg_temp.edit('public.coach_add_player(uuid, uuid, text, text)',
    E'  if pr.cancelled then raise exception ''This was canceled.''; end if;\n',
    E'  if pr.cancelled then raise exception ''This was canceled.''; end if;\n'
      || E'  if pr.starts_at > (select st1.teamup_signups_at from public.settings st1 where st1.id = 1) then\n'
      || E'    raise exception ''Practice signups are in TeamUp right now, so add them there.'';\n  end if;\n');
  perform pg_temp.edit('public.coach_invite(uuid, text)',
    E'  if not public.is_coach() then raise exception ''Coaches only.''; end if;\n',
    E'  if not public.is_coach() then raise exception ''Coaches only.''; end if;\n'
      || E'  perform public.refuse_if_teamup_signups();\n');
  perform pg_temp.edit('public.claim_comeback_practice()',
    E'  perform public.require_feature(''comeback_practice'', ''Free practices'');\n',
    E'  perform public.require_feature(''comeback_practice'', ''Free practices'');\n'
      || E'  perform public.refuse_if_teamup_signups();\n');
  -- A new player's invitation sends them to TeamUp.
  perform pg_temp.edit('public.coach_invite_new_player(uuid, uuid)',
    $old$'You can book this practice now. The invitation doesn''t hold a spot, so book soon.' || chr(10) || chr(10)
      || 'Book here: ' || address || '/#practice-' || p_practice || chr(10) || chr(10)$old$,
    $new$coalesce('Sign up for this practice in TeamUp. The invitation doesn''t hold a spot, so sign up soon.'
        || chr(10) || chr(10) || 'Sign up here: ' || public.teamup_signup_url(),
      'You can book this practice now. The invitation doesn''t hold a spot, so book soon.' || chr(10) || chr(10)
        || 'Book here: ' || address || '/#practice-' || p_practice) || chr(10) || chr(10)$new$);
  -- "Renew in the app", and asking a host why their new player hasn't been back, which only TeamUp would know.
  perform pg_temp.edit('public.queue_membership_reminders()',
    E'  select site_url into url from public.settings;\n',
    E'  if public.teamup_signup_url() is not null then return 0; end if;\n'
      || E'  select site_url into url from public.settings;\n');
  perform pg_temp.edit('public.queue_host_questions()',
    E'  if not public.feature_enabled(''waitlist_intake'') then return 0; end if;\n',
    E'  if not public.feature_enabled(''waitlist_intake'') or public.teamup_signup_url() is not null then return 0; end if;\n');
end;
$do$;
