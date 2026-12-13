-- 010_coach_add.sql: a coach adds someone to a session once it has started, and collects what they owe.
--
-- Someone turns up without signing up. Once the session has started, a coach adds them from Coach tools:
--   * their membership (counted in that month), a Complimentary plan, a credit or a $0 price covers it as usual;
--   * otherwise the coach picks: they owe it (a Pay link in the app, and an email once email is connected),
--     they paid another way (cash, Venmo), or no charge.
-- An owed spot can then be paid by the player, charged by a coach to the player's saved card (only if the player has
-- allowed that on their Account page), marked paid, or waived.
--
-- An owed spot is a confirmed signup with no payment yet: status 'confirmed', paid_via null, owed_since set.

alter table public.signups
  add column if not exists added_by uuid references public.profiles (id) on delete set null,
  add column if not exists owed_since timestamptz;
comment on column public.signups.added_by is 'The coach who added this person after the session started.';
comment on column public.signups.owed_since is 'Set while a coach-added player still owes amount_cents.';
create index if not exists signups_owed_idx on public.signups (user_id) where owed_since is not null;

alter table public.profiles
  add column if not exists card_charge_ok_at timestamptz;
comment on column public.profiles.card_charge_ok_at is
  'When the player allowed coaches to charge their saved card for sessions a coach adds them to. Null: not allowed.';

-- The player turns it on or off on their Account page. Cards are only saved at Checkout while it is on.
create or replace function public.set_card_charge_ok(p_ok boolean) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare t timestamptz;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  update public.profiles set card_charge_ok_at = case when p_ok then coalesce(card_charge_ok_at, now()) end
    where id = auth.uid() returning card_charge_ok_at into t;
  return t;
end;
$$;

-- A discount code stays on an owed spot (the player's code was used to price it) until it is paid some other way.
create or replace function public.signup_discount_code() returns trigger
language plpgsql security definer set search_path = public as $$
declare price jsonb;
begin
  if new.status = 'pending' and coalesce(new.amount_cents, 0) > 0 then
    if tg_op = 'UPDATE' and old.status = 'pending' and old.amount_cents is not distinct from new.amount_cents then
      return new;
    end if;
    price := public.pricing_for(new.user_id, new.practice_id);
    new.discount_code_id := case when price ->> 'via' = 'stripe' and (price ->> 'amount')::int = new.amount_cents
                                 then (price ->> 'code_id')::uuid end;
  elsif new.status = 'confirmed' and new.paid_via is null and new.owed_since is not null then
    return new;
  elsif new.status in ('pending', 'confirmed') and new.paid_via is distinct from 'stripe' then
    new.discount_code_id := null;
  end if;
  return new;
end;
$$;

create or replace function public.owed_label(p_signup uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(pr.name, ''), pr.title) || ', '
         || to_char(pr.starts_at at time zone 'America/Los_Angeles', 'FMDay Mon FMDD')
  from public.signups s join public.practices pr on pr.id = s.practice_id where s.id = p_signup;
$$;

-- p_how, used only when they would have to pay: 'owe' (Pay link), 'manual' (paid another way) or 'waive' (no charge).
create or replace function public.coach_add_player(p_practice uuid, p_user uuid, p_role text, p_how text default 'owe')
returns jsonb language plpgsql security definer set search_path = public as $$
declare pr public.practices; p public.profiles; st public.settings; s public.signups; price jsonb; via text;
        amt int := 0; owed boolean := false; code uuid; credit uuid;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if p_how not in ('owe', 'manual', 'waive') then raise exception 'Pick owe, paid another way or no charge.'; end if;
  if p_role not in ('field', 'goalie') then raise exception 'Pick field or goalie.'; end if;
  select * into pr from public.practices where id = p_practice for update;
  if not found then raise exception 'Practice not found.'; end if;
  if pr.cancelled then raise exception 'This was cancelled.'; end if;
  if pr.starts_at > now() then
    raise exception 'This has not started yet. Use Invite so they can sign up themselves.';
  end if;
  if p_role = 'goalie' and pr.goalie_cap = 0 then raise exception 'This has no goalie spots.'; end if;
  select * into p from public.profiles where id = p_user;
  if not found then raise exception 'No account for that player.'; end if;
  select * into s from public.signups where practice_id = p_practice and user_id = p_user
    and status in ('pending', 'confirmed', 'waitlist') for update;
  if found and s.status = 'confirmed' then raise exception 'They are already on the list.'; end if;

  price := public.pricing_for(p_user, p_practice);
  via := price ->> 'via';
  if via = 'blocked' then raise exception 'Their account is blocked. Unblock them on the Members tab first.'; end if;
  if via = 'stripe' then
    if p_how = 'owe' then
      via := null; amt := (price ->> 'amount')::int; owed := true; code := (price ->> 'code_id')::uuid;
    elsif p_how = 'manual' then
      amt := (price ->> 'amount')::int; via := 'manual';
    else
      via := 'free';
    end if;
  elsif via = 'credit' then
    credit := (price ->> 'credit_id')::uuid;
  end if;

  if s.id is not null then
    -- On the waitlist, or holding a spot to pay for: this replaces that.
    update public.signups set status = 'confirmed', role = p_role, paid_via = via, amount_cents = amt, credit_id = credit,
        hold_expires_at = null, owed_since = case when owed then now() end, discount_code_id = code, added_by = auth.uid()
      where id = s.id returning * into s;
  else
    insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, credit_id, owed_since,
                                discount_code_id, added_by)
    values (p_practice, p_user, p_role, 'confirmed', via, amt, credit, case when owed then now() end, code, auth.uid())
    returning * into s;
  end if;

  if owed then
    select * into st from public.settings;
    perform public.queue_email(p_user, 'owed',
      'You owe ' || to_char(amt / 100.0, 'FM$999,990.00') || ' for ' || public.owed_label(s.id),
      'Hi ' || coalesce(nullif(p.first_name, ''), 'there') || ',' || E'\n\n'
        || 'A coach added you to ' || public.session_label(p_practice) || '. You owe '
        || to_char(amt / 100.0, 'FM$999,990.00') || '.' || E'\n\n'
        || 'Pay here: ' || st.site_url || '/?pay=' || s.id, p_practice);
  end if;

  return jsonb_build_object('signup_id', s.id, 'via', coalesce(via, 'owe'), 'amount', amt,
    'name', trim(p.first_name || ' ' || p.last_name),
    'card_ok', p.card_charge_ok_at is not null and p.stripe_customer_id is not null,
    'plan', price ->> 'plan', 'credits_left', price -> 'credits_left');
