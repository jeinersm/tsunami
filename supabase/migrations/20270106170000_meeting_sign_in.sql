-- Who came to a club meeting and whose vote is in, marked by an admin on the saved voting list. The club votes online,
-- during the meeting and for a while after it, with a tool outside the app (James, December 30, 2026). So the two are
-- counted apart: the bylaws (3.6) count a meeting's quorum in person or by proxy, and state law (Corporations Code
-- 5513) counts a ballot's quorum by the ballots returned. Someone who can't vote can sign in, and doesn't count.
alter table public.voting_list_members
  add column attendance text
    constraint voting_list_members_attendance_check check (attendance in ('in_person', 'proxy')),
  add column signed_in_at timestamptz,
  add column voted_at timestamptz,
  add constraint voting_list_members_voter_check
    check (can_vote or (attendance is distinct from 'proxy' and voted_at is null)),
  add constraint voting_list_members_signed_in_check check ((attendance is null) = (signed_in_at is null));
comment on column public.voting_list_members.attendance is
  'How this person was at the meeting: in_person or proxy. Empty until an admin signs them in.';
comment on column public.voting_list_members.voted_at is
  'When an admin marked this person''s vote as in. Never how they voted.';

create function public.voting_list_counts(p_list uuid) returns jsonb
  language sql stable security definer
  set search_path to ''
  as $$
  select jsonb_build_object('quorum', l.quorum,
    'here', (select count(*) from public.voting_list_members v
      where v.list_id = l.id and v.can_vote and v.attendance is not null),
    'voted', (select count(*) from public.voting_list_members v where v.list_id = l.id and v.voted_at is not null))
  from public.voting_lists l where l.id = p_list;
$$;
revoke all on function public.voting_list_counts(uuid) from public, anon, authenticated;

-- p_how is in_person or proxy, or null to take a sign-in back.
create function public.coach_sign_in_voter(p_member uuid, p_how text) returns jsonb
  language plpgsql security definer
  set search_path to ''
  as $$
declare who public.voting_list_members; meeting_day date;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.require_feature('voting_standing', 'Voting members');
  if p_how is not null and p_how not in ('in_person', 'proxy') then
    raise exception 'Choose in person or by proxy.';
  end if;
  select * into who from public.voting_list_members where id = p_member for update;
  if not found then raise exception 'That voting list was removed. Reload the page.'; end if;
  select held_on into meeting_day from public.voting_lists where id = who.list_id;
  if p_how = 'in_person' and (now() at time zone 'America/Los_Angeles')::date < meeting_day then
    raise exception 'People can sign in on the day of the meeting, %.', to_char(meeting_day, 'FMMonth FMDD');
  end if;
  if p_how = 'proxy' and not who.can_vote then
    raise exception '% can''t vote at this meeting, so a proxy doesn''t count.', who.name;
  end if;
  if p_how = 'proxy' and who.attendance = 'in_person' then
    raise exception '% already signed in. Undo that first.', who.name;
  end if;
  if who.attendance is distinct from p_how then
    update public.voting_list_members
      set attendance = p_how, signed_in_at = case when p_how is not null then now() end where id = who.id;
  end if;
  return public.voting_list_counts(who.list_id);
end;
$$;
revoke all on function public.coach_sign_in_voter(uuid, text) from public, anon;
grant execute on function public.coach_sign_in_voter(uuid, text) to authenticated, service_role;

create function public.coach_mark_voted(p_member uuid, p_voted boolean) returns jsonb
  language plpgsql security definer
  set search_path to ''
  as $$
declare who public.voting_list_members;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.require_feature('voting_standing', 'Voting members');
  select * into who from public.voting_list_members where id = p_member for update;
  if not found then raise exception 'That voting list was removed. Reload the page.'; end if;
  if p_voted and not who.can_vote then raise exception '% can''t vote at this meeting.', who.name; end if;
  update public.voting_list_members set voted_at = case when p_voted then coalesce(voted_at, now()) end
    where id = who.id;
  return public.voting_list_counts(who.list_id);
end;
$$;
revoke all on function public.coach_mark_voted(uuid, boolean) from public, anon;
grant execute on function public.coach_mark_voted(uuid, boolean) to authenticated, service_role;

