-- A reminder before each practice a player has a spot in. Each player chooses how many hours before, and it is off
-- until they do. It goes to their phone when phone alerts are on, and by email otherwise.
alter table public.profiles add column practice_reminder_hours smallint
  constraint profiles_practice_reminder_hours_check check (practice_reminder_hours in (2, 4, 12, 24, 48));
comment on column public.profiles.practice_reminder_hours is
  'Hours before a practice the player wants a reminder. Empty: no reminders.';
alter table public.signups add column reminded_for timestamptz;
comment on column public.signups.reminded_for is
  'The start time the player was reminded about, so a practice that moves gets a new reminder.';

create function public.set_my_practice_reminder(p_hours int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_hours is not null and p_hours not in (2, 4, 12, 24, 48) then
    raise exception 'Choose one of the reminder times listed.';
  end if;
  update public.profiles set practice_reminder_hours = p_hours where id = auth.uid() and closed_at is null;
  if not found then raise exception 'Sign in first.'; end if;
end;
$$;
revoke execute on function public.set_my_practice_reminder(int) from public, anon;
grant execute on function public.set_my_practice_reminder(int) to authenticated;

-- Runs every 5 minutes. A reminder is due from the chosen time until 2 hours after it (a short outage only delays it)
-- and never once the practice has started. Someone who booked after that time has only just seen the details, so they
-- get none.
create function public.queue_practice_reminders() returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0; says text; about text; address text;
begin
  select site_url into address from public.settings where id = 1;
  for r in
    select s.id, s.user_id, p.id as practice, p.starts_at, p.title, p.full_refund_by, p.refund_policy,
           p.starts_at - make_interval(hours => f.practice_reminder_hours) as due
    from public.practices p
    join public.signups s on s.practice_id = p.id and s.status = 'confirmed'
    join public.profiles f on f.id = s.user_id and f.closed_at is null and f.practice_reminder_hours is not null
    where not p.cancelled and p.starts_at > now() and p.starts_at <= now() + interval '48 hours'
      and s.reminded_for is distinct from p.starts_at
      and now() >= p.starts_at - make_interval(hours => f.practice_reminder_hours)
      and now() < p.starts_at - make_interval(hours => f.practice_reminder_hours) + interval '2 hours'
      and greatest(s.created_at, coalesce(s.promoted_at, s.created_at))
        < p.starts_at - make_interval(hours => f.practice_reminder_hours)
    order by p.starts_at, s.id
    for update of s skip locked
  loop
    update public.signups set reminded_for = r.starts_at where id = r.id;
    about := 'Reminder: ' || public.session_label(r.practice);
    says := 'You have a spot at ' || r.title || '. Can''t make it? '
      || case when r.refund_policy <> 'none' and r.full_refund_by > now()
           then 'Cancel by ' || to_char(r.full_refund_by at time zone 'America/Los_Angeles', 'FMHH12:MI AM "on" FMDay')
             || ' to get your payment or your practice back.'
           else 'Cancel your spot so someone else can play.' end;
    if exists (select 1 from public.push_subscriptions where user_id = r.user_id) then
      perform public.queue_push(r.user_id, 'reminder', about, says, '/#practice-' || r.practice);
    else
      perform public.queue_email(r.user_id, 'reminder', about, says || chr(10) || chr(10)
        || 'See it here: ' || address || '/#practice-' || r.practice || chr(10) || chr(10)
        || 'To change or stop these reminders, go to Practice reminders on your Account page: '
        || address || '/#account', r.practice);
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke execute on function public.queue_practice_reminders() from public, anon, authenticated;

-- A closed account keeps no reminder choice.
create function public.clear_closed_reminder() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.practice_reminder_hours := null;
  return new;
end;
$$;
revoke all on function public.clear_closed_reminder() from public, anon, authenticated;
create trigger clear_closed_reminder before update of closed_at on public.profiles
  for each row when (new.closed_at is not null) execute function public.clear_closed_reminder();

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('practice-reminders', '*/5 * * * *', 'select public.queue_practice_reminders()');
  end if;
end;
$$;
