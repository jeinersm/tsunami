-- Fixes from the fifth bug hunt of December 30, 2026.
--   * The board summary keeps expenses and scholarship payouts apart. It added them to the money that came in.
--   * Saving a practice plan keeps the times a coach marked, also when the plan is only plays.
--   * A superlatives vote that runs past January stays with its own season, and a new season can have a vote after the
--     last one's results are shared.
--   * Turning an old subscription back on no longer replaces an Annual membership that is already paid.

-- ---- Board summary ----
create or replace function public.board_month(p_month date) returns jsonb
  language plpgsql stable security definer
  set search_path to ''
  as $_$
declare
  first_at timestamptz := p_month::timestamp at time zone 'America/Los_Angeles';
  next_at timestamptz := (p_month + interval '1 month') at time zone 'America/Los_Angeles';
  last_day date := least((p_month + interval '1 month')::date - 1, (now() at time zone 'America/Los_Angeles')::date);
  attendance jsonb;
  newcomers jsonb;
  cash jsonb;
  costs jsonb;
  teamup_only integer;
begin
  with held as (
    select x.session_key, x.kind, x.came, x.people from public.attendance_sessions(first_at) x
    where x.starts_at < next_at and x.kind <> 'event' and x.came > 0
  )
  select jsonb_build_object('practices', count(*), 'visits', coalesce(sum(h.came), 0),
      'people', (select count(distinct p) from held, unnest(held.people) p)),
    count(*) filter (where h.session_key like 'teamup:%' and h.kind in ('practice', 'bootcamp'))
  into attendance, teamup_only from held h;

  -- A person's days at practice, in the app and in TeamUp's history. New means the first day is in this month.
  with visits as (
    select 'u:' || s.user_id::text as person, (p.starts_at at time zone 'America/Los_Angeles')::date as day
    from public.signups s join public.practices p on p.id = s.practice_id
    where s.status = 'confirmed' and not s.no_show and not p.cancelled and p.kind <> 'event' and p.starts_at < now()
    union
    select coalesce('u:' || c.linked_user::text, 'e:' || a.email),
      (a.starts_at at time zone 'America/Los_Angeles')::date
    from teamup.attendances a left join teamup.customers c on c.email = a.email
    where a.starts_at < now() and teamup.session_status(a.status, a.starts_at) = 'came'
      and teamup.class_kind(teamup.base_class(a.class_type)) <> 'event'
  ), firsts as (
    select v.person, min(v.day) as first_day, count(*) as days from visits v group by v.person
  )
  select jsonb_build_object('new_players', count(*), 'came_again', count(*) filter (where f.days > 1))
  into newcomers from firsts f where f.first_day between p_month and last_day;

  -- Before the app took its first payment there is nothing to report, which isn't the same as $0.
  if exists (select 1 from public.payments p where p.created_at < next_at) then
    select jsonb_build_object(
      'gross_cents', coalesce(sum(m.gross_cents) filter (where m.category <> 'Paid to a coach'), 0),
      'refunds_cents', coalesce(sum(m.refunds_cents), 0), 'fees_cents', coalesce(sum(m.fees_cents), 0),
      'net_cents', coalesce(sum(m.net_cents) filter (where m.category <> 'Paid to a coach'), 0),
      'coach_cents', coalesce(sum(m.net_cents) filter (where m.category = 'Paid to a coach'), 0),
      'fees_unknown', coalesce(sum(m.fees_unknown), 0),
      'categories', coalesce(jsonb_agg(jsonb_build_object('name', m.category, 'net_cents', m.net_cents)
        order by m.net_cents desc, m.category) filter (where m.category <> 'Paid to a coach'), '[]'))
    into cash from public.money_report(p_month, last_day) m;
    cash := cash || jsonb_build_object('outside_cents', case when public.feature_enabled('off_stripe_ledger') then
      (select coalesce(sum(o.amount_cents), 0) from public.off_stripe_entries o
        where o.on_date between p_month and last_day and o.category not in ('scholarship_payout', 'expense'))
      else 0 end,
      'outside_out_cents', case when public.feature_enabled('off_stripe_ledger') then
      (select coalesce(sum(o.amount_cents), 0) from public.off_stripe_entries o
        where o.on_date between p_month and last_day and o.category in ('scholarship_payout', 'expense'))
      else 0 end);
  end if;

  -- A practice that is only in TeamUp has no costs to look up, so it counts as missing.
  select jsonb_build_object('practices', count(*) + teamup_only,
    'missing', count(*) filter (where p ->> 'pool_cents' is null or p ->> 'coach_cents' is null) + teamup_only,
    'cents', coalesce(sum((p ->> 'pool_cents')::int + (p ->> 'coach_cents')::int), 0))
  into costs from jsonb_array_elements(public.admin_practice_costs(p_month, last_day) -> 'practices') p;

  return jsonb_build_object('month', p_month, 'through', last_day) || attendance || newcomers
    || jsonb_build_object('money', cash, 'costs', costs);
