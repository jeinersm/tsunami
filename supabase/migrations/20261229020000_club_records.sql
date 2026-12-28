-- Club records (Wave 6, PR 19): who can vote and the quorum, dates the club must keep up (safety meetings, insurance,
-- coach certifications), and team news pinned to the top of Practices. Three feature switches control them.
create or replace function public.feature_defaults() returns jsonb
language sql immutable set search_path = '' as $$
  select '{"tiers": false, "voting_standing": true, "compliance_tracker": true, "club_notices": false}'::jsonb
$$;

-- Bylaws 2.1: a voting member has current dues (paid or Complimentary), a valid USA Water Polo membership and the
-- current code of conduct accepted. The annual meeting needs 40% of voting members. Bylaws 11.2 asks the Secretary to
-- keep the register: name, postal address, class of membership and voting standing. Everyone with current dues is
-- listed, with what is missing for those who can't vote yet. A paused membership still counts as current dues.
create function public.coach_voting_members() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare today date := (now() at time zone 'America/Los_Angeles')::date; people jsonb; voters int;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if not public.feature_enabled('voting_standing') then
    raise exception 'Voting members is off. An admin can turn it on in Coach tools, Setup, Features.';
  end if;
  with member as (
    select p.id, p.first_name, p.last_name, public.person_name(p.id) as name, p.address_line1, p.address_line2, p.city,
      p.region, p.postcode, p.country, pl.name as class, public.paused_on(p.id, now()) as paused,
      (select r.membership_type from usawp.roster r where r.member_number = nullif(btrim(p.usaw_number), ''))
        as usawp_type,
      array_remove(array[
        case when p.usaw_expires is null or p.usaw_expires < today
               or p.usaw_status in ('Action Required', 'Unpaid', 'Invalid') then 'usa_water_polo' end,
        case when exists (
          select 1 from public.current_agreements a where a.kind = 'code_of_conduct' and not exists (
            select 1 from public.agreement_acceptances x join public.agreements b on b.id = x.agreement_id
            where x.user_id = p.id and b.kind = a.kind and b.version between a.counts_from and a.version))
          then 'code_of_conduct' end], null) as missing
    from public.profiles p
    join public.memberships m on m.user_id = p.id
    join public.plans pl on pl.id = m.plan_id
    where p.closed_at is null and public.member_covers(p.id, now())
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'address_line1', address_line1,
      'address_line2', address_line2, 'city', city, 'region', region, 'postcode', postcode, 'country', country,
      'membership', class, 'paused', paused, 'usawp_type', usawp_type, 'missing', to_jsonb(missing),
      'can_vote', cardinality(missing) = 0) order by lower(last_name), lower(first_name), id), '[]'::jsonb),
    count(*) filter (where cardinality(missing) = 0)
  into people, voters from member;
  return jsonb_build_object('as_of', today, 'members', people, 'voters', voters, 'quorum_pct', 40,
    'quorum', ceil(voters * 0.4)::int);
end;
$$;
revoke all on function public.coach_voting_members() from public, anon;
grant execute on function public.coach_voting_members() to authenticated;

-- One row per date the club keeps up. A person's certification has person_id; the club's own records have none.
create table public.club_compliance (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('pool_safety_meeting', 'usawp_club', 'insurance', 'other', 'coach_level_1',
    'cpr', 'safesport', 'background_check')),
  person_id uuid references public.profiles(id) on delete cascade,
  label text not null default '' check (char_length(label) <= 80),
  held_on date,
  due_on date,
  note text not null default '' check (char_length(note) <= 500),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  constraint club_compliance_person_check
    check ((person_id is not null) = (kind in ('coach_level_1', 'cpr', 'safesport', 'background_check'))),
  constraint club_compliance_other_named check (kind <> 'other' or label <> ''),
  constraint club_compliance_held_check check ((held_on is not null) = (kind = 'pool_safety_meeting')),
  constraint club_compliance_due_check check (due_on is not null or kind = 'coach_level_1'),
  constraint club_compliance_once unique (kind, person_id)
);
comment on table public.club_compliance is
  'Dates the club must keep up: safety meetings, insurance, and coaches'' certifications. Admins only.';
