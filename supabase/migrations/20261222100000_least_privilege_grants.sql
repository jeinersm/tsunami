-- Least privilege for signed-out visitors (anon) and signed-in players (authenticated): gold star plan F21.
-- Supabase's default grants gave both roles TRUNCATE, TRIGGER and REFERENCES on the first tables (001). Neither role
-- ever needs them: the site's API never sends those commands, and TRUNCATE is not covered by row level security, so
-- keeping them only widens what a future mistake could expose. Revoke them on every table in the app's schemas, and
-- stop new tables in public from getting them. tests/db_test.sql ("architecture rules") keeps it that way.
do $$
declare t regclass;
begin
  for t in select c.oid::regclass from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname in ('public', 'teamup', 'usawp') and c.relkind in ('r', 'p')
  loop
    execute format('revoke truncate, trigger, references on table %s from anon, authenticated', t);
  end loop;
end $$;

alter default privileges for role postgres in schema public
  revoke truncate, trigger, references on tables from anon, authenticated;
