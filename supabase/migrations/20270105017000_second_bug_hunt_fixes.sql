-- Fixes from the second bug hunt of December 30, 2026.
--   * Days added by a pause on a TeamUp membership survive the next TeamUp upload.
--   * Changing a practice's time no longer drops the spots carried over from TeamUp at the next upload.
--   * Two TeamUp packs with the same name are added up, and sessions used from an older one don't count twice.
--   * A Complimentary membership a coach ended stays ended after an upload.
--   * The renewal list knows when someone already has a membership here that lasts longer than TeamUp's.
--   * The "ends soon" email is sent again when a pause moves the end date.
--   * Complimentary waits while the player has a membership payment page open.
--   * Tournaments: a player waiting for a refund still gets it when their spot is filled by a change of position, a
--     full refund means they haven't paid, and nobody can be given a spot once it is over.

-- ---- Pauses on TeamUp memberships ----
alter table public.membership_pauses add column on_teamup boolean not null default false;
comment on column public.membership_pauses.on_teamup is
  'The membership came from TeamUp, so each upload adds shift_days to TeamUp''s own end date.';
update public.membership_pauses z set on_teamup = true
  from public.memberships m
  where m.user_id = z.user_id and m.source = 'teamup' and z.stripe_subscription_id is null
    and exists (select 1 from teamup.customers c where c.linked_user = z.user_id);

-- ---- Practices whose time changed after TeamUp players were matched to them ----
create table teamup.practice_times (
  practice_id uuid not null references public.practices (id) on delete cascade,
  starts_at timestamptz not null,
  primary key (practice_id, starts_at)
);
create index practice_times_starts_at on teamup.practice_times (starts_at);
comment on table teamup.practice_times is
  'When TeamUp says a practice starts, kept when its time changes here, so uploads still find it.';
alter table teamup.practice_times enable row level security;
revoke all on teamup.practice_times from public, anon, authenticated;

create function teamup.keep_practice_time() returns trigger
  language plpgsql security definer
  set search_path to ''
  as $$
begin
  insert into teamup.practice_times (practice_id, starts_at)
    select distinct new.id, a.starts_at from teamup.attendances a
    where a.practice_id = new.id and a.starts_at is not null
    on conflict do nothing;
  return null;
end;
$$;
revoke all on function teamup.keep_practice_time() from public, anon, authenticated;
create trigger practices_keep_teamup_time after update of starts_at on public.practices
  for each row when (old.starts_at is distinct from new.starts_at) execute function teamup.keep_practice_time();
-- Practices already moved since the last upload.
insert into teamup.practice_times (practice_id, starts_at)
  select distinct a.practice_id, a.starts_at from teamup.attendances a join public.practices p on p.id = a.practice_id
  where a.starts_at is not null and p.starts_at <> a.starts_at
  on conflict do nothing;

create or replace function teamup.match_registrations() returns integer
  language plpgsql security definer
  set search_path to 'public', 'teamup'
  as $$
declare n int;
begin
  update teamup.attendances a set
    role = case when a.class_type ilike '%goalie%' then 'goalie' else 'field' end,
    practice_id = (
      select pr.id from public.practices pr
      left join teamup.practice_times was on was.practice_id = pr.id and was.starts_at = a.starts_at
      where not pr.cancelled
        and pr.kind = case when a.class_type ilike '%bootcamp%' then 'bootcamp'
                           when a.class_type ilike '%olympic%' then 'olympic_club' else 'practice' end
        and (was.practice_id is not null
          or ((pr.starts_at at time zone 'America/Los_Angeles')::date
                = (a.starts_at at time zone 'America/Los_Angeles')::date
              and abs(extract(epoch from pr.starts_at - a.starts_at)) <= 5400))
      order by was.practice_id is null, abs(extract(epoch from pr.starts_at - a.starts_at)), pr.id limit 1)
  where a.starts_at is not null;
  select count(*) into n from teamup.attendances
  where status = 'registered' and starts_at > now() and practice_id is not null;
  return n;
end;
$$;

create or replace function teamup.entitlements(p_customer uuid) returns jsonb
  language plpgsql stable security definer
  set search_path to 'public', 'teamup'
  as $$