create index club_compliance_person_idx on public.club_compliance (person_id);
create index club_compliance_editor_idx on public.club_compliance (updated_by);
alter table public.club_compliance enable row level security;
revoke all on public.club_compliance from public, anon, authenticated;

-- Warns 15 days before a safety meeting is due (day 75 of 90) and 30 days before anything else.
create function public.compliance_items() returns table (id uuid, kind text, person_id uuid, name text, title text,
  label text, held_on date, due_on date, note text, status text)
language sql stable security definer set search_path = '' as $$
  select c.id, c.kind, c.person_id, coalesce(public.person_name(c.person_id), ''),
    case c.kind when 'pool_safety_meeting' then 'Pool safety meeting'
      when 'usawp_club' then 'USA Water Polo club renewal'
      when 'insurance' then 'Certificate of insurance'
      when 'coach_level_1' then 'USA Water Polo Level 1'
      when 'cpr' then 'CPR certification' when 'safesport' then 'SafeSport training'
      when 'background_check' then 'Background check' else c.label end
      || case when c.kind <> 'other' and c.label <> '' then ' (' || c.label || ')' else '' end,
    c.label, c.held_on, c.due_on, c.note,
    case when c.due_on is null then 'ok' when c.due_on < t.today then 'overdue'
      when c.due_on <= t.today + case when c.kind = 'pool_safety_meeting' then 15 else 30 end then 'soon'
      else 'ok' end
  from public.club_compliance c
  cross join (select (now() at time zone 'America/Los_Angeles')::date as today) t
$$;
revoke all on function public.compliance_items() from public, anon, authenticated;

create function public.coach_compliance() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return coalesce((select jsonb_agg(to_jsonb(i) order by i.due_on nulls last, i.title, i.name)
    from public.compliance_items() i), '[]'::jsonb);
end;
$$;
revoke all on function public.coach_compliance() from public, anon;
grant execute on function public.coach_compliance() to authenticated;

