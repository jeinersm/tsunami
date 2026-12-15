-- 021: re-apply the Dec 13 fixes (commit 166672a). They were written into 001_schema.sql after 001 had already been
-- applied, so the live database never got them, and 010 and 011 had already replaced the same functions without them.
-- They are re-applied here on top of the latest versions of those functions (James, Dec 14):
--  1. Switching between the field and goalie waitlists keeps your place in the queue (switch_role, from 011).
--  2. Mark paid can't put someone from the waitlist, or from a hold that has run out, onto a full list
--     (coach_mark_paid, from 010; paying off what someone owes still works as before).
--  3. One person's membership allowance is counted one signup at a time, so two signups at the same moment can't both
--     use the last practice of the month (lock_membership_bucket, taken just before pricing in claim_spot,
--     claim_held_spot and promote_waitlist; coach_add_player gets it in 022, which changes that function anyway).
-- The fourth fix in that commit (a late payment after a hold ran out can't overbook) is already in confirm_paid.
-- Locks: the practice is still locked first and the membership lock comes after it, the order 011 uses everywhere, so
-- the new lock can't make two changes wait on each other.

-- One person, one Pacific calendar month: held until the end of the transaction.
create or replace function public.lock_membership_bucket(p_user uuid, p_start timestamptz) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(
    p_user::text || ':' || to_char(p_start at time zone 'America/Los_Angeles', 'YYYY-MM'), 0));
end;
$$;
revoke execute on function public.lock_membership_bucket(uuid, timestamptz) from public, anon, authenticated;

create or replace function public.claim_spot(p_practice uuid, p_role text) returns public.signups
language plpgsql security definer set search_path = public as $$
declare me public.profiles; pr public.practices; st public.settings; cap int; price jsonb; s public.signups; why text;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_role not in ('field', 'goalie') then raise exception 'Pick field or goalie.'; end if;
  select * into me from public.profiles where id = auth.uid();
  if not found then raise exception 'No profile for this account.'; end if;
  select * into st from public.settings;
  select * into pr from public.practices where id = p_practice for update;   -- serialises signups per practice
  if not found then raise exception 'Practice not found.'; end if;
  if pr.cancelled then raise exception 'This has been cancelled.'; end if;
  if pr.ends_at <= now() then raise exception 'This has already ended.'; end if;
  why := public.join_problem(me.id, p_practice);
  if why is not null then raise exception '%', why; end if;

  update public.signups set status = 'cancelled', cancelled_at = now(), hold_expires_at = null, cancel_reason = 'expired'
    where practice_id = p_practice and user_id = me.id and status = 'pending' and hold_expires_at <= now();
  if exists (select 1 from public.signups where practice_id = p_practice and user_id = me.id
             and status in ('pending', 'confirmed', 'waitlist')) then
    raise exception 'You are already signed up for this.';
  end if;

  cap := case p_role when 'goalie' then pr.goalie_cap else pr.field_cap end;
  if public.spots_taken(p_practice, p_role) < cap then
    perform public.lock_membership_bucket(me.id, pr.starts_at);   -- 021: one signup at a time against the month's 8
    price := public.pricing_for(me.id, p_practice);
    if price ->> 'via' = 'stripe' then
      insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at)
      values (p_practice, me.id, p_role, 'pending', (price ->> 'amount')::int, now() + make_interval(mins => st.hold_minutes))
      returning * into s;
    else
      insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, credit_id)
      values (p_practice, me.id, p_role, 'confirmed', price ->> 'via', 0, (price ->> 'credit_id')::uuid) returning * into s;
    end if;
  else
    insert into public.signups (practice_id, user_id, role, status) values (p_practice, me.id, p_role, 'waitlist')
    returning * into s;
  end if;
  return s;
end;
$$;

create or replace function public.promote_waitlist(p_practice uuid) returns void
language plpgsql security definer set search_path = public as $$
declare pr public.practices; st public.settings; r text; cap int; w public.signups; price jsonb; auto boolean;
        until_ timestamptz; label text;
