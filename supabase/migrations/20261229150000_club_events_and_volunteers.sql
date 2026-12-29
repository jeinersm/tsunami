-- Club events, volunteer shifts and money outside Stripe (Wave 6, PR 21). Three feature switches, all off to begin
-- with: club_events (events, RSVPs and shifts), volunteer_ledger (who has volunteered, and when) and off_stripe_ledger
-- (Zeffy, Venmo, cash and check totals for the Treasurer). Tickets are still sold where they are now: an event can link
-- there, and the app takes no money for it.
create or replace function public.feature_defaults() returns jsonb
language sql immutable set search_path = '' as $$
  select '{"tiers": false, "incident_reporting": true, "financial_aid_signpost": true,
    "new_player_dropin_cap": false, "voting_standing": true, "compliance_tracker": true, "club_notices": false,
    "attrition_radar": true, "referee_program": false, "practice_plans": true, "club_events": false,
    "volunteer_ledger": false, "off_stripe_ledger": false}'::jsonb
$$;

create function public.require_feature(p_key text, p_name text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.feature_enabled(p_key) then
    raise exception '% are off. An admin can turn them on in Coach tools, Setup, Features.', p_name;
  end if;
end;
$$;
revoke all on function public.require_feature(text, text) from public, anon, authenticated;

create table public.club_events (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('social', 'fundraiser', 'volunteer', 'meeting')),
  title text not null check (char_length(title) between 1 and 120),
  place text not null default '' check (char_length(place) <= 200),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  details text not null default '' check (char_length(details) <= 1000),
  link_url text check (link_url ~ '^https://[A-Za-z0-9.-]+' and char_length(link_url) <= 400),
  guests_ok boolean not null default true,
  cancelled_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint club_events_times check (ends_at > starts_at)
);
create index club_events_starts_at_idx on public.club_events (starts_at);
create index club_events_created_by_idx on public.club_events (created_by);
create table public.event_rsvps (
  event_id uuid not null references public.club_events(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  guests int not null default 0 check (guests in (0, 1)),
  created_at timestamptz not null default now(),
  primary key (event_id, user_id)
);
create index event_rsvps_user_id_idx on public.event_rsvps (user_id);
create table public.event_shifts (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.club_events(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  slots int not null check (slots between 1 and 100),
  sort int not null default 0
);
create index event_shifts_event_id_idx on public.event_shifts (event_id);
create table public.event_shift_people (
  shift_id uuid not null references public.event_shifts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (shift_id, user_id)
);
create index event_shift_people_user_id_idx on public.event_shift_people (user_id);
create table public.volunteer_shifts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  done_on date not null,
  what text not null check (char_length(what) between 1 and 200),
  shift_id uuid references public.event_shifts(id) on delete set null,
  added_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint volunteer_shifts_once unique (shift_id, user_id)
);
comment on table public.volunteer_shifts is 'Volunteer shifts a member has finished.';
create index volunteer_shifts_user_id_idx on public.volunteer_shifts (user_id);
create index volunteer_shifts_added_by_idx on public.volunteer_shifts (added_by);
create table public.off_stripe_entries (
  id uuid primary key default gen_random_uuid(),
  on_date date not null,
  source text not null check (source in ('zeffy', 'venmo', 'cash', 'check')),
  category text not null check (category in ('fundraising', 'swag', 'wtw_external', 'scholarship_payout', 'expense')),
  amount_cents int not null check (amount_cents between 1 and 100000000),
  note text not null default '' check (char_length(note) <= 200),
  added_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
comment on table public.off_stripe_entries is
  'Club money outside Stripe. Scholarship payouts and expenses go out; the other categories come in.';
create index off_stripe_entries_on_date_idx on public.off_stripe_entries (on_date);
create index off_stripe_entries_added_by_idx on public.off_stripe_entries (added_by);
do $$
declare t text;
begin
  foreach t in array array['club_events', 'event_rsvps', 'event_shifts', 'event_shift_people', 'volunteer_shifts',
                           'off_stripe_entries'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- When the certificate that lets someone pour at a festival's alcohol booth runs out.
alter table public.profiles add column abc_cert_expires date;

-- Upcoming events for everyone, and the last 90 days for coaches, who record who worked each shift. Players see who is
-- going as they do on a practice roster: first name and last initial.
create function public.club_events_feed() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); staff boolean := public.is_staff();
begin
  if me is null then raise exception 'Sign in to see club events.'; end if;
  perform public.require_feature('club_events', 'Club events');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', e.id, 'kind', e.kind, 'title', e.title, 'place', e.place, 'starts_at', e.starts_at, 'ends_at', e.ends_at,
      'details', e.details, 'link_url', e.link_url, 'guests_ok', e.guests_ok,
      'cancelled', e.cancelled_at is not null,
      'my_guests', (select r.guests from public.event_rsvps r where r.event_id = e.id and r.user_id = me),
      'count', (select coalesce(sum(1 + r.guests), 0) from public.event_rsvps r where r.event_id = e.id),
      'going', coalesce((
        select jsonb_agg(btrim(p.first_name || case when p.last_name <> '' then ' ' || left(p.last_name, 1) || '.'
            else '' end) || case when r.guests > 0 then ' +1' else '' end order by r.created_at, r.user_id)
        from public.event_rsvps r join public.profiles p on p.id = r.user_id where r.event_id = e.id), '[]'::jsonb),
      'shifts', coalesce((
        select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'slots', s.slots,
          'taken', (select count(*) from public.event_shift_people w where w.shift_id = s.id),
          'mine', exists (select 1 from public.event_shift_people w where w.shift_id = s.id and w.user_id = me),
          'people', case when staff then coalesce((
            select jsonb_agg(jsonb_build_object('user_id', w.user_id, 'name', public.person_name(w.user_id),
              'logged', (select v.id from public.volunteer_shifts v
                         where v.shift_id = s.id and v.user_id = w.user_id)) order by w.created_at, w.user_id)
            from public.event_shift_people w where w.shift_id = s.id), '[]'::jsonb) end) order by s.sort, s.id)
        from public.event_shifts s where s.event_id = e.id), '[]'::jsonb)) order by e.starts_at, e.id)
    from public.club_events e
    where e.ends_at > now() - case when staff then interval '90 days' else interval '0' end), '[]'::jsonb);
