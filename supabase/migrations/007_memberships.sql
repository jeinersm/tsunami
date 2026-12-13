-- 007: Buying a membership while you still have one.
--
--   Annual         A single payment (no Stripe subscription), recorded by record_membership_once (005).
--   Renewing       A membership bought while another still covers you starts when that one ends (James, Dec 12):
--                  the annual plan by its start date, Monthly and Quarterly by a Stripe trial that ends then (nothing is
--                  charged until the current membership runs out). This is how TeamUp members move to a membership
--                  paid here at the end of what carried over.
--   Subscriptions  News about a Stripe subscription never shortens or replaces a membership that covers longer, and a
--                  bank (ACH) payment that is still clearing does not take away cover the person already has.
--   source         A Stripe subscription always marks the membership 'stripe', so a later TeamUp re-import leaves it alone.

-- What happens if this person buys this plan now: {problem} or {starts_at} (null = now).
create or replace function public.membership_purchase_terms(p_user uuid, p_plan uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pl public.plans; m public.memberships; cur public.plans; covering boolean;
begin
  select * into pl from public.plans where id = p_plan and active and billing <> 'coach';
  if not found then return jsonb_build_object('problem', 'That plan is not available.'); end if;
  select * into m from public.memberships where user_id = p_user;
  if not found then return jsonb_build_object('problem', null, 'starts_at', null); end if;
  select * into cur from public.plans where id = m.plan_id;
  if m.stripe_subscription_id is not null and m.status in ('past_due', 'incomplete', 'unpaid') then
    return jsonb_build_object('problem', 'Your membership payment has not gone through. Update it with Manage billing on your Account page.');
  end if;
  if m.stripe_subscription_id is not null and m.status in ('active', 'trialing') and not m.cancel_at_period_end then
    return jsonb_build_object('problem', 'Your membership renews by itself. To switch plans, cancel it with Manage billing; '
                                         || 'a new one bought after that starts when the current one ends.');
  end if;
  covering := public.member_covers(p_user, now());
  if covering and cur.billing = 'coach' then
    return jsonb_build_object('problem', 'You are on the Complimentary plan, so you do not need to buy one.');
  end if;
  if covering and m.current_period_end is null then
    return jsonb_build_object('problem', 'You already have a membership.');
  end if;
  if covering then return jsonb_build_object('problem', null, 'starts_at', m.current_period_end); end if;
  return jsonb_build_object('problem', null, 'starts_at', null);
end;
$$;

-- Stripe told us about a subscription (created, changed, ended). Acts on Stripe's current state.
create or replace function public.apply_subscription(p_user uuid, p_customer text, p_plan uuid, p_sub text, p_status text,
  p_period_end timestamptz, p_cancel_at_end boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid; cur public.memberships; plan uuid := p_plan; live boolean;
begin
  uid := public.user_for_stripe(p_user, p_customer);
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'unknown_user'); end if;
  if plan is not null and not exists (select 1 from public.plans where id = plan) then plan := null; end if;
  select * into cur from public.memberships where user_id = uid for update;
  if found and cur.stripe_subscription_id is distinct from p_sub and public.member_covers(uid, now()) then
    -- A different, still-covering membership: news about this subscription must not end it early...
    if p_status not in ('active', 'trialing') then
      return jsonb_build_object('ok', false, 'reason', 'superseded');
    end if;
    -- ...nor replace one that runs longer with an old subscription that is ending.
    if coalesce(p_cancel_at_end, false) and cur.current_period_end is not null and p_period_end is not null
       and p_period_end <= cur.current_period_end then
      return jsonb_build_object('ok', false, 'reason', 'superseded');
    end if;
  end if;
  insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end, cancel_at_period_end,
                                  source, note, teamup_customer, reminded_at, updated_at)
    values (uid, coalesce(plan, cur.plan_id), p_sub, p_status, p_period_end, coalesce(p_cancel_at_end, false),
            'stripe', '', null, null, now())
    on conflict (user_id) do update set plan_id = excluded.plan_id, stripe_subscription_id = excluded.stripe_subscription_id,
      status = excluded.status, current_period_end = excluded.current_period_end,
      cancel_at_period_end = excluded.cancel_at_period_end, source = 'stripe', note = '', teamup_customer = null,
      reminded_at = case when public.memberships.stripe_subscription_id is distinct from excluded.stripe_subscription_id
                         then null else public.memberships.reminded_at end,
      updated_at = now();
  live := p_status in ('active', 'trialing');
  if live then perform public.membership_activated(uid); end if;
  return jsonb_build_object('ok', true, 'user_id', uid, 'active', live);
end;
$$;

revoke execute on function public.membership_purchase_terms(uuid, uuid),
  public.apply_subscription(uuid, text, uuid, text, text, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.membership_purchase_terms(uuid, uuid),
  public.apply_subscription(uuid, text, uuid, text, text, timestamptz, boolean) to service_role;

-- The Account page shows what buying each plan would do (start now, or when the current membership ends).
create or replace function public.my_membership_terms() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(pl.id, public.membership_purchase_terms(auth.uid(), pl.id)), '{}'::jsonb)
  from public.plans pl where pl.active and pl.billing <> 'coach' and auth.uid() is not null;
$$;
revoke execute on function public.my_membership_terms() from public, anon;
grant execute on function public.my_membership_terms() to authenticated;
