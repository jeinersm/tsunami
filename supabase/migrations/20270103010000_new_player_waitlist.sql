-- The new player waitlist, in place of the introductions form (20261229160000), behind the same switch,
-- waitlist_intake. Someone new joins the list, an admin invites them to a practice, they try it, and an admin clears
-- them to book like everyone else. Each person can have a host: a teammate who looks out for them.
--
-- Only what an admin did is saved. The stage is worked out: 'cleared' is profiles.cleared, the same answer
-- settings.new_account_booking uses, and 'tried' comes from attendance.
alter table public.player_intros
  add column host_id uuid references public.profiles(id) on delete set null,
  add column practice_id uuid references public.practices(id) on delete set null,
  add column cleared_at timestamptz,
  add column removed_at timestamptz,
  add constraint player_intros_not_own_host check (host_id <> user_id);
alter table public.invites add column from_new_player_waitlist boolean not null default false;
comment on column public.invites.from_new_player_waitlist is
  'The new player waitlist created this invite and may withdraw it if the practice is not booked.';
drop function public.coach_intros();
drop function public.coach_welcome_intro(uuid, boolean);
drop function public.my_intro();
drop function public.save_my_intro(text, boolean, text);
alter table public.player_intros drop column welcomed_at, drop column welcomed_by;
create index player_intros_host_id_idx on public.player_intros (host_id);
create index player_intros_practice_id_idx on public.player_intros (practice_id);
comment on table public.player_intros is
  'The new player waitlist: what each person said about themselves, their host and the practice they are invited to.';
comment on column public.player_intros.swim_member is 'Also in Tsunami Swim.';
comment on column public.player_intros.cleared_at is
  'When an admin cleared them while on the list. Whether they are cleared now is profiles.cleared.';
comment on column public.player_intros.removed_at is 'When an admin took them off the list. Joining again empties it.';

