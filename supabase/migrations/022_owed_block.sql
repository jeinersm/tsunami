-- 022_owed_block.sql: a tab must be paid before the next signup (James, Dec 15).
--
-- A coach can add someone after a session has started and put it on their tab (010: "they owe it").
-- While a player owes for any such session:
--   * they cannot sign up, join a waitlist or claim a spot (join_problem, used by claim_spot and my_price),
--     even for a session their membership would cover;
--   * waitlist promotions pass over them: they keep their place, and the next person gets the spot.
-- Once nothing is owed (paid by card, marked paid or waived by a coach, or the spot removed), any waitlist they are
-- on is looked at again at once, so an open spot they were passed over for comes to them.
-- Coaches can still add them to a session, mark it paid or waive it.

-- What a player owes for sessions a coach added them to.
create or replace function public.owes(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.signups
                 where user_id = p_user and status = 'confirmed' and owed_since is not null and paid_via is null
                   and amount_cents > 0);
$$;

create or replace function public.owed_problem(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when count(*) = 1
              then 'You owe ' || public.fmt_money(sum(amount_cents)::int) || ' for ' || public.owed_label(min(id::text)::uuid)
                   || '. Pay it, then you can sign up.'
              else 'You owe ' || public.fmt_money(sum(amount_cents)::int) || ' for ' || count(*) || ' sessions.'
                   || ' Pay them, then you can sign up.' end
  from public.signups
  where user_id = p_user and status = 'confirmed' and owed_since is not null and paid_via is null and amount_cents > 0
  having count(*) > 0;
$$;

create or replace function public.join_problem(p_user uuid, p_practice uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare pr public.practices; t public.tiers; coach boolean; invited boolean; missing text; names text; owed text;
begin
  select * into pr from public.practices where id = p_practice;
  t := public.tier_of(p_user, pr.starts_at);
  if t.id is not null and not t.can_sign_up then return 'Your account cannot sign up right now. Talk to a coach.'; end if;
  coach := exists (select 1 from public.profiles where id = p_user and role = 'coach');
  invited := exists (select 1 from public.invites where practice_id = p_practice and user_id = p_user);
  if not coach and not invited then
    if pr.eligibility = 'invite' then return 'This is invite only.'; end if;
    if pr.eligibility = 'tiers' and (t.id is null or not (t.id = any (pr.eligible_tiers))) then
      select string_agg(name, ', ' order by sort) into names from public.tiers where id = any (pr.eligible_tiers);
      return 'This is open to ' || coalesce(names, 'invited players') || ' only.';
    end if;
    if now() < public.opens_for(p_user, p_practice) then return 'Signups have not opened yet.'; end if;
  end if;
  owed := public.owed_problem(p_user);   -- 022: a tab must be paid before the next signup
  if owed is not null then return owed; end if;
  missing := public.missing_agreement(p_user);
  if missing = 'code_of_conduct' then return 'Accept the code of conduct on your Account page first.'; end if;
  if missing = 'usa_water_polo' then return 'Accept the USA Water Polo agreement on your Account page first.'; end if;
  return public.profile_problem(p_user);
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
      -- 022: someone who owes for a session is passed over; they keep their place and are next once it is paid.
      select * into w from public.signups
        where practice_id = p_practice and role = r and status = 'waitlist' and not public.owes(user_id)
        order by created_at, id limit 1 for update skip locked;
      exit when not found;
      -- 019: an automatic promotion can use a membership practice, so it takes its turn like a signup does.
      perform public.lock_membership_bucket(w.user_id, pr.starts_at);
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

-- Once the last thing a player owed is settled, give them any waitlist spot they were passed over for.
create or replace function public.after_owed_settled() returns trigger
language plpgsql security definer set search_path = public as $$
declare p uuid;
begin
  if public.owes(new.user_id) then return null; end if;
  for p in select s.practice_id from public.signups s join public.practices pr on pr.id = s.practice_id
           where s.user_id = new.user_id and s.status = 'waitlist' and not pr.cancelled and pr.starts_at > now()
           order by s.practice_id loop
    perform public.promote_waitlist(p);
  end loop;
  return null;
end;
$$;

drop trigger if exists signups_owed_settled on public.signups;
create trigger signups_owed_settled after update on public.signups
  for each row when (old.status = 'confirmed' and old.owed_since is not null and old.paid_via is null
                     and not (new.status = 'confirmed' and new.owed_since is not null and new.paid_via is null))
  execute function public.after_owed_settled();

revoke execute on function public.owes(uuid), public.owed_problem(uuid), public.after_owed_settled()
  from public, anon, authenticated;
