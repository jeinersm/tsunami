-- One free practice for people coming back after a long break. The switch (comeback_practice) starts off. An admin sets
-- who qualifies: how long away, how many practices they had been to before, and whether it can come round again.
-- It is an ordinary practice credit that never expires, so booking, canceling and the Treasurer report treat it like
-- any other. The player adds it themselves, from a card above the practices.
create or replace function public.feature_defaults() returns jsonb
  language sql immutable
  set search_path to ''
  as $$
  select '{"tiers": false, "incident_reporting": true, "financial_aid_signpost": true,
    "new_player_dropin_cap": false, "voting_standing": true, "compliance_tracker": true, "club_notices": false,
    "attrition_radar": true, "referee_program": false, "practice_plans": true, "club_events": false,
    "volunteer_ledger": false, "off_stripe_ledger": false, "self_service_pause": false, "alumni_mode": false,
    "waitlist_intake": false, "tournaments_igla": false, "comeback_practice": false}'::jsonb
$$;

alter table public.settings
  add column comeback_months integer not null default 6
    constraint settings_comeback_months_check check (comeback_months between 1 and 60),
  add column comeback_min_practices integer not null default 1
    constraint settings_comeback_min_practices_check check (comeback_min_practices between 1 and 100),
  add column comeback_repeat text not null default 'once'
    constraint settings_comeback_repeat_check check (comeback_repeat in ('once', 'each_break'));
comment on column public.settings.comeback_months is
  'Free practice back: months since the last practice before someone qualifies.';
comment on column public.settings.comeback_min_practices is
  'Free practice back: how many practices they must have been to before.';
comment on column public.settings.comeback_repeat is
  'Free practice back: once (once per person) or each_break (again after each break that long).';

-- Who has had one. Kept when a coach takes the credit back, so once per person stays once.
create table public.comeback_practices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  credit_id uuid references public.credits(id) on delete set null,
  granted_at timestamptz not null default now()
);
comment on table public.comeback_practices is
  'Free practices given to people coming back after a break, one row each. The credit itself is in credits.';
create index comeback_practices_user_idx on public.comeback_practices (user_id);
create index comeback_practices_credit_idx on public.comeback_practices (credit_id);
alter table public.comeback_practices enable row level security;
revoke all on public.comeback_practices from public, anon, authenticated;

-- When this person was last at a practice, if they qualify for a free one now; null if they don't. TeamUp history
-- counts once it is linked. Olympic Club and bootcamps count as having been here; events and no-shows don't.
create function public.comeback_last_on(p_user uuid) returns date
  language plpgsql stable security definer
  set search_path to ''
  as $$
declare st public.settings; came integer; last_at timestamptz; had_at timestamptz;
begin
  if not public.feature_enabled('comeback_practice') then return null; end if;
  if not exists (select 1 from public.profiles p where p.id = p_user and p.closed_at is null) then return null; end if;
  if public.is_suspended(p_user) or public.member_covers(p_user, now()) then return null; end if;
  select * into st from public.settings where id = 1;
  select max(c.granted_at) into had_at from public.comeback_practices c where c.user_id = p_user;
  if had_at is not null and st.comeback_repeat = 'once' then return null; end if;

  select count(*), max(x.starts_at) into came, last_at from (
    select pr.starts_at from public.signups s join public.practices pr on pr.id = s.practice_id
      where s.user_id = p_user and s.status = 'confirmed' and not s.no_show and not pr.cancelled
        and pr.kind <> 'event' and pr.ends_at <= now()
    union all
    select a.starts_at from teamup.attendances a join teamup.customers c on c.email = a.email
      where c.linked_user = p_user and a.starts_at <= now()
        and teamup.session_status(a.status, a.starts_at) = 'came'
        and not exists (select 1 from public.signups s
          where s.user_id = p_user and s.practice_id = a.practice_id and s.from_teamup)
  ) x;
  if came < st.comeback_min_practices or last_at > now() - make_interval(months => st.comeback_months) then
    return null;
  end if;
  -- Another one only after they came back and then took another break.
  if had_at > last_at then return null; end if;
  return (last_at at time zone 'America/Los_Angeles')::date;
end;
$$;
revoke all on function public.comeback_last_on(uuid) from public, anon, authenticated;
grant execute on function public.comeback_last_on(uuid) to service_role;

create function public.my_comeback_practice() returns date
  language plpgsql stable security definer
  set search_path to ''
  as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  return public.comeback_last_on(auth.uid());
end;
$$;
comment on function public.my_comeback_practice() is
  'The day of the caller''s last practice when a free one is waiting for them, or null.';
revoke all on function public.my_comeback_practice() from public, anon;
grant execute on function public.my_comeback_practice() to authenticated, service_role;

create function public.claim_comeback_practice() returns void
  language plpgsql security definer
  set search_path to ''
  as $$
declare me uuid := auth.uid(); given uuid;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  perform public.require_feature('comeback_practice', 'Free practices');
  -- Two taps at once: the second waits here, then finds the first one's row.
  perform pg_advisory_xact_lock(hashtextextended('tsunami.comeback:' || me, 0));
  if public.comeback_last_on(me) is null then
    raise exception 'There is no free practice waiting for you. If that looks wrong, ask a coach.';
  end if;
  insert into public.credits (user_id, kinds, granted, note, source, grant_reason)
    values (me, '{practice}', 1, 'Free practice for coming back', 'coach', 'promo') returning id into given;
  insert into public.comeback_practices (user_id, credit_id) values (me, given);
end;
$$;
revoke all on function public.claim_comeback_practice() from public, anon;
grant execute on function public.claim_comeback_practice() to authenticated, service_role;

-- For Setup: how many were given and used, and what the used ones would have cost as drop-ins.
create function public.coach_comeback_summary() returns jsonb
  language plpgsql stable security definer
  set search_path to ''
  as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return (
    select jsonb_build_object('given', count(distinct c.id), 'used', count(s.id),
      'value_cents', coalesce(sum(pr.fee_cents), 0))
    from public.comeback_practices c
    left join (public.signups s join public.practices pr on pr.id = s.practice_id
        and not pr.cancelled and pr.ends_at <= now())
      on s.credit_id = c.credit_id and s.status = 'confirmed');
end;
$$;
revoke all on function public.coach_comeback_summary() from public, anon;
grant execute on function public.coach_comeback_summary() to authenticated, service_role;

create function public.log_comeback_settings() returns trigger
  language plpgsql security definer
  set search_path to ''
  as $$
declare actor uuid := public.current_actor(); changes text;
  words jsonb := '{"once": "once per person", "each_break": "after each long break"}';
begin
  if actor is null then return null; end if;
  changes := public.describe_changes(
    to_jsonb(old) || jsonb_build_object('comeback_repeat', words -> old.comeback_repeat),
    to_jsonb(new) || jsonb_build_object('comeback_repeat', words -> new.comeback_repeat),
    '{"comeback_months": "free practice back, months away",
      "comeback_min_practices": "free practice back, practices before",
      "comeback_repeat": "free practice back, how often"}');
  if changes is not null then
    perform public.log_action(actor, 'settings', null, null, 'Changed settings: ' || changes);
  end if;
  return null;
end;
$$;
revoke all on function public.log_comeback_settings() from public, anon, authenticated;
create trigger log_comeback_settings after update of comeback_months, comeback_min_practices, comeback_repeat
  on public.settings for each row execute function public.log_comeback_settings();
