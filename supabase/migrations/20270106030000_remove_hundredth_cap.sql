-- Takes out caps for 100 practices (20270106012000): the club isn't giving any. The switch was never on, so nobody had
-- answered. The milestone card for the 100th practice stays (my_season).

do $do$
declare source text := pg_get_functiondef('public.feature_defaults()'::regprocedure);
  part text := E',\n    "hundredth_cap": false';
begin
  -- Refuses to delete an answer someone gave.
  if exists (select 1 from public.hundredth_caps) then
    raise exception 'Players have answers saved about their caps.';
  end if;
  if strpos(source, part) = 0 then raise exception 'The switch for the caps was not found.'; end if;
  execute replace(source, part, '');
  source := pg_get_functiondef('public.my_club_records()'::regprocedure);
  part := $x$
    select 'Hundredth practice cap' as title, coalesce(h.answered_at, h.given_at) as at, jsonb_build_object(
      'record', 'Hundredth practice cap', 'answer', h.fuss, 'given_at', h.given_at) as record
    from public.hundredth_caps h where h.user_id = auth.uid()
    union all$x$;
  if strpos(source, part) = 0 then raise exception 'The caps in the data export were not found.'; end if;
  execute replace(source, part, '');
end;
$do$;

drop trigger forget_closed_hundredth_cap on public.profiles;
drop function public.forget_closed_hundredth_cap();
drop function public.staff_give_hundredth_cap(uuid, boolean);
drop function public.staff_hundredth_caps(uuid);
drop function public.set_my_hundredth_cap(text);
drop function public.my_hundredth_cap();
drop function public.practice_totals(integer, uuid);
drop table public.hundredth_caps;
