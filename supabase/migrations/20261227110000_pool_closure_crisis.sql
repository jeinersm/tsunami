create table public.club_alerts (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices(id) on delete cascade,
  title text not null,
  pivot_note text,
  pin_until timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public.club_alerts enable row level security;
revoke all on public.club_alerts from public, anon, authenticated;
grant select on public.club_alerts to anon, authenticated;
create policy club_alerts_active on public.club_alerts for select to anon, authenticated
  using (pin_until > now());

CREATE FUNCTION practice_scheduling.cancel_practice_impl(p_practice uuid, p_actor uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pr public.practices; refunds jsonb;
begin
  perform public.set_actor(p_actor);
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
      refund_pct = case when status = 'confirmed' and paid_via in ('stripe', 'membership', 'credit', 'credit_account')
        then 100 end
    where practice_id = p_practice and status in ('pending', 'confirmed', 'waitlist');
  return jsonb_build_object('refunds', refunds);
end;
$$;
revoke all on function practice_scheduling.cancel_practice_impl(uuid, uuid) from public, anon, authenticated;

create or replace function public.cancel_practice_db(p_practice uuid, p_actor uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then
    raise exception 'Coaches only.';
  end if;
  return practice_scheduling.cancel_practice_impl(p_practice, p_actor);
end;
$$;

create function public.coach_crisis_cancel_practice(
  p_practice uuid, p_pivot_note text default null, p_pin_until timestamptz default null, p_publish boolean default true
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  pr public.practices; note text := nullif(btrim(p_pivot_note), '');
  headline text; message text; recipient uuid; until timestamptz; queued integer := 0; result jsonb;
begin
  if not public.is_staff() then raise exception 'Staff only. Sign in with two-step verification.'; end if;
  if char_length(note) > 500 then raise exception 'Keep the pivot note to 500 characters.'; end if;
  select * into pr from public.practices where id = p_practice for update;
  if not found then raise exception 'Practice not found.'; end if;
  if pr.cancelled then return jsonb_build_object('already', true); end if;
  if pr.kind = 'event' or pr.ends_at <= now() then raise exception 'Choose an upcoming pool session.'; end if;
  until := coalesce(p_pin_until, pr.ends_at + interval '2 hours');
  if coalesce(p_publish, true) and (until <= now() or until > pr.ends_at + interval '2 hours') then
    raise exception 'Choose a future banner cutoff no later than two hours after practice ends.';
  end if;
  headline := 'Pool closed: ' || public.session_label(pr.id);
  message := 'Practice is cancelled. If you paid for this practice, you will receive a full refund.';
  if note is not null then message := message || E'\n\n' || note; end if;
  -- Record a crisis even if staff opt out of a public pin. The cancellation trigger uses the row
  -- to avoid also sending a routine push. Both the cancellation and the outbox inserts are atomic.
  insert into public.club_alerts (practice_id, title, pivot_note, pin_until)
    values (pr.id, headline, note, case when coalesce(p_publish, true) then until else now() end);
  for recipient in select distinct user_id from public.signups
    where practice_id = pr.id and status in ('confirmed', 'waitlist')
  loop
    perform public.queue_email(recipient, 'pool_closure', headline, message, pr.id);
    perform public.queue_push(recipient, 'pool_closure', headline, coalesce(note, message), '/#practices');
    queued := queued + 1;
  end loop;
  result := practice_scheduling.cancel_practice_impl(pr.id, auth.uid());
  -- pg_net delivers after commit. The existing scheduled workers retry if an immediate request fails.
  begin
    perform public.request_push_send();
    perform public.request_email_send();
  exception when others then
    raise warning 'Pool closure dispatch will retry on the next scheduled send: %', sqlstate;
  end;
  return jsonb_build_object('notified', queued, 'refunds_queued', jsonb_array_length(result -> 'refunds'));
end;
$$;
revoke all on function public.coach_crisis_cancel_practice(uuid, text, timestamptz, boolean) from public, anon;
grant execute on function public.coach_crisis_cancel_practice(uuid, text, timestamptz, boolean) to authenticated;

create function public.coach_dismiss_club_alert(p_alert uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Staff only. Sign in with two-step verification.'; end if;
  update public.club_alerts set pin_until = now() where id = p_alert and pin_until > now();
end;
$$;
revoke all on function public.coach_dismiss_club_alert(uuid) from public, anon;
grant execute on function public.coach_dismiss_club_alert(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.practice_to_push() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare u uuid; kind text; title text; body text;
begin
  if old.cancelled and not new.cancelled then
    update public.club_alerts set pin_until = now() where practice_id = new.id and pin_until > now();
  end if;
  if new.ends_at <= now() then return null; end if;
  if new.cancelled and not old.cancelled then
    if exists (select 1 from public.club_alerts where practice_id = new.id and created_at = now()) then return null; end
      if;
    kind := 'practice_cancelled'; title := 'Cancelled: ' || public.session_label(new.id);
    body := 'This session is cancelled. If you paid for it, that comes back in full.';
  elsif not new.cancelled and (old.starts_at, old.ends_at, old.title, old.address)
                               is distinct from (new.starts_at, new.ends_at, new.title, new.address) then
    kind := 'practice_changed'; title := 'Changed: ' || public.session_label(new.id);
    body := 'It is now ' || to_char(new.starts_at at time zone 'America/Los_Angeles',
      'FMDy FMMon FMDD "at" FMHH12:MI AM')
            || ' at ' || new.title || '.';
  else
    return null;
  end if;
  for u in select distinct s.user_id from public.signups s
           where s.practice_id = new.id and s.status in ('pending', 'confirmed', 'waitlist') loop
    perform public.queue_push(u, kind, title, body, '/#practices');
  end loop;
  return null;
end;
$$;

CREATE OR REPLACE FUNCTION public.email_batch(p_limit integer DEFAULT 20) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare out jsonb; room int;
begin
  perform public.email_give_up_old();
  room := least(greatest(coalesce(p_limit, 20), 1), 50, public.email_room());
  if room = 0 then return '[]'::jsonb; end if;
  with picked as (
    select id from public.email_outbox
    where sent_at is null and attempts < 5 and (taken_at is null or taken_at < now() - interval '2 minutes')
    order by (kind = 'pool_closure') desc, id limit room
    for update skip locked
  ), taken as (
    update public.email_outbox o set attempts = o.attempts + 1, taken_at = now() from picked where o.id = picked.id
    returning o.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'to_email', t.to_email, 'subject', t.subject, 'body', t.body)
                            order by (t.kind = 'pool_closure') desc, t.id), '[]'::jsonb)
    into out from taken t;
  return out;
end;
$$;

CREATE OR REPLACE FUNCTION public.push_batch(p_limit integer DEFAULT 50) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare out jsonb;
begin
  update public.push_outbox o set attempts = greatest(o.attempts, 5),
      last_error = case when o.created_at < now() - interval '6 hours' then 'Too old to send.' else
        'No device to send to.' end
    where o.sent_at is null and o.attempts < 5
      and (o.created_at < now() - interval '6 hours'
           or not exists (select 1 from public.push_subscriptions s where s.user_id = o.user_id));
  with picked as (
    select id from public.push_outbox
    where sent_at is null and attempts < 5 and (taken_at is null or taken_at < now() - interval '2 minutes')
    order by (kind = 'pool_closure') desc, id limit least(greatest(coalesce(p_limit, 50), 1), 200)
    for update skip locked
  ), taken as (
    update public.push_outbox o set attempts = o.attempts + 1, taken_at = now() from picked where o.id = picked.id
      returning o.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'body', t.body, 'url', t.url,
           'subscriptions', (select coalesce(jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh,
             'auth', s.auth)), '[]'::jsonb)
                             from public.push_subscriptions s where s.user_id = t.user_id)) order by (t.kind =
                               'pool_closure') desc, t.id), '[]'::jsonb)
    into out from taken t;
  return out;
end;
$$;
