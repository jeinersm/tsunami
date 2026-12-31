-- A week after a new player's first practice, their host is asked whether they're coming back, unless they already
-- have. The host answers on Practices, and admins see the answer in the new player waitlist.
alter table public.player_intros
  add column host_asked_at timestamptz,
  add column host_answer text constraint player_intros_host_answer_check check (host_answer in ('yes', 'unsure', 'no'));

create function public.queue_host_questions() returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0; url text;
begin
  if not public.feature_enabled('waitlist_intake') then return 0; end if;
  select st.site_url into url from public.settings st where st.id = 1;
  for r in
    select i.user_id, i.host_id from public.player_intros i
    join public.profiles p on p.id = i.user_id and p.closed_at is null
    join public.profiles h on h.id = i.host_id and h.closed_at is null
    cross join lateral (select public.first_practice_at(i.user_id) as at) f
    where i.removed_at is null and i.host_asked_at is null
      and f.at between now() - interval '21 days' and now() - interval '7 days'
      and not exists (select 1 from public.signups s join public.practices n on n.id = s.practice_id
        where s.user_id = i.user_id and s.status = 'confirmed' and not s.no_show and not n.cancelled
          and n.kind <> 'event' and n.starts_at > f.at and n.ends_at <= now())
    order by i.user_id
    for update of i skip locked
  loop
    update public.player_intros set host_asked_at = now() where user_id = r.user_id;
    -- No name in the message: a phone alert can show on a locked screen.
    perform public.queue_email(r.host_id, 'host_question', 'Is your new player coming back?',
      'It''s been a week since the first practice of a new player you''re hosting, and they haven''t been back yet.'
        || chr(10) || chr(10) || 'Say hello and ask how it went. Then tell us with one tap, on Practices: '
        || url || '/#practices');
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.queue_host_questions() from public, anon, authenticated;

-- The open questions for the signed-in host, for three weeks after each was asked.
create function public.my_host_questions() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if not public.feature_enabled('waitlist_intake')
     or not coalesce((select t.can_sign_up from public.tier_of(me, now()) t), true) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', i.user_id, 'name', public.person_name(i.user_id),
      'email', p.email, 'answer', i.host_answer, 'next_at', (select min(n.starts_at) from public.signups s
        join public.practices n on n.id = s.practice_id where s.user_id = i.user_id and s.status = 'confirmed'
          and not n.cancelled and n.kind <> 'event' and n.starts_at > now())) order by i.host_asked_at, i.user_id)
    from public.player_intros i join public.profiles p on p.id = i.user_id and p.closed_at is null
    where i.host_id = me and i.removed_at is null and i.host_asked_at > now() - interval '21 days'), '[]');
end;
$$;
revoke all on function public.my_host_questions() from public, anon;
grant execute on function public.my_host_questions() to authenticated;

create function public.answer_host_question(p_user uuid, p_answer text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_answer is null or p_answer not in ('yes', 'unsure', 'no') then
    raise exception 'Choose one of the answers listed.';
  end if;
  perform public.require_feature('waitlist_intake', 'New player waitlist sign-ups');
  update public.player_intros set host_answer = p_answer
    where user_id = p_user and host_id = auth.uid() and removed_at is null
      and host_asked_at > now() - interval '21 days';
  if not found then raise exception 'There is no question to answer.'; end if;
end;
$$;
revoke all on function public.answer_host_question(uuid, text) from public, anon;
grant execute on function public.answer_host_question(uuid, text) to authenticated;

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
select pg_temp.change('public.coach_new_players()', $a$'practice', public.new_player_practice(i.user_id),$a$,
  $b$'practice', public.new_player_practice(i.user_id), 'host_answer', i.host_answer,$b$);
select pg_temp.change('public.coach_set_new_player_host(uuid,uuid)', 'set host_id = p_host where',
  'set host_id = p_host, host_answer = null where');
select pg_temp.change('public.my_club_records()', '''has_host'', i.host_id is not null)',
  '''has_host'', i.host_id is not null, ''host_said_coming_back'', i.host_answer)');
drop function pg_temp.change(regprocedure, text, text);

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('host-questions', '11 18 * * *', 'select public.queue_host_questions()');
  end if;
end;
$$;
