-- 025: Extend the membership lock from 019 to claims on a held spot.
create or replace function public.claim_held_spot(p_signup uuid) returns public.signups
language plpgsql security definer set search_path = public as $$
declare s public.signups; price jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select * into s from public.signups where id = p_signup and user_id = auth.uid() for update;
  if not found then raise exception 'Signup not found.'; end if;
  if s.status = 'confirmed' then return s; end if;
  if s.status <> 'pending' or s.hold_expires_at <= now() then raise exception 'This spot is no longer held for you.'; end if;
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
