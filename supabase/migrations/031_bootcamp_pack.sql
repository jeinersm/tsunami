-- 031: the bootcamp 4-pack, sold here (TEAMUP_AUDIT.md: "$65, never expires, one purchase per customer, 4 uses").
--
-- A player buys it on their Account page. It grants a credits row (005) good for pack_sessions bootcamp sessions that
-- never expires. One per person per bootcamp (James, Dec 15: "not more than one per bootcamp (we will likely run 1-2 per
-- year)"): admins name the bootcamp the pack is sold for in Setup (pack_bootcamp), each purchase keeps that name, and a
-- person can have one paid pack per name. TeamUp packs were for earlier bootcamps and don't count. Account credit (029)
-- pays first; a pack it covers needs no
-- Stripe. Otherwise create-checkout opens Stripe Checkout and the webhook completes the purchase. Like a held spot, a
-- purchase waits hold_minutes for payment; expire_holds cancels it after that and the credit it used goes back.
--
-- Refunds are pro-rata (James, Dec 15: "for packs we should refund pro-rata"). An admin refunds a pack, not an amount:
-- the unused sessions (not used or booked) come off their account, and the same share of what they paid goes back, the
-- card part to the card (refund-payment) or as account credit, and any account credit part as account credit. A pack
-- is refunded once, and a refunded pack no longer counts against the one per bootcamp. Refunding a pack payment by
-- amount (the Payments screen's ordinary Refund) is refused in 029, since its sessions would stay.

alter table public.settings
  add column if not exists pack_price_cents int not null default 6500 check (pack_price_cents > 0),
  add column if not exists pack_sessions int not null default 4 check (pack_sessions between 1 and 50),
  add column if not exists pack_on_sale boolean not null default true,
  add column if not exists pack_bootcamp text not null default '' check (char_length(pack_bootcamp) <= 60);
comment on column public.settings.pack_bootcamp is 'The bootcamp the pack is sold for, such as "Spring 2027". One pack per person per name.';

create table if not exists public.pack_purchases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  bootcamp text not null default '',                               -- settings.pack_bootcamp when it was bought
  sessions int not null default 4 check (sessions between 1 and 50),   -- settings.pack_sessions then
  price_cents int not null check (price_cents > 0),
  credit_cents int not null default 0 check (credit_cents >= 0),   -- account credit put toward it
  amount_cents int not null check (amount_cents >= 0),             -- what the card pays (or paid)
  status text not null default 'pending' check (status in ('pending', 'paid', 'cancelled', 'refunded')),
  stripe_session_id text,
  payment_intent text,
  hold_expires_at timestamptz,
  credit_id uuid references public.credits (id) on delete set null,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  refunded_at timestamptz,
  refund_cents int,                 -- back to the card
  refund_credit_cents int,          -- back as account credit
  refunded_sessions int,
  stripe_refund_id text,
  refund_plan_cents int,            -- the card refund refund-payment last asked Stripe for, and when (pack_refund_plan)
  refund_planned_at timestamptz
);
create unique index if not exists pack_purchases_one_paid on public.pack_purchases (user_id, bootcamp) where status = 'paid';
create unique index if not exists pack_purchases_one_pending on public.pack_purchases (user_id) where status = 'pending';
create index if not exists pack_purchases_user_idx on public.pack_purchases (user_id);
create index if not exists pack_purchases_credit_idx on public.pack_purchases (credit_id);
create index if not exists pack_purchases_hold_idx on public.pack_purchases (hold_expires_at) where status = 'pending';
alter table public.pack_purchases enable row level security;
revoke all on public.pack_purchases from anon, authenticated;

create index if not exists account_credit_pack_idx on public.account_credit (pack_purchase_id);
alter table public.account_credit drop constraint if exists account_credit_pack_purchase_fkey;
alter table public.account_credit add constraint account_credit_pack_purchase_fkey
  foreign key (pack_purchase_id) references public.pack_purchases (id) on delete set null;
alter table public.credits drop constraint if exists credits_source_check;
alter table public.credits add constraint credits_source_check check (source in ('coach', 'teamup', 'pack'));
alter table public.payments drop constraint if exists payments_kind_check;
alter table public.payments add constraint payments_kind_check check (kind in ('drop_in', 'membership', 'refund', 'pack'));

