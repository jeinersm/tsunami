-- Phase 8 T1/T2: a member calendar and Golden Gate dates calculated in the club's Pacific time zone.
create table public.tournaments (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 120),
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),
  pool_name text check (length(pool_name) between 1 and 120),
  price_cents integer check (price_cents >= 0),
  response_due_on date,
  payment_due_on date,
  is_big boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null
);
comment on table public.tournaments is 'Calendar for club tournaments, separate from practices and events.';
create index tournaments_calendar_idx on public.tournaments (ends_on, starts_on);
alter table public.tournaments enable row level security;
revoke all on public.tournaments from anon, authenticated;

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
  golden_gate_from date
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.closed_at is null) then
    raise exception 'Sign in to view tournaments.';
  end if;
  return query
    select t.id, t.name, t.starts_on, t.ends_on, t.pool_name, t.price_cents,
      t.response_due_on, t.payment_due_on, t.is_big,
      case when t.is_big then date_trunc('week', t.starts_on::timestamp)::date end
    from public.tournaments t
    where t.ends_on >= (now() at time zone 'America/Los_Angeles')::date
    order by t.starts_on, t.ends_on, t.name, t.id;
end;
$$;
comment on function public.tournament_calendar() is
  'Upcoming tournaments for signed-in players, with the Monday of each flagged tournament week.';

create function public.coach_save_tournament(
  p_name text,
  p_starts_on date,
  p_ends_on date,
  p_id uuid default null,
  p_pool_name text default null,
  p_price_cents integer default null,
  p_response_due_on date default null,
  p_payment_due_on date default null,
  p_is_big boolean default false
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  chosen_name text := nullif(btrim(p_name), '');
  chosen_pool text := nullif(btrim(p_pool_name), '');
  tournament_id uuid;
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

  if p_id is null then
    insert into public.tournaments (
      name, starts_on, ends_on, pool_name, price_cents, response_due_on, payment_due_on, is_big, created_by
    ) values (
      chosen_name, p_starts_on, p_ends_on, chosen_pool, p_price_cents,
      p_response_due_on, p_payment_due_on, coalesce(p_is_big, false), auth.uid()
    ) returning id into tournament_id;
  else
    update public.tournaments t set
      name = chosen_name,
      starts_on = p_starts_on,
      ends_on = p_ends_on,
      pool_name = chosen_pool,
      price_cents = p_price_cents,
      response_due_on = p_response_due_on,
      payment_due_on = p_payment_due_on,
      is_big = coalesce(p_is_big, false)
    where t.id = p_id returning t.id into tournament_id;
    if tournament_id is null then raise exception 'Tournament not found.'; end if;
  end if;
  perform public.log_action(auth.uid(), 'tournament', null, null, 'Saved tournament: ' || chosen_name);
  return tournament_id;
end;
$$;
comment on function public.coach_save_tournament(text,date,date,uuid,text,integer,date,date,boolean) is
  'Coach-only: add a tournament with its name and dates, or edit its calendar information.';

revoke execute on function public.tournament_calendar(),
  public.coach_save_tournament(text,date,date,uuid,text,integer,date,date,boolean) from public, anon;
grant execute on function public.tournament_calendar(),
  public.coach_save_tournament(text,date,date,uuid,text,integer,date,date,boolean) to authenticated;
