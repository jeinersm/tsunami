-- 020: A person's whole history in one place, like TeamUp's customer page.
-- Every session they booked in this app and, before the switch, in TeamUp (connected TeamUp records only); every
-- payment in both; and their TeamUp memberships. Players see their own (my_history); coaches see anyone's
-- (coach_member_history, which needs two-step sign-in like every coach power since 017).
--
-- Statuses, newest first:
--   came               a past session they were confirmed for and not marked a no-show (TeamUp: Attended, or a past
--                      Registered, which TeamUp shows when nobody checked them in)
--   booked             a future confirmed session
--   no-show            marked a no-show
--   late cancel        cancelled after the free-cancel cutoff
--   cancelled          cancelled in time, or by a coach
--   left the waitlist  took themselves off a waitlist
--   waitlist           on the waitlist of a future session; "waitlist, did not get in" once it has started
--   session cancelled  the session itself was cancelled
--   awaiting payment   holding a spot while paying
-- A spot held for payment that was never paid ("expired") is left out: they never had the spot.
-- A TeamUp registration carried over onto a session in this app shows once, as the app's signup.

create or replace function public.history_for(p_user uuid) returns jsonb
language sql stable security definer set search_path = public, teamup as $$
  with app as (
    select 'app'::text as source, pr.starts_at,
      case pr.kind when 'event' then coalesce(nullif(pr.name, ''), 'Event')
                   when 'bootcamp' then coalesce(nullif(pr.name, ''), 'Bootcamp')
                   when 'olympic_club' then 'Olympic Club'
                   else 'Practice' end as what,
      pr.title as venue, s.role,
      case
        when s.status = 'cancelled' and s.cancel_reason = 'practice_cancelled' then 'session cancelled'
        when pr.cancelled and s.status <> 'cancelled' then 'session cancelled'
        when s.status = 'cancelled' and s.cancel_reason = 'withdrew' then 'left the waitlist'
        when s.status = 'cancelled' and s.late_cancel then 'late cancel'
        when s.status = 'cancelled' then 'cancelled'
        when s.status = 'waitlist' then case when pr.starts_at > now() then 'waitlist' else 'waitlist, did not get in' end
        when s.status = 'pending' then 'awaiting payment'
        when s.no_show then 'no-show'
        when pr.starts_at <= now() then 'came'
        else 'booked' end as status,
      s.paid_via as paid_with, s.amount_cents
    from public.signups s join public.practices pr on pr.id = s.practice_id
    where s.user_id = p_user and coalesce(s.cancel_reason, '') <> 'expired'
  ), tu as (
    select 'teamup'::text, a.starts_at, coalesce(nullif(a.class_type, ''), 'Session'), a.venue, a.role,
      case lower(coalesce(a.status, ''))
        when 'attended' then 'came'
        when 'no show' then 'no-show'
        when 'late cancelled' then 'late cancel'
        when 'registered' then case when a.starts_at <= now() then 'came' else 'booked' end
        else lower(coalesce(a.status, '')) end,
      nullif(concat_ws(': ', nullif(a.booking_method, ''), nullif(a.membership, '')), ''), null::int
    from teamup.attendances a join teamup.customers c on c.email = a.email
    where c.linked_user = p_user and a.starts_at is not null
      and not exists (select 1 from public.signups s
                      where s.user_id = p_user and s.practice_id = a.practice_id and s.from_teamup)
  ), sessions as (select * from app union all select * from tu),
  pays as (
    select 'app'::text as source, p.created_at as at, p.description, p.kind, p.amount_cents, 0 as refunded_cents,
      'paid'::text as status, p.receipt_url
    from public.payments p where p.user_id = p_user
    union all
    select 'teamup', coalesce(i.payment_at, i.invoice_date::timestamptz), coalesce(i.description, ''), 'teamup',
      coalesce(i.total_cents, 0), coalesce(i.refunds_cents, 0), lower(coalesce(i.status, '')), null
    from teamup.invoices i join teamup.customers c on c.email = i.email
    where c.linked_user = p_user
  )
  select jsonb_build_object(
    'sessions', coalesce((select jsonb_agg(jsonb_build_object('source', source, 'starts_at', starts_at, 'what', what,
                                                              'venue', venue, 'role', role, 'status', status,
                                                              'paid_with', paid_with, 'amount_cents', amount_cents)
                                           order by starts_at desc) from sessions), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('source', source, 'at', at, 'description', description,
                                                              'kind', kind, 'amount_cents', amount_cents,
                                                              'refunded_cents', refunded_cents, 'status', status,
                                                              'receipt_url', receipt_url)
                                           order by at desc nulls last) from pays), '[]'::jsonb),
    'teamup_memberships', coalesce((select jsonb_agg(jsonb_build_object('membership', m.membership, 'type', m.type,
                                                                        'status', m.status, 'start_date', m.start_date,
                                                                        'expiration_date', m.expiration_date)
                                                     order by m.start_date desc nulls last)
                                    from teamup.memberships m join teamup.customers c on c.email = m.email
                                    where c.linked_user = p_user), '[]'::jsonb),
    'totals', (select jsonb_build_object(
        'came', count(*) filter (where status = 'came'),
        'booked', count(*) filter (where status = 'booked'),
        'cancelled', count(*) filter (where status in ('cancelled', 'late cancel')),
        'late_cancels', count(*) filter (where status = 'late cancel'),
        'no_shows', count(*) filter (where status = 'no-show'),
        'first_came', min(starts_at) filter (where status = 'came'),
        'last_came', max(starts_at) filter (where status = 'came'),
        'from_teamup', count(*) filter (where source = 'teamup'))
      from sessions)
    || (select jsonb_build_object(
        'paid_cents', coalesce(sum(amount_cents) filter (where kind <> 'refund' and status = 'paid'), 0),
        'refunded_cents', coalesce(sum(-amount_cents) filter (where kind = 'refund'), 0) + coalesce(sum(refunded_cents), 0))
      from pays));
$$;

-- Your own history.
create or replace function public.my_history() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  return public.history_for(auth.uid());
end;
$$;

-- Any player's history, for coaches.
create or replace function public.coach_member_history(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return public.history_for(p_user);
end;
$$;

revoke execute on function public.history_for(uuid) from public, anon, authenticated;
revoke execute on function public.my_history(), public.coach_member_history(uuid) from public, anon;
grant execute on function public.my_history(), public.coach_member_history(uuid) to authenticated;

create index if not exists tu_customers_linked_email on teamup.customers (linked_user, email) where linked_user is not null;