end;
$$;
revoke all on function public.club_events_feed() from public, anon;
grant execute on function public.club_events_feed() to authenticated;

create function public.answer_club_event(p_event uuid, p_going boolean, p_guests int default 0) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); e public.club_events;
begin
  if not exists (select 1 from public.profiles where id = me and closed_at is null) then
    raise exception 'Sign in to answer.';
  end if;
  perform public.require_feature('club_events', 'Club events');
  select * into e from public.club_events where id = p_event for share;
  if not found then raise exception 'That event is gone. Reload the page.'; end if;
  if e.ends_at <= now() then raise exception 'That event is over.'; end if;
  if not coalesce(p_going, false) then
    delete from public.event_rsvps where event_id = e.id and user_id = me;
    delete from public.event_shift_people w using public.event_shifts s
      where w.shift_id = s.id and s.event_id = e.id and w.user_id = me;
    return;
  end if;
  if e.cancelled_at is not null then raise exception 'That event is cancelled.'; end if;
  if coalesce(p_guests, 0) not in (0, 1) then raise exception 'You can bring one guest.'; end if;
  if p_guests = 1 and not e.guests_ok then raise exception 'This event is for members only.'; end if;
  insert into public.event_rsvps (event_id, user_id, guests) values (e.id, me, coalesce(p_guests, 0))
    on conflict (event_id, user_id) do update set guests = excluded.guests;
end;
$$;
revoke all on function public.answer_club_event(uuid, boolean, int) from public, anon;
grant execute on function public.answer_club_event(uuid, boolean, int) to authenticated;

