-- After a practice, the visitor's link can turn into a thank-you that invites their team to an upcoming tournament. It
-- works for 30 days after the practice, when the letter is deleted.
alter table public.visitor_letters
  add column thanked_at timestamptz,
  add column thanks_note text not null default ''
    constraint visitor_letters_thanks_note_check check (char_length(thanks_note) <= 300),
  add column tournament_id uuid references public.tournaments(id) on delete set null;
create index visitor_letters_tournament_id_idx on public.visitor_letters (tournament_id);

create function public.staff_thank_visitors(p_practice uuid, p_note text, p_tournament uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare p public.practices; letter uuid; says text := btrim(coalesce(p_note, ''));
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  if char_length(says) > 300 then raise exception 'Use up to 300 characters for the note.'; end if;
  select * into p from public.practices where id = p_practice;
  if not found or p.cancelled or p.kind = 'event' then raise exception 'Choose a practice.'; end if;
  if p.ends_at > now() then raise exception 'Thank them after the practice.'; end if;
  if p.ends_at < now() - interval '30 days' then
    raise exception 'This practice was more than 30 days ago, so the link would not work.';
  end if;
  if p_tournament is not null and not exists (select 1 from public.tournaments t
      where t.id = p_tournament and t.ends_on >= (now() at time zone 'America/Los_Angeles')::date) then
    raise exception 'Choose an upcoming tournament.';
  end if;
  -- Every letter for this practice, so the links visitors already have say thank you too.
  update public.visitor_letters set thanked_at = now(), thanks_note = says, tournament_id = p_tournament
    where practice_id = p.id;
  select l.id into letter from public.visitor_letters l where l.practice_id = p.id
    order by l.created_at desc, l.id limit 1;
  if letter is null then
    insert into public.visitor_letters (practice_id, greeter, created_by, thanked_at, thanks_note, tournament_id)
      values (p.id, coalesce(nullif(left(public.person_name(auth.uid()), 80), ''), 'SF Tsunami'), auth.uid(),
        now(), says, p_tournament) returning id into letter;
  end if;
  return letter;
end;
$$;
revoke all on function public.staff_thank_visitors(uuid, text, uuid) from public, anon;
grant execute on function public.staff_thank_visitors(uuid, text, uuid) to authenticated;

create or replace function public.visitor_letter(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('practice_id', p.id, 'title', p.title, 'address', p.address, 'starts_at', p.starts_at,
    'ends_at', p.ends_at, 'fee_cents', p.fee_cents, 'cancelled', p.cancelled, 'greeter', l.greeter, 'note', l.note,
    'thanks', case when l.thanked_at is not null then jsonb_build_object('note', l.thanks_note, 'tournament',
      (select jsonb_build_object('name', t.name, 'starts_on', t.starts_on, 'ends_on', t.ends_on,
         'pool_name', t.pool_name) from public.tournaments t where t.id = l.tournament_id)) end)
  from public.visitor_letters l join public.practices p on p.id = l.practice_id
  where l.id = p_id
    and p.ends_at > now() - case when l.thanked_at is null then interval '1 day' else interval '30 days' end
$$;