-- p_date is the day the meeting was held for a safety meeting, which is due again 90 days later, and the expiration
-- date for everything else. p_id is null for a new record.
create function public.coach_save_compliance(p_id uuid, p_kind text, p_person uuid, p_label text, p_date date,
  p_note text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare saved uuid; person uuid := p_person; meeting boolean := p_kind = 'pool_safety_meeting'; what text;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if not public.feature_enabled('compliance_tracker') then
    raise exception 'Club deadlines is off. An admin can turn it on in Coach tools, Setup, Features.';
  end if;
  if p_kind is null or p_kind not in ('pool_safety_meeting', 'usawp_club', 'insurance', 'other', 'coach_level_1', 'cpr',
      'safesport', 'background_check') then
    raise exception 'Choose what to track.';
  end if;
  if p_kind in ('coach_level_1', 'cpr', 'safesport', 'background_check') then
    if not exists (select 1 from public.profiles where id = person and closed_at is null) then
      raise exception 'Choose whose certification this is.';
    end if;
  else
    person := null;
  end if;
  if p_kind = 'other' and btrim(coalesce(p_label, '')) = '' then
    raise exception 'Enter a name for this record.';
  end if;
  if char_length(btrim(coalesce(p_label, ''))) > 80 then raise exception 'Keep the name to 80 characters.'; end if;
  if char_length(btrim(coalesce(p_note, ''))) > 500 then raise exception 'Keep the note to 500 characters.'; end if;
  if p_date is null and p_kind <> 'coach_level_1' then
    raise exception '%', case when meeting then 'Enter the date of the last meeting.'
      else 'Enter the expiration date.' end;
  end if;
  if meeting and p_date > (now() at time zone 'America/Los_Angeles')::date then
    raise exception 'The last meeting can''t be in the future.';
  end if;
  if person is not null and exists (select 1 from public.club_compliance c
      where c.kind = p_kind and c.person_id = person and c.id is distinct from p_id) then
    raise exception 'That person already has this certification listed. Edit that one instead.';
  end if;

  if p_id is null then
    insert into public.club_compliance (kind, person_id, label, held_on, due_on, note, updated_by)
    values (p_kind, person, btrim(coalesce(p_label, '')), case when meeting then p_date end,
      p_date + case when meeting then 90 else 0 end, btrim(coalesce(p_note, '')), auth.uid())
    returning id into saved;
  else
    update public.club_compliance set kind = p_kind, person_id = person, label = btrim(coalesce(p_label, '')),
      held_on = case when meeting then p_date end, due_on = p_date + case when meeting then 90 else 0 end,
      note = btrim(coalesce(p_note, '')), updated_at = now(), updated_by = auth.uid()
    where id = p_id returning id into saved;
    if saved is null then raise exception 'That record was removed. Reload the page.'; end if;
  end if;
  select i.title into what from public.compliance_items() i where i.id = saved;
  perform public.log_action(auth.uid(), 'compliance', person, null,
    case when p_id is null then 'Added ' else 'Updated ' end || what || ' in Club records');
  return saved;
end;
$$;
revoke all on function public.coach_save_compliance(uuid, text, uuid, text, date, text) from public, anon;
grant execute on function public.coach_save_compliance(uuid, text, uuid, text, date, text) to authenticated;

create function public.coach_remove_compliance(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare item record;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if not public.feature_enabled('compliance_tracker') then
    raise exception 'Club deadlines is off. An admin can turn it on in Coach tools, Setup, Features.';
  end if;
  select i.title, i.person_id into item from public.compliance_items() i where i.id = p_id;
  if not found then return; end if;
  delete from public.club_compliance where id = p_id;
  perform public.log_action(auth.uid(), 'compliance', item.person_id, null,
    'Removed ' || item.title || ' from Club records');
end;
$$;
revoke all on function public.coach_remove_compliance(uuid) from public, anon;
grant execute on function public.coach_remove_compliance(uuid) to authenticated;

create function public.forget_closed_compliance() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.club_compliance where person_id = new.id;
  return new;
end;
$$;
revoke all on function public.forget_closed_compliance() from public, anon, authenticated;
create trigger profiles_closed_compliance after update of closed_at on public.profiles
  for each row when (old.closed_at is null and new.closed_at is not null)
  execute function public.forget_closed_compliance();

create or replace function public.coach_problems() returns jsonb
language plpgsql stable security definer set search_path = 'public' as $_$
declare out jsonb := '[]'::jsonb; mc public.money_checks; n int; last_ok timestamptz; j record;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;

  select * into mc from public.money_checks order by id desc limit 1;
  if mc.id is null then
    out := out || jsonb_build_object('level', 'warn', 'kind', 'money_check_never',
      'message', 'The money check has not run yet. Run it from Reports, or wait for tonight''s.');
  else
    if mc.ran_at < now() - interval '36 hours' then
      out := out || jsonb_build_object('level', 'warn', 'kind', 'money_check_stale',
        'message', 'The nightly money check has not run since ' || public.fmt_when(mc.ran_at) || '.');
    end if;
    out := out || coalesce((select jsonb_agg(p || jsonb_build_object('level', 'bad'))
                            from jsonb_array_elements(mc.problems) p
                            where not exists (select 1 from public.money_check_reviewed v where v.stripe_id = p ->>
                              'stripe_id')), '[]'::jsonb);
  end if;

  select count(*) into n from public.signups where status = 'pending' and hold_expires_at < now() - interval
    '20 minutes';
  if n > 0 then
    out := out || jsonb_build_object('level', 'bad', 'kind', 'stuck_holds', 'count', n,
      'message', n || case when n = 1 then ' unpaid hold should have' else ' unpaid holds should have' end
        || ' been released by now, so those spots look taken. The hold timer may have stopped.');
  end if;

  if to_regclass('cron.job_run_details') is not null then
    for j in execute $q$
      select jb.jobname, count(*) filter (where d.status = 'failed' and d.start_time > now() - interval '2 days') as
        failed,
             max(d.end_time) filter (where d.status = 'succeeded') as last_ok
      from cron.job jb left join cron.job_run_details d on d.jobid = jb.jobid group by jb.jobname $q$
    loop
      if j.failed > 0 then
        out := out || jsonb_build_object('level', 'bad', 'kind', 'job_failed', 'count', j.failed,
          'message', 'The scheduled job "' || j.jobname || '" failed ' || j.failed || ' time' || case when j.failed = 1
            then '' else 's' end
            || ' in the last 2 days.');
      end if;
      if j.jobname = 'expire-holds' and (j.last_ok is null or j.last_ok < now() - interval '20 minutes') then
        out := out || jsonb_build_object('level', 'bad', 'kind', 'hold_timer_stopped',
          'message', 'The hold timer has not run since ' || coalesce(public.fmt_when(j.last_ok), 'it was set up') ||
            '.');
      end if;
    end loop;
  end if;

  -- What is still owed, whatever the last attempt said. A refund gets 2 hours, so at least one hourly retry, first.
  select count(*) into n from public.refunds_due() d where d.failed or d.cancelled_at < now() - interval '2 hours';
  if n > 0 then
    out := out || jsonb_build_object('level', 'bad', 'kind', 'refund_failed', 'count', n,
      'message', n || case when n = 1 then ' refund has' else ' refunds have' end
        || ' not gone through. Refunds are tried again every hour. See Practices.');
  end if;

  select count(*) into n from public.tournament_refunds_due() d
    where d.tries > 0 or d.owed_since < now() - interval '2 hours';
  if n > 0 then
    out := out || jsonb_build_object('level', 'bad', 'kind', 'refund_failed', 'count', n,
      'message', n || case when n = 1 then ' tournament refund has' else ' tournament refunds have' end
        || ' not gone through. Refunds are tried again every hour. See Payments.');
  end if;

  -- Refunds Stripe accepted that failed later: one entry per payment, for what is still missing, until it is given
  -- back or someone marks the entry as looked at (which covers the payment's earlier failures too).
  for j in
    select distinct on (coalesce(f.payment_id::text, f.refund_id))
      f.refund_id, f.payment_intent, f.reason, p.id as payment_id, p.description, p.user_id, f.back_cents is null as
        has_pack,
      least(sum(f.amount_cents) over (partition by coalesce(f.payment_id::text, f.refund_id)),
            case when f.back_cents is not null then public.refund_failed_left(p.id) end)::int as cents
    from public.refund_failures f left join public.payments p on p.id = f.payment_id
    where not exists (select 1 from public.refund_failures l join public.money_check_reviewed v on v.stripe_id =
      l.refund_id
                      where l.refund_id = f.refund_id or (l.payment_id = f.payment_id and l.failed_at >= f.failed_at))
      and (p.id is null or public.refund_failed_left(p.id) > 0
           or (f.back_cents is null and exists (select 1 from public.pack_purchases where payment_intent = p.stripe_id
             and status = 'paid')))
    order by coalesce(f.payment_id::text, f.refund_id), f.failed_at desc
  loop
    out := out || jsonb_build_object('level', 'bad', 'kind', 'refund_returned', 'stripe_id', j.refund_id,
      'payment_intent', j.payment_intent,
      'message', case when j.payment_id is null then 'A ' || public.fmt_money(j.cents) || ' refund did not go through: '
                      else public.person_name(j.user_id) || ' did not get a ' || public.fmt_money(j.cents) ||
                        ' refund for "' || j.description || '": ' end
        || public.refund_failed_why(j.reason) || '. '
        || case when j.payment_id is null then 'The app has no record of that payment, so open it in Stripe to see '
          'who it was for and refund it there.'
                when j.reason = 'charge_for_pending_refund_disputed' then
                  'Settle the dispute in Stripe before refunding it, or they could get the money twice.'
                when j.has_pack then 'They still have the pack and its unused sessions. To refund it, start again '
                  'from Payments.'
                else 'It is not sent again by itself. Refund it from Payments, as account credit or to the card again.'
                  end);
  end loop;

  select count(*) into n from public.payment_failures where status = 'retrying';
  if n > 0 then
    out := out || jsonb_build_object('level', 'warn', 'kind', 'membership_failed', 'count', n,
      'message', n || case when n = 1 then ' membership payment has' else ' membership payments have' end ||
        ' failed. See Payments.');
  end if;

  select count(*) into n from public.signups where owed_since < now() - interval '7 days' and paid_via is null and
    status = 'confirmed';
  if n > 0 then
    out := out || jsonb_build_object('level', 'warn', 'kind', 'owed_long', 'count', n,
      'message', n || case when n = 1 then ' player has' else ' players have' end ||
        ' owed for a session for over a week. See Payments.');
  end if;

  select count(*) into n from public.email_outbox where sent_at is null and created_at < now() - interval '1 hour';
  if n > 0 then
    out := out || jsonb_build_object('level', 'warn', 'kind', 'emails_waiting', 'count', n,
      'message', n || case when n = 1 then ' email is' else ' emails are' end
        || ' waiting to be sent. Until email is set up, players only see these messages in the app.');
  end if;
  -- Club records that have expired or are about to (Coach tools, Club records). Nothing while that feature is off.
  out := out || coalesce((
    select jsonb_agg(jsonb_build_object('kind', 'compliance',
      'level', case when i.status = 'overdue' then 'bad' else 'warn' end,
      'message', i.title || case when i.name <> '' then ' for ' || i.name else '' end
        || case when i.kind = 'pool_safety_meeting' then
             case when i.status = 'overdue' then ' was due ' else ' is due ' end
           else case when i.status = 'overdue' then ' expired ' else ' expires ' end end
        || to_char(i.due_on, 'Mon FMDD, YYYY') || '. See Club records.') order by i.due_on, i.title, i.name)
    from public.compliance_items() i where i.status <> 'ok' and public.feature_enabled('compliance_tracker')
  ), '[]'::jsonb);
  return out;
end;
$_$;

-- Team news can start on a later day, and be pinned to the top of Practices while Pinned announcements is on.
alter table public.team_news
  add column starts_on date,
  add column pinned boolean not null default false,
  add constraint team_news_dates_check check (starts_on is null or starts_on <= expires_on);

-- Staff also get announcements that haven't started, so they can check or remove them.
create or replace function public.team_news_feed() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  today date := (now() at time zone 'America/Los_Angeles')::date;
  pins boolean := public.feature_enabled('club_notices'); staff boolean := public.is_staff();
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', n.id,
      'title', n.title,
      'body', n.body,
      'link_url', n.link_url,
      'link_label', n.link_label,
      'starts_on', case when n.starts_on > today then n.starts_on end,
      'expires_on', n.expires_on,
      'pinned', pins and n.pinned,
      'created_at', n.created_at
    ) order by (pins and n.pinned) desc, n.created_at desc, n.id desc)
    from public.team_news n
    where n.expires_on >= today and (staff or n.starts_on is null or n.starts_on <= today)
  ), '[]'::jsonb);