-- Taking a shift also says you're going.
create function public.take_event_shift(p_shift uuid, p_take boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); s public.event_shifts; e public.club_events;
begin
  if not exists (select 1 from public.profiles where id = me and closed_at is null) then
    raise exception 'Sign in to take a shift.';
  end if;
  perform public.require_feature('club_events', 'Club events');
  select * into s from public.event_shifts where id = p_shift for update;   -- one at a time for the last place
  if not found then raise exception 'That shift is gone. Reload the page.'; end if;
  select * into e from public.club_events where id = s.event_id;
  if e.ends_at <= now() then raise exception 'That event is over.'; end if;
  if not coalesce(p_take, false) then
    delete from public.event_shift_people where shift_id = s.id and user_id = me;
    return;
  end if;
  if e.cancelled_at is not null then raise exception 'That event is cancelled.'; end if;
  if exists (select 1 from public.event_shift_people where shift_id = s.id and user_id = me) then return; end if;
  if (select count(*) from public.event_shift_people where shift_id = s.id) >= s.slots then
    raise exception 'That shift is full.';
  end if;
  insert into public.event_shift_people (shift_id, user_id) values (s.id, me);
  insert into public.event_rsvps (event_id, user_id) values (e.id, me) on conflict do nothing;
end;
$$;
revoke all on function public.take_event_shift(uuid, boolean) from public, anon;
grant execute on function public.take_event_shift(uuid, boolean) to authenticated;

