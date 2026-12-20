-- An uncertain Stripe request must be retried with exactly the same parameters and key.
create table public.coach_charge_attempts (
  id uuid primary key default gen_random_uuid(),
  signup_id uuid not null references public.signups(id),
  actor uuid not null references public.profiles(id),
  idempotency_key text not null unique,
  params jsonb not null,
  card text not null,
  created_at timestamptz not null default now(),
  state text not null default 'pending' check (state in ('pending', 'failed', 'completed'))
);
create unique index coach_charge_one_pending on public.coach_charge_attempts(signup_id) where state = 'pending';
alter table public.coach_charge_attempts enable row level security;
revoke all on public.coach_charge_attempts from public, anon, authenticated;

create function public.coach_charge_terms(p_signup uuid, p_actor uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.coach_charge_attempts; terms jsonb; eligibility_problem text;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then
    return jsonb_build_object('problem', 'Coaches only.');
  end if;
  select * into a from public.coach_charge_attempts where signup_id = p_signup and state = 'pending';
  if found then
    terms := public.owed_charge(p_signup, p_actor);
    eligibility_problem := terms->>'problem';
    if eligibility_problem is null and (terms->>'customer' is distinct from a.params->>'customer'
       or (terms->>'amount')::int is distinct from (a.params->>'amount')::int
       or terms->>'user_id' is distinct from a.params->'metadata'->>'user_id') then
      eligibility_problem := 'The payment details changed.';
    end if;
    return jsonb_build_object('attempt', to_jsonb(a), 'eligibility_problem', eligibility_problem,
      'expired', a.created_at < now() - interval '23 hours');
  end if;
  return public.owed_charge(p_signup, p_actor);
end;
$$;

create function public.reserve_coach_charge(p_signup uuid, p_actor uuid, p_customer text, p_card_id text, p_card text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t jsonb; credit jsonb; a public.coach_charge_attempts; attempt_id uuid := gen_random_uuid();
begin
  -- The signup lock also serializes credit use and competing coaches' reservations.
  perform 1 from public.signups where id = p_signup for update;
  -- Serialize with account closure, which removes receipt addresses from completed attempts.
  perform 1 from public.profiles where id = (select user_id from public.signups where id = p_signup) for share;
  t := public.coach_charge_terms(p_signup, p_actor);
  if t ? 'problem' or t ? 'attempt' then return t; end if;
  if t->>'customer' is distinct from p_customer then
    return jsonb_build_object('problem', 'The saved customer changed. Try again.');
  end if;
  credit := public.use_account_credit(p_signup);
  if (credit->>'paid')::boolean then return jsonb_build_object('credit', true); end if;
  if p_card_id is null then
    return jsonb_build_object('needs_card', true, 'customer', t->>'customer');
  end if;
  insert into public.coach_charge_attempts(id, signup_id, actor, card, idempotency_key, params)
  values (attempt_id, p_signup, p_actor, p_card,
    'coach-charge-' || p_signup || '-' || p_card_id || '-' || (credit->>'amount_cents') || '-' || attempt_id,
    jsonb_build_object(
    'amount', (credit->>'amount_cents')::int, 'currency', 'usd', 'customer', t->>'customer',
    'payment_method', p_card_id, 'payment_method_types', jsonb_build_array('card'),
    'off_session', true, 'confirm', true,
    'description', 'SF Tsunami: ' || (t->>'label') || ' (added by a coach)',
    'metadata', jsonb_build_object('signup_id', p_signup, 'user_id', t->>'user_id', 'coach_attempt', attempt_id),
    'expand', jsonb_build_array('latest_charge'))
    || case when coalesce(t->>'email', '') <> '' then jsonb_build_object('receipt_email', t->>'email') else '{}'::jsonb end)
  returning * into a;
  return jsonb_build_object('attempt', to_jsonb(a), 'expired', false);
end;
$$;

create function public.coach_charge_close_account() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.closed_at is null and new.closed_at is not null then
    if exists (select 1 from public.coach_charge_attempts a join public.signups s on s.id = a.signup_id
               where s.user_id = new.id and a.state = 'pending') then
      raise exception 'An unresolved card charge must be checked before closing your account.';
    end if;
    update public.coach_charge_attempts set params = params - 'receipt_email'
    where signup_id in (select id from public.signups where user_id = new.id);
  end if;
  return new;
end;
$$;
create trigger coach_charge_close_account before update of closed_at on public.profiles
for each row execute function public.coach_charge_close_account();

create function public.finish_coach_charge(p_attempt uuid, p_intent text, p_amount int, p_receipt text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.coach_charge_attempts; result jsonb;
begin
  -- Match confirm_paid and account closure: practice before the attempt and signup.
  perform 1 from public.practices where id = (
    select s.practice_id from public.signups s join public.coach_charge_attempts attempt_row on attempt_row.signup_id = s.id
    where attempt_row.id = p_attempt
  ) for update;
  select * into a from public.coach_charge_attempts where id = p_attempt for update;
  if not found or a.state = 'failed' then raise exception 'Charge attempt is not active.'; end if;
  result := public.confirm_paid(a.signup_id, p_intent, null, p_amount, p_receipt);
  if (result->>'ok')::boolean and a.state = 'pending' then
    perform public.log_owed_charge(a.signup_id, a.actor, p_amount, a.card);
    update public.coach_charge_attempts set state = 'completed' where id = a.id;
  end if;
  return result;
end;
$$;

create function public.close_coach_charge(p_attempt uuid, p_state text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_state not in ('failed', 'completed') then raise exception 'Invalid charge state.'; end if;
  update public.coach_charge_attempts set state = p_state where id = p_attempt and state = 'pending';
end;
$$;

revoke all on function public.coach_charge_terms(uuid, uuid), public.reserve_coach_charge(uuid, uuid, text, text, text),
  public.finish_coach_charge(uuid, text, int, text), public.close_coach_charge(uuid, text),
  public.coach_charge_close_account() from public, anon, authenticated;
grant execute on function public.coach_charge_terms(uuid, uuid), public.reserve_coach_charge(uuid, uuid, text, text, text),
  public.finish_coach_charge(uuid, text, int, text), public.close_coach_charge(uuid, text) to service_role;
