-- Someone who answers a check-in with "injured" is asked whether they'd like to come to socials while they heal.
-- Coaches see the answer beside the first one, and it is deleted with it.
alter table public.player_contacts add column wants_socials boolean;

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

select pg_temp.change('public.my_check_in()', $a$'answer', c.answer,$a$,
  $b$'answer', c.answer, 'socials', c.wants_socials,$b$);
select pg_temp.change('public.answer_check_in(text)', 'set answer = p_answer, answered_at = now()',
  'set answer = p_answer, answered_at = now(),
    wants_socials = case when p_answer = ''injured'' then wants_socials end');
select pg_temp.change('public.my_data()', $a$'answered_at', c.answered_at)$a$,
  $b$'answered_at', c.answered_at,
                                          'wants_socials', c.wants_socials)$b$);
drop function pg_temp.change(regprocedure, text, text);

create function public.answer_socials(p_yes boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.player_contacts;
begin
  perform public.require_feature('attrition_radar', 'Check-in lists');
  c := public.open_check_in(auth.uid());
  if c.answer is distinct from 'injured' then raise exception 'Tell us you''re injured first.'; end if;
  update public.player_contacts set wants_socials = p_yes where id = c.id;
end;
$$;
revoke all on function public.answer_socials(boolean) from public, anon;
grant execute on function public.answer_socials(boolean) to authenticated;

do $do$
declare source text := pg_get_functiondef('public.coach_checkin_radar()'::regprocedure); changed text;
begin
  changed := replace(source, 'answer text)', 'answer text, wants_socials boolean)');
  changed := replace(changed, 'k.answer' || chr(10), 'k.answer, k.wants_socials' || chr(10));
  changed := replace(changed, 'as answer from', 'as answer, (select a.wants_socials from public.player_contacts a'
    || ' where a.user_id = f.person and a.contacted_at > f.last_at and a.answer is not null'
    || ' order by a.answered_at desc limit 1) as wants_socials from');
  if strpos(changed, 'wants_socials boolean)') = 0 or strpos(changed, 'k.wants_socials') = 0
      or strpos(changed, 'as wants_socials from') = 0 then
    raise exception 'The check-in list was not found.';
  end if;
  drop function public.coach_checkin_radar();
  execute changed;
end;
$do$;
revoke all on function public.coach_checkin_radar() from public, anon;
grant execute on function public.coach_checkin_radar() to authenticated;
