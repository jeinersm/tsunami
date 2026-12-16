-- 037: Olympic Club is just "Olympic Club".
-- James, Dec 16, after 036: "we can remove the word tournament actually". TeamUp's Olympic Club bookings and payments,
-- and the app's own Olympic Club sessions, read "Olympic Club" in history. The rest of 036 stays: TeamUp's
-- "Class Registration:" and similar wording is still dropped, and "Olympic Club at Olympic Club" still reads once.
--   "Course Registration: Olympic Club"                                              -> "Olympic Club"
--   "Class Registration: Olympic Club at Olympic Club on Sunday, Jan. 18, 2026, ..." -> "Olympic Club on Sunday, ..."
--   "Class Registration: Goalie - Olympic Club at Olympic Club on ..."               -> "Olympic Club (goalie) on ..."

-- Unchanged from 036 except for the Olympic Club wording.
create or replace function teamup.nice_part(p text) returns text
language sql immutable set search_path = pg_catalog as $$
  select case
    when x is null then null
    when x ~* '^goalies?\s*-\s*water polo practice' then regexp_replace(x, '^goalies?\s*-\s*water polo practice', 'Practice (goalie)', 'i')
    when x ~* '^water polo practice' then regexp_replace(x, '^water polo practice', 'Practice', 'i')
    when x ~* '^goalies?\s*-\s*olympic club' then regexp_replace(x, '^goalies?\s*-\s*olympic club(\s+at\s+olympic club)?', 'Olympic Club (goalie)', 'i')
    when x ~* '^olympic club' then regexp_replace(x, '^olympic club(\s+at\s+olympic club)?', 'Olympic Club', 'i')
    else x end
  from (select regexp_replace(regexp_replace(btrim(p), '^(class registration|course registration|membership purchase)\s*:\s*', '', 'i'),
                              '\s*\(SF Tsunami Water Polo\)\s*$', '', 'i') as x) s;
$$;

-- Unchanged from 036 except that the app's own Olympic Club sessions read "Olympic Club".
create or replace function public.history_for(p_user uuid) returns jsonb
language sql stable security definer set search_path = public, teamup as $$
  with app as (
    select jsonb_build_object('source', 'app', 'starts_at', pr.starts_at,
      'what', case pr.kind when 'event' then coalesce(nullif(pr.name, ''), 'Event')
                           when 'bootcamp' then coalesce(nullif(pr.name, ''), 'Bootcamp')
                           when 'olympic_club' then 'Olympic Club'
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
