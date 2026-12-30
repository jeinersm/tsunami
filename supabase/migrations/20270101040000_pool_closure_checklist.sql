-- Keep the current cancellation's checklist private and link its pushes to the practice.
create table practice_scheduling.pool_closure_checklists (
  practice_id uuid primary key references public.practices(id) on delete cascade,
  canceled_at timestamptz,
  players_to_tell integer,
  pool_called_at timestamptz,
  pool_called_by uuid references public.profiles(id) on delete set null
);
create index pool_closure_called_by_idx on practice_scheduling.pool_closure_checklists(pool_called_by);
alter table practice_scheduling.pool_closure_checklists enable row level security;
revoke all on practice_scheduling.pool_closure_checklists from public, anon, authenticated;

alter table public.push_outbox add column practice_id uuid references public.practices(id) on delete set null;
create index push_outbox_practice_idx on public.push_outbox(practice_id);

create function practice_scheduling.queue_practice_push(
  p_user uuid, p_kind text, p_title text, p_body text, p_url text, p_practice uuid
) returns void
language sql security definer set search_path = '' as $$
  insert into public.push_outbox (user_id, kind, title, body, url, practice_id)
  select p_user, p_kind, left(p_title, 120), left(coalesce(p_body, ''), 240), coalesce(p_url, '/'), p_practice
  where exists (select 1 from public.push_subscriptions where user_id = p_user);
$$;
revoke all on function practice_scheduling.queue_practice_push(uuid,text,text,text,text,uuid)
from public, anon, authenticated;

-- Keep the existing delivery and cancellation functions intact except for linking the push they already queue.
do $$
declare
  source text := pg_get_functiondef('public.coach_crisis_cancel_practice(uuid,text,timestamptz,boolean)'::regprocedure);
  original text :=
    $call$public.queue_push(recipient, 'pool_closure', headline, coalesce(note, message), '/#practices')$call$;
  linked text := $call$practice_scheduling.queue_practice_push(
      recipient, 'pool_closure', headline, coalesce(note, message), '/#practices', pr.id)$call$;
begin
  if strpos(source, original) = 0 then raise exception 'Pool closure push call not found.'; end if;
  execute replace(source, original, linked);
  source := pg_get_functiondef('public.practice_to_push()'::regprocedure);
  original := $call$public.queue_push(u, kind, title, body, '/#practices')$call$;
  linked := $call$practice_scheduling.queue_practice_push(u, kind, title, body, '/#practices', new.id)$call$;
  if strpos(source, original) = 0 then raise exception 'Practice push call not found.'; end if;
  execute replace(source, original, linked);
end;
$$;

create function practice_scheduling.capture_pool_closure() returns trigger
language plpgsql security definer set search_path = '' as $$
declare urgent boolean;
begin
  if not new.cancelled then
    delete from practice_scheduling.pool_closure_checklists where practice_id = new.id;
  elsif new.kind <> 'event' then
    select exists (select 1 from public.club_alerts a where a.practice_id = new.id and a.created_at = now())
      into urgent;
    insert into practice_scheduling.pool_closure_checklists (practice_id, canceled_at, players_to_tell)
    select new.id, now(), count(distinct s.user_id)
    from public.signups s where s.practice_id = new.id
      and (s.status in ('confirmed', 'waitlist') or (not urgent and s.status = 'pending'))
    on conflict (practice_id) do update set canceled_at = excluded.canceled_at,
      players_to_tell = excluded.players_to_tell, pool_called_at = null, pool_called_by = null;
  end if;
  return null;
end;
$$;
revoke all on function practice_scheduling.capture_pool_closure() from public, anon, authenticated;

create trigger practices_pool_closure_checklist after update of cancelled on public.practices
for each row when (old.cancelled is distinct from new.cancelled)
execute function practice_scheduling.capture_pool_closure();

create function public.staff_pool_closure_checklist(p_practice uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  checklist practice_scheduling.pool_closure_checklists;
  told integer;
  refunds_needed integer;
  refunds_sent integer;
  refunds_due_cents bigint;
begin
  if not public.is_staff() then raise exception 'Staff only. Sign in with two-step verification.'; end if;
  if not exists (select 1 from public.practices where id = p_practice and cancelled and kind <> 'event') then
    raise exception 'Choose a canceled pool session.';
  end if;
  select * into checklist from practice_scheduling.pool_closure_checklists where practice_id = p_practice;
  if checklist.canceled_at is not null then
    select count(*) into told from (
      select e.user_id from public.email_outbox e where e.practice_id = p_practice and e.kind = 'pool_closure'
        and e.created_at = checklist.canceled_at and e.sent_at is not null and e.user_id is not null
      union
      select p.user_id from public.push_outbox p where p.practice_id = p_practice
        and p.kind in ('pool_closure', 'practice_cancelled') and p.created_at = checklist.canceled_at
        and p.sent_at is not null
    ) confirmed;
  end if;
  select count(*), count(*) filter (where remaining = 0), coalesce(sum(remaining), 0)
  into refunds_needed, refunds_sent, refunds_due_cents
  from (
    select case when s.refunded_at is not null then 0
      else greatest(0, s.refund_owed_cents - public.refunded_so_far(s.stripe_payment_intent)) end as remaining
    from public.signups s
    where s.practice_id = p_practice and s.status = 'cancelled' and s.cancel_reason = 'practice_cancelled'
      and s.paid_via = 'stripe' and s.stripe_payment_intent is not null and s.refund_owed_cents > 0
      and (checklist.canceled_at is null or s.cancelled_at = checklist.canceled_at)
  ) refunds;
  return jsonb_build_object('pool_called_at', checklist.pool_called_at,
    'pool_called_by', case when checklist.pool_called_by is not null
      then public.person_name(checklist.pool_called_by) end,
    'players_to_tell', checklist.players_to_tell, 'players_told', told,
    'refunds_needed', refunds_needed, 'refunds_sent', refunds_sent)
    || case when public.is_admin() then jsonb_build_object('refunds_due_cents', refunds_due_cents) else '{}'::jsonb end;
end;
$$;

create function public.staff_mark_pool_called(p_practice uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Staff only. Sign in with two-step verification.'; end if;
  perform 1 from public.practices where id = p_practice and cancelled and kind <> 'event' for update;
  if not found then raise exception 'Choose a canceled pool session.'; end if;
  insert into practice_scheduling.pool_closure_checklists (practice_id, pool_called_at, pool_called_by)
  values (p_practice, now(), auth.uid())
  on conflict (practice_id) do update set pool_called_at = excluded.pool_called_at,
    pool_called_by = excluded.pool_called_by where pool_closure_checklists.pool_called_at is null;
  return public.staff_pool_closure_checklist(p_practice);
end;
$$;
revoke all on function public.staff_pool_closure_checklist(uuid), public.staff_mark_pool_called(uuid) from public, anon;
grant execute on function public.staff_pool_closure_checklist(uuid), public.staff_mark_pool_called(uuid)
to authenticated, service_role;
