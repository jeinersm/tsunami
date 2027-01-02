-- The door: while the New players switch (waitlist_intake) is on, a new account waits until an admin approves it. Until
-- then it reaches only what waiting_can_reach() lists. People who have been to a practice, here or in TeamUp, go
-- straight in. An admin approves someone for practice, or for bootcamp if they have never played, and can approve an
-- email address before its account exists. The Google form takes the place of the questions the waitlist asked here.

-- ---- Who is approved ----
alter table public.profiles add column approved_for text check (approved_for in ('practice', 'bootcamp', 'removed'));
comment on column public.profiles.approved_for is
  'What an admin approved a new account for. removed: an admin took them off the list, so they wait even '
  'after a bootcamp session or with an invitation left. '
  'Null: nobody has decided, so door() goes by their practices. See door().';
revoke select (approved_for), insert (approved_for), update (approved_for) on public.profiles from anon, authenticated;

create table public.approved_emails (
  email text primary key check (email = lower(btrim(email)) and char_length(email) <= 200
    and email ~ '^[^@[:space:]?&]+@[^@[:space:]?&]+[.][^@[:space:]?&]+$'),
  approved_for text not null check (approved_for in ('practice', 'bootcamp')),
  approved_by uuid references public.profiles (id) on delete set null,
  approved_at timestamptz not null default now()
);
create index approved_emails_approved_by_idx on public.approved_emails (approved_by);
comment on table public.approved_emails is
  'People an admin approved before they made an account. The row goes once the account exists, or after a year.';
alter table public.approved_emails enable row level security;
revoke all on public.approved_emails from public, anon, authenticated;
grant all on public.approved_emails to service_role;

-- What someone nobody has approved can already get to, because of a spot to come or a practice they owe for, and with
-- p_invites an invitation: 'practice', 'bootcamp' if it's only bootcamps and socials, or null for nothing.
create function public.already_in_for(p_user uuid, p_invites boolean) returns text
language sql stable security definer set search_path = '' as $$
  select case when bool_and(x.kind in ('bootcamp', 'event')) then 'bootcamp' when count(*) > 0 then 'practice' end
  from (
    select pr.kind from public.signups s join public.practices pr on pr.id = s.practice_id
    where s.user_id = p_user and not pr.cancelled and ((pr.ends_at > now()
        and (s.status in ('confirmed', 'waitlist') or (s.status = 'pending'
          -- While bookings are paused, a hold that was live when the pause began is kept.
          and s.hold_expires_at > (select coalesce(st.bookings_paused_at, now()) from public.settings st))))
      or (s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null))
    union all
    select pr.kind from public.invites v join public.practices pr on pr.id = v.practice_id
    where p_invites and v.user_id = p_user and not pr.cancelled and pr.ends_at > now()) x
$$;
revoke all on function public.already_in_for(uuid, boolean) from public, anon, authenticated;
grant execute on function public.already_in_for(uuid, boolean) to service_role;

