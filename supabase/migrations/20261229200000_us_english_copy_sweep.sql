-- Standardize remaining user-facing SQL messages to US English and remove
-- the internal filename reference from clear_test_mode_data.

CREATE OR REPLACE FUNCTION public.activity_trigger() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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

CREATE OR REPLACE FUNCTION public.answer_club_event(
  p_event uuid, p_going boolean, p_guests integer DEFAULT 0
) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
  if e.cancelled_at is not null then raise exception 'That event is canceled.'; end if;
  if coalesce(p_guests, 0) not in (0, 1) then raise exception 'You can bring one guest.'; end if;
  if p_guests = 1 and not e.guests_ok then raise exception 'This event is for members only.'; end if;
  insert into public.event_rsvps (event_id, user_id, guests) values (e.id, me, coalesce(p_guests, 0))
    on conflict (event_id, user_id) do update set guests = excluded.guests;
end;
$$;

CREATE OR REPLACE FUNCTION public.cancel_signup_db(
  p_signup uuid, p_actor uuid, p_force_refund boolean DEFAULT false
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups; pr public.practices; coach boolean; self boolean; late boolean; pct int; refund boolean; amt
  int;
begin
  perform public.set_actor(p_actor);
  perform 1 from public.practices where id = (select practice_id from public.signups where id = p_signup) for update;
  select * into s from public.signups where id = p_signup for update;
  if not found then raise exception 'Signup not found.'; end if;
  select exists (select 1 from public.profiles where id = p_actor and role = 'admin') into coach;
  if s.user_id <> p_actor and not coach then raise exception 'Not allowed.'; end if;
  if s.status = 'cancelled' then raise exception 'Already canceled.'; end if;
  select * into pr from public.practices where id = s.practice_id for update;
  self := s.user_id = p_actor;
  late := s.status = 'confirmed' and self and now() > pr.full_refund_by;
  pct := case
    when s.status <> 'confirmed' or coalesce(s.paid_via, '') not in ('stripe', 'membership', 'credit',
      'credit_account') then null
    when not self or (p_force_refund and coach) then 100
    when s.paid_via in ('stripe', 'membership', 'credit', 'credit_account') and pr.refund_policy = 'none' then 0
    when now() <= pr.full_refund_by then 100
    when now() <= pr.cancel_by then case when s.paid_via in ('membership', 'credit') then 100 else pr.late_refund_pct
      end
    else 0 end;
  refund := s.paid_via = 'stripe' and s.stripe_payment_intent is not null and s.refunded_at is null and coalesce(pct,
    0) > 0;
  amt := case when refund then least((s.amount_cents * pct) / 100,
                                     greatest(s.amount_cents - public.refunded_so_far(s.stripe_payment_intent), 0))
              else 0 end;
  update public.signups set status = 'cancelled', cancelled_at = now(), late_cancel = late, hold_expires_at = null,
      refund_pct = pct,
      cancel_reason = case when not self then 'coach' when s.status = 'confirmed' then 'self' else 'withdrew' end
    where id = s.id;
  perform public.promote_waitlist(s.practice_id);
  return jsonb_build_object('refund', refund and amt > 0, 'payment_intent', s.stripe_payment_intent, 'amount', amt,
                            'paid', s.amount_cents, 'pct', pct, 'late', late, 'user_id', s.user_id);
end;
$$;

CREATE OR REPLACE FUNCTION public.cancellation_quote_for(p_signup uuid, p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare s public.signups; pr public.practices; pct int; left_cents int; credit_text text;
begin
  select * into s from public.signups where id = p_signup and user_id = p_user;
  if s.id is null then return jsonb_build_object('status', s.status, 'pct', null, 'amount_cents', 0,
    'text', 'This spot was not found on your account.');
  end if;
  if s.status = 'cancelled' then return jsonb_build_object('status',s.status,'text','This spot is already canceled.');
    end if;
  if s.status <> 'confirmed' then return jsonb_build_object('status', s.status, 'pct', null, 'amount_cents', 0,
    'text', case s.status
      when 'waitlist' then 'You will lose your place in line.'
      else 'You have not paid yet, so nothing is charged. Your spot goes to the next person.'
    end);
  end if;
  select * into pr from public.practices where id = s.practice_id;
  if s.paid_via = 'teamup' then
    return jsonb_build_object('status', s.status, 'pct', 100, 'amount_cents', 0,
      'text', 'You booked this in TeamUp. Canceling frees your spot. If you paid in TeamUp, ask a coach about a refund.'
        || case when now() > pr.full_refund_by then ' This will count as a late cancellation.'
                else ' Cancel before ' || public.fmt_when(pr.full_refund_by) || ' to avoid a late cancellation.' end);
  end if;
  if s.paid_via = 'membership' then
    if pr.refund_policy = 'none' or now() > pr.cancel_by then
      return jsonb_build_object('status', s.status, 'pct', 0, 'amount_cents', 0, 'text',
        case pr.refund_policy
          when 'none' then 'This event keeps the membership practice when you cancel.'
          else 'This cancellation is after the no-refund cutoff, so the membership practice is used.'
        end);
    end if;
    return jsonb_build_object('status', s.status, 'pct', 100, 'amount_cents', 0,
      'text', 'Your membership practice is returned when you cancel.');
  end if;
  if s.paid_via in ('credit', 'credit_account') then
    if pr.refund_policy = 'none' or now() > pr.cancel_by then
      return jsonb_build_object('status', s.status, 'pct', 0, 'amount_cents', 0, 'text',
        case
          when s.paid_via = 'credit_account' then 'No account credit is returned. Canceling still frees your spot.'
          when pr.refund_policy = 'none' then 'This event keeps its practice credit when you cancel.'
          else 'This cancellation is after the no-refund cutoff, so the practice credit is used.'
        end);
    end if;
    if s.paid_via = 'credit' then
      return jsonb_build_object('status', s.status, 'pct', 100, 'amount_cents', 0,
        'text', 'Your used practice credit is returned when you cancel.');
    end if;
    pct := case when now() <= pr.full_refund_by then 100 else pr.late_refund_pct end;
    left_cents := (s.credit_cents * pct) / 100;
    return jsonb_build_object('status', s.status, 'pct', pct, 'amount_cents', left_cents, 'text',
      case when left_cents > 0 then to_char(left_cents / 100.0, 'FM$999999990.00')
        || ' is returned to your account balance.'
        else 'No account credit is returned. Canceling still frees your spot.' end);
  end if;
  if s.paid_via is distinct from 'stripe' then
    return jsonb_build_object('status', s.status, 'pct', 0, 'amount_cents', 0,
      'text', 'This spot has no card refund. It still frees your spot.');
  end if;
  if pr.refund_policy = 'none' then
    return jsonb_build_object('status', s.status, 'pct', 0, 'amount_cents', 0,
      'text', 'This ' || case when pr.kind = 'event' then 'event' else 'practice' end
        || ' has no refunds, so your payment is not refunded. It still frees your spot.');
  end if;
  if now() <= pr.cancel_by then
    pct := case when now() <= pr.full_refund_by then 100 else pr.late_refund_pct end;
    left_cents := case when s.refunded_at is not null or s.stripe_payment_intent is null then 0
      else least(s.amount_cents * pct / 100, greatest(s.amount_cents - public.refunded_so_far(s.stripe_payment_intent),
        0)) end;
    credit_text := case when s.credit_cents * pct / 100 > 0 then ' '
      || public.fmt_money(s.credit_cents * pct / 100) || ' is returned to your account balance.' else '' end;
    return jsonb_build_object('status',s.status,'pct',pct,'amount_cents',left_cents,'credit_cents',s.credit_cents * pct
      / 100,
      'text', (case when left_cents > 0 then case when pct=100 then 'Your ' || public.fmt_money(left_cents) ||
        ' is refunded to your card.'
        else 'You get ' || pct || '% back (' || public.fmt_money(left_cents) || ').' end
        else 'No further card refund is due.' end) || credit_text);
  end if;
  return jsonb_build_object('status', s.status, 'pct', 0, 'amount_cents', 0,
    'text', 'Refunds ended ' || to_char(pr.cancel_by at time zone 'America/Los_Angeles',
      'Dy Mon FMDD, FMHH12:MI AM')
      || ', so your payment is not refunded. It still frees your spot.');
end;
$_$;

CREATE OR REPLACE FUNCTION public.check_app_health() RETURNS text[]
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  base text; c record; good boolean; started text; over text; emails_fixed boolean := false;
begin
  -- Two runs at once would both tell admins.
  perform pg_advisory_xact_lock(hashtext('check_app_health'));

  select rtrim(decrypted_secret, '/') into base from vault.decrypted_secrets where name = 'project_url';
  for c in
    select w.name, w.url, h.request_id
    from (values ('site', (select site_url || '/' from public.settings)),
                 -- Refuses a GET with 405 from its own code, so the answer shows that functions run.
                 ('functions', base || '/functions/v1/stripe-webhook')) as w(name, url)
    left join public.app_health h on h.name = w.name
    where w.url is not null order by w.name desc
  loop
    select c.request_id is null or exists (
      select 1 from net._http_response r where r.id = c.request_id
        and case c.name when 'site' then r.status_code = 200 and r.content like '%app.js%'
                        else r.status_code = 405 end) into good;
    insert into public.app_health as h (name, request_id)
      values (c.name, net.http_get(url := c.url, timeout_milliseconds := 20000))
      on conflict (name) do update set request_id = excluded.request_id, checked_at = now(),
        failing = case when good then 0 else h.failing + 1 end;
  end loop;

  insert into public.app_health as h (name, failing)
    select n, case when n = any (wrong) then 2 else 0 end
    from public.app_problems() wrong, unnest(array['emails', 'errors', 'money', 'money_late', 'space']) n
    on conflict (name) do update set failing = excluded.failing, checked_at = now();

  with new as (
    update public.app_health set down_since = now() where failing >= 2 and down_since is null returning name
  )
  select string_agg(case name
      when 'site' then 'The site isn''t loading.'
      when 'functions' then 'The server functions aren''t answering, so paying and canceling may fail.'
      when 'emails' then 'Emails aren''t going out: one has waited over 30 minutes or was given up on.'
      when 'errors' then 'The app is failing on people''s phones: a burst of new errors in the last hour. '
        'See Coach tools, '
        'Reports.'
      when 'space' then 'The database is over 80% full. At 500 MB Supabase may stop the app.'
      when 'money' then 'The money check found a difference between Stripe and the app. See Coach tools, Reports.'
      else 'The nightly money check hasn''t run for over a day.' end, ' ' order by name)
    into started from new;
  with fixed as (
    update public.app_health set down_since = null where failing = 0 and down_since is not null returning name
  )
  select string_agg(case name when 'site' then 'the site' when 'functions' then 'the server functions'
      when 'emails' then 'emails' when 'errors' then 'the app on phones'
      when 'space' then 'database space' when 'money' then 'the money check' else 'the nightly money check' end,
      ', ' order by name),
    coalesce(bool_or(name = 'emails'), false)
    into over, emails_fixed from fixed;

  if started is not null then
    perform public.tell_admins('SF Tsunami app: something needs a look', started, true);
  end if;
  if over is not null then
    perform public.tell_admins('SF Tsunami app: working again', 'Working again: ' || over || '.', emails_fixed);
  end if;
  return (select coalesce(array_agg(name order by name), '{}') from public.app_health where down_since is not null);
end;
$$;

CREATE OR REPLACE FUNCTION public.claim_held_spot(p_signup uuid) RETURNS public.signups
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups; pr public.practices; st public.settings; v_practice uuid; price jsonb; owed text;
begin
  perform public.refuse_if_bookings_paused();
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select practice_id into v_practice from public.signups where id = p_signup and user_id = auth.uid();
  if not found then raise exception 'Signup not found.'; end if;
  select * into pr from public.practices where id = v_practice for update;
  if not found then raise exception 'Practice not found.'; end if;
  if pr.cancelled then raise exception 'This has been canceled.'; end if;
  select * into st from public.settings;
  if public.booking_closes_at(pr.id) <= now() then
    if pr.ends_at <= now() and st.late_booking_hours > 0 then
      raise exception 'Booking for this closed % after it started.',
        case when st.late_booking_hours % 24 = 0 then public.plural_text(st.late_booking_hours / 24, 'day')
             else public.plural_text(st.late_booking_hours, 'hour') end;
    end if;
    raise exception 'This has already ended.';
  end if;
  perform public.lock_membership_bucket(auth.uid(), pr.starts_at);
  select * into s from public.signups where id = p_signup and user_id = auth.uid() for update;
  if not found then raise exception 'Signup not found.'; end if;
  if s.status = 'confirmed' then return s; end if;
  if s.status <> 'pending' or s.hold_expires_at <= now() then
    raise exception 'This spot is no longer held for you.';
  end if;
  owed := public.owed_problem(s.user_id);   -- 027: a tab must be paid before claiming a held spot
  if owed is not null then raise exception '%', owed; end if;
  price := public.pricing_for(s.user_id, s.practice_id);
  if price ->> 'via' = 'blocked' then raise exception 'Your account cannot sign up right now. Talk to a coach.'; end if;
  if price ->> 'via' = 'stripe' then raise exception 'This one needs payment. Use Pay to claim.'; end if;
  update public.signups set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0, hold_expires_at = null,
    credit_id = (price ->> 'credit_id')::uuid
  where id = s.id returning * into s;
  return s;
end;
$$;

CREATE OR REPLACE FUNCTION public.claim_spot(p_practice uuid, p_role text) RETURNS public.signups
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare me public.profiles; pr public.practices; st public.settings; cap int; price jsonb; s public.signups; why text;
        bucket bigint;
begin
  perform public.refuse_if_bookings_paused();
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_role not in ('field', 'goalie') then raise exception 'Pick field or goalie.'; end if;
  select * into me from public.profiles where id = auth.uid();
  if not found then raise exception 'No profile for this account.'; end if;
  select * into st from public.settings;
  select * into pr from public.practices where id = p_practice for update;   -- serialises signups per practice
  if not found then raise exception 'Practice not found.'; end if;
  if pr.cancelled then raise exception 'This has been canceled.'; end if;
  -- 028: open until 3 days after the start (settings.late_booking_hours), or until the end if that is later.
  if public.booking_closes_at(p_practice) <= now() then
    if pr.ends_at <= now() and st.late_booking_hours > 0 then
      raise exception 'Booking for this closed % after it started.',
        case when st.late_booking_hours % 24 = 0 then public.plural_text(st.late_booking_hours / 24, 'day')
             else public.plural_text(st.late_booking_hours, 'hour') end;
    end if;
    raise exception 'This has already ended.';
  end if;
  for bucket in
    select distinct hashtextextended(
      user_id::text || ':' || to_char(pr.starts_at at time zone 'America/Los_Angeles', 'YYYY-MM'), 0
    ) from (
      select user_id from public.signups where practice_id = p_practice and status = 'waitlist'
      union select me.id
    ) affected
    union select hashtextextended('tsunami.dropins:' || me.id, 0)
    order by 1
  loop
    perform pg_advisory_xact_lock(bucket);
  end loop;
  -- Holds that have lapsed here, anyone's: cancel them as the hold worker would, and let the waitlist take those spots
  -- in order before this claim is decided.
  update public.signups
    set status = 'cancelled', cancelled_at = now(), hold_expires_at = null, cancel_reason = 'expired'
    where practice_id = p_practice and status = 'pending' and hold_expires_at <= now();
  if found then perform public.promote_waitlist(p_practice); end if;
  why := public.join_problem(me.id, p_practice);
  if why is not null then raise exception '%', why; end if;

  if exists (select 1 from public.signups where practice_id = p_practice and user_id = me.id
             and status in ('pending', 'confirmed', 'waitlist')) then
    raise exception 'You are already signed up for this.';
  end if;

  cap := case p_role when 'goalie' then pr.goalie_cap else pr.field_cap end;
  if public.spots_taken(p_practice, p_role) < cap then
    price := public.pricing_for(me.id, p_practice);
    if price ->> 'via' = 'stripe' then
      insert into public.signups (practice_id, user_id, role, status, amount_cents, hold_expires_at)
      values (p_practice, me.id, p_role, 'pending', (price ->> 'amount')::int,
              now() + make_interval(mins => st.hold_minutes))
      returning * into s;
      -- 029: account credit first; a hold it covers in full is confirmed at once.
      perform public.use_account_credit(s.id);
      select * into s from public.signups where id = s.id;
    else
      insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, credit_id)
      values (p_practice, me.id, p_role, 'confirmed', price ->> 'via', 0, (price ->> 'credit_id')::uuid)
      returning * into s;
    end if;
  elsif pr.starts_at <= now() then
    -- 028: nobody would be promoted from a waitlist once it has started (promote_waitlist), so don't start one.
    raise exception 'This one has started and is full.';
  else
    insert into public.signups (practice_id, user_id, role, status) values (p_practice, me.id, p_role, 'waitlist')
    returning * into s;
  end if;
  return s;
end;
$$;

CREATE OR REPLACE FUNCTION public.clear_test_mode_data(p_confirm text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'public', 'teamup'
    AS $_$
declare
  phrase constant text := 'CLEAR TEST-MODE DATA';
  go constant boolean := p_confirm is not distinct from phrase;
  live text; n int; gone jsonb := '{}'; doomed uuid[]; bought uuid[]; c record; restored int := 0; reset int;
  kept jsonb; review jsonb;
begin
  if p_confirm is not null and not go then
    raise exception 'To clear, pass exactly ''%''. Pass nothing to preview.', phrase;
  end if;

  -- Worth a look in Stripe's test dashboard first. None of it moves real money, so none of it stops the clearing.
  review := jsonb_build_object(
    'pending_coach_card_charges', (select count(*) from public.coach_charge_attempts where state = 'pending'),
    'refunds_still_owed', (select count(*) from public.refunds_due())
      + (select count(*) from public.tournament_refunds_due()),
    'open_booking_checkouts', (select count(*) from public.booking_checkout_reservations where params is not null),
    'test_script_accounts_left_in_place', (select count(*) from auth.users
      where lower(email) ~ '^tsunami-e2e-(player|coach|leaver|staff)-[0-9a-f]{6}@example[.]com$'));

  select s into live from (
    select stripe_session_id from public.signups union all select checkout_session_id from public.payments
    union all select stripe_session_id from public.pack_purchases union all select session_id from
      public.membership_checkout_attempts
    union all select stripe_session_id from public.recurring_checkouts union all select session_id from
      public.booking_checkout_reservations
    union all select session_id from public.signup_checkout_attempts) x(s)
  where s like 'cs\_live\_%' limit 1;
  if live is not null then
    raise exception 'Live-mode Checkouts are already recorded (%). This is only for clearing test mode before going '
      'live.', live;
  end if;

  begin
    select coalesce(array_agg(id), '{}') into doomed from public.signups where not coalesce(from_teamup, false);
    select coalesce(array_agg(user_id), '{}') into bought from public.memberships where source in ('stripe', 'once');

    -- Account credit: entries tied to a test booking, payment or pack, and money refunded to credit. Staff additions
    -- and removals stay, so credit spent on a test booking comes back.
    delete from public.account_credit
    where signup_id = any (doomed) or payment_id is not null or pack_purchase_id is not null
       or (reason in ('refund', 'used', 'returned') and signup_id is null);
    get diagnostics n = row_count; gone := gone || jsonb_build_object('account_credit_entries', n);

    delete from public.coach_charge_attempts; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('coach_card_charges', n);
    delete from public.discount_uses; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('discount_code_uses', n);
    delete from public.discount_code_tries; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('discount_code_tries', n);
    delete from public.refund_failures; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('refund_failures', n);
    delete from public.payments; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('payments_and_refunds', n);
    delete from public.tournament_payments; get diagnostics n = row_count;
    gone := gone || jsonb_build_object('tournament_payments', n);
    delete from public.checkout_refund_states; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('checkout_refund_states', n);
    delete from public.signup_checkout_attempts; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('booking_checkouts', n);
    delete from public.booking_checkout_reservations; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('booking_checkout_reservations', n);
    delete from public.membership_checkout_attempts; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('membership_checkouts', n);
    delete from public.recurring_checkouts; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('recurring_checkouts', n);
    delete from public.payment_failures; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('failed_renewals', n);

    delete from public.signups where id = any (doomed); get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('bookings', n);

    delete from public.rejected_pack_checkouts; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('rejected_pack_checkouts', n);
    delete from public.pack_purchases; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('bootcamp_packs', n);
    delete from public.credits where source = 'pack'; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('bootcamp_pack_sessions', n);

    delete from public.membership_pauses where user_id = any (bought) or stripe_subscription_id is not null;
    get diagnostics n = row_count; gone := gone || jsonb_build_object('membership_pauses', n);
    delete from public.memberships where source in ('stripe', 'once');
    get diagnostics n = row_count; gone := gone || jsonb_build_object('memberships_bought_here', n);
    -- A purchase replaces the membership row, so a TeamUp carry-over it replaced comes back from the TeamUp records.
    for c in select id, linked_user from teamup.customers where linked_user = any (bought) order by linked_at, id loop
      perform teamup.apply(c.id, c.linked_user);
    end loop;
    select count(*) into restored from public.memberships where user_id = any (bought) and source = 'teamup';

    delete from public.email_outbox where sent_at is null and (kind <> 'membership_ending' or user_id = any (bought));
    get diagnostics n = row_count; gone := gone || jsonb_build_object('unsent_emails', n);
    delete from public.push_outbox where sent_at is null; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('unsent_phone_alerts', n);
    delete from public.money_check_reviewed; get diagnostics n = row_count; gone := gone ||
      jsonb_build_object('money_check_reviews', n);
    delete from public.money_checks; get diagnostics n = row_count; gone := gone || jsonb_build_object('money_checks',
      n);

    update public.profiles set stripe_customer_id = null, card_charge_ok_at = null
    where stripe_customer_id is not null or card_charge_ok_at is not null;
    get diagnostics reset = row_count;

    kept := jsonb_build_object(
      'accounts', (select count(*) from public.profiles),
      'teamup_bookings', (select count(*) from public.signups),
      'memberships', coalesce((select jsonb_object_agg(source, k) from (select source, count(*) k from
        public.memberships group by 1) m), '{}'),
      'teamup_memberships_given_back', restored,
      'session_credits', coalesce((select jsonb_object_agg(source, k) from (select source, count(*) k from
        public.credits group by 1) m), '{}'),
      'account_credit_cents', (select coalesce(sum(cents), 0) from public.account_credit));

    if not go then
      raise exception using errcode = 'TSPRV', message = 'preview';
    end if;
  exception when sqlstate 'TSPRV' then
    -- Preview: everything above is undone; the counts are what clearing would do.
    null;
  end;

  if go then
    perform public.log_action(null, 'test_data_cleared', null, null,
      'Cleared test-mode bookings and payments before going live',
      jsonb_build_object('deleted', gone, 'stripe_details_cleared', reset, 'kept', kept, 'review', review));
  end if;
  return jsonb_build_object('mode', case when go then 'cleared' else 'preview' end, 'deleted', gone,
    'stripe_details_cleared', reset, 'kept', kept, 'review', review,
    'next', case when go then 'Done. Now set the live Stripe keys.'
                 else format('Nothing changed. To clear, run: select public.clear_test_mode_data(%L);', phrase) end);
end $_$;

CREATE OR REPLACE FUNCTION public.coach_add_player(
  p_practice uuid, p_user uuid, p_role text, p_how text DEFAULT 'owe'::text
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare pr public.practices; p public.profiles; st public.settings; s public.signups; price jsonb; via text;
        amt int := 0; owed boolean := false; code uuid; credit uuid;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  if p_how not in ('owe', 'manual', 'waive') then raise exception 'Pick owe, paid another way or no charge.'; end if;
  if p_how <> 'owe' and not public.is_admin() then
    raise exception 'Only an admin can mark this paid or free. Add them as owing and an admin can sort it out.';
  end if;
  if p_role not in ('field', 'goalie') then raise exception 'Pick field or goalie.'; end if;
  select * into pr from public.practices where id = p_practice for update;
  if not found then raise exception 'Practice not found.'; end if;
  if pr.cancelled then raise exception 'This was canceled.'; end if;
  if now() < public.checkin_opens(pr.starts_at) then
    raise exception '%', 'Check-in has not opened yet (30 minutes before the start). '
      || case when public.is_admin() then 'Use Invite so they can sign up themselves.'
              else 'Until then they can sign up themselves.' end;
  end if;
  if not public.is_admin() and now() > public.checkin_closes(pr.ends_at) then
    raise exception 'This ended more than a day ago. Ask an admin to add them.';
  end if;
  if p_role = 'goalie' and pr.goalie_cap = 0 then raise exception 'This has no goalie spots.'; end if;
  select * into p from public.profiles where id = p_user;
  if not found then raise exception 'No account for that player.'; end if;

  -- Lock order matches claim_spot / claim_held_spot: practices -> membership bucket -> signups.
  perform public.lock_membership_bucket(p_user, pr.starts_at);   -- 019
  select * into s from public.signups where practice_id = p_practice and user_id = p_user
    and status in ('pending', 'confirmed', 'waitlist') for update;
  if found and s.status = 'confirmed' then raise exception 'They are already on the list.'; end if;

  price := public.pricing_for(p_user, p_practice);
  via := price ->> 'via';
  if via = 'blocked' then raise exception 'Their account is blocked. Unblock them on the Members tab first.'; end if;
  if via = 'stripe' then
    if p_how = 'owe' then
      via := null; amt := (price ->> 'amount')::int; owed := true; code := (price ->> 'code_id')::uuid;
    elsif p_how = 'manual' then
      amt := (price ->> 'amount')::int; via := 'manual';
    else
      via := 'free';
    end if;
  elsif via = 'credit' then
    credit := (price ->> 'credit_id')::uuid;
  end if;

  if s.id is not null then
    -- On the waitlist, or holding a spot to pay for: this replaces that.
    update public.signups set status = 'confirmed', role = p_role, paid_via = via, amount_cents = amt,
        credit_id = credit, hold_expires_at = null, owed_since = case when owed then now() end,
        discount_code_id = code, added_by = auth.uid()
      where id = s.id returning * into s;
  else
    insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, credit_id, owed_since,
                                discount_code_id, added_by)
    values (p_practice, p_user, p_role, 'confirmed', via, amt, credit, case when owed then now() end, code, auth.uid())
    returning * into s;
  end if;

  if owed then
    select * into st from public.settings;
    perform public.queue_email(p_user, 'owed',
      'You owe ' || to_char(amt / 100.0, 'FM$999,990.00') || ' for ' || public.owed_label(s.id),
      'Hi ' || coalesce(nullif(p.first_name, ''), 'there') || ',' || E'\n\n'
        || 'A coach added you to ' || public.session_label(p_practice) || '. You owe '
        || to_char(amt / 100.0, 'FM$999,990.00') || '.' || E'\n\n'
        || 'Pay here: ' || st.site_url || '/?pay=' || s.id, p_practice);
  end if;

  return jsonb_build_object('signup_id', s.id, 'via', coalesce(via, 'owe'), 'amount', amt,
    'name', trim(p.first_name || ' ' || p.last_name),
    'card_ok', p.card_charge_ok_at is not null and p.stripe_customer_id is not null,
    'plan', price ->> 'plan', 'credits_left', price -> 'credits_left');
end;
$_$;

CREATE OR REPLACE FUNCTION public.coach_cancel_club_event(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare e public.club_events;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  perform public.require_feature('club_events', 'Club events');
  update public.club_events set cancelled_at = now() where id = p_id and cancelled_at is null returning * into e;
  if not found then return; end if;
  if e.starts_at > now() then
    perform public.queue_push(r.user_id, 'club_event', 'Canceled: ' || e.title,
      to_char(e.starts_at at time zone 'America/Los_Angeles', 'FMDay, FMMonth FMDD') || ' is canceled.', '/#events')
      from public.event_rsvps r where r.event_id = e.id;
  end if;
  perform public.log_action(auth.uid(), 'club_event', null, null, 'Canceled the event ' || e.title);
end;
$$;

CREATE OR REPLACE FUNCTION public.coach_cancel_staff_invite(p_email text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare e text := lower(btrim(coalesce(p_email, '')));
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  delete from public.staff_invites where email = e;
  if found then
    perform public.log_action(auth.uid(), 'role', null, null, 'Canceled staff access waiting for ' || e);
  end if;
end;
$$;

CREATE OR REPLACE FUNCTION public.coach_crisis_cancel_practice(
  p_practice uuid, p_pivot_note text DEFAULT NULL::text,
  p_pin_until timestamp with time zone DEFAULT NULL::timestamp with time zone, p_publish boolean DEFAULT true
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  pr public.practices; note text := nullif(btrim(p_pivot_note), '');
  headline text; message text; recipient uuid; until timestamptz; queued integer := 0; result jsonb;
begin
  if not public.is_staff() then raise exception 'Staff only. Sign in with two-step verification.'; end if;
  if char_length(note) > 500 then raise exception 'Keep the pivot note to 500 characters.'; end if;
  select * into pr from public.practices where id = p_practice for update;
  if not found then raise exception 'Practice not found.'; end if;
  if pr.cancelled then return jsonb_build_object('already', true); end if;
  if pr.kind = 'event' or pr.ends_at <= now() then raise exception 'Choose an upcoming pool session.'; end if;
  until := coalesce(p_pin_until, pr.ends_at + interval '2 hours');
  if coalesce(p_publish, true) and (until <= now() or until > pr.ends_at + interval '2 hours') then
    raise exception 'Choose a future banner cutoff no later than two hours after practice ends.';
  end if;
  headline := 'Pool closed: ' || public.session_label(pr.id);
  message := 'Practice is canceled. If you paid for this practice, you will receive a full refund.';
  if note is not null then message := message || E'\n\n' || note; end if;
  -- Record a crisis even if staff opt out of a public pin. The cancellation trigger uses the row
  -- to avoid also sending a routine push. Both the cancellation and the outbox inserts are atomic.
  insert into public.club_alerts (practice_id, title, pivot_note, pin_until)
    values (pr.id, headline, note, case when coalesce(p_publish, true) then until else now() end);
  for recipient in select distinct user_id from public.signups
    where practice_id = pr.id and status in ('confirmed', 'waitlist')
  loop
    perform public.queue_email(recipient, 'pool_closure', headline, message, pr.id);
    perform public.queue_push(recipient, 'pool_closure', headline, coalesce(note, message), '/#practices');
    queued := queued + 1;
  end loop;
  result := practice_scheduling.cancel_practice_impl(pr.id, auth.uid());
  -- pg_net delivers after commit. The existing scheduled workers retry if an immediate request fails.
  begin
    perform public.request_push_send();
    perform public.request_email_send();
  exception when others then
    raise warning 'Pool closure dispatch will retry on the next scheduled send: %', sqlstate;
  end;
  return jsonb_build_object(
    'notified', queued,
    'refunds_queued', jsonb_array_length(result -> 'refunds'),
    'signup_ids', coalesce(
      (select jsonb_agg(r ->> 'signup_id') from jsonb_array_elements(result -> 'refunds') r),
      '[]'::jsonb
    )
  );
end;
$$;

CREATE OR REPLACE FUNCTION public.coach_mark_paid(p_signup uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups; pr public.practices; cap int; taken int;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  -- The practice first, then the signup (011's order).
  select * into pr from public.practices where id = (select practice_id from public.signups where id = p_signup) for
    update;
  select * into s from public.signups where id = p_signup for update;
  if not found then return; end if;
  if s.status in ('pending', 'waitlist') then
    if pr.cancelled then raise exception 'This has been canceled.'; end if;
    cap := case s.role when 'goalie' then pr.goalie_cap else pr.field_cap end;
    taken := public.spots_taken(s.practice_id, s.role);
    if s.status = 'pending' and s.hold_expires_at > now() then taken := taken - 1; end if;
    if taken >= cap then raise exception 'The % list is full.', s.role; end if;
  end if;
  update public.signups set status = 'confirmed', paid_via = 'manual', hold_expires_at = null, owed_since = null
    where id = p_signup
      and (status in ('pending', 'waitlist') or (status = 'confirmed' and owed_since is not null and paid_via is null));
end;
$$;

CREATE OR REPLACE FUNCTION public.coach_set_complimentary(
  p_user uuid, p_on boolean, p_note text, p_grant_reason text DEFAULT NULL::text
) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare m public.memberships; cur public.plans; comp uuid;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'No such player.'; end if;
  select id into comp from public.plans where billing = 'coach' order by sort limit 1;
  select * into m from public.memberships where user_id = p_user for update;
  select * into cur from public.plans where id = m.plan_id;
  if p_on then
    if m.user_id is not null and m.plan_id is distinct from comp and public.member_covers(p_user, now()) then
      raise exception 'They have a paid membership until %. Cancel it first (Stripe or Payments) or wait until it '
        'ends.',
        coalesce(to_char(m.current_period_end at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY'), 'it is canceled');
    end if;
    insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end,
      cancel_at_period_end,
                                    source, note, granted_by, grant_reason, updated_at)
      values (p_user, comp, null, 'active', null, false, 'coach', coalesce(p_note, ''), auth.uid(),
        nullif(coalesce(p_grant_reason, case when m.plan_id = comp and m.status = 'active' then m.grant_reason end),
          ''), now())
      on conflict (user_id) do update set plan_id = comp, stripe_subscription_id = null, status = 'active',
        current_period_end = null, cancel_at_period_end = false, source = 'coach', note = coalesce(p_note, ''),
        granted_by = auth.uid(), grant_reason = excluded.grant_reason, reminded_at = null, updated_at = now();
    perform public.membership_activated(p_user);
  else
    if m.plan_id is distinct from comp or m.status <> 'active' then raise exception 'They are not on Complimentary.';
      end if;
    update public.memberships set status = 'canceled', current_period_end = now(), note = coalesce(nullif(p_note,
      ''), note),
      updated_at = now() where user_id = p_user;
  end if;
end;
$$;

CREATE OR REPLACE FUNCTION public.practice_to_push() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare u uuid; kind text; title text; body text;
begin
  if old.cancelled and not new.cancelled then
    update public.club_alerts set pin_until = now() where practice_id = new.id and pin_until > now();
  end if;
  if new.ends_at <= now() then return null; end if;
  if new.cancelled and not old.cancelled then
    if exists (select 1 from public.club_alerts where practice_id = new.id and created_at = now()) then return null; end
      if;
    kind := 'practice_cancelled'; title := 'Canceled: ' || public.session_label(new.id);
    body := 'This session is canceled. If you paid for it, that comes back in full.';
  elsif not new.cancelled and (old.starts_at, old.ends_at, old.title, old.address)
                               is distinct from (new.starts_at, new.ends_at, new.title, new.address) then
    kind := 'practice_changed'; title := 'Changed: ' || public.session_label(new.id);
    body := 'It is now ' || to_char(new.starts_at at time zone 'America/Los_Angeles',
      'FMDy FMMon FMDD "at" FMHH12:MI AM')
            || ' at ' || new.title || '.';
  else
    return null;
  end if;
  for u in select distinct s.user_id from public.signups s
           where s.practice_id = new.id and s.status in ('pending', 'confirmed', 'waitlist') loop
    perform public.queue_push(u, kind, title, body, '/#practices');
  end loop;
  return null;
end;
$$;

CREATE OR REPLACE FUNCTION public.process_teamup_import_queue() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    SET statement_timeout TO '5min'
    SET lock_timeout TO '5s'
    AS $$
declare target_id uuid; actor uuid; err_msg text;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('teamup-import-worker', 0)) then return; end if;
  update teamup.import_worker_config set last_worker_run_at = clock_timestamp() where singleton;
  select id, imported_by into target_id, actor from teamup.import_runs
    where status = 'queued' order by created_at for update skip locked limit 1;
  if target_id is null then return; end if;
  update teamup.import_runs set status = 'publishing' where id = target_id;
  begin
    if actor is null then raise exception 'The coach who started this import is no longer available.'; end if;
    perform set_config('request.jwt.claim.sub', actor::text, true);
    perform set_config('request.jwt.claims',
      jsonb_build_object('sub', actor, 'role', 'authenticated', 'aal', 'aal2')::text, true);
    perform teamup.publish_import(target_id);
  exception
    when query_canceled then
      update teamup.import_runs set status = 'failed',
        failure =
          'The database canceled publication. No reports were changed; upload again or contact an administrator.'
        where id = target_id;
      delete from teamup.import_chunks ic where ic.run_id = target_id;
    when others then
      get stacked diagnostics err_msg = message_text;
      update teamup.import_runs set status = 'failed', failure = left(coalesce(err_msg, 'Import publication failed.'),
        1000)
        where id = target_id;
      delete from teamup.import_chunks ic where ic.run_id = target_id;
  end;
end;
$$;

CREATE OR REPLACE FUNCTION public.profile_missing(p_user uuid) RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
  select array_remove(array[
    case when trim(coalesce(p.first_name, '')) = '' then 'first name' end,
    case when trim(coalesce(p.last_name, '')) = '' then 'last name' end,
    case when length(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g')) not between 10 and 15 then 'phone number'
      end,
    case when p.birthday is null or p.birthday > current_date or p.birthday < date '1900-01-01' then 'date of birth'
      end,
    case when trim(coalesce(p.gender, '')) = '' then 'gender' end,
    case when trim(coalesce(p.pronouns, '')) = '' then 'pronouns' end,
    case when trim(coalesce(p.address_line1, '')) = '' then 'street address' end,
    case when trim(coalesce(p.city, '')) = '' then 'city' end,
    case when trim(coalesce(p.region, '')) = '' then 'state' end,
    case when trim(coalesce(p.postcode, '')) = '' then 'ZIP code' end,
    case when trim(coalesce(p.country, '')) = '' then 'country' end,
    case when trim(coalesce(p.emergency_name, '')) = '' then 'emergency contact name' end,
    case when length(regexp_replace(coalesce(p.emergency_phone, ''), '\D', '', 'g')) not between 10 and 15
         then 'emergency contact phone number' end,
    case when trim(coalesce(p.emergency_relationship, '')) = '' then 'emergency contact relationship' end,
    case when coalesce(p.usaw_number, '') !~ '^\d{6,7}$' then 'USA Water Polo number (6 or 7 digits)' end,
    case when p.usaw_expires is null then 'USA Water Polo membership expiration date' end
  ], null)
  from public.profiles p where p.id = p_user;
$_$;

CREATE OR REPLACE FUNCTION public.staff_check_in(p_signup uuid, p_here boolean) RETURNS timestamp with time zone
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups; pr public.practices;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  select * into s from public.signups where id = p_signup for update;
  if not found then raise exception 'Signup not found.'; end if;
  select * into pr from public.practices where id = s.practice_id;
  if s.status <> 'confirmed' then raise exception 'They are not on the list. Use Add walk-in.'; end if;
  if pr.cancelled then raise exception 'This was canceled.'; end if;
  if now() < public.checkin_opens(pr.starts_at) then raise exception 'Check-in opens 30 minutes before the start.'; end
    if;
  if now() > public.checkin_closes(pr.ends_at) then raise exception 'Check-in closed a day after this ended.'; end if;
  if p_here then
    update public.signups set checked_in_at = coalesce(checked_in_at, now()),
        checked_in_by = case when checked_in_at is null then auth.uid() else checked_in_by end, no_show = false
      where id = s.id returning * into s;
  else
    update public.signups set checked_in_at = null, checked_in_by = null where id = s.id returning * into s;
  end if;
  return s.checked_in_at;
end;
$$;

CREATE OR REPLACE FUNCTION public.staff_set_teams(p_teams jsonb, p_expected jsonb DEFAULT NULL::jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare k text; v text; n int := 0; s public.signups; pr public.practices;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  if jsonb_typeof(p_teams) is distinct from 'object' then raise exception 'Nothing to change.'; end if;
  -- Lock practices before signups, matching venue changes and cancellations.
  perform 1 from public.practices
    where id in (select practice_id from public.signups where id in
      (select key::uuid from jsonb_each(p_teams)))
    order by id for share;
  for k, v in select key, value #>> '{}' from jsonb_each(p_teams) order by key loop   -- in order, so two coaches
    can't deadlock
    if v is not null and v not in ('black', 'blue', 'white', 'orange', 'brown', 'green') then
      raise exception 'Pick black, blue, white, orange, brown or green.';
    end if;
    select * into s from public.signups where id = k::uuid for update;
    if not found or s.status <> 'confirmed' then raise exception 'Only people on the list can be put on a team.'; end
      if;
    if p_expected is not null and (not (p_expected ? k) or s.team is distinct from (p_expected ->> k)) then
      raise exception 'Teams changed. Check the latest roster and try again.';
    end if;
    if s.role = 'goalie' and v is not null then raise exception 'Goalies don''t get a team.'; end if;
    select * into pr from public.practices where id = s.practice_id;
    if pr.cancelled or now() > public.checkin_closes(pr.ends_at) then raise exception 'This one is closed.'; end if;
    if v is not null and not (v = any(pr.team_colors)) then
      raise exception 'That cap color is unavailable at this pool.';
    end if;
    update public.signups set team = v where id = s.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

CREATE OR REPLACE FUNCTION public.take_event_shift(p_shift uuid, p_take boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare me uuid := auth.uid(); v_event uuid; s public.event_shifts; e public.club_events;
begin
  if not exists (select 1 from public.profiles where id = me and closed_at is null) then
    raise exception 'Sign in to take a shift.';
  end if;
  perform public.require_feature('club_events', 'Club events');
  select event_id into v_event from public.event_shifts where id = p_shift;
  if not found then raise exception 'That shift is gone. Reload the page.'; end if;
  select * into e from public.club_events where id = v_event for share;
  if not found then raise exception 'That event is gone. Reload the page.'; end if;
  select * into s from public.event_shifts where id = p_shift and event_id = v_event for update;
  if not found then raise exception 'That shift is gone. Reload the page.'; end if;
  if e.ends_at <= now() then raise exception 'That event is over.'; end if;
  if not coalesce(p_take, false) then
    delete from public.event_shift_people where shift_id = s.id and user_id = me;
    return;
  end if;
  if e.cancelled_at is not null then raise exception 'That event is canceled.'; end if;
  if exists (select 1 from public.event_shift_people where shift_id = s.id and user_id = me) then return; end if;
  if (select count(*) from public.event_shift_people where shift_id = s.id) >= s.slots then
    raise exception 'That shift is full.';
  end if;
  insert into public.event_shift_people (shift_id, user_id) values (s.id, me);
  insert into public.event_rsvps (event_id, user_id) values (e.id, me) on conflict do nothing;
end;
$$;