end;
$$;

drop function public.coach_post_team_news(text, text, date, text, text);
create function public.coach_post_team_news(
  p_title text,
  p_body text,
  p_expires_on date,
  p_link_url text default null,
  p_link_label text default null,
  p_starts_on date default null,
  p_pinned boolean default false
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  clean_title text := trim(coalesce(p_title, ''));
  clean_body text := trim(coalesce(p_body, ''));
  clean_url text := nullif(trim(coalesce(p_link_url, '')), '');
  clean_label text := nullif(trim(coalesce(p_link_label, '')), '');
  new_id uuid;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if clean_title = '' or length(clean_title) > 120 then
    raise exception 'Enter a headline (120 characters or fewer).';
  end if;
  if clean_body = '' or length(clean_body) > 600 then
    raise exception 'Enter announcement text (600 characters or fewer).';
  end if;
  if p_expires_on is null then
    raise exception 'Choose the last day to show it.';
  end if;
  if p_expires_on < (now() at time zone 'America/Los_Angeles')::date then
    raise exception 'The last day to show it can''t be in the past.';
  end if;
  if p_starts_on > p_expires_on then
    raise exception 'The first day has to be on or before the last day.';
  end if;
  if coalesce(p_pinned, false) and not public.feature_enabled('club_notices') then
    raise exception 'Pinned announcements are off. An admin can turn them on in Coach tools, Setup, Features.';
  end if;
  if clean_url is not null and (clean_url !~ '^https://[A-Za-z0-9.-]+' or length(clean_url) > 400) then
    raise exception 'Enter a valid https:// link.';
  end if;
  if clean_label is not null and length(clean_label) > 60 then
    raise exception 'Keep link labels to 60 characters or fewer.';
  end if;
  insert into public.team_news (title, body, link_url, link_label, starts_on, expires_on, pinned, created_by)
  values (clean_title, clean_body, clean_url, clean_label, p_starts_on, p_expires_on, coalesce(p_pinned, false),
    auth.uid())
  returning id into new_id;
  perform public.log_action(auth.uid(), 'team_news', null, null, 'Posted team news: ' || clean_title);
  return new_id;
end;
$$;
comment on function public.coach_post_team_news(text, text, date, text, text, date, boolean) is
  'Coach-only: posts a club announcement that automatically expires after p_expires_on.';
revoke all on function public.coach_post_team_news(text, text, date, text, text, date, boolean) from public, anon;
grant execute on function public.coach_post_team_news(text, text, date, text, text, date, boolean) to authenticated;

-- "Download my data" includes the certifications the club tracks for that person.
create function public.my_club_records() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('record', i.title, 'expires_on', i.due_on, 'note', i.note)
    order by i.title), '[]'::jsonb)
  from public.compliance_items() i where i.person_id = auth.uid()
