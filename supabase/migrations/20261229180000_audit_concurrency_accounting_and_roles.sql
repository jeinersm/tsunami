-- Audit PR 1: DB concurrency, deferred-revenue accounting, and explicit coach-vs-admin capability boundary.
--
-- Coach vs. Admin capability matrix (confirmed club policy):
--   * Coaches (public.is_staff(), two-step verified): on-deck operations — check-in, scrimmage teams,
--     pool-closure crisis cancellation & alert dismissal, tournament rosters/teams/caps, team news,
--     pinned notices, and video clips.
--   * Admins (public.is_admin(), aal2): money and club governance — refunds (manual and immediate
--     send-refunds triggers), treasurer reports, tournament payment overrides, feature switches,
--     club records, and settings.

create or replace function public.claim_held_spot(p_signup uuid) returns public.signups
language plpgsql security definer
set search_path to 'public'
as $$
declare s public.signups; pr public.practices; st public.settings; v_practice uuid; price jsonb; owed text;
begin
  perform public.refuse_if_bookings_paused();
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select practice_id into v_practice from public.signups where id = p_signup and user_id = auth.uid();
  if not found then raise exception 'Signup not found.'; end if;
  select * into pr from public.practices where id = v_practice for update;
  if not found then raise exception 'Practice not found.'; end if;
  if pr.cancelled then raise exception 'This has been cancelled.'; end if;
  select * into st from public.settings;
  if public.booking_closes_at(pr.id) <= now() then
    if pr.ends_at <= now() and st.late_booking_hours > 0 then
      raise exception 'Booking for this closed % after it started.',
        case when st.late_booking_hours % 24 = 0 then public.plural_text(st.late_booking_hours / 24, 'day')
             else public.plural_text(st.late_booking_hours, 'hour') end;
    end if;
    raise exception 'This has already ended.';
  end if;
  perform public.lock_membership_bucket(auth.uid(), pr.starts_at);
  select * into s from public.signups where id = p_signup and user_id = auth.uid() for update;
  if not found then raise exception 'Signup not found.'; end if;
  if s.status = 'confirmed' then return s; end if;
  if s.status <> 'pending' or s.hold_expires_at <= now() then
    raise exception 'This spot is no longer held for you.';
  end if;
  owed := public.owed_problem(s.user_id);   -- 027: a tab must be paid before claiming a held spot
  if owed is not null then raise exception '%', owed; end if;
  price := public.pricing_for(s.user_id, s.practice_id);
  if price ->> 'via' = 'blocked' then raise exception 'Your account cannot sign up right now. Talk to a coach.'; end if;
  if price ->> 'via' = 'stripe' then raise exception 'This one needs payment. Use Pay to claim.'; end if;
  update public.signups set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0, hold_expires_at = null,
    credit_id = (price ->> 'credit_id')::uuid
  where id = s.id returning * into s;
  return s;
end;
$$;