-- open: everything. bootcamp: everything but regular practices, tournaments and memberships. waiting: see check_door().
-- Bootcamp comes before "has been to a practice", because a bootcamp session counts as one. Someone who already had a
-- spot or an invitation when the switch went on, or whose spot comes over from TeamUp later, isn't shut out of it.
-- Nor is someone who was removed and then added to a practice on the day: they can open it and pay for it.
create function public.door(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when not public.feature_enabled('waitlist_intake') then 'open'
    when p.role in ('admin', 'coach') or p.cleared or p.approved_for = 'practice' then 'open'
    when exists (select 1 from public.board_members b where b.user_id = p.id)
      or exists (select 1 from public.memberships m where m.user_id = p.id
        and m.status in ('active', 'trialing', 'past_due')
        and (m.current_period_end is null or m.current_period_end > now())) then 'open'
    when p.approved_for = 'bootcamp' then 'bootcamp'
    when p.approved_for is null and public.first_practice_at(p.id) is not null then 'open'
    else case public.already_in_for(p.id, p.approved_for is null)
      when 'practice' then 'open' when 'bootcamp' then 'bootcamp'
      else 'waiting' end end
  from public.profiles p where p.id = p_user
$$;
revoke all on function public.door(uuid) from public, anon, authenticated;
grant execute on function public.door(uuid) to service_role;

create function public.my_door() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(public.door((select auth.uid())),
    case when public.feature_enabled('waitlist_intake') then 'waiting' else 'open' end)
$$;
revoke all on function public.my_door() from public, anon;
grant execute on function public.my_door() to authenticated, service_role;

-- Why they can't have this yet: a kind of practice, or a tournament, membership or pack.
create function public.door_problem(p_user uuid, p_kind text) returns text
language sql stable security definer set search_path = '' as $$
  select case public.door(p_user)
    when 'waiting' then 'Someone from the team needs to approve your account first. We''ll email you when it''s done.'
    when 'bootcamp' then case
      when p_kind in ('bootcamp', 'event', 'pack') then null
      when p_kind = 'tournament' then 'Tournaments open to you after bootcamp.'
      when p_kind = 'membership' then 'Memberships open to you after bootcamp.'
      else 'Regular practices open to you after bootcamp.' end end
$$;
revoke all on function public.door_problem(uuid, text) from public, anon, authenticated;
grant execute on function public.door_problem(uuid, text) to service_role;

-- A social in TeamUp isn't a practice, as it already isn't here.
do $do$
declare source text := pg_get_functiondef('public.first_practice_at(uuid)'::regprocedure);
  part text := E'teamup.session_status(a.status, a.starts_at) = ''came''\n';
begin
  if strpos(source, part) = 0 then raise exception 'The text to change in first_practice_at was not found.'; end if;
  execute replace(source, part,
    part || E'        and teamup.class_kind(teamup.base_class(a.class_type)) <> ''event''\n');
end;
$do$;

-- ---- The same rule for every request ----
-- The profile the app loads, now as plain JSON. While it returned a row of profiles, a request could ask for that row's
-- signups and their practices along with it, and someone waiting could read them that way.
drop function public.my_profile();
create function public.my_profile() returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(p) || '{"tier_note": ""}' from public.profiles p where p.id = auth.uid();
$$;
revoke all on function public.my_profile() from public, anon;
grant execute on function public.my_profile() to authenticated, service_role;

-- The address of a table or function in the API, such as tiers or rpc/my_profile. A function here must not return rows
-- of a table, because a request can read related tables through those.
create function public.waiting_can_reach(p_path text) returns boolean
language sql immutable set search_path = '' as $$
  select p_path in (
    -- their own account, and leaving
    'rpc/my_door', 'rpc/my_profile', 'rpc/my_membership', 'rpc/my_data', 'rpc/my_account_closing',
    -- which features are on
    'settings',
    -- getting help, and telling us when the app breaks
    'rpc/ask_for_help', 'rpc/report_app_error', 'rpc/bookings_paused_message',
    -- a visitor's letter, for whoever has its link
    'rpc/visitor_letter')
$$;
revoke all on function public.waiting_can_reach(text) from public, anon, authenticated;
grant execute on function public.waiting_can_reach(text) to service_role;

-- PostgREST runs this before every request (pgrst.db_pre_request, below), so a page that forgets the door, or someone
-- calling the API directly, gets the same answer.
create function public.check_door() returns void
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null
    or public.waiting_can_reach(btrim(regexp_replace(current_setting('request.path', true), '^/?rest/v1/', ''), '/'))
    or public.my_door() <> 'waiting' then return; end if; -- my_door() also says waiting when there's no profile
  raise exception 'Someone from the team needs to approve your account first. We''ll email you when it''s done.'
    using errcode = 'PT403';
end;
$$;
revoke all on function public.check_door() from public;
grant execute on function public.check_door() to anon, authenticated, service_role;

do $$
begin
  -- The role PostgREST signs in as. Plain Postgres, in the tests, has no such role.
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'authenticator') then
    alter role authenticator set pgrst.db_pre_request = 'public.check_door';
    notify pgrst, 'reload config';
  end if;
end;
$$;

