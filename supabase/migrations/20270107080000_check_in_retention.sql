-- Check-in contacts, and the answers players gave ("injured", for example), are kept for a year. Until now the old ones
-- went only when staff recorded another contact. The nightly cleanup now deletes them too.
do $do$
declare source text := pg_get_functiondef('public.prune_old_records()'::regprocedure);
  ending text := $x$  return gone;$x$;
begin
  if strpos(source, ending) = 0 then raise exception 'The end of the nightly cleanup was not found.'; end if;
  execute replace(source, ending, $x$  delete from public.player_contacts
    where contacted_at < now() - interval '1 year';
  get diagnostics n = row_count; gone := gone || jsonb_build_object('check_ins', n);
$x$ || ending);
end $do$;
