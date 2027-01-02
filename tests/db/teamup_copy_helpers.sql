-- What teamup_copy.sql and teamup_copy_fixes.sql share: made-up answers from TeamUp, and saving one.
create function pg_temp.ev(p_id int, p_at text, p_more jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('id', p_id, 'class_type', 'Practice', 'starts_at', p_at, 'ends_at',
    p_at::timestamptz + interval '90 minutes', 'venue', 'MLK Pool', 'cancelled', false, 'max_spots', 20, 'taken', 0,
    'waiting', 0, 'url', 'https://goteamup.com/p/1/e/' || p_id) || p_more $$;
create function pg_temp.att(p_id int, p_event int, p_who text, p_status text default 'registered',
  p_place int default null)
returns jsonb language sql as $$
  select jsonb_build_object('id', p_id, 'event', p_event, 'customer', p_id, 'email', p_who || '.copy@example.test',
    'name', initcap(p_who) || ' Copy', 'status', p_status, 'place', p_place) $$;
-- One copy, as the Edge Function saves it. A refused answer is an error here; pg_temp.twice gives the same one again.
create function pg_temp.copy(p_events jsonb[], p_attendances jsonb[]) returns jsonb language plpgsql
security definer as $$
declare r jsonb;
begin
  update teamup.copy set tried_at = coalesce(tried_at, now()) where true;
  r := public.teamup_copy_apply((select tried_at::text from teamup.copy), now() - interval '14 days',
    now() + interval '60 days', to_jsonb(p_events), to_jsonb(p_attendances));
  if r ? 'refused' then raise exception '%', r ->> 'refused'; end if;
  return r;
end $$;
create function pg_temp.twice(p_events jsonb[], p_attendances jsonb[]) returns jsonb language plpgsql
security definer as $$
begin
  update teamup.copy set tried_at = coalesce(tried_at, now()) where true;
  perform public.teamup_copy_apply((select tried_at::text from teamup.copy), now() - interval '14 days',
    now() + interval '60 days', to_jsonb(p_events), to_jsonb(p_attendances));
  -- Long enough later that a canceled class isn't being replaced.
  update teamup.events set cancelled_since = cancelled_since - interval '30 minutes' where not cancelled;
  return pg_temp.copy(p_events, p_attendances);
end $$;
-- An admin asks what it would do, hears back, and starts it.
create function pg_temp.start_copy(p_events jsonb[], p_attendances jsonb[]) returns jsonb language plpgsql
security definer as $$
declare saw jsonb;
begin
  perform public.coach_set_teamup_address('https://goteamup.com/p/1');
  perform public.coach_try_teamup_copy();
  perform pg_temp.copy(p_events, p_attendances);
  saw := public.coach_teamup_copy() -> 'trial';
  perform public.coach_set_teamup_copy(true, saw ->> 'key');
  return saw;
end $$;
create function pg_temp.spot(p_practice uuid, p_user uuid) returns text language sql as $$
  select string_agg(status::text || coalesce('/' || cancel_reason, '')
    || case when late_cancel then '/late' else '' end,
    ' ' order by (status = 'cancelled') desc)
  from public.signups where practice_id = p_practice and user_id = p_user $$;

grant execute on function pg_temp.copy(jsonb[], jsonb[]), pg_temp.twice(jsonb[], jsonb[]),
  pg_temp.start_copy(jsonb[], jsonb[]), pg_temp.ev(int, text, jsonb),
  pg_temp.att(int, int, text, text, int) to public;