end;
$$;

-- Mark paid: a held spot or waitlist place (as before), or an owed spot.
create or replace function public.coach_mark_paid(p_signup uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  update public.signups set status = 'confirmed', paid_via = 'manual', hold_expires_at = null, owed_since = null
    where id = p_signup
      and (status in ('pending', 'waitlist') or (status = 'confirmed' and owed_since is not null and paid_via is null));
end;
$$;

create or replace function public.coach_waive_owed(p_signup uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  update public.signups set paid_via = 'free', amount_cents = 0, owed_since = null
    where id = p_signup and status = 'confirmed' and owed_since is not null and paid_via is null;
  if not found then raise exception 'Nothing is owed for that spot.'; end if;
end;
$$;

-- Everyone who still owes for a spot a coach added them to.
create or replace function public.coach_owed()
returns table (signup_id uuid, user_id uuid, name text, email text, practice_id uuid, label text, starts_at timestamptz,
               amount_cents int, owed_since timestamptz, added_by_name text, card_ok boolean)
language sql stable security definer set search_path = public as $$
  select s.id, s.user_id, trim(p.first_name || ' ' || p.last_name), p.email, s.practice_id, public.owed_label(s.id),
         pr.starts_at, s.amount_cents, s.owed_since, trim(c.first_name || ' ' || c.last_name),
         p.card_charge_ok_at is not null and p.stripe_customer_id is not null
  from public.signups s
  join public.profiles p on p.id = s.user_id
  join public.practices pr on pr.id = s.practice_id
  left join public.profiles c on c.id = s.added_by
  where public.is_coach() and s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null
  order by pr.starts_at, p.first_name, p.last_name;
$$;

-- What I owe.
create or replace function public.my_owed() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('signup_id', s.id, 'practice_id', s.practice_id,
                                               'label', public.owed_label(s.id), 'amount', s.amount_cents,
                                               'starts_at', pr.starts_at, 'owed_since', s.owed_since)
                            order by pr.starts_at), '[]'::jsonb)
  from public.signups s join public.practices pr on pr.id = s.practice_id
  where s.user_id = auth.uid() and s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null;
$$;

