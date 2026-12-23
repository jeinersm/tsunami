-- Minimal stand-in for Supabase's auth schema and roles, for local Postgres tests only.
-- Used by tests/db_test.sql and tests/functions/*.ts. Never run this on a real Supabase project.

do $$ begin
  create role anon nologin; exception when duplicate_object or unique_violation then null; end $$;
do $$ begin
  create role authenticated nologin; exception when duplicate_object or unique_violation then null; end $$;
do $$ begin
  create role service_role nologin; exception when duplicate_object or unique_violation then null; end $$;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}'::jsonb,
  raw_app_meta_data jsonb default '{}'::jsonb, email_confirmed_at timestamptz default now(), created_at timestamptz default now());
-- Same definitions as Supabase: the user id and the whole token (with its `aal` two-step level) come from the request.
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                  (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim', true), ''),
                  nullif(current_setting('request.jwt.claims', true), ''))::jsonb $$;
grant usage on schema auth to authenticated, anon, service_role;
grant usage on schema public to authenticated, anon, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
-- Like Supabase, every new function in public is callable by anon and authenticated unless a migration revokes it.
-- Without this line the tests would pass while the real project left a function open.
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