create or replace function public.admin_deferred_revenue(p_as_of date)
returns table(plan text, memberships bigint, estimated_memberships bigint, deferred_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
declare fiscal_cutoff date;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.treasurer_check_range(p_as_of, p_as_of);
  fiscal_cutoff := make_date(extract(year from p_as_of)::int + 1, 1, 1);
  return query
  with periods as (
    select m.user_id, m.source, m.stripe_subscription_id,
      case when p."interval" = 'year' then 'Annual' else 'Quarterly' end as label,
      p.amount_cents as price,
      (m.current_period_end at time zone 'America/Los_Angeles')::date as ends,
      ((m.current_period_end at time zone 'America/Los_Angeles') - case
        when p.billing = 'once' and p.duration_days is not null then make_interval(days => p.duration_days)
        when p."interval" = 'year' then interval '1 year' else interval '3 months' end)::date as starts
    from public.memberships m join public.plans p on p.id = m.plan_id
    where m.status = 'active' and m.source <> 'coach' and p.amount_cents > 0
      and ((p."interval" = 'year' and p.interval_count = 1) or (p."interval" = 'month' and p.interval_count = 3))
  ), unearned as (
    select a.label, charge.amount is null as estimated,
      round(coalesce(charge.amount, a.price)::numeric * (a.ends - (p_as_of + 1)) /
        nullif(a.ends - a.starts, 0))::bigint as cents
    from periods a
    left join lateral (
      select greatest(c.amount_cents + coalesce((
        select sum(r.amount_cents) from public.payments r
        where r.kind = 'refund' and r.refund_for = c.stripe_id
          and r.created_at < ((p_as_of + 1)::timestamp at time zone 'America/Los_Angeles')
      ), 0), 0) as amount
      from public.payments c
      where c.kind = 'membership' and c.user_id = a.user_id
        and c.created_at >= (
          (a.starts - case when a.label = 'Annual' then 180 else 45 end)::timestamp at time zone 'America/Los_Angeles'
        )
        and c.created_at < ((p_as_of + 1)::timestamp at time zone 'America/Los_Angeles')
        and (c.checkout_subscription_id is null or c.checkout_subscription_id = a.stripe_subscription_id)
      order by (c.checkout_subscription_id = a.stripe_subscription_id) desc nulls last, c.created_at desc, c.id limit 1
    ) charge on true
    where a.starts <= p_as_of and a.ends > greatest(p_as_of + 1, fiscal_cutoff)
  )
  select labels.label, count(u.label), count(*) filter (where u.estimated),
    coalesce(sum(u.cents), 0)::bigint
  from (values ('Annual'), ('Quarterly')) labels(label) left join unearned u using (label)
  group by labels.label order by labels.label;
end;
$$;

create or replace function public.coach_crisis_cancel_practice(
  p_practice uuid, p_pivot_note text default null, p_pin_until timestamptz default null, p_publish boolean default true
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  pr public.practices; note text := nullif(btrim(p_pivot_note), '');
  headline text; message text; recipient uuid; until timestamptz; queued integer := 0; result jsonb;
begin
  if not public.is_staff() then raise exception 'Staff only. Sign in with two-step verification.'; end if;
  if char_length(note) > 500 then raise exception 'Keep the pivot note to 500 characters.'; end if;
  select * into pr from public.practices where id = p_practice for update;
  if not found then raise exception 'Practice not found.'; end if;
  if pr.cancelled then return jsonb_build_object('already', true); end if;
  if pr.kind = 'event' or pr.ends_at <= now() then raise exception 'Choose an upcoming pool session.'; end if;
  until := coalesce(p_pin_until, pr.ends_at + interval '2 hours');
  if coalesce(p_publish, true) and (until <= now() or until > pr.ends_at + interval '2 hours') then
    raise exception 'Choose a future banner cutoff no later than two hours after practice ends.';
  end if;
  headline := 'Pool closed: ' || public.session_label(pr.id);
  message := 'Practice is cancelled. If you paid for this practice, you will receive a full refund.';
  if note is not null then message := message || E'\n\n' || note; end if;
  -- Record a crisis even if staff opt out of a public pin. The cancellation trigger uses the row
  -- to avoid also sending a routine push. Both the cancellation and the outbox inserts are atomic.
  insert into public.club_alerts (practice_id, title, pivot_note, pin_until)
    values (pr.id, headline, note, case when coalesce(p_publish, true) then until else now() end);
  for recipient in select distinct user_id from public.signups
    where practice_id = pr.id and status in ('confirmed', 'waitlist')
  loop
    perform public.queue_email(recipient, 'pool_closure', headline, message, pr.id);
    perform public.queue_push(recipient, 'pool_closure', headline, coalesce(note, message), '/#practices');
    queued := queued + 1;
  end loop;
  result := practice_scheduling.cancel_practice_impl(pr.id, auth.uid());
  -- pg_net delivers after commit. The existing scheduled workers retry if an immediate request fails.
  begin
    perform public.request_push_send();
    perform public.request_email_send();
  exception when others then
    raise warning 'Pool closure dispatch will retry on the next scheduled send: %', sqlstate;
  end;
  return jsonb_build_object(
    'notified', queued,
    'refunds_queued', jsonb_array_length(result -> 'refunds'),
    'signup_ids', coalesce(
      (select jsonb_agg(r ->> 'signup_id') from jsonb_array_elements(result -> 'refunds') r),
      '[]'::jsonb
    )
  );
end;
$$;