-- For the charge-saved-card function: may this coach charge this spot to the player's saved card, and for how much?
create or replace function public.owed_charge(p_signup uuid, p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.signups; p public.profiles;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'coach') then
    return jsonb_build_object('problem', 'Coaches only.');
  end if;
  select * into s from public.signups where id = p_signup;
  if not found or s.status <> 'confirmed' or s.owed_since is null or s.paid_via is not null or s.amount_cents <= 0 then
    return jsonb_build_object('problem', 'Nothing is owed for that spot.');
  end if;
  select * into p from public.profiles where id = s.user_id;
  if p.card_charge_ok_at is null then
    return jsonb_build_object('problem', 'They have not allowed coaches to charge their saved card. Send them the Pay link instead.');
  end if;
  if p.stripe_customer_id is null then
    return jsonb_build_object('problem', 'They have no saved card yet. Send them the Pay link instead.');
  end if;
  return jsonb_build_object('user_id', s.user_id, 'amount', s.amount_cents, 'customer', p.stripe_customer_id,
                            'email', p.email, 'label', public.owed_label(s.id), 'name', trim(p.first_name || ' ' || p.last_name));
end;
$$;

-- Practice Checkout: may it save the card for coach charges? Only once the player has allowed it.
create or replace function public.saves_card(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select card_charge_ok_at is not null from public.profiles where id = p_user), false);
$$;

-- Card payments, from Checkout or a coach charge. An owed spot is paid whenever the money arrives, even after the
-- session ended; everything else is unchanged from 002.
create or replace function public.confirm_paid(p_signup uuid, p_intent text, p_session text, p_amount int, p_receipt text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.signups; pr public.practices; cap int; desc_text text; reason text;
begin
  select * into s from public.signups where id = p_signup for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'missing'); end if;

  -- Seen this payment before: report what happened then and change nothing.
  if s.stripe_payment_intent = p_intent then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  if exists (select 1 from public.payments where stripe_id = p_intent) then
    return jsonb_build_object('ok', false, 'already', true, 'reason', 'refused');
  end if;

  select * into pr from public.practices where id = s.practice_id for update;
  desc_text := 'Practice ' || to_char(pr.starts_at at time zone 'America/Los_Angeles', 'Dy Mon DD') || ' at ' || pr.title;

  if s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null then
    update public.signups set paid_via = 'stripe', amount_cents = p_amount, stripe_payment_intent = p_intent,
        stripe_session_id = coalesce(p_session, stripe_session_id), owed_since = null
      where id = s.id;
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, receipt_url)
      values (s.user_id, s.id, 'drop_in', desc_text, p_amount, p_intent, p_receipt)
      on conflict (stripe_id) do nothing;
    return jsonb_build_object('ok', true, 'owed', true);
  end if;

  if s.status = 'confirmed' then
    reason := 'duplicate';                                   -- already paid for, covered or marked paid
  elsif pr.cancelled or pr.ends_at <= now() then
    reason := 'closed';
  elsif not (s.status = 'pending' and s.hold_expires_at > now()) then
    -- Hold expired, cancelled or waitlisted: the payment only counts if a spot is still free.
    cap := case s.role when 'goalie' then pr.goalie_cap else pr.field_cap end;
    if public.spots_taken(s.practice_id, s.role) >= cap then reason := 'full'; end if;
  end if;

  if reason is not null then
    -- Keep a record so the player's history shows the charge next to its refund.
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, receipt_url)
      values (s.user_id, s.id, 'drop_in', desc_text || ' (spot not available, refunded)', p_amount, p_intent, p_receipt)
      on conflict (stripe_id) do nothing;
    return jsonb_build_object('ok', false, 'reason', reason);
  end if;

  update public.signups set status = 'confirmed', paid_via = 'stripe', amount_cents = p_amount,
    stripe_payment_intent = p_intent, stripe_session_id = p_session, hold_expires_at = null,
    cancelled_at = null, late_cancel = false where id = s.id;
  insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, receipt_url)
    values (s.user_id, s.id, 'drop_in', desc_text, p_amount, p_intent, p_receipt)
    on conflict (stripe_id) do nothing;
  return jsonb_build_object('ok', true);
end;
$$;

revoke execute on function public.set_card_charge_ok(boolean), public.owed_label(uuid),
  public.coach_add_player(uuid, uuid, text, text), public.coach_waive_owed(uuid), public.coach_owed(), public.my_owed(),
  public.owed_charge(uuid, uuid), public.saves_card(uuid)
  from public, anon, authenticated;
grant execute on function public.set_card_charge_ok(boolean), public.coach_add_player(uuid, uuid, text, text),
  public.coach_waive_owed(uuid), public.coach_owed(), public.my_owed()
  to authenticated;
grant execute on function public.owed_charge(uuid, uuid), public.saves_card(uuid), public.owed_label(uuid) to service_role;
