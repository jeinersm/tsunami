-- Splitting a team's entry cost. When the club enters whole teams, a coach saves what the host charges per team.
-- Players see an estimated share while the roster fills. Once it is settled a coach sets the share, which becomes the
-- tournament's price, and only then are players asked to pay. There is no refund date: a player who paid and drops out
-- gets their money back only when another player takes a spot in the same position. The rest works like any price.

alter table public.tournaments add column team_fee_cents integer
  constraint tournaments_team_fee_check check (team_fee_cents between 100 and 10000000),
  add constraint tournaments_team_fee_club_entry check (team_fee_cents is null or not individual_entry);
comment on column public.tournaments.team_fee_cents is
  'What the host charges per team, split evenly. price_cents is empty until a coach sets the share.';

-- Rounded up to the cent, so the shares always cover the cost.
create function public.tournament_share(t public.tournaments, p_players integer) returns integer
language sql immutable set search_path = '' as $$
  select ceil(t.team_fee_cents::numeric * t.team_count / nullif(p_players, 0))::integer
$$;
comment on function public.tournament_share(public.tournaments, integer) is
  'Each player''s share if this many play: the cost per team times the teams, split evenly between everyone.';

create function public.tournament_has_payments(p_tournament uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.tournament_payments tp
                 where tp.tournament_id = p_tournament and tp.status in ('paid', 'dropped'))
$$;

