-- 036: TeamUp's names, as a person reads them.
-- James, Dec 16: "course registration"/"class registration" is not useful information. TeamUp words every booking
-- that way because of how the platform works; those are really practices, and Olympic Club is a tournament.
-- What is stored stays exactly as TeamUp exported it (re-imports and Download my data are unchanged); only what the
-- history screens show is cleaned:
--   "Class Registration: Water Polo Practice at CCSF on Thursday, May 4, 2023, 7 p.m."  -> "Practice at CCSF on ..."
--   "Class Registration: Goalie - Water Polo Practice at ..."                          -> "Practice (goalie) at ..."
--   "Class Registration: Olympic Club at Olympic Club on Sunday, Jan. 18, 2026, ..."   -> "Olympic Club tournament on ..."
--   "Course Registration: Olympic Club"                                                -> "Olympic Club tournament"
--   "Membership Purchase: Monthly Membership - Recurring (SF Tsunami Water Polo)"      -> "Monthly Membership - Recurring"
-- Sessions read "Practice" or "Olympic Club tournament"; a goalie session already says Goalie beside it.

-- One item of a TeamUp invoice.
create or replace function teamup.nice_part(p text) returns text
language sql immutable set search_path = pg_catalog as $$
  select case
    when x is null then null
    when x ~* '^goalies?\s*-\s*water polo practice' then regexp_replace(x, '^goalies?\s*-\s*water polo practice', 'Practice (goalie)', 'i')
    when x ~* '^water polo practice' then regexp_replace(x, '^water polo practice', 'Practice', 'i')
    when x ~* '^goalies?\s*-\s*olympic club' then regexp_replace(x, '^goalies?\s*-\s*olympic club(\s+at\s+olympic club)?', 'Olympic Club tournament (goalie)', 'i')
    when x ~* '^olympic club' then regexp_replace(x, '^olympic club(\s+at\s+olympic club)?', 'Olympic Club tournament', 'i')
    else x end
  from (select regexp_replace(regexp_replace(btrim(p), '^(class registration|course registration|membership purchase)\s*:\s*', '', 'i'),
                              '\s*\(SF Tsunami Water Polo\)\s*$', '', 'i') as x) s;
$$;

-- A whole TeamUp invoice description. Some bought two things at once, joined with a comma ("Class Registration: ...,
-- Membership Purchase: ..."): each part is cleaned and they are joined with "; ".
create or replace function teamup.nice_item(p text) returns text
language sql immutable set search_path = pg_catalog as $$
  select string_agg(teamup.nice_part(part), '; ' order by n)
  from regexp_split_to_table(btrim(p), ',\s*(?=(class registration|course registration|membership purchase)\s*:)', 'i')
       with ordinality t(part, n);
$$;

-- A TeamUp session's name in a history list ("Practice", "Olympic Club tournament", a bootcamp's own name).
create or replace function teamup.session_name(p text) returns text
language sql immutable set search_path = pg_catalog as $$
  select regexp_replace(teamup.nice_item(coalesce(nullif(btrim(p), ''), 'Session')), '\s*\(goalie\)', '', 'i');
$$;

revoke all on function teamup.nice_part(text), teamup.nice_item(text), teamup.session_name(text) from public, anon, authenticated;

