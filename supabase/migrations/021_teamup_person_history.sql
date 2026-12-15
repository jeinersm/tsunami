-- 021: The TeamUp tab shows a TeamUp person's whole history (James, Dec 15: no limit per person), in the same shape
-- and with the same statuses as a member's history (020), so coaches can see it for people who have no account here
-- yet. The TeamUp status rules move into one function that both use.

-- TeamUp's statuses in this app's words. A past "Registered" is a session nobody checked them in for: they came.
create or replace function teamup.session_status(p_status text, p_starts timestamptz) returns text
language sql stable set search_path = public, teamup as $$
  select case lower(coalesce(p_status, ''))
    when 'attended' then 'came'
    when 'no show' then 'no-show'
    when 'late cancelled' then 'late cancel'
    when 'registered' then case when p_starts <= now() then 'came' else 'booked' end
    else lower(coalesce(p_status, '')) end;
$$;

-- Totals over a list of sessions and payments in history_for's shape.
create or replace function public.history_totals(p_sessions jsonb, p_payments jsonb) returns jsonb
language sql immutable set search_path = public as $$
  select (select jsonb_build_object(
      'came', count(*) filter (where x ->> 'status' = 'came'),
      'booked', count(*) filter (where x ->> 'status' = 'booked'),
      'cancelled', count(*) filter (where x ->> 'status' in ('cancelled', 'late cancel')),
      'late_cancels', count(*) filter (where x ->> 'status' = 'late cancel'),
      'no_shows', count(*) filter (where x ->> 'status' = 'no-show'),
      'first_came', min((x ->> 'starts_at')::timestamptz) filter (where x ->> 'status' = 'came'),
      'last_came', max((x ->> 'starts_at')::timestamptz) filter (where x ->> 'status' = 'came'),
      'from_teamup', count(*) filter (where x ->> 'source' = 'teamup'))
    from jsonb_array_elements(p_sessions) x)
  || (select jsonb_build_object(
      'paid_cents', coalesce(sum((y ->> 'amount_cents')::int) filter (where y ->> 'kind' <> 'refund' and y ->> 'status' = 'paid'), 0),
      'refunded_cents', coalesce(sum(-(y ->> 'amount_cents')::int) filter (where y ->> 'kind' = 'refund'), 0)
                        + coalesce(sum((y ->> 'refunded_cents')::int), 0))
    from jsonb_array_elements(p_payments) y);
$$;

-- Sessions, payments and memberships from TeamUp for these emails. p_user, when given, leaves out registrations that
-- were carried over onto a session here (they show once, as this app's signup).
create or replace function teamup.history_parts(p_emails text[], p_user uuid) returns jsonb
language sql stable security definer set search_path = public, teamup as $$
  select jsonb_build_object(
    'sessions', coalesce((select jsonb_agg(jsonb_build_object('source', 'teamup', 'starts_at', a.starts_at,
          'what', coalesce(nullif(a.class_type, ''), 'Session'), 'venue', a.venue, 'role', a.role,
          'status', teamup.session_status(a.status, a.starts_at),
          'paid_with', nullif(concat_ws(': ', nullif(a.booking_method, ''), nullif(a.membership, '')), ''), 'amount_cents', null)
        order by a.starts_at desc)
      from teamup.attendances a
      where a.email = any (p_emails) and a.starts_at is not null
        and not exists (select 1 from public.signups s
                        where p_user is not null and s.user_id = p_user and s.practice_id = a.practice_id and s.from_teamup)), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('source', 'teamup', 'at', coalesce(i.payment_at, i.invoice_date::timestamptz),
          'description', coalesce(i.description, ''), 'kind', 'teamup', 'amount_cents', coalesce(i.total_cents, 0),
          'refunded_cents', coalesce(i.refunds_cents, 0), 'status', lower(coalesce(i.status, '')), 'receipt_url', null)
        order by coalesce(i.payment_at, i.invoice_date::timestamptz) desc nulls last)
      from teamup.invoices i where i.email = any (p_emails)), '[]'::jsonb),
    'teamup_memberships', coalesce((select jsonb_agg(jsonb_build_object('membership', m.membership, 'type', m.type,
          'status', m.status, 'start_date', m.start_date, 'expiration_date', m.expiration_date)
        order by m.start_date desc nulls last)
      from teamup.memberships m where m.email = any (p_emails)), '[]'::jsonb));
$$;

-- A person's whole history (020), now built from the shared parts. Same result as before.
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

-- The TeamUp tab: one TeamUp person's records, all of them, in the same shape (plus what it returned before).
create or replace function public.coach_teamup_history(p_customer uuid) returns jsonb
language plpgsql stable security definer set search_path = public, teamup as $$
declare c teamup.customers; parts jsonb;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into c from teamup.customers where id = p_customer;
  parts := teamup.history_parts(case when c.email is null then '{}'::text[] else array[c.email] end, null);
  return teamup.history(p_customer) || parts
    || jsonb_build_object('totals', public.history_totals(parts -> 'sessions', parts -> 'payments'))
    || jsonb_build_object(
      'account_credits', coalesce((select jsonb_agg(jsonb_build_object('created', created, 'amount_cents', amount_cents,
                                                                       'balance_cents', balance_cents, 'memo', memo))
                                   from teamup.account_credits ac where ac.email = c.email), '[]'::jsonb));
end;
$$;

revoke execute on function teamup.session_status(text, timestamptz), teamup.history_parts(text[], uuid),
  public.history_totals(jsonb, jsonb), public.history_for(uuid) from public, anon, authenticated;
