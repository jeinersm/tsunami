-- Four small fixes from the tenth bug hunt: what happens to someone walking in with a newcomer, and to someone watching
-- a teammate, when one of them gives up their spot, when goalies are asked, and closing an account at the same moment
-- as a credit or membership is given.

-- ---- The newcomer isn't coming, or stopped asking ----
-- The teammate who offered would wait in the lobby for nobody. No name in the message: it can show on a locked screen.
create function public.walk_is_off() returns trigger
language plpgsql security definer set search_path = '' as $$
declare practice uuid; url text; title_ constant text := 'You don''t need to meet anyone in the lobby';
  says constant text := 'The new player you offered to walk in with isn''t coming or doesn''t need it anymore. '
    'Thank you for offering.';
begin
  if old.walker is null or (tg_op = 'UPDATE' and new.wants_walk) then return null; end if;
  select p.id into practice from public.signups s join public.practices p on p.id = s.practice_id
    join public.signups w on w.practice_id = p.id and w.user_id = old.walker and w.status = 'confirmed'
    where s.id = old.signup_id and not p.cancelled and p.starts_at > now();
  if practice is null then return null; end if;
  if exists (select 1 from public.push_subscriptions where user_id = old.walker) then
    perform public.queue_push(old.walker, 'walk_in_with', title_, says, '/#practice-' || practice);
  else
    select st.site_url into url from public.settings st where st.id = 1;
    perform public.queue_email(old.walker, 'walk_in_with', title_,
      says || chr(10) || chr(10) || url || '/#practice-' || practice, practice);
  end if;
  return null;
end;
$$;
revoke all on function public.walk_is_off() from public, anon, authenticated;
create trigger walk_is_off after delete or update of wants_walk on public.first_practice_news for each row
  execute function public.walk_is_off();

-- ---- Someone gives up their spot ----
-- As before, a newcomer hears when the teammate they'd walk in with can't come. Now the other way around works too, and
-- someone who asked a teammate to watch one thing sees that they can't, so they can ask someone else.
create or replace function public.walker_left() returns trigger
language plpgsql security definer set search_path = '' as $$
declare left_out uuid; asked record; ahead boolean;
begin
  for left_out in
    update public.first_practice_news n set walker = null
      from public.signups s where s.id = n.signup_id and s.practice_id = old.practice_id and n.walker = old.user_id
      returning n.signup_id
  loop
    if exists (select 1 from public.signups s join public.practices p on p.id = s.practice_id
      where s.id = left_out and s.status = 'confirmed' and not p.cancelled and p.starts_at > now()) then
      perform public.tell_about_walker(left_out, false);
    end if;
  end loop;
  update public.first_practice_news set wants_walk = false, walker = null where signup_id = old.id and wants_walk;

  select not p.cancelled and p.starts_at > now() into ahead from public.practices p where p.id = old.practice_id;
  if not ahead then return null; end if;
  delete from public.watch_requests w
    where w.practice_id = old.practice_id and w.user_id = old.user_id and w.status <> 'told';
  for asked in
    update public.watch_requests w set status = 'not_now'
      where w.practice_id = old.practice_id and w.watcher_id = old.user_id and w.status in ('asked', 'watching')
      returning w.user_id, w.topic
  loop
    perform public.queue_push(asked.user_id, 'watch_answer', public.short_name(old.user_id) || ' can''t watch for you',
      asked.topic, '/#level-up/watch');
  end loop;
  return null;
end;
$$;

-- A page left open could still say yes after the teammate gave up their spot, and someone could be asked in the moment
-- they gave it up. Both now hold the practice, then the spots, until they're done.
do $do$
declare source text := pg_get_functiondef('public.answer_watch(uuid, boolean)'::regprocedure);
  part text := $x$  update public.watch_requests set status = case when p_yes$x$;
