-- A player who gets a check-in message can answer with one tap. Coaches see the answer in the check-in list. It is
-- deleted with the contact: after a year, or when the account closes.
alter table public.player_contacts
  add column answer text constraint player_contacts_answer_check check (answer in ('soon', 'not_season', 'injured')),
  add column answered_at timestamptz;

-- The message a player can answer: the latest one since their last practice, here or in TeamUp, for a year.
create function public.open_check_in(p_user uuid) returns public.player_contacts
language sql stable security definer set search_path = '' as $$
  select c from public.player_contacts c
  where c.user_id = p_user and c.contacted_at > now() - interval '1 year'
    and not exists (select 1 from public.attendance_sessions(c.contacted_at) s
      where s.kind <> 'event' and s.starts_at > c.contacted_at and 'u:' || p_user = any (s.people))
  order by c.contacted_at desc, c.id limit 1
$$;
revoke all on function public.open_check_in(uuid) from public, anon, authenticated;

create function public.my_check_in() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c public.player_contacts;
begin
  if not public.feature_enabled('attrition_radar') then return null; end if;
  c := public.open_check_in(auth.uid());
  if c.id is null then return null; end if;
  return jsonb_build_object('answer', c.answer, 'from',
    (select nullif(btrim(f.first_name || case when f.last_name <> '' then ' ' || left(f.last_name, 1) || '.'
       else '' end), '') from public.profiles f where f.id = c.contacted_by and f.closed_at is null));
end;
$$;
revoke all on function public.my_check_in() from public, anon;
grant execute on function public.my_check_in() to authenticated;

create function public.answer_check_in(p_answer text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); c public.player_contacts; url text;
begin
  if p_answer is null or p_answer not in ('soon', 'not_season', 'injured') then
    raise exception 'Choose one of the answers listed.';
  end if;
  perform public.require_feature('attrition_radar', 'Check-in lists');
  c := public.open_check_in(me);
  if c.id is null then raise exception 'There is no message to answer.'; end if;
  update public.player_contacts set answer = p_answer, answered_at = now() where id = c.id;
  if c.answered_at is null and c.contacted_by is not null then
    select st.site_url into url from public.settings st where st.id = 1;
    perform public.queue_email(c.contacted_by, 'check_in_answer', public.person_name(me) || ' answered your check-in',
      public.person_name(me) || ' answered the message you sent. See the answer in Reports, under Check-in radar: '
      || url || '/#coach/reports');
  end if;
end;
$$;
revoke all on function public.answer_check_in(text) from public, anon;
grant execute on function public.answer_check_in(text) to authenticated;

-- The list coaches see gains the answer. Everything else in it stays as it is now.
do $do$
declare source text := pg_get_functiondef('public.coach_checkin_radar()'::regprocedure); changed text;
begin
  changed := replace(source, 'no_contact boolean)', 'no_contact boolean, answer text)');
  changed := replace(changed, 'p.no_check_ins is not null' || chr(10),
    'p.no_check_ins is not null, k.answer' || chr(10));
  changed := replace(changed, 'select c.contacted_at, c.contacted_by from',
    -- A coach can write again before the player does, so this is their latest answer to any of those messages.
    'select c.contacted_at, c.contacted_by, (select a.answer from public.player_contacts a'
      || ' where a.user_id = f.person and a.contacted_at > f.last_at and a.answer is not null'
      || ' order by a.answered_at desc limit 1) as answer from');
  if strpos(changed, 'answer text)') = 0 or strpos(changed, 'k.answer') = 0
      or strpos(changed, 'as answer from') = 0 then
    raise exception 'The check-in list was not found.';
  end if;
  drop function public.coach_checkin_radar();
  execute changed;
end;
$do$;
revoke all on function public.coach_checkin_radar() from public, anon;
grant execute on function public.coach_checkin_radar() to authenticated;

do $do$
declare source text := pg_get_functiondef('public.my_data()'::regprocedure);
  records constant text := $sql$'club_records', public.my_club_records(),$sql$;
begin
  if strpos(source, records) = 0 then raise exception 'The club records in the data export were not found.'; end if;
  execute replace(source, records, records || $sql$
    'check_ins', coalesce((
      select jsonb_agg(jsonb_build_object('contacted_at', c.contacted_at, 'answer', c.answer,
                                          'answered_at', c.answered_at) order by c.contacted_at desc)
      from public.player_contacts c where c.user_id = me), '[]'::jsonb),$sql$);
end;
$do$;
