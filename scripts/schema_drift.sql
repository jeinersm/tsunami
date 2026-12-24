-- Every object the app owns in this database, one JSON line each: {"name": ..., "definition": ...}.
-- scripts/schema_drift.py runs it on production and on a database built from the migrations and compares the two.
-- It reads the catalogs instead of a pg_dump because the text of a dump changes with the Postgres and pg_dump versions.
-- Read-only. Left out: Supabase's own schemas, and anything an extension installed.
-- An empty search path makes Postgres write every name with its schema.
set local search_path = '';

with app_schema as (
  select n.oid, n.nspname as name, n.nspacl as acl, n.nspowner as owner
  from pg_catalog.pg_namespace n
  where n.nspname = 'public'
     or (n.nspowner = current_user::regrole
         and n.nspname !~ '^pg_'
         and n.nspname not in ('information_schema', 'auth', 'cron', 'extensions', 'graphql', 'graphql_public', 'net',
                               'pgbouncer', 'realtime', 'storage', 'supabase_migrations', 'vault'))
), from_extension as (
  select classid, objid from pg_catalog.pg_depend where deptype = 'e'
), rel as (
  select c.*, format('%s.%s', s.name, c.relname) as name,
         case c.relkind when 'v' then 'view' when 'm' then 'materialized view' when 'S' then 'sequence'
                        when 'f' then 'foreign table' else 'table' end as kind
  from pg_catalog.pg_class c join app_schema s on s.oid = c.relnamespace
  where c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
    and not exists (select from from_extension e where e.classid = 'pg_catalog.pg_class'::regclass and e.objid = c.oid)
), fn as (
  select p.*, p.oid::regprocedure::text as name
  from pg_catalog.pg_proc p join app_schema s on s.oid = p.pronamespace
  where not exists (select from from_extension e where e.classid = 'pg_catalog.pg_proc'::regclass and e.objid = p.oid)
), typ as (
  select t.*, t.oid::regtype::text as name
  from pg_catalog.pg_type t join app_schema s on s.oid = t.typnamespace
  where t.typtype in ('e', 'd', 'r')
    and not exists (select from from_extension e where e.classid = 'pg_catalog.pg_type'::regclass and e.objid = t.oid)
), col as (
  select a.*, r.name || '.' || a.attname as name, r.relowner
  from pg_catalog.pg_attribute a join rel r on r.oid = a.attrelid
  where a.attnum > 0 and not a.attisdropped and r.relkind <> 'S'
), acl as (
  select 'schema ' || name as object, owner, coalesce(acl, pg_catalog.acldefault('n', owner)) as acl from app_schema
  union all
  select kind || ' ' || name, relowner,
         coalesce(relacl, pg_catalog.acldefault(case relkind when 'S' then 's'::"char" else 'r' end, relowner))
  from rel
  union all
  select 'column ' || name, relowner, attacl from col where attacl is not null
  union all
  select 'function ' || name, proowner, coalesce(proacl, pg_catalog.acldefault('f', proowner)) from fn
), default_acl as (
  -- What new objects get. Only this role's: Supabase manages its other roles' defaults.
  select case d.defaclobjtype when 'r' then 'tables' when 'S' then 'sequences' when 'f' then 'functions'
                              when 'T' then 'types' else 'schemas' end
         || case when s.oid is null then '' else ' in ' || s.name end as target,
         d.defaclrole as owner, d.defaclacl as acl
  from pg_catalog.pg_default_acl d left join app_schema s on s.oid = d.defaclnamespace
  where d.defaclrole = current_user::regrole and (d.defaclnamespace = 0 or s.oid is not null)
), object (name, definition) as (
  select 'schema ' || name, case when name = 'public' then '' else owner::regrole::text end from app_schema
  union all
  select kind || ' ' || name,
         concat_ws(E'\n', relowner::regrole, relpersistence, relrowsecurity, relforcerowsecurity, reloptions,
                   case when relkind in ('v', 'm') then pg_catalog.pg_get_viewdef(oid) end)
  from rel
  union all
  select 'sequence settings ' || r.name,
         concat_ws(' ', q.seqtypid::regtype, q.seqstart, q.seqincrement, q.seqmin, q.seqmax, q.seqcache, q.seqcycle)
  from pg_catalog.pg_sequence q join rel r on r.oid = q.seqrelid
  union all
  select 'column ' || c.name,
         concat_ws(E'\n', pg_catalog.format_type(c.atttypid, c.atttypmod), c.attnotnull, c.attidentity, c.attgenerated,
                   c.attcollation, pg_catalog.pg_get_expr(d.adbin, d.adrelid))
  from col c left join pg_catalog.pg_attrdef d on d.adrelid = c.attrelid and d.adnum = c.attnum
  union all
  select format('constraint %s on %s', k.conname, r.name),
         concat_ws(' ', pg_catalog.pg_get_constraintdef(k.oid), k.convalidated)
  from pg_catalog.pg_constraint k join rel r on r.oid = k.conrelid
  where k.contype in ('c', 'f', 'p', 'u', 'x')
  union all
  select 'index ' || i.indexrelid::regclass, concat_ws(' ', pg_catalog.pg_get_indexdef(i.indexrelid), i.indisvalid)
  from pg_catalog.pg_index i join rel r on r.oid = i.indrelid
  union all
  -- Including the app's own triggers on Supabase's tables, such as the one that makes a profile for a new account.
  select format('trigger %s on %s', t.tgname, t.tgrelid::regclass),
         concat_ws(' ', pg_catalog.pg_get_triggerdef(t.oid), t.tgenabled)
  from pg_catalog.pg_trigger t
  where not t.tgisinternal
    and (t.tgrelid in (select oid from rel) or t.tgfoid in (select oid from fn))
  union all
  select format('policy %s on %s', p.polname, r.name),
         concat_ws(E'\n', p.polcmd, p.polpermissive,
                   (select string_agg(case when x.role = 0 then 'everyone' else x.role::regrole::text end, ', '
                                      order by case when x.role = 0 then 'everyone' else x.role::regrole::text end)
                    from unnest(p.polroles) as x(role)),
                   'using ' || pg_catalog.pg_get_expr(p.polqual, p.polrelid),
                   'check ' || pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid))
  from pg_catalog.pg_policy p join rel r on r.oid = p.polrelid
  union all
  select 'function ' || name,
         concat_ws(E'\n', proowner::regrole, case when prokind <> 'a' then pg_catalog.pg_get_functiondef(oid) end)
  from fn
  union all
  select 'type ' || t.name,
         concat_ws(E'\n', t.typowner::regrole, t.typtype, t.typnotnull, t.typdefault,
                   case when t.typbasetype <> 0 then pg_catalog.format_type(t.typbasetype, t.typtypmod) end,
                   (select string_agg(e.enumlabel, ', ' order by e.enumsortorder)
                    from pg_catalog.pg_enum e where e.enumtypid = t.oid),
                   (select string_agg(pg_catalog.pg_get_constraintdef(k.oid), ', ' order by k.conname)
                    from pg_catalog.pg_constraint k where k.contypid = t.oid))
  from typ t
  union all
  select format('access for %s to %s', case when g.grantee = 0 then 'everyone' else g.grantee::regrole::text end,
                acl.object),
         string_agg(g.privilege_type || case when g.is_grantable then ' (can pass on)' else '' end, ', '
                    order by g.privilege_type)
  from acl cross join lateral pg_catalog.aclexplode(acl.acl) g
  where g.grantee not in (acl.owner, current_user::regrole)
  group by g.grantee, acl.object
  union all
  select format('default access for %s to new %s',
                case when g.grantee = 0 then 'everyone' else g.grantee::regrole::text end, d.target),
         string_agg(g.privilege_type, ', ' order by g.privilege_type)
  from default_acl d cross join lateral pg_catalog.aclexplode(d.acl) g
  where g.grantee <> d.owner
  group by g.grantee, d.target
  union all
  select 'comment on ' || o.name, o.text
  from (
    select kind || ' ' || name as name, pg_catalog.obj_description(oid, 'pg_class') as text from rel
    union all
    select 'column ' || name, pg_catalog.col_description(attrelid, attnum) from col
    union all
    select 'function ' || name, pg_catalog.obj_description(oid, 'pg_proc') from fn
  ) o
  where o.text is not null
)
select json_build_object('name', name, 'definition', definition) from object;