-- What a pack is called on receipts, credits and the account page: "Bootcamp 4-pack: Spring 2027".
create or replace function public.pack_label(p_sessions int, p_bootcamp text) returns text
language sql immutable set search_path = public as $$
  select 'Bootcamp ' || p_sessions || '-pack' || coalesce(': ' || nullif(p_bootcamp, ''), '');
$$;

-- Already has the pack for this bootcamp (the one on sale now unless named). Null if not.
create or replace function public.pack_owned(p_user uuid, p_bootcamp text default null) returns text
language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from public.pack_purchases
                           where user_id = p_user and status = 'paid' and bootcamp = b.name)
    then coalesce('You already have the pack for ' || nullif(b.name, '') || '.', 'You already have this bootcamp''s pack.')
         || ' It is one per person per bootcamp.' end
  from (select coalesce(p_bootcamp, (select pack_bootcamp from public.settings)) as name) b;
$$;

create or replace function public.pack_problem(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when not (select pack_on_sale from public.settings) then 'The bootcamp pack is not on sale right now.'
              else public.pack_owned(p_user) end;
$$;

-- Paid in full (card, credit or both): grant the sessions.
create or replace function public.pack_paid(p_purchase uuid) returns void
language plpgsql security definer set search_path = public as $$
declare pp public.pack_purchases; cid uuid;
begin
  select * into pp from public.pack_purchases where id = p_purchase;
  insert into public.credits (user_id, kinds, granted, expires_on, note, source)
    values (pp.user_id, '{bootcamp}', pp.sessions, null, public.pack_label(pp.sessions, pp.bootcamp), 'pack')
    returning id into cid;
  update public.pack_purchases set status = 'paid', paid_at = now(), hold_expires_at = null, credit_id = cid where id = pp.id;
end;
$$;

-- Keep exactly the credit the price still needs after a card payment of p_card (see true_up_credit in 029).
create or replace function public.pack_true_up(p_purchase uuid, p_card int) returns void
language plpgsql security definer set search_path = public as $$
declare pp public.pack_purchases; need int; take int;
begin
  select * into pp from public.pack_purchases where id = p_purchase;
  need := greatest(pp.price_cents - coalesce(p_card, 0), 0);
  if pp.credit_cents > need then
    insert into public.account_credit (user_id, cents, reason, pack_purchase_id, note)
      values (pp.user_id, pp.credit_cents - need, 'returned', pp.id, public.pack_label(pp.sessions, pp.bootcamp) || ' paid by card');
    update public.pack_purchases set credit_cents = need where id = pp.id;
  elsif pp.credit_cents < need then
    take := least(public.account_balance(pp.user_id), need - pp.credit_cents);
    if take > 0 then
      insert into public.account_credit (user_id, cents, reason, pack_purchase_id, note)
        values (pp.user_id, -take, 'used', pp.id, public.pack_label(pp.sessions, pp.bootcamp));
      update public.pack_purchases set credit_cents = credit_cents + take where id = pp.id;
    end if;
  end if;
end;
$$;

-- create-checkout: start (or pick up) a purchase. Returns {problem} when they can't buy one, else the purchase, which
-- is already paid when account credit covered it.
create or replace function public.start_pack_purchase(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pp public.pack_purchases; st public.settings; problem text; take int;
begin
  perform public.lock_account_credit(p_user);   -- one purchase at a time per person, and their balance
  select * into st from public.settings;
  update public.pack_purchases set status = 'cancelled', hold_expires_at = null
    where user_id = p_user and status = 'pending' and hold_expires_at <= now();
  select * into pp from public.pack_purchases where user_id = p_user and status = 'pending';
  if found then return to_jsonb(pp) || jsonb_build_object('problem', null); end if;
  problem := public.pack_problem(p_user);
  if problem is not null then return jsonb_build_object('problem', problem); end if;
  insert into public.pack_purchases (user_id, bootcamp, sessions, price_cents, amount_cents, hold_expires_at)
    values (p_user, st.pack_bootcamp, st.pack_sessions, st.pack_price_cents, st.pack_price_cents,
            now() + make_interval(mins => st.hold_minutes))
    returning * into pp;
  take := least(public.account_balance(p_user), pp.price_cents);
  if take > 0 then
    insert into public.account_credit (user_id, cents, reason, pack_purchase_id, note)
      values (p_user, -take, 'used', pp.id, public.pack_label(pp.sessions, pp.bootcamp));
    update public.pack_purchases set credit_cents = take, amount_cents = amount_cents - take where id = pp.id;
  end if;
  if take = pp.price_cents then perform public.pack_paid(pp.id); end if;
  select * into pp from public.pack_purchases where id = pp.id;
  return to_jsonb(pp) || jsonb_build_object('problem', null);
end;
$$;

-- create-checkout: the Checkout session opened for a purchase still waiting for payment.
create or replace function public.pack_checkout_opened(p_purchase uuid, p_session text) returns void
language sql security definer set search_path = public as $$
  update public.pack_purchases set stripe_session_id = p_session where id = p_purchase and status = 'pending';
$$;

-- The webhook: Stripe took p_amount for this purchase. {ok: true} once it's paid; {ok: false, reason} when it can't be
-- honoured (they already have this bootcamp's pack), and the webhook refunds the card.
create or replace function public.complete_pack_purchase(p_purchase uuid, p_intent text, p_session text, p_amount int,
  p_receipt text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pp public.pack_purchases; owned text; uid uuid;
begin
  select user_id into uid from public.pack_purchases where id = p_purchase;
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'Purchase not found.'); end if;
  perform public.lock_account_credit(uid);      -- same order as start_pack_purchase: this lock, then the row
  select * into pp from public.pack_purchases where id = p_purchase for update;
  if pp.status = 'paid' then
    if pp.payment_intent is not distinct from p_intent then return jsonb_build_object('ok', true, 'already', true); end if;
    return jsonb_build_object('ok', false, 'reason', 'This pack was already paid.');
  end if;
  owned := public.pack_owned(pp.user_id, pp.bootcamp);
  if owned is not null then
    update public.pack_purchases set status = 'cancelled', hold_expires_at = null where id = pp.id and status = 'pending';
    return jsonb_build_object('ok', false, 'reason', owned);
  end if;
  if pp.status = 'cancelled' then
    -- The hold ran out (its credit went back) before the payment arrived. They paid: honour it.
    update public.pack_purchases set status = 'pending' where id = pp.id;
  end if;
  perform public.pack_true_up(pp.id, p_amount);
  update public.pack_purchases set amount_cents = coalesce(p_amount, 0), payment_intent = p_intent,
    stripe_session_id = coalesce(p_session, stripe_session_id) where id = pp.id;
  perform public.pack_paid(pp.id);
  if coalesce(p_amount, 0) > 0 then
    insert into public.payments (user_id, kind, description, amount_cents, stripe_id, payment_intent, receipt_url)
      values (pp.user_id, 'pack', public.pack_label(pp.sessions, pp.bootcamp), p_amount, p_intent, p_intent, p_receipt)
      on conflict (stripe_id) do nothing;
  end if;
  return jsonb_build_object('ok', true, 'already', false);
end;
$$;

-- A purchase that is cancelled while waiting for payment gives back the credit it used.
create or replace function public.pack_credit_back() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.account_credit (user_id, cents, reason, pack_purchase_id, note)
    values (old.user_id, old.credit_cents, 'returned', old.id, public.pack_label(old.sessions, old.bootcamp) || ' not paid');
  new.amount_cents := new.amount_cents + old.credit_cents;
  new.credit_cents := 0;
  return new;
end;
$$;
drop trigger if exists pack_purchases_credit_back on public.pack_purchases;
create trigger pack_purchases_credit_back before update of status on public.pack_purchases for each row
  when (old.credit_cents > 0 and old.status = 'pending' and new.status = 'cancelled')
  execute function public.pack_credit_back();

-- expire_holds (011) also lets go of pack purchases nobody paid for.
alter function public.expire_holds() rename to expire_holds_signups;
create or replace function public.expire_holds() returns int
language plpgsql security definer set search_path = public as $$
declare n int; k int;
begin
  n := public.expire_holds_signups();
  update public.pack_purchases set status = 'cancelled', hold_expires_at = null
    where status = 'pending' and hold_expires_at <= now();
  get diagnostics k = row_count;
  return n + k;
end;
$$;

-- The player's Account page: the price, the bootcamp, and whether they can buy one.
create or replace function public.my_pack() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('price_cents', st.pack_price_cents, 'sessions', st.pack_sessions, 'on_sale', st.pack_on_sale,
                            'bootcamp', st.pack_bootcamp, 'problem', public.pack_problem(auth.uid()),
                            'paid_at', (select paid_at from public.pack_purchases
                                        where user_id = auth.uid() and status = 'paid' and bootcamp = st.pack_bootcamp))
  from public.settings st where auth.uid() is not null;
$$;

-- Money reports file pack payments (and their refunds) under Bootcamps (016).
create or replace function public.coach_money_lines(p_from date, p_to date)
returns table (paid_at timestamptz, month date, receipt_no bigint, name text, category text, kind text, description text,
               amount_cents int, fee_cents int, stripe_id text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select p.created_at, date_trunc('month', p.created_at at time zone 'America/Los_Angeles')::date, p.receipt_no,
    coalesce(nullif(trim(pf.first_name || ' ' || pf.last_name), ''), pf.email),
    case when coalesce(o.kind, p.kind) = 'membership' then 'Memberships'
         when coalesce(o.kind, p.kind) = 'pack' then 'Bootcamps'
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
                     where p.kind = 'refund' and x.kind <> 'refund' and (x.stripe_id = p.refund_for or x.payment_intent = p.refund_for)
                     limit 1) o on true
  left join public.signups s on s.id = coalesce(p.signup_id, o.signup_id)
  left join public.practices pr on pr.id = s.practice_id
  where (p.created_at at time zone 'America/Los_Angeles')::date between p_from and p_to
  order by p.created_at, p.receipt_no;
end;
$$;

-- ---------------------------------------------------------------------------
-- Pro-rata refunds
-- ---------------------------------------------------------------------------

-- What refunding this pack would give back now, or the problem. card_cents goes to the card (capped by what Stripe
-- still holds of the payment), credit_cents is the share of the account credit put toward it.
create or replace function public.pack_refund_quote(p_purchase uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pp public.pack_purchases; unused int := 0; card int := 0; problem text;
begin
  select * into pp from public.pack_purchases where id = p_purchase;
  if not found then return jsonb_build_object('problem', 'No such pack.'); end if;
  if pp.credit_id is not null then unused := greatest(least(public.credits_left(pp.credit_id), pp.sessions), 0); end if;
  problem := case when pp.status = 'refunded' then 'This pack was already refunded.'
                  when pp.status <> 'paid' then 'This pack was never paid for.'
                  when unused = 0 then 'Every session of this pack is used or booked, so there is nothing to refund.' end;
  if pp.payment_intent is not null and pp.amount_cents > 0 then
    card := least(round(pp.amount_cents * unused::numeric / pp.sessions)::int,
                  greatest(pp.amount_cents - public.refunded_so_far(pp.payment_intent), 0));
  end if;
  return jsonb_build_object('purchase_id', pp.id, 'user_id', pp.user_id, 'name', public.person_name(pp.user_id),
    'label', public.pack_label(pp.sessions, pp.bootcamp), 'sessions', pp.sessions, 'unused', unused,
    'card_cents', card, 'credit_cents', round(pp.credit_cents * unused::numeric / pp.sessions)::int,
    'paid_cents', pp.amount_cents, 'paid_credit_cents', pp.credit_cents, 'payment_intent', pp.payment_intent,
    'payment_id', (select id from public.payments where kind = 'pack' and stripe_id = pp.payment_intent), 'problem', problem);
end;
$$;

-- Admins: the quote for a pack, found from its credits (the member's page) or its payment (the Payments screen).
create or replace function public.coach_pack_refund_quote(p_credit uuid, p_payment uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pid uuid;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select pp.id into pid from public.pack_purchases pp
  where (p_credit is not null and pp.credit_id = p_credit)
     or (p_payment is not null and pp.payment_intent = (select stripe_id from public.payments where id = p_payment and kind = 'pack'))
  order by pp.created_at desc limit 1;
  if pid is null then raise exception 'That is not a bootcamp pack bought here.'; end if;
  return public.pack_refund_quote(pid);
end;
$$;

-- The rest of a refund, once any card refund went through: the unused sessions come off, p_credit goes back as account
-- credit (p_card_as_credit of it is the card part, which counts against the payment), and the pack is marked refunded.
-- The caller holds lock_account_credit and the pack row.
create or replace function public.pack_refund_finish(p_purchase uuid, p_actor uuid, p_card int, p_refund text,
  p_card_as_credit int, p_credit int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare q jsonb; pp public.pack_purchases; c public.credits; unused int; left_after int; how text;
begin
  q := public.pack_refund_quote(p_purchase);
  select * into pp from public.pack_purchases where id = p_purchase;
  unused := (q ->> 'unused')::int;
  select * into c from public.credits where id = pp.credit_id for update;
  left_after := c.granted - unused;
  if left_after > 0 then
    update public.credits set granted = left_after, note = note || ' (' || unused || ' refunded)' where id = c.id;
  elsif not exists (select 1 from public.signups where credit_id = c.id) then
    delete from public.credits where id = c.id;
  else   -- only bookings cancelled in time used it: keep the history, nothing left to use
    update public.credits set expires_on = (now() at time zone 'America/Los_Angeles')::date - 1, note = note || ' (refunded)'
    where id = c.id;
  end if;
  if p_card_as_credit > 0 then
    insert into public.account_credit (user_id, cents, reason, note, payment_id, created_by)
      values (pp.user_id, p_card_as_credit, 'refund', 'Refund: ' || (q ->> 'label') || ', ' || unused || ' unused sessions',
              (q ->> 'payment_id')::uuid, p_actor);
  end if;
  if p_credit - coalesce(p_card_as_credit, 0) > 0 then
    insert into public.account_credit (user_id, cents, reason, pack_purchase_id, note, created_by)
      values (pp.user_id, p_credit - coalesce(p_card_as_credit, 0), 'returned', pp.id,
              'Refund: ' || (q ->> 'label') || ', ' || unused || ' unused sessions', p_actor);
  end if;
  update public.pack_purchases set status = 'refunded', refunded_at = now(), refund_cents = coalesce(p_card, 0),
    refund_credit_cents = coalesce(p_credit, 0), refunded_sessions = unused, stripe_refund_id = p_refund
  where id = pp.id;
  how := concat_ws(' and ', case when p_card > 0 then public.fmt_money(p_card) || ' to the card' end,
                   case when p_credit > 0 then public.fmt_money(p_credit) || ' as account credit' end);
  perform public.log_action(p_actor, 'pack_refund', pp.user_id, null,
    'Refunded ' || coalesce(nullif(how, ''), 'nothing') || ' for ' || unused || ' unused sessions of ' || (q ->> 'name') || '''s '
      || (q ->> 'label'),
    jsonb_build_object('purchase_id', pp.id, 'card_cents', p_card, 'credit_cents', p_credit, 'sessions', unused, 'refund', p_refund));
  return jsonb_build_object('already', false, 'card_cents', coalesce(p_card, 0), 'credit_cents', coalesce(p_credit, 0),
                            'sessions', unused);
end;
$$;

-- refund-payment, before refunding the card: what to refund. Raises the problem when there is nothing to refund.
-- Within an hour of the last plan, a retry gets the same card amount and Stripe idempotency key, so if Stripe refunded
-- but recording failed (and Stripe's own refund notice has since lowered what is left), Stripe returns that refund
-- instead of refusing a different amount under the same key.
create or replace function public.pack_refund_plan(p_purchase uuid, p_actor uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare q jsonb; pp public.pack_purchases;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then raise exception 'Admins only.'; end if;
  select * into pp from public.pack_purchases where id = p_purchase for update;
  q := public.pack_refund_quote(p_purchase);
  if q ->> 'problem' is not null then raise exception '%', q ->> 'problem'; end if;
  if pp.refund_planned_at is null or pp.refund_planned_at < now() - interval '1 hour' then
    update public.pack_purchases set refund_plan_cents = (q ->> 'card_cents')::int, refund_planned_at = now()
    where id = pp.id returning * into pp;
  end if;
  return q || jsonb_build_object('card_cents', pp.refund_plan_cents,
    'idempotency_key', 'pack-refund-' || pp.id || '-' || floor(extract(epoch from pp.refund_planned_at))::bigint);
end;
$$;

-- refund-payment, after Stripe refunded p_card (or with no card part, p_refund null): record it and finish.
create or replace function public.record_pack_refund(p_purchase uuid, p_actor uuid, p_refund text, p_card int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pp public.pack_purchases; q jsonb; uid uuid;
begin
  select user_id into uid from public.pack_purchases where id = p_purchase;
  if uid is null then raise exception 'No such pack.'; end if;
  perform public.lock_account_credit(uid);       -- the same order as buying: this lock, then the row
  select * into pp from public.pack_purchases where id = p_purchase for update;
  if pp.status = 'refunded' then
    return jsonb_build_object('already', true, 'card_cents', pp.refund_cents, 'credit_cents', pp.refund_credit_cents,
                              'sessions', pp.refunded_sessions);
  end if;
  q := public.pack_refund_quote(p_purchase);
  if q ->> 'problem' is not null then raise exception '%', q ->> 'problem'; end if;
  if p_refund is not null and coalesce(p_card, 0) > 0 then
    perform public.record_payment_refund((q ->> 'payment_id')::uuid, p_refund, p_card);
  end if;
  return public.pack_refund_finish(p_purchase, p_actor, coalesce(p_card, 0), p_refund, 0, (q ->> 'credit_cents')::int);
end;
$$;

-- Admins: refund a pack as account credit instead: the card part and the credit part both go to their balance.
create or replace function public.coach_refund_pack_as_credit(p_purchase uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pp public.pack_purchases; q jsonb; uid uuid;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select user_id into uid from public.pack_purchases where id = p_purchase;
  if uid is null then raise exception 'No such pack.'; end if;
  perform public.lock_account_credit(uid);
  select * into pp from public.pack_purchases where id = p_purchase for update;
  q := public.pack_refund_quote(p_purchase);
  if q ->> 'problem' is not null then raise exception '%', q ->> 'problem'; end if;
  return public.pack_refund_finish(p_purchase, auth.uid(), 0, null, (q ->> 'card_cents')::int,
                                   (q ->> 'card_cents')::int + (q ->> 'credit_cents')::int);
end;
$$;

revoke execute on function public.pack_label(int, text), public.pack_owned(uuid, text), public.pack_problem(uuid), public.pack_paid(uuid),
  public.pack_true_up(uuid, int), public.start_pack_purchase(uuid), public.complete_pack_purchase(uuid, text, text, int, text),
  public.pack_credit_back(), public.expire_holds(), public.expire_holds_signups() from public, anon, authenticated;
revoke execute on function public.pack_checkout_opened(uuid, text) from public, anon, authenticated;
grant execute on function public.start_pack_purchase(uuid), public.complete_pack_purchase(uuid, text, text, int, text),
  public.pack_checkout_opened(uuid, text) to service_role;
revoke execute on function public.pack_refund_quote(uuid), public.pack_refund_finish(uuid, uuid, int, text, int, int),
  public.pack_refund_plan(uuid, uuid), public.record_pack_refund(uuid, uuid, text, int),
  public.coach_pack_refund_quote(uuid, uuid), public.coach_refund_pack_as_credit(uuid) from public, anon, authenticated;
grant execute on function public.pack_refund_plan(uuid, uuid), public.record_pack_refund(uuid, uuid, text, int) to service_role;
grant execute on function public.coach_pack_refund_quote(uuid, uuid), public.coach_refund_pack_as_credit(uuid) to authenticated;
revoke execute on function public.my_pack() from public, anon;
grant execute on function public.my_pack() to authenticated;
