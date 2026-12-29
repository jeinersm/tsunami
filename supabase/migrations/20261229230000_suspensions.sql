-- Suspensions that work properly (James, Dec 28, 2026). Blocking someone now also:
--   * stops them seeing other people's names on rosters, tournaments and club events, whatever the club shows everyone;
--   * can end on a day the coach picks: that day is the last one they are blocked for;
--   * asks what to do with the spots they hold (settings.suspension_spots: 'ask' each time, which is how it starts, or
--     begin on 'cancel' or 'keep'). The coach can still pick the other one.
-- Still true: they can sign in, pay what they owe and read their own history. A practice after the last day is not part
-- of it, so they can book that one and they keep a spot there.

alter table public.settings add column suspension_spots text not null default 'ask'
  constraint settings_suspension_spots_check check (suspension_spots in ('ask', 'cancel', 'keep'));
comment on column public.settings.suspension_spots is
  'What blocking someone starts on for the spots they hold: ask, cancel (and refund) or keep.';

-- Whether they are blocked today. Only the functions below call it.
create function public.is_suspended(p_user uuid) returns boolean
  language sql stable security definer
  set search_path to ''
  as $$
  select exists (select 1 from public.profiles p join public.tiers t on t.id = p.tier_id
    where p.id = p_user and not t.can_sign_up and (p.tier_until is null or p.tier_until >= public.pacific_today()))
$$;
revoke all on function public.is_suspended(uuid) from public, anon, authenticated;
grant execute on function public.is_suspended(uuid) to service_role;

create or replace function public.roster_access() returns text
  language plpgsql stable security definer
  set search_path to ''
  as $$
declare who text;
begin
  if auth.uid() is null then
    -- The server's own connections and the service key. A visitor's token carries another role.
    return case when coalesce(auth.jwt() ->> 'role', 'service_role') = 'service_role' then 'staff' else 'own' end;
  end if;
  if public.is_staff() then return 'staff'; end if;
  if public.is_suspended(auth.uid()) then return 'own'; end if;
  select s.roster_names into who from public.settings s;
  return case who
    when 'signed_in' then 'all'
    when 'been' then case when public.been_to_practice(auth.uid()) then 'all' else 'own' end
    when 'going' then 'going'
    else 'own' end;
end;
$$;

create or replace function public.my_season() returns jsonb
  language plpgsql stable security definer
  set search_path to 'public'
  as $$
declare season jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  season := public.season_for(auth.uid(), now());
  if not public.is_staff() and ((select roster_names from public.settings) = 'numbers'
    or public.is_suspended(auth.uid())) then
    return season #- '{recap,match}';
  end if;
  return season;
end;
$$;

drop function public.coach_set_blocked(uuid, boolean, text);
create function public.coach_set_blocked(p_user uuid, p_blocked boolean, p_note text, p_until date default null)
  returns void
  language plpgsql security definer
  set search_path to 'public'
  as $$
declare blocked uuid;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if p_blocked and p_until < public.pacific_today() then
    raise exception 'Pick today or a later day for the block to end, or leave it empty.';
  end if;
  select id into blocked from public.tiers where not can_sign_up order by sort limit 1;
  if blocked is null then raise exception 'No Blocked tier.'; end if;
  update public.profiles set tier_id = case when p_blocked then blocked end,
    tier_until = case when p_blocked then p_until end, tier_note = coalesce(p_note, '')
  where id = p_user;
  if not found then raise exception 'No such player.'; end if;
end;
$$;
revoke all on function public.coach_set_blocked(uuid, boolean, text, date) from public, anon;
grant execute on function public.coach_set_blocked(uuid, boolean, text, date) to authenticated, service_role;

