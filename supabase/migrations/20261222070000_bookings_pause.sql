-- One switch to pause bookings and payments (gold-standard plan: "Publish while Tsunami is closed" during the switch
-- from TeamUp, and "Problem after opening"). An admin turns it on in Coach tools, Setup, with a note players see.
--
-- While paused, nobody can start anything new that books or pays:
--   booking, joining a waitlist, claiming a held spot or switching role (claim_spot, claim_held_spot, switch_role),
--   opening a practice or pack Checkout (reserve_booking_checkout, start_pack_purchase), or a membership Checkout
--   (reserve_recurring_checkout). create-checkout asks bookings_paused_message() first, so account credit is not spent
--   on a practice either.
-- What keeps running, so money already moving is recorded: the Stripe webhook (confirm_paid and the rest), refunds owed,
-- the money check, emails and alerts, cancelling, check-in, and coaches' own actions (coach adds, coach charges, refunds).
--
-- Nobody loses a spot to the pause:
--   the waitlist is not moved up (promote_waitlist) while paused, so nobody is offered a spot they cannot claim;
--   holds are not released (expire_holds) while paused, since their holders could not pay;
--   on resume, every hold that was live when the pause began gets back the time it lost (if its spot is still free),
--   then every upcoming practice's waitlist is moved up.
--
-- The guarded functions are wrapped, not rewritten: each original is renamed *_before_pause (keeping its body), and a
-- new function of the same name refuses while paused and otherwise calls it.

alter table public.settings
  add column if not exists bookings_paused_at timestamptz,
  add column if not exists bookings_paused_note text check (char_length(bookings_paused_note) <= 300),
  add column if not exists bookings_paused_by uuid references public.profiles (id) on delete set null;
comment on column public.settings.bookings_paused_at is 'When an admin paused bookings and payments; null when open. Change it only with coach_set_bookings_paused().';

-- The settings row is otherwise editable by coaches (settings_write); the pause columns change only through the switch.
create or replace function public.guard_bookings_pause() returns trigger
language plpgsql set search_path = public as $$
begin
  if (new.bookings_paused_at, new.bookings_paused_note, new.bookings_paused_by)
       is distinct from (old.bookings_paused_at, old.bookings_paused_note, old.bookings_paused_by)
     and coalesce(current_setting('tsunami.pause_switch', true), '') <> 'on' then
    raise exception 'Use the pause switch in Coach tools, Setup, to pause or resume bookings.';
  end if;
  return new;
end;
$$;
drop trigger if exists settings_guard_bookings_pause on public.settings;
create trigger settings_guard_bookings_pause before update on public.settings
  for each row execute function public.guard_bookings_pause();

-- The message players see while paused, or null when open. create-checkout asks this before anything else.
create or replace function public.bookings_paused_message() returns text
language sql stable security definer set search_path = public as $$
  select 'Bookings and payments are paused.' || coalesce(' ' || nullif(btrim(bookings_paused_note), ''), '')
         || ' Try again once they reopen.'
  from public.settings where id = 1 and bookings_paused_at is not null;
$$;

create or replace function public.refuse_if_bookings_paused() returns void
language plpgsql stable security definer set search_path = public as $$
declare msg text := public.bookings_paused_message();
begin
  if msg is not null then raise exception '%', msg; end if;
end;
$$;

-- ---- the guarded entry points ----
alter function public.claim_spot(uuid, text) rename to claim_spot_before_pause;
create function public.claim_spot(p_practice uuid, p_role text) returns public.signups
language plpgsql security definer set search_path = public as $$
declare r public.signups;
begin
  perform public.refuse_if_bookings_paused();
  select * into r from public.claim_spot_before_pause(p_practice, p_role);
  return r;
end;
$$;

alter function public.claim_held_spot(uuid) rename to claim_held_spot_before_pause;
create function public.claim_held_spot(p_signup uuid) returns public.signups
language plpgsql security definer set search_path = public as $$
declare r public.signups;
begin
  perform public.refuse_if_bookings_paused();
  select * into r from public.claim_held_spot_before_pause(p_signup);
  return r;
end;
$$;

alter function public.switch_role(uuid) rename to switch_role_before_pause;
create function public.switch_role(p_signup uuid) returns public.signups
language plpgsql security definer set search_path = public as $$
declare r public.signups;
begin
  perform public.refuse_if_bookings_paused();
  select * into r from public.switch_role_before_pause(p_signup);
  return r;
end;
$$;