create or replace function public.coach_voting_lists() returns jsonb
  language plpgsql stable security definer
  set search_path to ''
  as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.require_feature('voting_standing', 'Voting members');
  return coalesce((
    select jsonb_agg(public.voting_list_counts(l.id) || jsonb_build_object('id', l.id,
      'meeting', l.meeting, 'held_on', l.held_on, 'note', l.note,
      'voters', l.voters, 'quorum_pct', l.quorum_pct, 'rules', l.rules, 'saved_at', l.saved_at,
      'saved_by', coalesce(public.person_name(l.saved_by), ''),
      'saved_early', (l.saved_at at time zone 'America/Los_Angeles')::date < l.held_on,
      'notice_by', l.held_on - (l.rules ->> 'notice_days')::int,
      'members', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'membership', v.membership,
          'paused', v.paused, 'can_vote', v.can_vote, 'missing', to_jsonb(v.missing), 'attendance', v.attendance,
          'signed_in_at', v.signed_in_at, 'voted_at', v.voted_at) order by v.place)
        from public.voting_list_members v where v.list_id = l.id), '[]'::jsonb))
      order by l.held_on desc, l.saved_at desc)
    from public.voting_lists l), '[]'::jsonb);
end;
$$;

-- Who can vote is settled on the day of the meeting (bylaws 3.8), so the list may be saved again after people start to
-- sign in, or after someone settles their dues at the door. The new list keeps the marks of the one before it.
create or replace function public.coach_save_voting_list(p_meeting text, p_held_on date, p_note text default '')
  returns uuid
  language plpgsql security definer
  set search_path to ''
  as $$
declare
  v jsonb := public.coach_voting_members(); saved uuid; meeting_name text := btrim(coalesce(p_meeting, ''));
  meeting_note text := btrim(coalesce(p_note, '')); previous uuid;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if meeting_name = '' then raise exception 'Enter the name of the meeting.'; end if;
  if char_length(meeting_name) > 80 then raise exception 'Keep the name to 80 characters.'; end if;
  if char_length(meeting_note) > 500 then raise exception 'Keep the note to 500 characters.'; end if;
  if p_held_on is null then raise exception 'Choose the day of the meeting.'; end if;
  if p_held_on < (v ->> 'as_of')::date then
    raise exception 'The meeting can''t be in the past. The list shows who can vote today.';
  end if;
  select l.id into previous from public.voting_lists l
    where l.held_on = p_held_on and lower(l.meeting) = lower(meeting_name) order by l.saved_at desc limit 1;
  insert into public.voting_lists (meeting, held_on, note, voters, quorum, quorum_pct, rules, saved_by)
    values (meeting_name, p_held_on, meeting_note, (v ->> 'voters')::int, (v ->> 'quorum')::int,
      (v ->> 'quorum_pct')::int, v -> 'rules', auth.uid())
    returning id into saved;
  insert into public.voting_list_members (list_id, user_id, place, name, membership, paused, can_vote, missing,
      attendance, signed_in_at, voted_at)
    select saved, (m.value ->> 'id')::uuid, m.ordinality, m.value ->> 'name', m.value ->> 'membership',
      (m.value ->> 'paused')::boolean, (m.value ->> 'can_vote')::boolean,
      array(select jsonb_array_elements_text(m.value -> 'missing')),
      case when keep.at_meeting then was.attendance end, case when keep.at_meeting then was.signed_in_at end,
      case when keep.can_vote then was.voted_at end
    from jsonb_array_elements(v -> 'members') with ordinality m
    left join public.voting_list_members was on was.list_id = previous and was.user_id = (m.value ->> 'id')::uuid
    cross join lateral (select (m.value ->> 'can_vote')::boolean as can_vote,
      (m.value ->> 'can_vote')::boolean or was.attendance = 'in_person' as at_meeting) keep;
  perform public.log_action(auth.uid(), 'voting_list', null, null,
    'Saved the voting list for ' || meeting_name || ' (' || (v ->> 'voters') || ' can vote)');
  return saved;
end;
$$;

-- A person's download of their data says whether they were at the meeting and when their vote was marked.
do $do$
declare
  source text := pg_get_functiondef('public.my_club_records()'::regprocedure);
  voting_record constant text := $sql$'missing', to_jsonb(v.missing)) as record$sql$;
begin
  if strpos(source, voting_record) = 0 then
    raise exception 'The voting lists in the data export were not found.';
  end if;
  execute replace(source, voting_record,
    $sql$'missing', to_jsonb(v.missing), 'attendance', v.attendance, 'signed_in_at', v.signed_in_at,
      'voted_at', v.voted_at) as record$sql$);
end;
$do$;