begin
  if strpos(source, part) = 0 then raise exception 'The text to change in answer_watch was not found.'; end if;
  execute replace(source, part, $x$  if p_yes then
    perform 1 from public.practices p join public.watch_requests r on r.practice_id = p.id
      where r.id = p_id and r.watcher_id = me for key share of p;
    perform 1 from public.signups s join public.watch_requests r on r.practice_id = s.practice_id
      where r.id = p_id and r.watcher_id = me and s.user_id = me and s.status = 'confirmed' for share of s;
    if not found and exists (select 1 from public.watch_requests r
      where r.id = p_id and r.watcher_id = me and r.status <> 'told') then
      raise exception 'Book a spot in that practice first.';
    end if;
  end if;
$x$ || part);

  source := pg_get_functiondef('public.ask_to_watch(uuid, uuid, text, text)'::regprocedure);
  part := $x$  select w.status into before from public.watch_requests w$x$;
  if strpos(source, part) = 0 then raise exception 'The text to change in ask_to_watch was not found.'; end if;
  execute replace(source, part, $x$  perform 1 from public.practices p where p.id = p_practice for key share;
  perform 1 from public.signups s
    where s.practice_id = p_practice and s.user_id in (me, p_watcher) and s.status = 'confirmed'
    order by s.id for share;
  if (select count(*) from public.signups s where s.practice_id = p_practice and s.user_id in (me, p_watcher)
      and s.status = 'confirmed') < 2 then
    raise exception 'Choose someone who is going to that practice.';
  end if;
$x$ || part);
end;
$do$;

-- The same for what is waiting now.
delete from public.watch_requests w using public.practices p
  where p.id = w.practice_id and p.starts_at > now() and w.status <> 'told' and not exists (select 1
    from public.signups s where s.practice_id = w.practice_id and s.user_id = w.user_id and s.status = 'confirmed');
update public.watch_requests w set status = 'not_now' from public.practices p
  where p.id = w.practice_id and p.starts_at > now() and w.status in ('asked', 'watching') and not exists (select 1
    from public.signups s where s.practice_id = w.practice_id and s.user_id = w.watcher_id and s.status = 'confirmed');

-- ---- A practice needs a goalie ----
-- Each practice asks once, so it waits until booking is open, and asks only players who can book it by then.
do $do$
declare source text := pg_get_functiondef('public.queue_goalie_calls()'::regprocedure);
  practice constant text := $x$      and public.spots_taken(p.id, 'goalie') < least(2, p.goalie_cap)$x$;
  player constant text := $x$        and coalesce(public.cohort_limit(f.id, pr.id) <> 'only', true)$x$;
begin
  if strpos(source, practice) = 0 or strpos(source, player) = 0 then
    raise exception 'The text to change in queue_goalie_calls was not found.';
  end if;
  source := replace(source, practice, '      and p.opens_at <= now()' || chr(10) || practice);
  execute replace(source, player, player || chr(10) || '        and public.opens_for(f.id, pr.id) <= now()');
end;
$do$;

-- ---- Closing an account while its credits or membership change ----
-- Closing holds the practices and then the profile. A credit or membership is saved on the profile and then looks at
-- the practices, so at the same moment each could wait for the other until Postgres stopped one. Membership changes
-- already take the member's own lock before anything else (lock_member). Closing and giving credits now do too.
do $do$
declare source text; part text; fix record;
begin
  for fix in select * from (values
    ('public.close_account(uuid)', $x$  -- The same lock order as every signup change: $x$),
    ('public.coach_grant_credits(uuid, text[], integer, date, text, text)',
      $x$  insert into public.credits $x$)
  ) as v(name, before_)
  loop
    source := pg_get_functiondef(fix.name::regprocedure);
    part := fix.before_;
    if strpos(source, part) = 0 then raise exception 'The text to change in % was not found.', fix.name; end if;
    execute replace(source, part, '  perform public.lock_member(p_user);' || chr(10) || part);
  end loop;
end;
$do$;