create function public.new_player_stage(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when p.cleared then 'cleared'
    when public.first_practice_at(p.id) is not null then 'tried'
    when exists (select 1 from public.player_intros i join public.practices n on n.id = i.practice_id
                 where i.user_id = p.id and not n.cancelled and n.ends_at > now()) then 'invited'
    else 'applied' end
  from public.profiles p where p.id = p_user
$$;
revoke all on function public.new_player_stage(uuid) from public, anon, authenticated;

-- Who the list is for: accounts nobody has cleared yet. While new accounts can book anything, all of them count as
-- cleared ('before'), so then it is for people who haven't been to a practice.
create function public.can_join_new_players(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p.closed_at is null and case public.account_cleared(p.id)
    when 'before' then public.first_practice_at(p.id) is null
    else public.account_cleared(p.id) is null end
  from public.profiles p where p.id = p_user
$$;
revoke all on function public.can_join_new_players(uuid) from public, anon, authenticated;

-- The practice someone is invited to: to come, canceled, or over without them.
create function public.new_player_practice(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', n.id, 'starts_at', n.starts_at, 'title', coalesce(nullif(n.name, ''), n.title),
    'state', case when n.cancelled then 'canceled' when n.ends_at > now() then 'coming' else 'over' end,
    'booked', exists (select 1 from public.signups g
                      where g.practice_id = n.id and g.user_id = p_user and g.status = 'confirmed'))
  from public.player_intros i join public.practices n on n.id = i.practice_id where i.user_id = p_user
$$;
revoke all on function public.new_player_practice(uuid) from public, anon, authenticated;

create function public.my_new_player_waitlist() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); i public.player_intros;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if not public.feature_enabled('waitlist_intake') then return null; end if;
  select * into i from public.player_intros where user_id = me and removed_at is null;
  if not found then
    return jsonb_build_object('show', coalesce(public.can_join_new_players(me), false), 'entry', null);
  end if;
  return jsonb_build_object('show', public.new_player_stage(me) <> 'cleared', 'entry', jsonb_build_object(
    'experience', i.experience, 'swim_member', i.swim_member, 'about', i.about,
    'joined_on', (i.created_at at time zone 'America/Los_Angeles')::date,
    'stage', public.new_player_stage(me), 'practice', public.new_player_practice(me),
    'host', (select btrim(h.first_name || case when h.last_name <> '' then ' ' || left(h.last_name, 1) || '.'
               else '' end) from public.profiles h where h.id = i.host_id and h.closed_at is null)));
end;
$$;
revoke all on function public.my_new_player_waitlist() from public, anon;
grant execute on function public.my_new_player_waitlist() to authenticated;

-- Join, or change what you said.
create function public.join_new_player_waitlist(p_experience text, p_swim_member boolean, p_about text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); words text := btrim(coalesce(p_about, ''));
begin
  if me is null then raise exception 'Sign in first.'; end if;
  perform public.require_feature('waitlist_intake', 'New player waitlist sign-ups');
  if p_experience is null or p_experience not in ('new', 'swimmer', 'played', 'club') then
    raise exception 'Choose your experience.';
  end if;
  if char_length(words) > 500 then raise exception 'Keep it under 500 characters.'; end if;
  perform public.lock_member(me);
  update public.player_intros set experience = p_experience, swim_member = coalesce(p_swim_member, false),
    about = words where user_id = me and removed_at is null;
  if found then return; end if;
  if not coalesce(public.can_join_new_players(me), false) then
    raise exception 'You can already book practices, so you don''t need the new player waitlist.';
  end if;
  insert into public.player_intros (user_id, experience, swim_member, about)
    values (me, p_experience, coalesce(p_swim_member, false), words)
    on conflict (user_id) do update set experience = excluded.experience, swim_member = excluded.swim_member,
      about = excluded.about, created_at = now(), removed_at = null, cleared_at = null, host_id = null,
      practice_id = null;
end;
$$;
revoke all on function public.join_new_player_waitlist(text, boolean, text) from public, anon;
grant execute on function public.join_new_player_waitlist(text, boolean, text) to authenticated;

-- Takes back the invitation the list gave, unless they booked with it.
create function public.withdraw_new_player_invite(p_user uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.invites v using public.player_intros i
  where i.user_id = p_user and v.user_id = p_user and v.practice_id = i.practice_id and v.from_new_player_waitlist
    and not exists (select 1 from public.signups g where g.user_id = p_user and g.practice_id = v.practice_id
                      and g.status in ('pending', 'confirmed', 'waitlist'))
$$;
revoke all on function public.withdraw_new_player_invite(uuid) from public, anon, authenticated;

create function public.leave_new_player_waitlist() returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first.'; end if;
  perform public.lock_member(me);
  perform public.withdraw_new_player_invite(me);
  delete from public.player_intros where user_id = me and removed_at is null;
end;
$$;
revoke all on function public.leave_new_player_waitlist() from public, anon;
grant execute on function public.leave_new_player_waitlist() to authenticated;

-- For the host: who they look after, until the person is cleared.
create function public.my_new_players() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if not public.feature_enabled('waitlist_intake')
     or not coalesce((select t.can_sign_up from public.tier_of(me, now()) t), true) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', i.user_id, 'name', public.person_name(i.user_id),
      'email', p.email, 'experience', i.experience, 'swim_member', i.swim_member, 'about', i.about,
      'stage', public.new_player_stage(i.user_id), 'practice', public.new_player_practice(i.user_id))
      order by i.created_at, i.user_id)
    from public.player_intros i join public.profiles p on p.id = i.user_id
    where i.host_id = me and i.removed_at is null and p.cleared is not true), '[]');
end;
$$;
revoke all on function public.my_new_players() from public, anon;
grant execute on function public.my_new_players() to authenticated;

