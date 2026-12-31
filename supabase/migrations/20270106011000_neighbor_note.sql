-- A good-neighbor note on a practice (James, Dec 30 2026): one line for the people playing in it, about sharing the
-- pool, such as tightening the lane lines after. Admins write it on the practice's form, and players with a spot see it
-- on the card. A pool's own notes (venues.deck_notes) stay the place for what is true at every practice there.

alter table public.practices add column neighbor_note text not null default ''
  constraint practices_neighbor_note_check check (neighbor_note = btrim(neighbor_note)
    and char_length(neighbor_note) <= 160 and neighbor_note !~ '[\r\n]');
comment on column public.practices.neighbor_note is
  'One line about sharing the pool, shown to players with a spot. Empty: none.';

-- The activity log lists the columns it follows (activity_trigger); this one is logged here.
create function public.log_neighbor_note() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then
    perform public.log_action(auth.uid(), 'practice_edited', null, new.id,
      case when new.neighbor_note = '' then 'Removed' else 'Set' end || ' the good-neighbor note for '
      || public.session_label(new.id));
  end if;
  return null;
end;
$$;
revoke execute on function public.log_neighbor_note() from public, anon, authenticated;
create trigger practices_neighbor_note after update of neighbor_note on public.practices for each row
  when (old.neighbor_note is distinct from new.neighbor_note) execute function public.log_neighbor_note();
