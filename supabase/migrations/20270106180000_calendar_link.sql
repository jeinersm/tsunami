-- A private calendar link for each player. They add it to their phone's or computer's calendar once, and the calendar
-- asks the `calendar` Edge Function for their booked practices from then on, so changes and cancellations follow.
--
-- A calendar app can't sign in, so the link itself is the key: 244 random bits, which its owner can replace or turn
-- off. It shows only what its owner booked: never other people, payments or notes.
create table public.calendar_links (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  token text not null unique constraint calendar_links_token_check check (token ~ '^[0-9a-f]{64}$'),
  neutral boolean not null default false,
  created_at timestamptz not null default now()
);
comment on table public.calendar_links is
  'Each player''s private calendar link. Read it only through my_calendar_link() and, for the link, calendar_feed().';
comment on column public.calendar_links.neutral is
  'Whether entries are titled Pool and leave out the team''s name and the app''s address.';
alter table public.calendar_links enable row level security;
revoke all on table public.calendar_links from public, anon, authenticated;

create function public.my_calendar_link() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('token', l.token, 'neutral', l.neutral)
  from public.calendar_links l where l.user_id = auth.uid()
$$;
revoke all on function public.my_calendar_link() from public, anon;
grant execute on function public.my_calendar_link() to authenticated;

-- Makes the first link, or a new one in place of the old one, which stops working at once.
create function public.make_my_calendar_link(p_neutral boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare key text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  insert into public.calendar_links (user_id, token, neutral) values (auth.uid(), key, coalesce(p_neutral, false))
    on conflict (user_id) do update set token = excluded.token, neutral = excluded.neutral, created_at = now();
  return public.my_calendar_link();
end;
$$;
revoke all on function public.make_my_calendar_link(boolean) from public, anon;
grant execute on function public.make_my_calendar_link(boolean) to authenticated;

create function public.set_my_calendar_link_neutral(p_on boolean) returns void
language sql security definer set search_path = '' as $$
  update public.calendar_links set neutral = coalesce(p_on, false) where user_id = auth.uid()
$$;
revoke all on function public.set_my_calendar_link_neutral(boolean) from public, anon;
grant execute on function public.set_my_calendar_link_neutral(boolean) to authenticated;

create function public.remove_my_calendar_link() returns void
language sql security definer set search_path = '' as $$
  delete from public.calendar_links where user_id = auth.uid()
$$;
revoke all on function public.remove_my_calendar_link() from public, anon;
grant execute on function public.remove_my_calendar_link() to authenticated;

-- For the calendar Edge Function alone. Null when no link has this key. A canceled spot or practice is left out, which
-- is how it leaves the player's calendar. Practices stay for a year after they happen.
create function public.calendar_feed(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('neutral', l.neutral, 'practices', coalesce((
    select jsonb_agg(jsonb_build_object('signup_id', s.id, 'practice_id', p.id, 'role', s.role, 'kind', p.kind,
        'name', p.name, 'title', p.title, 'address', p.address, 'starts_at', p.starts_at, 'ends_at', p.ends_at,
        'has_goalies', p.goalie_cap <> 0, 'changed_at', coalesce(p.updated_at, p.created_at))
      order by p.starts_at, p.id)
    from public.signups s join public.practices p on p.id = s.practice_id
    where s.user_id = l.user_id and s.status = 'confirmed' and not p.cancelled
      and p.starts_at > now() - interval '1 year'), '[]'::jsonb))
  from public.calendar_links l where l.token = p_token
$$;
revoke all on function public.calendar_feed(text) from public, anon, authenticated;
grant execute on function public.calendar_feed(text) to service_role;

-- Closing an account ends its link.
create function public.forget_closed_calendar_link() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.calendar_links where user_id = new.id;
  return new;
end;
$$;
revoke all on function public.forget_closed_calendar_link() from public, anon, authenticated;
create trigger forget_closed_calendar_link after update of closed_at on public.profiles
  for each row when (new.closed_at is not null) execute function public.forget_closed_calendar_link();

-- A person's download of their data says they have a link and since when. The link itself is on their Account page.
do $do$
declare
  source text := pg_get_functiondef('public.my_data()'::regprocedure);
  part constant text := $sql$    'club_records', public.my_club_records(),$sql$;
begin
  if strpos(source, part) = 0 then raise exception 'The club records in the data export were not found.'; end if;
  execute replace(source, part, part || $sql$
    'calendar_link', (select jsonb_build_object('made_at', l.created_at, 'titled_pool', l.neutral)
      from public.calendar_links l where l.user_id = me),$sql$);
end;
$do$;
