-- A player whose payment was held for publication gets a fresh deadline when individual entry is turned off.
alter table public.tournament_players add column payment_hold_released_at timestamptz;
comment on column public.tournament_players.payment_hold_released_at is
  'When the coach opened payment by turning off individual entry. A newer spot uses its own start date.';

create function public.tournament_player_pay_by(t public.tournaments, p public.tournament_players) returns date
language sql stable set search_path = '' as $$
  select public.tournament_pay_by(t, greatest(p.spot_at, p.payment_hold_released_at)) where p.spot_at is not null
$$;
revoke all on function public.tournament_player_pay_by(public.tournaments, public.tournament_players)
from public, anon, authenticated;

-- Keep each function's current signature and body, including the team-cost calendar fields from the earlier migration.
-- Only swap the deadline call so the calendar, roster, emails and scheduler share the same player-specific date.
do $$
declare
  caller record;
  current_definition text;
  old_call text;
  new_call text;
begin
  for caller in select * from (values
    ('public.tournament_calendar()', 't', 'me'),
    ('public.tournament_rosters()', 't', 'p'),
    ('public.tournament_payment_state(public.tournaments,public.tournament_players)', 't', 'p'),
    ('public.tournament_pay_line(uuid,uuid)', 't', 'p'),
    ('public.run_tournament_payments()', 't', 'p'),
    ('public.coach_publish_tournament_teams(uuid,boolean)', 't', 'p'),
    ('public.coach_publish_tournament_teams(uuid,boolean)', 'published', 'p')
  ) as callers(signature, tournament_row, player_row)
  loop
    current_definition := pg_get_functiondef(caller.signature::regprocedure);
    old_call := format('public.tournament_pay_by(%s, %s.spot_at)', caller.tournament_row, caller.player_row);
    new_call := format('public.tournament_player_pay_by(%s, %s)', caller.tournament_row, caller.player_row);
    if strpos(current_definition, old_call) = 0 then
      raise exception 'Expected deadline call % in %.', old_call, caller.signature;
    end if;
    execute replace(current_definition, old_call, new_call);
  end loop;
end;
$$;

create function public.release_tournament_payment_hold() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  opened_at timestamptz := clock_timestamp();
  recipient uuid;
begin
  -- Preserve the publication-based deadline for players whose team was already published.
  if old.teams_published_at is not null then
    update public.tournament_players p
    set payment_hold_released_at = greatest(p.payment_hold_released_at, old.teams_published_at)
    where p.tournament_id = new.id and p.status = 'spot'
      and public.tournament_published_team(old, p) is not null;
  end if;
  if not coalesce(public.tournament_payable(new), false) then return null; end if;
  for recipient in
    update public.tournament_players p set payment_hold_released_at = opened_at,
      pay_reminded_at = null, pay_late_told_at = null
    where p.tournament_id = new.id and p.status = 'spot' and public.tournament_published_team(old, p) is null
      and not exists (select 1 from public.tournament_payments tp
                      where tp.tournament_id = p.tournament_id and tp.user_id = p.user_id and tp.status = 'paid')
    returning p.user_id
  loop
    -- The save already sends payment requests when the price or dates first make a tournament payable.
    if public.tournament_payable(old) then
      perform public.queue_email(recipient, 'tournament', 'Pay for ' || new.name,
        'You can now pay for ' || new.name || '.' || chr(10) || chr(10)
          || public.tournament_pay_line(new.id, recipient));
    end if;
  end loop;
  return null;
end;
$$;
revoke all on function public.release_tournament_payment_hold() from public, anon, authenticated;

create trigger tournaments_release_payment_hold
  after update of individual_entry on public.tournaments for each row
  when (old.individual_entry and not new.individual_entry)
  execute function public.release_tournament_payment_hold();
