-- 024: two staff levels (James, Dec 14 2026).
--   admin: everything. This is what "coach" meant until now, so every current coach becomes an admin.
--   coach: practice attendance only. Rosters (with phone, emergency contact, medical notes and USA Water Polo
--          warnings, which matter at the pool), waitlists, no-shows and attendance trends. No payments, refunds, prices,
--          settings, members list, practice changes or role changes.
-- Both levels need two-step sign-in (017).
--
-- How the rules ask:
--   is_admin()  admin, signed in with two-step.
--   is_staff()  admin or coach, signed in with two-step.
--   is_coach()  kept for the ~150 checks written before this migration (policies and coach_* functions). It now means
--               admin, so all of them stay admin-only without rewriting them. Their error text still says
--               "Coaches only."; coaches never see it because the app doesn't offer them those actions.
-- Functions that compared profiles.role with 'coach' directly are copied below from their latest definitions with only
-- that comparison changed (cancel_practice_db, cancel_signup_db, coach_refund_plan, owed_charge, join_problem,
-- account_closing, activity_trigger).

-- ---------------------------------------------------------------------------
-- 1. The three checks.
-- ---------------------------------------------------------------------------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2'
     and exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'admin');
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2'
     and exists (select 1 from public.profiles where id = (select auth.uid()) and role in ('admin', 'coach'));
$$;

create or replace function public.is_coach() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin();
$$;

-- ---------------------------------------------------------------------------
-- 2. Everyone who is a coach today keeps every power: they become admins.
-- ---------------------------------------------------------------------------
update public.profiles set role = 'admin' where role = 'coach';

-- ---------------------------------------------------------------------------
-- 3. Admins set levels: player, coach or admin. Still only for a confirmed email (017); the last admin stays.
-- ---------------------------------------------------------------------------
create or replace function public.coach_set_role(p_email text, p_role public.app_role) returns void
language plpgsql security definer set search_path = public as $$
declare target uuid; was public.app_role;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select u.id into target from auth.users u
    where lower(u.email) = lower(trim(p_email)) and u.email_confirmed_at is not null
    order by u.created_at limit 1;
  if target is null then
    raise exception 'No confirmed account with that email yet. Ask them to sign up and click the link in the confirmation email first.';
  end if;
  select role into was from public.profiles where id = target;
  if not found then raise exception 'No account with that email yet. Ask them to sign up first.'; end if;
  if was = 'admin' and p_role <> 'admin'
     and (select count(*) from public.profiles where role = 'admin') <= 1 then
    raise exception 'This is the only admin. Make someone else an admin first.';
  end if;
  update public.profiles set role = p_role where id = target;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Functions that compared the role directly, and the attendance functions coaches now share with admins.
