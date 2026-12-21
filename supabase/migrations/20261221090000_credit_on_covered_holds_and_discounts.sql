-- Two problems the generated booking sequences found (tests/functions/booking_sequences_test.ts):
--
-- 1. A player with account credit on an unpaid hold who then becomes a member: membership_activated confirmed the hold
--    as covered by the membership (or a session credit) but left the account credit on it, so that credit was spent on
--    a booking that cost nothing and never came back to their balance. It now goes back.
--
-- 2. A discount code on a hold that account credit pays part or all of: the code was dropped from the booking (its
--    price no longer matched the card amount, or it was not paid by card), so the player still got the discount but the
--    use was not counted and a code with a use limit could be used past it. The code now stays on a booking whose card
--    and credit together make up the discounted price, and code_uses counts bookings paid with account credit.

create or replace function public.membership_activated(p_user uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare s record; price jsonb; n int := 0; p uuid;
begin
  -- Every future practice may get a waitlist promotion below: lock them in id order first (see expire_holds).
  perform 1 from public.practices where not cancelled and ends_at > now() order by id for update;
  for s in
    select si.id, si.practice_id, si.credit_cents from public.signups si join public.practices pr on pr.id = si.practice_id
    where si.user_id = p_user and si.status = 'pending' and si.hold_expires_at > now()
      and not pr.cancelled and pr.ends_at > now()
    order by pr.starts_at
    for update of si
  loop
    price := public.pricing_for(p_user, s.practice_id);
    if price ->> 'via' in ('membership', 'free', 'comp', 'credit') then
      -- Account credit already put toward this hold is not needed now: give it back.
      if s.credit_cents > 0 then
        insert into public.account_credit (user_id, cents, reason, signup_id, note)
          values (p_user, s.credit_cents, 'returned', s.id, 'Now covered: ' || public.session_label(s.practice_id));
      end if;
      update public.signups set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0, credit_cents = 0,
        hold_expires_at = null, credit_id = (price ->> 'credit_id')::uuid
        where id = s.id;
      n := n + 1;
    end if;
  end loop;
  for p in select id from public.practices where not cancelled and starts_at > now() order by id loop
    perform public.promote_waitlist(p);
  end loop;
  return n;
end;
$$;

-- The code goes on a hold priced with it, judged on the whole price (card and account credit together), and stays when
-- account credit pays some or all of it. A hold whose price changes is judged again.
create or replace function public.signup_discount_code() returns trigger
language plpgsql security definer set search_path = public as $$
declare price jsonb; total int := coalesce(new.amount_cents, 0) + coalesce(new.credit_cents, 0);
begin
  if new.status = 'pending' and total > 0 then
    if tg_op = 'UPDATE' and old.status = 'pending'
       and coalesce(old.amount_cents, 0) + coalesce(old.credit_cents, 0) = total then
      return new;
    end if;
    price := public.pricing_for(new.user_id, new.practice_id);
    new.discount_code_id := case when price ->> 'via' = 'stripe' and (price ->> 'amount')::int = total
                                 then (price ->> 'code_id')::uuid end;
  elsif new.status = 'confirmed' and new.paid_via is null and new.owed_since is not null then
    return new;
  elsif new.status in ('pending', 'confirmed') and coalesce(new.paid_via, '') not in ('stripe', 'credit_account') then
    new.discount_code_id := null;
  end if;
  return new;
end;
$$;

create or replace function public.code_uses(p_code uuid) returns integer
language sql stable security definer set search_path = public as $$
  select (select count(*) from public.signups s where s.discount_code_id = p_code
            and ((s.status = 'confirmed' and s.paid_via in ('stripe', 'credit_account'))
                 or (s.status = 'pending' and s.hold_expires_at > now())))::int
       + (select count(*) from public.discount_uses u where u.code_id = p_code)::int;
$$;
