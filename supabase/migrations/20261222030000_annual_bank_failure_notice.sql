-- A failed bank payment for a one-payment membership (Annual). ACH takes up to 4 business days, so Stripe reports the
-- failure (checkout.session.async_payment_failed) long after the player left Checkout believing they had paid. Until now
-- the attempt was only marked failed: no email, nothing on the site, and they found out when their cover ran out.
-- Now they get an email (and, through the 'payment_failed' kind, a phone alert like a failed renewal), and my_membership
-- says so until they buy again or two weeks pass.
--
-- Only the webhook's async_payment_failed branch finishes an attempt as 'failed' through this function (a renewing
-- Checkout that is given up is marked failed by finish_recurring_checkout directly), so 'failed' here means the bank
-- payment failed. The webhook needs no change.

alter table public.membership_checkout_attempts add column if not exists bank_failed_at timestamptz;

create or replace function public.finish_membership_checkout_attempt(p_session text, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare a public.membership_checkout_attempts; plan_name text; ends timestamptz; url text;
begin
  if p_status not in ('confirmed', 'refunded', 'failed') then raise exception 'Unknown membership Checkout status.'; end if;
  update public.membership_checkout_attempts set status = p_status, updated_at = now(),
      bank_failed_at = case when p_status = 'failed' then now() else bank_failed_at end
    where session_id = p_session and (status = 'processing' or (status = 'failed' and p_status = 'confirmed'))
    returning * into a;
  -- Stripe sending the failure again finds the attempt already failed: no second email.
  if not found or p_status <> 'failed' then return; end if;
  select pl.name into plan_name from public.plans pl where pl.id = a.plan_id;
  select m.current_period_end into ends from public.memberships m
    where m.user_id = a.user_id and m.status in ('active', 'trialing') and m.current_period_end > now();
  select site_url into url from public.settings;
  perform public.queue_email(a.user_id, 'payment_failed', 'Your SF Tsunami membership payment did not go through',
    'Your bank did not accept the payment for your ' || coalesce(plan_name, '') || ' membership, so that membership has '
    || 'not started. '
    || coalesce('Your current membership still covers practices until '
                || to_char(ends at time zone 'America/Los_Angeles', 'FMMon FMDD, YYYY') || '. ', '')
    || 'To buy it again with a card or another bank account, open your Account page: ' || coalesce(url, '') || '/#account.');
end;
$$;

-- The notice on the site: the newest bank failure in the last two weeks, unless another membership Checkout came after it
-- (buying again, or the same payment going through after all).
alter function public.my_membership() rename to my_membership_before_bank_failure;
create or replace function public.my_membership() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  return public.my_membership_before_bank_failure() || jsonb_build_object('bank_failed', (
    select jsonb_build_object('plan', coalesce(pl.name, 'membership'), 'at', a.bank_failed_at)
    from public.membership_checkout_attempts a left join public.plans pl on pl.id = a.plan_id
    where a.user_id = auth.uid() and a.status = 'failed' and a.bank_failed_at > now() - interval '14 days'
      and not exists (select 1 from public.membership_checkout_attempts b
                      where b.user_id = a.user_id and b.session_id <> a.session_id and b.updated_at >= a.bank_failed_at)
    order by a.bank_failed_at desc limit 1));
end;
$$;

revoke execute on function public.my_membership_before_bank_failure() from public, anon, authenticated;
revoke execute on function public.my_membership() from public, anon;
grant execute on function public.my_membership() to authenticated;
revoke execute on function public.finish_membership_checkout_attempt(text, text) from public, anon, authenticated;
grant execute on function public.finish_membership_checkout_attempt(text, text) to service_role;
