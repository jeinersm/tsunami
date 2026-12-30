-- The rules for who can vote become settings, so the board can settle them without new code, and an admin can save the
-- voting list for a meeting. The settings start on what the app does today. The vote itself stays outside the app.
alter table public.settings
  add column voting_needs_usawp boolean not null default true,
  add column voting_needs_code boolean not null default true,
  add column voting_paused_counts boolean not null default true,
  add column voting_comp_counts boolean not null default true,
  add column voting_quorum_pct integer not null default 40
    constraint settings_voting_quorum_pct_check check (voting_quorum_pct between 1 and 100),
  add column voting_notice_days integer not null default 20
    constraint settings_voting_notice_days_check check (voting_notice_days between 0 and 90);
comment on column public.settings.voting_needs_usawp is
  'Voting members: whether a voter needs a valid USA Water Polo membership.';
comment on column public.settings.voting_needs_code is
  'Voting members: whether a voter needs to have accepted the current code of conduct.';
comment on column public.settings.voting_paused_counts is 'Voting members: whether a paused membership can vote.';
comment on column public.settings.voting_comp_counts is 'Voting members: whether a Complimentary membership can vote.';
comment on column public.settings.voting_quorum_pct is 'Voting members: percent of voters a meeting needs, rounded up.';
comment on column public.settings.voting_notice_days is
  'Voting members: days before a meeting that members must be told about it. Only a reminder on the saved list.';

create function public.log_voting_settings() returns trigger
  language plpgsql security definer
  set search_path to ''
  as $$
declare actor uuid := public.current_actor(); changes text;
begin
  if actor is null then return null; end if;
  changes := public.describe_changes(to_jsonb(old), to_jsonb(new),
    '{"voting_needs_usawp": "voters need USA Water Polo", "voting_needs_code": "voters need the code of conduct",
      "voting_paused_counts": "paused members can vote", "voting_comp_counts": "Complimentary members can vote",
      "voting_quorum_pct": "quorum", "voting_notice_days": "days of notice for a meeting"}');
  if changes is not null then
    perform public.log_action(actor, 'settings', null, null, 'Changed settings: ' || changes);
  end if;
  return null;
end;
$$;
revoke all on function public.log_voting_settings() from public, anon, authenticated;
create trigger log_voting_settings after update of voting_needs_usawp, voting_needs_code, voting_paused_counts,
  voting_comp_counts, voting_quorum_pct, voting_notice_days
  on public.settings for each row execute function public.log_voting_settings();

-- Everyone with current dues is listed, with what keeps the others from voting. Someone whose kind of membership can't
-- vote has 'paused' or 'complimentary' in missing.
create or replace function public.coach_voting_members() returns jsonb
  language plpgsql stable security definer
  set search_path to ''
  as $$
declare
  today date := (now() at time zone 'America/Los_Angeles')::date; people jsonb; voters int; st public.settings;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if not public.feature_enabled('voting_standing') then
    raise exception 'Voting members is off. An admin can turn it on in Coach tools, Setup, Features.';
  end if;
  select * into st from public.settings where id = 1;
  with dues as (
    select p.*, pl.name as class, pl.billing = 'coach' as comp, public.paused_on(p.id, now()) as paused
    from public.profiles p
    join public.memberships m on m.user_id = p.id
    join public.plans pl on pl.id = m.plan_id
    where p.closed_at is null and public.member_covers(p.id, now())
  ), member as (
    select p.id, p.first_name, p.last_name, public.person_name(p.id) as name, p.address_line1, p.address_line2, p.city,
      p.region, p.postcode, p.country, p.class, p.paused,
      (select r.membership_type from usawp.roster r where r.member_number = nullif(btrim(p.usaw_number), ''))
        as usawp_type,
      array_remove(array[
        case when st.voting_needs_usawp and (p.usaw_expires is null or p.usaw_expires < today
               or p.usaw_status in ('Action Required', 'Unpaid', 'Invalid')) then 'usa_water_polo' end,
        case when st.voting_needs_code and exists (
          select 1 from public.current_agreements a where a.kind = 'code_of_conduct' and not exists (
            select 1 from public.agreement_acceptances x join public.agreements b on b.id = x.agreement_id
            where x.user_id = p.id and b.kind = a.kind and b.version between a.counts_from and a.version))
          then 'code_of_conduct' end,
        case when p.paused and not st.voting_paused_counts then 'paused' end,
        case when p.comp and not st.voting_comp_counts then 'complimentary' end], null) as missing
    from dues p
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'address_line1', address_line1,
      'address_line2', address_line2, 'city', city, 'region', region, 'postcode', postcode, 'country', country,
      'membership', class, 'paused', paused, 'usawp_type', usawp_type, 'missing', to_jsonb(missing),
      'can_vote', cardinality(missing) = 0) order by lower(last_name), lower(first_name), id), '[]'::jsonb),
    count(*) filter (where cardinality(missing) = 0)
  into people, voters from member;
  return jsonb_build_object('as_of', today, 'members', people, 'voters', voters, 'quorum_pct', st.voting_quorum_pct,
    'quorum', ceil(voters * st.voting_quorum_pct / 100.0)::int, 'rules', jsonb_build_object(
      'needs_usawp', st.voting_needs_usawp, 'needs_code', st.voting_needs_code,
      'paused_counts', st.voting_paused_counts, 'comp_counts', st.voting_comp_counts,
      'notice_days', st.voting_notice_days));