-- For admins: everyone on the list, people cleared or removed in the last 30 days, and the practices of the next five
-- weeks to invite someone to.
create function public.coach_new_players() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.require_feature('waitlist_intake', 'New player waitlist sign-ups');
  return jsonb_build_object(
    'people', coalesce((select jsonb_agg(jsonb_build_object('user_id', i.user_id,
        'name', public.person_name(i.user_id), 'email', p.email, 'experience', i.experience,
        'swim_member', i.swim_member, 'about', i.about,
        'joined_on', (i.created_at at time zone 'America/Los_Angeles')::date,
        'stage', case when i.removed_at is not null then 'removed' else public.new_player_stage(i.user_id) end,
        'first_on', (public.first_practice_at(i.user_id) at time zone 'America/Los_Angeles')::date,
        'practice', public.new_player_practice(i.user_id),
        'host', case when i.host_id is not null then public.person_name(i.host_id) end)
        order by i.swim_member desc, i.created_at, i.user_id)
      from public.player_intros i join public.profiles p on p.id = i.user_id
      where case when i.removed_at is not null then i.removed_at > now() - interval '30 days'
        when p.cleared then i.cleared_at > now() - interval '30 days' else true end), '[]'),
    'practices', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'starts_at', n.starts_at,
        'title', coalesce(nullif(n.name, ''), n.title), 'full', c.field_taken >= n.field_cap)
        order by n.starts_at, n.id)
      from public.practices n left join public.practice_signup_counts c on c.practice_id = n.id
      where n.kind = 'practice' and not n.cancelled and n.starts_at between now() and now() + interval '35 days'),
      '[]'));
end;
$$;
revoke all on function public.coach_new_players() from public, anon;
grant execute on function public.coach_new_players() to authenticated;

-- The person on the list an admin is changing, locked. The functions below check that it is an admin.
create function public.new_player_to_change(p_user uuid) returns public.player_intros
language plpgsql security definer set search_path = '' as $$
declare i public.player_intros;
begin
  perform public.require_feature('waitlist_intake', 'New player waitlist sign-ups');
  select * into i from public.player_intros where user_id = p_user for update;
  if not found then raise exception 'They aren''t on the new player waitlist anymore.'; end if;
  return i;
end;
$$;
revoke all on function public.new_player_to_change(uuid) from public, anon, authenticated;