-- Unchanged from 021 except that names go through teamup.session_name and teamup.nice_item.
create or replace function teamup.history_parts(p_emails text[], p_user uuid) returns jsonb
language sql stable security definer set search_path = public, teamup as $$
  select jsonb_build_object(
    'sessions', coalesce((select jsonb_agg(jsonb_build_object('source', 'teamup', 'starts_at', a.starts_at,
          'what', teamup.session_name(a.class_type), 'venue', a.venue, 'role', a.role,
          'status', teamup.session_status(a.status, a.starts_at),
          'paid_with', nullif(concat_ws(': ', nullif(a.booking_method, ''), nullif(a.membership, '')), ''), 'amount_cents', null)
        order by a.starts_at desc)
      from teamup.attendances a
      where a.email = any (p_emails) and a.starts_at is not null
        and not exists (select 1 from public.signups s
                        where p_user is not null and s.user_id = p_user and s.practice_id = a.practice_id and s.from_teamup)), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('source', 'teamup', 'at', coalesce(i.payment_at, i.invoice_date::timestamptz),
          'description', coalesce(teamup.nice_item(i.description), ''), 'kind', 'teamup', 'amount_cents', coalesce(i.total_cents, 0),
          'refunded_cents', coalesce(i.refunds_cents, 0), 'status', lower(coalesce(i.status, '')), 'receipt_url', null)
        order by coalesce(i.payment_at, i.invoice_date::timestamptz) desc nulls last)
      from teamup.invoices i where i.email = any (p_emails)), '[]'::jsonb),
    'teamup_memberships', coalesce((select jsonb_agg(jsonb_build_object('membership', m.membership, 'type', m.type,
          'status', m.status, 'start_date', m.start_date, 'expiration_date', m.expiration_date)
        order by m.start_date desc nulls last)
      from teamup.memberships m where m.email = any (p_emails)), '[]'::jsonb));
$$;

-- Unchanged from 021 except that the app's own Olympic Club sessions read "Olympic Club tournament" too.
create or replace function public.history_for(p_user uuid) returns jsonb
language sql stable security definer set search_path = public, teamup as $$
  with app as (
    select jsonb_build_object('source', 'app', 'starts_at', pr.starts_at,
      'what', case pr.kind when 'event' then coalesce(nullif(pr.name, ''), 'Event')
                           when 'bootcamp' then coalesce(nullif(pr.name, ''), 'Bootcamp')
                           when 'olympic_club' then 'Olympic Club tournament'
                           else 'Practice' end,
      'venue', pr.title, 'role', s.role,
      'status', case
        when s.status = 'cancelled' and s.cancel_reason = 'practice_cancelled' then 'session cancelled'
        when pr.cancelled and s.status <> 'cancelled' then 'session cancelled'
        when s.status = 'cancelled' and s.cancel_reason = 'withdrew' then 'left the waitlist'
        when s.status = 'cancelled' and s.late_cancel then 'late cancel'
        when s.status = 'cancelled' then 'cancelled'
        when s.status = 'waitlist' then case when pr.starts_at > now() then 'waitlist' else 'waitlist, did not get in' end
        when s.status = 'pending' then 'awaiting payment'
        when s.no_show then 'no-show'
        when pr.starts_at <= now() then 'came'
        else 'booked' end,
      'paid_with', s.paid_via, 'amount_cents', s.amount_cents) as x, pr.starts_at as at
    from public.signups s join public.practices pr on pr.id = s.practice_id
    where s.user_id = p_user and coalesce(s.cancel_reason, '') <> 'expired'
  ), app_pay as (
    select jsonb_build_object('source', 'app', 'at', p.created_at, 'description', p.description, 'kind', p.kind,
      'amount_cents', p.amount_cents, 'refunded_cents', 0, 'status', 'paid', 'receipt_url', p.receipt_url) as x, p.created_at as at
    from public.payments p where p.user_id = p_user
  ), tu as (
    select teamup.history_parts(coalesce((select array_agg(c.email) from teamup.customers c
                                          where c.linked_user = p_user and c.email is not null), '{}'), p_user) as j
  ), merged as (
    select
      (select coalesce(jsonb_agg(x order by (x ->> 'starts_at')::timestamptz desc), '[]'::jsonb)
       from (select x from app union all select x from tu, jsonb_array_elements(tu.j -> 'sessions') x) s) as sessions,
      (select coalesce(jsonb_agg(x order by (x ->> 'at')::timestamptz desc nulls last), '[]'::jsonb)
       from (select x from app_pay union all select x from tu, jsonb_array_elements(tu.j -> 'payments') x) p) as payments,
      (select j -> 'teamup_memberships' from tu) as memberships
  )
  select jsonb_build_object('sessions', sessions, 'payments', payments, 'teamup_memberships', memberships,
                            'totals', public.history_totals(sessions, payments))
  from merged;
$$;