end;
$$;

-- The list as it stood when an admin saved it. Later changes to members or rules don't touch it.
create table public.voting_lists (
  id uuid primary key default gen_random_uuid(),
  meeting text not null constraint voting_lists_meeting_check check (char_length(meeting) between 1 and 80),
  held_on date not null,
  note text not null default '' constraint voting_lists_note_check check (char_length(note) <= 500),
  voters integer not null,
  quorum integer not null,
  quorum_pct integer not null,
  rules jsonb not null,
  saved_at timestamptz not null default now(),
  saved_by uuid references public.profiles(id) on delete set null
);
comment on table public.voting_lists is
  'Who could vote at a meeting, saved by an admin. rules holds the settings used. Admins only.';
create index voting_lists_saved_by_idx on public.voting_lists (saved_by);
create table public.voting_list_members (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.voting_lists(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  place integer not null,
  name text not null,
  membership text not null,
  paused boolean not null,
  can_vote boolean not null,
  missing text[] not null default '{}'
);
comment on table public.voting_list_members is
  'One row for each member on a saved voting list. A closed account loses its name here, and the counts stay.';
create index voting_list_members_list_idx on public.voting_list_members (list_id);
create index voting_list_members_user_idx on public.voting_list_members (user_id);
alter table public.voting_lists enable row level security;
alter table public.voting_list_members enable row level security;
revoke all on public.voting_lists, public.voting_list_members from public, anon, authenticated;

create function public.coach_save_voting_list(p_meeting text, p_held_on date, p_note text default '') returns uuid
  language plpgsql security definer
  set search_path to ''
  as $$
declare
  v jsonb := public.coach_voting_members(); saved uuid; meeting_name text := btrim(coalesce(p_meeting, ''));
  meeting_note text := btrim(coalesce(p_note, ''));
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if meeting_name = '' then raise exception 'Enter the name of the meeting.'; end if;
  if char_length(meeting_name) > 80 then raise exception 'Keep the name to 80 characters.'; end if;
  if char_length(meeting_note) > 500 then raise exception 'Keep the note to 500 characters.'; end if;
  if p_held_on is null then raise exception 'Choose the day of the meeting.'; end if;
  if p_held_on < (v ->> 'as_of')::date then
    raise exception 'The meeting can''t be in the past. The list shows who can vote today.';
  end if;
  insert into public.voting_lists (meeting, held_on, note, voters, quorum, quorum_pct, rules, saved_by)
    values (meeting_name, p_held_on, meeting_note, (v ->> 'voters')::int, (v ->> 'quorum')::int,
      (v ->> 'quorum_pct')::int, v -> 'rules', auth.uid())
    returning id into saved;
  insert into public.voting_list_members (list_id, user_id, place, name, membership, paused, can_vote, missing)
    select saved, (m.value ->> 'id')::uuid, m.ordinality, m.value ->> 'name', m.value ->> 'membership',
      (m.value ->> 'paused')::boolean, (m.value ->> 'can_vote')::boolean,
      array(select jsonb_array_elements_text(m.value -> 'missing'))
    from jsonb_array_elements(v -> 'members') with ordinality m;
  perform public.log_action(auth.uid(), 'voting_list', null, null,
    'Saved the voting list for ' || meeting_name || ' (' || (v ->> 'voters') || ' can vote)');
  return saved;
end;
$$;
revoke all on function public.coach_save_voting_list(text, date, text) from public, anon;
grant execute on function public.coach_save_voting_list(text, date, text) to authenticated, service_role;

create function public.coach_voting_lists() returns jsonb
  language plpgsql stable security definer
  set search_path to ''
  as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.require_feature('voting_standing', 'Voting members');
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', l.id, 'meeting', l.meeting, 'held_on', l.held_on, 'note', l.note,
      'voters', l.voters, 'quorum', l.quorum, 'quorum_pct', l.quorum_pct, 'rules', l.rules, 'saved_at', l.saved_at,
      'saved_by', coalesce(public.person_name(l.saved_by), ''),
      'notice_by', l.held_on - (l.rules ->> 'notice_days')::int,
      'members', coalesce((select jsonb_agg(jsonb_build_object('name', v.name, 'membership', v.membership,
          'paused', v.paused, 'can_vote', v.can_vote, 'missing', to_jsonb(v.missing)) order by v.place)
        from public.voting_list_members v where v.list_id = l.id), '[]'::jsonb))
      order by l.held_on desc, l.saved_at desc)
    from public.voting_lists l), '[]'::jsonb);
