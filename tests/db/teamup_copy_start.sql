-- What teamup_copy_fixes.sql and teamup_copy_review.sql start from: made-up reports, uploaded as an admin does, so the
-- records look like the live ones. Everyone's came from a report, two people can share an address, and a report files
-- both under it.
\set CF_ADMIN f9960000-0000-0000-0000-000000000001
\set CF_A f9960000-0000-0000-0000-000000000002
\set CF_B f9960000-0000-0000-0000-000000000003
\set CF_C f9960000-0000-0000-0000-000000000004
\set CF_D f9960000-0000-0000-0000-000000000005
\set CF_P f9960000-0000-0000-0000-000000000011
\set CF_Q f9960000-0000-0000-0000-000000000012
\set CF_R f9960000-0000-0000-0000-000000000013
\set CF_PAST f9960000-0000-0000-0000-000000000014
delete from teamup.attendances where true;
delete from teamup.events where true;
delete from teamup.customer_numbers where true;
update public.practices set cancelled = true where starts_at > now() and not cancelled;
-- Days no other test uses: one left behind within 90 minutes of a class would be taken for it.
insert into public.practices (id, title, starts_at, ends_at, field_cap, goalie_cap)
  select ('f9960000-0000-0000-0000-00000000001' || n)::uuid, 'MLK Pool', x.at, x.at + interval '90 minutes', 60, 2
  from generate_series(1, 4) n, lateral (select case when n = 4
    then (public.pacific_today() - 3 + time '07:00') at time zone 'America/Los_Angeles'
    else (public.pacific_today() + 48 + n + time '07:00') at time zone 'America/Los_Angeles' end as at) x;
select starts_at as cf_p_at from public.practices where id = :'CF_P' \gset
select starts_at as cf_q_at from public.practices where id = :'CF_Q' \gset

\ir teamup_copy_helpers.sql
-- An account whose address is confirmed: name.copy@example.test.
create function pg_temp.member(p_id uuid, p_first text, p_last text default 'Copy', p_email text default null)
returns void language plpgsql security definer as $$
begin
  perform pg_temp.acct(p_id, p_first, p_last, date '1990-01-01');
  update auth.users set email = coalesce(p_email, lower(p_first) || '.copy@example.test'), email_confirmed_at = now()
    where id = p_id;
  update public.profiles set email = coalesce(p_email, lower(p_first) || '.copy@example.test') where id = p_id;
end $$;
create function pg_temp.at(p_n int) returns text language sql security definer as $$
  select starts_at::text from public.practices where id = ('f9960000-0000-0000-0000-00000000001' || p_n)::uuid $$;
-- A row of the attendances report. TeamUp writes who, which address, which class and how it went.
create function pg_temp.went(p_who text, p_n int, p_status text default 'Registered', p_name text default null,
  p_membership text default '') returns jsonb language sql as $$
  select jsonb_build_object('Customer', coalesce(p_name, initcap(p_who) || ' Copy'), 'Email',
    p_who || '.copy@example.test', 'Class Type', 'Practice', 'Venue', 'MLK Pool', 'Status', p_status,
    'Membership', p_membership, 'Event Starts At', pg_temp.at(p_n)) $$;
create function pg_temp.report(p_kind text, p_rows jsonb[]) returns jsonb language plpgsql security definer as $$
declare r jsonb;
begin
  perform pg_temp.as_user('f9960000-0000-0000-0000-000000000001');
  r := public.coach_teamup_import(p_kind, to_jsonb(p_rows), true);
  perform public.coach_teamup_sync();
  perform pg_temp.as_user(null);
  return r;
end $$;
create function pg_temp.crowd_went(p_n int, p_from int, p_to int) returns jsonb[] language sql as $$
  select array_agg(pg_temp.went('p' || n, p_n)) from generate_series(p_from, p_to) n $$;
-- The classes, and everyone from p<from> to p<to> signed up for one.
create function pg_temp.evs(p_more jsonb default '{}') returns jsonb[] language sql as $$
  select array_agg(pg_temp.ev(n, pg_temp.at(n), p_more)) from generate_series(1, 4) n $$;
create function pg_temp.crowd(p_event int, p_from int, p_to int) returns jsonb[] language sql as $$
  select coalesce(array_agg(pg_temp.att(1000 * p_event + n, p_event, 'p' || n)), '{}')
  from generate_series(p_from, p_to) n $$;
create function pg_temp.shown() returns jsonb language plpgsql security definer as $$
declare r jsonb;
begin
  perform pg_temp.as_user('f9960000-0000-0000-0000-000000000001');
  r := public.coach_teamup_copy();
  perform pg_temp.as_user(null);
  return r;
end $$;
-- An admin looks at a check, starts it, and the first copy says the same. What the check showed.
create function pg_temp.go(p_events jsonb[], p_attendances jsonb[]) returns jsonb language plpgsql
security definer as $$
declare saw jsonb;
begin
  perform pg_temp.as_user('f9960000-0000-0000-0000-000000000001');
  saw := pg_temp.start_copy(p_events, p_attendances);
  perform pg_temp.as_user(null);
  perform pg_temp.copy(p_events, p_attendances);
  return saw;
end $$;
-- An admin agrees to what Setup shows.
create function pg_temp.accept() returns void language plpgsql security definer as $$
declare k text := pg_temp.shown() -> 'held' ->> 'key';
begin
  perform pg_temp.as_user('f9960000-0000-0000-0000-000000000001');
  perform public.coach_accept_teamup_copy(k);
  perform pg_temp.as_user(null);
end $$;
create function pg_temp.pushed(p_user uuid, p_kind text) returns bigint language sql security definer as $$
  select count(*) from public.push_outbox where user_id = p_user and kind = p_kind $$;
create function pg_temp.sent() returns bigint language sql security definer as $$
  select (select count(*) from public.email_outbox) + (select count(*) from public.push_outbox)
    + (select count(*) from public.club_news) $$;
-- Whose record TeamUp's number for someone is on.
create function pg_temp.whose(p_who text) returns text language sql security definer as $$
  select c.name || coalesce('/' || c.email, '') || case when c.linked_user is not null then '/linked' else '' end
  from teamup.customer_numbers k join teamup.customers c on c.id = k.customer where k.number = pg_temp.num(p_who) $$;
grant execute on all functions in schema pg_temp to public;

select pg_temp.acct(:'CF_ADMIN', 'Ada', 'Admin', date '1990-01-01');
update public.profiles set role = 'admin' where id = :'CF_ADMIN';
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (:'CF_ADMIN', 'https://push.example.test/ada', 'x', 'x');
