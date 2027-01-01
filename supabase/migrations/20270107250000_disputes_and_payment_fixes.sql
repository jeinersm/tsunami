-- Fixes from the test of Stripe payments. An admin is told about a payment a player disputes with their bank,
-- and the club's books follow when the bank takes the money back. An admin is told when someone has two memberships
-- that both renew. The money check no longer reports a payment that was refunded in full. And a refund whose answer
-- from Stripe was lost no longer blocks the next one.

-- ---- Disputes ----
-- Until now a dispute was only a line in the activity log. No player here: the payment says whose it is.
create table public.stripe_disputes (
  dispute_id text primary key,
  payment_intent text,
  amount_cents integer not null,
  reason text not null default '',
  status text not null,
  due_by timestamptz,
  opened_at timestamptz not null default now(),
  closed_at timestamptz
);
comment on table public.stripe_disputes is
  'Payments a player disputed with their bank. Only the database''s own functions read it.';
create index stripe_disputes_payment_intent on public.stripe_disputes (payment_intent);
alter table public.stripe_disputes enable row level security;
revoke all on public.stripe_disputes from public, anon, authenticated;

-- While the bank decides, the club must not send the money back another way: the player could get it twice. An inquiry
-- (Stripe's "warning" statuses) is only a question, and a refund settles it.
create function public.payment_disputed(p_intent text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.stripe_disputes
                 where payment_intent = p_intent and status in ('needs_response', 'under_review'));
$$;
revoke all on function public.payment_disputed(text) from public, anon, authenticated;

-- For refund_core.ts: a canceled spot whose refund waits because of a dispute.
create function public.signup_refund_disputed(p_signup uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.signups s
                 where s.id = p_signup and s.status = 'cancelled' and s.refunded_at is null
                   and s.refund_owed_cents > public.refunded_so_far(s.stripe_payment_intent)
                   and public.payment_disputed(s.stripe_payment_intent));
$$;
revoke all on function public.signup_refund_disputed(uuid) from public, anon, authenticated;
grant execute on function public.signup_refund_disputed(uuid) to service_role;

-- Saves what Stripe says about a dispute. Stripe can repeat itself or send the end before the start, so a dispute that
-- is settled stays settled. Money the bank took back leaves the books like a refund does, once.
create function public.record_lost_dispute(d public.stripe_disputes) returns void
language plpgsql security definer set search_path = '' as $$
declare pay public.payments; back int;
begin
  select * into pay from public.payments
    where kind <> 'refund' and (stripe_id = d.payment_intent or payment_intent = d.payment_intent)
    order by created_at limit 1 for no key update;
  if not found then return; end if;
  back := least(d.amount_cents, pay.amount_cents - public.refunded_so_far(pay.stripe_id));
  if back <= 0 then return; end if;
  perform public.record_refund_for_intent(d.payment_intent, d.dispute_id, back);
  update public.payments set description = 'Taken back by the bank: ' || pay.description
    where stripe_id = d.dispute_id and kind = 'refund';
  -- A pack refund that was on its way can't be sent any more, and it holds the pack's sessions.
  update public.pack_purchases set refund_planned_at = null, refund_plan_cents = null, refund_plan_sessions = null,
      refund_plan_credit_cents = null
    where payment_intent = d.payment_intent and status = 'paid';
end;
$$;
revoke all on function public.record_lost_dispute(public.stripe_disputes) from public, anon, authenticated;

create function public.save_stripe_dispute(p_details jsonb, p_closed boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.stripe_disputes;
begin
  insert into public.stripe_disputes as s
      (dispute_id, payment_intent, amount_cents, reason, status, due_by, closed_at)
    values (p_details ->> 'dispute_id', p_details ->> 'payment_intent', (p_details ->> 'amount_cents')::int,
      coalesce(p_details ->> 'reason', ''), p_details ->> 'status', (p_details ->> 'evidence_due_by')::timestamptz,
      case when p_closed or p_details ->> 'status' in ('won', 'lost', 'warning_closed', 'prevented') then now() end)
    on conflict (dispute_id) do update set status = excluded.status, due_by = coalesce(excluded.due_by, s.due_by),
      closed_at = coalesce(s.closed_at, excluded.closed_at)
      where s.closed_at is null or excluded.closed_at is not null
    returning * into d;
  if d.status = 'lost' then perform public.record_lost_dispute(d); end if;
end;
$$;
revoke all on function public.save_stripe_dispute(jsonb, boolean) from public, anon, authenticated;

-- Stripe's message about a payment can arrive after the bank has already taken that payment back.
create function public.payment_after_dispute() returns trigger
language plpgsql security definer set search_path = '' as $$
declare d public.stripe_disputes;
begin
  for d in select * from public.stripe_disputes x
           where x.status = 'lost' and x.payment_intent in (new.stripe_id, new.payment_intent) loop
    perform public.record_lost_dispute(d);
  end loop;
  return null;
end;
$$;
revoke all on function public.payment_after_dispute() from public, anon, authenticated;
create trigger payment_after_dispute after insert on public.payments
  for each row when (new.kind <> 'refund') execute function public.payment_after_dispute();

-- What an admin has to look at. Each goes once it's marked as reviewed, and a lost one is listed again under its own
-- id, because there is something new to do.
create function public.dispute_problems() returns table (review_id text, payment_intent text, message text)
language sql stable security definer set search_path = '' as $$
  select r.id, d.payment_intent,
    case when d.status = 'lost' then
      'The bank took back ' || public.fmt_money(d.amount_cents) || ' from the club: '
        || coalesce(public.person_name(p.user_id) || ' had disputed "' || p.description || '".',
                    'a disputed payment the app has no record of.')
        || case when p.kind = 'membership' and public.member_covers(p.user_id, now())
                  then ' Their membership is still on. End it from their page in Members, or ask them to pay again.'
                when p.kind = 'pack' then ' They may still have sessions from that pack.'
                else '' end
    when d.status = 'won' then
      'The club won ' || public.person_name(p.user_id) || '''s dispute, but their '
        || public.fmt_money(p.amount_cents - public.refunded_so_far(p.stripe_id))
        || ' paid for a spot that was gone. Refund it from Payments.'
    else
      coalesce(public.person_name(p.user_id) || ' disputed "' || p.description || '" ('
                 || public.fmt_money(d.amount_cents) || ') with their bank.',
               'Someone disputed a ' || public.fmt_money(d.amount_cents)
                 || ' payment with their bank. The app has no record of that payment.')
        || ' Answer it in Stripe'
        || coalesce(' by ' || to_char(d.due_by at time zone 'America/Los_Angeles', 'FMMonth FMDD'), '')
        || ', or the club loses the money.'
        || case when public.payment_disputed(d.payment_intent)
                  then ' Don''t pay them back another way meanwhile, or they could get the money twice.'
                else ' You can also settle it by refunding the payment.' end
    end
  from public.stripe_disputes d
  cross join lateral (select d.dispute_id || case when d.status in ('won', 'lost') then ':' || d.status else '' end
    as id) r
  left join lateral (select x.* from public.payments x
                     where x.kind <> 'refund'
                       and (x.stripe_id = d.payment_intent or x.payment_intent = d.payment_intent)
                     order by x.created_at limit 1) p on true
  where (d.closed_at is null or d.status = 'lost'
      -- A late payment the app was about to send back when it was disputed.
      or (d.status = 'won' and p.kind = 'drop_in' and public.refunded_so_far(p.stripe_id) < p.amount_cents
          and not exists (select 1 from public.signups s where s.stripe_payment_intent = p.stripe_id)))
    and not exists (select 1 from public.money_check_reviewed v where v.stripe_id = r.id)
  order by d.due_by nulls last, d.dispute_id;
$$;
revoke all on function public.dispute_problems() from public, anon, authenticated;

-- ---- Refunds from Payments that never got an answer ----
-- Each try holds its amount until Stripe answers. These have waited so long that the try is over: refund_core.ts asks
-- Stripe whether the refund was made, and then records it or lets it go.
create function public.coach_refunds_unanswered(p_payment uuid)
returns table (request_id text, stripe_id text, payment_intent text)
language sql stable security definer set search_path = '' as $$
  select a.request_id, p.stripe_id,
    coalesce(p.payment_intent, case when p.stripe_id like 'pi\_%' then p.stripe_id end)
  from public.coach_refund_attempts a join public.payments p on p.id = a.payment_id
  where a.payment_id = p_payment and a.status = 'reserved' and a.updated_at < now() - interval '10 minutes'
  order by a.created_at;
$$;
revoke all on function public.coach_refunds_unanswered(uuid) from public, anon, authenticated;
grant execute on function public.coach_refunds_unanswered(uuid) to service_role;

-- ---- Two memberships that both renew ----
-- Someone can turn an old one back on in Stripe after buying another. The app keeps the one in use.
create table public.extra_subscriptions (
  stripe_subscription_id text primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  noticed_at timestamptz not null default now()
);
comment on table public.extra_subscriptions is
  'A second Stripe subscription that renews beside the membership in use. Only the database''s own functions read it.';
create index extra_subscriptions_user_id on public.extra_subscriptions (user_id);
alter table public.extra_subscriptions enable row level security;
revoke all on public.extra_subscriptions from public, anon, authenticated;

-- ---- A membership bought to follow the current one ----
-- Someone can buy the next membership before the current one ends. Stripe keeps the new one waiting, and the app shows
-- it. If it's canceled before it starts, they still have what they paid for first, so that is kept here meanwhile.
create table public.membership_before (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  plan_id uuid references public.plans (id),
  stripe_subscription_id text,
  status text not null,
  current_period_end timestamptz not null,
  cancel_at_period_end boolean not null,
  source text not null,
  note text not null default ''
);
comment on table public.membership_before is
  'The membership that is running while a newer one waits to start. Only the database''s own functions read it.';
create index membership_before_plan_id on public.membership_before (plan_id);
alter table public.membership_before enable row level security;
revoke all on public.membership_before from public, anon, authenticated;

-- Keeps what Stripe says about the running one up to date. Called for every subscription, in use or not.
create function public.keep_membership_before(p_user uuid, p_sub text, p_status text, p_end timestamptz,
  p_ending boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare cur public.memberships;
begin
  if p_status in ('active', 'trialing', 'past_due') then
    update public.membership_before set status = p_status, current_period_end = coalesce(p_end, current_period_end),
        cancel_at_period_end = coalesce(p_ending, false)
      where user_id = p_user and stripe_subscription_id = p_sub;
  else
    delete from public.membership_before where user_id = p_user and stripe_subscription_id = p_sub;
  end if;
  select * into cur from public.memberships where user_id = p_user;
  if cur.stripe_subscription_id = p_sub and p_status = 'active' then
    -- The newer one has started. An earlier one with paid time left stays, in case the newer one is ended early.
    delete from public.membership_before where user_id = p_user and current_period_end <= now();
  end if;
end;
$$;
revoke all on function public.keep_membership_before(uuid, text, text, timestamptz, boolean)
  from public, anon, authenticated;

-- The newer one is over before it started: back to the one that is still running. False if there is none.
create function public.restore_membership_before(p_user uuid, p_sub text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare b public.membership_before;
begin
  delete from public.membership_before where user_id = p_user returning * into b;
  if b.user_id is null or b.current_period_end <= now() or b.status not in ('active', 'trialing')
     or b.stripe_subscription_id is not distinct from p_sub then return false; end if;
  update public.memberships set plan_id = b.plan_id, stripe_subscription_id = b.stripe_subscription_id,
      status = b.status, current_period_end = b.current_period_end, cancel_at_period_end = b.cancel_at_period_end,
      source = b.source, note = b.note, reminded_at = null, past_due_since = null, updated_at = now()
    where user_id = p_user and stripe_subscription_id = p_sub;
  delete from public.extra_subscriptions where stripe_subscription_id = b.stripe_subscription_id;
  return true;
end;
$$;
revoke all on function public.restore_membership_before(uuid, text) from public, anon, authenticated;

-- ---- Changes to functions that stay as they are otherwise ----
do $do$
declare source text; fix record; disputed constant text := $x$
  if public.payment_disputed(coalesce(pay.payment_intent, pay.stripe_id)) then
    raise exception 'They disputed this payment with their bank. Wait for the answer, or they could be paid twice.';
  end if;$x$;
begin
  for fix in select * from (values
    ('public.log_stripe_dispute(text, text, text, jsonb)', $x$  if exists ($x$,
      $x$  perform public.save_stripe_dispute(p_details, p_action = 'stripe_dispute_closed');
  if exists ($x$),
    ('public.refunds_due(uuid)', $x$    and (p_signup is null or s.id = p_signup)$x$,
      $x$    and (p_signup is null or s.id = p_signup)
    and not public.payment_disputed(s.stripe_payment_intent)$x$),
    ('public.tournament_refunds_due(uuid)',
      $x$  where tp.status = 'refund' and (p_payment is null or tp.id = p_payment)$x$,
      $x$  where tp.status = 'refund' and (p_payment is null or tp.id = p_payment)
    and not public.payment_disputed(tp.payment_intent)$x$),
    ('public.coach_refund_as_credit(uuid, integer, text)', $x$raise exception 'Payment not found.'; end if;$x$,
      $x$raise exception 'Payment not found.'; end if;$x$ || disputed),
    ('public.coach_refund_plan(uuid, uuid, integer)', $x$raise exception 'Payment not found.'; end if;$x$,
      $x$raise exception 'Payment not found.'; end if;$x$ || disputed),
    ('public.coach_refund_reserve(uuid, uuid, integer, text)', $x$raise exception 'Payment not found.'; end if;$x$,
      $x$raise exception 'Payment not found.'; end if;$x$ || disputed),
    -- A pack has its own refund, which can also be given as credit.
    ('public.pack_refund_plan(uuid, uuid)', $x$  q := public.pack_refund_quote(p_purchase);$x$,
      $x$  if exists (select 1 from public.stripe_disputes where payment_intent = pp.payment_intent
    and status in ('needs_response', 'under_review', 'lost')) then
    raise exception 'They disputed this payment with their bank, so refunding it could pay them twice.';
  end if;
  q := public.pack_refund_quote(p_purchase);$x$),
    -- Money the bank took back isn't among Stripe's refunds.
    ('public.record_money_check(timestamp with time zone, integer, jsonb, jsonb, uuid)',
      $x$where kind = 'refund' and refund_for = pay.stripe_id;$x$,
      $x$where kind = 'refund' and refund_for = pay.stripe_id
      and not exists (select 1 from public.stripe_disputes d where d.dispute_id = stripe_id);$x$),
    -- A payment the app turned down and sent back, such as one for an account that had closed.
    ('public.record_money_check(timestamp with time zone, integer, jsonb, jsonb, uuid)',
      $x$      if not exists (select 1 from public.money_check_reviewed where stripe_id = sid) then
        problems := problems || jsonb_build_object('kind', 'missing_in_app'$x$,
      $x$      if coalesce((c ->> 'refunded')::int, 0) < (c ->> 'amount')::int
        and not exists (select 1 from public.money_check_reviewed where stripe_id = sid) then
        problems := problems || jsonb_build_object('kind', 'missing_in_app'$x$),
    ('public.apply_subscription(uuid, text, uuid, text, text, timestamp with time zone, boolean)',
      $x$  select * into cur from public.memberships where user_id = uid for update;$x$,
      $x$  delete from public.extra_subscriptions where stripe_subscription_id = p_sub;
  perform public.keep_membership_before(uid, p_sub, p_status, p_period_end, p_cancel_at_end);
  select * into cur from public.memberships where user_id = uid for update;
  if cur.stripe_subscription_id = p_sub and p_status in ('canceled', 'unpaid', 'incomplete_expired')
     and public.restore_membership_before(uid, p_sub) then
    return jsonb_build_object('ok', true, 'user_id', uid, 'active', true, 'restored', true);
  end if;
  select * into cur from public.memberships where user_id = uid;$x$),
    ('public.apply_subscription(uuid, text, uuid, text, text, timestamp with time zone, boolean)',
      $x$    if p_status = 'active' and p_period_end < cur.current_period_end - interval '1 day' then$x$,
      $x$    if p_status = 'active' and p_period_end < cur.current_period_end - interval '1 day' then
      if not coalesce(p_cancel_at_end, false) then
        insert into public.extra_subscriptions (stripe_subscription_id, user_id) values (p_sub, uid);
      end if;$x$),
    ('public.apply_subscription(uuid, text, uuid, text, text, timestamp with time zone, boolean)',
      $x$  insert into public.memberships (user_id, plan_id,$x$,
      $x$  -- One that waits for the current one to end. If that one is waiting too, the one before it is still running.
  -- Stripe's first message can be late, so the new one may already say active.
  if p_status in ('trialing', 'active') and cur.stripe_subscription_id is distinct from p_sub
     and cur.current_period_end > now() and public.member_covers(uid, now()) and (cur.status <> 'trialing'
       or not exists (select 1 from public.membership_before where user_id = uid)) then
    insert into public.membership_before as b (user_id, plan_id, stripe_subscription_id, status, current_period_end,
        cancel_at_period_end, source, note)
      values (uid, cur.plan_id, cur.stripe_subscription_id, cur.status, cur.current_period_end,
        cur.cancel_at_period_end, cur.source, coalesce(cur.note, ''))
      on conflict (user_id) do update set plan_id = excluded.plan_id, status = excluded.status,
        stripe_subscription_id = excluded.stripe_subscription_id, current_period_end = excluded.current_period_end,
        cancel_at_period_end = excluded.cancel_at_period_end, source = excluded.source, note = excluded.note;
  end if;
  insert into public.memberships (user_id, plan_id,$x$),
    ('public.close_account(uuid)', $x$  delete from public.invites where user_id = p_user;$x$,
      $x$  delete from public.invites where user_id = p_user;
  delete from public.membership_before where user_id = p_user;
  delete from public.extra_subscriptions where user_id = p_user;$x$),
    ('public.apply_subscription(uuid, text, uuid, text, text, timestamp with time zone, boolean)',
      $x$    return jsonb_build_object('ok', false, 'reason',
      case when p_status in ('active', 'trialing', 'incomplete')$x$,
      $x$    if p_status in ('active', 'trialing', 'past_due') and not coalesce(p_cancel_at_end, false) then
      insert into public.extra_subscriptions (stripe_subscription_id, user_id) values (p_sub, uid);
    end if;
    return jsonb_build_object('ok', false, 'reason',
      case when p_status in ('active', 'trialing', 'incomplete')$x$),
    ('public.app_problems()', $x$    ('money_late', $x$,
      $x$    ('disputes', exists (select 1 from public.dispute_problems())),
    ('money_late', $x$),
    ('public.check_app_health()', $x$array['emails', 'errors', $x$, $x$array['disputes', 'emails', 'errors', $x$),
    ('public.check_app_health()', $x$      when 'space' then 'The database$x$,
      $x$      when 'disputes' then 'A player disputed a payment with their bank. See Club tools, Reports.'
      when 'space' then 'The database$x$),
    ('public.check_app_health()', $x$      when 'space' then 'database space'$x$,
      $x$      when 'disputes' then 'disputed payments' when 'space' then 'database space'$x$),
    ('public.coach_problems()', $x$  select count(*) into n from public.payment_failures where status = 'retrying';$x$,
      $x$  out := out || coalesce((select jsonb_agg(jsonb_build_object('level', 'bad', 'kind', 'dispute',
      'stripe_id', d.review_id, 'payment_intent', d.payment_intent, 'message', d.message))
    from public.dispute_problems() d), '[]'::jsonb);

  out := out || coalesce((select jsonb_agg(jsonb_build_object('level', 'bad', 'kind', 'two_memberships',
      'stripe_id', e.stripe_subscription_id, 'message', public.person_name(e.user_id)
        || ' has a second membership in Stripe that also renews, so they could be charged twice. Ask which one they '
        || 'want, and cancel the other in Stripe.') order by e.noticed_at)
    from public.extra_subscriptions e
    where not exists (select 1 from public.money_check_reviewed v where v.stripe_id = e.stripe_subscription_id)),
    '[]'::jsonb);

  select count(*) into n from public.payment_failures where status = 'retrying';$x$)
  ) as v(name, old_, new_)
  loop
    source := pg_get_functiondef(fix.name::regprocedure);
    if strpos(source, fix.old_) = 0 then raise exception 'The text to change in % was not found.', fix.name; end if;
    execute replace(source, fix.old_, fix.new_);
  end loop;
end;
$do$;

-- Disputes from before this, in the order they came.
do $do$
declare r record;
begin
  for r in select action, details from public.activity_log
    where action in ('stripe_dispute_created', 'stripe_dispute_closed') and details ->> 'dispute_id' is not null
      and details ->> 'amount_cents' is not null and details ->> 'status' is not null
    order by id
  loop
    perform public.save_stripe_dispute(r.details, r.action = 'stripe_dispute_closed');
  end loop;
end;
$do$;

-- ---- How long the text in a profile can be ----
-- The form is not the only way in, and a name is shown to everyone on a roster. New accounts keep what fits, because
-- signing up must not fail; a change that is too long is refused.
create function public.profile_text_limits() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  limits constant jsonb := '{"first_name": 80, "last_name": 80, "phone": 60, "address_line1": 200, "address_line2": 200,
    "city": 100, "region": 100, "postcode": 30, "country": 100, "emergency_name": 160, "emergency_relationship": 100,
    "emergency_phone": 60, "marketing_preference": 200, "usaw_number": 40, "medical_notes": 4000}';
  said jsonb := to_jsonb(new);
  before jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}' end;
  k text; most integer;
begin
  for k, most in select key, value::integer from jsonb_each_text(limits) loop
    continue when char_length(said ->> k) <= most or said ->> k is null or said ->> k = before ->> k;
    if tg_op = 'UPDATE' then
      raise exception '% must be % characters or fewer.', case k when 'address_line1' then 'Address'
        when 'address_line2' then 'The second address line' when 'postcode' then 'ZIP code' when 'region' then 'State'
        when 'usaw_number' then 'USA Water Polo number' when 'medical_notes' then 'Health notes'
        when 'emergency_name' then 'Emergency contact' else upper(left(k, 1)) || replace(substr(k, 2), '_', ' ') end,
        most;
    end if;
    said := jsonb_set(said, array[k], to_jsonb(left(said ->> k, most)));
  end loop;
  if tg_op = 'INSERT' then
    new.first_name := said ->> 'first_name';
    new.last_name := said ->> 'last_name';
  end if;
  -- Line breaks, and marks that turn the text around them, would change how a whole roster reads.
  new.first_name := regexp_replace(new.first_name, '[\x01-\x1f\x7f\u2028-\u202e\u2066-\u2069]+', ' ', 'g');
  new.last_name := regexp_replace(new.last_name, '[\x01-\x1f\x7f\u2028-\u202e\u2066-\u2069]+', ' ', 'g');
  return new;
end;
$$;
revoke all on function public.profile_text_limits() from public, anon, authenticated;
create trigger aa_profile_text_limits before insert or update on public.profiles
  for each row execute function public.profile_text_limits();

-- Nobody's name is this long, and comparing a very long text with every name takes the database seconds.
do $do$
declare
  source text := pg_get_functiondef('public.name_is_close(text, text, text)'::regprocedure);
  old_ constant text := $x$lower(coalesce(p_typed, ''))$x$;
begin
  if strpos(source, old_) = 0 then raise exception 'The text to change in name_is_close was not found.'; end if;
  execute replace(source, old_, $x$lower(left(coalesce(p_typed, ''), 100))$x$);
end;
$do$;

-- ---- Attendance and TeamUp matching, with years of practices ----
-- Both looked through every practice once for each TeamUp record. People at one session share a start time, so each
-- time is looked up once, and only among practices near it. The answers are the same.
do $do$
declare
  source text := pg_get_functiondef('public.attendance_sessions(timestamp with time zone)'::regprocedure);
  old_ constant text := $x$  tu_at as (
    select tu.*, coalesce(
      (select pr.id from pr where pr.id = tu.practice_id),
      (select pr.id from pr
       where (pr.starts_at at time zone 'America/Los_Angeles')::date = $x$ ||
      $x$(tu.starts_at at time zone 'America/Los_Angeles')::date
         and abs(extract(epoch from pr.starts_at - tu.starts_at)) <= 45 * 60
       order by abs(extract(epoch from pr.starts_at - tu.starts_at)), pr.id
       limit 1)) as pid
    from tu
  ),$x$;
  new_ constant text := $x$  pr_on as materialized (
    select id, starts_at, (starts_at at time zone 'America/Los_Angeles')::date as day from pr
  ),
  times as materialized (
    select distinct starts_at, (starts_at at time zone 'America/Los_Angeles')::date as day from tu
  ),
  nearest as materialized (
    select distinct on (t.starts_at) t.starts_at, p.id
    from times t join pr_on p on p.day = t.day
    where abs(extract(epoch from p.starts_at - t.starts_at)) <= 45 * 60
    order by t.starts_at, abs(extract(epoch from p.starts_at - t.starts_at)), p.id
  ),
  tu_at as (
    select tu.*, coalesce(own.id, nearest.id) as pid
    from tu left join pr_on own on own.id = tu.practice_id left join nearest on nearest.starts_at = tu.starts_at
  ),$x$;
begin
  if strpos(source, old_) = 0 then raise exception 'The text to change in attendance_sessions was not found.'; end if;
  execute replace(source, old_, new_);
end;
$do$;

create or replace function teamup.match_registrations() returns integer
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  with times as materialized (
    select distinct a.starts_at, case when a.class_type ilike '%bootcamp%' then 'bootcamp'
      when a.class_type ilike '%olympic%' then 'olympic_club' else 'practice' end as kind
    from teamup.attendances a where a.starts_at is not null
  ), found as materialized (
    select t.starts_at, t.kind, coalesce(
      (select pr.id from teamup.practice_times was join public.practices pr on pr.id = was.practice_id
       where was.starts_at = t.starts_at and not pr.cancelled and pr.kind::text = t.kind
       order by abs(extract(epoch from pr.starts_at - t.starts_at)), pr.id limit 1),
      (select pr.id from public.practices pr
       where pr.starts_at between t.starts_at - interval '90 minutes' and t.starts_at + interval '90 minutes'
         and not pr.cancelled and pr.kind::text = t.kind
         and (pr.starts_at at time zone 'America/Los_Angeles')::date
           = (t.starts_at at time zone 'America/Los_Angeles')::date
       order by abs(extract(epoch from pr.starts_at - t.starts_at)), pr.id limit 1)) as practice
    from times t
  )
  update teamup.attendances a
    set role = case when a.class_type ilike '%goalie%' then 'goalie' else 'field' end, practice_id = f.practice
    from found f
    where a.starts_at = f.starts_at and f.kind = case when a.class_type ilike '%bootcamp%' then 'bootcamp'
      when a.class_type ilike '%olympic%' then 'olympic_club' else 'practice' end;
  select count(*) into n from teamup.attendances
    where status = 'registered' and starts_at > now() and practice_id is not null;
  return n;
end;
$$;

-- ---- Settling what someone owes lets the waitlists they are on move again ----
-- That reached a second practice after the first was already held, while giving credits or starting a membership takes
-- every practice in id order. The two could stop each other, and one of them failed. Take them all in id order first.
create or replace function public.lock_to_settle(p_signup uuid, p_practice uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.practices where id in (
      select p_practice
      union select s.practice_id from public.signups s where s.id = p_signup
      union select w.practice_id from public.signups o
        join public.signups w on w.user_id = o.user_id and w.status = 'waitlist'
        join public.practices pr on pr.id = w.practice_id and not pr.cancelled and pr.starts_at > now()
        where (o.id = p_signup or o.practice_id = p_practice)
          and o.status = 'confirmed' and o.owed_since is not null and o.paid_via is null)
    order by id for update;
end;
$$;
revoke all on function public.lock_to_settle(uuid, uuid) from public, anon, authenticated;

do $do$
declare
  one record; source text;
begin
  for one in select * from (values
    ('public.cancel_signup_after_checkout_check', $x$perform 1 from public.practices where id = $x$, 'p_signup'),
    ('public.cancel_signup_with_quote', $x$perform 1 from public.practices where id=$x$, 'p_signup'),
    ('public.cancel_signup_db', $x$perform 1 from public.practices where id = $x$, 'p_signup'),
    ('public.use_account_credit', $x$perform 1 from public.practices where id = $x$, 'p_signup'),
    ('public.confirm_paid', $x$select * into pr from public.practices$x$, 'p_signup'),
    ('public.coach_mark_paid', $x$select * into pr from public.practices$x$, 'p_signup'),
    ('public.coach_waive_owed', $x$select * into s from public.signups$x$, 'p_signup'),
    ('practice_scheduling.cancel_practice_impl', $x$select * into pr from public.practices$x$, 'null, p_practice'),
    ('public.coach_crisis_cancel_practice', $x$select * into pr from public.practices$x$, 'null, p_practice')
  ) as t(name, before, args) loop
    source := pg_get_functiondef(one.name::regproc);
    if strpos(source, one.before) = 0 then raise exception 'The text to change in % was not found.', one.name; end if;
    execute overlay(source placing 'perform public.lock_to_settle(' || one.args || E');\n  ' || one.before
      from strpos(source, one.before) for length(one.before));
  end loop;
end;
$do$;