-- ---- Booking, tournaments and paying ----
do $do$
declare source text; part text; fixed text; r record;
begin
  for r in select * from (values
    ('public.join_problem(uuid, uuid)',
     E'  if not invited then\n    missing := public.new_account_problem(p_user, pr.starts_at);\n',
     E'  if not invited then\n    missing := public.door_problem(p_user, pr.kind);\n'
       || E'    if missing is not null then return missing; end if;\n'
       -- Approved for bootcamp, they can book it whatever the setting for new accounts says.
       || E'    missing := case when public.door(p_user) is distinct from ''bootcamp'' then\n'
       || E'      public.new_account_problem(p_user, pr.starts_at) end;\n'),
    ('public.tournament_join_problem(uuid)',
     E'  missing := public.new_account_problem(p_user, null);\n',
     E'  missing := coalesce(public.door_problem(p_user, ''tournament''),\n'
       || E'    public.new_account_problem(p_user, null));\n'),
    ('public.teamup_checkout_problem(text, uuid, uuid)',
     E'    when p_kind = ''tournament'' then null\n',
     E'    when p_kind in (''membership'', ''pack'', ''tournament'')\n'
       || E'      and public.door_problem(p_user, p_kind) is not null\n'
       || E'      then public.door_problem(p_user, p_kind)\n'
       || E'    when p_kind = ''tournament'' then null\n'),
    -- A practice they owe for can still be paid. A spot held before the door closed can't.
    ('public.teamup_checkout_problem(text, uuid, uuid)',
     E'    when p_kind = ''practice'' then public.teamup_signup_message(p_user)\n',
     E'    when p_kind = ''practice'' and public.door(p_user) = ''waiting'' then public.door_problem(p_user, null)\n'
       -- Nor can a held spot at a regular practice by someone approved for bootcamp since, unless they were invited.
       || E'    when p_kind = ''practice'' and exists (select 1 from public.signups s\n'
       || E'      join public.practices pr on pr.id = s.practice_id where s.id = p_booking\n'
       || E'        and public.door_problem(p_user, pr.kind) is not null\n'
       || E'        and not exists (select 1 from public.invites v\n'
       || E'          where v.practice_id = pr.id and v.user_id = p_user))\n'
       || E'      then public.door_problem(p_user, ''practice'')\n'
       || E'    when p_kind = ''practice'' then public.teamup_signup_message(p_user)\n'),
    -- So the Join buttons say why, whoever sells memberships.
    ('public.membership_purchase_terms(uuid, uuid)',
     E'  elsif public.teamup_url_for(p_user) is not null then\n',
     E'  elsif public.door_problem(p_user, ''membership'') is not null then\n'
       || E'    problem := public.door_problem(p_user, ''membership'');\n'
       || E'  elsif public.teamup_url_for(p_user) is not null then\n'),
    -- Approved for practice is as good as cleared.
    ('public.account_cleared(uuid)',
     E'    when not p.cleared then null\n',
     E'    when not p.cleared then null\n    when p.approved_for = ''practice'' then ''admin''\n'),
    ('public.new_account_problem(uuid, timestamp with time zone)',
     E'  ask := case\n    when not public.feature_enabled(''waitlist_intake'') then ''Ask the board to clear yours''\n'
       || E'    when exists (select 1 from public.player_intros i where i.user_id = p_user and i.removed_at is null)\n'
       || E'      then ''You''''re on the new player waitlist, and an admin will clear you''\n'
       || E'    else ''Join the new player waitlist on the Practices page'' end;\n',
     E'  ask := ''Ask the board to clear yours'';\n'),
    -- Taking someone off the list closes the door again, and putting them back opens it.
    -- The profile is locked first, as approving does. Booking holds the same lock, so no spot slips in between.
    ('public.coach_remove_new_player(uuid, boolean)',
     E'  i := public.new_player_to_change(p_user);\n',
     E'  perform 1 from public.profiles where id = p_user for update;\n'
       || E'  i := public.new_player_to_change(p_user);\n'),
    ('public.coach_remove_new_player(uuid, boolean)',
     E'  perform public.log_action(',
     E'  if p_removed and public.already_in_for(p_user, false) is not null\n'
       || E'    and (public.first_practice_at(p_user) is null or exists (select 1 from public.profiles p\n'
       || E'      where p.id = p_user and p.approved_for = ''bootcamp'')) then\n'
       || E'    raise exception ''% has a spot coming up or owes for one. Cancel or settle it first.'',\n'
       || E'      public.person_name(p_user);\n'
       || E'  end if;\n'
       || E'  update public.profiles set approved_for = case\n'
       || E'    when p_removed then case when approved_for = ''bootcamp''\n'
       || E'      or public.first_practice_at(p_user) is null then ''removed'' end\n'
       || E'    when i.experience = ''new'' then ''bootcamp'' else ''practice'' end where id = p_user;\n'
       || E'  if p_removed then delete from public.email_outbox\n'
       || E'    where user_id = p_user and kind = ''approved'' and sent_at is null; end if;\n'
       || E'  perform public.log_action('),
    ('public.coach_invite_new_player(uuid, uuid)',
     E'  if public.new_player_stage(p_user) = ''cleared'' then\n',
     E'  if public.door(p_user) = ''bootcamp'' then raise exception ''Approve them for practice first.''; end if;\n'
       || E'  if public.new_player_stage(p_user) = ''cleared'' then\n'),
    ('public.my_new_player_waitlist()',
     E'    return jsonb_build_object(''show'', coalesce(public.can_join_new_players(me), false), ''entry'', null);\n',
     E'    return jsonb_build_object(''show'', false, ''entry'', null);\n'),
    ('public.my_new_player_waitlist()',
     E'    ''experience'', i.experience,',
     E'    ''for'', case when public.door(me) = ''bootcamp'' then ''bootcamp'' else ''practice'' end,\n'
       || E'    ''experience'', i.experience,'),
    ('public.coach_new_players()',
     E'        ''name'', public.person_name(i.user_id), ''email'', p.email,',
     E'        ''for'', case when public.door(i.user_id) = ''bootcamp'' then ''bootcamp'' else ''practice'' end,\n'
       || E'        ''name'', public.person_name(i.user_id), ''email'', p.email,'),
    ('public.coach_new_players()',
     E'i.cleared_at > now() - interval ''30 days'' else true end)',
     E'i.cleared_at > now() - interval ''30 days''\n          else public.door(i.user_id) <> ''waiting'' end)'),
    -- Nobody gets past bootcamp, or the door, by being cleared to book.
    ('public.coach_set_cleared(uuid, boolean)',
     E'  update public.profiles set cleared = p_cleared\n',
     E'  if p_cleared and public.door(p_user) <> ''open'' then\n'
       || E'    raise exception ''Approve % for practice first, under New players.'', public.person_name(p_user);\n'
       || E'  end if;\n  update public.profiles set cleared = p_cleared\n'),
    -- People at the door are in admin_door() instead, and people approved for bootcamp are in New players.
    ('public.coach_accounts_to_clear()',
     E'public.account_cleared(p.id) is null\n',
     E'public.account_cleared(p.id) is null\n      and public.door(p.id) = ''open''\n'),
    ('public.prune_old_records()',
     E'  return gone;\n',
     E'  delete from public.approved_emails where approved_at < now() - interval ''1 year'';\n'
       || E'  get diagnostics n = row_count; gone := gone || jsonb_build_object(''approved_emails'', n);\n'
       || E'  return gone;\n')
  ) as x(fn, old, new) loop
    source := pg_get_functiondef(r.fn::regprocedure);
    if strpos(source, r.old) = 0 then raise exception 'The text to change in % was not found.', r.fn; end if;
    execute replace(source, r.old, r.new);
  end loop;
end;
$do$;

-- The form asks these now.
drop function public.join_new_player_waitlist(text, boolean, text);
drop function public.leave_new_player_waitlist();
drop function public.can_join_new_players(uuid);

-- An invitation is no use to someone who can't get in to take it.
create function public.invite_needs_approval() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.door(new.user_id) = 'waiting' then
    raise exception '% is waiting for approval. Approve them first, in Club tools, Members.',
      public.person_name(new.user_id);
  end if;
  return new;
end;
$$;
revoke all on function public.invite_needs_approval() from public, anon, authenticated;
create trigger invite_needs_approval before insert on public.invites for each row
  execute function public.invite_needs_approval();

-- ---- Approving ----
create function public.approval_email(p_for text, p_has_account boolean) returns text
language sql stable security definer set search_path = '' as $$
  select case p_for
      when 'bootcamp' then 'You''re approved for bootcamp, where everyone who has never played starts.'
      else 'You''re approved, and we''d love to see you at practice.' end
    || chr(10) || chr(10)
    || case when p_has_account then 'Open The Pod, our app: ' || st.site_url
      else 'Next, make your account in The Pod, our app. Use this email address, so it knows you: '
        || st.site_url || '/#set-up' end
    || chr(10) || chr(10) || 'What to bring and what happens on your first day: ' || st.site_url || '/#new-player'
    || case when p_for = 'bootcamp' then chr(10) || chr(10)
        || 'You can also come to our socials before bootcamp starts. They''re in The Pod, under Team.' else '' end
  from public.settings st where st.id = 1
$$;
revoke all on function public.approval_email(text, boolean) from public, anon, authenticated;

create function public.approve_account(p_user uuid, p_for text, p_by uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  -- Approved for practice also ends an earlier "not cleared to book".
  update public.profiles set approved_for = p_for,
    cleared = case when p_for = 'practice' and not cleared then null else cleared end where id = p_user;
  insert into public.player_intros (user_id, experience)
    values (p_user, case p_for when 'bootcamp' then 'new' else 'played' end)
    on conflict (user_id) do update set removed_at = null,
      experience = case p_for when 'bootcamp' then 'new' else 'played' end;
  perform public.log_action(p_by, 'new_player', p_user, null,
    'Approved ' || public.person_name(p_user) || ' for ' || p_for);
end;
$$;
revoke all on function public.approve_account(uuid, text, uuid) from public, anon, authenticated;

create function public.admin_approve_account(p_user uuid, p_for text) returns void
language plpgsql security definer set search_path = '' as $$
declare now_for text;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.require_feature('waitlist_intake', 'New players');
  if p_for is null or p_for not in ('practice', 'bootcamp') then raise exception 'Choose bootcamp or practice.'; end if;
  select p.approved_for into now_for from public.profiles p where p.id = p_user and p.closed_at is null for update;
  if not found then raise exception 'That account was not found.'; end if;
  if now_for = p_for then return; end if;
  -- Someone who is only in because of a spot to come can still be approved for good.
  if public.door(p_user) = 'open'
    and (public.first_practice_at(p_user) is not null or public.already_in_for(p_user, true) is null) then
    raise exception '% is already in.', public.person_name(p_user);
  end if;
  perform public.approve_account(p_user, p_for, auth.uid());
  perform public.queue_email(p_user, 'approved', case p_for when 'bootcamp' then 'You''re approved for bootcamp'
    else 'You''re approved for practice' end, public.approval_email(p_for, true));
end;
$$;
revoke all on function public.admin_approve_account(uuid, text) from public, anon;
grant execute on function public.admin_approve_account(uuid, text) to authenticated, service_role;

-- Someone who filled in the form. Says whether they already had an account.
create function public.admin_approve_email(p_email text, p_for text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare address text := lower(btrim(coalesce(p_email, ''))); account uuid;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.require_feature('waitlist_intake', 'New players');
  if p_for is null or p_for not in ('practice', 'bootcamp') then raise exception 'Choose bootcamp or practice.'; end if;
  if char_length(address) > 200 or address !~ '^[^@[:space:]?&]+@[^@[:space:]?&]+[.][^@[:space:]?&]+$' then
    raise exception 'Enter the email from their form.';
  end if;
  -- on_auth_user_approved() takes the same lock, so an address confirmed at this moment isn't missed.
  perform pg_advisory_xact_lock(hashtextextended('tsunami.approved_email:' || address, 0));
  select u.id into account from auth.users u join public.profiles p on p.id = u.id
    where lower(u.email) = address and u.email_confirmed_at is not null and p.closed_at is null limit 1;
  if account is not null then
    perform public.admin_approve_account(account, p_for);
    return true;
  end if;
  insert into public.approved_emails as a (email, approved_for, approved_by) values (address, p_for, auth.uid())
    on conflict (email) do update set approved_for = excluded.approved_for, approved_by = excluded.approved_by,
      approved_at = now();
  insert into public.email_outbox (to_email, kind, subject, body)
    values (address, 'approved', case p_for when 'bootcamp' then 'You''re approved for Tsunami''s bootcamp'
      else 'You''re approved to play with Tsunami' end, public.approval_email(p_for, false));
  perform public.log_action(auth.uid(), 'new_player', null, null,
    'Approved someone for ' || p_for || ' before they have an account');
  return false;
end;
$$;
revoke all on function public.admin_approve_email(text, text) from public, anon;
grant execute on function public.admin_approve_email(text, text) to authenticated, service_role;

create function public.admin_remove_approved_email(p_email text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('tsunami.approved_email:' || lower(btrim(p_email)), 0));
  delete from public.approved_emails where email = lower(btrim(p_email));
  if not found then
    raise exception 'That approval isn''t waiting any more. They may have an account now: look under New players.';
  end if;
  delete from public.email_outbox where kind = 'approved' and user_id is null and sent_at is null
    and to_email = lower(btrim(p_email));
  perform public.log_action(auth.uid(), 'new_player', null, null, 'Took back an approval before the account was made');
end;
$$;
revoke all on function public.admin_remove_approved_email(text) from public, anon;
grant execute on function public.admin_remove_approved_email(text) to authenticated, service_role;

-- Who is at the door, and who was approved and hasn't made an account yet. teamup is someone in TeamUp with the same
-- name and no account here: probably them, under another email.
create function public.admin_door() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.require_feature('waitlist_intake', 'New players');
  return jsonb_build_object(
    'waiting', coalesce((select jsonb_agg(jsonb_build_object('user_id', p.id, 'name', public.person_name(p.id),
        'email', p.email, 'joined_on', (p.created_at at time zone 'America/Los_Angeles')::date,
        'teamup', (select jsonb_build_object('id', c.id, 'email', c.email) from teamup.customers c
          where c.linked_user is null and p.last_name <> ''
            and lower(btrim(c.name)) = lower(btrim(p.first_name) || ' ' || btrim(p.last_name))
          order by c.last_registration desc nulls last, c.id limit 1))
        order by p.created_at, p.id)
      from public.profiles p join auth.users u on u.id = p.id
      where p.closed_at is null and p.role = 'player' and u.email_confirmed_at is not null
        -- or only in as far as bootcamp because of a spot they had, so an admin can still decide
        and (public.door(p.id) = 'waiting' or p.approved_for is distinct from 'bootcamp'
          and public.door(p.id) = 'bootcamp')), '[]'),
    'emails', coalesce((select jsonb_agg(jsonb_build_object('email', a.email, 'for', a.approved_for,
        'approved_on', (a.approved_at at time zone 'America/Los_Angeles')::date) order by a.approved_at desc, a.email)
      from public.approved_emails a), '[]'));
end;
$$;
revoke all on function public.admin_door() from public, anon;
grant execute on function public.admin_door() to authenticated, service_role;

-- The account an approved email was waiting for. Supabase confirms the address first, so nobody gets in with someone
-- else's. The name sorts last, after the profile is made and TeamUp is connected.
create function public.on_auth_user_approved() returns trigger
language plpgsql security definer set search_path = '' as $$
declare a public.approved_emails;
begin
  if new.email_confirmed_at is null then return null; end if;
  if tg_op = 'UPDATE' and old.email_confirmed_at is not null and old.email is not distinct from new.email then
    return null;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tsunami.approved_email:' || lower(btrim(new.email)), 0));
  delete from public.approved_emails e where e.email = lower(btrim(new.email)) returning * into a;
  if found and public.first_practice_at(new.id) is null then
    perform public.approve_account(new.id, a.approved_for, a.approved_by);
  end if;
  return null;
exception when others then
  raise warning 'The approval waiting for this email was not used for %: %', new.id, sqlerrm;
  return null;
end;
$$;
revoke all on function public.on_auth_user_approved() from public, anon, authenticated;
create trigger zzzzz_approved_email after insert or update of email, email_confirmed_at on auth.users
  for each row execute function public.on_auth_user_approved();