end;
$_$;

-- ---- Practice plans ----
create or replace function public.coach_save_plan(p_practice uuid, p_plan jsonb) returns void
  language plpgsql security definer
  set search_path to ''
  as $_$
declare cur public.practice_plans; play_ids uuid[]; summary text;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if not public.feature_enabled('practice_plans') then
    raise exception 'Practice plans are off. An admin can turn them on in Coach tools, Setup, Features.';
  end if;
  if jsonb_typeof(p_plan) is distinct from 'object' or exists (
    select 1 from jsonb_each(p_plan) e
    where jsonb_typeof(e.value) is distinct from
      case when e.key = 'note' then 'string' when e.key = 'minutes' then 'object'
        when e.key in ('plays', 'sets', 'skills') then 'array' end) then
    raise exception 'Couldn''t read that plan. Reload and try again.';
  end if;
  perform 1 from public.practices where id = p_practice for update;
  if not found then raise exception 'Practice not found.'; end if;

  if p_plan ? 'plays' then
    select coalesce(array_agg(x::uuid order by n), '{}') into play_ids
    from jsonb_array_elements_text(p_plan -> 'plays') with ordinality as l(x, n);
    if cardinality(play_ids) > 10 then raise exception 'Choose up to 10 plays.'; end if;
    if exists (select 1 from unnest(play_ids) x where not exists
      (select 1 from public.plays where id = x and removed_at is null)) then
      raise exception 'One of those plays was removed. Reload and choose again.';
    end if;
    delete from public.practice_plays where practice_id = p_practice;
    insert into public.practice_plays (practice_id, play_id, sort)
      select p_practice, x, min(n) from unnest(play_ids) with ordinality as l(x, n) group by x;
  end if;

  select * into cur from public.practice_plans where practice_id = p_practice;
  cur.sets := coalesce(cur.sets, '{}');
  cur.skills := coalesce(cur.skills, '{}');
  if p_plan ? 'sets' then
    select coalesce(array_agg(x order by n), '{}') into cur.sets
    from (select x, min(n) as n from jsonb_array_elements_text(p_plan -> 'sets') with ordinality as l(x, n)
          group by x) l;
    if cardinality(cur.sets) > 8 then raise exception 'Choose up to 8 sets and drills.'; end if;
    if exists (select 1 from unnest(cur.sets) x where x is null or x !~ '^[a-z0-9-]{2,60}$') then
      raise exception 'Couldn''t read that plan. Reload and try again.';
    end if;
  end if;
  if p_plan ? 'skills' then
    select coalesce(array_agg(x order by n), '{}') into cur.skills
    from (select x, min(n) as n from jsonb_array_elements_text(p_plan -> 'skills') with ordinality as l(x, n)
          group by x) l;
    if cardinality(cur.skills) > 3 then raise exception 'Choose up to 3 skills to focus on.'; end if;
    if exists (select 1 from unnest(cur.skills) x where not exists (select 1 from public.skills where id = x)) then
      raise exception 'Skill not found.';
    end if;
  end if;
  -- How long each set, drill or play gets. Whatever left the plan loses its time.
  if p_plan ? 'minutes' then
    if exists (select 1 from jsonb_each(p_plan -> 'minutes') e
      where jsonb_typeof(e.value) <> 'number' or e.value::text !~ '^[0-9]{1,3}$' or e.value::text::int not between 1
        and 180) then
      raise exception 'Each part can take 1 to 180 minutes.';
    end if;
    cur.minutes := p_plan -> 'minutes';
  end if;
  select coalesce(jsonb_object_agg(e.key, e.value), '{}') into cur.minutes
  from jsonb_each(coalesce(cur.minutes, '{}')) e
  where e.key = any (cur.sets)
    or exists (select 1 from public.practice_plays pp where pp.practice_id = p_practice and pp.play_id::text = e.key);
  -- A part that left the plan loses the time it took, too.
  select coalesce(jsonb_object_agg(e.key, e.value), '{}') into cur.took
  from jsonb_each(coalesce(cur.took, '{}')) e
  where e.key = any (cur.sets)
    or exists (select 1 from public.practice_plays pp where pp.practice_id = p_practice and pp.play_id::text = e.key);
  cur.note := btrim(coalesce(p_plan ->> 'note', cur.note, ''));
  if length(cur.note) > 500 then raise exception 'Keep the note to 500 characters.'; end if;
  if cur.sets = '{}' and cur.skills = '{}' and cur.note = '' and cur.minutes = '{}'
     and cur.took = '{}' then
    delete from public.practice_plans where practice_id = p_practice;
  else
    insert into public.practice_plans (practice_id, sets, skills, note, minutes, took)
      values (p_practice, cur.sets, cur.skills, cur.note, cur.minutes, cur.took)
      on conflict (practice_id) do update
        set sets = excluded.sets, skills = excluded.skills, note = excluded.note,
          minutes = excluded.minutes, took = excluded.took, updated_at = now();
  end if;

  select concat_ws(', ',
    (select string_agg(p.title, ', ' order by pp.sort) from public.practice_plays pp
       join public.plays p on p.id = pp.play_id where pp.practice_id = p_practice),
    case cardinality(cur.sets) when 0 then null when 1 then '1 set or drill'
      else cardinality(cur.sets) || ' sets and drills' end,
    (select 'focus on ' || string_agg(sk.title, ', ' order by array_position(cur.skills, sk.id))
       from public.skills sk where sk.id = any (cur.skills)),
    case when cur.note <> '' then 'a note' end,
    case when cur.minutes <> '{}' then (select sum(e.value::int) from jsonb_each_text(cur.minutes) e)
      || ' minutes planned' end) into summary;
  perform public.log_action(auth.uid(), 'plan', null, p_practice,
    case when summary = '' then 'Cleared the plan' else 'Set the plan: ' || summary end);