-- The spots someone holds from now through a day (or all of them): what the coach is asked about when blocking them.
create function public.coach_spots_held(p_user uuid, p_until date default null) returns jsonb
  language plpgsql stable security definer
  set search_path to ''
  as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return jsonb_build_object(
    'practices', coalesce((
      select jsonb_agg(jsonb_build_object('signup_id', s.id, 'label', public.session_label(pr.id), 'status', s.status,
        'paid_cents', case when s.status = 'confirmed' and s.paid_via = 'stripe' then s.amount_cents else 0 end)
        order by pr.starts_at, pr.id)
      from public.signups s join public.practices pr on pr.id = s.practice_id
      where s.user_id = p_user and not pr.cancelled and pr.starts_at > now()
        and (p_until is null or (pr.starts_at at time zone 'America/Los_Angeles')::date <= p_until)
        and (s.status in ('confirmed', 'waitlist') or (s.status = 'pending' and s.hold_expires_at > now()))),
      '[]'::jsonb),
    'tournaments', coalesce((
      select jsonb_agg(jsonb_build_object('tournament_id', t.id, 'label', t.name, 'status', p.status)
        order by t.starts_on, t.id)
      from public.tournament_players p join public.tournaments t on t.id = p.tournament_id
      where p.user_id = p_user and p.answer = 'in' and t.starts_on >= public.pacific_today()
        and (p_until is null or t.starts_on <= p_until)), '[]'::jsonb));
end;
$$;
revoke all on function public.coach_spots_held(uuid, date) from public, anon;
grant execute on function public.coach_spots_held(uuid, date) to authenticated, service_role;

-- The activity log says when a block ends.
create or replace function public.activity_trigger() returns trigger
  language plpgsql security definer
  set search_path to 'public'
  as $$
declare
  actor uuid := public.current_actor();
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  r jsonb := coalesce(n, o);
  subject uuid; practice uuid; label text; who text; changes text; t_old text; t_new text; fields text;
  pr_labels jsonb := '{"title": "pool", "name": "name", "address": "address", "kind": "type", "starts_at": "start",
    "ends_at": "end", "field_cap": "field spots", "goalie_cap": "goalie spots", "fee_cents": "price",
    "opens_at": "signups open", "cancel_by": "cancel cut-off", "full_refund_by": "full refund until",
    "late_refund_pct": "late refund", "refund_policy": "refunds", "eligibility": "who can sign up",
    "eligible_tiers": "tiers", "opens_by_tier": "early access", "note": "note"}';
  set_labels jsonb := '{"drop_in_cents": "drop-in price", "olympic_club_cents": "Olympic Club price",
    "opens_hours": "signups open (hours before)", "cancel_hours": "cancel cut-off (hours before)",
    "full_refund_hours": "full refund until (hours before)", "late_refund_pct": "late refund",
    "hold_minutes": "payment hold (minutes)", "promo_hold_minutes": "waitlist claim time (minutes)",
    "auto_promote_hours": "automatic waitlist moves (hours before)", "quiet_start": "quiet hours start",
    "quiet_end": "quiet hours end", "field_cap": "default field spots", "goalie_cap": "default goalie spots",
    "default_title": "default pool", "default_address": "default address", "site_url": "site address"}';
  code_labels jsonb := '{"code": "code", "percent_off": "discount", "starts_on": "starts", "ends_on": "ends",
    "max_uses": "use limit", "for_practices": "for practices", "plan_ids": "plans", "active": "active", "note":
      "note"}';
  plan_labels jsonb := '{"name": "name", "amount_cents": "price", "interval": "billing interval",
    "interval_count": "intervals", "practices_per_month": "practices a month", "active": "on sale", "sort": "order",
    "billing": "billing", "duration_days": "days", "covers": "covers"}';
  tier_labels jsonb :=
    '{"name": "name", "sort": "order", "can_sign_up": "can sign up", "practice_fee_cents": "practice price",
    "practices_per_month": "practices a month", "practice_open_hours": "early access to practices (hours)",
    "event_open_hours": "early access to events (hours)", "auto": "automatic", "note": "note"}';
  venue_labels jsonb := '{"name": "name", "address": "address", "sort": "order"}';
  person_fields jsonb := '{"first_name": "first name", "last_name": "last name", "email": "email", "phone": "phone",
    "usaw_number": "USA Water Polo number", "usaw_expires": "USA Water Polo expiry", "birthday": "birthday",
    "emergency_name": "emergency contact", "emergency_relationship": "emergency contact",
    "emergency_phone": "emergency contact", "gender": "gender", "pronouns": "pronouns", "address_line1": "address",
    "address_line2": "address", "city": "address", "region": "address", "postcode": "address", "country": "address",
    "marketing_preference": "marketing preference", "medical_notes": "medical notes"}';
