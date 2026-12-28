-- Phase 8 T4: tournament payments. A player with a spot pays the tournament's price to the club by card, once the
-- tournament has a price, a pay-by date and a refund date. Memberships, credits and Complimentary don't cover it.
-- Dropping out by the refund date gives everything back. After it, the money goes back only once another player takes
-- a spot in the same position. A spot that isn't paid for by its date goes to the next player waiting.
-- As in 20261228120000, every change to one tournament locks its tournaments row first.

alter table public.tournaments add column refund_until date;
comment on column public.tournaments.refund_until is
  'The last Pacific day a player who drops out gets a full refund whether or not their spot is filled.';

alter table public.tournament_players
  add column spot_at timestamptz,
  add column pay_reminded_at timestamptz,
  add column pay_late_told_at timestamptz;
update public.tournament_players set spot_at = now() where status = 'spot';
alter table public.tournament_players
  add constraint tournament_players_spot_at check ((spot_at is null) = (status is distinct from 'spot'));
comment on column public.tournament_players.spot_at is
  'When they got their current spot. A spot given near or after the pay-by date gets 3 days to pay.';

create table public.tournament_payments (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments(id),
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'open' check (status in ('open', 'paid', 'dropped', 'refund', 'closed')),
  method text not null default 'card' check (method in ('card', 'coach')),
  role text check (role in ('field', 'goalie')),
  amount_cents integer not null check (amount_cents > 0),
  payment_intent text unique,
  stripe_session_id text,
  checkout_open boolean not null default false,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  left_at timestamptz,
  refund_owed_at timestamptz,
  refund_tries integer not null default 0,
  constraint tournament_payments_money check (status not in ('paid', 'dropped', 'refund') or paid_at is not null),
  constraint tournament_payments_refund check ((status = 'refund') = (refund_owed_at is not null))
);
comment on table public.tournament_payments is
  'What each player paid for a tournament. open: at checkout. paid: covers their spot. dropped: they left after the '
  'refund date, and get it back if the spot is filled. refund: all of it goes back. closed: nothing was paid by card.';
create unique index tournament_payments_open on public.tournament_payments (tournament_id, user_id)
  where status = 'open';
create unique index tournament_payments_paid on public.tournament_payments (tournament_id, user_id)
  where status in ('paid', 'dropped');
create index tournament_payments_user_idx on public.tournament_payments (user_id);
create index tournament_payments_refund_idx on public.tournament_payments (refund_owed_at) where status = 'refund';
alter table public.tournament_payments enable row level security;
revoke all on public.tournament_payments from anon, authenticated;

create function public.tournament_payable(t public.tournaments) returns boolean
language sql stable set search_path = '' as $$
  select t.price_cents > 0 and t.payment_due_on is not null and t.refund_until is not null
    and t.starts_on > public.pacific_today()
$$;
comment on function public.tournament_payable(public.tournaments) is
  'Players with a spot can pay: the price, the pay-by date and the refund date are set, and it hasn''t started.';

create function public.tournament_pay_by(t public.tournaments, p_spot_at timestamptz) returns date
language sql stable set search_path = '' as $$
  select case when t.price_cents > 0 and p_spot_at is not null
    then greatest(t.payment_due_on, (p_spot_at at time zone 'America/Los_Angeles')::date + 3) end
  where t.payment_due_on is not null
$$;
comment on function public.tournament_pay_by(public.tournaments, timestamptz) is
  'The last Pacific day to pay for a spot: the tournament''s pay-by date, or 3 days after getting the spot if later.';

-- due, late, paid, paid_outside (a coach marked it), dropped, refund, refunded, or null when no payment is involved.
create function public.tournament_payment_state(t public.tournaments, p public.tournament_players) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when p.status = 'spot' then coalesce(
      (select case tp.method when 'coach' then 'paid_outside' else 'paid' end from public.tournament_payments tp
       where tp.tournament_id = t.id and tp.user_id = p.user_id and tp.status = 'paid'),
      case when public.tournament_payable(t) then
        case when public.tournament_pay_by(t, p.spot_at) < public.pacific_today() then 'late' else 'due' end end)
    else (
      select case when tp.status = 'refund' and public.refunded_so_far(tp.payment_intent) >= tp.amount_cents
                  then 'refunded' else tp.status end
      from public.tournament_payments tp
      where tp.tournament_id = t.id and tp.user_id = p.user_id and tp.status in ('dropped', 'refund')
      order by greatest(tp.refund_owed_at, tp.left_at) desc limit 1
    ) end
$$;

create function public.tournament_pay_line(p_tournament uuid, p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select 'Pay ' || public.fmt_money(t.price_cents) || ' by '
      || to_char(public.tournament_pay_by(t, p.spot_at), 'FMDay Mon FMDD') || ' to keep your spot: '
      || (select s.site_url from public.settings s where s.id = 1) || '/#tournaments' || chr(10) || chr(10)
    from public.tournaments t join public.tournament_players p on p.tournament_id = t.id
    where t.id = p_tournament and p.user_id = p_user and public.tournament_payment_state(t, p) in ('due', 'late')
  ), '')
$$;

create function public.tell_coaches(p_subject text, p_body text) returns void
language sql security definer set search_path = '' as $$
  select public.queue_email(p.id, 'tournament', p_subject, p_body || chr(10) || chr(10) || 'Roster: '
    || (select s.site_url from public.settings s where s.id = 1) || '/#tournaments')
  from public.profiles p where p.role in ('admin', 'coach') and p.closed_at is null
$$;