$$;
revoke all on function public.my_club_records() from public, anon, authenticated;

create or replace function public.my_data() returns jsonb
language plpgsql stable security definer set search_path = 'public', 'usawp' as $_$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first.'; end if;
  return jsonb_build_object(
    'about', 'Everything the SF Tsunami practice signup app holds about you, as of '
             || to_char(now() at time zone 'America/Los_Angeles', 'FMMon FMDD, YYYY "at" FMHH12:MI AM')
             || ' Pacific time. '
             || 'Amounts are in cents: 1500 is $15.00. It leaves out coaches'' notes on your profile '
             || 'and the coaches'' log of changes (skill notes you can see on your Skills page are included). '
             || 'To ask about those, email secretary@tsunamipolo.org.',
    'profile', (select to_jsonb(p) - 'id' - 'tier_id' - 'discount_code_id' - 'stripe_customer_id'
                       || jsonb_build_object('tier', (select t.name from public.tiers t where t.id = p.tier_id),
                                             'discount_code', (select d.code from public.discount_codes d
                                                               where d.id = p.discount_code_id),
                                             'has_stripe_billing_account', p.stripe_customer_id is not null)
                from public.profiles p where p.id = me),
    'signups', coalesce((
      select jsonb_agg(jsonb_build_object(
               'session', coalesce(nullif(pr.name, ''), pr.title), 'kind', pr.kind, 'starts_at', pr.starts_at,
               'place', pr.address, 'session_cancelled', pr.cancelled, 'role', s.role, 'status', s.status,
               'paid_with', s.paid_via, 'amount_cents', s.amount_cents, 'signed_up_at', s.created_at,
               'cancelled_at', s.cancelled_at, 'late_cancel', s.late_cancel, 'refund_percent', s.refund_pct,
               'refunded_at', s.refunded_at, 'no_show', s.no_show, 'from_teamup', s.from_teamup)
             order by pr.starts_at desc)
      from public.signups s join public.practices pr on pr.id = s.practice_id where s.user_id = me), '[]'::jsonb),
    'memberships', coalesce((
      select jsonb_agg(jsonb_build_object('plan', pl.name, 'status', m.status, 'source', m.source,
                                          'runs_until', m.current_period_end,
                                          'renews', m.stripe_subscription_id is not null and not m.cancel_at_period_end,
                                          'note', m.note))
      from public.memberships m join public.plans pl on pl.id = m.plan_id where m.user_id = me), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('date', py.created_at, 'description', py.description, 'kind', py.kind,
                                          'amount_cents', py.amount_cents, 'receipt_number', py.receipt_no,
                                          'receipt_url', py.receipt_url, 'refund_of', py.refund_for)
             order by py.created_at desc)
      from public.payments py where py.user_id = me), '[]'::jsonb),
    'credits', coalesce((
      select jsonb_agg(jsonb_build_object('for', c.kinds, 'granted', c.granted, 'left', public.credits_left(c.id),
                                          'last_day', c.expires_on, 'note', c.note, 'source', c.source,
                                          'given_at', c.created_at)
             order by c.created_at desc)
      from public.credits c where c.user_id = me), '[]'::jsonb),
    'agreements_accepted', coalesce((
      select jsonb_agg(jsonb_build_object('agreement', a.title, 'version', a.version, 'accepted_at', aa.accepted_at)
             order by aa.accepted_at)
      from public.agreement_acceptances aa join public.agreements a on a.id = aa.agreement_id
      where aa.user_id = me), '[]'::jsonb),
    'discount_codes_used', coalesce((
      select jsonb_agg(jsonb_build_object('code', d.code, 'amount_off_cents', u.amount_off_cents,
                                          'used_at', u.created_at)
             order by u.created_at)
      from public.discount_uses u join public.discount_codes d on d.id = u.code_id where u.user_id = me), '[]'::jsonb),
    'emails', coalesce((
      select jsonb_agg(jsonb_build_object('subject', e.subject, 'body', e.body, 'to', e.to_email,
                                          'queued_at', e.created_at, 'sent_at', e.sent_at)
             order by e.created_at desc)
      from public.email_outbox e where e.user_id = me), '[]'::jsonb),
    'teamup_history', public.my_teamup_history(),
    'account_credit', public.my_account_credit(),
    'tournaments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', t.name, 'starts_on', t.starts_on, 'ends_on', t.ends_on, 'answer', tp.answer,
        'position', tp.role, 'place', tp.status, 'cap', tp.cap, 'said_in_at', tp.said_in_at,
        'team', case when t.teams_published_at is not null then tp.team end) order by t.starts_on, t.id)
      from public.tournament_players tp join public.tournaments t on t.id = tp.tournament_id
      where tp.user_id = me), '[]'::jsonb),
    'club_records', public.my_club_records(),
    'usa_water_polo', jsonb_build_object(
      'status', (select p.usaw_status from public.profiles p where p.id = me),
      'status_as_of', (select p.usaw_status_as_of from public.profiles p where p.id = me),
      'answers', coalesce((
        select jsonb_agg(jsonb_build_object('member_number', a.member_number, 'answer', a.answer,
                                            'answered_at', a.answered_at) order by a.answered_at, a.member_number)
        from usawp.answers a where a.profile_id = me), '[]'::jsonb),
      'agreed_as', (select case x.on_trial when true then 'trial' else 'member' end
                    from public.agreement_acceptances x join public.agreements b on b.id = x.agreement_id
                    where x.user_id = me and b.kind = 'usa_water_polo' and x.on_trial is not null
                    order by b.version desc limit 1)),
    'skills', jsonb_build_object(
      'statuses', coalesce((select jsonb_object_agg(st.skill_id, st.status)
        from public.player_skill_status st where st.user_id = me), '{}'::jsonb),
      'notes', coalesce((select jsonb_object_agg(n.skill_id, jsonb_build_object(
        'note', n.note, 'updated_at', n.updated_at
      )) from public.player_skill_notes n where n.player_id = me), '{}'::jsonb))
  );
end;
$_$;
