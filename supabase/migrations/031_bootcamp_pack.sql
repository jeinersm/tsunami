-- 031: the bootcamp 4-pack, sold here (TEAMUP_AUDIT.md: "$65, never expires, one purchase per customer, 4 uses").
--
-- A player buys it on their Account page. It grants a credits row (005) good for pack_sessions bootcamp sessions that
-- never expires. One per person per bootcamp (James, Dec 15: "not more than one per bootcamp (we will likely run 1-2 per
-- year)"): admins name the bootcamp the pack is sold for in Setup (pack_bootcamp), each purchase keeps that name, and a
-- person can have one paid pack per name. TeamUp packs were for earlier bootcamps and don't count. Account credit (029)
-- pays first; a pack it covers needs no
-- Stripe. Otherwise create-checkout opens Stripe Checkout and the webhook completes the purchase. Like a held spot, a
-- purchase waits hold_minutes for payment; expire_holds cancels it after that and the credit it used goes back.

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
  status text not null default 'pending' check (status in ('pending', 'paid', 'cancelled')),
  stripe_session_id text,
  payment_intent text,
  hold_expires_at timestamptz,
  credit_id uuid references public.credits (id) on delete set null,
  created_at timestamptz not null default now(),
  paid_at timestamptz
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

revoke execute on function public.pack_label(int, text), public.pack_owned(uuid, text), public.pack_problem(uuid), public.pack_paid(uuid),
  public.pack_true_up(uuid, int), public.start_pack_purchase(uuid), public.complete_pack_purchase(uuid, text, text, int, text),
  public.pack_credit_back(), public.expire_holds(), public.expire_holds_signups() from public, anon, authenticated;
revoke execute on function public.pack_checkout_opened(uuid, text) from public, anon, authenticated;
grant execute on function public.start_pack_purchase(uuid), public.complete_pack_purchase(uuid, text, text, int, text),
  public.pack_checkout_opened(uuid, text) to service_role;
revoke execute on function public.my_pack() from public, anon;
grant execute on function public.my_pack() to authenticated;