end;
$$;
revoke all on function public.coach_voting_lists() from public, anon;
grant execute on function public.coach_voting_lists() to authenticated, service_role;

create function public.coach_remove_voting_list(p_id uuid) returns void
  language plpgsql security definer
  set search_path to ''
  as $$
declare what text;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.require_feature('voting_standing', 'Voting members');
  delete from public.voting_lists where id = p_id returning meeting into what;
  if not found then return; end if;
  perform public.log_action(auth.uid(), 'voting_list', null, null, 'Removed the voting list for ' || what);
end;
$$;
revoke all on function public.coach_remove_voting_list(uuid) from public, anon;
grant execute on function public.coach_remove_voting_list(uuid) to authenticated, service_role;

create function public.forget_closed_voter() returns trigger
  language plpgsql security definer
  set search_path to ''
  as $$
begin
  update public.voting_list_members set name = 'Closed account', user_id = null where user_id = new.id;
  return new;
end;
$$;
revoke all on function public.forget_closed_voter() from public, anon, authenticated;
create trigger profiles_closed_voter after update of closed_at on public.profiles
  for each row when (old.closed_at is null and new.closed_at is not null)
  execute function public.forget_closed_voter();

-- "Download my data" also has the voting lists someone is on.
create or replace function public.my_club_records() returns jsonb
  language sql stable security definer
  set search_path to ''
  as $$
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
    from public.volunteer_shifts v where v.user_id = auth.uid()
    union all
    select 'New player introduction', i.created_at, jsonb_build_object('record', 'New player introduction',
      'experience', i.experience, 'swim_member', i.swim_member, 'note', i.about)
    from public.player_intros i where i.user_id = auth.uid()
    union all
    select 'Tournament choices', t.starts_on::timestamptz, jsonb_build_object('record', 'Tournament choices',
      'tournament', t.name, 'division', o.division, 'ride', o.ride, 'housing', o.housing,
      'registered', o.registered_at is not null)
    from public.tournament_player_extras o join public.tournaments t on t.id = o.tournament_id
    where o.user_id = auth.uid()
    union all
    select 'Voting list', l.held_on::timestamptz, jsonb_build_object('record', 'Voting list', 'meeting', l.meeting,
      'held_on', l.held_on, 'can_vote', v.can_vote, 'missing', to_jsonb(v.missing))
    from public.voting_list_members v join public.voting_lists l on l.id = v.list_id where v.user_id = auth.uid()
  ) x
$$;