declare
  tz constant text := 'America/Los_Angeles';
  c teamup.customers; ref date; ref_ts timestamptz; m record; best jsonb; cand jsonb;
  credits jsonb := '[]'; notes jsonb := '[]'; skipped jsonb := '[]';
  pl public.plans; ends timestamptz; k int; i int; nxt date; size int; uses int; last_inv text;
  packs text[] := '{}'; since date; bought int; old_since date; old_n int; old_left int; until date;
  paused int; teamup_ends timestamptz;
begin
  select * into c from teamup.customers where id = p_customer;
  if not found then return null; end if;
  select max(imported_at) into ref_ts from teamup.imports where kind = 'memberships';
  ref_ts := coalesce(ref_ts, now());
  ref := (ref_ts at time zone tz)::date;
  for m in select * from teamup.memberships where email = c.email and status = 'active'
      order by start_date nulls last, id loop
    if m.membership ~* '^\s*tsunami (member|waitlist)' then
      notes := notes || to_jsonb(m.membership || ' (TeamUp tag, not carried over)');
      continue;
    end if;
    if m.type = 'pack' or m.membership ~* '\d+\s*-?\s*pack' then
      size := (regexp_match(m.membership, '(\d+)\s*-?\s*[Pp]ack'))[1]::int;
      if size is null then
        skipped := skipped || jsonb_build_object('membership', m.membership, 'reason', 'pack size unknown');
        continue;
      end if;
      -- TeamUp files every pack of one kind under the same name, so they are added up once.
      if m.membership = any (packs) then continue; end if;
      packs := packs || m.membership;
      select count(*), case when bool_and(x.start_date is not null) then min(x.start_date) end,
          case when bool_and(x.expiration_date is not null) then max(x.expiration_date) end
        into bought, since, until
        from teamup.memberships x
        where x.email = c.email and x.status = 'active' and x.membership = m.membership;
      size := size * bought;
      select count(*) into uses from teamup.attendances a
      where a.email = c.email and a.membership = m.membership
        and a.status in ('attended', 'registered', 'late cancelled', 'no show')
        and (since is null or a.starts_at is null or (a.starts_at at time zone tz)::date >= since)
        and not teamup.cancelled_here(a.practice_id, c.linked_user);
      -- An older pack that was still good when this one started is used up first.
      select count(*), min(x.start_date) into old_n, old_since
        from teamup.memberships x
        where x.email = c.email and x.membership = m.membership and x.status is distinct from 'active'
          and coalesce(x.status, '') !~* 'cancel|refund'
          and x.start_date < since and (x.expiration_date is null or x.expiration_date >= since);
      if old_n > 0 then
        select greatest(old_n * (size / bought) - count(*), 0) into old_left from teamup.attendances a
        where a.email = c.email and a.membership = m.membership
          and a.status in ('attended', 'registered', 'late cancelled', 'no show')
          and (a.starts_at at time zone tz)::date >= old_since and (a.starts_at at time zone tz)::date < since
          and not teamup.cancelled_here(a.practice_id, c.linked_user);
        uses := greatest(uses - old_left, 0);
      end if;
      if size - uses > 0 then
        credits := credits || jsonb_build_object('membership', m.membership, 'size', size, 'used', uses,
          'count', size - uses,
          'kinds', case when m.membership ilike '%bootcamp%' then '["bootcamp"]'::jsonb
                        when m.membership ilike '%olympic%' then '["olympic_club"]'::jsonb
                        else '["practice"]'::jsonb end,
          'expires_on', until);
      else
        notes := notes || to_jsonb(m.membership || ': all ' || size || ' used');
      end if;
      continue;
    end if;

    select lower(i2.status) into last_inv from teamup.invoices i2
    where i2.email = c.email and (i2.customer_membership = m.membership
      or i2.description ilike '%' || m.membership || '%')
    order by coalesce(i2.payment_at, i2.invoice_date::timestamptz) desc nulls last, i2.id desc limit 1;
    if last_inv = 'failed' and m.membership !~* 'complimentary' then
      skipped := skipped || jsonb_build_object('membership', m.membership, 'reason', 'its last payment failed');
      continue;
    end if;

    pl := null; ends := null;
    if m.membership ~* 'complimentary' then
      select * into pl from public.plans where billing = 'coach' order by sort limit 1;
      ends := case when m.expiration_date is not null then (m.expiration_date + 1)::timestamp at time zone tz end;
    elsif m.membership ~* 'annual' then
      select * into pl from public.plans where billing = 'once' and active order by sort limit 1;
      if m.expiration_date is null and m.start_date is null then
        skipped := skipped || jsonb_build_object('membership', m.membership, 'reason', 'no start or expiration date');
        continue;
      end if;
      ends := (coalesce(m.expiration_date, m.start_date + 364) + 1)::timestamp at time zone tz;
    elsif m.membership ~* '(monthly|quarterly)' then
      k := case when m.membership ~* 'quarterly' then 3 else 1 end;
      select * into pl from public.plans where billing = 'subscription' and interval = 'month' and interval_count = k
          and active
        order by sort limit 1;
      if m.expiration_date is not null then
        ends := (m.expiration_date + 1)::timestamp at time zone tz;
      elsif m.start_date is null then
        skipped := skipped || jsonb_build_object('membership', m.membership, 'reason', 'no start date');
        continue;
      else
        i := 0; nxt := m.start_date;
        while nxt <= ref loop
          i := i + 1;
          nxt := (m.start_date + make_interval(months => i * k))::date;
        end loop;
        ends := nxt::timestamp at time zone tz;            -- covered through the day before the next billing date
      end if;
    else
      skipped := skipped || jsonb_build_object('membership', m.membership,
        'reason', 'not a membership the new app has');
      continue;
    end if;
    if pl.id is null then
      skipped := skipped || jsonb_build_object('membership', m.membership, 'reason', 'no matching plan in the new app');
      continue;
    end if;
    -- Days added by a pause here. TeamUp doesn't know about them.
    teamup_ends := ends;
    select coalesce(sum(z.shift_days), 0) into paused from public.membership_pauses z
      where z.user_id = c.linked_user and z.on_teamup and z.removed_at is null
        and (m.start_date is null or z.ends_on >= m.start_date);
    ends := ((ends at time zone tz) + make_interval(days => paused)) at time zone tz;
    cand := jsonb_build_object('membership', m.membership, 'plan_id', pl.id, 'plan', pl.name, 'ends', ends,
                               'teamup_ends', teamup_ends,
                               'complimentary', pl.billing = 'coach');
    if best is null
       or ((cand ->> 'complimentary')::boolean and not (best ->> 'complimentary')::boolean)
       or (not (best ->> 'complimentary')::boolean and not (cand ->> 'complimentary')::boolean
           and (cand ->> 'ends')::timestamptz > (best ->> 'ends')::timestamptz) then
      if best is not null then notes := notes || to_jsonb('Also had ' || (best ->> 'membership')); end if;
      best := cand;
    else
      notes := notes || to_jsonb('Also had ' || m.membership);
    end if;
  end loop;
  if best is not null and best ->> 'ends' is not null and (best ->> 'ends')::timestamptz <= now() then
    notes := notes || to_jsonb((best ->> 'membership') || ' has already ended');
    best := null;
  end if;
  return jsonb_build_object('membership', best, 'credits', credits, 'notes', notes, 'skipped', skipped,
    'credit_balance_cents', (select coalesce(sum(balance_cents), 0)::int from teamup.account_credits
                             where email = c.email),
    'blocked', coalesce(c.registration_blocked, false),
    'registrations', (select count(*)::int from teamup.attendances a join public.practices pr on pr.id = a.practice_id
                      where a.email = c.email and a.status = 'registered' and pr.starts_at > now()
                        and not pr.cancelled));