-- p_shifts: [{"id": ..., "title": ..., "slots": ...}] in order. A shift left out is removed if nobody has taken it.
create function public.coach_save_club_event(p_id uuid, p_kind text, p_title text, p_place text, p_starts timestamptz,
  p_ends timestamptz, p_details text, p_link text, p_guests_ok boolean, p_shifts jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; name text := btrim(coalesce(p_title, '')); link text := nullif(btrim(coalesce(p_link, '')), '');
  x record; busy text; kept uuid[] := '{}';
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  perform public.require_feature('club_events', 'Club events');
  if p_kind is null or p_kind not in ('social', 'fundraiser', 'volunteer', 'meeting') then
    raise exception 'Pick what kind of event it is.';
  end if;
  if char_length(name) not between 1 and 120 then raise exception 'Enter a name (120 characters or fewer).'; end if;
  if p_starts is null or p_ends is null or p_ends <= p_starts then
    raise exception 'Set a date, and a start before the end.';
  end if;
  if char_length(btrim(coalesce(p_place, ''))) > 200 then raise exception 'Keep the place to 200 characters.'; end if;
  if char_length(btrim(coalesce(p_details, ''))) > 1000 then
    raise exception 'Keep the details to 1,000 characters.';
  end if;
  if link is not null and (link !~ '^https://[A-Za-z0-9.-]+' or char_length(link) > 400) then
    raise exception 'Enter a valid https:// link.';
  end if;
  if p_id is null then
    insert into public.club_events (kind, title, place, starts_at, ends_at, details, link_url, guests_ok, created_by)
      values (p_kind, name, btrim(coalesce(p_place, '')), p_starts, p_ends, btrim(coalesce(p_details, '')), link,
        coalesce(p_guests_ok, true), auth.uid()) returning id into v_id;
  else
    update public.club_events set kind = p_kind, title = name, place = btrim(coalesce(p_place, '')),
      starts_at = p_starts, ends_at = p_ends, details = btrim(coalesce(p_details, '')), link_url = link,
      guests_ok = coalesce(p_guests_ok, true)
      where id = p_id returning id into v_id;
    if v_id is null then raise exception 'That event is gone. Reload the page.'; end if;
    if not coalesce(p_guests_ok, true) then update public.event_rsvps set guests = 0 where event_id = v_id; end if;
  end if;

  perform 1 from public.event_shifts where event_id = v_id order by id for update;
  for x in select nullif(j.value ->> 'id', '')::uuid as id, btrim(coalesce(j.value ->> 'title', '')) as title,
             case when j.value ->> 'slots' ~ '^\d{1,3}$' then (j.value ->> 'slots')::int end as slots,
             j.ordinality::int as sort
           from jsonb_array_elements(coalesce(p_shifts, '[]'::jsonb)) with ordinality j loop
    if char_length(x.title) not between 1 and 120 or x.slots is null or x.slots not between 1 and 100 then
      raise exception 'Give each shift a name and between 1 and 100 places.';
    end if;
    if x.id is null then
      insert into public.event_shifts (event_id, title, slots, sort) values (v_id, x.title, x.slots, x.sort)
        returning id into x.id;
    else
      if x.slots < (select count(*) from public.event_shift_people w where w.shift_id = x.id) then
        raise exception 'More people have already taken "%" than that leaves room for.', x.title;
      end if;
      update public.event_shifts set title = x.title, slots = x.slots, sort = x.sort
        where id = x.id and event_id = v_id;
    end if;
    kept := kept || x.id;
  end loop;
  select s.title into busy from public.event_shifts s where s.event_id = v_id and s.id <> all (kept)
    and exists (select 1 from public.event_shift_people w where w.shift_id = s.id) limit 1;
  if busy is not null then raise exception 'Someone has taken "%", so it can''t be removed.', busy; end if;
  delete from public.event_shifts s where s.event_id = v_id and s.id <> all (kept);
  perform public.log_action(auth.uid(), 'club_event', null, null,
    case when p_id is null then 'Added the event ' else 'Edited the event ' end || name);
  return v_id;
end;
$$;
revoke all on function public.coach_save_club_event(uuid, text, text, text, timestamptz, timestamptz, text, text,
  boolean, jsonb) from public, anon;
grant execute on function public.coach_save_club_event(uuid, text, text, text, timestamptz, timestamptz, text, text,
  boolean, jsonb) to authenticated;

-- A cancelled event stays on the list, marked, until its date passes. Everyone going gets a phone alert if theirs
-- are on.
create function public.coach_cancel_club_event(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.club_events;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  perform public.require_feature('club_events', 'Club events');
  update public.club_events set cancelled_at = now() where id = p_id and cancelled_at is null returning * into e;
  if not found then return; end if;
  if e.starts_at > now() then
    perform public.queue_push(r.user_id, 'club_event', 'Cancelled: ' || e.title,
      to_char(e.starts_at at time zone 'America/Los_Angeles', 'FMDay, FMMonth FMDD') || ' is cancelled.', '/#events')
      from public.event_rsvps r where r.event_id = e.id;
  end if;
  perform public.log_action(auth.uid(), 'club_event', null, null, 'Cancelled the event ' || e.title);
end;
$$;
revoke all on function public.coach_cancel_club_event(uuid) from public, anon;
grant execute on function public.coach_cancel_club_event(uuid) to authenticated;

-- A finished shift, from an event or added on its own. Recording the same shift twice changes nothing.
create function public.coach_log_volunteer(p_user uuid, p_on date, p_what text, p_shift uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare what text := btrim(coalesce(p_what, '')); day date := p_on; e public.club_events;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  perform public.require_feature('volunteer_ledger', 'Volunteer shifts');
  if not exists (select 1 from public.profiles where id = p_user and closed_at is null) then
    raise exception 'Pick a member.';
  end if;
  if p_shift is not null then
    select c.* into e from public.event_shifts s join public.club_events c on c.id = s.event_id where s.id = p_shift;
    if not found then raise exception 'That shift is gone. Reload the page.'; end if;
    if e.starts_at > now() then raise exception 'Record a shift once the event has started.'; end if;
    day := (e.starts_at at time zone 'America/Los_Angeles')::date;
    what := left(e.title || ': ' || (select s.title from public.event_shifts s where s.id = p_shift), 200);
  end if;
  if day is null or day > (now() at time zone 'America/Los_Angeles')::date then
    raise exception 'Enter the day they volunteered.';
  end if;
  if char_length(what) not between 1 and 200 then
    raise exception 'Say what they did (200 characters or fewer).';
  end if;
  insert into public.volunteer_shifts (user_id, done_on, what, shift_id, added_by)
    values (p_user, day, what, p_shift, auth.uid()) on conflict on constraint volunteer_shifts_once do nothing;
  perform public.log_action(auth.uid(), 'volunteer', p_user, null,
    'Recorded a volunteer shift for ' || public.person_name(p_user) || ': ' || what);
end;
$$;
revoke all on function public.coach_log_volunteer(uuid, date, text, uuid) from public, anon;
grant execute on function public.coach_log_volunteer(uuid, date, text, uuid) to authenticated;

create function public.coach_unlog_volunteer(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.volunteer_shifts;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  perform public.require_feature('volunteer_ledger', 'Volunteer shifts');
  delete from public.volunteer_shifts where id = p_id returning * into v;
  if found then
    perform public.log_action(auth.uid(), 'volunteer', v.user_id, null,
      'Removed a volunteer shift for ' || public.person_name(v.user_id) || ': ' || v.what);
  end if;
end;
$$;
revoke all on function public.coach_unlog_volunteer(uuid) from public, anon;
grant execute on function public.coach_unlog_volunteer(uuid) to authenticated;

-- The participation record: every finished shift in a period, and everyone's ABC certificate date.
create function public.coach_volunteer_record(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.require_feature('volunteer_ledger', 'Volunteer shifts');
  return jsonb_build_object(
    'shifts', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'user_id', v.user_id,
        'name', public.person_name(v.user_id), 'done_on', v.done_on, 'what', v.what) order by v.done_on desc, v.id)
      from public.volunteer_shifts v where v.done_on between p_from and p_to), '[]'::jsonb),
    'certificates', coalesce((select jsonb_agg(jsonb_build_object('name', public.person_name(p.id),
        'expires_on', p.abc_cert_expires) order by p.abc_cert_expires, p.id)
      from public.profiles p where p.abc_cert_expires is not null and p.closed_at is null), '[]'::jsonb));
end;
$$;
revoke all on function public.coach_volunteer_record(date, date) from public, anon;
grant execute on function public.coach_volunteer_record(date, date) to authenticated;

create function public.my_volunteering() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if auth.uid() is null then raise exception 'Sign in to see your shifts.'; end if;
  perform public.require_feature('volunteer_ledger', 'Volunteer shifts');
  return jsonb_build_object(
    'quarter', extract(quarter from today)::int, 'year', extract(year from today)::int,
    'this_quarter', (select count(*) from public.volunteer_shifts v
      where v.user_id = auth.uid() and v.done_on >= date_trunc('quarter', today)::date),
    'shifts', coalesce((select jsonb_agg(jsonb_build_object('done_on', v.done_on, 'what', v.what)
        order by v.done_on desc, v.id) from public.volunteer_shifts v
      where v.user_id = auth.uid() and v.done_on >= date_trunc('year', today)::date), '[]'::jsonb),
    'abc_cert_expires', (select p.abc_cert_expires from public.profiles p where p.id = auth.uid()));
end;
$$;
revoke all on function public.my_volunteering() from public, anon;
grant execute on function public.my_volunteering() to authenticated;

create function public.set_my_abc_certificate(p_expires date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_feature('volunteer_ledger', 'Volunteer shifts');
  if p_expires > (now() at time zone 'America/Los_Angeles')::date + 3660 then
    raise exception 'Check the year on that date.';
  end if;
  update public.profiles set abc_cert_expires = p_expires where id = auth.uid() and closed_at is null;
  if not found then raise exception 'Sign in to save this.'; end if;
end;
$$;
revoke all on function public.set_my_abc_certificate(date) from public, anon;
grant execute on function public.set_my_abc_certificate(date) to authenticated;

create function public.coach_off_stripe(p_from date, p_to date) returns table (id uuid, on_date date, source text,
  category text, amount_cents int, note text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.require_feature('off_stripe_ledger', 'Outside payments');
  return query select o.id, o.on_date, o.source, o.category, o.amount_cents, o.note
    from public.off_stripe_entries o where o.on_date between p_from and p_to order by o.on_date desc, o.created_at desc;
end;
$$;
revoke all on function public.coach_off_stripe(date, date) from public, anon;
grant execute on function public.coach_off_stripe(date, date) to authenticated;

create function public.coach_add_off_stripe(p_on date, p_source text, p_category text, p_amount_cents int,
  p_note text default '') returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; words text := btrim(coalesce(p_note, ''));
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.require_feature('off_stripe_ledger', 'Outside payments');
  if p_on is null or p_on > (now() at time zone 'America/Los_Angeles')::date then
    raise exception 'Enter the day the money moved.';
  end if;
  if p_source is null or p_source not in ('zeffy', 'venmo', 'cash', 'check') then
    raise exception 'Pick how it was paid.';
  end if;
  if p_category is null
     or p_category not in ('fundraising', 'swag', 'wtw_external', 'scholarship_payout', 'expense') then
    raise exception 'Pick what it was for.';
  end if;
  if p_amount_cents is null or p_amount_cents not between 1 and 100000000 then
    raise exception 'Enter an amount.';
  end if;
  if char_length(words) > 200 then raise exception 'Keep the note to 200 characters.'; end if;
  insert into public.off_stripe_entries (on_date, source, category, amount_cents, note, added_by)
    values (p_on, p_source, p_category, p_amount_cents, words, auth.uid()) returning id into v_id;
  perform public.log_action(auth.uid(), 'off_stripe', null, null,
    'Recorded ' || public.fmt_money(p_amount_cents) || ' outside Stripe (' || p_source || ', ' ||
      replace(p_category, '_', ' ') || ')');
  return v_id;
end;
$$;
revoke all on function public.coach_add_off_stripe(date, text, text, int, text) from public, anon;
grant execute on function public.coach_add_off_stripe(date, text, text, int, text) to authenticated;

create function public.coach_remove_off_stripe(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.off_stripe_entries;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.require_feature('off_stripe_ledger', 'Outside payments');
  delete from public.off_stripe_entries where id = p_id returning * into o;
  if found then
    perform public.log_action(auth.uid(), 'off_stripe', null, null, 'Removed ' || public.fmt_money(o.amount_cents) ||
      ' outside Stripe (' || o.source || ', ' || replace(o.category, '_', ' ') || ')');
  end if;
end;
$$;
revoke all on function public.coach_remove_off_stripe(uuid) from public, anon;
grant execute on function public.coach_remove_off_stripe(uuid) to authenticated;

create function public.forget_closed_events() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.event_rsvps where user_id = new.id;
  delete from public.event_shift_people where user_id = new.id;
  delete from public.volunteer_shifts where user_id = new.id;
  update public.profiles set abc_cert_expires = null where id = new.id and abc_cert_expires is not null;
  return new;
end;
$$;
create trigger forget_closed_events after update of closed_at on public.profiles
  for each row when (new.closed_at is not null) execute function public.forget_closed_events();

create or replace function public.my_club_records() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x.record order by x.title, x.at), '[]'::jsonb) from (
    select i.title, i.due_on::timestamptz as at,
      jsonb_build_object('record', i.title, 'expires_on', i.due_on, 'note', i.note) as record
    from public.compliance_items() i where i.person_id = auth.uid()
    union all
    select 'Referee level', null, jsonb_build_object('record', 'Referee level', 'expires_on', null, 'note',
      case r.level when 'mentor' then 'Mentor' else 'Learning' end)
    from public.referees r where r.user_id = auth.uid()
    union all
    select 'ABC certificate', null, jsonb_build_object('record', 'ABC certificate', 'expires_on', p.abc_cert_expires)
    from public.profiles p where p.id = auth.uid() and p.abc_cert_expires is not null
    union all
    select 'Club event', e.starts_at, jsonb_build_object('record', 'Club event', 'event', e.title,
      'starts_at', e.starts_at, 'guests', r.guests, 'shifts', coalesce((
        select jsonb_agg(s.title order by s.sort) from public.event_shift_people w
        join public.event_shifts s on s.id = w.shift_id where s.event_id = e.id and w.user_id = auth.uid()), '[]'))
    from public.event_rsvps r join public.club_events e on e.id = r.event_id where r.user_id = auth.uid()
    union all
    select 'Volunteer shift', v.done_on::timestamptz,
      jsonb_build_object('record', 'Volunteer shift', 'done_on', v.done_on, 'note', v.what)
    from public.volunteer_shifts v where v.user_id = auth.uid()) x
$$;
