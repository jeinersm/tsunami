-- USA Water Polo's free trial is only for people who have never had a membership, once each (James, January 2, 2027).
-- The list of what to finish before the water goes to everyone, so it no longer offers the trial. The app says who can
-- use it.
do $do$
declare source text := pg_get_functiondef('public.water_needs_text(text[], text)'::regprocedure);
  old_ constant text := 'a USA Water Polo membership or free trial';
begin
  if strpos(source, old_) = 0 then raise exception 'The membership words in water_needs_text were not found.'; end if;
  execute replace(source, old_, 'a current USA Water Polo membership');
end;
$do$;