end;
$$;

create or replace function teamup.apply(p_customer uuid, p_user uuid) returns jsonb
  language plpgsql security definer
  set search_path to 'public', 'teamup'
  as $$
declare c teamup.customers; e jsonb; mem jsonb; cr jsonb; a record; s record; n int := 0; gone int := 0; blocked uuid;
  ours public.memberships; packs text[] := '{}'; used_here int; cid uuid;
  paused int;
begin
  select * into c from teamup.customers where id = p_customer for update;
  e := teamup.entitlements(c.id);
  mem := e -> 'membership';

  -- Membership
  select * into ours from public.memberships where user_id = p_user for update;
  if jsonb_typeof(mem) = 'object' then
    if ours.user_id is not null and not (ours.source = 'teamup' and ours.teamup_customer = c.id)
       and (public.member_covers(p_user, now()) or (ours.stripe_subscription_id is not null
         and ours.status in ('past_due', 'incomplete', 'unpaid'))) then
      e := e || jsonb_build_object('membership_not_applied',
          'They already had a membership here; nothing was changed.');
    elsif ours.source = 'coach' and ours.status = 'canceled' and ours.teamup_customer = c.id
       and (mem ->> 'complimentary')::boolean then
      e := e || jsonb_build_object('membership_not_applied',
          'A coach ended their Complimentary membership here; nothing was changed.');
    else
      insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end,
          cancel_at_period_end,
                                      source, note, teamup_customer, updated_at)
      values (p_user, (mem ->> 'plan_id')::uuid, null, 'active', (mem ->> 'ends')::timestamptz,
          mem ->> 'ends' is not null,
              'teamup', 'Carried over from TeamUp: ' || (mem ->> 'membership'), c.id, now())
      on conflict (user_id) do update set plan_id = excluded.plan_id, stripe_subscription_id = null, status = 'active',
        current_period_end = excluded.current_period_end, cancel_at_period_end = excluded.cancel_at_period_end,
        source = 'teamup', note = excluded.note, teamup_customer = c.id,
        reminded_at = case when public.memberships.current_period_end is distinct from excluded.current_period_end
                           then null else public.memberships.reminded_at end,
        updated_at = now();
    end if;
  elsif ours.source = 'teamup' and ours.teamup_customer = c.id and ours.status = 'active' then
    -- The latest exports no longer show an active membership: it ended in TeamUp. Days added by a
    -- pause here still count.
    select coalesce(sum(z.shift_days), 0) into paused from public.membership_pauses z
      where z.user_id = p_user and z.on_teamup and z.removed_at is null;
    if paused = 0 or ours.current_period_end is null
       or ours.current_period_end - make_interval(days => paused) > now() then
      update public.memberships set status = 'canceled',
        current_period_end = least(coalesce(current_period_end, now()), now()),
        updated_at = now() where user_id = p_user;
    end if;
  end if;

  -- Credits: one row per TeamUp pack, granted = what TeamUp says is left (uses here are subtracted by credits_left).
  for cr in select * from jsonb_array_elements(e -> 'credits') loop
    packs := packs || (cr ->> 'membership');
    select id into cid from public.credits where teamup_customer = c.id and teamup_pack = cr ->> 'membership'
        and user_id = p_user;
    if cid is null then
      insert into public.credits (user_id, kinds, granted, expires_on, note, source, teamup_customer, teamup_pack)
      values (p_user, array(select jsonb_array_elements_text(cr -> 'kinds')), (cr ->> 'count')::int,
          (cr ->> 'expires_on')::date,
              'TeamUp ' || (cr ->> 'membership'), 'teamup', c.id, cr ->> 'membership');
    else
      used_here := (select granted from public.credits where id = cid) - public.credits_left(cid);
      update public.credits set granted = greatest((cr ->> 'count')::int + used_here, used_here, 1),
        expires_on = (cr ->> 'expires_on')::date where id = cid;
    end if;
  end loop;
  for cid in select id from public.credits where teamup_customer = c.id and user_id = p_user
      and not (teamup_pack = any (packs)) loop
    used_here := (select granted from public.credits where id = cid) - public.credits_left(cid);
    if used_here = 0 then delete from public.credits where id = cid;
    else update public.credits set granted = used_here where id = cid; end if;
  end loop;

  if coalesce(c.registration_blocked, false) and (select tier_id from public.profiles where id = p_user) is null then
    select id into blocked from public.tiers where not can_sign_up order by sort limit 1;
    update public.profiles set tier_id = blocked, tier_until = null, tier_note = 'Registration blocked in TeamUp'
        where id = p_user;
  end if;

  -- Future registrations become signups here (they already held the spot). Paid or covered in TeamUp.
  for a in
    select distinct on (x.practice_id) x.*, pr.kind
        from teamup.attendances x join public.practices pr on pr.id = x.practice_id
    where x.email = c.email and x.status = 'registered' and pr.starts_at > now() and not pr.cancelled
    order by x.practice_id, x.id
  loop
    continue when exists (select 1 from public.signups s2 where s2.practice_id = a.practice_id and s2.user_id = p_user);
    insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, from_teamup)
    values (a.practice_id, p_user, a.role, 'confirmed', 'teamup', 0, true);
    n := n + 1;
  end loop;
  -- Registrations cancelled in TeamUp since the last import: cancel their signups here and offer the spot.
  for s in
    select s2.id, s2.practice_id from public.signups s2 join public.practices pr on pr.id = s2.practice_id
    where s2.user_id = p_user and s2.from_teamup and s2.paid_via = 'teamup' and s2.status = 'confirmed'
        and pr.starts_at > now()
      and not exists (select 1 from teamup.attendances x where x.email = c.email and x.practice_id = s2.practice_id
                      and x.status = 'registered')
  loop
    update public.signups set status = 'cancelled', cancelled_at = now(), cancel_reason = 'coach',
        hold_expires_at = null
    where id = s.id;
    perform public.promote_waitlist(s.practice_id);
    gone := gone + 1;
  end loop;

  e := e || jsonb_build_object('signups_made', n, 'signups_cancelled', gone);
  update teamup.customers set applied_at = now(), applied = e where id = c.id;
  return e;
