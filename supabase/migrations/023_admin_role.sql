-- 023: a second staff level, "admin". Its own file because Postgres can't use a new enum value inside the transaction
-- that adds it, and 024 uses it straight away.
alter type public.app_role add value if not exists 'admin';
