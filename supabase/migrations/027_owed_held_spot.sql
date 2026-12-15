-- 027: a held spot can't be claimed or paid for while the player owes for a session (James, Dec 15: "the waitlist spot
-- gap"). 022 stops someone who owes from signing up, joining a waitlist or being offered a spot, but a spot offered
-- before they started owing stayed claimable for its 30 minutes. Now:
--   * claim_held_spot (free claims: membership, Complimentary plan or a credit) refuses with what they owe.
--   * pay_problem(signup) is what create-checkout asks before it opens Stripe for a held spot. Paying what they owe is
--     still allowed (that signup is confirmed, not pending), so they can pay it and then claim the spot while it's held.
-- A payment already under way when the debt started still confirms the spot when Stripe says it was paid.

create or replace function public.claim_held_spot(p_signup uuid) returns public.signups
language plpgsql security definer set search_path = public as $$
declare s public.signups; price jsonb; owed text;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select * into s from public.signups where id = p_signup and user_id = auth.uid() for update;
  if not found then raise exception 'Signup not found.'; end if;
  if s.status = 'confirmed' then return s; end if;
  if s.status <> 'pending' or s.hold_expires_at <= now() then raise exception 'This spot is no longer held for you.'; end if;
  owed := public.owed_problem(s.user_id);   -- 027: a tab must be paid before claiming a held spot
  if owed is not null then raise exception '%', owed; end if;
  perform public.lock_membership_bucket(s.user_id, (select starts_at from public.practices where id = s.practice_id));
  price := public.pricing_for(s.user_id, s.practice_id);
  if price ->> 'via' = 'blocked' then raise exception 'Your account cannot sign up right now. Talk to a coach.'; end if;
  if price ->> 'via' = 'stripe' then raise exception 'This one needs payment. Use Pay to claim.'; end if;
  update public.signups set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0, hold_expires_at = null,
    credit_id = (price ->> 'credit_id')::uuid
  where id = s.id returning * into s;
  return s;
end;
$$;

-- Why Checkout can't open for this signup right now, or null. Only held spots are checked: paying what is owed is how
-- a player settles their tab.
create or replace function public.pay_problem(p_signup uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when s.status = 'pending' then public.owed_problem(s.user_id) end
  from public.signups s where s.id = p_signup
$$;

revoke execute on function public.pay_problem(uuid) from public, anon, authenticated;
grant execute on function public.pay_problem(uuid) to service_role;
