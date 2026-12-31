-- The day before someone's first practice, an email says where to go, who to look for and what the first ten minutes
-- are like. Someone who books later than that gets it within five minutes, unless practice starts within the hour.
alter table public.signups add column first_message_at timestamptz;
comment on column public.signups.first_message_at is
  'When the email about someone''s first practice was written. Empty: not a first practice, or not sent yet.';

create function public.queue_first_practice_messages() returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0; url text; br constant text := chr(10) || chr(10);
begin
  select st.site_url into url from public.settings st where st.id = 1;
  for r in
    select s.id, s.user_id, p.id as practice, p.title, p.address, p.starts_at, btrim(f.first_name) as first_name,
      d.lead_name, d.deck_notes
    from public.practices p
    join public.signups s on s.practice_id = p.id and s.status = 'confirmed' and s.first_message_at is null
    join public.profiles f on f.id = s.user_id and f.closed_at is null
    cross join lateral public.practice_deck_info(array[p.id]) d
    where p.kind = 'practice' and not p.cancelled
      and p.starts_at > now() + interval '1 hour' and p.starts_at <= now() + interval '24 hours'
      and coalesce(public.dropin_exempt(s.user_id), '') not in ('staff', 'lifted')
      and not exists (select 1 from public.memberships m where m.user_id = s.user_id and m.source = 'teamup')
      and public.first_practice_at(s.user_id) is null
      -- One message a player, about the first practice they have booked.
      and not exists (select 1 from public.signups o join public.practices e on e.id = o.practice_id
        where o.user_id = s.user_id and o.status = 'confirmed' and e.kind = 'practice' and not e.cancelled
          and e.ends_at > now() and (e.starts_at, e.id) < (p.starts_at, p.id))
      and not exists (select 1 from public.signups o join public.practices e on e.id = o.practice_id
        where o.user_id = s.user_id and o.status = 'confirmed' and o.first_message_at is not null
          and not e.cancelled and e.ends_at > now())
    order by p.starts_at, s.id
    for update of s skip locked
  loop
    update public.signups set first_message_at = now() where id = r.id;
    perform public.queue_email(r.user_id, 'first_practice',
      'Your first practice: ' || public.session_label(r.practice),
      'Hi' || coalesce(' ' || nullif(r.first_name, ''), '') || ',' || br
      || 'We''re looking forward to meeting you at your first practice with SF Tsunami.' || br
      || 'Where to go: ' || r.title || coalesce(', ' || nullif(btrim(r.address), ''), '') || '. Be in the lobby by '
      || to_char(r.starts_at at time zone 'America/Los_Angeles', 'FMHH12:MI AM "on" FMDay') || '.'
      || coalesce(' ' || r.deck_notes, '') || br
      || 'Who to look for: ' || coalesce(r.lead_name || ' is leading practice.', 'Look for the coach.')
      || ' Tell them it''s your first time.' || br
      || 'The first ten minutes: Change in the locker room you''re comfortable in. Before we get in, we share our '
      || 'names and pronouns. Sharing yours is up to you. Then we warm up with a short swim.' || br
      || 'What to bring: a snug swimsuit, goggles, a towel and water. We have caps and balls.' || br
      || 'You don''t need to know any plays. If you''d like to read ahead, see the new player guide: ' || url
      || '/#new-player' || br
      || 'Can''t make it? Cancel your spot here: ' || url || '/#practice-' || r.practice, r.practice);
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.queue_first_practice_messages() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('first-practice-messages', '*/5 * * * *', 'select public.queue_first_practice_messages()');
  end if;
end;
$$;
