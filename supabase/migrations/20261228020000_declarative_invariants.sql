-- Wave 2 PR 09: Enforce the public.signups.status state machine declaratively in Postgres,
-- matching docs/booking-state-transitions.md exactly.

create table if not exists public.signup_status_transitions (
  from_status text not null,
  to_status text not null,
  primary key (from_status, to_status)
);
comment on table public.signup_status_transitions is
  'Allowed (from_status, to_status) edges for public.signups.status (docs/booking-state-transitions.md).';

alter table public.signup_status_transitions enable row level security;
revoke all on public.signup_status_transitions from public, anon, authenticated;

insert into public.signup_status_transitions (from_status, to_status) values
  ('waitlist', 'pending'),
  ('waitlist', 'confirmed'),
  ('waitlist', 'cancelled'),
  ('pending', 'confirmed'),
  ('pending', 'cancelled'),
  ('confirmed', 'cancelled'),
  ('cancelled', 'confirmed')
on conflict do nothing;

create or replace function public.check_signup_status_transition() returns trigger
  language plpgsql set search_path = '' as $$
begin
  if new.status is not distinct from old.status then
    return new;
  end if;
  if not exists (
    select 1 from public.signup_status_transitions t
    where t.from_status = old.status and t.to_status = new.status
  ) then
    raise exception 'Illegal signup status transition: % -> %.', old.status, new.status;
  end if;
  if old.status = 'cancelled' and new.status = 'confirmed' and old.cancel_reason is distinct from 'expired' then
    raise exception 'Only an expired signup may move from cancelled to confirmed (was %).',
      coalesce(old.cancel_reason, 'null');
  end if;
  return new;
end;
$$;
revoke all on function public.check_signup_status_transition() from public, anon, authenticated;

drop trigger if exists signups_check_status_transition on public.signups;
create trigger signups_check_status_transition
  before update of status on public.signups
  for each row execute function public.check_signup_status_transition();