end;
$$;

create or replace function public.save_pause(p_user uuid, p_starts date, p_ends date, p_note text) returns jsonb
  language plpgsql security definer
  set search_path to ''
  as $$
declare m public.memberships; today date := (now() at time zone 'America/Los_Angeles')::date; days int; pid uuid;
        renew date; own boolean := p_user is not distinct from auth.uid();
begin
  select * into m from public.memberships where user_id = p_user for update;
  if not found or not public.member_covers(p_user, now()) then
    raise exception '% have no membership to pause.', case when own then 'You' else 'They' end;
  end if;
  if m.status = 'past_due' then
    raise exception '% last payment failed. Update the payment method before pausing.',
      case when own then 'Your' else 'Their' end;
  end if;
  if p_starts is null or p_ends is null then raise exception 'Pick the first and last day of the pause.'; end if;
  if p_starts < today then raise exception 'A pause cannot start in the past.'; end if;
  if p_ends < p_starts then raise exception 'The last day is before the first.'; end if;
  days := p_ends - p_starts + 1;
  if days > 180 then raise exception 'A pause can be 180 days at most.'; end if;
  renew := (m.current_period_end at time zone 'America/Los_Angeles')::date;
  if renew is not null and p_starts >= renew then
    raise exception 'Start the pause before % next renewal on %. To pause later, add it after that renewal.',
      case when own then 'your' else 'their' end, to_char(renew, 'FMDy FMMon FMDD');
  end if;
  if exists (select 1 from public.membership_pauses where user_id = p_user and removed_at is null
             and starts_on <= p_ends and ends_on >= p_starts) then
    raise exception 'That overlaps a pause % already have.', case when own then 'you' else 'they' end;
  end if;
  insert into public.membership_pauses (user_id, starts_on, ends_on, note, shift_days, stripe_subscription_id,
      on_teamup, created_by)
    values (p_user, p_starts, p_ends, nullif(trim(coalesce(p_note, '')), ''), days, m.stripe_subscription_id,
      m.source = 'teamup', auth.uid())
    returning id into pid;
  perform public.shift_membership_end(p_user, days);
  perform public.log_action(auth.uid(), 'membership_pause', p_user, null,
    'Paused ' || public.person_name(p_user) || '''s membership ' || to_char(p_starts, 'FMMon FMDD') || '–'
      || to_char(p_ends, 'FMMon FMDD') || ' (' || public.plural_text(days, 'day') || ')');
  return jsonb_build_object('id', pid, 'shift_days', days, 'stripe_subscription_id', m.stripe_subscription_id);
end;
$$;

create or replace function public.shift_membership_end(p_user uuid, p_days integer) returns void
  language sql security definer
  set search_path to 'public'
  as $$
  -- Whole days in Pacific time, so the end stays at midnight when the clocks change. The "ends soon" email goes again.
  update public.memberships set reminded_at = null, updated_at = now(),
    current_period_end = ((current_period_end at time zone 'America/Los_Angeles') + make_interval(days => p_days))
      at time zone 'America/Los_Angeles'
  where user_id = p_user and stripe_subscription_id is null and current_period_end is not null and p_days <> 0;
$$;

create or replace function public.coach_set_complimentary(
  p_user uuid, p_on boolean, p_note text, p_grant_reason text default NULL) returns void
  language plpgsql security definer
  set search_path to 'public'
  as $$
declare m public.memberships; cur public.plans; comp uuid;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'No such player.'; end if;
  perform public.lock_member(p_user);
  perform public.lock_recurring_checkout(p_user);
  select id into comp from public.plans where billing = 'coach' order by sort limit 1;
  select * into m from public.memberships where user_id = p_user for update;
  select * into cur from public.plans where id = m.plan_id;
  if p_on then
    if m.stripe_subscription_id is not null and m.status in ('past_due', 'incomplete', 'unpaid') then
      raise exception 'Their % payment hasn''t gone through, and Stripe can still charge their card. Cancel the '
        'subscription in Stripe first.', cur.name;
    end if;
    if exists (select 1 from public.recurring_checkouts r
               where r.user_id = p_user and r.expires_at > extract(epoch from now())) then
      raise exception 'They have a membership payment page open. Ask them to finish or cancel it, or try again in '
        '2 hours.';
    end if;
    if m.user_id is not null and m.plan_id is distinct from comp and public.member_covers(p_user, now()) then
      raise exception 'They have a paid membership until %. Cancel it first (Stripe or Payments) or wait until it '
        'ends.',
        coalesce(to_char(m.current_period_end at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY'), 'it is canceled');
    end if;
    insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end,
      cancel_at_period_end,
                                    source, note, granted_by, grant_reason, updated_at)
      values (p_user, comp, null, 'active', null, false, 'coach', coalesce(p_note, ''), auth.uid(),
        nullif(coalesce(p_grant_reason, case when m.plan_id = comp and m.status = 'active' then m.grant_reason end),
          ''), now())
      on conflict (user_id) do update set plan_id = comp, stripe_subscription_id = null, status = 'active',
        current_period_end = null, cancel_at_period_end = false, source = 'coach', note = coalesce(p_note, ''),
        granted_by = auth.uid(), grant_reason = excluded.grant_reason, reminded_at = null, updated_at = now();
    perform public.membership_activated(p_user);
  else
    if m.plan_id is distinct from comp or m.status <> 'active' then raise exception 'They are not on Complimentary.';
      end if;
    update public.memberships set status = 'canceled', source = 'coach', current_period_end = now(),
      note = coalesce(nullif(p_note, ''), note),
      updated_at = now() where user_id = p_user;
  end if;
end;
$$;

create or replace function public.coach_renewal_handoff() returns TABLE(name text, email text, teamup_membership
  text, teamup_type text, teamup_next_charge date, covered_until date, connected boolean, tsunami_plan text,
  tsunami_status text, tsunami_until date, tsunami_renews boolean, billing_owner text, action text, needs_attention
  boolean)
  language plpgsql stable security definer
  set search_path to 'public', 'teamup'
  as $$
declare
  tz constant text := 'America/Los_Angeles';
  c record; e jsonb; best jsonb; tu teamup.memberships; mem record; ends date; skipped_reason text;
  next_charge date; has_own boolean;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  for c in
    select distinct cu.* from teamup.customers cu
    join teamup.memberships m on m.email = cu.email
    where m.status = 'active' and m.membership ~* '(monthly|quarterly|annual|complimentary)'
      and m.membership !~* '^\s*tsunami (member|waitlist)'
    order by cu.name, cu.email
  loop
    e := teamup.entitlements(c.id);
    best := nullif(e -> 'membership', 'null'::jsonb);   -- entitlements gives JSON null when nothing carries over
    select * into tu from teamup.memberships m
      where m.email = c.email and m.status = 'active'
        and (m.membership = best ->> 'membership'
             or (best is null and m.membership ~* '(monthly|quarterly|annual|complimentary)'))
      order by m.start_date desc nulls last, m.id limit 1;
    select s ->> 'reason' into skipped_reason from jsonb_array_elements(e -> 'skipped') s
      where s ->> 'membership' = tu.membership limit 1;
    ends := case when best ->> 'ends' is not null then ((best ->> 'ends')::timestamptz at time zone tz)::date - 1 end;
    next_charge := ((best ->> 'teamup_ends')::timestamptz at time zone tz)::date;
    select pl.name as plan, m.status, m.source, m.stripe_subscription_id, m.cancel_at_period_end,
           (m.current_period_end at time zone tz)::date - 1 as until
      into mem
      from public.memberships m left join public.plans pl on pl.id = m.plan_id
      where c.linked_user is not null and m.user_id = c.linked_user;

    name := coalesce(nullif(c.name, ''), c.email);
    email := c.email;
    teamup_membership := tu.membership;
    teamup_type := tu.type;
    covered_until := ends;
    teamup_next_charge := case when tu.type = 'recurring' and best is not null
                                    and not (best ->> 'complimentary')::boolean
                               then next_charge end;
    connected := c.linked_user is not null;
    tsunami_plan := mem.plan;
    tsunami_status := mem.status;
    tsunami_until := mem.until;
    tsunami_renews := mem.stripe_subscription_id is not null and mem.status in ('active', 'trialing')
                      and not coalesce(mem.cancel_at_period_end, false);
    needs_attention := false;
    -- Bought or given here, and it lasts at least as long as TeamUp's.
    has_own := coalesce(mem.source <> 'teamup' and mem.status = 'active' and not tsunami_renews
      and (mem.until is null or mem.until >= greatest(ends, public.pacific_today())), false);

    if best is null then
      billing_owner := 'Nobody yet';
      action := 'Nothing carries over (' || coalesce(skipped_reason, 'already ended') || '). Make sure TeamUp will not '
                || 'charge again, and ask them to buy a membership here.';
      needs_attention := true;
    elsif (best ->> 'complimentary')::boolean then
      billing_owner := 'None (Complimentary)';
      action := 'No charges. Check TeamUp has no renewal set.';
    elsif c.linked_user is null then
      billing_owner := 'Tsunami, once they sign up';
      action := case when teamup_next_charge is not null
                  then 'Stop the TeamUp renewal before ' || to_char(teamup_next_charge, 'FMMon FMDD, YYYY') || '. '
                  else 'Check TeamUp will not renew it. ' end
                || 'No account here yet: they need one, and a membership here, before cover ends '
                || to_char(ends, 'FMMon FMDD, YYYY') || '.';
      needs_attention := true;
    elsif tsunami_renews then
      billing_owner := 'Tsunami (Stripe)';
      action := case when teamup_next_charge is not null
                  then 'Stop the TeamUp renewal before ' || to_char(teamup_next_charge, 'FMMon FMDD, YYYY')
                       || ': their membership here renews by itself.'
                  else 'Check TeamUp will not renew it: their membership here renews by itself.' end;
      -- A subscription here that takes its first charge before the TeamUp cover ends would charge twice for those days.
      needs_attention := mem.until is not null and ends is not null and mem.until < ends;
      if needs_attention then
        action := action || ' Its paid period ends before the TeamUp cover does: check for a double charge.';
      end if;
    elsif has_own then
      billing_owner := 'Tsunami';
      action := case when teamup_next_charge is not null
                  then 'Stop the TeamUp renewal before ' || to_char(teamup_next_charge, 'FMMon FMDD, YYYY') || ': '
                  else 'Check TeamUp will not renew it: ' end
                || 'they already have ' || coalesce(mem.plan, 'a membership') || ' here'
                || coalesce(' until ' || to_char(mem.until, 'FMMon FMDD, YYYY'), '') || '.';
    else
      billing_owner := 'Tsunami, when they renew here';
      action := case when teamup_next_charge is not null
                  then 'Stop the TeamUp renewal before ' || to_char(teamup_next_charge, 'FMMon FMDD, YYYY') || '. '
                  else 'Check TeamUp will not renew it. ' end
                || 'Covered here until ' || to_char(ends, 'FMMon FMDD, YYYY')
                || '; they buy their next membership here.';
    end if;
    return next;
  end loop;
end;
$$;


-- ---- Tournaments ----

create or replace function public.settle_tournament_spot() returns trigger
  language plpgsql security definer
  set search_path to ''
  as $$
declare
  had boolean := tg_op = 'UPDATE' and old.status is not distinct from 'spot';
  has boolean := new.status is not distinct from 'spot';
  cutoff date;
  freed uuid;
begin
  if had and has and old.role is distinct from new.role then
    -- They changed position. Someone waiting for a refund on that spot now waits on the one they left.
    update public.tournament_payments set role = old.role
    where id = (
      select tp.id from public.tournament_payments tp
      where tp.tournament_id = new.tournament_id and tp.status = 'dropped' and tp.role = new.role
      order by tp.left_at, tp.id limit 1
    );
  end if;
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
    -- A share of a team cost has no refund date, so it always waits for someone to take the spot.
    select case when t.team_fee_cents is null then t.refund_until else '-infinity' end into cutoff
    from public.tournaments t where t.id = new.tournament_id;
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

create or replace function public.coach_give_tournament_spot(p_tournament uuid, p_user uuid, p_role text) returns void
  language plpgsql security definer
  set search_path to ''
  as $$
declare
  t public.tournaments;
  had public.tournament_players;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if p_role is null or p_role not in ('field', 'goalie') then raise exception 'Pick field or goalie.'; end if;
  select * into t from public.tournaments where id = p_tournament for update;
  if not found then raise exception 'Tournament not found.'; end if;
  if t.ends_on < public.pacific_today() then raise exception 'This tournament is over.'; end if;
  if t.field_cap is null then raise exception 'Set the field and goalie spots first.'; end if;
  perform 1 from public.profiles p where p.id = p_user and p.closed_at is null for key share;
  if not found then raise exception 'No account for that player.'; end if;
  if public.is_under_18(p_user) then raise exception '%', public.under_18_message(); end if;
  select * into had from public.tournament_players p where p.tournament_id = p_tournament and p.user_id = p_user;
  if had.status = 'spot' and had.role = p_role then return; end if;

  insert into public.tournament_players as p (tournament_id, user_id, answer, role, status, said_in_at, answered_at)
  values (p_tournament, p_user, 'in', p_role, 'spot', clock_timestamp(), clock_timestamp())
  on conflict (tournament_id, user_id) do update set
    answer = 'in', role = excluded.role, status = 'spot', said_in_at = coalesce(p.said_in_at, excluded.said_in_at);
  perform public.fill_tournament(p_tournament);
  if had.status is distinct from 'spot' then perform public.tell_tournament_spot(p_tournament, p_user); end if;
  perform public.log_action(auth.uid(), 'tournament', p_user, null,
    'Gave ' || public.person_name(p_user) || ' a ' || p_role || ' spot at ' || t.name);
end;
$$;

-- A payment that was refunded in full no longer counts as paid. If the refund fails, it counts again.
create function public.settle_refunded_tournament(p_intent text) returns void
  language plpgsql security definer
  set search_path to ''
  as $$
declare tp public.tournament_payments;
begin
  select * into tp from public.tournament_payments x where x.payment_intent = p_intent for update;
  if not found or tp.method <> 'card' then return; end if;
  if public.refunded_so_far(p_intent) >= tp.amount_cents then
    if tp.status = 'paid' then
      update public.tournament_payments x set status = 'closed' where x.id = tp.id;
    elsif tp.status = 'dropped' then
      update public.tournament_payments x set status = 'refund', refund_owed_at = clock_timestamp() where x.id = tp.id;
    end if;
  elsif tp.status = 'closed' then
    if exists (select 1 from public.tournament_players p
               where p.tournament_id = tp.tournament_id and p.user_id = tp.user_id and p.status = 'spot')
       and not exists (select 1 from public.tournament_payments x where x.tournament_id = tp.tournament_id
                       and x.user_id = tp.user_id and x.status in ('paid', 'dropped')) then
      update public.tournament_payments x set status = 'paid' where x.id = tp.id;
    else
      update public.tournament_payments x set status = 'refund', refund_owed_at = clock_timestamp() where x.id = tp.id;
    end if;
  end if;
end;
$$;
revoke all on function public.settle_refunded_tournament(text) from public, anon, authenticated;

create function public.tournament_refund_recorded() returns trigger
  language plpgsql security definer
  set search_path to ''
  as $$
begin
  if tg_table_name = 'payments' then
    perform public.settle_refunded_tournament(new.refund_for);
  else
    perform public.settle_refunded_tournament(p.stripe_id) from public.payments p where p.id = new.payment_id;
  end if;
  return null;
end;
$$;
revoke all on function public.tournament_refund_recorded() from public, anon, authenticated;
create trigger payments_tournament_refund after insert on public.payments
  for each row when (new.kind = 'refund' and new.refund_for is not null)
  execute function public.tournament_refund_recorded();
create trigger credit_tournament_refund after insert on public.account_credit
  for each row when (new.reason = 'refund' and new.payment_id is not null)
  execute function public.tournament_refund_recorded();
select public.settle_refunded_tournament(tp.payment_intent) from public.tournament_payments tp
  where tp.method = 'card' and tp.status in ('paid', 'dropped')
    and public.refunded_so_far(tp.payment_intent) >= tp.amount_cents;