-- The amount changed, so Stripe pages opened for the old one must close. send-refunds expires them.
create function public.close_tournament_checkouts(p_tournament uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.tournament_payments set status = 'closed' where tournament_id = p_tournament and status = 'open';
  if found then perform public.send_tournament_refunds_soon(); end if;
end;
$$;
revoke all on function public.tournament_share(public.tournaments, integer) from public, anon, authenticated;
revoke all on function public.tournament_has_payments(uuid) from public, anon, authenticated;
revoke all on function public.close_tournament_checkouts(uuid) from public, anon, authenticated;

create or replace function public.tournament_payable(t public.tournaments) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(t.price_cents > 0, false) and t.payment_due_on is not null
    and (t.refund_until is not null or t.team_fee_cents is not null) and t.starts_on > public.pacific_today()
$$;
comment on function public.tournament_payable(public.tournaments) is
  'Players with a spot can pay: the price and the pay-by date are set, with a refund date unless the price is a share '
  'of a team cost, and it hasn''t started.';

create or replace function public.settle_tournament_spot() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  had boolean := tg_op = 'UPDATE' and old.status is not distinct from 'spot';
  has boolean := new.status is not distinct from 'spot';
  cutoff date;
  freed uuid;
begin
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

create function public.coach_set_tournament_share(p_tournament uuid, p_share_cents integer) returns void
language plpgsql security definer set search_path = '' as $$
declare
  t public.tournaments;
  players integer;
  share integer;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  select * into t from public.tournaments where id = p_tournament for update;
  if not found then raise exception 'Tournament not found.'; end if;
  if t.team_fee_cents is null then raise exception 'Enter the cost per team first.'; end if;
  if public.tournament_has_payments(t.id) then
    raise exception 'Players have already paid. The share can''t change now.';
  end if;
  if t.starts_on <= public.pacific_today() then raise exception 'This tournament has started.'; end if;
  if t.payment_due_on is null then raise exception 'Set the pay-by date first.'; end if;
  if t.payment_due_on < public.pacific_today() + 3 then
    raise exception 'Give players at least 3 days to pay. Move the pay-by date first.';
  end if;
  select count(*) into players from public.tournament_players p where p.tournament_id = t.id and p.status = 'spot';
  if players = 0 then raise exception 'Add a player to the roster first.'; end if;
  share := public.tournament_share(t, players);
  -- The coach agreed to the amount on their screen, so a roster that changed since then needs another look.
  if share is distinct from p_share_cents then
    raise exception 'The roster changed, so the share is now %. Check it and try again.', public.fmt_money(share);
  end if;
  if share < 50 then raise exception 'The share must be at least $0.50.'; end if;
  if share is not distinct from t.price_cents then return; end if;
  perform public.close_tournament_checkouts(t.id);
  update public.tournaments set price_cents = share where id = t.id returning * into t;
  update public.tournament_players set pay_reminded_at = null, pay_late_told_at = null where tournament_id = t.id;
  perform public.queue_email(p.user_id, 'tournament', 'Pay for ' || t.name,
    'Your share for ' || t.name || ' is ' || public.fmt_money(share) || '. The entry costs '
      || public.fmt_money(t.team_fee_cents * t.team_count) || ', split evenly between ' || players
      || case when players = 1 then ' player.' else ' players.' end || chr(10) || chr(10)
      || public.tournament_pay_line(t.id, p.user_id)
      || 'If you drop out after paying, you get your money back only if another player takes your spot.')
  from public.tournament_players p where p.tournament_id = t.id and public.tournament_payment_state(t, p) = 'due';
  perform public.log_action(auth.uid(), 'tournament', null, null,
    'Set the share for ' || t.name || ': ' || public.fmt_money(share) || ' each for ' || players
      || case when players = 1 then ' player' else ' players' end);
end;
$$;
comment on function public.coach_set_tournament_share(uuid, integer) is
  'Coach-only: fix each player''s share of the cost per team, from who has a spot now, and ask them to pay. It can be '
  'set again until someone pays.';
revoke all on function public.coach_set_tournament_share(uuid, integer) from public, anon;
grant execute on function public.coach_set_tournament_share(uuid, integer) to authenticated, service_role;

drop function public.coach_save_tournament(
  text,date,date,uuid,text,integer,date,date,boolean,integer,integer,integer,date,boolean
);
create function public.coach_save_tournament(
  p_name text,
  p_starts_on date,
  p_ends_on date,
  p_id uuid default null,
  p_pool_name text default null,
  p_price_cents integer default null,
  p_response_due_on date default null,
  p_payment_due_on date default null,
  p_is_big boolean default false,
  p_field_cap integer default null,
  p_goalie_cap integer default null,
  p_team_count integer default null,
  p_refund_until date default null,
  p_individual_entry boolean default null,
  p_team_fee_cents integer default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  chosen_name text := nullif(btrim(p_name), '');
  chosen_pool text := nullif(btrim(p_pool_name), '');
  t public.tournaments;
  was public.tournaments;
  fee integer;
  individual boolean;
  teams integer;
  share integer;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if chosen_name is null or length(chosen_name) > 120 then
    raise exception 'Enter a tournament name (120 characters or fewer).';
  end if;
  if p_starts_on is null or p_ends_on is null or p_ends_on < p_starts_on then
    raise exception 'Enter a start date and an end date on or after it.';
  end if;
  if length(chosen_pool) > 120 then raise exception 'Enter a pool name of 120 characters or fewer.'; end if;
  if p_price_cents < 0 then raise exception 'Enter a nonnegative tournament price.'; end if;
  if p_price_cents between 1 and 49 then raise exception 'Enter a price of $0, or at least $0.50.'; end if;
  if p_payment_due_on >= p_starts_on then raise exception 'Set the pay-by date before the start date.'; end if;
  if p_refund_until >= p_starts_on then raise exception 'Set the refund date before the start date.'; end if;
  if p_response_due_on >= p_starts_on then raise exception 'Set the reply date before the start date.'; end if;
  if (p_field_cap is null) <> (p_goalie_cap is null) then
    raise exception 'Enter both the field and goalie spots. Use 0 if there are none.';
  end if;
  if p_field_cap not between 0 and 200 or p_goalie_cap not between 0 and 50 then
    raise exception 'Enter up to 200 field spots and up to 50 goalie spots.';
  end if;
  if p_team_count not between 1 and 4 then raise exception 'Pick 1 to 4 teams.'; end if;
  if p_team_fee_cents < 0 or p_team_fee_cents between 1 and 99 or p_team_fee_cents > 10000000 then
    raise exception 'Enter a cost per team from $1 to $100,000.';
  end if;

  if p_id is null then
    insert into public.tournaments (name, starts_on, ends_on, created_by)
    values (chosen_name, p_starts_on, p_ends_on, auth.uid()) returning * into t;
  else
    select * into t from public.tournaments where id = p_id for update;
    if not found then raise exception 'Tournament not found.'; end if;
    if p_field_cap is null and exists (
      select 1 from public.tournament_players p where p.tournament_id = p_id and p.answer = 'in'
    ) then raise exception 'Players have already answered In. Keep the field and goalie spots.'; end if;
    was := t;
  end if;
  individual := coalesce(p_individual_entry, t.individual_entry);
  teams := coalesce(p_team_count, t.team_count);
  -- No cost sent keeps the one there is, so a page opened before this change can't clear it. 0 clears it.
  fee := nullif(coalesce(p_team_fee_cents, t.team_fee_cents), 0);
  if individual and fee is not null then
    if coalesce(p_team_fee_cents, 0) > 0 then
      raise exception 'A cost per team is only for tournaments the club enters as a team.';
    end if;
    fee := null;
  end if;
  share := case when fee is null then p_price_cents
                when fee = t.team_fee_cents and (teams = t.team_count or public.tournament_has_payments(t.id))
                  then t.price_cents end;
  if fee is distinct from t.team_fee_cents and public.tournament_has_payments(t.id) then
    raise exception 'Players have already paid. The cost per team can''t change now.';
  end if;
  update public.tournaments set
    name = chosen_name,
    starts_on = p_starts_on,
    ends_on = p_ends_on,
    pool_name = chosen_pool,
    price_cents = share,
    team_fee_cents = fee,
    response_due_on = p_response_due_on,
    payment_due_on = p_payment_due_on,
    refund_until = case when fee is null then p_refund_until end,
    is_big = coalesce(p_is_big, false),
    field_cap = p_field_cap,
    goalie_cap = p_goalie_cap,
    team_count = coalesce(p_team_count, team_count),
    individual_entry = coalesce(p_individual_entry, individual_entry),
    teams_published_at = case when coalesce(p_team_count, team_count) = team_count
      and coalesce(p_individual_entry, individual_entry) = individual_entry then teams_published_at end
  where id = t.id returning * into t;
  if fee is not null and was.price_cents is not null and t.price_cents is null then
    perform public.close_tournament_checkouts(t.id);
  end if;
  if t.announced_at is null and public.tournament_answers_open(t) then
    update public.tournaments set announced_at = now() where id = t.id;
  end if;
  if public.tournament_payable(t) and t.payment_due_on is distinct from was.payment_due_on then
    if t.payment_due_on < public.pacific_today() then
      raise exception 'Set a pay-by date that hasn''t passed.';
    end if;
    update public.tournament_players set pay_reminded_at = null, pay_late_told_at = null where tournament_id = t.id;
  end if;
  if public.tournament_payable(t) and not coalesce(public.tournament_payable(was), false) then
    perform public.queue_email(p.user_id, 'tournament', 'Pay for ' || t.name,
      'You can now pay for ' || t.name || '.' || chr(10) || chr(10)
        || public.tournament_pay_line(t.id, p.user_id))
    from public.tournament_players p where p.tournament_id = t.id and public.tournament_payment_state(t, p) = 'due';
  end if;
  update public.tournament_players set team = null
  where tournament_id = t.id and (t.team_count = 1 or team > t.team_count) and team is not null;
  perform public.fill_tournament(t.id);
  perform public.log_action(auth.uid(), 'tournament', null, null, 'Saved tournament: ' || chosen_name);
  return t.id;
end;
$$;
comment on function public.coach_save_tournament(
  text,date,date,uuid,text,integer,date,date,boolean,integer,integer,integer,date,boolean,integer
) is 'Coach-only: add or edit a tournament, including how players enter and what the host charges per team.';
revoke all on function public.coach_save_tournament(
  text,date,date,uuid,text,integer,date,date,boolean,integer,integer,integer,date,boolean,integer
) from public, anon;
grant execute on function public.coach_save_tournament(
  text,date,date,uuid,text,integer,date,date,boolean,integer,integer,integer,date,boolean,integer
) to authenticated, service_role;

drop function public.tournament_calendar();
create function public.tournament_calendar()
returns table (
  id uuid,
  name text,
  starts_on date,
  ends_on date,
  pool_name text,
  price_cents integer,
  response_due_on date,
  payment_due_on date,
  is_big boolean,
  golden_gate_from date,
  field_cap integer,
  goalie_cap integer,
  team_count smallint,
  teams_published boolean,
  answers_open boolean,
  field_taken integer,
  goalie_taken integer,
  my_answer text,
  my_role text,
  my_status text,
  my_place integer,
  my_team smallint,
  refund_until date,
  my_payment text,
  my_payment_cents integer,
  my_pay_by date,
  my_cap text,
  individual_entry boolean,
  team_fee_cents integer,
  share_now_cents integer,
  share_full_cents integer
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.closed_at is null) then
    raise exception 'Sign in to view tournaments.';
  end if;
  return query
    select t.id, t.name, t.starts_on, t.ends_on, t.pool_name, t.price_cents,
      t.response_due_on, t.payment_due_on, t.is_big,
      case when t.is_big then date_trunc('week', t.starts_on::timestamp)::date end,
      t.field_cap, t.goalie_cap, t.team_count, t.teams_published_at is not null,
      public.tournament_answers_open(t), taken.field, taken.goalie,
      me.answer, me.role, me.status,
      case when me.status = 'waitlist' then (
        select count(*)::integer from public.tournament_players w
        where w.tournament_id = t.id and w.role = me.role and w.status = 'waitlist'
          and (w.said_in_at, w.user_id) <= (me.said_in_at, me.user_id)
      ) end,
      published.team,
      t.refund_until, public.tournament_payment_state(t, me),
      coalesce((select tp.amount_cents from public.tournament_payments tp
                where tp.tournament_id = t.id and tp.user_id = auth.uid() and tp.status in ('paid', 'dropped', 'refund')
                order by tp.status = 'paid' desc, greatest(tp.refund_owed_at, tp.left_at) desc limit 1), t.price_cents),
      case when me.status = 'spot' and (not t.individual_entry or published.team is not null)
        then public.tournament_pay_by(t, me.spot_at) end, me.cap,
      t.individual_entry, t.team_fee_cents,
      public.tournament_share(t, taken.field + taken.goalie), public.tournament_share(t, t.field_cap + t.goalie_cap)
    from public.tournaments t
    left join public.tournament_players me on me.tournament_id = t.id and me.user_id = auth.uid()
    cross join lateral (select public.tournament_published_team(t, me) as team) published
    cross join lateral (
      select count(*) filter (where p.role = 'field')::integer as field,
        count(*) filter (where p.role = 'goalie')::integer as goalie
      from public.tournament_players p where p.tournament_id = t.id and p.status = 'spot'
    ) taken
    where t.ends_on >= public.pacific_today()
    order by t.starts_on, t.ends_on, t.name, t.id;
end;
$$;
comment on function public.tournament_calendar() is
  'Upcoming tournaments, the caller''s answer, spot, payment, cap and published team, each tournament''s entry method, '
  'and the estimated share of a cost per team, now and with a full roster.';
revoke all on function public.tournament_calendar() from public, anon;
grant execute on function public.tournament_calendar() to authenticated, service_role;
