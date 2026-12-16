-- 029: what's coming up, for people who aren't signed in.
--
-- Someone thinking of trying the team (or a player who hasn't signed in yet) sees the next few weeks: when, where,
-- the drop-in price, how many spots are taken and when signups open. Never who: no names, no user ids, no coach notes.
-- Sessions only some people can join (invite-only or tier-only events) are left out.
--
-- Signed-out visitors still can't read practices or signups directly (row-level security); this function is the
-- only thing they can call, and it returns counts only.

create or replace function public.public_schedule(p_days int default 28)
returns table (
  id uuid, kind text, name text, title text, address text,
  starts_at timestamptz, ends_at timestamptz, opens_at timestamptz, fee_cents int,
  field_cap int, goalie_cap int, field_taken int, goalie_taken int, waiting int, cancelled boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.kind, p.name, p.title, p.address, p.starts_at, p.ends_at, p.opens_at, p.fee_cents,
         p.field_cap, p.goalie_cap,
         (select count(*) from public.signups s where s.practice_id = p.id and s.role = 'field' and s.status in ('pending', 'confirmed'))::int,
         (select count(*) from public.signups s where s.practice_id = p.id and s.role = 'goalie' and s.status in ('pending', 'confirmed'))::int,
         (select count(*) from public.signups s where s.practice_id = p.id and s.status = 'waitlist')::int,
         p.cancelled
  from public.practices p
  where p.ends_at > now()
    and p.starts_at < now() + make_interval(days => least(greatest(coalesce(p_days, 28), 1), 90))
    and coalesce(p.eligibility, 'everyone') = 'everyone'
  order by p.starts_at, p.id;
$$;

revoke all on function public.public_schedule(int) from public;
grant execute on function public.public_schedule(int) to anon, authenticated;
