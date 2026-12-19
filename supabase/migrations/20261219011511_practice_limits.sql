-- Two rules the bulk schedule editor already checked, moved onto the table so every way of changing a practice obeys
-- them: the one-practice editor, reopening, the SQL editor and whatever comes later.
--   1. A spot limit can't be lowered below the spots booked or held. Without this, a player holding a spot could still
--      pay for it after the limit dropped, and the practice ended up over its limit.
--   2. One pool has one practice per start time. Events, bootcamps, Olympic Club and cancelled practices don't count.

create function public.practice_limits() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- An update holds the practice's row lock before this runs, and signing up takes the same lock first. So a signup in
  -- progress finishes before the count, and the next one sees the new limit. Only lowering is refused: a practice that
  -- is already overfull can still be edited or raised.
  if tg_op = 'UPDATE' then
    if new.field_cap < old.field_cap and new.field_cap < public.spots_taken(new.id, 'field') then
      raise exception 'Field limit is below the number of booked or held spots.';
    end if;
    if new.goalie_cap < old.goalie_cap and new.goalie_cap < public.spots_taken(new.id, 'goalie') then
      raise exception 'Goalie limit is below the number of booked or held spots.';
    end if;
  end if;

  -- The unique index below is what guarantees this one; checking here first gives the admin a sentence they can use.
  if new.kind = 'practice' and not new.cancelled
     and (new.title, new.starts_at, new.kind, new.cancelled) is distinct from (old.title, old.starts_at, old.kind, old.cancelled)
     and exists (select 1 from public.practices other
                 where other.kind = 'practice' and not other.cancelled
                   and other.title = new.title and other.starts_at = new.starts_at and other.id <> new.id) then
    raise exception 'A practice at this pool already starts at that time.';
  end if;
  return new;
end;
$$;
revoke execute on function public.practice_limits() from public, anon, authenticated;

-- Runs after practices_defaults (triggers run in name order), which may still adjust the row.
create trigger practices_limits before insert or update of title, starts_at, kind, cancelled, field_cap, goalie_cap
  on public.practices for each row execute function public.practice_limits();

create unique index practices_one_per_slot on public.practices (title, starts_at) where kind = 'practice' and not cancelled;