begin
  if actor is null then return null; end if;
  if not exists (select 1 from public.profiles where id = actor and role in ('admin', 'coach')) then return null; end
    if;

  begin
    if tg_table_schema = 'public' and tg_table_name = 'practices' then
      practice := (r ->> 'id')::uuid;
      label := coalesce(public.session_label(practice), r ->> 'title');
      if tg_op = 'INSERT' then
        perform public.log_action(actor, 'practice_added', null, practice, 'Added ' || label);
      elsif (n ->> 'cancelled')::boolean and not (o ->> 'cancelled')::boolean then
        perform public.log_action(actor, 'practice_cancelled', null, practice, 'Canceled ' || label);
      else
        changes := public.describe_changes(o, n, pr_labels);
        if changes is not null then
          perform public.log_action(actor, 'practice_edited', null, practice, 'Edited ' || label || ': ' || changes);
        end if;
      end if;

    elsif tg_table_name = 'signups' then
      subject := (r ->> 'user_id')::uuid;
      practice := (r ->> 'practice_id')::uuid;
      if subject = actor or (r ->> 'from_teamup')::boolean then return null; end if;
      label := public.session_label(practice);
      who := public.person_name(subject);
      if tg_op = 'INSERT' and n ->> 'added_by' is not null then
        perform public.log_action(actor, 'player_added', subject, practice,
          'Added ' || who || ' to ' || label || ' (' || case
            when n ->> 'owed_since' is not null then 'owes ' || public.fmt_money((n ->> 'amount_cents')::int)
            when n ->> 'paid_via' = 'manual' then 'paid ' || public.fmt_money((n ->> 'amount_cents')::int) ||
              ' in person'
            when n ->> 'paid_via' = 'free' then 'free'
            else 'covered by ' || coalesce(n ->> 'paid_via', 'their plan') end || ')');
      elsif tg_op = 'UPDATE' then
        if n ->> 'status' = 'cancelled' and o ->> 'status' <> 'cancelled' and n ->> 'cancel_reason' = 'coach' then
          perform public.log_action(actor, 'player_removed', subject, practice,
            'Removed ' || who || ' from ' || label
            || case when n ->> 'refund_pct' is not null and o ->> 'paid_via' = 'stripe'
                    then ' (' || (n ->> 'refund_pct') || '% refund)' else '' end);
        end if;
        if n ->> 'paid_via' = 'manual' and o ->> 'paid_via' is distinct from 'manual' then
          perform public.log_action(actor, 'marked_paid', subject, practice,
            'Marked ' || who || ' paid ' || public.fmt_money((n ->> 'amount_cents')::int) || ' for ' || label);
        end if;
        if o ->> 'owed_since' is not null and n ->> 'owed_since' is null and n ->> 'paid_via' = 'free' then
          perform public.log_action(actor, 'waived', subject, practice,
            'Waived the ' || public.fmt_money((o ->> 'amount_cents')::int) || ' ' || who || ' owed for ' || label);
        end if;
        if (n ->> 'no_show') is distinct from (o ->> 'no_show') then
          perform public.log_action(actor, 'no_show', subject, practice,
            case when (n ->> 'no_show')::boolean then 'Marked ' || who || ' as a no-show for ' || label
                 else 'Cleared ' || who || '''s no-show for ' || label end);
        end if;
      end if;

    elsif tg_table_name = 'profiles' then
      subject := (r ->> 'id')::uuid;
      if subject = actor or tg_op <> 'UPDATE' then return null; end if;
      who := public.person_name(subject);
      if (n ->> 'role') is distinct from (o ->> 'role') then
        perform public.log_action(actor, 'role', subject, null,
          case n ->> 'role' when 'admin' then 'Made ' || who || ' an admin' when 'coach' then 'Made ' || who ||
            ' a coach (attendance only)' else 'Made ' || who || ' a player (no staff access)' end);
      end if;
      if (n ->> 'tier_id') is distinct from (o ->> 'tier_id') or (n ->> 'tier_until') is distinct from (o ->>
        'tier_until') then
        select name into t_old from public.tiers where id = (o ->> 'tier_id')::uuid;
        select name into t_new from public.tiers where id = (n ->> 'tier_id')::uuid;
        if exists (select 1 from public.tiers where id = (n ->> 'tier_id')::uuid and not can_sign_up) then
          perform public.log_action(actor, 'blocked', subject, null, 'Blocked ' || who
            || case when n ->> 'tier_until' is not null then ' through ' || (n ->> 'tier_until') else '' end
            || case when coalesce(n ->> 'tier_note', '') <> '' then ': ' || (n ->> 'tier_note') else '' end);
        elsif exists (select 1 from public.tiers where id = (o ->> 'tier_id')::uuid and not can_sign_up) and n ->>
          'tier_id' is null then
          perform public.log_action(actor, 'unblocked', subject, null, 'Unblocked ' || who);
        elsif n ->> 'tier_id' is null then
          perform public.log_action(actor, 'tier', subject, null, 'Took ' || who || ' off the ' || coalesce(t_old, '')
            || ' tier');
        else
          perform public.log_action(actor, 'tier', subject, null, 'Put ' || who || ' on the ' || t_new || ' tier'
            || case when n ->> 'tier_until' is not null then ' until ' || (n ->> 'tier_until') else '' end);
        end if;
      end if;
      select string_agg(distinct f.value #>> '{}', ', ') into fields
        from jsonb_each(person_fields) f where (o -> f.key) is distinct from (n -> f.key);
      if fields is not null then
        perform public.log_action(actor, 'profile_edited', subject, null, 'Changed ' || who || '''s details: ' ||
          fields);
      end if;

    elsif tg_table_name = 'memberships' then
      subject := (r ->> 'user_id')::uuid;
      if subject = actor then return null; end if;
      who := public.person_name(subject);
      select coalesce(name, 'membership') into t_new from public.plans where id = (r ->> 'plan_id')::uuid;
      t_new := coalesce(t_new, 'membership');
      if n ->> 'source' = 'coach' and n ->> 'status' = 'active'
         and (tg_op = 'INSERT' or o ->> 'status' <> 'active' or (o ->> 'plan_id') is distinct from (n ->> 'plan_id'))
           then
        perform public.log_action(actor, 'comp_on', subject, null, 'Gave ' || who || ' the ' || t_new || ' plan'
          || case when coalesce(n ->> 'note', '') <> '' then ': ' || (n ->> 'note') else '' end);
      elsif tg_op = 'UPDATE' and o ->> 'source' = 'coach' and o ->> 'status' = 'active' and n ->> 'status' <> 'active'
        then
        perform public.log_action(actor, 'comp_off', subject, null, 'Ended ' || who || '''s ' || t_new || ' plan');
      elsif n ->> 'source' = 'teamup' and (tg_op = 'INSERT' or (o ->> 'current_period_end') is distinct from (n ->>
        'current_period_end')) then
        perform public.log_action(actor, 'teamup_membership', subject, null, 'Carried over ' || who || '''s TeamUp '
          || t_new || coalesce(' until ' || to_char((n ->> 'current_period_end')::timestamptz at time zone
            'America/Los_Angeles', 'Mon FMDD, YYYY'), ''));
      elsif tg_op = 'UPDATE' and ((o ->> 'status') is distinct from (n ->> 'status')
                                  or (o ->> 'current_period_end') is distinct from (n ->> 'current_period_end')) then
        perform public.log_action(actor, 'membership', subject, null, 'Changed ' || who || '''s ' || t_new ||
          ' membership: '
          || concat_ws('; ',
               case when (o ->> 'status') is distinct from (n ->> 'status') then 'status ' || (o ->> 'status') || ' → '
                 || (n ->> 'status') end,
               case when (o ->> 'current_period_end') is distinct from (n ->> 'current_period_end')
                    then 'ends ' || public.fmt_when((n ->> 'current_period_end')::timestamptz) end));
      end if;

    elsif tg_table_name = 'credits' then
      subject := (r ->> 'user_id')::uuid;
      if subject = actor then return null; end if;
      who := public.person_name(subject);
      if tg_op = 'INSERT' then
        perform public.log_action(actor, case when r ->> 'source' = 'teamup' then 'teamup_credits' else 'credits_given'
          end, subject, null,
          case when r ->> 'source' = 'teamup' then 'Carried over ' || who || '''s TeamUp pack: ' else 'Gave ' || who ||
            ' ' end
          || (r ->> 'granted') || ' ' || array_to_string(array(select jsonb_array_elements_text(r -> 'kinds')), '/') ||
            ' credit'
          || case when (r ->> 'granted')::int = 1 then '' else 's' end
          || case when coalesce(r ->> 'note', '') <> '' and r ->> 'source' <> 'teamup' then ': ' || (r ->> 'note') else
            '' end);
      elsif tg_op = 'DELETE' then
        perform public.log_action(actor, 'credits_removed', subject, null, 'Removed ' || who || '''s unused credits ('
          || (r ->> 'granted') || ')');
      elsif (n ->> 'granted')::int < (o ->> 'granted')::int then
        perform public.log_action(actor, 'credits_taken_back', subject, null, 'Took back '
          || ((o ->> 'granted')::int - (n ->> 'granted')::int) || ' of ' || who || '''s unused credits');
      end if;

    elsif tg_table_name = 'settings' then
      changes := public.describe_changes(o, n, set_labels);
      if changes is not null then perform public.log_action(actor, 'settings', null, null, 'Changed settings: ' ||
        changes); end if;

    elsif tg_table_name in ('plans', 'tiers', 'venues', 'discount_codes') then
      label := case tg_table_name when 'plans' then 'plan ' when 'tiers' then 'tier ' when 'venues' then 'pool '
                                  else 'discount code ' end || coalesce(r ->> 'name', r ->> 'code', '');
      if tg_op = 'INSERT' then
        perform public.log_action(actor, tg_table_name || '_added', null, null, 'Added ' || label
          || case when tg_table_name = 'discount_codes' then ' (' || (r ->> 'percent_off') || '% off)' else '' end);
      elsif tg_op = 'DELETE' then
        perform public.log_action(actor, tg_table_name || '_removed', null, null, 'Removed ' || label);
      else
        changes := public.describe_changes(o, n, case tg_table_name when 'plans' then plan_labels when 'tiers' then
          tier_labels
                                                   when 'venues' then venue_labels else code_labels end);
        if changes is not null then
          perform public.log_action(actor, tg_table_name || '_edited', null, null, 'Changed ' || label || ': ' ||
            changes);
        end if;
      end if;

    elsif tg_table_name = 'agreements' then
      if tg_op = 'INSERT' then
        perform public.log_action(actor, 'agreement_published', null, null, 'Published ' || (r ->> 'title') ||
          ' (version '
          || (r ->> 'version') || ')');
      elsif tg_op = 'UPDATE' and ((o ->> 'title') is distinct from (n ->> 'title') or (o ->> 'body') is distinct from
        (n ->> 'body')
                                  or (o ->> 'url') is distinct from (n ->> 'url')) then
        perform public.log_action(actor, 'agreement_edited', null, null, 'Edited the wording of ' || (r ->> 'title') ||
          ' (version '
          || (r ->> 'version') || ')');
      end if;

    elsif tg_table_name = 'invites' then
      subject := (r ->> 'user_id')::uuid;
      practice := (r ->> 'practice_id')::uuid;
      perform public.log_action(actor, case when tg_op = 'DELETE' then 'uninvited' else 'invited' end, subject,
        practice,
        case when tg_op = 'DELETE' then 'Took back ' || public.person_name(subject) || '''s invite to '
             else 'Invited ' || public.person_name(subject) || ' to ' end || public.session_label(practice));

    elsif tg_table_schema = 'teamup' and tg_table_name = 'imports' and tg_op = 'INSERT' then
      perform public.log_action(actor, 'teamup_import', null, null, 'Imported the TeamUp ' || replace(r ->> 'kind',
        '_', ' ')
        || ' file' || coalesce(' ' || nullif(r ->> 'file_name', ''), ''));   -- rows arrive in batches afterwards

    elsif tg_table_schema = 'teamup' and tg_table_name = 'customers' and tg_op = 'UPDATE' then
      if (o ->> 'linked_user') is distinct from (n ->> 'linked_user') then
        if n ->> 'linked_user' is not null then
          perform public.log_action(actor, 'teamup_linked', (n ->> 'linked_user')::uuid, null,
            'Connected TeamUp history for ' || coalesce(n ->> 'name', 'a TeamUp person') || ' to ' ||
              public.person_name((n ->> 'linked_user')::uuid));
        else
          perform public.log_action(actor, 'teamup_unlinked', (o ->> 'linked_user')::uuid, null,
            'Disconnected TeamUp history for ' || coalesce(o ->> 'name', 'a TeamUp person') || ' from ' ||
              public.person_name((o ->> 'linked_user')::uuid));
        end if;
      end if;
      if (o ->> 'email') is distinct from (n ->> 'email') then
        perform public.log_action(actor, 'teamup_email', null, null, 'Set the email for TeamUp person ' || coalesce(n
          ->> 'name', ''));
      end if;
    end if;
  exception when others then
    raise warning 'activity log skipped (%): %', tg_table_name, sqlerrm;
  end;
  return null;
end;
$$;

create or replace function public.log_safety_settings() returns trigger
  language plpgsql security definer
  set search_path to ''
  as $$
declare actor uuid := public.current_actor(); changes text;
  words jsonb := '{"signed_in": "anyone signed in", "been": "players who have been to a practice",
    "going": "people going to that one", "numbers": "nobody, numbers only"}';
  booking jsonb := '{"any": "any practice", "saturdays": "Saturdays only until cleared",
    "none": "nothing until cleared"}';
  spots jsonb := '{"ask": "ask each time", "cancel": "cancel and refund", "keep": "keep them"}';
begin
  if actor is null then return null; end if;
  changes := public.describe_changes(
    to_jsonb(old) || jsonb_build_object('roster_names', words -> old.roster_names,
      'new_account_booking', booking -> old.new_account_booking,
      'suspension_spots', spots -> old.suspension_spots),
    to_jsonb(new) || jsonb_build_object('roster_names', words -> new.roster_names,
      'new_account_booking', booking -> new.new_account_booking,
      'suspension_spots', spots -> new.suspension_spots),
    '{"incident_report_url": "incident report form", "financial_aid_email": "financial aid email",
      "new_player_dropins": "new-player drop-in limit", "new_player_from": "new-player start date",
      "roster_names": "who sees names on rosters", "new_account_booking": "what new accounts can book",
      "suspension_spots": "spots when someone is blocked"}');
  if changes is not null then
    perform public.log_action(actor, 'settings', null, null, 'Changed settings: ' || changes);
  end if;
  return null;
end;
$$;
drop trigger log_safety_settings on public.settings;
create trigger log_safety_settings after update of incident_report_url, financial_aid_email, new_player_dropins,
  new_player_from, roster_names, new_account_booking, suspension_spots on public.settings
  for each row execute function public.log_safety_settings();