create function public.coach_invite_new_player(p_user uuid, p_practice uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare i public.player_intros; n public.practices; address text; host text;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  i := public.new_player_to_change(p_user);
  if i.removed_at is not null then raise exception 'Put them back on the list first.'; end if;
  if public.new_player_stage(p_user) = 'cleared' then
    raise exception 'They are cleared and can book any practice.';
  end if;
  select * into n from public.practices where id = p_practice;
  if not found or n.cancelled or n.kind <> 'practice' or n.starts_at <= now() then
    raise exception 'Pick an upcoming practice.';
  end if;
  if i.practice_id = p_practice then raise exception 'They are already invited to that practice.'; end if;
  perform public.withdraw_new_player_invite(p_user);
  -- Leave an existing practice invite in place, with its original source.
  insert into public.invites (practice_id, user_id, invited_by, from_new_player_waitlist)
    values (p_practice, p_user, auth.uid(), true) on conflict do nothing;
  update public.player_intros set practice_id = p_practice where user_id = p_user;
  select st.site_url into address from public.settings st where st.id = 1;
  select nullif(btrim(h.first_name), '') into host from public.profiles h
    where h.id = i.host_id and h.closed_at is null;
  perform public.queue_email(p_user, 'new_player', 'You''re invited: ' || public.session_label(p_practice),
    'You can book this practice now. The invitation doesn''t hold a spot, so book soon.' || chr(10) || chr(10)
      || 'Book here: ' || address || '/#practice-' || p_practice || chr(10) || chr(10)
      || coalesce('Your host is ' || host || '. They''ll look out for you at practice.' || chr(10) || chr(10), '')
      || 'Can''t make it? Ignore this and we''ll invite you to another one.', p_practice);
end;
$$;
revoke all on function public.coach_invite_new_player(uuid, uuid) from public, anon;
grant execute on function public.coach_invite_new_player(uuid, uuid) to authenticated;

-- Name a host, or nobody (null). A host has been to a practice themselves, or is staff.
create function public.coach_set_new_player_host(p_user uuid, p_host uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare i public.player_intros; h public.profiles; address text;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  i := public.new_player_to_change(p_user);
  if i.removed_at is not null then raise exception 'Put them back on the list first.'; end if;
  if i.host_id is not distinct from p_host then return; end if;
  if p_host is not null then
    select * into h from public.profiles where id = p_host and closed_at is null;
    if not found then raise exception 'That account is closed.'; end if;
    if p_host = p_user then raise exception 'Pick someone else as their host.'; end if;
    if not coalesce((select t.can_sign_up from public.tier_of(p_host, now()) t), true) then
      raise exception '% is blocked from booking. Pick someone else.', public.person_name(p_host);
    end if;
    if h.role = 'player' and public.first_practice_at(p_host) is null then
      raise exception '% hasn''t been to a practice yet. Pick someone who has.', public.person_name(p_host);
    end if;
  end if;
  update public.player_intros set host_id = p_host where user_id = p_user;
  if p_host is not null then
    select st.site_url into address from public.settings st where st.id = 1;
    -- No name in the message: a phone alert can show on a locked screen.
    perform public.queue_email(p_host, 'new_player', 'You''re hosting a new player',
      'Open Practices to see who it is and how to reach them.' || chr(10) || chr(10)
        || 'Say hello, answer their questions, and look out for them at their first practice.' || chr(10) || chr(10)
        || address || '/#practices');
  end if;
  perform public.log_action(auth.uid(), 'new_player', p_user, null, case when p_host is null
    then 'Removed ' || public.person_name(p_user) || '''s host'
    else 'Made ' || public.person_name(p_host) || ' the host for ' || public.person_name(p_user) end);
end;
$$;
revoke all on function public.coach_set_new_player_host(uuid, uuid) from public, anon;
grant execute on function public.coach_set_new_player_host(uuid, uuid) to authenticated;

create function public.coach_remove_new_player(p_user uuid, p_removed boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare i public.player_intros;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  i := public.new_player_to_change(p_user);
  if (i.removed_at is not null) = coalesce(p_removed, false) then return; end if;
  if p_removed then
    perform public.withdraw_new_player_invite(p_user);
    update public.player_intros set removed_at = now(), practice_id = null, host_id = null where user_id = p_user;
  else
    update public.player_intros set removed_at = null where user_id = p_user;
  end if;
  perform public.log_action(auth.uid(), 'new_player', p_user, null, case when p_removed
    then 'Took ' || public.person_name(p_user) || ' off the new player waitlist'
    else 'Put ' || public.person_name(p_user) || ' back on the new player waitlist' end);
end;
$$;
revoke all on function public.coach_remove_new_player(uuid, boolean) from public, anon;
grant execute on function public.coach_remove_new_player(uuid, boolean) to authenticated;

-- The same as before (20261229220000), and it notes the day for the list.
create or replace function public.coach_set_cleared(p_user uuid, p_cleared boolean) returns void
  language plpgsql security definer
  set search_path to ''
  as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  update public.profiles set cleared = p_cleared
    where id = p_user and closed_at is null and cleared is distinct from p_cleared;
  if found then
    update public.player_intros set cleared_at = case when p_cleared then now() end where user_id = p_user;
    perform public.log_action((select auth.uid()), 'cleared', p_user, null,
      public.person_name(p_user) || case when p_cleared then ': cleared to book any practice'
        when not p_cleared then ': not cleared to book any practice' else ': clearance worked out automatically' end);
  elsif not exists (select 1 from public.profiles where id = p_user and closed_at is null) then
    raise exception 'No such player.';
  end if;
end;
$$;

-- The same as before, without the people the new player waitlist already shows.
create or replace function public.coach_accounts_to_clear() returns jsonb
  language plpgsql stable security definer
  set search_path to ''
  as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if (select st.new_account_booking from public.settings st where st.id = 1) = 'any' then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('user_id', p.id, 'name', public.person_name(p.id),
      'joined', (p.created_at at time zone 'America/Los_Angeles')::date,
      'came', public.practices_attended(p.id, now())) order by p.created_at, p.id)
    from public.profiles p
    where p.closed_at is null and p.cleared is null and public.account_cleared(p.id) is null
      and not (public.feature_enabled('waitlist_intake') and exists (
        select 1 from public.player_intros i where i.user_id = p.id and i.removed_at is null))), '[]'::jsonb);
end;
$$;

-- The same rule as before. While the list is on, what to do next points there.
create or replace function public.new_account_problem(p_user uuid, p_starts timestamptz) returns text
  language plpgsql stable security definer
  set search_path to ''
  as $$
declare rule text; ask text;
begin
  select st.new_account_booking into rule from public.settings st where st.id = 1;
  if rule = 'any' or public.account_cleared(p_user) is not null then return null; end if;
  ask := case
    when not public.feature_enabled('waitlist_intake') then 'Ask a coach to clear yours'
    when exists (select 1 from public.player_intros i where i.user_id = p_user and i.removed_at is null)
      then 'You''re on the new player waitlist, and an admin will clear you'
    else 'Join the new player waitlist on the Practices page' end;
  if rule = 'none' then
    return 'New accounts need the club''s OK before booking. ' || ask || '.';
  end if;
  if p_starts is null then
    return 'New accounts need the club''s OK for tournaments. ' || ask || '.';
  end if;
  if extract(isodow from p_starts at time zone 'America/Los_Angeles') = 6 then return null; end if;
  return 'New accounts start with Saturday practices. ' || ask || ' for other days.';
end;
$$;

create or replace function public.email_to_push() returns trigger
  language plpgsql security definer
  set search_path to 'public'
  as $$
begin
  if new.user_id is not null then
    -- The first line that says something: past a greeting such as "Hi Alex,".
    perform public.queue_push(new.user_id, new.kind, new.subject,
      split_part(regexp_replace(new.body, '^\s*Hi [^\n]*,\s*', ''), E'\n', 1),
      case when new.kind in ('promoted', 'owed', 'new_player') then '/#practices'
           when new.kind = 'tournament' then '/#tournaments' else '/#account' end);
  end if;
  return null;
end;
$$;

create or replace function public.forget_closed_lifecycle() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.player_intros where user_id = new.id;
  update public.player_intros set host_id = null where host_id = new.id;
  delete from public.tournament_player_extras where user_id = new.id;
  return new;
end;
$$;

create or replace function public.my_club_records() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x.record order by x.title, x.at), '[]'::jsonb) from (
    select i.title, i.due_on::timestamptz as at,
      jsonb_build_object('record', i.title, 'expires_on', i.due_on, 'note', i.note) as record
    from public.compliance_items() i where i.person_id = auth.uid()
    union all
    select 'Referee level', null, jsonb_build_object('record', 'Referee level', 'expires_on', null, 'note',
      case r.level when 'mentor' then 'Mentor' else 'Learning' end)
    from public.referees r where r.user_id = auth.uid()
    union all
    select 'ABC certificate', null, jsonb_build_object('record', 'ABC certificate', 'expires_on', p.abc_cert_expires)
    from public.profiles p where p.id = auth.uid() and p.abc_cert_expires is not null
    union all
    select 'Club event', e.starts_at, jsonb_build_object('record', 'Club event', 'event', e.title,
      'starts_at', e.starts_at, 'guests', r.guests, 'shifts', coalesce((
        select jsonb_agg(s.title order by s.sort) from public.event_shift_people w
        join public.event_shifts s on s.id = w.shift_id where s.event_id = e.id and w.user_id = auth.uid()), '[]'))
    from public.event_rsvps r join public.club_events e on e.id = r.event_id where r.user_id = auth.uid()
    union all
    select 'Volunteer shift', v.done_on::timestamptz,
      jsonb_build_object('record', 'Volunteer shift', 'done_on', v.done_on, 'note', v.what)
    from public.volunteer_shifts v where v.user_id = auth.uid()
    union all
    select 'New player waitlist', i.created_at, jsonb_build_object('record', 'New player waitlist',
      'joined_at', i.created_at, 'experience', i.experience, 'swim_member', i.swim_member, 'note', i.about,
      'invited_to', public.session_label(i.practice_id), 'cleared_at', i.cleared_at, 'removed_at', i.removed_at,
      'has_host', i.host_id is not null)
    from public.player_intros i where i.user_id = auth.uid()
    union all
    select 'Tournament choices', t.starts_on::timestamptz, jsonb_build_object('record', 'Tournament choices',
      'tournament', t.name, 'division', o.division, 'ride', o.ride, 'housing', o.housing,
      'registered', o.registered_at is not null)
    from public.tournament_player_extras o join public.tournaments t on t.id = o.tournament_id
    where o.user_id = auth.uid()) x
$$;