alter function public.reserve_booking_checkout(text, uuid, jsonb, text, uuid) rename to reserve_booking_checkout_before_pause;
create function public.reserve_booking_checkout(p_kind text, p_booking uuid, p_params jsonb,
                                                p_expired text default null, p_uncreated uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public.refuse_if_bookings_paused();
  return public.reserve_booking_checkout_before_pause(p_kind, p_booking, p_params, p_expired, p_uncreated);
end;
$$;

alter function public.start_pack_purchase(uuid) rename to start_pack_purchase_before_pause;
create function public.start_pack_purchase(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public.refuse_if_bookings_paused();
  return public.start_pack_purchase_before_pause(p_user);
end;
$$;

alter function public.reserve_recurring_checkout(uuid, uuid, jsonb, jsonb, uuid) rename to reserve_recurring_checkout_before_pause;
create function public.reserve_recurring_checkout(p_user uuid, p_plan uuid, p_terms jsonb, p_params jsonb,
                                                  p_replace uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public.refuse_if_bookings_paused();
  return public.reserve_recurring_checkout_before_pause(p_user, p_plan, p_terms, p_params, p_replace);
end;
$$;

-- ---- held while paused ----
alter function public.promote_waitlist(uuid) rename to promote_waitlist_before_pause;
create function public.promote_waitlist(p_practice uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.bookings_paused_message() is not null then return; end if;
  perform public.promote_waitlist_before_pause(p_practice);
end;
$$;

alter function public.expire_holds() rename to expire_holds_before_pause;
create function public.expire_holds() returns int
language plpgsql security definer set search_path = public as $$
begin
  if public.bookings_paused_message() is not null then return 0; end if;
  return public.expire_holds_before_pause();
end;
$$;

-- ---- the switch ----
create or replace function public.coach_set_bookings_paused(p_paused boolean, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  st public.settings; lost interval; h record; pr public.practices; restored int := 0; rechecked int := 0;
  note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if char_length(note) > 300 then raise exception 'Keep the note under 300 characters.'; end if;
  select * into st from public.settings where id = 1 for update;
  perform set_config('tsunami.pause_switch', 'on', true);

  if p_paused then
    update public.settings set bookings_paused_at = coalesce(st.bookings_paused_at, now()), bookings_paused_note = note,
      bookings_paused_by = (select auth.uid()) where id = 1;
    perform set_config('tsunami.pause_switch', '', true);
    perform public.log_action((select auth.uid()), 'bookings_paused', null, null,
      case when st.bookings_paused_at is null then 'Paused bookings and payments' else 'Changed the pause note' end
      || coalesce(': ' || note, ''));
    return jsonb_build_object('paused', true);
  end if;

  if st.bookings_paused_at is null then
    perform set_config('tsunami.pause_switch', '', true);
    raise exception 'Bookings are not paused.';
  end if;
  update public.settings set bookings_paused_at = null, bookings_paused_note = null, bookings_paused_by = null where id = 1;
  perform set_config('tsunami.pause_switch', '', true);
  lost := now() - st.bookings_paused_at;

  -- Holds live when the pause began get back the time they lost, oldest first, while their spot is still free.
  for h in
    select s.id, s.practice_id, s.role, s.hold_expires_at from public.signups s
    where s.status = 'pending' and s.hold_expires_at > st.bookings_paused_at
    order by s.created_at, s.id
  loop
    select * into pr from public.practices where id = h.practice_id for update;
    if pr.cancelled or pr.starts_at <= now() then continue; end if;
    if h.hold_expires_at <= now()
       and public.spots_taken(h.practice_id, h.role) >= (case h.role when 'goalie' then pr.goalie_cap else pr.field_cap end) then
      continue;   -- someone a coach added took the spot while paused; expire_holds releases this hold as usual
    end if;
    update public.signups set hold_expires_at = least(h.hold_expires_at + lost, pr.starts_at) where id = h.id;
    restored := restored + 1;
  end loop;
  update public.pack_purchases set hold_expires_at = hold_expires_at + lost
    where status = 'pending' and hold_expires_at > st.bookings_paused_at;

  -- Spots that opened while paused go to the waitlist now.
  for pr in
    select p.* from public.practices p
    where not p.cancelled and p.starts_at > now()
      and exists (select 1 from public.signups w where w.practice_id = p.id and w.status = 'waitlist')
    order by p.starts_at
  loop
    perform public.promote_waitlist(pr.id);
    rechecked := rechecked + 1;
  end loop;

  perform public.log_action((select auth.uid()), 'bookings_resumed', null, null,
    'Resumed bookings and payments after ' || public.plural_minutes(lost)
    || case when restored > 0 then '; gave ' || restored || ' held spot' || case when restored = 1 then '' else 's' end
         || ' back the time lost' else '' end);
  return jsonb_build_object('paused', false, 'holds_restored', restored, 'practices_rechecked', rechecked);
end;
$$;

create or replace function public.plural_minutes(p interval) returns text
language sql immutable set search_path = public as $$
  select case when m < 60 then m || ' minute' || case when m = 1 then '' else 's' end
              else round(m / 60.0, 1) || ' hours' end
  from (select greatest(0, round(extract(epoch from p) / 60))::int as m) x;
$$;

-- ---- who may call what ----
revoke execute on function public.claim_spot_before_pause(uuid, text), public.claim_held_spot_before_pause(uuid),
  public.switch_role_before_pause(uuid),
  public.reserve_booking_checkout_before_pause(text, uuid, jsonb, text, uuid), public.start_pack_purchase_before_pause(uuid),
  public.reserve_recurring_checkout_before_pause(uuid, uuid, jsonb, jsonb, uuid),
  public.promote_waitlist_before_pause(uuid), public.expire_holds_before_pause()
  from public, anon, authenticated, service_role;
revoke execute on function public.claim_spot(uuid, text), public.claim_held_spot(uuid), public.switch_role(uuid),
  public.reserve_booking_checkout(text, uuid, jsonb, text, uuid), public.start_pack_purchase(uuid),
  public.reserve_recurring_checkout(uuid, uuid, jsonb, jsonb, uuid), public.promote_waitlist(uuid), public.expire_holds(),
  public.coach_set_bookings_paused(boolean, text), public.bookings_paused_message(), public.refuse_if_bookings_paused(),
  public.guard_bookings_pause(), public.plural_minutes(interval)
  from public, anon;
grant execute on function public.claim_spot(uuid, text), public.claim_held_spot(uuid), public.switch_role(uuid)
  to authenticated, service_role;
grant execute on function public.reserve_booking_checkout(text, uuid, jsonb, text, uuid), public.start_pack_purchase(uuid),
  public.reserve_recurring_checkout(uuid, uuid, jsonb, jsonb, uuid), public.promote_waitlist(uuid), public.expire_holds()
  to service_role;
grant execute on function public.coach_set_bookings_paused(boolean, text), public.bookings_paused_message()
  to authenticated, service_role;