--    Copied from their latest definitions; only the role comparison or the is_coach() check changed.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_practice_db(p_practice uuid, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pr public.practices; refunds jsonb;
begin
  perform public.set_actor(p_actor);
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then
    raise exception 'Coaches only.';
  end if;
  select * into pr from public.practices where id = p_practice for update;
  if not found then raise exception 'Practice not found.'; end if;
  update public.practices set cancelled = true where id = p_practice;
  select coalesce(jsonb_agg(jsonb_build_object('signup_id', id, 'payment_intent', stripe_payment_intent,
                                               'amount', amount_left, 'user_id', user_id)), '[]'::jsonb)
    into refunds
    from (select s.*, s.amount_cents - public.refunded_so_far(s.stripe_payment_intent) as amount_left
          from public.signups s
          where s.practice_id = p_practice and s.status = 'confirmed' and s.paid_via = 'stripe'
            and s.stripe_payment_intent is not null and s.refunded_at is null) x
    where amount_left > 0;
  update public.signups set status = 'cancelled', cancelled_at = now(), late_cancel = false, hold_expires_at = null,
      cancel_reason = 'practice_cancelled',
      refund_pct = case when status = 'confirmed' and paid_via in ('stripe', 'membership', 'credit') then 100 end
    where practice_id = p_practice and status in ('pending', 'confirmed', 'waitlist');
  return jsonb_build_object('refunds', refunds);
end;
$function$;

CREATE OR REPLACE FUNCTION public.cancel_signup_db(p_signup uuid, p_actor uuid, p_force_refund boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.signups; pr public.practices; coach boolean; self boolean; late boolean; pct int; refund boolean; amt int;
begin
  perform public.set_actor(p_actor);
  -- The practice first, then the signup: the same order as signing up, so the two never wait on each other.
  perform 1 from public.practices where id = (select practice_id from public.signups where id = p_signup) for update;
  select * into s from public.signups where id = p_signup for update;
  if not found then raise exception 'Signup not found.'; end if;
  select exists (select 1 from public.profiles where id = p_actor and role = 'admin') into coach;
  if s.user_id <> p_actor and not coach then raise exception 'Not allowed.'; end if;
  if s.status = 'cancelled' then raise exception 'Already cancelled.'; end if;
  select * into pr from public.practices where id = s.practice_id for update;
  self := s.user_id = p_actor;
  late := s.status = 'confirmed' and self and now() > pr.full_refund_by;
  pct := case
    when s.status <> 'confirmed' or coalesce(s.paid_via, '') not in ('stripe', 'membership', 'credit') then null
    when not self or (p_force_refund and coach) then 100
    when s.paid_via in ('stripe', 'credit') and pr.refund_policy = 'none' then 0
    when now() <= pr.full_refund_by then 100
    when now() <= pr.cancel_by then case when s.paid_via in ('membership', 'credit') then 100 else pr.late_refund_pct end
    else 0 end;
  refund := s.paid_via = 'stripe' and s.stripe_payment_intent is not null and s.refunded_at is null and coalesce(pct, 0) > 0;
  amt := case when refund then least((s.amount_cents * pct) / 100,
                                     greatest(s.amount_cents - public.refunded_so_far(s.stripe_payment_intent), 0))
              else 0 end;
  update public.signups set status = 'cancelled', cancelled_at = now(), late_cancel = late, hold_expires_at = null,
      refund_pct = pct,
      cancel_reason = case when not self then 'coach' when s.status = 'confirmed' then 'self' else 'withdrew' end
    where id = s.id;
  perform public.promote_waitlist(s.practice_id);
  return jsonb_build_object('refund', refund and amt > 0, 'payment_intent', s.stripe_payment_intent, 'amount', amt,
                            'paid', s.amount_cents, 'pct', pct, 'late', late, 'user_id', s.user_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.coach_refund_plan(p_payment uuid, p_actor uuid, p_amount integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pay public.payments; refunded int;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then raise exception 'Coaches only.'; end if;
  select * into pay from public.payments where id = p_payment for update;
  if not found or pay.kind = 'refund' then raise exception 'Payment not found.'; end if;
  if pay.stripe_id is null then raise exception 'This payment was not made through Stripe.'; end if;
  select coalesce(-sum(amount_cents), 0) into refunded from public.payments where kind = 'refund' and refund_for = pay.stripe_id;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount to refund.'; end if;
  if p_amount > pay.amount_cents - refunded then
    raise exception 'Only $% of this payment is left to refund.', to_char((pay.amount_cents - refunded) / 100.0, 'FM999990.00');
  end if;
  return jsonb_build_object('payment_id', pay.id, 'kind', pay.kind, 'stripe_id', pay.stripe_id,
                            'payment_intent', coalesce(pay.payment_intent, case when pay.stripe_id like 'pi\_%' then pay.stripe_id end),
                            'amount', p_amount, 'remaining', pay.amount_cents - refunded - p_amount);
end;
$function$;

CREATE OR REPLACE FUNCTION public.owed_charge(p_signup uuid, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.signups; p public.profiles;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then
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
$function$;

CREATE OR REPLACE FUNCTION public.join_problem(p_user uuid, p_practice uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pr public.practices; t public.tiers; coach boolean; invited boolean; missing text; names text; owed text;
begin
  select * into pr from public.practices where id = p_practice;
  t := public.tier_of(p_user, pr.starts_at);
  if t.id is not null and not t.can_sign_up then return 'Your account cannot sign up right now. Talk to a coach.'; end if;
  coach := exists (select 1 from public.profiles where id = p_user and role = 'admin');
  invited := exists (select 1 from public.invites where practice_id = p_practice and user_id = p_user);
  if not coach and not invited then
    if pr.eligibility = 'invite' then return 'This is invite only.'; end if;
    if pr.eligibility = 'tiers' and (t.id is null or not (t.id = any (pr.eligible_tiers))) then
      select string_agg(name, ', ' order by sort) into names from public.tiers where id = any (pr.eligible_tiers);
      return 'This is open to ' || coalesce(names, 'invited players') || ' only.';
    end if;
    if now() < public.opens_for(p_user, p_practice) then return 'Signups have not opened yet.'; end if;
  end if;
  owed := public.owed_problem(p_user);   -- Keep the block from 022 for unpaid sessions.
  if owed is not null then return owed; end if;
  missing := public.missing_agreement(p_user);
  if missing = 'code_of_conduct' then return 'Accept the code of conduct on your Account page first.'; end if;
  if missing = 'usa_water_polo' then return 'Accept the USA Water Polo agreement on your Account page first.'; end if;
  return public.profile_problem(p_user);
end;
$function$;

CREATE OR REPLACE FUNCTION public.account_closing(p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  pf public.profiles; n int; owed int; owed_n int; left_n int; m record;
  blockers text[] := '{}'; warnings text[] := '{}';
  today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  select * into pf from public.profiles where id = p_user;
  if not found then raise exception 'No such account.'; end if;
  if pf.closed_at is not null then
    return jsonb_build_object('closed', true, 'blockers', '[]'::jsonb, 'warnings', '[]'::jsonb);
  end if;

  if pf.role in ('admin', 'coach') then
    blockers := blockers || 'Staff can''t close their account. Ask an admin to make you a player first.'::text;
  end if;
  select count(*) into n from public.signups s join public.practices pr on pr.id = s.practice_id
  where s.user_id = p_user and s.status in ('pending', 'confirmed', 'waitlist') and not pr.cancelled and pr.starts_at > now();
  if n > 0 then
    blockers := blockers || format('You''re signed up for %s upcoming %s. Cancel %s first, so any refund comes back to you.',
                                   n, case when n = 1 then 'session' else 'sessions' end,
                                   case when n = 1 then 'it' else 'them' end);
  end if;
  select count(*), coalesce(sum(s.amount_cents), 0)::int into owed_n, owed from public.signups s
  where s.user_id = p_user and s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null and s.amount_cents > 0;
  if owed_n > 0 then
    blockers := blockers || format('You owe %s for %s %s you came to. Pay it first.', public.fmt_money(owed), owed_n,
                                   case when owed_n = 1 then 'session' else 'sessions' end);
  end if;

  select ms.*, pl.name as plan_name, pl.billing into m
  from public.memberships ms join public.plans pl on pl.id = ms.plan_id
  where ms.user_id = p_user and ms.status in ('active', 'past_due') and coalesce(ms.current_period_end, 'infinity') > now();
  if found then
    if m.billing = 'coach' then
      warnings := warnings || 'Your Complimentary plan ends.'::text;
    else
      warnings := warnings || format('Your %s membership ends now%s, with no refund for the time left.%s', m.plan_name,
        case when m.current_period_end is null then ''
             else ' (it would have run through ' || to_char((m.current_period_end - interval '1 minute') at time zone 'America/Los_Angeles', 'FMMon FMDD, YYYY') || ')' end,
        case when m.stripe_subscription_id is not null and not m.cancel_at_period_end then ' It won''t renew.' else '' end);
    end if;
  end if;
  select coalesce(sum(public.credits_left(c.id)), 0)::int into left_n from public.credits c
  where c.user_id = p_user and (c.expires_on is null or c.expires_on >= today);
  if left_n > 0 then
    warnings := warnings || format('Your %s unused %s will be lost.', left_n, case when left_n = 1 then 'credit' else 'credits' end);
  end if;

  return jsonb_build_object('closed', false, 'blockers', to_jsonb(blockers), 'warnings', to_jsonb(warnings));
end;
$function$;

CREATE OR REPLACE FUNCTION public.activity_trigger()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  actor uuid := public.current_actor();
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  r jsonb := coalesce(n, o);
  subject uuid; practice uuid; label text; who text; changes text; t_old text; t_new text; fields text;
  pr_labels jsonb := '{"title": "pool", "name": "name", "address": "address", "kind": "type", "starts_at": "start",
    "ends_at": "end", "field_cap": "field spots", "goalie_cap": "goalie spots", "fee_cents": "price",
    "opens_at": "signups open", "cancel_by": "cancel cut-off", "full_refund_by": "full refund until",
    "late_refund_pct": "late refund", "refund_policy": "refunds", "eligibility": "who can sign up",
    "eligible_tiers": "tiers", "opens_by_tier": "early access", "note": "note"}';
  set_labels jsonb := '{"drop_in_cents": "drop-in price", "olympic_club_cents": "Olympic Club price",
    "opens_hours": "signups open (hours before)", "cancel_hours": "cancel cut-off (hours before)",
    "full_refund_hours": "full refund until (hours before)", "late_refund_pct": "late refund",
    "hold_minutes": "payment hold (minutes)", "promo_hold_minutes": "waitlist claim time (minutes)",
    "auto_promote_hours": "automatic waitlist moves (hours before)", "quiet_start": "quiet hours start",
    "quiet_end": "quiet hours end", "field_cap": "default field spots", "goalie_cap": "default goalie spots",
    "default_title": "default pool", "default_address": "default address", "site_url": "site address"}';
  code_labels jsonb := '{"code": "code", "percent_off": "discount", "starts_on": "starts", "ends_on": "ends",
    "max_uses": "use limit", "for_practices": "for practices", "plan_ids": "plans", "active": "active", "note": "note"}';
  plan_labels jsonb := '{"name": "name", "amount_cents": "price", "interval": "billing interval",
    "interval_count": "intervals", "practices_per_month": "practices a month", "active": "on sale", "sort": "order",
    "billing": "billing", "duration_days": "days", "covers": "covers"}';
  tier_labels jsonb := '{"name": "name", "sort": "order", "can_sign_up": "can sign up", "practice_fee_cents": "practice price",
    "practices_per_month": "practices a month", "practice_open_hours": "early access to practices (hours)",
    "event_open_hours": "early access to events (hours)", "auto": "automatic", "note": "note"}';
  venue_labels jsonb := '{"name": "name", "address": "address", "sort": "order"}';
  person_fields jsonb := '{"first_name": "first name", "last_name": "last name", "email": "email", "phone": "phone",
    "usaw_number": "USA Water Polo number", "usaw_expires": "USA Water Polo expiry", "birthday": "birthday",
    "emergency_name": "emergency contact", "emergency_relationship": "emergency contact",
    "emergency_phone": "emergency contact", "gender": "gender", "pronouns": "pronouns", "address_line1": "address",
    "address_line2": "address", "city": "address", "region": "address", "postcode": "address", "country": "address",
    "marketing_preference": "marketing preference", "medical_notes": "medical notes"}';
begin
  if actor is null then return null; end if;
  if not exists (select 1 from public.profiles where id = actor and role in ('admin', 'coach')) then return null; end if;

  begin
    if tg_table_schema = 'public' and tg_table_name = 'practices' then
      practice := (r ->> 'id')::uuid;
      label := coalesce(public.session_label(practice), r ->> 'title');
      if tg_op = 'INSERT' then
        perform public.log_action(actor, 'practice_added', null, practice, 'Added ' || label);
      elsif (n ->> 'cancelled')::boolean and not (o ->> 'cancelled')::boolean then
        perform public.log_action(actor, 'practice_cancelled', null, practice, 'Cancelled ' || label);
      else
        changes := public.describe_changes(o, n, pr_labels);
        if changes is not null then
          perform public.log_action(actor, 'practice_edited', null, practice, 'Edited ' || label || ': ' || changes);
        end if;
      end if;

    elsif tg_table_name = 'signups' then
      subject := (r ->> 'user_id')::uuid;
      practice := (r ->> 'practice_id')::uuid;
      if subject = actor or (r ->> 'from_teamup')::boolean then return null; end if;
      label := public.session_label(practice);
      who := public.person_name(subject);
      if tg_op = 'INSERT' and n ->> 'added_by' is not null then
        perform public.log_action(actor, 'player_added', subject, practice,
          'Added ' || who || ' to ' || label || ' (' || case
            when n ->> 'owed_since' is not null then 'owes ' || public.fmt_money((n ->> 'amount_cents')::int)
            when n ->> 'paid_via' = 'manual' then 'paid ' || public.fmt_money((n ->> 'amount_cents')::int) || ' in person'
            when n ->> 'paid_via' = 'free' then 'free'
            else 'covered by ' || coalesce(n ->> 'paid_via', 'their plan') end || ')');
      elsif tg_op = 'UPDATE' then
        if n ->> 'status' = 'cancelled' and o ->> 'status' <> 'cancelled' and n ->> 'cancel_reason' = 'coach' then
          perform public.log_action(actor, 'player_removed', subject, practice,
            'Removed ' || who || ' from ' || label
            || case when n ->> 'refund_pct' is not null and o ->> 'paid_via' = 'stripe'
                    then ' (' || (n ->> 'refund_pct') || '% refund)' else '' end);
        end if;
        if n ->> 'paid_via' = 'manual' and o ->> 'paid_via' is distinct from 'manual' then
          perform public.log_action(actor, 'marked_paid', subject, practice,
            'Marked ' || who || ' paid ' || public.fmt_money((n ->> 'amount_cents')::int) || ' for ' || label);
        end if;
        if o ->> 'owed_since' is not null and n ->> 'owed_since' is null and n ->> 'paid_via' = 'free' then
          perform public.log_action(actor, 'waived', subject, practice,
            'Waived the ' || public.fmt_money((o ->> 'amount_cents')::int) || ' ' || who || ' owed for ' || label);
        end if;
        if (n ->> 'no_show') is distinct from (o ->> 'no_show') then
          perform public.log_action(actor, 'no_show', subject, practice,
            case when (n ->> 'no_show')::boolean then 'Marked ' || who || ' as a no-show for ' || label
                 else 'Cleared ' || who || '''s no-show for ' || label end);
        end if;
      end if;

    elsif tg_table_name = 'profiles' then
      subject := (r ->> 'id')::uuid;
      if subject = actor or tg_op <> 'UPDATE' then return null; end if;
      who := public.person_name(subject);
      if (n ->> 'role') is distinct from (o ->> 'role') then
        perform public.log_action(actor, 'role', subject, null,
          case n ->> 'role' when 'admin' then 'Made ' || who || ' an admin' when 'coach' then 'Made ' || who || ' a coach (attendance only)' else 'Made ' || who || ' a player (no staff access)' end);
      end if;
      if (n ->> 'tier_id') is distinct from (o ->> 'tier_id') or (n ->> 'tier_until') is distinct from (o ->> 'tier_until') then
        select name into t_old from public.tiers where id = (o ->> 'tier_id')::uuid;
        select name into t_new from public.tiers where id = (n ->> 'tier_id')::uuid;
        if exists (select 1 from public.tiers where id = (n ->> 'tier_id')::uuid and not can_sign_up) then
          perform public.log_action(actor, 'blocked', subject, null, 'Blocked ' || who
            || case when coalesce(n ->> 'tier_note', '') <> '' then ': ' || (n ->> 'tier_note') else '' end);
        elsif exists (select 1 from public.tiers where id = (o ->> 'tier_id')::uuid and not can_sign_up) and n ->> 'tier_id' is null then
          perform public.log_action(actor, 'unblocked', subject, null, 'Unblocked ' || who);
        elsif n ->> 'tier_id' is null then
          perform public.log_action(actor, 'tier', subject, null, 'Took ' || who || ' off the ' || coalesce(t_old, '') || ' tier');
        else
          perform public.log_action(actor, 'tier', subject, null, 'Put ' || who || ' on the ' || t_new || ' tier'
            || case when n ->> 'tier_until' is not null then ' until ' || (n ->> 'tier_until') else '' end);
        end if;
      end if;
      select string_agg(distinct f.value #>> '{}', ', ') into fields
        from jsonb_each(person_fields) f where (o -> f.key) is distinct from (n -> f.key);
      if fields is not null then
        perform public.log_action(actor, 'profile_edited', subject, null, 'Changed ' || who || '''s details: ' || fields);
      end if;

    elsif tg_table_name = 'memberships' then
      subject := (r ->> 'user_id')::uuid;
      if subject = actor then return null; end if;
      who := public.person_name(subject);
      select coalesce(name, 'membership') into t_new from public.plans where id = (r ->> 'plan_id')::uuid;
      t_new := coalesce(t_new, 'membership');
      if n ->> 'source' = 'coach' and n ->> 'status' = 'active'
         and (tg_op = 'INSERT' or o ->> 'status' <> 'active' or (o ->> 'plan_id') is distinct from (n ->> 'plan_id')) then
        perform public.log_action(actor, 'comp_on', subject, null, 'Gave ' || who || ' the ' || t_new || ' plan'
          || case when coalesce(n ->> 'note', '') <> '' then ': ' || (n ->> 'note') else '' end);
      elsif tg_op = 'UPDATE' and o ->> 'source' = 'coach' and o ->> 'status' = 'active' and n ->> 'status' <> 'active' then
        perform public.log_action(actor, 'comp_off', subject, null, 'Ended ' || who || '''s ' || t_new || ' plan');
      elsif n ->> 'source' = 'teamup' and (tg_op = 'INSERT' or (o ->> 'current_period_end') is distinct from (n ->> 'current_period_end')) then
        perform public.log_action(actor, 'teamup_membership', subject, null, 'Carried over ' || who || '''s TeamUp '
          || t_new || coalesce(' until ' || to_char((n ->> 'current_period_end')::timestamptz at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY'), ''));
      elsif tg_op = 'UPDATE' and ((o ->> 'status') is distinct from (n ->> 'status')
                                  or (o ->> 'current_period_end') is distinct from (n ->> 'current_period_end')) then
        perform public.log_action(actor, 'membership', subject, null, 'Changed ' || who || '''s ' || t_new || ' membership: '
          || concat_ws('; ',
               case when (o ->> 'status') is distinct from (n ->> 'status') then 'status ' || (o ->> 'status') || ' → ' || (n ->> 'status') end,
               case when (o ->> 'current_period_end') is distinct from (n ->> 'current_period_end')
                    then 'ends ' || public.fmt_when((n ->> 'current_period_end')::timestamptz) end));
      end if;

    elsif tg_table_name = 'credits' then
      subject := (r ->> 'user_id')::uuid;
      if subject = actor then return null; end if;
      who := public.person_name(subject);
      if tg_op = 'INSERT' then
        perform public.log_action(actor, case when r ->> 'source' = 'teamup' then 'teamup_credits' else 'credits_given' end, subject, null,
          case when r ->> 'source' = 'teamup' then 'Carried over ' || who || '''s TeamUp pack: ' else 'Gave ' || who || ' ' end
          || (r ->> 'granted') || ' ' || array_to_string(array(select jsonb_array_elements_text(r -> 'kinds')), '/') || ' credit'
          || case when (r ->> 'granted')::int = 1 then '' else 's' end
          || case when coalesce(r ->> 'note', '') <> '' and r ->> 'source' <> 'teamup' then ': ' || (r ->> 'note') else '' end);
      elsif tg_op = 'DELETE' then
        perform public.log_action(actor, 'credits_removed', subject, null, 'Removed ' || who || '''s unused credits ('
          || (r ->> 'granted') || ')');
      elsif (n ->> 'granted')::int < (o ->> 'granted')::int then
        perform public.log_action(actor, 'credits_taken_back', subject, null, 'Took back '
          || ((o ->> 'granted')::int - (n ->> 'granted')::int) || ' of ' || who || '''s unused credits');
      end if;

    elsif tg_table_name = 'settings' then
      changes := public.describe_changes(o, n, set_labels);
      if changes is not null then perform public.log_action(actor, 'settings', null, null, 'Changed settings: ' || changes); end if;

    elsif tg_table_name in ('plans', 'tiers', 'venues', 'discount_codes') then
      label := case tg_table_name when 'plans' then 'plan ' when 'tiers' then 'tier ' when 'venues' then 'pool '
                                  else 'discount code ' end || coalesce(r ->> 'name', r ->> 'code', '');
      if tg_op = 'INSERT' then
        perform public.log_action(actor, tg_table_name || '_added', null, null, 'Added ' || label
          || case when tg_table_name = 'discount_codes' then ' (' || (r ->> 'percent_off') || '% off)' else '' end);
      elsif tg_op = 'DELETE' then
        perform public.log_action(actor, tg_table_name || '_removed', null, null, 'Removed ' || label);
      else
        changes := public.describe_changes(o, n, case tg_table_name when 'plans' then plan_labels when 'tiers' then tier_labels
                                                   when 'venues' then venue_labels else code_labels end);
        if changes is not null then
          perform public.log_action(actor, tg_table_name || '_edited', null, null, 'Changed ' || label || ': ' || changes);
        end if;
      end if;

    elsif tg_table_name = 'agreements' then
      if tg_op = 'INSERT' then
        perform public.log_action(actor, 'agreement_published', null, null, 'Published ' || (r ->> 'title') || ' (version '
          || (r ->> 'version') || ')');
      elsif tg_op = 'UPDATE' and ((o ->> 'title') is distinct from (n ->> 'title') or (o ->> 'body') is distinct from (n ->> 'body')
                                  or (o ->> 'url') is distinct from (n ->> 'url')) then
        perform public.log_action(actor, 'agreement_edited', null, null, 'Edited the wording of ' || (r ->> 'title') || ' (version '
          || (r ->> 'version') || ')');
      end if;

    elsif tg_table_name = 'invites' then
      subject := (r ->> 'user_id')::uuid;
      practice := (r ->> 'practice_id')::uuid;
      perform public.log_action(actor, case when tg_op = 'DELETE' then 'uninvited' else 'invited' end, subject, practice,
        case when tg_op = 'DELETE' then 'Took back ' || public.person_name(subject) || '''s invite to '
             else 'Invited ' || public.person_name(subject) || ' to ' end || public.session_label(practice));

    elsif tg_table_schema = 'teamup' and tg_table_name = 'imports' and tg_op = 'INSERT' then
      perform public.log_action(actor, 'teamup_import', null, null, 'Imported the TeamUp ' || replace(r ->> 'kind', '_', ' ')
        || ' file' || coalesce(' ' || nullif(r ->> 'file_name', ''), ''));   -- rows arrive in batches afterwards

    elsif tg_table_schema = 'teamup' and tg_table_name = 'customers' and tg_op = 'UPDATE' then
      if (o ->> 'linked_user') is distinct from (n ->> 'linked_user') then
        if n ->> 'linked_user' is not null then
          perform public.log_action(actor, 'teamup_linked', (n ->> 'linked_user')::uuid, null,
            'Connected TeamUp history for ' || coalesce(n ->> 'name', 'a TeamUp person') || ' to ' || public.person_name((n ->> 'linked_user')::uuid));
        else
          perform public.log_action(actor, 'teamup_unlinked', (o ->> 'linked_user')::uuid, null,
            'Disconnected TeamUp history for ' || coalesce(o ->> 'name', 'a TeamUp person') || ' from ' || public.person_name((o ->> 'linked_user')::uuid));
        end if;
      end if;
      if (o ->> 'email') is distinct from (n ->> 'email') then
        perform public.log_action(actor, 'teamup_email', null, null, 'Set the email for TeamUp person ' || coalesce(n ->> 'name', ''));
      end if;
    end if;
  exception when others then
    raise warning 'activity log skipped (%): %', tg_table_name, sqlerrm;
  end;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.coach_set_no_show(p_signup uuid, p_value boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  update public.signups set no_show = p_value where id = p_signup;
end;
$function$;

CREATE OR REPLACE FUNCTION public.coach_attendance_weeks(p_weeks integer DEFAULT 26)
 RETURNS TABLE(week date, source text, sessions integer, attended integer, no_shows integer, late_cancels integer, players integer, spots integer, waitlisted integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'teamup'
AS $function$
declare
  first_week date := (date_trunc('week', now() at time zone 'America/Los_Angeles') - make_interval(weeks => greatest(least(p_weeks, 260), 1) - 1))::date;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return query
  with weeks as (select generate_series(first_week, (now() at time zone 'America/Los_Angeles')::date, interval '1 week')::date as wk),
  app as (
    select date_trunc('week', pr.starts_at at time zone 'America/Los_Angeles')::date as wk, pr.id,
      pr.field_cap + pr.goalie_cap as cap,
      count(*) filter (where s.status = 'confirmed' and not s.no_show) as att,
      count(*) filter (where s.status = 'confirmed' and s.no_show) as ns,
      count(*) filter (where s.status = 'cancelled' and s.late_cancel and s.cancel_reason = 'self') as lc,
      count(*) filter (where s.status = 'waitlist') as wl
    from public.practices pr left join public.signups s on s.practice_id = pr.id
    where not pr.cancelled and pr.starts_at < now()
      and (pr.starts_at at time zone 'America/Los_Angeles')::date >= first_week
    group by 1, 2, 3
  ),
  app_players as (
    select date_trunc('week', pr.starts_at at time zone 'America/Los_Angeles')::date as wk, count(distinct s.user_id) as n
    from public.practices pr join public.signups s on s.practice_id = pr.id
    where not pr.cancelled and pr.starts_at < now() and s.status = 'confirmed' and not s.no_show
      and (pr.starts_at at time zone 'America/Los_Angeles')::date >= first_week
    group by 1
  ),
  tu as (
    select date_trunc('week', a.starts_at at time zone 'America/Los_Angeles')::date as wk,
      count(distinct (a.starts_at, coalesce(a.class_type, ''))) as sess,
      count(*) filter (where lower(a.status) in ('attended', 'registered')) as att,
      count(*) filter (where lower(a.status) = 'no show') as ns,
      count(*) filter (where lower(a.status) = 'late cancelled') as lc,
      count(distinct a.email) filter (where lower(a.status) in ('attended', 'registered')) as n
    from teamup.attendances a
    where a.practice_id is null and a.starts_at < now() and a.starts_at is not null
      and (a.starts_at at time zone 'America/Los_Angeles')::date >= first_week
    group by 1
  )
  select w.wk, 'app', coalesce((select count(*) from app where app.wk = w.wk), 0)::int,
    coalesce((select sum(att) from app where app.wk = w.wk), 0)::int, coalesce((select sum(ns) from app where app.wk = w.wk), 0)::int,
    coalesce((select sum(lc) from app where app.wk = w.wk), 0)::int, coalesce((select n from app_players ap where ap.wk = w.wk), 0)::int,
    coalesce((select sum(cap) from app where app.wk = w.wk), 0)::int, coalesce((select sum(wl) from app where app.wk = w.wk), 0)::int
  from weeks w
  union all
  select w.wk, 'teamup', t.sess::int, t.att::int, t.ns::int, t.lc::int, t.n::int, null::int, null::int
  from weeks w join tu t on t.wk = w.wk
  order by 1, 2;
end;
$function$;

CREATE OR REPLACE FUNCTION public.coach_attendance_slots(p_days integer DEFAULT 90)
 RETURNS TABLE(kind text, weekday integer, day_name text, start_time text, place text, sessions integer, avg_attended numeric, avg_spots numeric, fill_pct integer, avg_waitlisted numeric, no_shows integer, late_cancels integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return query
  with per as (
    select pr.id, pr.kind as k, pr.title as t,
      extract(isodow from pr.starts_at at time zone 'America/Los_Angeles')::int as dow,
      to_char(pr.starts_at at time zone 'America/Los_Angeles', 'FMHH12:MI AM') as tm,
      (pr.starts_at at time zone 'America/Los_Angeles')::time as tod,
      pr.field_cap + pr.goalie_cap as cap,
      count(*) filter (where s.status = 'confirmed' and not s.no_show) as att,
      count(*) filter (where s.status = 'confirmed' and s.no_show) as ns,
      count(*) filter (where s.status = 'cancelled' and s.late_cancel and s.cancel_reason = 'self') as lc,
      count(*) filter (where s.status = 'waitlist') as wl
    from public.practices pr left join public.signups s on s.practice_id = pr.id
    where not pr.cancelled and pr.starts_at < now() and pr.starts_at >= now() - make_interval(days => greatest(least(p_days, 3650), 1))
    group by pr.id
  )
  select per.k, per.dow, trim(to_char(make_date(2024, 1, per.dow), 'Day')), per.tm, per.t, count(*)::int,
    round(avg(per.att), 1), round(avg(per.cap), 1),
    case when sum(per.cap) > 0 then round(100.0 * sum(per.att) / sum(per.cap))::int end,
    round(avg(per.wl), 1), sum(per.ns)::int, sum(per.lc)::int
  from per
  group by per.k, per.dow, per.tm, per.t
  order by per.dow, min(per.tod), per.t;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 5. The roster coaches work from: everyone signed up for the given practices, with what matters at the pool.
-- Coaches can't read the profiles or signups tables directly (those stay admin-only), so they get exactly these columns.
-- owes_cents: added after the start and not paid yet (010). no_shows: their no-shows across all practices.
-- ---------------------------------------------------------------------------
create or replace function public.staff_roster(p_practices uuid[])
returns table (signup_id uuid, practice_id uuid, user_id uuid, first_name text, last_name text, pronouns text,
  role text, status text, place int, paid_via text, owes_cents int, no_show boolean,
  created_at timestamptz, phone text, emergency_name text, emergency_relationship text, emergency_phone text,
  medical_notes text, usaw_expires date, warning text, no_shows int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return query
  select s.id, s.practice_id, s.user_id, pf.first_name, pf.last_name, pf.pronouns, s.role, s.status::text,
    case when s.status = 'waitlist'
      then (row_number() over (partition by s.practice_id, s.role, s.status order by s.created_at, s.id))::int end,
    s.paid_via,
    case when s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null then s.amount_cents end,
    s.no_show, s.created_at, pf.phone, pf.emergency_name, pf.emergency_relationship, pf.emergency_phone,
    pf.medical_notes, pf.usaw_expires, public.usaw_warning(s.user_id, s.practice_id),
    (select count(*)::int from public.signups x where x.user_id = s.user_id and x.no_show)
  from public.signups s join public.profiles pf on pf.id = s.user_id
  where s.practice_id = any (p_practices) and s.status in ('pending', 'confirmed', 'waitlist');
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants. New functions start closed (017); open these to signed-in users. Each checks the level itself.
-- ---------------------------------------------------------------------------
revoke execute on function public.is_admin(), public.is_staff(), public.staff_roster(uuid[]) from public, anon;
grant execute on function public.is_admin(), public.is_staff(), public.staff_roster(uuid[]) to authenticated;