begin
  select * into pr from public.practices where id = p_practice for update;   -- one change to this list at a time
  if not found or pr.cancelled or pr.starts_at <= now() then return; end if;
  select * into st from public.settings;
  auto := pr.starts_at - now() > make_interval(hours => st.auto_promote_hours);
  until_ := least(public.shift_counting(now(), st.promo_hold_minutes), pr.starts_at);
  label := public.session_label(p_practice);
  foreach r in array array['field', 'goalie'] loop
    cap := case r when 'goalie' then pr.goalie_cap else pr.field_cap end;
    while public.spots_taken(p_practice, r) < cap loop
      select * into w from public.signups
        where practice_id = p_practice and role = r and status = 'waitlist'
        order by created_at, id limit 1 for update skip locked;
      exit when not found;
      perform public.lock_membership_bucket(w.user_id, pr.starts_at);   -- 021
      price := public.pricing_for(w.user_id, p_practice);
      if price ->> 'via' = 'blocked' then
        update public.signups set status = 'cancelled', cancelled_at = now(), cancel_reason = 'blocked' where id = w.id;
      elsif auto and price ->> 'via' <> 'stripe' then
        update public.signups set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0, promoted_at = now(),
          hold_expires_at = null, credit_id = (price ->> 'credit_id')::uuid where id = w.id;
        perform public.queue_email(w.user_id, 'promoted', 'You''re in: ' || label,
          'A spot opened and you are now signed up for ' || label || '.' || chr(10) || chr(10)
          || 'Can''t make it? Cancel here: ' || st.site_url || '/#practice-' || p_practice, p_practice);
      else
        update public.signups set status = 'pending', amount_cents = case when price ->> 'via' = 'stripe' then (price ->> 'amount')::int else 0 end,
          promoted_at = now(), hold_expires_at = until_ where id = w.id;
        perform public.queue_email(w.user_id, 'promoted', 'A spot opened: ' || label,
          'A spot opened for ' || label || '. It is yours if you claim it'
          || case when price ->> 'via' = 'stripe' then ' and pay' else '' end
          || ' by ' || to_char(until_ at time zone 'America/Los_Angeles', 'FMHH12:MI AM "on" FMDay') || '.' || chr(10) || chr(10)
          || 'Claim it here: ' || st.site_url || '/#practice-' || p_practice, p_practice);
      end if;
    end loop;
  end loop;
end;
$$;

create or replace function public.claim_held_spot(p_signup uuid) returns public.signups
language plpgsql security definer set search_path = public as $$
declare s public.signups; price jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select * into s from public.signups where id = p_signup and user_id = auth.uid() for update;
  if not found then raise exception 'Signup not found.'; end if;
  if s.status = 'confirmed' then return s; end if;
  if s.status <> 'pending' or s.hold_expires_at <= now() then raise exception 'This spot is no longer held for you.'; end if;
  perform public.lock_membership_bucket(s.user_id, (select starts_at from public.practices where id = s.practice_id));   -- 021
  price := public.pricing_for(s.user_id, s.practice_id);
  if price ->> 'via' = 'blocked' then raise exception 'Your account cannot sign up right now. Talk to a coach.'; end if;
  if price ->> 'via' = 'stripe' then raise exception 'This one needs payment. Use Pay to claim.'; end if;
  update public.signups set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0, hold_expires_at = null,
    credit_id = (price ->> 'credit_id')::uuid
  where id = s.id returning * into s;
  return s;
end;
$$;

create or replace function public.switch_role(p_signup uuid) returns public.signups
language plpgsql security definer set search_path = public as $$
declare s public.signups; pr public.practices; target text; cap int;
begin
  -- The practice first, then the signup: the same order as signing up, so the two never wait on each other.
  perform 1 from public.practices where id = (select practice_id from public.signups where id = p_signup) for update;
  select * into s from public.signups where id = p_signup and user_id = auth.uid() for update;
  if not found then raise exception 'Signup not found.'; end if;
  select * into pr from public.practices where id = s.practice_id for update;
  if s.status not in ('pending', 'confirmed', 'waitlist') or pr.ends_at <= now() then
    raise exception 'This signup cannot be changed.';
  end if;
  target := case s.role when 'field' then 'goalie' else 'field' end;
  if s.status = 'waitlist' then
    -- 021: keep created_at, so changing lists keeps your place in the queue.
    update public.signups set role = target where id = s.id returning * into s;
    return s;
  end if;
  cap := case target when 'goalie' then pr.goalie_cap else pr.field_cap end;
  if public.spots_taken(s.practice_id, target) >= cap then
    raise exception 'The % list is full.', target;
  end if;
  update public.signups set role = target where id = s.id returning * into s;
  perform public.promote_waitlist(s.practice_id);   -- the role we left may have opened a spot
  return s;
end;
$$;

-- Mark paid: for someone holding a spot, on the waitlist, or owing for a session they were added to.
create or replace function public.coach_mark_paid(p_signup uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s public.signups; pr public.practices; cap int; taken int;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  perform 1 from public.practices where id = (select practice_id from public.signups where id = p_signup) for update;
  select * into s from public.signups where id = p_signup for update;
  if not found then raise exception 'Signup not found.'; end if;
  if s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null then
    -- Already on the list and owes for it: paying takes no new spot.
    update public.signups set paid_via = 'manual', owed_since = null where id = s.id;
    return;
  end if;
  if s.status not in ('pending', 'waitlist') then raise exception 'They are not waiting to pay.'; end if;
  select * into pr from public.practices where id = s.practice_id;
  if pr.cancelled then raise exception 'This was cancelled.'; end if;
  -- 021: a live hold already counts as taken; the waitlist and a hold that has run out need a free spot.
  cap := case s.role when 'goalie' then pr.goalie_cap else pr.field_cap end;
  taken := public.spots_taken(s.practice_id, s.role);
  if s.status = 'pending' and s.hold_expires_at > now() then taken := taken - 1; end if;
  if taken >= cap then raise exception 'The % list is full. Raise the number of spots first.', s.role; end if;
  update public.signups set status = 'confirmed', paid_via = 'manual', hold_expires_at = null, owed_since = null
    where id = s.id;
end;
$$;