end;
$_$;

-- ---- Season superlatives ----
create or replace function public.staff_save_superlatives(p_last_day date, p_titles text[]) returns void
  language plpgsql security definer
  set search_path to ''
  as $$
declare today date := (now() at time zone 'America/Los_Angeles')::date; s public.superlative_seasons; titles text[];
  last_season integer;
  this_season integer := extract(year from today) - case when extract(month from today) = 1 then 1 else 0 end;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  perform public.require_feature('superlatives', 'Season superlatives');
  if p_last_day is null or p_last_day < today or p_last_day > today + 60 then
    raise exception 'Pick a last day in the next 60 days.';
  end if;
  select array_agg(btrim(t) order by n) into titles from unnest(p_titles) with ordinality x(t, n) where btrim(t) <> '';
  if coalesce(cardinality(titles), 0) not between 1 and 12 then raise exception 'Add between 1 and 12 awards.'; end if;
  if exists (select 1 from unnest(titles) t where length(t) > 60) then
    raise exception 'Keep each award to 60 characters.';
  end if;
  -- A vote that runs past January is still last season's: keep changing or reopening that one.
  select x.season into last_season from public.superlative_seasons x
    where x.season = this_season - 1 and x.shared_at is null and x.closes_at > now() - interval '60 days';
  this_season := coalesce(last_season, this_season);
  insert into public.superlative_seasons (season, closes_at, opened_by) values (this_season, now(), auth.uid())
    on conflict (season) do nothing;
  select * into s from public.superlative_seasons where season = this_season for update;
  if s.shared_at is not null then raise exception 'The results for % are already shared.', this_season; end if;
  update public.superlative_seasons set closes_at = (p_last_day + 1)::timestamp at time zone 'America/Los_Angeles'
    where season = this_season;
  if titles is distinct from (select array_agg(a.title order by a.sort) from public.superlative_awards a
                              where a.season = this_season) then
    if exists (select 1 from public.superlative_votes v where v.season = this_season) then
      raise exception 'People have voted, so the awards can''t change. You can still change the last day.';
    end if;
    delete from public.superlative_awards where season = this_season;
    insert into public.superlative_awards (season, title, sort)
      select this_season, t, n from unnest(titles) with ordinality x(t, n);
  end if;
