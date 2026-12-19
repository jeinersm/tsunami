alter table public.coach_charge_attempts
  add column stripe_refund_id text unique,
  add column stripe_refund_status text check (
    stripe_refund_status is null or stripe_refund_status in ('pending', 'requires_action', 'succeeded', 'failed', 'canceled')
  );

create function public.save_coach_charge_refund(p_attempt uuid, p_refund text, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_status is null or p_status not in ('pending', 'requires_action', 'succeeded', 'failed', 'canceled') then
    raise exception 'Invalid Stripe refund status.';
  end if;
  update public.coach_charge_attempts
  set stripe_refund_id = p_refund,
      stripe_refund_status = p_status,
      state = case
        when p_status = 'succeeded' then 'completed'
        when p_status in ('failed', 'canceled') then 'pending'
        else state
      end
  where id = p_attempt and state <> 'failed'
    and (stripe_refund_id is null or stripe_refund_id = p_refund);
  if not found then raise exception 'Coach charge refund does not match an active attempt.'; end if;
end;
$$;

create function public.update_coach_charge_refund_status(p_refund text, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_status is null or p_status not in ('pending', 'requires_action', 'succeeded', 'failed', 'canceled') then
    raise exception 'Invalid Stripe refund status.';
  end if;
  update public.coach_charge_attempts
  set stripe_refund_status = p_status,
      state = case
        when p_status = 'succeeded' then 'completed'
        when p_status in ('failed', 'canceled') then 'pending'
        else state
      end
  where stripe_refund_id = p_refund and state <> 'failed';
end;
$$;

create or replace function public.close_coach_charge(p_attempt uuid, p_state text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_state not in ('failed', 'completed') then raise exception 'Invalid charge state.'; end if;
  if p_state = 'completed' and not exists (
    select 1 from public.coach_charge_attempts
    where id = p_attempt and stripe_refund_status = 'succeeded'
  ) then
    raise exception 'A coach charge can only be completed after its refund succeeds.';
  end if;
  update public.coach_charge_attempts set state = p_state where id = p_attempt and state = 'pending';
end;
$$;

revoke all on function public.save_coach_charge_refund(uuid, text, text),
  public.update_coach_charge_refund_status(text, text) from public, anon, authenticated;
grant execute on function public.save_coach_charge_refund(uuid, text, text),
  public.update_coach_charge_refund_status(text, text) to service_role;