-- p_since is just before the change, so anyone given a spot after it took this one.
create function public.tell_coaches_spot_lost(
  p_tournament uuid, p_user uuid, p_role text, p_since timestamptz, p_why text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  t public.tournaments;
  took text;
begin
  select * into t from public.tournaments where id = p_tournament;
  select string_agg(public.person_name(p.user_id), ', ' order by p.spot_at) into took
  from public.tournament_players p
  where p.tournament_id = p_tournament and p.role = p_role and p.status = 'spot' and p.spot_at >= p_since;
  perform public.tell_coaches(
    public.person_name(p_user) || ' ' || p_why || ': ' || t.name,
    public.person_name(p_user) || ' ' || p_why || ' and no longer has a ' || p_role || ' spot at ' || t.name || '. '
      || case when took is null then 'Nobody took the spot.'
              else took || ' got it from the waitlist. You can give it to someone else.' end);
end;
$$;

-- The money follows the spot, however the spot changed hands.
create function public.stamp_tournament_spot() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status is distinct from 'spot' then
    new.spot_at := null;
  elsif tg_op = 'INSERT' or old.status is distinct from 'spot' then
    new.spot_at := clock_timestamp();
    new.pay_reminded_at := null;
    new.pay_late_told_at := null;
  end if;
  return new;
end;
$$;
create trigger tournament_players_spot_at before insert or update on public.tournament_players
  for each row execute function public.stamp_tournament_spot();

create function public.tell_tournament_refund(p_payment uuid, p_why text) returns void
language sql security definer set search_path = '' as $$
  select public.queue_email(tp.user_id, 'tournament', 'Your refund for ' || t.name,
    'We''re refunding the ' || public.fmt_money(tp.amount_cents) || ' you paid for ' || t.name || ' because ' || p_why
      || '. It goes back to the card you used.')
  from public.tournament_payments tp join public.tournaments t on t.id = tp.tournament_id where tp.id = p_payment
$$;

-- Ask for refunds now instead of at the next hourly run. If the request can't be made, the hourly run sends them.
create function public.send_tournament_refunds_soon() returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.request_refund_send();
exception when others then
  raise warning 'refund request failed: %', sqlerrm;
end;
$$;

create function public.settle_tournament_spot() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  had boolean := tg_op = 'UPDATE' and old.status is not distinct from 'spot';
  has boolean := new.status is not distinct from 'spot';
  cutoff date;
  freed uuid;
begin
  if had = has then return null; end if;
  if has then
    -- Back on the roster with money the club still holds: that pays for this spot too.
    update public.tournament_payments set status = 'paid', left_at = null
    where tournament_id = new.tournament_id and user_id = new.user_id and status = 'dropped';
    if found then return null; end if;
    -- Otherwise this fills the spot of whoever has waited longest for a refund.
    update public.tournament_payments set status = 'refund', refund_owed_at = clock_timestamp()
    where id = (
      select tp.id from public.tournament_payments tp
      where tp.tournament_id = new.tournament_id and tp.status = 'dropped' and tp.role = new.role
      order by tp.left_at, tp.id limit 1
    ) returning id into freed;
    if freed is null then return null; end if;
    perform public.tell_tournament_refund(freed, 'another player took your spot');
  else
    select t.refund_until into cutoff from public.tournaments t where t.id = new.tournament_id;
    update public.tournament_payments tp set
      role = old.role,
      left_at = clock_timestamp(),
      status = case when tp.status = 'open' or tp.method = 'coach' then 'closed'
                    when cutoff < public.pacific_today() then 'dropped' else 'refund' end,
      refund_owed_at = case when tp.status = 'paid' and tp.method = 'card'
                             and coalesce(cutoff >= public.pacific_today(), true) then clock_timestamp() end
    where tp.tournament_id = new.tournament_id and tp.user_id = new.user_id and tp.status in ('open', 'paid');
  end if;
  perform public.send_tournament_refunds_soon();
  return null;
end;
$$;
create trigger tournament_players_money after insert or update on public.tournament_players
  for each row execute function public.settle_tournament_spot();

create function public.start_tournament_payment(p_user uuid, p_tournament uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t public.tournaments;
  mine public.tournament_payments;
  problem text;
begin
  perform public.refuse_if_bookings_paused();
  select * into t from public.tournaments where id = p_tournament for update;
  problem := case
    when t.id is null then 'Tournament not found.'
    when not exists (select 1 from public.tournament_players p join public.profiles pf on pf.id = p.user_id
                     where p.tournament_id = t.id and p.user_id = p_user and p.status = 'spot'
                       and pf.closed_at is null)
      then 'You need a spot on the roster to pay.'
    when exists (select 1 from public.tournament_payments tp
                 where tp.tournament_id = t.id and tp.user_id = p_user and tp.status = 'paid')
      then 'You already paid for this tournament.'
    when t.starts_on <= public.pacific_today() then 'This tournament has started. Talk to a coach about paying.'
    when not public.tournament_payable(t) then 'This tournament isn''t taking payments yet.'
  end;
  if problem is not null then return jsonb_build_object('problem', problem); end if;
  insert into public.tournament_payments as tp (tournament_id, user_id, role, amount_cents)
  select t.id, p_user, p.role, t.price_cents from public.tournament_players p
  where p.tournament_id = t.id and p.user_id = p_user
  on conflict (tournament_id, user_id) where status = 'open'
    do update set amount_cents = excluded.amount_cents, role = excluded.role
  returning * into mine;
  return jsonb_build_object('problem', null, 'id', mine.id, 'amount_cents', mine.amount_cents, 'name', t.name,
    'starts_on', t.starts_on, 'stripe_session_id', mine.stripe_session_id);
end;
$$;
comment on function public.start_tournament_payment(uuid, uuid) is
  'For create-checkout: the payment to open Checkout for, or why this player can''t pay now.';

-- Stripe took the money. It pays for the spot if they still have one that isn't paid for; otherwise all of it goes
-- back.
create function public.complete_tournament_payment(
  p_payment uuid, p_intent text, p_session text, p_amount integer, p_receipt text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t public.tournaments;
  tp public.tournament_payments;
  paid_already boolean;
  good boolean;
begin
  select * into tp from public.tournament_payments where id = p_payment;
  if not found then raise exception 'Tournament payment % not found.', p_payment; end if;
  select * into t from public.tournaments where id = tp.tournament_id for update;
  if exists (select 1 from public.tournament_payments x where x.payment_intent = p_intent) then
    select * into tp from public.tournament_payments x where x.payment_intent = p_intent;
    return jsonb_build_object('payment', tp.id, 'refund', tp.status = 'refund', 'already', true);
  end if;
  select * into tp from public.tournament_payments where id = p_payment for update;
  paid_already := exists (select 1 from public.tournament_payments x
    where x.tournament_id = tp.tournament_id and x.user_id = tp.user_id and x.status in ('paid', 'dropped'));
  good := not paid_already and exists (select 1 from public.tournament_players p
    where p.tournament_id = tp.tournament_id and p.user_id = tp.user_id and p.status = 'spot');
  if tp.payment_intent is not null or tp.method = 'coach' then
    -- This payment already has its money: keep the second one on its own row.
    insert into public.tournament_payments (tournament_id, user_id, role, status, amount_cents)
    values (tp.tournament_id, tp.user_id, tp.role, 'closed', p_amount) returning * into tp;
  end if;
  update public.tournament_payments x set
    status = case when good then 'paid' else 'refund' end,
    amount_cents = p_amount, payment_intent = p_intent, stripe_session_id = p_session, checkout_open = false,
    paid_at = clock_timestamp(), refund_owed_at = case when not good then clock_timestamp() end
  where x.id = tp.id;
  if good then
    update public.tournament_payments x set status = 'closed'
    where x.tournament_id = tp.tournament_id and x.user_id = tp.user_id and x.status = 'open';
  end if;
  insert into public.payments
    (user_id, kind, description, amount_cents, stripe_id, payment_intent, receipt_url, checkout_session_id)
  values (tp.user_id, 'tournament', 'Tournament: ' || t.name || case when good then '' else ' (refunded)' end,
    p_amount, p_intent, p_intent, p_receipt, p_session)
  on conflict (stripe_id) do nothing;
  if not good then
    perform public.tell_tournament_refund(tp.id,
      case when paid_already then 'you had already paid' else 'you no longer have a spot' end);
  end if;
  return jsonb_build_object('payment', tp.id, 'refund', not good, 'already', false);
end;
$$;

create function public.tournament_refunds_due(p_payment uuid default null)
returns table (payment_id uuid, payment_intent text, amount_cents integer, owed_since timestamptz, tries integer)
language sql stable security definer set search_path = '' as $$
  select tp.id, tp.payment_intent, tp.amount_cents - public.refunded_so_far(tp.payment_intent), tp.refund_owed_at,
    tp.refund_tries
  from public.tournament_payments tp
  where tp.status = 'refund' and (p_payment is null or tp.id = p_payment)
    and tp.amount_cents > public.refunded_so_far(tp.payment_intent)
    and not exists (select 1 from public.payments p join public.refund_failures f on f.payment_id = p.id
                    where p.stripe_id = tp.payment_intent and f.failed_at >= tp.refund_owed_at)
  order by tp.refund_owed_at, tp.id
$$;
comment on function public.tournament_refunds_due(uuid) is
  'Tournament refunds still to send. One that failed in Stripe leaves this list and shows under Needs review instead.';

create function public.tournament_refund_refused(p_payment uuid, p_try integer) returns void
language sql security definer set search_path = '' as $$
  update public.tournament_payments set refund_tries = p_try + 1 where id = p_payment and refund_tries = p_try
$$;

create function public.tournament_checkouts_to_close()
returns table (payment_id uuid, session_id text)
language sql stable security definer set search_path = '' as $$
  select tp.id, tp.stripe_session_id from public.tournament_payments tp
  where tp.status = 'closed' and tp.checkout_open and tp.stripe_session_id is not null
$$;
comment on function public.tournament_checkouts_to_close() is
  'Stripe pages still open for a spot the player no longer has, so nobody pays for a spot they lost.';

create function public.tournament_checkout_closed(p_payment uuid) returns void
language sql security definer set search_path = '' as $$
  update public.tournament_payments set checkout_open = false where id = p_payment and status = 'closed'
$$;

create function public.coach_mark_tournament_paid(p_tournament uuid, p_user uuid, p_paid boolean default true)
returns void
language plpgsql security definer set search_path = '' as $$
declare t public.tournaments;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into t from public.tournaments where id = p_tournament for update;
  if not found then raise exception 'Tournament not found.'; end if;
  if coalesce(p_paid, true) then
    if coalesce(t.price_cents, 0) = 0 then raise exception 'This tournament has no price.'; end if;
    if not exists (select 1 from public.tournament_players p
                   where p.tournament_id = p_tournament and p.user_id = p_user and p.status = 'spot') then
      raise exception 'They need a spot on the roster first.';
    end if;
    if exists (select 1 from public.tournament_payments tp
               where tp.tournament_id = p_tournament and tp.user_id = p_user and tp.status = 'paid') then
      raise exception 'They already paid.';
    end if;
    update public.tournament_payments set status = 'closed'
    where tournament_id = p_tournament and user_id = p_user and status = 'open';
    insert into public.tournament_payments (tournament_id, user_id, role, status, method, amount_cents, paid_at)
    select p_tournament, p_user, p.role, 'paid', 'coach', t.price_cents, now()
    from public.tournament_players p where p.tournament_id = p_tournament and p.user_id = p_user;
    perform public.send_tournament_refunds_soon();
  else
    update public.tournament_payments set status = 'closed'
    where tournament_id = p_tournament and user_id = p_user and status = 'paid' and method = 'coach';
    if not found then raise exception 'They paid by card. Refund it from Payments.'; end if;
  end if;
  perform public.log_action(auth.uid(), 'tournament', p_user, null,
    case when coalesce(p_paid, true) then 'Marked ' else 'Unmarked ' end || public.person_name(p_user)
      || ' as paid for ' || t.name);
end;
$$;
comment on function public.coach_mark_tournament_paid(uuid, uuid, boolean) is
  'Admin-only: record that a player paid for a tournament outside the app, or undo it. No card is charged.';

-- Every morning: remind players 2 days before their date, and pass on spots that weren't paid for in time. With
-- nobody waiting, the player keeps the spot and can still pay. Nothing happens while bookings and payments are paused.
create function public.run_tournament_payments() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  t public.tournaments;
  p public.tournament_players;
  began timestamptz;
  taken integer;
  changed integer := 0;
begin
  if public.bookings_paused_message() is not null then return 0; end if;
  for t in select * from public.tournaments x where public.tournament_payable(x) order by x.id loop
    select * into t from public.tournaments x where x.id = t.id for update;
    if not public.tournament_payable(t) then continue; end if;
    for p in
      select * from public.tournament_players x
      where x.tournament_id = t.id and x.status = 'spot' order by x.spot_at, x.user_id
    loop
      case public.tournament_payment_state(t, p)
      when 'due' then
        if p.pay_reminded_at is null and public.tournament_pay_by(t, p.spot_at) <= public.pacific_today() + 2 then
          update public.tournament_players x set pay_reminded_at = now()
          where x.tournament_id = t.id and x.user_id = p.user_id;
          perform public.queue_email(p.user_id, 'tournament', 'Pay for ' || t.name,
            public.tournament_pay_line(t.id, p.user_id)
              || 'If you don''t pay by then, your spot can go to the next player on the waitlist.');
          changed := changed + 1;
        end if;
      when 'late' then
        select count(*) into taken from public.tournament_players x
        where x.tournament_id = t.id and x.role = p.role and x.status = 'spot';
        if taken <= (case p.role when 'goalie' then t.goalie_cap else t.field_cap end) and exists (
          select 1 from public.tournament_players x
          where x.tournament_id = t.id and x.role = p.role and x.status = 'waitlist'
            and coalesce((public.tier_of(x.user_id, now())).can_sign_up, true)
        ) then
          began := clock_timestamp();
          update public.tournament_players x
          set answer = 'out', role = null, status = null, said_in_at = null, team = null, answered_at = began
          where x.tournament_id = t.id and x.user_id = p.user_id;
          perform public.fill_tournament(t.id);
          perform public.queue_email(p.user_id, 'tournament', 'You no longer have a spot: ' || t.name,
            'We didn''t get your payment for ' || t.name || ' by the pay-by date, so your spot went to the next '
              || 'player on the waitlist. Talk to a coach if you still want to play.');
          perform public.tell_coaches_spot_lost(t.id, p.user_id, p.role, began, 'didn''t pay in time');
          perform public.log_action(null, 'tournament', p.user_id, null,
            public.person_name(p.user_id) || ' lost their spot at ' || t.name || ': not paid in time');
          changed := changed + 1;
        elsif p.pay_late_told_at is null then
          update public.tournament_players x set pay_late_told_at = now()
          where x.tournament_id = t.id and x.user_id = p.user_id;
          perform public.tell_coaches(public.person_name(p.user_id) || ' didn''t pay in time: ' || t.name,
            public.person_name(p.user_id) || ' hasn''t paid for ' || t.name || '. Nobody is waiting for a '
              || p.role || ' spot, so they still have it and can still pay.');
          changed := changed + 1;
        end if;
      else null;
      end case;
    end loop;
  end loop;
  return changed;
end;
$$;
comment on function public.run_tournament_payments() is
  'Scheduled every morning: payment reminders, and spots that were not paid for in time.';

-- Checkout: a tournament payment is reserved the way a session or a pack is.
alter table public.booking_checkout_reservations drop constraint booking_checkout_reservations_kind_check,
  add constraint booking_checkout_reservations_kind_check check (kind in ('practice', 'pack', 'tournament'));
alter table public.payments drop constraint payments_kind_check,
  add constraint payments_kind_check check (kind in ('drop_in', 'membership', 'refund', 'pack', 'tournament'));

create or replace function public.reserve_booking_checkout_before_pause(p_kind text, p_booking uuid, p_params jsonb,
  p_expired text DEFAULT NULL::text, p_uncreated uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare r public.booking_checkout_reservations; owner_id uuid; s public.signups; pp public.pack_purchases;
  checkout_amount int;
  tp public.tournament_payments;
begin
  if p_kind = 'practice' then
    select user_id into owner_id from public.signups where id = p_booking;
  elsif p_kind = 'pack' then
    select user_id into owner_id from public.pack_purchases where id = p_booking;
  elsif p_kind = 'tournament' then
    select user_id into owner_id from public.tournament_payments where id = p_booking;
  else
    return jsonb_build_object('problem', 'This booking is no longer available.');
  end if;
  if p_kind = 'pack' and owner_id is not null then perform public.lock_account_credit(owner_id); end if;
  perform 1 from public.profiles where id = owner_id and closed_at is null for share;
  if not found then return jsonb_build_object('problem', 'This booking is no longer available.'); end if;

  select * into r from public.booking_checkout_reservations
    where kind = p_kind and booking_id = p_booking for update;

  if p_kind = 'practice' then
    select * into s from public.signups where id = p_booking for update;
    if not found or s.user_id is distinct from owner_id or s.stripe_payment_intent is not null
       or not ((s.status = 'pending' and s.paid_via is null and s.hold_expires_at > now())
         or (s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null)) then
      return jsonb_build_object('problem', 'This spot is no longer waiting for payment.');
    end if;
    checkout_amount := (p_params #>> '{line_items,0,price_data,unit_amount}')::int;
    if checkout_amount is null or checkout_amount <= 0 or checkout_amount is distinct from s.amount_cents then
      return jsonb_build_object('problem', 'Your payment details changed. Try checkout again.');
    end if;
  elsif p_kind = 'tournament' then
    select * into tp from public.tournament_payments where id = p_booking for update;
    if not found or tp.user_id is distinct from owner_id or tp.status <> 'open' then
      return jsonb_build_object('problem', 'You need a spot on the roster to pay.');
    end if;
    checkout_amount := (p_params #>> '{line_items,0,price_data,unit_amount}')::int;
    if checkout_amount is distinct from tp.amount_cents then
      return jsonb_build_object('problem', 'Your payment details changed. Try checkout again.');
    end if;
  else
    select * into pp from public.pack_purchases where id = p_booking for update;
    if not found or pp.user_id is distinct from owner_id or pp.status <> 'pending'
       or pp.hold_expires_at is null or pp.hold_expires_at <= now() then
      return jsonb_build_object('problem', 'This pack is no longer waiting for payment.');
    end if;
  end if;

  insert into public.booking_checkout_reservations as existing(kind, booking_id, user_id, params, stripe_customer_id)
    values (p_kind, p_booking, owner_id, p_params, p_params->>'customer')
    on conflict (kind, booking_id) do update
      set id = gen_random_uuid(), params = excluded.params, session_id = null,
        stripe_customer_id = excluded.stripe_customer_id, created_at = clock_timestamp()
    where existing.session_id = p_expired or (existing.session_id is null and existing.id = p_uncreated);
  select * into r from public.booking_checkout_reservations where kind = p_kind and booking_id = p_booking;
  return to_jsonb(r);
end;
$$;

create or replace function public.save_booking_checkout(p_kind text, p_booking uuid, p_reservation uuid, p_session
  text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare owner_id uuid;
begin
  select user_id into owner_id from public.booking_checkout_reservations where kind = p_kind and booking_id = p_booking;
  if owner_id is null then return false; end if;
  if p_kind = 'pack' then perform public.lock_account_credit(owner_id); end if;
  perform 1 from public.profiles where closed_at is null and id = owner_id for share;
  if not found then return false; end if;
  update public.booking_checkout_reservations set session_id = p_session, params = null
    where kind = p_kind and booking_id = p_booking and id = p_reservation
      and (session_id is null or session_id = p_session);
  if not found then return false; end if;
  if p_kind = 'practice' then
    perform public.save_signup_checkout(p_booking, p_session);
    update public.signups set stripe_session_id = p_session
      where id = p_booking and status in ('pending', 'confirmed')
        and stripe_payment_intent is null;
  elsif p_kind = 'tournament' then
    -- Marked open whatever happened to the spot meanwhile, so tournament_checkouts_to_close finds it.
    update public.tournament_payments set stripe_session_id = p_session, checkout_open = true
      where id = p_booking and status in ('open', 'closed');
  else
    perform public.pack_checkout_opened(p_booking, p_session);
  end if;
  return true;
end;
$$;

-- What players and coaches see.
create or replace function public.tell_tournament_spot(p_tournament uuid, p_user uuid) returns void
language sql security definer set search_path = '' as $$
  select public.queue_email(p_user, 'tournament', 'You have a spot: ' || t.name,
    'You have a spot on the roster for ' || t.name || ', starting '
      || to_char(t.starts_on, 'FMDay Mon FMDD') || '.' || chr(10) || chr(10)
      || public.tournament_pay_line(p_tournament, p_user)
      || 'If you can''t make it, change your answer to Out: '
      || (select s.site_url from public.settings s where s.id = 1) || '/#tournaments')
  from public.tournaments t where t.id = p_tournament
$$;

create or replace function public.answer_tournament(p_tournament uuid, p_answer text, p_role text default null) returns
  jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  t public.tournaments;
  mine public.tournament_players;
  had public.tournament_players;
  began timestamptz;
  problem text;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if p_answer is null or p_answer not in ('in', 'maybe', 'out') then raise exception 'Answer In, Maybe or Out.'; end if;
  select * into t from public.tournaments where id = p_tournament for update;
  if not found then raise exception 'Tournament not found.'; end if;
  -- Held until commit, so an account can't close while it takes a spot.
  perform 1 from public.profiles p where p.id = me and p.closed_at is null for key share;
  if not found then raise exception 'Sign in first.'; end if;
  if t.starts_on <= public.pacific_today() then
    raise exception 'This tournament has started. Talk to a coach about any change.';
  end if;
  select * into mine from public.tournament_players p where p.tournament_id = p_tournament and p.user_id = me;
  had := mine;
  began := clock_timestamp();

  if p_answer = 'in' and mine.answer = 'in' then
    if p_role is distinct from mine.role then
      raise exception 'You answered In as a %. To switch, answer Out, then In again.',
        case mine.role when 'goalie' then 'goalie' else 'field player' end;
    end if;
    return jsonb_build_object('answer', 'in', 'status', mine.status);
  end if;

  if p_answer <> 'out' and not public.tournament_answers_open(t) then
    raise exception '%', case when t.response_due_on is null or t.field_cap is null
      then 'This tournament isn''t taking answers yet.'
      else 'The reply date has passed. Ask a coach about a spot.' end;
  end if;
  if p_answer = 'in' then
    perform public.refuse_if_bookings_paused();
    if p_role is null or p_role not in ('field', 'goalie') then raise exception 'Pick field or goalie.'; end if;
    if (case p_role when 'goalie' then t.goalie_cap else t.field_cap end) = 0 then
      raise exception 'This tournament has no % spots.', p_role;
    end if;
    problem := public.tournament_join_problem(me);
    if problem is not null then raise exception '%', problem; end if;
  end if;

  insert into public.tournament_players as p (tournament_id, user_id, answer, role, status, said_in_at, answered_at)
  values (
    p_tournament, me, p_answer,
    case when p_answer = 'in' then p_role end,
    case when p_answer = 'in' then 'waitlist' end,
    case when p_answer = 'in' then clock_timestamp() end,
    clock_timestamp()
  )
  on conflict (tournament_id, user_id) do update set
    answer = excluded.answer, role = excluded.role, status = excluded.status, said_in_at = excluded.said_in_at,
    team = null, answered_at = excluded.answered_at;
  perform public.fill_tournament(p_tournament, me);
  select * into mine from public.tournament_players p where p.tournament_id = p_tournament and p.user_id = me;
  perform public.log_action(me, 'tournament', me, null,
    'Answered ' || initcap(p_answer) || ' for ' || t.name
      || case mine.status when 'spot' then ' and has a spot' when 'waitlist' then ' and is on the waitlist'
                          else '' end);
  if had.status = 'spot' then
    perform public.tell_coaches_spot_lost(p_tournament, me, had.role, began, 'dropped out');
  end if;
  return jsonb_build_object('answer', mine.answer, 'status', mine.status);
end;
$$;

create or replace function public.tournament_rosters() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare staff boolean := public.is_staff();
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.closed_at is null) then
    raise exception 'Sign in to view tournaments.';
  end if;
  return coalesce((
    select jsonb_object_agg(r.tournament_id, r.players) from (
      select p.tournament_id, jsonb_agg(
        case when staff then jsonb_build_object(
          'user_id', p.user_id, 'name', public.person_name(p.user_id), 'answer', p.answer, 'role', p.role,
          'status', p.status, 'said_in_at', p.said_in_at, 'team', p.team, 'cap_numbers', pf.cap_numbers,
          'payment', public.tournament_payment_state(t, p), 'pay_by', public.tournament_pay_by(t, p.spot_at)
        ) else jsonb_build_object(
          'name', coalesce(nullif(btrim(pf.first_name || case when pf.last_name <> ''
            then ' ' || left(pf.last_name, 1) || '.' else '' end), ''), 'Player'),
          'role', p.role, 'status', p.status,
          'team', case when t.team_count > 1 and t.teams_published_at is not null then p.team end
        ) end
        order by p.answer, p.status, p.role, p.said_in_at, p.answered_at, p.user_id
      ) as players
      from public.tournament_players p
      join public.tournaments t on t.id = p.tournament_id
      join public.profiles pf on pf.id = p.user_id
      where t.ends_on >= public.pacific_today() and (staff or p.status = 'spot')
      group by p.tournament_id
    ) r
  ), '{}'::jsonb);
end;
$$;

drop function public.tournament_calendar();
create function public.tournament_calendar()
returns table (
  id uuid,
  name text,
  starts_on date,
  ends_on date,
  pool_name text,
  price_cents integer,
  response_due_on date,
  payment_due_on date,
  is_big boolean,
  golden_gate_from date,
  field_cap integer,
  goalie_cap integer,
  team_count smallint,
  teams_published boolean,
  answers_open boolean,
  field_taken integer,
  goalie_taken integer,
  my_answer text,
  my_role text,
  my_status text,
  my_place integer,
  my_team smallint,
  refund_until date,
  my_payment text,
  my_payment_cents integer,
  my_pay_by date
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.closed_at is null) then
    raise exception 'Sign in to view tournaments.';
  end if;
  return query
    select t.id, t.name, t.starts_on, t.ends_on, t.pool_name, t.price_cents,
      t.response_due_on, t.payment_due_on, t.is_big,
      case when t.is_big then date_trunc('week', t.starts_on::timestamp)::date end,
      t.field_cap, t.goalie_cap, t.team_count, t.team_count > 1 and t.teams_published_at is not null,
      public.tournament_answers_open(t), taken.field, taken.goalie,
      me.answer, me.role, me.status,
      case when me.status = 'waitlist' then (
        select count(*)::integer from public.tournament_players w
        where w.tournament_id = t.id and w.role = me.role and w.status = 'waitlist'
          and (w.said_in_at, w.user_id) <= (me.said_in_at, me.user_id)
      ) end,
      case when t.team_count > 1 and t.teams_published_at is not null then me.team end,
      t.refund_until, public.tournament_payment_state(t, me),
      coalesce((select tp.amount_cents from public.tournament_payments tp
                where tp.tournament_id = t.id and tp.user_id = auth.uid() and tp.status in ('paid', 'dropped', 'refund')
                order by tp.status = 'paid' desc, greatest(tp.refund_owed_at, tp.left_at) desc limit 1), t.price_cents),
      case when me.status = 'spot' then public.tournament_pay_by(t, me.spot_at) end
    from public.tournaments t
    left join public.tournament_players me on me.tournament_id = t.id and me.user_id = auth.uid()
    cross join lateral (
      select count(*) filter (where p.role = 'field')::integer as field,
        count(*) filter (where p.role = 'goalie')::integer as goalie
      from public.tournament_players p where p.tournament_id = t.id and p.status = 'spot'
    ) taken
    where t.ends_on >= public.pacific_today()
    order by t.starts_on, t.ends_on, t.name, t.id;
end;
$$;
comment on function public.tournament_calendar() is
  'Upcoming tournaments for signed-in players, with their own answer, spot, payment and published team, and the '
  'Monday of each flagged tournament week.';

drop function public.coach_save_tournament(
  text,date,date,uuid,text,integer,date,date,boolean,integer,integer,integer
);
create function public.coach_save_tournament(
  p_name text,
  p_starts_on date,
  p_ends_on date,
  p_id uuid default null,
  p_pool_name text default null,
  p_price_cents integer default null,
  p_response_due_on date default null,
  p_payment_due_on date default null,
  p_is_big boolean default false,
  p_field_cap integer default null,
  p_goalie_cap integer default null,
  p_team_count integer default null,
  p_refund_until date default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  chosen_name text := nullif(btrim(p_name), '');
  chosen_pool text := nullif(btrim(p_pool_name), '');
  t public.tournaments;
  was public.tournaments;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if chosen_name is null or length(chosen_name) > 120 then
    raise exception 'Enter a tournament name (120 characters or fewer).';
  end if;
  if p_starts_on is null or p_ends_on is null or p_ends_on < p_starts_on then
    raise exception 'Enter a start date and an end date on or after it.';
  end if;
  if length(chosen_pool) > 120 then raise exception 'Enter a pool name of 120 characters or fewer.'; end if;
  if p_price_cents < 0 then raise exception 'Enter a nonnegative tournament price.'; end if;
  if p_price_cents between 1 and 49 then raise exception 'Enter a price of $0, or at least $0.50.'; end if;
  if p_payment_due_on >= p_starts_on then raise exception 'Set the pay-by date before the start date.'; end if;
  if p_refund_until >= p_starts_on then raise exception 'Set the refund date before the start date.'; end if;
  if p_response_due_on >= p_starts_on then raise exception 'Set the reply date before the start date.'; end if;
  if (p_field_cap is null) <> (p_goalie_cap is null) then
    raise exception 'Enter both the field and goalie spots. Use 0 if there are none.';
  end if;
  if p_field_cap not between 0 and 200 or p_goalie_cap not between 0 and 50 then
    raise exception 'Enter up to 200 field spots and up to 50 goalie spots.';
  end if;
  if p_team_count not between 1 and 4 then raise exception 'Pick 1 to 4 teams.'; end if;

  if p_id is null then
    insert into public.tournaments (name, starts_on, ends_on, created_by)
    values (chosen_name, p_starts_on, p_ends_on, auth.uid()) returning * into t;
  else
    select * into t from public.tournaments where id = p_id for update;
    if not found then raise exception 'Tournament not found.'; end if;
    if p_field_cap is null and exists (
      select 1 from public.tournament_players p where p.tournament_id = p_id and p.answer = 'in'
    ) then raise exception 'Players have already answered In. Keep the field and goalie spots.'; end if;
    was := t;
  end if;
  update public.tournaments set
    name = chosen_name,
    starts_on = p_starts_on,
    ends_on = p_ends_on,
    pool_name = chosen_pool,
    price_cents = p_price_cents,
    response_due_on = p_response_due_on,
    payment_due_on = p_payment_due_on,
    refund_until = p_refund_until,
    is_big = coalesce(p_is_big, false),
    field_cap = p_field_cap,
    goalie_cap = p_goalie_cap,
    team_count = coalesce(p_team_count, team_count),
    teams_published_at = case when coalesce(p_team_count, team_count) > 1 then teams_published_at end
  where id = t.id returning * into t;
  if t.announced_at is null and public.tournament_answers_open(t) then
    update public.tournaments set announced_at = now() where id = t.id;
  end if;
  if public.tournament_payable(t) and t.payment_due_on is distinct from was.payment_due_on then
    if t.payment_due_on < public.pacific_today() then
      raise exception 'Set a pay-by date that hasn''t passed.';
    end if;
    update public.tournament_players set pay_reminded_at = null, pay_late_told_at = null where tournament_id = t.id;
  end if;
  if public.tournament_payable(t) and not coalesce(public.tournament_payable(was), false) then
    perform public.queue_email(p.user_id, 'tournament', 'Pay for ' || t.name,
      'You can now pay for ' || t.name || '.' || chr(10) || chr(10)
        || public.tournament_pay_line(t.id, p.user_id))
    from public.tournament_players p where p.tournament_id = t.id and public.tournament_payment_state(t, p) = 'due';
  end if;
  update public.tournament_players set team = null
  where tournament_id = t.id and (t.team_count = 1 or team > t.team_count) and team is not null;
  perform public.fill_tournament(t.id);
  perform public.log_action(auth.uid(), 'tournament', null, null, 'Saved tournament: ' || chosen_name);
  return t.id;
end;
$$;
comment on function public.coach_save_tournament(
  text,date,date,uuid,text,integer,date,date,boolean,integer,integer,integer,date
) is
  'Coach-only: add a tournament with its name and dates, or edit it. Players can answer once it has a reply date and '
  'both spot limits, and pay once it has a price, a pay-by date and a refund date.';

-- Refunds, reports and the go-live clean-up know about tournament payments.
create or replace function public.request_refund_send() RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare url text; token text; req bigint;
begin
  if not exists (
    select 1 from public.refunds_due() d where d.cancelled_at < now() - interval '5 minutes'
  ) and not exists (select 1 from public.tournament_refunds_due())
    and not exists (select 1 from public.tournament_checkouts_to_close()) then return null; end if;
  select decrypted_secret into url from vault.decrypted_secrets where name = 'project_url';
  select coalesce(
    (select decrypted_secret from vault.decrypted_secrets where name = 'send_refunds_token'),
    (select decrypted_secret from vault.decrypted_secrets where name = 'money_check_token')
  ) into token;
  if url is null or token is null then return null; end if;   -- the problems list reports the refund after 2 hours
  select net.http_post(url := rtrim(url, '/') || '/functions/v1/send-refunds',
                       headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', token),
                       body := '{}'::jsonb, timeout_milliseconds := 60000) into req;
  return req;
end;
$$;

create or replace function public.coach_money_lines(p_from date, p_to date) RETURNS TABLE(paid_at timestamp with time
  zone, month date, receipt_no bigint, name text, category text, kind text, description text, amount_cents integer,
    fee_cents integer, stripe_id text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select p.created_at, date_trunc('month', p.created_at at time zone 'America/Los_Angeles')::date, p.receipt_no,
    coalesce(nullif(trim(pf.first_name || ' ' || pf.last_name), ''), pf.email),
    case when coalesce(o.kind, p.kind) = 'membership' then 'Memberships'
         when coalesce(o.kind, p.kind) = 'pack' then 'Bootcamps'
         when coalesce(o.kind, p.kind) = 'tournament' then 'Tournaments'
         when pr.kind = 'event' then 'Events'
         when pr.kind = 'olympic_club' then 'Olympic Club'
         when pr.kind = 'bootcamp' then 'Bootcamps'
         when pr.kind = 'practice' then 'Practices'
         else 'Other' end,
    p.kind, p.description, p.amount_cents, p.fee_cents, p.stripe_id
  from public.payments p
  join public.profiles pf on pf.id = p.user_id
  -- A refund belongs with the payment it refunded (a practice payment's intent, or a membership invoice's intent).
  left join lateral (select x.kind, x.signup_id from public.payments x
                     where p.kind = 'refund' and x.kind <> 'refund' and (x.stripe_id = p.refund_for or x.payment_intent
                       = p.refund_for)
                     limit 1) o on true
  left join public.signups s on s.id = coalesce(p.signup_id, o.signup_id)
  left join public.practices pr on pr.id = s.practice_id
  where (p.created_at at time zone 'America/Los_Angeles')::date between p_from and p_to
  order by p.created_at, p.receipt_no;
end;
$$;

create or replace function public.coach_problems() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare out jsonb := '[]'::jsonb; mc public.money_checks; n int; last_ok timestamptz; j record;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;

  select * into mc from public.money_checks order by id desc limit 1;
  if mc.id is null then
    out := out || jsonb_build_object('level', 'warn', 'kind', 'money_check_never',
      'message', 'The money check has not run yet. Run it from Reports, or wait for tonight''s.');
  else
    if mc.ran_at < now() - interval '36 hours' then
      out := out || jsonb_build_object('level', 'warn', 'kind', 'money_check_stale',
        'message', 'The nightly money check has not run since ' || public.fmt_when(mc.ran_at) || '.');
    end if;
    out := out || coalesce((select jsonb_agg(p || jsonb_build_object('level', 'bad'))
                            from jsonb_array_elements(mc.problems) p
                            where not exists (select 1 from public.money_check_reviewed v where v.stripe_id = p ->>
                              'stripe_id')), '[]'::jsonb);
  end if;

  select count(*) into n from public.signups where status = 'pending' and hold_expires_at < now() - interval
    '20 minutes';
  if n > 0 then
    out := out || jsonb_build_object('level', 'bad', 'kind', 'stuck_holds', 'count', n,
      'message', n || case when n = 1 then ' unpaid hold should have' else ' unpaid holds should have' end
        || ' been released by now, so those spots look taken. The hold timer may have stopped.');
  end if;

  if to_regclass('cron.job_run_details') is not null then
    for j in execute $q$
      select jb.jobname, count(*) filter (where d.status = 'failed' and d.start_time > now() - interval '2 days') as
        failed,
             max(d.end_time) filter (where d.status = 'succeeded') as last_ok
      from cron.job jb left join cron.job_run_details d on d.jobid = jb.jobid group by jb.jobname $q$
    loop
      if j.failed > 0 then
        out := out || jsonb_build_object('level', 'bad', 'kind', 'job_failed', 'count', j.failed,
          'message', 'The scheduled job "' || j.jobname || '" failed ' || j.failed || ' time' || case when j.failed = 1
            then '' else 's' end
            || ' in the last 2 days.');
      end if;
      if j.jobname = 'expire-holds' and (j.last_ok is null or j.last_ok < now() - interval '20 minutes') then
        out := out || jsonb_build_object('level', 'bad', 'kind', 'hold_timer_stopped',
          'message', 'The hold timer has not run since ' || coalesce(public.fmt_when(j.last_ok), 'it was set up') ||
            '.');
      end if;
    end loop;
  end if;

  -- What is still owed, whatever the last attempt said. A refund gets 2 hours, so at least one hourly retry, first.
  select count(*) into n from public.refunds_due() d where d.failed or d.cancelled_at < now() - interval '2 hours';
  if n > 0 then
    out := out || jsonb_build_object('level', 'bad', 'kind', 'refund_failed', 'count', n,
      'message', n || case when n = 1 then ' refund has' else ' refunds have' end
        || ' not gone through. Refunds are tried again every hour. See Practices.');
  end if;

  select count(*) into n from public.tournament_refunds_due() d
    where d.tries > 0 or d.owed_since < now() - interval '2 hours';
  if n > 0 then
    out := out || jsonb_build_object('level', 'bad', 'kind', 'refund_failed', 'count', n,
      'message', n || case when n = 1 then ' tournament refund has' else ' tournament refunds have' end
        || ' not gone through. Refunds are tried again every hour. See Payments.');
  end if;

  -- Refunds Stripe accepted that failed later: one entry per payment, for what is still missing, until it is given
  -- back or someone marks the entry as looked at (which covers the payment's earlier failures too).
  for j in
    select distinct on (coalesce(f.payment_id::text, f.refund_id))
      f.refund_id, f.payment_intent, f.reason, p.id as payment_id, p.description, p.user_id, f.back_cents is null as
        has_pack,
      least(sum(f.amount_cents) over (partition by coalesce(f.payment_id::text, f.refund_id)),
            case when f.back_cents is not null then public.refund_failed_left(p.id) end)::int as cents
    from public.refund_failures f left join public.payments p on p.id = f.payment_id
    where not exists (select 1 from public.refund_failures l join public.money_check_reviewed v on v.stripe_id =
      l.refund_id
                      where l.refund_id = f.refund_id or (l.payment_id = f.payment_id and l.failed_at >= f.failed_at))
      and (p.id is null or public.refund_failed_left(p.id) > 0
           or (f.back_cents is null and exists (select 1 from public.pack_purchases where payment_intent = p.stripe_id
             and status = 'paid')))
    order by coalesce(f.payment_id::text, f.refund_id), f.failed_at desc
  loop
    out := out || jsonb_build_object('level', 'bad', 'kind', 'refund_returned', 'stripe_id', j.refund_id,
      'payment_intent', j.payment_intent,
      'message', case when j.payment_id is null then 'A ' || public.fmt_money(j.cents) || ' refund did not go through: '
                      else public.person_name(j.user_id) || ' did not get a ' || public.fmt_money(j.cents) ||
                        ' refund for "' || j.description || '": ' end
        || public.refund_failed_why(j.reason) || '. '
        || case when j.payment_id is null then 'The app has no record of that payment, so open it in Stripe to see '
          'who it was for and refund it there.'
                when j.reason = 'charge_for_pending_refund_disputed' then
                  'Settle the dispute in Stripe before refunding it, or they could get the money twice.'
                when j.has_pack then 'They still have the pack and its unused sessions. To refund it, start again '
                  'from Payments.'
                else 'It is not sent again by itself. Refund it from Payments, as account credit or to the card again.'
                  end);
  end loop;

  select count(*) into n from public.payment_failures where status = 'retrying';
  if n > 0 then
    out := out || jsonb_build_object('level', 'warn', 'kind', 'membership_failed', 'count', n,
      'message', n || case when n = 1 then ' membership payment has' else ' membership payments have' end ||
        ' failed. See Payments.');
  end if;

  select count(*) into n from public.signups where owed_since < now() - interval '7 days' and paid_via is null and
    status = 'confirmed';
  if n > 0 then
    out := out || jsonb_build_object('level', 'warn', 'kind', 'owed_long', 'count', n,
      'message', n || case when n = 1 then ' player has' else ' players have' end ||
        ' owed for a session for over a week. See Payments.');
  end if;

  select count(*) into n from public.email_outbox where sent_at is null and created_at < now() - interval '1 hour';
  if n > 0 then
    out := out || jsonb_build_object('level', 'warn', 'kind', 'emails_waiting', 'count', n,
      'message', n || case when n = 1 then ' email is' else ' emails are' end
        || ' waiting to be sent. Until email is set up, players only see these messages in the app.');
  end if;
  return out;
end;
$_$;

create or replace function public.clear_test_mode_data(p_confirm text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'public', 'teamup'
    AS $_$
declare
  phrase constant text := 'CLEAR TEST-MODE DATA';
  go constant boolean := p_confirm is not distinct from phrase;
  live text; n int; gone jsonb := '{}'; doomed uuid[]; bought uuid[]; c record; restored int := 0; reset int;
  kept jsonb; review jsonb;
begin
  if p_confirm is not null and not go then
    raise exception 'To clear, pass exactly ''%''. Pass nothing to preview.', phrase;
  end if;

  -- Worth a look in Stripe's test dashboard first. None of it moves real money, so none of it stops the clearing.
  review := jsonb_build_object(
    'pending_coach_card_charges', (select count(*) from public.coach_charge_attempts where state = 'pending'),
    'refunds_still_owed', (select count(*) from public.refunds_due())
      + (select count(*) from public.tournament_refunds_due()),
    'open_booking_checkouts', (select count(*) from public.booking_checkout_reservations where params is not null),
    'test_script_accounts_left_in_place', (select count(*) from auth.users
      where lower(email) ~ '^tsunami-e2e-(player|coach|leaver|staff)-[0-9a-f]{6}@example[.]com$'));

  select s into live from (
    select stripe_session_id from public.signups union all select checkout_session_id from public.payments
    union all select stripe_session_id from public.pack_purchases union all select session_id from
      public.membership_checkout_attempts
    union all select stripe_session_id from public.recurring_checkouts union all select session_id from
      public.booking_checkout_reservations
    union all select session_id from public.signup_checkout_attempts) x(s)
  where s like 'cs\_live\_%' limit 1;
  if live is not null then
    raise exception 'Live-mode Checkouts are already recorded (%). This is only for clearing test mode before going '
      'live.', live;
  end if;

  begin
    select coalesce(array_agg(id), '{}') into doomed from public.signups where not coalesce(from_teamup, false);
    select coalesce(array_agg(user_id), '{}') into bought from public.memberships where source in ('stripe', 'once');

    -- Account credit: entries tied to a test booking, payment or pack, and money refunded to credit. Staff additions
    -- and removals stay, so credit spent on a test booking comes back.
    delete from public.account_credit
    where signup_id = any (doomed) or payment_id is not null or pack_purchase_id is not null
       or (reason in ('refund', 'used', 'returned') and signup_id is null);
    get diagnostics n = row_count; gone := gone || jsonb_build_object('account_credit_entries', n);

    delete from public.coach_charge_attempts; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('coach_card_charges', n);
    delete from public.discount_uses; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('discount_code_uses', n);
    delete from public.discount_code_tries; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('discount_code_tries', n);
    delete from public.refund_failures; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('refund_failures', n);
    delete from public.payments; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('payments_and_refunds', n);
    delete from public.tournament_payments; get diagnostics n = row_count;
    gone := gone || jsonb_build_object('tournament_payments', n);
    delete from public.checkout_refund_states; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('checkout_refund_states', n);
    delete from public.signup_checkout_attempts; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('booking_checkouts', n);
    delete from public.booking_checkout_reservations; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('booking_checkout_reservations', n);
    delete from public.membership_checkout_attempts; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('membership_checkouts', n);
    delete from public.recurring_checkouts; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('recurring_checkouts', n);
    delete from public.payment_failures; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('failed_renewals', n);

    delete from public.signups where id = any (doomed); get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('bookings', n);

    delete from public.rejected_pack_checkouts; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('rejected_pack_checkouts', n);
    delete from public.pack_purchases; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('bootcamp_packs', n);
    delete from public.credits where source = 'pack'; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('bootcamp_pack_sessions', n);

    delete from public.membership_pauses where user_id = any (bought) or stripe_subscription_id is not null;
    get diagnostics n = row_count; gone := gone || jsonb_build_object('membership_pauses', n);
    delete from public.memberships where source in ('stripe', 'once');
    get diagnostics n = row_count; gone := gone || jsonb_build_object('memberships_bought_here', n);
    -- A purchase replaces the membership row, so a TeamUp carry-over it replaced comes back from the TeamUp records.
    for c in select id, linked_user from teamup.customers where linked_user = any (bought) order by linked_at, id loop
      perform teamup.apply(c.id, c.linked_user);
    end loop;
    select count(*) into restored from public.memberships where user_id = any (bought) and source = 'teamup';

    delete from public.email_outbox where sent_at is null and (kind <> 'membership_ending' or user_id = any (bought));
    get diagnostics n = row_count; gone := gone || jsonb_build_object('unsent_emails', n);
    delete from public.push_outbox where sent_at is null; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('unsent_phone_alerts', n);
    delete from public.money_check_reviewed; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('money_check_reviews', n);
    delete from public.money_checks; get diagnostics n = row_count; gone := gone || jsonb_build_object('money_checks',
      n);

    update public.profiles set stripe_customer_id = null, card_charge_ok_at = null
    where stripe_customer_id is not null or card_charge_ok_at is not null;
    get diagnostics reset = row_count;

    kept := jsonb_build_object(
      'accounts', (select count(*) from public.profiles),
      'teamup_bookings', (select count(*) from public.signups),
      'memberships', coalesce((select jsonb_object_agg(source, k) from (select source, count(*) k from
        public.memberships group by 1) m), '{}'),
      'teamup_memberships_given_back', restored,
      'session_credits', coalesce((select jsonb_object_agg(source, k) from (select source, count(*) k from
        public.credits group by 1) m), '{}'),
      'account_credit_cents', (select coalesce(sum(cents), 0) from public.account_credit));

    if not go then
      raise exception using errcode = 'TSPRV', message = 'preview';
    end if;
  exception when sqlstate 'TSPRV' then
    -- Preview: everything above is undone; the counts are what clearing would do.
    null;
  end;

  if go then
    perform public.log_action(null, 'test_data_cleared', null, null,
      'Cleared test-mode bookings and payments before going live',
      jsonb_build_object('deleted', gone, 'stripe_details_cleared', reset, 'kept', kept, 'review', review));
  end if;
  return jsonb_build_object('mode', case when go then 'cleared' else 'preview' end, 'deleted', gone,
    'stripe_details_cleared', reset, 'kept', kept, 'review', review,
    'next', case when go then 'Done. Now set the live Stripe keys (HANDOFF.md).'
                 else format('Nothing changed. To clear, run: select public.clear_test_mode_data(%L);', phrase) end);
end $_$;

revoke execute on function public.tournament_payable(public.tournaments),
  public.tournament_pay_by(public.tournaments, timestamptz),
  public.tournament_payment_state(public.tournaments, public.tournament_players),
  public.tournament_pay_line(uuid, uuid), public.tell_coaches(text, text),
  public.tell_coaches_spot_lost(uuid, uuid, text, timestamptz, text), public.stamp_tournament_spot(),
  public.tell_tournament_refund(uuid, text), public.send_tournament_refunds_soon(), public.settle_tournament_spot(),
  public.run_tournament_payments()
  from public, anon, authenticated, service_role;
revoke execute on function public.start_tournament_payment(uuid, uuid),
  public.complete_tournament_payment(uuid, text, text, integer, text), public.tournament_refunds_due(uuid),
  public.tournament_refund_refused(uuid, integer), public.tournament_checkouts_to_close(),
  public.tournament_checkout_closed(uuid)
  from public, anon, authenticated;
grant execute on function public.start_tournament_payment(uuid, uuid),
  public.complete_tournament_payment(uuid, text, text, integer, text), public.tournament_refunds_due(uuid),
  public.tournament_refund_refused(uuid, integer), public.tournament_checkouts_to_close(),
  public.tournament_checkout_closed(uuid)
  to service_role;
revoke execute on function public.tournament_calendar(), public.coach_mark_tournament_paid(uuid, uuid, boolean),
  public.coach_save_tournament(text,date,date,uuid,text,integer,date,date,boolean,integer,integer,integer,date)
  from public, anon;
grant execute on function public.tournament_calendar(), public.coach_mark_tournament_paid(uuid, uuid, boolean),
  public.coach_save_tournament(text,date,date,uuid,text,integer,date,date,boolean,integer,integer,integer,date)
  to authenticated, service_role;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('tournament-payments', '7 17 * * *', 'select public.run_tournament_payments()');
  end if;
end $$;