end;
$$;

create or replace function public.superlatives_feed() returns jsonb
  language plpgsql stable security definer
  set search_path to ''
  as $$
declare me uuid := auth.uid(); s public.superlative_seasons; staff boolean := public.is_staff();
  votes boolean; phase text;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  perform public.require_feature('superlatives', 'Season superlatives');
  votes := public.can_vote_superlatives(me);
  select * into s from public.superlative_seasons order by season desc limit 1;
  if not found or not (votes or staff) then return jsonb_build_object('phase', 'none', 'can_vote', votes); end if;
  phase := case when s.shared_at is not null then 'shared' when s.closes_at > now() then 'open' else 'closed' end;
  return jsonb_build_object('phase', phase, 'season', s.season, 'closes_at', s.closes_at, 'shared_at', s.shared_at,
    'can_vote', votes,
    -- Last season's results are out and a new season is on, so staff can start its vote.
    'can_start', staff and phase = 'shared' and s.season < extract(year from public.pacific_today())
      - case when extract(month from public.pacific_today()) = 1 then 1 else 0 end,
    'in', exists (select 1 from public.superlative_players p where p.season = s.season and p.user_id = me),
    'players', case when phase = 'open' then coalesce((
      select jsonb_agg(jsonb_build_object('id', p.user_id, 'name', public.superlative_name(p.user_id))
        order by public.superlative_name(p.user_id), p.user_id)
      from public.superlative_players p where p.season = s.season and p.user_id <> me), '[]'::jsonb) end,
    'voters', case when staff and phase <> 'shared' then
      (select count(distinct v.voter) from public.superlative_votes v where v.season = s.season) end,
    'awards', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title,
        'my_vote', (select v.choice from public.superlative_votes v where v.award_id = a.id and v.voter = me),
        'winners', case
          when phase = 'shared' then (
            select coalesce(jsonb_agg(public.superlative_name(w.user_id) order by public.superlative_name(w.user_id)),
              '[]'::jsonb) from public.superlative_winners w where w.award_id = a.id)
          when phase = 'closed' and staff then (
            select coalesce(jsonb_agg(public.superlative_name(l.user_id) order by public.superlative_name(l.user_id)),
              '[]'::jsonb) from public.superlative_leaders(s.season) l where l.award_id = a.id) end)
        order by a.sort), '[]'::jsonb)
      from public.superlative_awards a where a.season = s.season));
end;
$$;

-- ---- Memberships ----
create or replace function public.apply_subscription(
  p_user uuid, p_customer text, p_plan uuid, p_sub text, p_status text,
  p_period_end timestamp with time zone, p_cancel_at_end boolean) returns jsonb
  language plpgsql security definer
  set search_path to 'public'
  as $$
declare uid uuid; cur public.memberships; plan uuid := p_plan; live boolean;
begin
  uid := public.user_for_stripe(p_user, p_customer);
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'unknown_user'); end if;
  perform public.lock_member(uid);   -- 028: one membership change per member at a time. First, before any other lock.
  perform public.lock_recurring_checkout(uid);   -- a Checkout being reserved waits, then sees this subscription
  if p_status in ('canceled', 'unpaid', 'incomplete_expired') then
    update public.payment_failures set status = 'gave_up', resolved_at = coalesce(resolved_at, now()),
      next_attempt_at = null
    where stripe_subscription_id = p_sub and status = 'retrying';
  end if;
  if plan is not null and not exists (select 1 from public.plans where id = plan) then plan := null; end if;
  select * into cur from public.memberships where user_id = uid for update;
  -- Keep the subscription this player is already using if an old Checkout completes after deployment.
  -- A planned switch is still valid once the existing subscription is set to end.
  if found and cur.stripe_subscription_id is not null and cur.stripe_subscription_id <> p_sub
     and cur.status in ('active', 'trialing', 'past_due', 'incomplete', 'unpaid') and not cur.cancel_at_period_end then
    return jsonb_build_object('ok', false, 'reason',
      case when p_status in ('active', 'trialing', 'incomplete') then 'other_recurring_subscription'
        else 'superseded' end);
  end if;
  if found and cur.stripe_subscription_id is distinct from p_sub and public.member_covers(uid, now()) then
    -- A different, still-covering membership: news about this subscription must not end it early...
    if p_status not in ('active', 'trialing') then
      return jsonb_build_object('ok', false, 'reason', 'superseded');
    end if;
    -- ...nor replace one that runs longer with an old subscription that is ending.
    if coalesce(p_cancel_at_end, false) and cur.current_period_end is not null and p_period_end is not null
       and p_period_end <= cur.current_period_end then
      return jsonb_build_object('ok', false, 'reason', 'superseded');
    end if;
    -- An old subscription that someone turned back on doesn't replace what they have already paid for past its end. It
    -- takes over once a renewal runs longer. (One bought to follow this membership is 'trialing' until it starts.)
    if p_status = 'active' and p_period_end < cur.current_period_end - interval '1 day' then
      return jsonb_build_object('ok', false, 'reason', 'superseded');
    end if;
  end if;
  insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end,
                                  cancel_at_period_end, source, note, teamup_customer, reminded_at, past_due_since,
                                  updated_at)
    values (uid, coalesce(plan, cur.plan_id), p_sub, p_status, p_period_end, coalesce(p_cancel_at_end, false),
            'stripe', '', null, null, case when p_status = 'past_due' then now() end, now())
    on conflict (user_id) do update set plan_id = excluded.plan_id,
      stripe_subscription_id = excluded.stripe_subscription_id,
      status = excluded.status, current_period_end = excluded.current_period_end,
      cancel_at_period_end = excluded.cancel_at_period_end, source = 'stripe', note = '', teamup_customer = null,
      reminded_at = case when public.memberships.stripe_subscription_id is distinct from excluded.stripe_subscription_id
                         then null else public.memberships.reminded_at end,
      -- Keep the first time it fell behind while it stays past due (Stripe sends several updates while retrying).
      past_due_since = case when excluded.status <> 'past_due' then null
                            when public.memberships.status = 'past_due'
                                 and public.memberships.stripe_subscription_id = excluded.stripe_subscription_id
                              then coalesce(public.memberships.past_due_since, now())
                            else now() end,
      updated_at = now();
  live := p_status in ('active', 'trialing');
  if live then perform public.membership_activated(uid); end if;
  return jsonb_build_object('ok', true, 'user_id', uid, 'active', live);
end;
$$;
