--
-- PostgreSQL database dump
--

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: practice_scheduling; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA practice_scheduling;

--
-- Name: teamup; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA teamup;

--
-- Name: usawp; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA usawp;

--
-- Name: pgcrypto; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;

--
-- Name: EXTENSION pgcrypto; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pgcrypto IS 'cryptographic functions';

--
-- Name: app_role; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.app_role AS ENUM (
    'player',
    'coach',
    'admin'
);

--
-- Name: signup_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.signup_status AS ENUM (
    'pending',
    'confirmed',
    'waitlist',
    'cancelled'
);

--
-- Name: cancel_practice_impl(uuid, uuid); Type: FUNCTION; Schema: practice_scheduling; Owner: -
--

CREATE FUNCTION practice_scheduling.cancel_practice_impl(p_practice uuid, p_actor uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pr public.practices; refunds jsonb;
begin
  perform public.set_actor(p_actor);
  select * into pr from public.practices where id = p_practice for update;
  if not found then raise exception 'Practice not found.'; end if;
  update public.practices set cancelled = true where id = p_practice;
  select coalesce(jsonb_agg(jsonb_build_object('signup_id', id, 'payment_intent', stripe_payment_intent,
                                               'amount', amount_left, 'user_id', user_id)), '[]'::jsonb)
    into refunds
    from (select s.*, s.amount_cents - public.refunded_so_far(s.stripe_payment_intent) as amount_left
          from public.signups s
          where s.practice_id = p_practice and s.status = 'confirmed' and s.paid_via = 'stripe'
            and s.stripe_payment_intent is not null and s.refunded_at is null) x
    where amount_left > 0;
  update public.signups set status = 'cancelled', cancelled_at = now(), late_cancel = false, hold_expires_at = null,
      cancel_reason = 'practice_cancelled',
      refund_pct = case when status = 'confirmed' and paid_via in ('stripe', 'membership', 'credit', 'credit_account')
        then 100 end
    where practice_id = p_practice and status in ('pending', 'confirmed', 'waitlist');
  return jsonb_build_object('refunds', refunds);
end;
$$;

--
-- Name: occupied(uuid); Type: FUNCTION; Schema: practice_scheduling; Owner: -
--

CREATE FUNCTION practice_scheduling.occupied(p_practice uuid) RETURNS TABLE(field_taken integer, goalie_taken integer)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select public.spots_taken(p_practice, 'field'), public.spots_taken(p_practice, 'goalie')
  where public.is_admin();
$$;

--
-- Name: accept_agreement(uuid, integer[], boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.accept_agreement(p_agreement uuid, p_checked integer[] DEFAULT NULL::integer[], p_on_trial boolean DEFAULT NULL::boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare a public.agreements; st text[]; choice boolean;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select * into a from public.current_agreements where id = p_agreement;
  if not found then raise exception 'That is not the current version. Reload the page.'; end if;
  if cardinality(a.trial_statements) > 0 then
    if p_on_trial is null then raise exception 'Choose whether you have a USA Water Polo membership or a trial.'; end if;
    choice := p_on_trial;
    st := case when p_on_trial then a.trial_statements else a.statements end;
  else
    st := a.statements;
  end if;
  if cardinality(st) > 0
     and not (array(select generate_series(1, cardinality(st))) <@ coalesce(p_checked, '{}')) then
    raise exception 'Tick each statement to accept.';
  end if;
  insert into public.agreement_acceptances (user_id, agreement_id, on_trial) values (auth.uid(), a.id, choice) on conflict do nothing;
  if a.kind = 'code_of_conduct' then
    update public.profiles set code_of_conduct_at = coalesce(code_of_conduct_at, now()) where id = auth.uid();
  end if;
end;
$$;

--
-- Name: account_balance(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.account_balance(p_user uuid) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select greatest(0, public.teamup_credit_cents(p_user)
                     + coalesce((select sum(cents) from public.account_credit where user_id = p_user), 0))::int;
$$;

--
-- Name: account_closing(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.account_closing(p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  pf public.profiles; n int; owed int; owed_n int; left_n int; m record;
  blockers text[] := '{}'; warnings text[] := '{}';
  today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  select * into pf from public.profiles where id = p_user;
  if not found then raise exception 'No such account.'; end if;
  if pf.closed_at is not null then
    return jsonb_build_object('closed', true, 'blockers', '[]'::jsonb, 'warnings', '[]'::jsonb);
  end if;

  if pf.role in ('admin', 'coach') then
    blockers := blockers || 'Staff can''t close their account. Ask an admin to make you a player first.'::text;
  end if;
  select count(*) into n from public.signups s join public.practices pr on pr.id = s.practice_id
  where s.user_id = p_user and s.status in ('pending', 'confirmed', 'waitlist')
    and not pr.cancelled and pr.starts_at > now();
  if n > 0 then
    blockers := blockers || format('You''re signed up for %s upcoming %s. Cancel %s first, '
                                   'so any refund comes back to you.',
                                   n, case when n = 1 then 'session' else 'sessions' end,
                                   case when n = 1 then 'it' else 'them' end);
  end if;
  select count(*) into n from public.tournament_players tp join public.tournaments tt on tt.id = tp.tournament_id
  where tp.user_id = p_user and tp.answer = 'in' and tt.starts_on > today;
  if n > 0 then
    blockers := blockers || format('You answered In for %s upcoming %s. Change your answer to Out first.',
                                   n, case when n = 1 then 'tournament' else 'tournaments' end);
  end if;
  select count(*), coalesce(sum(s.amount_cents), 0)::int into owed_n, owed from public.signups s
  where s.user_id = p_user and s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null
    and s.amount_cents > 0;
  if owed_n > 0 then
    blockers := blockers || format('You owe %s for %s %s you attended. Pay it first.', public.fmt_money(owed), owed_n,
                                   case when owed_n = 1 then 'session' else 'sessions' end);
  end if;

  select ms.*, pl.name as plan_name, pl.billing into m
  from public.memberships ms join public.plans pl on pl.id = ms.plan_id
  where ms.user_id = p_user and ms.status in ('active', 'past_due')
    and coalesce(ms.current_period_end, 'infinity') > now();
  if found then
    if m.billing = 'coach' then
      warnings := warnings || 'Your Complimentary plan ends.'::text;
    else
      warnings := warnings || format('Your %s membership ends now%s, with no refund for the time left.%s', m.plan_name,
        case when m.current_period_end is null then ''
             else ' (it would have run through ' ||
               to_char((m.current_period_end - interval '1 minute') at time zone 'America/Los_Angeles',
                       'FMMon FMDD, YYYY') || ')' end,
        case when m.stripe_subscription_id is not null and not m.cancel_at_period_end
             then ' It won''t renew.' else '' end);
    end if;
  end if;
  select coalesce(sum(public.credits_left(c.id)), 0)::int into left_n from public.credits c
  where c.user_id = p_user and (c.expires_on is null or c.expires_on >= today);
  if left_n > 0 then
    warnings := warnings || format('Your %s unused %s will be lost.', left_n,
                                   case when left_n = 1 then 'credit' else 'credits' end);
  end if;

  return jsonb_build_object('closed', false, 'blockers', to_jsonb(blockers), 'warnings', to_jsonb(warnings));
end;
$$;

--
-- Name: account_credit_of(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.account_credit_of(p_user uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select jsonb_build_object(
    'balance', public.account_balance(p_user),
    'teamup_cents', public.teamup_credit_cents(p_user),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('id', ac.id, 'cents', ac.cents, 'reason', ac.reason, 'note', ac.note,
                                                             'created_at', ac.created_at, 'payment_id', ac.payment_id,
                                                             'signup_id', ac.signup_id)
                                          order by ac.created_at desc, ac.id desc)
                         from public.account_credit ac where ac.user_id = p_user), '[]'::jsonb));
$$;

--
-- Name: activity_trigger(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.activity_trigger() RETURNS trigger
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
    "max_uses": "use limit", "for_practices": "for practices", "plan_ids": "plans", "active": "active", "note": "note"}';
  plan_labels jsonb := '{"name": "name", "amount_cents": "price", "interval": "billing interval",
    "interval_count": "intervals", "practices_per_month": "practices a month", "active": "on sale", "sort": "order",
    "billing": "billing", "duration_days": "days", "covers": "covers"}';
  tier_labels jsonb := '{"name": "name", "sort": "order", "can_sign_up": "can sign up", "practice_fee_cents": "practice price",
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
  if not exists (select 1 from public.profiles where id = actor and role in ('admin', 'coach')) then return null; end if;

  begin
    if tg_table_schema = 'public' and tg_table_name = 'practices' then
      practice := (r ->> 'id')::uuid;
      label := coalesce(public.session_label(practice), r ->> 'title');
      if tg_op = 'INSERT' then
        perform public.log_action(actor, 'practice_added', null, practice, 'Added ' || label);
      elsif (n ->> 'cancelled')::boolean and not (o ->> 'cancelled')::boolean then
        perform public.log_action(actor, 'practice_cancelled', null, practice, 'Cancelled ' || label);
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
            when n ->> 'paid_via' = 'manual' then 'paid ' || public.fmt_money((n ->> 'amount_cents')::int) || ' in person'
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
          case n ->> 'role' when 'admin' then 'Made ' || who || ' an admin' when 'coach' then 'Made ' || who || ' a coach (attendance only)' else 'Made ' || who || ' a player (no staff access)' end);
      end if;
      if (n ->> 'tier_id') is distinct from (o ->> 'tier_id') or (n ->> 'tier_until') is distinct from (o ->> 'tier_until') then
        select name into t_old from public.tiers where id = (o ->> 'tier_id')::uuid;
        select name into t_new from public.tiers where id = (n ->> 'tier_id')::uuid;
        if exists (select 1 from public.tiers where id = (n ->> 'tier_id')::uuid and not can_sign_up) then
          perform public.log_action(actor, 'blocked', subject, null, 'Blocked ' || who
            || case when coalesce(n ->> 'tier_note', '') <> '' then ': ' || (n ->> 'tier_note') else '' end);
        elsif exists (select 1 from public.tiers where id = (o ->> 'tier_id')::uuid and not can_sign_up) and n ->> 'tier_id' is null then
          perform public.log_action(actor, 'unblocked', subject, null, 'Unblocked ' || who);
        elsif n ->> 'tier_id' is null then
          perform public.log_action(actor, 'tier', subject, null, 'Took ' || who || ' off the ' || coalesce(t_old, '') || ' tier');
        else
          perform public.log_action(actor, 'tier', subject, null, 'Put ' || who || ' on the ' || t_new || ' tier'
            || case when n ->> 'tier_until' is not null then ' until ' || (n ->> 'tier_until') else '' end);
        end if;
      end if;
      select string_agg(distinct f.value #>> '{}', ', ') into fields
        from jsonb_each(person_fields) f where (o -> f.key) is distinct from (n -> f.key);
      if fields is not null then
        perform public.log_action(actor, 'profile_edited', subject, null, 'Changed ' || who || '''s details: ' || fields);
      end if;

    elsif tg_table_name = 'memberships' then
      subject := (r ->> 'user_id')::uuid;
      if subject = actor then return null; end if;
      who := public.person_name(subject);
      select coalesce(name, 'membership') into t_new from public.plans where id = (r ->> 'plan_id')::uuid;
      t_new := coalesce(t_new, 'membership');
      if n ->> 'source' = 'coach' and n ->> 'status' = 'active'
         and (tg_op = 'INSERT' or o ->> 'status' <> 'active' or (o ->> 'plan_id') is distinct from (n ->> 'plan_id')) then
        perform public.log_action(actor, 'comp_on', subject, null, 'Gave ' || who || ' the ' || t_new || ' plan'
          || case when coalesce(n ->> 'note', '') <> '' then ': ' || (n ->> 'note') else '' end);
      elsif tg_op = 'UPDATE' and o ->> 'source' = 'coach' and o ->> 'status' = 'active' and n ->> 'status' <> 'active' then
        perform public.log_action(actor, 'comp_off', subject, null, 'Ended ' || who || '''s ' || t_new || ' plan');
      elsif n ->> 'source' = 'teamup' and (tg_op = 'INSERT' or (o ->> 'current_period_end') is distinct from (n ->> 'current_period_end')) then
        perform public.log_action(actor, 'teamup_membership', subject, null, 'Carried over ' || who || '''s TeamUp '
          || t_new || coalesce(' until ' || to_char((n ->> 'current_period_end')::timestamptz at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY'), ''));
      elsif tg_op = 'UPDATE' and ((o ->> 'status') is distinct from (n ->> 'status')
                                  or (o ->> 'current_period_end') is distinct from (n ->> 'current_period_end')) then
        perform public.log_action(actor, 'membership', subject, null, 'Changed ' || who || '''s ' || t_new || ' membership: '
          || concat_ws('; ',
               case when (o ->> 'status') is distinct from (n ->> 'status') then 'status ' || (o ->> 'status') || ' → ' || (n ->> 'status') end,
               case when (o ->> 'current_period_end') is distinct from (n ->> 'current_period_end')
                    then 'ends ' || public.fmt_when((n ->> 'current_period_end')::timestamptz) end));
      end if;

    elsif tg_table_name = 'credits' then
      subject := (r ->> 'user_id')::uuid;
      if subject = actor then return null; end if;
      who := public.person_name(subject);
      if tg_op = 'INSERT' then
        perform public.log_action(actor, case when r ->> 'source' = 'teamup' then 'teamup_credits' else 'credits_given' end, subject, null,
          case when r ->> 'source' = 'teamup' then 'Carried over ' || who || '''s TeamUp pack: ' else 'Gave ' || who || ' ' end
          || (r ->> 'granted') || ' ' || array_to_string(array(select jsonb_array_elements_text(r -> 'kinds')), '/') || ' credit'
          || case when (r ->> 'granted')::int = 1 then '' else 's' end
          || case when coalesce(r ->> 'note', '') <> '' and r ->> 'source' <> 'teamup' then ': ' || (r ->> 'note') else '' end);
      elsif tg_op = 'DELETE' then
        perform public.log_action(actor, 'credits_removed', subject, null, 'Removed ' || who || '''s unused credits ('
          || (r ->> 'granted') || ')');
      elsif (n ->> 'granted')::int < (o ->> 'granted')::int then
        perform public.log_action(actor, 'credits_taken_back', subject, null, 'Took back '
          || ((o ->> 'granted')::int - (n ->> 'granted')::int) || ' of ' || who || '''s unused credits');
      end if;

    elsif tg_table_name = 'settings' then
      changes := public.describe_changes(o, n, set_labels);
      if changes is not null then perform public.log_action(actor, 'settings', null, null, 'Changed settings: ' || changes); end if;

    elsif tg_table_name in ('plans', 'tiers', 'venues', 'discount_codes') then
      label := case tg_table_name when 'plans' then 'plan ' when 'tiers' then 'tier ' when 'venues' then 'pool '
                                  else 'discount code ' end || coalesce(r ->> 'name', r ->> 'code', '');
      if tg_op = 'INSERT' then
        perform public.log_action(actor, tg_table_name || '_added', null, null, 'Added ' || label
          || case when tg_table_name = 'discount_codes' then ' (' || (r ->> 'percent_off') || '% off)' else '' end);
      elsif tg_op = 'DELETE' then
        perform public.log_action(actor, tg_table_name || '_removed', null, null, 'Removed ' || label);
      else
        changes := public.describe_changes(o, n, case tg_table_name when 'plans' then plan_labels when 'tiers' then tier_labels
                                                   when 'venues' then venue_labels else code_labels end);
        if changes is not null then
          perform public.log_action(actor, tg_table_name || '_edited', null, null, 'Changed ' || label || ': ' || changes);
        end if;
      end if;

    elsif tg_table_name = 'agreements' then
      if tg_op = 'INSERT' then
        perform public.log_action(actor, 'agreement_published', null, null, 'Published ' || (r ->> 'title') || ' (version '
          || (r ->> 'version') || ')');
      elsif tg_op = 'UPDATE' and ((o ->> 'title') is distinct from (n ->> 'title') or (o ->> 'body') is distinct from (n ->> 'body')
                                  or (o ->> 'url') is distinct from (n ->> 'url')) then
        perform public.log_action(actor, 'agreement_edited', null, null, 'Edited the wording of ' || (r ->> 'title') || ' (version '
          || (r ->> 'version') || ')');
      end if;

    elsif tg_table_name = 'invites' then
      subject := (r ->> 'user_id')::uuid;
      practice := (r ->> 'practice_id')::uuid;
      perform public.log_action(actor, case when tg_op = 'DELETE' then 'uninvited' else 'invited' end, subject, practice,
        case when tg_op = 'DELETE' then 'Took back ' || public.person_name(subject) || '''s invite to '
             else 'Invited ' || public.person_name(subject) || ' to ' end || public.session_label(practice));

    elsif tg_table_schema = 'teamup' and tg_table_name = 'imports' and tg_op = 'INSERT' then
      perform public.log_action(actor, 'teamup_import', null, null, 'Imported the TeamUp ' || replace(r ->> 'kind', '_', ' ')
        || ' file' || coalesce(' ' || nullif(r ->> 'file_name', ''), ''));   -- rows arrive in batches afterwards

    elsif tg_table_schema = 'teamup' and tg_table_name = 'customers' and tg_op = 'UPDATE' then
      if (o ->> 'linked_user') is distinct from (n ->> 'linked_user') then
        if n ->> 'linked_user' is not null then
          perform public.log_action(actor, 'teamup_linked', (n ->> 'linked_user')::uuid, null,
            'Connected TeamUp history for ' || coalesce(n ->> 'name', 'a TeamUp person') || ' to ' || public.person_name((n ->> 'linked_user')::uuid));
        else
          perform public.log_action(actor, 'teamup_unlinked', (o ->> 'linked_user')::uuid, null,
            'Disconnected TeamUp history for ' || coalesce(o ->> 'name', 'a TeamUp person') || ' from ' || public.person_name((o ->> 'linked_user')::uuid));
        end if;
      end if;
      if (o ->> 'email') is distinct from (n ->> 'email') then
        perform public.log_action(actor, 'teamup_email', null, null, 'Set the email for TeamUp person ' || coalesce(n ->> 'name', ''));
      end if;
    end if;
  exception when others then
    raise warning 'activity log skipped (%): %', tg_table_name, sqlerrm;
  end;
  return null;
end;
$$;

--
-- Name: admin_deferred_revenue(date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_deferred_revenue(p_as_of date) RETURNS TABLE(plan text, memberships bigint, estimated_memberships bigint, deferred_cents bigint)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare fiscal_cutoff date;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.treasurer_check_range(p_as_of, p_as_of);
  fiscal_cutoff := make_date(extract(year from p_as_of)::int + 1, 1, 1);
  return query
  with periods as (
    select m.user_id, m.source, m.stripe_subscription_id,
      case when p."interval" = 'year' then 'Annual' else 'Quarterly' end as label,
      p.amount_cents as price,
      (m.current_period_end at time zone 'America/Los_Angeles')::date as ends,
      ((m.current_period_end at time zone 'America/Los_Angeles') - case
        when p.billing = 'once' and p.duration_days is not null then make_interval(days => p.duration_days)
        when p."interval" = 'year' then interval '1 year' else interval '3 months' end)::date as starts
    from public.memberships m join public.plans p on p.id = m.plan_id
    where m.status = 'active' and m.source <> 'coach' and p.amount_cents > 0
      and ((p."interval" = 'year' and p.interval_count = 1) or (p."interval" = 'month' and p.interval_count = 3))
  ), unearned as (
    select a.label, charge.amount is null as estimated,
      round(coalesce(charge.amount, a.price)::numeric * (a.ends - (p_as_of + 1)) /
        nullif(a.ends - a.starts, 0))::bigint as cents
    from periods a
    left join lateral (
      select greatest(c.amount_cents + coalesce((
        select sum(r.amount_cents) from public.payments r
        where r.kind = 'refund' and r.refund_for = c.stripe_id
          and r.created_at < ((p_as_of + 1)::timestamp at time zone 'America/Los_Angeles')
      ), 0), 0) as amount
      from public.payments c
      where c.kind = 'membership' and c.user_id = a.user_id
        and c.created_at >= (a.starts::timestamp at time zone 'America/Los_Angeles')
        and c.created_at < ((p_as_of + 1)::timestamp at time zone 'America/Los_Angeles')
        and (c.checkout_subscription_id is null or c.checkout_subscription_id = a.stripe_subscription_id)
      order by c.created_at desc, c.id limit 1
    ) charge on true
    where a.starts <= p_as_of and a.ends > greatest(p_as_of + 1, fiscal_cutoff)
  )
  select labels.label, count(u.label), count(*) filter (where u.estimated),
    coalesce(sum(u.cents), 0)::bigint
  from (values ('Annual'), ('Quarterly')) labels(label) left join unearned u using (label)
  group by labels.label order by labels.label;
end;
$$;

--
-- Name: admin_pool_permit_roi(date, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_pool_permit_roi(p_start date, p_end date) RETURNS TABLE(pool text, practices_held bigint, checkins bigint, average_attendance numeric, revenue_cents bigint)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.treasurer_check_range(p_start, p_end);
  return query
  with sessions as (
    select p.id, case
      when p.title ~* '\m(mlk|martin luther king)\M' then 'MLK Jr. Pool'
      when p.title ~* '\m(ccsf|city college of san francisco)\M' then 'CCSF'
      when p.title ~* '\m(jean([ .]+e\.?)?[ .]+brink|je brink)\M' then 'Jean E. Brink Pool'
    end as venue
    from public.practices p
    where not p.cancelled and p.kind in ('practice', 'bootcamp') and p.ends_at <= now()
      and p.starts_at >= (p_start::timestamp at time zone 'America/Los_Angeles')
      and p.starts_at < ((p_end + 1)::timestamp at time zone 'America/Los_Angeles')
  ), counts as (
    select p.id, p.venue,
      (select count(*) from public.signups s where s.practice_id = p.id and s.status = 'confirmed'
         and s.checked_in_at is not null and not s.no_show) as attended,
      (select coalesce(sum(s.amount_cents), 0) from public.signups s where s.practice_id = p.id
         and s.status = 'confirmed' and s.paid_via = 'manual') +
      (select coalesce(sum(pay.amount_cents), 0) from public.signups s join public.payments pay on pay.signup_id = s.id
       where s.practice_id = p.id and pay.kind in ('drop_in', 'refund')) as collected
    from sessions p where p.venue is not null
  )
  select venues.venue, count(c.id), coalesce(sum(c.attended), 0)::bigint,
    coalesce(round(avg(c.attended), 1), 0), coalesce(sum(c.collected), 0)::bigint
  from (values ('MLK Jr. Pool'), ('CCSF'), ('Jean E. Brink Pool')) venues(venue) left join counts c using (venue)
  group by venues.venue order by venues.venue;
end;
$$;

--
-- Name: admin_treasurer_summary(date, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_treasurer_summary(p_start date, p_end date) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare result jsonb;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  perform public.treasurer_check_range(p_start, p_end);
  with payments as (
    select l.kind, l.amount_cents, l.fee_cents from public.coach_money_lines(p_start, p_end) l
  ), ledger as (
    select coalesce(sum(amount_cents) filter (where kind <> 'refund'), 0) as gross,
      coalesce(-sum(amount_cents) filter (where kind = 'refund'), 0) as refunds,
      coalesce(sum(fee_cents), 0) as recorded_fees,
      count(*) filter (where kind <> 'refund' and amount_cents > 0 and fee_cents is null) as missing,
      coalesce(sum(amount_cents) filter (
        where kind <> 'refund' and amount_cents > 0 and fee_cents is null), 0) as missing_gross,
      sum(fee_cents) filter (where kind <> 'refund' and amount_cents > 0 and fee_cents is not null) as sample_fees,
      sum(amount_cents) filter (where kind <> 'refund' and amount_cents > 0 and fee_cents is not null) as sample_gross
    from payments
  ), practices as (
    select s.user_id, s.paid_via, s.amount_cents, p.fee_cents
    from public.signups s join public.practices p on p.id = s.practice_id
    where p.starts_at >= (p_start::timestamp at time zone 'America/Los_Angeles')
      and p.starts_at < ((p_end + 1)::timestamp at time zone 'America/Los_Angeles')
      and p.ends_at <= now() and not p.cancelled and s.status = 'confirmed'
      and (s.paid_via = 'manual' or (s.paid_via = 'comp' and not s.no_show))
  ), manual as (
    select coalesce(sum(amount_cents) filter (where paid_via = 'manual'), 0) as gross,
      count(*) filter (where paid_via = 'comp') as comp_visits,
      count(distinct user_id) filter (where paid_via = 'comp') as comp_players,
      coalesce(sum(fee_cents) filter (where paid_via = 'comp'), 0) as comp_value
    from practices
  ), payout_mode as (
    select live from public.treasurer_payout_days where day between p_start and p_end order by synced_at desc limit 1
  ), payouts as (
    select d.live, count(*) as days, sum(d.cents) as cents, min(d.synced_at) as synced
    from public.treasurer_payout_days d join payout_mode m using (live)
    where d.day between p_start and p_end group by d.live
  )
  select jsonb_build_object(
    'gross_cents', l.gross + m.gross, 'refunds_cents', l.refunds, 'manual_cents', m.gross,
    'recorded_stripe_fees_cents', l.recorded_fees, 'charges_without_fee', l.missing,
    'estimated_missing_fees_cents', e.estimate,
    'net_app_cents', l.gross + m.gross - l.refunds - l.recorded_fees - e.estimate,
    'bank_payout_cents', case when p.days = p_end - p_start + 1 then p.cents end,
    'payouts_synced_at', case when p.days = p_end - p_start + 1 then p.synced end,
    'payouts_live', p.live,
    'complimentary_players', m.comp_players, 'complimentary_visits', m.comp_visits,
    'complimentary_value_cents', m.comp_value)
  into result from ledger l cross join manual m left join payouts p on true
  cross join lateral (select case when l.missing = 0 then 0
    else round(l.missing_gross::numeric * l.sample_fees / nullif(l.sample_gross, 0))::bigint end as estimate) e;
  return result;
end;
$$;

--
-- Name: after_owed_settled(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.after_owed_settled() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare p uuid;
begin
  if public.owes(new.user_id) then return null; end if;
  for p in select s.practice_id from public.signups s join public.practices pr on pr.id = s.practice_id
           where s.user_id = new.user_id and s.status = 'waitlist' and not pr.cancelled and pr.starts_at > now()
           order by s.practice_id loop
    perform public.promote_waitlist(p);
  end loop;
  return null;
end;
$$;

--
-- Name: agreement_url_check(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.agreement_url_check() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $_$
begin
  new.url := nullif(trim(coalesce(new.url, '')), '');
  if new.url is not null and new.url !~* '^https://[^[:space:]]+$' then
    raise exception 'Links must be a web address starting with https://';
  end if;
  return new;
end;
$_$;

--
-- Name: allowance_for(uuid, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.allowance_for(p_user uuid, p_at timestamp with time zone) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select case when not public.member_covers_at(p_user, p_at) then 0
              else (select case when pl.id is null or not ('practice' = any (pl.covers)) then 0 else pl.practices_per_month end
                    from public.memberships m left join public.plans pl on pl.id = m.plan_id where m.user_id = p_user) end;
$$;

--
-- Name: answer_tournament(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.answer_tournament(p_tournament uuid, p_answer text, p_role text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  me uuid := auth.uid();
  t public.tournaments;
  mine public.tournament_players;
  had public.tournament_players;
  began timestamptz;
  problem text;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if p_answer is null or p_answer not in ('in', 'maybe', 'out') then raise exception 'Answer In, Maybe or Out.'; end if;
  select * into t from public.tournaments where id = p_tournament for update;
  if not found then raise exception 'Tournament not found.'; end if;
  -- Held until commit, so an account can't close while it takes a spot.
  perform 1 from public.profiles p where p.id = me and p.closed_at is null for key share;
  if not found then raise exception 'Sign in first.'; end if;
  if t.starts_on <= public.pacific_today() then
    raise exception 'This tournament has started. Talk to a coach about any change.';
  end if;
  select * into mine from public.tournament_players p where p.tournament_id = p_tournament and p.user_id = me;
  had := mine;
  began := clock_timestamp();

  if p_answer = 'in' and mine.answer = 'in' then
    if p_role is distinct from mine.role then
      raise exception 'You answered In as a %. To switch, answer Out, then In again.',
        case mine.role when 'goalie' then 'goalie' else 'field player' end;
    end if;
    return jsonb_build_object('answer', 'in', 'status', mine.status);
  end if;

  if p_answer <> 'out' and not public.tournament_answers_open(t) then
    raise exception '%', case when t.response_due_on is null or t.field_cap is null
      then 'This tournament isn''t taking answers yet.'
      else 'The reply date has passed. Ask a coach about a spot.' end;
  end if;
  if p_answer = 'in' then
    perform public.refuse_if_bookings_paused();
    if p_role is null or p_role not in ('field', 'goalie') then raise exception 'Pick field or goalie.'; end if;
    if (case p_role when 'goalie' then t.goalie_cap else t.field_cap end) = 0 then
      raise exception 'This tournament has no % spots.', p_role;
    end if;
    problem := public.tournament_join_problem(me);
    if problem is not null then raise exception '%', problem; end if;
  end if;

  insert into public.tournament_players as p (tournament_id, user_id, answer, role, status, said_in_at, answered_at)
  values (
    p_tournament, me, p_answer,
    case when p_answer = 'in' then p_role end,
    case when p_answer = 'in' then 'waitlist' end,
    case when p_answer = 'in' then clock_timestamp() end,
    clock_timestamp()
  )
  on conflict (tournament_id, user_id) do update set
    answer = excluded.answer, role = excluded.role, status = excluded.status, said_in_at = excluded.said_in_at,
    team = null, answered_at = excluded.answered_at;
  perform public.fill_tournament(p_tournament, me);
  select * into mine from public.tournament_players p where p.tournament_id = p_tournament and p.user_id = me;
  perform public.log_action(me, 'tournament', me, null,
    'Answered ' || initcap(p_answer) || ' for ' || t.name
      || case mine.status when 'spot' then ' and has a spot' when 'waitlist' then ' and is on the waitlist'
                          else '' end);
  if had.status = 'spot' then
    perform public.tell_coaches_spot_lost(p_tournament, me, had.role, began, 'dropped out');
  end if;
  return jsonb_build_object('answer', mine.answer, 'status', mine.status);
end;
$$;

--
-- Name: FUNCTION answer_tournament(p_tournament uuid, p_answer text, p_role text); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.answer_tournament(p_tournament uuid, p_answer text, p_role text) IS 'The signed-in player answers In (as field or goalie), Maybe or Out. In takes a free spot or joins the waitlist.';

--
-- Name: app_error_clean(text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.app_error_clean(p_text text, p_max integer) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $_$
  select left(btrim(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
      left(coalesce(p_text, ''), 8000),
      '"[^"]*("|$)', '"…"', 'g'),
      '[^\s@<>(),;:]+@[^\s@<>(),;:]+', '<email>', 'g'),
      '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F-]{4,}', '<id>', 'g'),
      '[A-Za-z0-9_-]{25,}', '<key>', 'g'),
      '[+(]?\d[\d() .-]{5,}\d', '<number>', 'g')), p_max)
$_$;

--
-- Name: app_problems(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.app_problems() RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(array_agg(name order by name) filter (where wrong), '{}') from (values
    -- An email is given up on after 5 quick tries, so those count for a day. A refused address (5.1.x) is that
    -- address's fault. Our own alerts are left out: one that can't be sent would keep the problem open.
    ('emails', exists (
      select 1 from public.email_outbox
      where sent_at is null and kind <> 'app_alert' and (
        (attempts < 5 and created_at < now() - interval '30 minutes')
        or (attempts >= 5 and created_at > now() - interval '24 hours'
            and coalesce(last_error, '') !~ '\m5\.1\.\d')))),
    ('money', exists (
      select 1 from (select problems from public.money_checks order by id desc limit 1) m,
        jsonb_array_elements(m.problems) p
      where not exists (select 1 from public.money_check_reviewed v where v.stripe_id = p ->> 'stripe_id'))),
    ('money_late', not exists (
      select 1 from public.money_checks where ran_at > now() - interval '26 hours')),
    -- Signed-in error bursts page at 15 hits/hour; unauthenticated errors require >= 5 distinct fingerprints and
    -- >= 30 hits/hour so a single anonymous spam loop cannot page admins while a broken sign-in page still does.
    ('errors', (
      (select coalesce(sum(auth_times), 0) >= 15 from public.app_errors
       where kind = 'error' and from_auth and first_at > now() - interval '1 hour')
      or (select count(*) >= 5 and coalesce(sum(times), 0) >= 30 from public.app_errors
          where kind = 'error' and not from_auth and first_at > now() - interval '1 hour'))),
    ('space', public.database_bytes() >= 400 * 1024 * 1024::bigint)
  ) as c(name, wrong)
$$;

--
-- Name: apply_subscription(uuid, text, uuid, text, text, timestamp with time zone, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.apply_subscription(p_user uuid, p_customer text, p_plan uuid, p_sub text, p_status text, p_period_end timestamp with time zone, p_cancel_at_end boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare uid uuid; cur public.memberships; plan uuid := p_plan; live boolean;
begin
  uid := public.user_for_stripe(p_user, p_customer);
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'unknown_user'); end if;
  perform public.lock_member(uid);   -- 028: one membership change per member at a time. First, before any other lock.
  perform public.lock_recurring_checkout(uid);   -- a Checkout being reserved waits, then sees this subscription
  if p_status in ('canceled', 'unpaid', 'incomplete_expired') then
    update public.payment_failures set status = 'gave_up', resolved_at = coalesce(resolved_at, now()), next_attempt_at = null
    where stripe_subscription_id = p_sub and status = 'retrying';
  end if;
  if plan is not null and not exists (select 1 from public.plans where id = plan) then plan := null; end if;
  select * into cur from public.memberships where user_id = uid for update;
  -- Keep the subscription this player is already using if an old Checkout completes after deployment.
  -- A planned switch is still valid once the existing subscription is set to end.
  if found and cur.stripe_subscription_id is not null and cur.stripe_subscription_id <> p_sub
     and cur.status in ('active', 'trialing', 'past_due', 'incomplete', 'unpaid') and not cur.cancel_at_period_end then
    return jsonb_build_object('ok', false, 'reason',
      case when p_status in ('active', 'trialing', 'incomplete') then 'other_recurring_subscription' else 'superseded' end);
  end if;
  if found and cur.stripe_subscription_id is distinct from p_sub and public.member_covers(uid, now()) then
    -- A different, still-covering membership: news about this subscription must not end it early...
    if p_status not in ('active', 'trialing') then
      return jsonb_build_object('ok', false, 'reason', 'superseded');
    end if;
    -- ...nor replace one that runs longer with an old subscription that is ending.
    if coalesce(p_cancel_at_end, false) and cur.current_period_end is not null and p_period_end is not null
       and p_period_end <= cur.current_period_end then
      return jsonb_build_object('ok', false, 'reason', 'superseded');
    end if;
  end if;
  insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end, cancel_at_period_end,
                                  source, note, teamup_customer, reminded_at, past_due_since, updated_at)
    values (uid, coalesce(plan, cur.plan_id), p_sub, p_status, p_period_end, coalesce(p_cancel_at_end, false),
            'stripe', '', null, null, case when p_status = 'past_due' then now() end, now())
    on conflict (user_id) do update set plan_id = excluded.plan_id, stripe_subscription_id = excluded.stripe_subscription_id,
      status = excluded.status, current_period_end = excluded.current_period_end,
      cancel_at_period_end = excluded.cancel_at_period_end, source = 'stripe', note = '', teamup_customer = null,
      reminded_at = case when public.memberships.stripe_subscription_id is distinct from excluded.stripe_subscription_id
                         then null else public.memberships.reminded_at end,
      -- Keep the first time it fell behind while it stays past due (Stripe sends several updates while retrying).
      past_due_since = case when excluded.status <> 'past_due' then null
                            when public.memberships.status = 'past_due'
                                 and public.memberships.stripe_subscription_id = excluded.stripe_subscription_id
                              then coalesce(public.memberships.past_due_since, now())
                            else now() end,
      updated_at = now();
  live := p_status in ('active', 'trialing');
  if live then perform public.membership_activated(uid); end if;
  return jsonb_build_object('ok', true, 'user_id', uid, 'active', live);
end;
$$;

--
-- Name: attendance_sessions(timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.attendance_sessions(p_from timestamp with time zone) RETURNS TABLE(session_key text, source text, starts_at timestamp with time zone, kind text, place text, came integer, goalies integer, no_shows integer, late_cancels integer, waitlisted integer, spots integer, people text[])
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
  with pr as (
    select p.id, p.starts_at, p.kind::text as kind, p.title, p.field_cap + p.goalie_cap as cap
    from public.practices p
    where not p.cancelled and p.starts_at < now() and p.starts_at >= p_from - interval '1 hour'
  ),
  tu as (
    select a.id, a.starts_at, a.venue, a.class_type, a.role, a.practice_id,
      teamup.session_status(a.status, a.starts_at) as st,
      coalesce('u:' || c.linked_user::text, 'e:' || a.email) as person,
      a.role = 'goalie' or a.class_type ~* '^\s*goalie' as goalie
    from teamup.attendances a
    left join teamup.customers c on c.email = a.email
    where a.starts_at is not null and a.starts_at < now() and a.starts_at >= p_from - interval '1 hour'
      and not exists (select 1 from public.signups s
                      where s.practice_id = a.practice_id and s.from_teamup and s.user_id = c.linked_user)
  ),
  tu_at as (
    select tu.*, coalesce(
      (select pr.id from pr where pr.id = tu.practice_id),
      (select pr.id from pr
       where (pr.starts_at at time zone 'America/Los_Angeles')::date = (tu.starts_at at time zone 'America/Los_Angeles')::date
         and abs(extract(epoch from pr.starts_at - tu.starts_at)) <= 45 * 60
       order by abs(extract(epoch from pr.starts_at - tu.starts_at)), pr.id
       limit 1)) as pid
    from tu
  ),
  app as (
    select pr.id, pr.starts_at, pr.kind, pr.title, pr.cap,
      count(s.id) as n,
      count(*) filter (where s.status = 'confirmed' and not s.no_show) as came,
      count(*) filter (where s.status = 'confirmed' and not s.no_show and s.role = 'goalie') as goalies,
      count(*) filter (where s.status = 'confirmed' and s.no_show) as ns,
      count(*) filter (where s.status = 'cancelled' and s.late_cancel and s.cancel_reason = 'self') as lc,
      count(*) filter (where s.status = 'waitlist') as wl,
      coalesce(array_agg('u:' || s.user_id::text) filter (where s.status = 'confirmed' and not s.no_show), '{}') as people
    from pr left join public.signups s on s.practice_id = pr.id and coalesce(s.cancel_reason, '') <> 'expired'
    group by pr.id, pr.starts_at, pr.kind, pr.title, pr.cap
  ),
  tu_app as (
    select t.pid, count(*) as n,
      count(*) filter (where t.st = 'came') as came,
      count(*) filter (where t.st = 'came' and t.goalie) as goalies,
      count(*) filter (where t.st = 'no-show') as ns,
      count(*) filter (where t.st = 'late cancel') as lc,
      coalesce(array_agg(t.person) filter (where t.st = 'came'), '{}') as people
    from tu_at t where t.pid is not null
    group by t.pid
  ),
  tu_own as (
    select (t.starts_at at time zone 'America/Los_Angeles')::date as d, coalesce(t.venue, '') as venue,
      teamup.base_class(t.class_type) as cls, min(t.starts_at) as starts_at,
      count(*) filter (where t.st = 'came') as came,
      count(*) filter (where t.st = 'came' and t.goalie) as goalies,
      count(*) filter (where t.st = 'no-show') as ns,
      count(*) filter (where t.st = 'late cancel') as lc,
      coalesce(array_agg(t.person) filter (where t.st = 'came'), '{}') as people
    from tu_at t where t.pid is null
    group by 1, 2, 3
  ),
  allsessions as (
    select 'app:' || a.id::text as session_key,
      case when a.n > 0 and coalesce(t.n, 0) > 0 then 'both' when a.n > 0 then 'app' else 'teamup' end as source,
      a.starts_at, a.kind, a.title as place,
      (a.came + coalesce(t.came, 0))::int as came, (a.goalies + coalesce(t.goalies, 0))::int as goalies,
      (a.ns + coalesce(t.ns, 0))::int as no_shows, (a.lc + coalesce(t.lc, 0))::int as late_cancels,
      case when a.n > 0 then a.wl::int end as waitlisted, a.cap::int as spots,
      a.people || coalesce(t.people, '{}') as people
    from app a left join tu_app t on t.pid = a.id
    where a.n > 0 or coalesce(t.n, 0) > 0
    union all
    select 'teamup:' || o.d::text || '|' || o.venue || '|' || o.cls, 'teamup', o.starts_at, teamup.class_kind(o.cls),
      nullif(o.venue, ''), o.came::int, o.goalies::int, o.ns::int, o.lc::int, null::int, null::int, o.people
    from tu_own o
  )
  select x.session_key, x.source, x.starts_at, x.kind, x.place, x.came, x.goalies, x.no_shows, x.late_cancels,
         x.waitlisted, x.spots, x.people
  from allsessions x
  where x.starts_at >= p_from;
$$;

--
-- Name: been_to_practice(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.been_to_practice(p_user uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if exists (select 1 from public.signups s join public.practices pr on pr.id = s.practice_id
             where s.user_id = p_user and s.status = 'confirmed' and not s.no_show and not pr.cancelled
               and pr.kind <> 'event' and pr.ends_at <= now()) then
    return true;
  end if;
  return exists (select 1 from jsonb_array_elements(teamup.history_parts(coalesce((select array_agg(c.email)
      from teamup.customers c where c.linked_user = p_user and c.email is not null), '{}'), p_user) -> 'sessions') x
    where x ->> 'status' = 'came' and (x ->> 'starts_at')::timestamptz <= now());
end;
$$;

--
-- Name: birthday_days(date, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.birthday_days(p_birthday date, p_on date) RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select g from (
    select make_date(y, extract(month from p_birthday)::int,
             least(extract(day from p_birthday)::int,
                   extract(day from make_date(y, extract(month from p_birthday)::int, 1) + interval '1 month - 1 day')::int))
           - p_on as g
    from unnest(array[extract(year from p_on)::int - 1, extract(year from p_on)::int, extract(year from p_on)::int + 1]) as y
  ) x
  where p_birthday is not null and abs(g) <= 7
  order by abs(g), g limit 1;
$$;

--
-- Name: booking_closes_at(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.booking_closes_at(p_practice uuid) RETURNS timestamp with time zone
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select greatest(pr.ends_at, pr.starts_at + make_interval(hours => st.late_booking_hours))
  from public.practices pr, public.settings st where pr.id = p_practice;
$$;

--
-- Name: bookings_paused_message(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.bookings_paused_message() RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select 'Bookings and payments are paused.' || coalesce(' ' || nullif(btrim(bookings_paused_note), ''), '')
         || ' Try again once they reopen.'
  from public.settings where id = 1 and bookings_paused_at is not null;
$$;

--
-- Name: bootcamp_scheduled(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.bootcamp_scheduled() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (select 1 from public.practices where kind = 'bootcamp' and not cancelled and starts_at > now());
$$;

--
-- Name: can_see_plays(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.can_see_plays() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select auth.uid() is not null and (public.is_staff()
    or (coalesce((public.tier_of(auth.uid())).can_sign_up, true) and public.been_to_practice(auth.uid())));
$$;

--
-- Name: cancel_practice_db(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cancel_practice_db(p_practice uuid, p_actor uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then
    raise exception 'Coaches only.';
  end if;
  return practice_scheduling.cancel_practice_impl(p_practice, p_actor);
end;
$$;

--
-- Name: cancel_signup_after_checkout_check(uuid, uuid, jsonb, text, text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cancel_signup_after_checkout_check(p_signup uuid, p_actor uuid, p_quote jsonb, p_session text, p_status text, p_force_refund boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform 1 from public.practices where id = (select practice_id from public.signups where id = p_signup) for update;
  perform 1 from public.signups where id = p_signup for update;
  if not public.signup_cancellation_matches(p_signup, p_actor, p_quote, p_session, p_status) then
    raise exception 'The cancellation details changed. Review the new quote and try again.';
  end if;
  return public.cancel_signup_db(p_signup, p_actor, p_force_refund);
end;
$$;

--
-- Name: cancel_signup_db(uuid, uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cancel_signup_db(p_signup uuid, p_actor uuid, p_force_refund boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups; pr public.practices; coach boolean; self boolean; late boolean; pct int; refund boolean; amt int;
begin
  perform public.set_actor(p_actor);
  perform 1 from public.practices where id = (select practice_id from public.signups where id = p_signup) for update;
  select * into s from public.signups where id = p_signup for update;
  if not found then raise exception 'Signup not found.'; end if;
  select exists (select 1 from public.profiles where id = p_actor and role = 'admin') into coach;
  if s.user_id <> p_actor and not coach then raise exception 'Not allowed.'; end if;
  if s.status = 'cancelled' then raise exception 'Already cancelled.'; end if;
  select * into pr from public.practices where id = s.practice_id for update;
  self := s.user_id = p_actor;
  late := s.status = 'confirmed' and self and now() > pr.full_refund_by;
  pct := case
    when s.status <> 'confirmed' or coalesce(s.paid_via, '') not in ('stripe', 'membership', 'credit', 'credit_account') then null
    when not self or (p_force_refund and coach) then 100
    when s.paid_via in ('stripe', 'membership', 'credit', 'credit_account') and pr.refund_policy = 'none' then 0
    when now() <= pr.full_refund_by then 100
    when now() <= pr.cancel_by then case when s.paid_via in ('membership', 'credit') then 100 else pr.late_refund_pct end
    else 0 end;
  refund := s.paid_via = 'stripe' and s.stripe_payment_intent is not null and s.refunded_at is null and coalesce(pct, 0) > 0;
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

--
-- Name: cancel_signup_with_quote(uuid, uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cancel_signup_with_quote(p_signup uuid, p_actor uuid, p_quote jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform 1 from public.practices where id=(select practice_id from public.signups where id=p_signup) for update;
  perform 1 from public.signups where id=p_signup and user_id=p_actor for update;
  if not found then raise exception 'Signup not found.'; end if;
  if public.cancellation_quote_for(p_signup,p_actor) is distinct from p_quote then
    raise exception 'The cancellation details changed. Review the new quote and try again.';
  end if;
  return public.cancel_signup_db(p_signup,p_actor,false);
end;
$$;

--
-- Name: cancellation_quote_for(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cancellation_quote_for(p_signup uuid, p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare s public.signups; pr public.practices; pct int; left_cents int; credit_text text;
begin
  select * into s from public.signups where id = p_signup and user_id = p_user;
  if s.id is null then return jsonb_build_object('status', s.status, 'pct', null, 'amount_cents', 0,
    'text', 'This spot was not found on your account.');
  end if;
  if s.status = 'cancelled' then return jsonb_build_object('status',s.status,'text','This spot is already cancelled.'); end if;
  if s.status <> 'confirmed' then return jsonb_build_object('status', s.status, 'pct', null, 'amount_cents', 0,
    'text', case s.status
      when 'waitlist' then 'You will lose your place in line.'
      else 'You have not paid yet, so nothing is charged. Your spot goes to the next person.'
    end);
  end if;
  select * into pr from public.practices where id = s.practice_id;
  if s.paid_via = 'teamup' then
    return jsonb_build_object('status', s.status, 'pct', 100, 'amount_cents', 0,
      'text', 'You booked this in TeamUp. Cancelling frees your spot. If you paid in TeamUp, ask a coach about a refund.'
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
          when s.paid_via = 'credit_account' then 'No account credit is returned. Cancelling still frees your spot.'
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
        else 'No account credit is returned. Cancelling still frees your spot.' end);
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
      else least(s.amount_cents * pct / 100, greatest(s.amount_cents - public.refunded_so_far(s.stripe_payment_intent), 0)) end;
    credit_text := case when s.credit_cents * pct / 100 > 0 then ' '
      || public.fmt_money(s.credit_cents * pct / 100) || ' is returned to your account balance.' else '' end;
    return jsonb_build_object('status',s.status,'pct',pct,'amount_cents',left_cents,'credit_cents',s.credit_cents * pct / 100,
      'text', (case when left_cents > 0 then case when pct=100 then 'Your ' || public.fmt_money(left_cents) || ' is refunded to your card.'
        else 'You get ' || pct || '% back (' || public.fmt_money(left_cents) || ').' end
        else 'No further card refund is due.' end) || credit_text);
  end if;
  return jsonb_build_object('status', s.status, 'pct', 0, 'amount_cents', 0,
    'text', 'Refunds ended ' || to_char(pr.cancel_by at time zone 'America/Los_Angeles',
      'Dy Mon FMDD, FMHH12:MI AM')
      || ', so your payment is not refunded. It still frees your spot.');
end;
$_$;

--
-- Name: cancellation_refund_status(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cancellation_refund_status(p_signup uuid, p_refund text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select jsonb_build_object(
    'pending_id', (select pending_cancellation_refund_id from public.signups where id = p_signup),
    'failed', exists (select 1 from public.refund_failures where refund_id = p_refund)
  );
$$;

--
-- Name: check_app_health(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.check_app_health() RETURNS text[]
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
      when 'functions' then 'The server functions aren''t answering, so paying and cancelling may fail.'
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

--
-- Name: checkin_closes(timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.checkin_closes(p_end timestamp with time zone) RETURNS timestamp with time zone
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$ select p_end + interval '1 day' $$;

--
-- Name: checkin_opens(timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.checkin_opens(p_start timestamp with time zone) RETURNS timestamp with time zone
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$ select p_start - interval '30 minutes' $$;

--
-- Name: checkout_attempt_current(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.checkout_attempt_current(p_user uuid, p_attempt uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (select 1 from public.recurring_checkouts where user_id = p_user and id = p_attempt);
$$;

--
-- Name: checkout_status(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.checkout_status(p_kind text, p_ref text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare uid uuid := auth.uid(); s public.signups; pp public.pack_purchases; pay public.payments;
  attempt public.recurring_checkouts; a public.membership_checkout_attempts;
  m public.memberships; rejected public.rejected_pack_checkouts; refunded_cents int; practice_refund text;
begin
  if uid is null then return jsonb_build_object('status', 'signed_out'); end if;
  if p_ref is null or char_length(p_ref) > 256 then return jsonb_build_object('status', 'unknown'); end if;
  if p_kind = 'practice' then
    select s0.* into s from public.signups s0
      left join public.signup_checkout_attempts ca on ca.signup_id = s0.id and ca.session_id = p_ref
      where s0.user_id = uid and (s0.id::text = p_ref or s0.stripe_session_id = p_ref or ca.session_id is not null) limit 1;
    if s.id is null then return jsonb_build_object('status', 'unknown'); end if;
    if s.id::text <> p_ref then
      select * into pay from public.payments where signup_id = s.id and checkout_session_id = p_ref and kind = 'drop_in'
        order by created_at desc limit 1;
      select state.state into practice_refund
        from public.signup_checkout_attempts ca join public.checkout_refund_states state on state.refund_id = ca.refund_id
        where ca.session_id = p_ref;
      if practice_refund in ('failed','canceled') then
        return jsonb_build_object('status', 'refund_failed');
      end if;
      if pay.id is null or practice_refund in ('pending','requires_action') then
        return jsonb_build_object('status', 'processing');
      end if;
      if public.refund_failed_left(pay.id) > 0 then return jsonb_build_object('status', 'refund_failed'); end if;
      refunded_cents := greatest(public.refunded_so_far(pay.stripe_id), 0);
      if refunded_cents > 0 then return jsonb_build_object('status', 'refunded', 'refunded_cents', refunded_cents,
        'full', refunded_cents >= pay.amount_cents); end if;
      if s.status = 'confirmed' and s.stripe_payment_intent = pay.stripe_id then
        return jsonb_build_object('status', 'confirmed', 'owed', s.added_by is not null);
      end if;
      if s.status = 'cancelled' and s.stripe_payment_intent = pay.stripe_id then
        return jsonb_build_object('status', 'failed');
      end if;
      if exists (select 1 from public.refund_failures where payment_id = pay.id or payment_intent = pay.stripe_id) then
        return jsonb_build_object('status', 'failed');
      end if;
      return jsonb_build_object('status', 'processing');
    end if;
    if s.status = 'confirmed' and s.owed_since is null
        and (s.added_by is null or s.stripe_payment_intent is not null) then
      return jsonb_build_object('status', 'confirmed', 'owed', s.added_by is not null);
    end if;
    select greatest(-coalesce(sum(p.amount_cents), 0), 0) into refunded_cents from public.payments p
      where p.signup_id = s.id and p.kind = 'refund'
        and (s.stripe_payment_intent is null or p.refund_for = s.stripe_payment_intent);
    if refunded_cents > 0 then return jsonb_build_object('status', 'refunded', 'refunded_cents', refunded_cents,
      'full', refunded_cents >= s.amount_cents); end if;
    if s.status = 'cancelled' then return jsonb_build_object('status', 'failed'); end if;
    return jsonb_build_object('status', 'processing');
  elsif p_kind = 'pack' then
    select r.* into rejected from public.rejected_pack_checkouts r join public.pack_purchases p on p.id=r.purchase_id
      where p.user_id=uid and r.session_id=p_ref;
    if found then
      if rejected.refund_state in ('failed','canceled') or exists
        (select 1 from public.refund_failures where refund_id=rejected.refund_id)
      then return jsonb_build_object('status','refund_failed'); end if;
      return jsonb_build_object('status',case when rejected.refund_state='succeeded' then 'refunded' else 'processing' end);
    end if;
    select * into pp from public.pack_purchases where user_id=uid and (stripe_session_id=p_ref or id::text=p_ref);
    if pp.id is null then return jsonb_build_object('status','unknown'); end if;
    -- A legacy purchase-only link cannot identify which session paid or was refunded.
    if pp.id::text=p_ref then return jsonb_build_object('status','unknown'); end if;
    if pp.status='paid' then return jsonb_build_object('status','confirmed'); end if;
    if pp.status='refunded' then
      select * into pay from public.payments where stripe_id = pp.payment_intent and kind = 'pack';
      if public.refund_failed_left(pay.id) > 0 then return jsonb_build_object('status','refund_failed'); end if;
      return jsonb_build_object('status','refunded');
    end if;
    return jsonb_build_object('status','processing');
  elsif p_kind = 'membership' then
    select * into a from public.membership_checkout_attempts where user_id = uid
      and (session_id = p_ref or attempt_id::text = p_ref) limit 1;
    select * into pay from public.payments where kind = 'membership' and user_id = uid
      and (checkout_session_id = coalesce(a.session_id, p_ref) or checkout_subscription_id = a.subscription_id) order by created_at limit 1;
    if a.refund_state in ('failed','canceled') or exists (
      select 1 from public.refund_failures where refund_id = a.refund_id
    ) then return jsonb_build_object('status', 'refund_failed'); end if;
    if pay.id is not null then
      if public.refund_failed_left(pay.id) > 0 then return jsonb_build_object('status','refund_failed'); end if;
      refunded_cents := public.refunded_so_far(pay.stripe_id);
      if refunded_cents > 0 then return jsonb_build_object('status',case when refunded_cents>=pay.amount_cents then 'refunded' else 'partially_refunded' end); end if;
      return jsonb_build_object('status', 'confirmed');
    end if;
    if a.session_id is not null then
      return jsonb_build_object('status', a.status);
    end if;
    select * into attempt from public.recurring_checkouts where id::text = p_ref and user_id = uid;
    if attempt.id is not null then
      select * into a from public.membership_checkout_attempts where session_id = attempt.stripe_session_id and user_id = uid;
      return jsonb_build_object('status', coalesce(a.status, 'processing'));
    end if;
    select * into m from public.memberships where user_id = uid and checkout_attempt_id = p_ref;
    if m.user_id is not null and m.status in ('active', 'trialing') then return jsonb_build_object('status', 'confirmed'); end if;
  end if;
  return jsonb_build_object('status', 'unknown');
end;
$$;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    email text NOT NULL,
    first_name text DEFAULT ''::text NOT NULL,
    last_name text DEFAULT ''::text NOT NULL,
    phone text,
    usaw_number text,
    usaw_expires date,
    birthday date,
    emergency_name text,
    emergency_relationship text,
    emergency_phone text,
    code_of_conduct_at timestamp with time zone,
    role public.app_role DEFAULT 'player'::public.app_role NOT NULL,
    stripe_customer_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    tier_id uuid,
    tier_until date,
    tier_note text DEFAULT ''::text NOT NULL,
    gender text,
    pronouns text,
    address_line1 text,
    address_line2 text,
    city text,
    region text,
    postcode text,
    country text,
    marketing_preference text,
    medical_notes text,
    profile_confirmed_at timestamp with time zone,
    discount_code_id uuid,
    card_charge_ok_at timestamp with time zone,
    closed_at timestamp with time zone,
    allergies text,
    usaw_status text,
    usaw_status_as_of date,
    usaw_choice jsonb,
    cap_numbers text[],
    cap_numbers_added jsonb,
    season_notes_off boolean DEFAULT false NOT NULL,
    season_match_on boolean DEFAULT true NOT NULL,
    legal_name text,
    member_status text DEFAULT 'active'::text NOT NULL,
    CONSTRAINT profiles_allergies_check CHECK ((char_length(allergies) <= 1000)),
    CONSTRAINT profiles_cap_numbers_added_check CHECK (((cap_numbers IS NULL) = (cap_numbers_added IS NULL))),
    CONSTRAINT profiles_cap_numbers_check CHECK (((array_ndims(cap_numbers) = 1) AND (array_lower(cap_numbers, 1) = 1) AND ((cardinality(cap_numbers) >= 1) AND (cardinality(cap_numbers) <= 3)) AND (array_position(cap_numbers, NULL::text) IS NULL) AND (cap_numbers <@ ARRAY['1'::text, '1A'::text, '2'::text, '3'::text, '4'::text, '5'::text, '6'::text, '7'::text, '8'::text, '9'::text, '10'::text, '11'::text, '12'::text, '13'::text, '14'::text, '15'::text]) AND ((cardinality(cap_numbers) < 2) OR (cap_numbers[1] <> cap_numbers[2])) AND ((cardinality(cap_numbers) < 3) OR ((cap_numbers[1] <> cap_numbers[3]) AND (cap_numbers[2] <> cap_numbers[3]))))),
    CONSTRAINT profiles_closed_member_status_reset CHECK (((closed_at IS NULL) OR (member_status = 'active'::text))),
    CONSTRAINT profiles_closed_without_legal_name CHECK (((closed_at IS NULL) OR (legal_name IS NULL))),
    CONSTRAINT profiles_gender_len CHECK ((char_length(gender) <= 200)),
    CONSTRAINT profiles_legal_name_check CHECK (((legal_name IS NULL) OR ((legal_name = btrim(legal_name)) AND ((char_length(legal_name) >= 1) AND (char_length(legal_name) <= 120))))),
    CONSTRAINT profiles_member_status_check CHECK ((member_status = ANY (ARRAY['active'::text, 'break'::text, 'social_only'::text]))),
    CONSTRAINT profiles_pronouns_len CHECK ((char_length(pronouns) <= 100))
);

--
-- Name: COLUMN profiles.gender; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.gender IS 'Gender identity in the player''s own words or choices (several allowed). Player and coaches only.';

--
-- Name: COLUMN profiles.pronouns; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.pronouns IS 'Pronouns in the player''s own words or choices (several allowed). Player and coaches only.';

--
-- Name: COLUMN profiles.marketing_preference; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.marketing_preference IS 'No longer asked (035). Kept for TeamUp''s exports; not required and not shown to coaches.';

--
-- Name: COLUMN profiles.medical_notes; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.medical_notes IS 'Optional. Seen only by the player and coaches (row-level security on profiles).';

--
-- Name: COLUMN profiles.profile_confirmed_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.profile_confirmed_at IS 'When the player last confirmed their details (confirm_my_profile). Null: signups blocked.';

--
-- Name: COLUMN profiles.card_charge_ok_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.card_charge_ok_at IS 'When the player allowed coaches to charge their saved card for sessions a coach adds them to. Null: not allowed.';

--
-- Name: COLUMN profiles.closed_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.closed_at IS 'When the player closed their account. The profile is blanked then.';

--
-- Name: COLUMN profiles.allergies; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.allergies IS 'Optional. Seen only by the player and staff (row-level security on profiles).';

--
-- Name: COLUMN profiles.cap_numbers; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.cap_numbers IS 'Up to three favourite cap numbers, first choice first (null: none saved). Set by save_my_cap_numbers.';

--
-- Name: COLUMN profiles.cap_numbers_added; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.cap_numbers_added IS 'When each number in cap_numbers was added, by number: {"7": "2026-12-23T08:00:00+00:00"}.';

--
-- Name: COLUMN profiles.season_notes_off; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.season_notes_off IS 'True when the player turned off milestones and the season recap. Set by set_my_season_notes.';

--
-- Name: COLUMN profiles.season_match_on; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.profiles.season_match_on IS 'The player has not opted out of practice matches.';

--
-- Name: choose_usawp_membership(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.choose_usawp_membership(p_number text) RETURNS public.profiles
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  me uuid := auth.uid();
  pf public.profiles;
  m record;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  select * into pf from public.profiles where id = me for update;
  if not found or pf.usaw_choice is null then raise exception 'There is nothing to choose.'; end if;
  select * into m from usawp.pick_membership(pf.usaw_choice, p_number, pf.usaw_number, pf.usaw_expires, pf.usaw_status,
                                             pf.birthday);
  if m.number is null then raise exception 'That membership is not one of yours.'; end if;
  -- answers filed under the player's linked TeamUp records count as the account's, so they are replaced too
  perform usawp.remember_choice(me, pf.usaw_choice, m.number, me);

  -- keeps usawp_clear_status from clearing the status written below
  perform pg_catalog.set_config('usawp.applying', 'on', true);
  update public.profiles set
    usaw_number = m.number, usaw_expires = m.expires, usaw_status = m.status, birthday = m.birthday, usaw_choice = null
  where id = me
  returning * into pf;
  perform pg_catalog.set_config('usawp.applying', 'off', true);

  -- which profile, never the member numbers
  insert into public.activity_log (actor, actor_name, action, subject_user, subject_name, summary, details)
  values (me, public.person_name(me), 'usawp_choice', me, public.person_name(me),
          'Chose their USA Water Polo membership', pg_catalog.jsonb_build_object('record', me));
  return pf;
end;
$$;

--
-- Name: signups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.signups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    practice_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role text NOT NULL,
    status public.signup_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    hold_expires_at timestamp with time zone,
    paid_via text,
    amount_cents integer DEFAULT 0 NOT NULL,
    stripe_session_id text,
    stripe_payment_intent text,
    cancelled_at timestamp with time zone,
    late_cancel boolean DEFAULT false NOT NULL,
    refunded_at timestamp with time zone,
    refund_id text,
    refund_status text,
    no_show boolean DEFAULT false NOT NULL,
    promoted_at timestamp with time zone,
    cancel_reason text,
    refund_pct integer,
    credit_id uuid,
    from_teamup boolean DEFAULT false NOT NULL,
    discount_code_id uuid,
    added_by uuid,
    owed_since timestamp with time zone,
    checked_in_at timestamp with time zone,
    checked_in_by uuid,
    team text,
    credit_cents integer DEFAULT 0 NOT NULL,
    refund_owed_cents integer,
    refund_tries integer DEFAULT 0 NOT NULL,
    pending_cancellation_refund_id text,
    pending_cancellation_refund_checked_at timestamp with time zone,
    CONSTRAINT signups_cancel_reason_check CHECK ((cancel_reason = ANY (ARRAY['self'::text, 'withdrew'::text, 'coach'::text, 'expired'::text, 'practice_cancelled'::text, 'blocked'::text]))),
    CONSTRAINT signups_credit_cents_check CHECK ((credit_cents >= 0)),
    CONSTRAINT signups_paid_via_check CHECK ((paid_via = ANY (ARRAY['membership'::text, 'stripe'::text, 'manual'::text, 'free'::text, 'comp'::text, 'credit'::text, 'teamup'::text, 'credit_account'::text]))),
    CONSTRAINT signups_refund_owed_cents_check CHECK ((refund_owed_cents >= 0)),
    CONSTRAINT signups_refund_pct_check CHECK (((refund_pct >= 0) AND (refund_pct <= 100))),
    CONSTRAINT signups_refund_status_check CHECK ((refund_status = ANY (ARRAY['pending'::text, 'refunded'::text, 'failed'::text]))),
    CONSTRAINT signups_role_check CHECK ((role = ANY (ARRAY['field'::text, 'goalie'::text]))),
    CONSTRAINT signups_team_check CHECK ((team = ANY (ARRAY['black'::text, 'blue'::text, 'white'::text, 'orange'::text, 'brown'::text, 'green'::text])))
);

--
-- Name: COLUMN signups.added_by; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.signups.added_by IS 'The coach who added this person after the session started.';

--
-- Name: COLUMN signups.owed_since; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.signups.owed_since IS 'Set while a coach-added player still owes amount_cents.';

--
-- Name: COLUMN signups.checked_in_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.signups.checked_in_at IS 'When they were checked in at the pool (by a coach, or themselves with the pool code).';

--
-- Name: COLUMN signups.team; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.signups.team IS 'Cap colour for this session, set by a coach or admin. Field players only.';

--
-- Name: COLUMN signups.credit_cents; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.signups.credit_cents IS 'Account credit put toward this spot. amount_cents is what the card pays.';

--
-- Name: claim_held_spot(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_held_spot(p_signup uuid) RETURNS public.signups
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare r public.signups;
begin
  perform public.refuse_if_bookings_paused();
  select * into r from public.claim_held_spot_before_pause(p_signup);
  return r;
end;
$$;

--
-- Name: claim_held_spot_before_pause(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_held_spot_before_pause(p_signup uuid) RETURNS public.signups
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups; price jsonb; owed text;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select * into s from public.signups where id = p_signup and user_id = auth.uid() for update;
  if not found then raise exception 'Signup not found.'; end if;
  if s.status = 'confirmed' then return s; end if;
  if s.status <> 'pending' or s.hold_expires_at <= now() then raise exception 'This spot is no longer held for you.'; end if;
  owed := public.owed_problem(s.user_id);   -- 027: a tab must be paid before claiming a held spot
  if owed is not null then raise exception '%', owed; end if;
  perform public.lock_membership_bucket(s.user_id, (select starts_at from public.practices where id = s.practice_id));
  price := public.pricing_for(s.user_id, s.practice_id);
  if price ->> 'via' = 'blocked' then raise exception 'Your account cannot sign up right now. Talk to a coach.'; end if;
  if price ->> 'via' = 'stripe' then raise exception 'This one needs payment. Use Pay to claim.'; end if;
  update public.signups set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0, hold_expires_at = null,
    credit_id = (price ->> 'credit_id')::uuid
  where id = s.id returning * into s;
  return s;
end;
$$;

--
-- Name: claim_spot(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_spot(p_practice uuid, p_role text) RETURNS public.signups
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare r public.signups;
begin
  perform public.refuse_if_bookings_paused();
  select * into r from public.claim_spot_before_pause(p_practice, p_role);
  return r;
end;
$$;

--
-- Name: claim_spot_before_pause(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_spot_before_pause(p_practice uuid, p_role text) RETURNS public.signups
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare me public.profiles; pr public.practices; st public.settings; cap int; price jsonb; s public.signups; why text;
        bucket bigint;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_role not in ('field', 'goalie') then raise exception 'Pick field or goalie.'; end if;
  select * into me from public.profiles where id = auth.uid();
  if not found then raise exception 'No profile for this account.'; end if;
  select * into st from public.settings;
  select * into pr from public.practices where id = p_practice for update;   -- serialises signups per practice
  if not found then raise exception 'Practice not found.'; end if;
  if pr.cancelled then raise exception 'This has been cancelled.'; end if;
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
    order by 1
  loop
    perform pg_advisory_xact_lock(bucket);
  end loop;
  -- Holds that have lapsed here, anyone's: cancel them as the hold worker would, and let the waitlist take those spots
  -- in order before this claim is decided.
  update public.signups set status = 'cancelled', cancelled_at = now(), hold_expires_at = null, cancel_reason = 'expired'
    where practice_id = p_practice and status = 'pending' and hold_expires_at <= now();
  if found then perform public.promote_waitlist(p_practice); end if;
  -- 019: count this member's practices this month one signup at a time (pricing_for reads the count below).
  perform public.lock_membership_bucket(me.id, pr.starts_at);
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
      values (p_practice, me.id, p_role, 'pending', (price ->> 'amount')::int, now() + make_interval(mins => st.hold_minutes))
      returning * into s;
      -- 029: account credit first; a hold it covers in full is confirmed at once.
      perform public.use_account_credit(s.id);
      select * into s from public.signups where id = s.id;
    else
      insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, credit_id)
      values (p_practice, me.id, p_role, 'confirmed', price ->> 'via', 0, (price ->> 'credit_id')::uuid) returning * into s;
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

--
-- Name: clear_closed_cohort(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.clear_closed_cohort() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  delete from public.player_cohorts where user_id = new.id;
  return new;
end;
$$;

--
-- Name: clear_closed_legal_name(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.clear_closed_legal_name() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  new.legal_name := null;
  return new;
end;
$$;

--
-- Name: clear_my_discount_code(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.clear_my_discount_code() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  update public.profiles set discount_code_id = null where id = auth.uid();
  perform public.reprice_my_holds(auth.uid());
end;
$$;

--
-- Name: clear_test_mode_data(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.clear_test_mode_data(p_confirm text DEFAULT NULL::text) RETURNS jsonb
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
    'next', case when go then 'Done. Now set the live Stripe keys (HANDOFF.md).'
                 else format('Nothing changed. To clear, run: select public.clear_test_mode_data(%L);', phrase) end);
end $_$;

--
-- Name: close_account(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.close_account(p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
declare
  pf public.profiles; chk jsonb; nm text; c teamup.customers;
  today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  -- The same lock order as every signup change: the player's open sessions first, then the profile.
  perform 1 from public.practices
  where id in (
    select practice_id from public.signups
    where user_id = p_user and status in ('pending', 'confirmed', 'waitlist')
  )
  order by id for update;
  select * into pf from public.profiles where id = p_user for update;
  if not found then raise exception 'No such account.'; end if;
  if pf.closed_at is not null then
    return jsonb_build_object('already', true, 'stripe_customer_id', pf.stripe_customer_id);
  end if;
  chk := public.account_closing(p_user);
  if jsonb_array_length(chk -> 'blockers') > 0 then raise exception '%', chk -> 'blockers' ->> 0; end if;

  perform public.set_actor(p_user);
  nm := public.person_name(p_user);

  -- A staged USA Water Polo import forgets the people it would match to this account or its TeamUp records: their
  -- candidates hold the account's name, birthday and number.
  delete from usawp.run_people rp
  where exists (select 1 from jsonb_array_elements(coalesce(rp.candidates, '[]'::jsonb)) e
                where (e ->> 'kind' = 'account' and e ->> 'id' = p_user::text)
                   or (e ->> 'kind' = 'teamup' and e ->> 'id' in (
                         select tc.id::text from teamup.customers tc where tc.linked_user = p_user)));

  -- TeamUp: forget the history, and keep them out of later imports.
  for c in select * from teamup.customers where linked_user = p_user loop
    -- the import's log lines about this TeamUp record join the account's, scrubbed below
    update public.activity_log set subject_user = p_user
    where subject_user is null and action in ('usawp_fill', 'usawp_answer', 'usawp_undo')
      and details ->> 'kind' = 'teamup'
      and details ->> 'record' = c.id::text;
    insert into teamup.closed_people (hash)
    select h from unnest(array[teamup.closed_hash(teamup.norm_email(c.email)), teamup.closed_hash(c.fingerprint)]) h
    where h is not null on conflict do nothing;
    if c.email is not null then
      delete from teamup.attendances where email = c.email;
      delete from teamup.invoices where email = c.email;
      delete from teamup.memberships where email = c.email;
      delete from teamup.account_credits where email = c.email;
    end if;
    delete from teamup.customers where id = c.id;
  end loop;
  insert into teamup.closed_people (hash) select teamup.closed_hash(teamup.norm_email(pf.email))
  where teamup.closed_hash(teamup.norm_email(pf.email)) is not null on conflict do nothing;
  -- Coach activity log: keep what happened, without who. The import's lines name the record as it was then (a TeamUp
  -- name can differ from the account's), so that name goes too.
  update public.activity_log set
    summary = replace(replace(case when action in ('usawp_fill', 'usawp_answer', 'usawp_undo') and subject_user = p_user
                                        and subject_name <> '' then replace(summary, subject_name, 'Closed account')
                                   else summary end, nm, 'Closed account'), pf.email, 'Closed account'),
    subject_name = case when subject_user = p_user then 'Closed account' else subject_name end,
    actor_name = case when actor = p_user then 'Closed account' else actor_name end
  where subject_user = p_user or actor = p_user;

  -- What only matters to an open account.
  delete from public.invites where user_id = p_user;
  delete from public.email_outbox where user_id = p_user;
  delete from public.push_outbox where user_id = p_user;
  delete from public.push_subscriptions where user_id = p_user;
  delete from public.discount_code_tries where user_id = p_user;
  update public.memberships set status = 'canceled', cancel_at_period_end = true,
    current_period_end = least(coalesce(current_period_end, now()), now()), updated_at = now()
  where user_id = p_user and status <> 'canceled';
  update public.credits set expires_on = today - 1
  where user_id = p_user and (expires_on is null or expires_on >= today);

  update public.profiles set
    email = '', first_name = 'Closed account', last_name = '', phone = null,
    usaw_number = null, usaw_expires = null, usaw_status = null, usaw_status_as_of = null, usaw_choice = null,
    birthday = null, emergency_name = null, emergency_relationship = null, emergency_phone = null, gender = null,
    pronouns = null, address_line1 = null, address_line2 = null, city = null, region = null, postcode = null,
    country = null, marketing_preference = null, medical_notes = null,
    tier_id = null, tier_until = null, tier_note = '',
    allergies = null, cap_numbers = null, cap_numbers_added = null,
    season_notes_off = false, season_match_on = false,
    discount_code_id = null, card_charge_ok_at = null, closed_at = now()
  where id = p_user;

  -- Remembered USA Water Polo answers go with the account; the roster rows stay
  -- (they mirror the club's monthly roster).
  delete from usawp.answers where profile_id = p_user;

  perform public.log_action(p_user, 'account_closed', p_user, null, 'A player closed their account', '{}'::jsonb);
  return jsonb_build_object('already', false, 'stripe_customer_id', pf.stripe_customer_id);
end;
$$;

--
-- Name: close_account_stripe_done(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.close_account_stripe_done(p_user uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  update public.profiles set stripe_customer_id = null where id = p_user and closed_at is not null;
$$;

--
-- Name: close_coach_charge(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.close_coach_charge(p_attempt uuid, p_state text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if p_state not in ('failed', 'completed') then raise exception 'Invalid charge state.'; end if;
  if p_state = 'completed' and not exists (
    select 1 from public.coach_charge_attempts
    where id = p_attempt and stripe_refund_status = 'succeeded'
  ) then
    raise exception 'A coach charge can only be completed after its refund succeeds.';
  end if;
  update public.coach_charge_attempts set state = p_state where id = p_attempt and state = 'pending';
end;
$$;

--
-- Name: coach_account_credit(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_account_credit(p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return public.account_credit_of(p_user);
end;
$$;

--
-- Name: coach_activity(uuid, bigint, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_activity(p_user uuid DEFAULT NULL::uuid, p_before bigint DEFAULT NULL::bigint, p_limit integer DEFAULT 200) RETURNS TABLE(id bigint, at timestamp with time zone, actor_name text, action text, subject_user uuid, subject_name text, practice_id uuid, summary text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
    select a.id, a.at, a.actor_name, a.action, a.subject_user, a.subject_name, a.practice_id, a.summary
    from public.activity_log a
    where (p_user is null or a.subject_user = p_user) and (p_before is null or a.id < p_before)
    order by a.id desc limit least(greatest(coalesce(p_limit, 200), 1), 1000);
end;
$$;

--
-- Name: coach_add_player(uuid, uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_add_player(p_practice uuid, p_user uuid, p_role text, p_how text DEFAULT 'owe'::text) RETURNS jsonb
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
  if pr.cancelled then raise exception 'This was cancelled.'; end if;
  if now() < public.checkin_opens(pr.starts_at) then
    raise exception '%', 'Check-in has not opened yet (30 minutes before the start). '
      || case when public.is_admin() then 'Use Invite so they can sign up themselves.' else 'Until then they can sign up themselves.' end;
  end if;
  if not public.is_admin() and now() > public.checkin_closes(pr.ends_at) then
    raise exception 'This ended more than a day ago. Ask an admin to add them.';
  end if;
  if p_role = 'goalie' and pr.goalie_cap = 0 then raise exception 'This has no goalie spots.'; end if;
  select * into p from public.profiles where id = p_user;
  if not found then raise exception 'No account for that player.'; end if;
  select * into s from public.signups where practice_id = p_practice and user_id = p_user
    and status in ('pending', 'confirmed', 'waitlist') for update;
  if found and s.status = 'confirmed' then raise exception 'They are already on the list.'; end if;

  perform public.lock_membership_bucket(p_user, pr.starts_at);   -- 019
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
    update public.signups set status = 'confirmed', role = p_role, paid_via = via, amount_cents = amt, credit_id = credit,
        hold_expires_at = null, owed_since = case when owed then now() end, discount_code_id = code, added_by = auth.uid()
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

--
-- Name: coach_add_practices(uuid, time without time zone, time without time zone, integer, integer, date, date, integer[], date[], text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_add_practices(p_pool uuid, p_start time without time zone, p_end time without time zone, p_field_cap integer, p_goalie_cap integer, p_from date, p_through date, p_weekdays integer[], p_dates date[], p_token text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO ''
    SET "TimeZone" TO 'UTC'
    AS $$
declare
  pacific constant text := 'America/Los_Angeles';
  pool public.venues;
  defaults public.settings;
  dates date[];
  rows jsonb;
  token text;
  ready boolean;
  added int;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_start is null or p_end is null or p_end <= p_start then raise exception 'Set a start time and a later end time.'; end if;
  if p_field_cap < 0 or p_goalie_cap < 0 then raise exception 'Spot limits must be zero or more.'; end if;

  if p_dates is not null then
    if cardinality(p_dates) = 0 or exists (select 1 from unnest(p_dates) as d(day) where not coalesce(isfinite(d.day), false)) then
      raise exception 'Pick one or more calendar dates.';
    end if;
    select array_agg(distinct d.day order by d.day) into dates from unnest(p_dates) as d(day);
  else
    if p_from is null or p_through is null or not isfinite(p_from) or not isfinite(p_through) or p_through < p_from then
      raise exception 'Choose a first date and a permit end date on or after it.';
    end if;
    if coalesce(cardinality(p_weekdays), 0) = 0
      or exists (select 1 from unnest(p_weekdays) as d(day) where d.day is null or d.day not between 1 and 7) then
      raise exception 'Pick one or more weekdays.';
    end if;
    if p_through - p_from > 366 * 7 then raise exception 'Choose up to 366 dates at a time.'; end if;
    select array_agg(p_from + n order by n) into dates
      from generate_series(0, p_through - p_from) as g(n)
      where extract(isodow from p_from + n) = any(p_weekdays);
  end if;
  if cardinality(dates) > 366 then raise exception 'Choose up to 366 dates at a time.'; end if;

  if p_token is not null then
    perform pg_advisory_xact_lock(hashtextextended('tsunami practice scheduling', 0));
  end if;
  select * into pool from public.venues where id = p_pool;
  if not found then raise exception 'Choose a saved pool.'; end if;
  select * into defaults from public.settings where id = 1;

  with proposed as (
    select d.day, pool.name as title, pool.address,
      (d.day + p_start) at time zone pacific as starts_at, (d.day + p_end) at time zone pacific as ends_at,
      coalesce(p_field_cap, defaults.field_cap) as field_cap, coalesce(p_goalie_cap, defaults.goalie_cap) as goalie_cap
    from unnest(dates) as d(day)
  ), checked as (
    select proposed.*,
      exists (select 1 from public.practices pr where pr.kind = 'practice' and pr.title = proposed.title
        and pr.starts_at = proposed.starts_at) as existing,
      case
        when starts_at <= now() then 'The start time has already passed.'
        when (starts_at at time zone pacific)::time <> p_start or (ends_at at time zone pacific)::time <> p_end
          then 'That time is unavailable on this daylight saving date.'
      end as problem
    from proposed
  )
  select coalesce(jsonb_agg(to_jsonb(checked) order by day), '[]'),
    count(*) filter (where not existing) > 0 and count(problem) filter (where not existing) = 0
  into rows, ready from checked;

  token := md5(rows::text);
  if p_token is null then
    return jsonb_build_object('rows', rows, 'token', token, 'ready', ready);
  end if;
  if token <> p_token then raise exception 'The schedule changed. Preview the dates again.'; end if;
  if not ready then raise exception 'Resolve the issues in the preview before adding practices.'; end if;

  insert into public.practices (kind, title, address, starts_at, ends_at, field_cap, goalie_cap)
    select 'practice', title, address, starts_at, ends_at, field_cap, goalie_cap
    from jsonb_to_recordset(rows) as proposed(title text, address text, starts_at timestamptz, ends_at timestamptz,
                                              field_cap int, goalie_cap int, existing boolean)
    where not existing order by starts_at;
  get diagnostics added = row_count;
  return jsonb_build_object('count', added);
end;
$$;

--
-- Name: coach_app_errors(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_app_errors() RETURNS TABLE(id bigint, kind text, message text, place text, screen text, build text, browser text, details text, times integer, first_at timestamp with time zone, last_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query select e.id, e.kind, e.message, e.place, e.screen, e.build, e.browser, e.details, e.times, e.first_at,
      e.last_at
    from public.app_errors e where e.last_at > now() - interval '90 days' order by e.last_at desc, e.id desc limit 50;
end;
$$;

--
-- Name: coach_attendance_sessions(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_attendance_sessions(p_weeks integer DEFAULT 26) RETURNS TABLE(starts_at timestamp with time zone, kind text, place text, source text, came integer, goalies integer, no_shows integer, late_cancels integer, waitlisted integer, spots integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
#variable_conflict use_column
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return query
  select x.starts_at, x.kind, x.place, x.source, x.came, x.goalies, x.no_shows, x.late_cancels, x.waitlisted, x.spots
  from public.attendance_sessions((date_trunc('week', now() at time zone 'America/Los_Angeles')
         - make_interval(weeks => greatest(least(p_weeks, 260), 1) - 1)) at time zone 'America/Los_Angeles') x
  order by x.starts_at desc;
end;
$$;

--
-- Name: coach_attendance_slots(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_attendance_slots(p_days integer DEFAULT 90) RETURNS TABLE(kind text, weekday integer, day_name text, start_time text, place text, sessions integer, avg_attended numeric, avg_spots numeric, fill_pct integer, avg_waitlisted numeric, no_shows integer, late_cancels integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
#variable_conflict use_column
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return query
  with s as (
    select x.*, extract(isodow from x.starts_at at time zone 'America/Los_Angeles')::int as dow,
      to_char(x.starts_at at time zone 'America/Los_Angeles', 'FMHH12:MI AM') as tm,
      (x.starts_at at time zone 'America/Los_Angeles')::time as tod
    from public.attendance_sessions(now() - make_interval(days => greatest(least(p_days, 3650), 1))) x
  )
  select s.kind, s.dow, trim(to_char(make_date(2024, 1, s.dow), 'Day')), s.tm, coalesce(s.place, ''), count(*)::int,
    round(avg(s.came), 1), round(avg(s.spots), 1),
    case when sum(s.spots) > 0 then round(100.0 * sum(s.came) filter (where s.spots is not null) / sum(s.spots))::int end,
    round(avg(s.waitlisted), 1), sum(s.no_shows)::int, sum(s.late_cancels)::int
  from s
  group by s.kind, s.dow, s.tm, coalesce(s.place, '')
  order by s.dow, min(s.tod), coalesce(s.place, '');
end;
$$;

--
-- Name: coach_attendance_weeks(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_attendance_weeks(p_weeks integer DEFAULT 26) RETURNS TABLE(week date, source text, sessions integer, attended integer, no_shows integer, late_cancels integer, players integer, spots integer, attended_of_spots integer, waitlisted integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
#variable_conflict use_column
declare
  first_week date := (date_trunc('week', now() at time zone 'America/Los_Angeles')
                      - make_interval(weeks => greatest(least(p_weeks, 260), 1) - 1))::date;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return query
  with weeks as (
    select generate_series(first_week, (now() at time zone 'America/Los_Angeles')::date, interval '1 week')::date as wk
  ),
  s as (
    select date_trunc('week', x.starts_at at time zone 'America/Los_Angeles')::date as wk, x.*
    from public.attendance_sessions(first_week::timestamp at time zone 'America/Los_Angeles') x
  )
  select w.wk,
    case when bool_or(s.source in ('app', 'both')) and bool_or(s.source in ('teamup', 'both')) then 'both'
         when bool_or(s.source in ('app', 'both')) then 'app'
         when bool_or(s.source = 'teamup') then 'teamup' end,
    count(s.session_key)::int, coalesce(sum(s.came), 0)::int, coalesce(sum(s.no_shows), 0)::int,
    coalesce(sum(s.late_cancels), 0)::int,
    (select count(distinct p) from s s2 cross join lateral unnest(s2.people) p where s2.wk = w.wk)::int,
    sum(s.spots)::int, (sum(s.came) filter (where s.spots is not null))::int, sum(s.waitlisted)::int
  from weeks w left join s on s.wk = w.wk
  group by w.wk
  order by w.wk;
end;
$$;

--
-- Name: coach_birthdays(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_birthdays(p_days integer DEFAULT 14) RETURNS TABLE(user_id uuid, name text, month_day text, days integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return query
  with b as (
    -- This year's birthday (29 Feb falls on 28 Feb in other years), or next year's once it has passed.
    select p.id, (p.birthday + make_interval(years => extract(year from today)::int - extract(year from p.birthday)::int))::date as this_year,
           p.birthday
    from public.profiles p where p.birthday is not null
  ), n as (
    select b.id, case when b.this_year >= today then b.this_year
                      else (b.birthday + make_interval(years => extract(year from today)::int + 1 - extract(year from b.birthday)::int))::date end as next_on
    from b
  )
  select n.id, public.person_name(n.id), to_char(n.next_on, 'FMMon FMDD'), n.next_on - today
  from n where n.next_on - today between 0 and greatest(p_days, 0)
  order by 4, 2;
end;
$$;

--
-- Name: coach_cancel_staff_invite(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_cancel_staff_invite(p_email text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare e text := lower(btrim(coalesce(p_email, '')));
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  delete from public.staff_invites where email = e;
  if found then
    perform public.log_action(auth.uid(), 'role', null, null, 'Cancelled staff access waiting for ' || e);
  end if;
end;
$$;

--
-- Name: coach_change_account_credit(uuid, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_change_account_credit(p_user uuid, p_cents integer, p_note text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare bal int; n text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'No account for that player.'; end if;
  if coalesce(p_cents, 0) = 0 then raise exception 'Enter an amount.'; end if;
  if abs(p_cents) > 100000 then raise exception 'That is more than $1,000. Check the amount.'; end if;
  if n is null then raise exception 'Add a note saying why.'; end if;
  perform public.lock_account_credit(p_user);
  bal := public.account_balance(p_user);
  if bal + p_cents < 0 then
    raise exception 'That would take their credit below $0 (they have $%).', to_char(bal / 100.0, 'FM999990.00');
  end if;
  insert into public.account_credit (user_id, cents, reason, note, created_by)
    values (p_user, p_cents, case when p_cents > 0 then 'added' else 'removed' end, n, auth.uid());
  perform public.log_action(auth.uid(), 'account_credit', p_user, null,
    (case when p_cents > 0 then 'Added $' else 'Removed $' end) || to_char(abs(p_cents) / 100.0, 'FM999990.00')
      || ' of account credit for ' || public.person_name(p_user) || ': ' || n);
  return bal + p_cents;
end;
$_$;

--
-- Name: coach_charge_close_account(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_charge_close_account() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if old.closed_at is null and new.closed_at is not null then
    if exists (select 1 from public.coach_charge_attempts a join public.signups s on s.id = a.signup_id
               where s.user_id = new.id and a.state = 'pending') then
      raise exception 'An unresolved card charge must be checked before closing your account.';
    end if;
    update public.coach_charge_attempts set params = params - 'receipt_email'
    where signup_id in (select id from public.signups where user_id = new.id);
  end if;
  return new;
end;
$$;

--
-- Name: coach_charge_terms(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_charge_terms(p_signup uuid, p_actor uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare a public.coach_charge_attempts; terms jsonb; eligibility_problem text;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then
    return jsonb_build_object('problem', 'Coaches only.');
  end if;
  select * into a from public.coach_charge_attempts where signup_id = p_signup and state = 'pending';
  if found then
    terms := public.owed_charge(p_signup, p_actor);
    eligibility_problem := terms->>'problem';
    if eligibility_problem is null and (terms->>'customer' is distinct from a.params->>'customer'
       or (terms->>'amount')::int is distinct from (a.params->>'amount')::int
       or terms->>'user_id' is distinct from a.params->'metadata'->>'user_id') then
      eligibility_problem := 'The payment details changed.';
    end if;
    return jsonb_build_object('attempt', to_jsonb(a), 'eligibility_problem', eligibility_problem,
      'expired', a.created_at < now() - interval '23 hours');
  end if;
  return public.owed_charge(p_signup, p_actor);
end;
$$;

--
-- Name: coach_credit_balances(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_credit_balances() RETURNS TABLE(user_id uuid, name text, balance_cents integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return query
  select x.id, public.person_name(x.id), x.bal
  from (select p.id, public.account_balance(p.id) as bal from public.profiles p
        where exists (select 1 from public.account_credit ac where ac.user_id = p.id)
           or exists (select 1 from teamup.customers c join teamup.account_credits t on t.email = c.email
                      where c.linked_user = p.id and t.balance_cents > 0)) x
  where x.bal > 0
  order by 3 desc, 2;
end;
$$;

--
-- Name: coach_crisis_cancel_practice(uuid, text, timestamp with time zone, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_crisis_cancel_practice(p_practice uuid, p_pivot_note text DEFAULT NULL::text, p_pin_until timestamp with time zone DEFAULT NULL::timestamp with time zone, p_publish boolean DEFAULT true) RETURNS jsonb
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
  message := 'Practice is cancelled. If you paid for this practice, you will receive a full refund.';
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
  return jsonb_build_object('notified', queued, 'refunds_queued', jsonb_array_length(result -> 'refunds'));
end;
$$;

--
-- Name: coach_discount_codes(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_discount_codes() RETURNS TABLE(id uuid, code text, percent_off integer, starts_on date, ends_on date, max_uses integer, for_practices boolean, plan_ids uuid[], plan_names text[], active boolean, note text, uses integer, drop_in_uses integer, membership_uses integer, saved_by integer, memberships_on_it integer, status text, updated_at timestamp with time zone, updated_by_name text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select c.id, c.code, c.percent_off, c.starts_on, c.ends_on, c.max_uses, c.for_practices, c.plan_ids,
    coalesce(array(select pl.name from public.plans pl where pl.id = any (c.plan_ids) order by pl.sort, pl.amount_cents), '{}'),
    c.active, c.note, public.code_uses(c.id),
    (select count(*) from public.signups s where s.discount_code_id = c.id
       and ((s.status = 'confirmed' and s.paid_via = 'stripe') or (s.status = 'pending' and s.hold_expires_at > now())))::int,
    (select count(*) from public.discount_uses u where u.code_id = c.id)::int,
    (select count(*) from public.profiles p where p.discount_code_id = c.id)::int,
    (select count(*) from public.memberships m where m.discount_code_id = c.id and m.stripe_subscription_id is not null
       and m.status in ('active', 'trialing', 'past_due') and not m.cancel_at_period_end)::int,
    case when not c.active then 'off'
         when c.ends_on is not null and c.ends_on < (now() at time zone 'America/Los_Angeles')::date then 'ended'
         when c.starts_on > (now() at time zone 'America/Los_Angeles')::date then 'scheduled'
         when c.max_uses is not null and public.code_uses(c.id) >= c.max_uses then 'used_up'
         else 'live' end,
    c.updated_at, trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, ''))
  from public.discount_codes c left join public.profiles u on u.id = c.updated_by
  order by c.active desc, c.created_at desc;
end;
$$;

--
-- Name: coach_dismiss_club_alert(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_dismiss_club_alert(p_alert uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not public.is_staff() then raise exception 'Staff only. Sign in with two-step verification.'; end if;
  update public.club_alerts set pin_until = now() where id = p_alert and pin_until > now();
end;
$$;

--
-- Name: coach_edit_agreement(uuid, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_edit_agreement(p_agreement uuid, p_title text, p_body text, p_url text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  update public.agreements set title = coalesce(nullif(trim(p_title), ''), title), body = coalesce(p_body, ''),
    url = nullif(trim(coalesce(p_url, '')), '')
  where id = p_agreement;
end;
$$;

--
-- Name: coach_edit_practices(date, date, integer[], text, time without time zone, uuid, time without time zone, time without time zone, integer, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_edit_practices(p_from date, p_through date, p_weekdays integer[], p_pool text, p_current_start time without time zone, p_new_pool uuid, p_start time without time zone, p_end time without time zone, p_field_cap integer, p_goalie_cap integer, p_token text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO ''
    SET "TimeZone" TO 'UTC'
    AS $$
declare
  pacific constant text := 'America/Los_Angeles';
  pool public.venues;
  rows jsonb;
  token text;
  ready boolean;
  keep_end text;
  changed int;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_from is null or not isfinite(p_from) or (p_through is not null and (not isfinite(p_through) or p_through < p_from)) then
    raise exception 'Choose a start date and, if needed, an end date on or after it.';
  end if;
  if exists (select 1 from unnest(p_weekdays) as d(day) where d.day is null or d.day not between 1 and 7) then
    raise exception 'Choose valid weekdays.';
  end if;
  if p_field_cap < 0 or p_goalie_cap < 0 then raise exception 'Spot limits must be zero or more.'; end if;
  if p_new_pool is null and p_start is null and p_end is null and p_field_cap is null and p_goalie_cap is null then
    raise exception 'Enter at least one change.';
  end if;

  if p_token is not null then
    -- Serialize both batch writers and lock practices in the same order used by hold expiry.
    perform pg_advisory_xact_lock(hashtextextended('tsunami practice scheduling', 0));
  end if;
  if p_new_pool is not null then
    select * into pool from public.venues where id = p_new_pool;
    if not found then raise exception 'Choose a saved pool.'; end if;
  end if;

  with matched as materialized (
    select id
    from public.practices
    where kind = 'practice' and not cancelled and starts_at > now()
      and starts_at >= (p_from::timestamp at time zone pacific)
      and (p_through is null or (starts_at at time zone pacific)::date <= p_through)
      and (coalesce(cardinality(p_weekdays), 0) = 0 or extract(isodow from starts_at at time zone pacific) = any(p_weekdays))
      and (p_pool is null or title = p_pool)
      and (p_current_start is null or date_trunc('minute', starts_at at time zone pacific)::time = p_current_start)
  ), proposed as (
    select pr.id, pr.title as old_title, pr.address as old_address, pr.starts_at as old_start, pr.ends_at as old_end,
      pr.field_cap as old_field_cap, pr.goalie_cap as old_goalie_cap,
      coalesce(pool.name, pr.title) as title, coalesce(pool.address, pr.address) as address,
      coalesce(((pr.starts_at at time zone pacific)::date + p_start) at time zone pacific, pr.starts_at) as starts_at,
      coalesce(((pr.ends_at at time zone pacific)::date + p_end) at time zone pacific, pr.ends_at) as ends_at,
      coalesce(p_field_cap, pr.field_cap) as field_cap, coalesce(p_goalie_cap, pr.goalie_cap) as goalie_cap
    from public.practices pr join matched using (id)
  ), edits as materialized (
    select proposed.*, occupied.*
    from proposed cross join lateral practice_scheduling.occupied(proposed.id) occupied
    where (title, address, starts_at, ends_at, field_cap, goalie_cap)
       is distinct from (old_title, old_address, old_start, old_end, old_field_cap, old_goalie_cap)
  ), checked as (
    select edit.*,
      case
        when starts_at <= now() then 'The new start time has already passed.'
        when ends_at <= starts_at then 'End time must be after the start time.'
        when (p_start is not null and (starts_at at time zone pacific)::time <> p_start)
          or (p_end is not null and (ends_at at time zone pacific)::time <> p_end)
          then 'That time is unavailable on this daylight saving date.'
        when field_cap < old_field_cap and field_cap < field_taken then 'Field limit is below the number of booked or held spots.'
        when goalie_cap < old_goalie_cap and goalie_cap < goalie_taken then 'Goalie limit is below the number of booked or held spots.'
        when (title, starts_at) is distinct from (old_title, old_start) and (
          exists (select 1 from edits other where other.id <> edit.id and other.title = edit.title and other.starts_at = edit.starts_at)
          or exists (select 1 from public.practices other
            where other.kind = 'practice' and not other.cancelled and other.title = edit.title and other.starts_at = edit.starts_at
              and not exists (select 1 from edits moving where moving.id = other.id))
        ) then 'A practice at this pool already starts at the proposed time.'
      end as problem
    from edits edit
  )
  select coalesce(jsonb_agg(to_jsonb(checked) order by old_start, id), '[]'),
    count(*) > 0 and count(problem) = 0
  into rows, ready from checked;

  token := md5(rows::text);
  if p_token is null then
    return jsonb_build_object('rows', rows, 'token', token, 'ready', ready);
  end if;
  if token <> p_token then raise exception 'The schedule or bookings changed. Preview the changes again.'; end if;
  if not ready then raise exception 'Resolve the issues in the preview before saving.'; end if;

  -- Re-read the preview under the same practice locks taken by normal bookings.
  perform pr.id from public.practices pr
    join jsonb_to_recordset(rows) as edit(id uuid) using (id) order by pr.id for update of pr;
  if (public.coach_edit_practices(p_from, p_through, p_weekdays, p_pool, p_current_start, p_new_pool,
        p_start, p_end, p_field_cap, p_goalie_cap) ->> 'token') <> p_token then
    raise exception 'The schedule or bookings changed. Preview the changes again.';
  end if;

  keep_end := current_setting('app.keep_practice_end', true);
  perform set_config('app.keep_practice_end', 'on', true);
  update public.practices pr
    set title = edit.title, address = edit.address, starts_at = edit.starts_at, ends_at = edit.ends_at,
        field_cap = edit.field_cap, goalie_cap = edit.goalie_cap
    from jsonb_to_recordset(rows) as edit(id uuid, title text, address text, starts_at timestamptz,
                                        ends_at timestamptz, field_cap int, goalie_cap int)
    where pr.id = edit.id;
  get diagnostics changed = row_count;
  perform set_config('app.keep_practice_end', coalesce(keep_end, ''), true);
  return jsonb_build_object('count', changed);
end;
$$;

--
-- Name: coach_end_pause(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_end_pause(p_pause uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pz public.membership_pauses; today date := (now() at time zone 'America/Los_Angeles')::date; days int;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select * into pz from public.membership_pauses where id = p_pause and removed_at is null for update;
  if not found then raise exception 'Pause not found.'; end if;
  perform 1 from public.memberships where user_id = pz.user_id for update;
  if pz.ends_on < today then raise exception 'That pause is already over.'; end if;
  if pz.starts_on >= today then
    days := 0;
    update public.membership_pauses set removed_at = now(), shift_days = 0 where id = pz.id;
  else
    days := today - pz.starts_on;
    update public.membership_pauses set ends_on = today - 1, shift_days = days where id = pz.id;
  end if;
  perform public.shift_membership_end(pz.user_id, days - pz.shift_days);
  perform public.log_action(auth.uid(), 'membership_pause', pz.user_id, null,
    case when days = 0 then 'Removed the pause on ' else 'Ended early the pause on ' end || public.person_name(pz.user_id)
      || '''s membership (' || to_char(pz.starts_on, 'FMMon FMDD') || '–' || to_char(pz.ends_on, 'FMMon FMDD') || ')');
  return jsonb_build_object('id', pz.id, 'shift_days', days, 'stripe_subscription_id', pz.stripe_subscription_id);
end;
$$;

--
-- Name: coach_failed_payments(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_failed_payments(p_days integer DEFAULT 90) RETURNS TABLE(id bigint, user_id uuid, name text, email text, plan text, amount_cents integer, first_failed_at timestamp with time zone, last_failed_at timestamp with time zone, attempts integer, next_attempt_at timestamp with time zone, reason text, status text, resolved_at timestamp with time zone, covered_until timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select f.id, f.user_id, trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), p.email, pl.name, f.amount_cents,
    f.first_failed_at, f.last_failed_at, f.attempts, f.next_attempt_at, f.reason, f.status, f.resolved_at,
    case when f.status = 'retrying' and m.status = 'past_due' and m.past_due_since is not null
         then m.past_due_since + interval '1 day' end
  from public.payment_failures f
  left join public.profiles p on p.id = f.user_id
  left join public.plans pl on pl.id = f.plan_id
  left join public.memberships m on m.user_id = f.user_id and m.stripe_subscription_id = f.stripe_subscription_id
  where f.status = 'retrying' or p_days is null or f.last_failed_at >= now() - make_interval(days => p_days)
  order by (f.status = 'retrying') desc, f.last_failed_at desc;
end;
$$;

--
-- Name: coach_find_tournament_players(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_find_tournament_players(p_tournament uuid, p_query text) RETURNS TABLE(id uuid, name text, email text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare needle text := lower(btrim(coalesce(p_query, '')));
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if char_length(needle) not between 2 and 254 then return; end if;
  return query
    select pf.id, public.person_name(pf.id), case when public.is_admin() then pf.email end
    from public.profiles pf
    where pf.closed_at is null
      and (strpos(lower(concat_ws(' ', pf.first_name, pf.last_name)), needle) > 0
           or (public.is_admin() and strpos(lower(pf.email), needle) > 0))
      and not exists (select 1 from public.tournament_players p
                      where p.tournament_id = p_tournament and p.user_id = pf.id and p.status = 'spot')
    order by pf.first_name, pf.last_name, pf.id limit 8;
end;
$$;

--
-- Name: FUNCTION coach_find_tournament_players(p_tournament uuid, p_query text); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.coach_find_tournament_players(p_tournament uuid, p_query text) IS 'Coach-only: look up accounts by name to give a spot to. Emails are searched and shown for admins.';

--
-- Name: coach_find_walk_in_players(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_find_walk_in_players(p_practice uuid, p_query text) RETURNS TABLE(id uuid, first_name text, last_name text, email text, card_charge_ok boolean)
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
declare needle text := lower(trim(coalesce(p_query, '')));
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if char_length(needle) < 2 or char_length(needle) > 254
    or not exists (select 1 from public.practices pr where pr.id=p_practice) then return; end if;

  return query
  select pf.id,pf.first_name,pf.last_name,pf.email,pf.card_charge_ok_at is not null
  from public.profiles pf
  where pf.closed_at is null
    and (strpos(lower(concat_ws(' ',pf.first_name,pf.last_name)),needle)>0 or strpos(lower(pf.email),needle)>0)
    and not exists (select 1 from public.signups s
      where s.practice_id=p_practice and s.user_id=pf.id and s.status='confirmed')
  order by pf.first_name,pf.last_name,pf.id limit 8;
end;
$$;

--
-- Name: coach_give_tournament_spot(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_give_tournament_spot(p_tournament uuid, p_user uuid, p_role text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  t public.tournaments;
  had public.tournament_players;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if p_role is null or p_role not in ('field', 'goalie') then raise exception 'Pick field or goalie.'; end if;
  select * into t from public.tournaments where id = p_tournament for update;
  if not found then raise exception 'Tournament not found.'; end if;
  if t.field_cap is null then raise exception 'Set the field and goalie spots first.'; end if;
  perform 1 from public.profiles p where p.id = p_user and p.closed_at is null for key share;
  if not found then raise exception 'No account for that player.'; end if;
  if public.is_under_18(p_user) then raise exception '%', public.under_18_message(); end if;
  select * into had from public.tournament_players p where p.tournament_id = p_tournament and p.user_id = p_user;
  if had.status = 'spot' and had.role = p_role then return; end if;

  insert into public.tournament_players as p (tournament_id, user_id, answer, role, status, said_in_at, answered_at)
  values (p_tournament, p_user, 'in', p_role, 'spot', clock_timestamp(), clock_timestamp())
  on conflict (tournament_id, user_id) do update set
    answer = 'in', role = excluded.role, status = 'spot', said_in_at = coalesce(p.said_in_at, excluded.said_in_at);
  perform public.fill_tournament(p_tournament);
  if had.status is distinct from 'spot' then perform public.tell_tournament_spot(p_tournament, p_user); end if;
  perform public.log_action(auth.uid(), 'tournament', p_user, null,
    'Gave ' || public.person_name(p_user) || ' a ' || p_role || ' spot at ' || t.name);
end;
$$;

--
-- Name: FUNCTION coach_give_tournament_spot(p_tournament uuid, p_user uuid, p_role text); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.coach_give_tournament_spot(p_tournament uuid, p_user uuid, p_role text) IS 'Coach-only: put a player on the roster, whatever their answer and even over the limit, or change their position.';

--
-- Name: credits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.credits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kinds text[] DEFAULT '{practice}'::text[] NOT NULL,
    granted integer NOT NULL,
    expires_on date,
    note text DEFAULT ''::text NOT NULL,
    source text DEFAULT 'coach'::text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    teamup_customer uuid,
    teamup_pack text,
    CONSTRAINT credits_granted_check CHECK ((granted > 0)),
    CONSTRAINT credits_kinds_check CHECK (((kinds <@ ARRAY['practice'::text, 'event'::text, 'olympic_club'::text, 'bootcamp'::text]) AND (kinds <> '{}'::text[]))),
    CONSTRAINT credits_source_check CHECK ((source = ANY (ARRAY['coach'::text, 'teamup'::text, 'pack'::text])))
);

--
-- Name: coach_grant_credits(uuid, text[], integer, date, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_grant_credits(p_user uuid, p_kinds text[], p_count integer, p_expires date, p_note text) RETURNS public.credits
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare c public.credits;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if coalesce(p_count, 0) <= 0 then raise exception 'Give at least one credit.'; end if;
  insert into public.credits (user_id, kinds, granted, expires_on, note, source, created_by)
    values (p_user, coalesce(nullif(p_kinds, '{}'), '{practice}'), p_count, p_expires, coalesce(p_note, ''), 'coach', auth.uid())
    returning * into c;
  perform public.membership_activated(p_user);
  return c;
end;
$$;

--
-- Name: coach_invite(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_invite(p_practice uuid, p_email text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare p public.profiles;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into p from public.profiles where lower(email) = lower(trim(p_email));
  if not found then raise exception 'No account with that email yet. Ask them to sign up first.'; end if;
  if not exists (select 1 from public.practices where id = p_practice) then raise exception 'Practice not found.'; end if;
  insert into public.invites (practice_id, user_id, invited_by) values (p_practice, p.id, auth.uid()) on conflict do nothing;
  return trim(p.first_name || ' ' || p.last_name);
end;
$$;

--
-- Name: coach_invite_staff(text, public.app_role); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_invite_staff(p_email text, p_role public.app_role) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare e text := lower(btrim(coalesce(p_email, '')));
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_role is null or p_role not in ('admin', 'coach') then raise exception 'Choose admin or coach.'; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter an email address.'; end if;
  if exists (select 1 from auth.users u where lower(u.email) = e and u.email_confirmed_at is not null) then
    if exists (select 1 from auth.users u join public.profiles p on p.id = u.id
               where lower(u.email) = e and u.email_confirmed_at is not null and public.staff_rank(p.role) >= public.staff_rank(p_role)) then
      raise exception 'They already have this access or more. To change it, open them on the Members tab.';
    end if;
    perform public.coach_set_role(e, p_role);
    delete from public.staff_invites where email = e;
    return 'applied';
  end if;
  insert into public.staff_invites (email, role, invited_by) values (e, p_role, auth.uid())
    on conflict (email) do update set role = excluded.role, invited_by = excluded.invited_by, created_at = now();
  perform public.log_action(auth.uid(), 'role', null, null,
    'Added ' || e || ' as ' || case p_role when 'admin' then 'an admin' else 'a coach (attendance only)' end || ' once they sign up');
  return 'waiting';
end;
$_$;

--
-- Name: coach_mark_paid(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_mark_paid(p_signup uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups; pr public.practices; cap int; taken int;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  -- The practice first, then the signup (011's order).
  select * into pr from public.practices where id = (select practice_id from public.signups where id = p_signup) for update;
  select * into s from public.signups where id = p_signup for update;
  if not found then return; end if;
  if s.status in ('pending', 'waitlist') then
    if pr.cancelled then raise exception 'This has been cancelled.'; end if;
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

--
-- Name: coach_mark_tournament_paid(uuid, uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_mark_tournament_paid(p_tournament uuid, p_user uuid, p_paid boolean DEFAULT true) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare t public.tournaments;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into t from public.tournaments where id = p_tournament for update;
  if not found then raise exception 'Tournament not found.'; end if;
  if coalesce(p_paid, true) then
    if coalesce(t.price_cents, 0) = 0 then raise exception 'This tournament has no price.'; end if;
    if not exists (select 1 from public.tournament_players p
                   where p.tournament_id = p_tournament and p.user_id = p_user and p.status = 'spot') then
      raise exception 'They need a spot on the roster first.';
    end if;
    if exists (select 1 from public.tournament_payments tp
               where tp.tournament_id = p_tournament and tp.user_id = p_user and tp.status = 'paid') then
      raise exception 'They already paid.';
    end if;
    update public.tournament_payments set status = 'closed'
    where tournament_id = p_tournament and user_id = p_user and status = 'open';
    insert into public.tournament_payments (tournament_id, user_id, role, status, method, amount_cents, paid_at)
    select p_tournament, p_user, p.role, 'paid', 'coach', t.price_cents, now()
    from public.tournament_players p where p.tournament_id = p_tournament and p.user_id = p_user;
    perform public.send_tournament_refunds_soon();
  else
    update public.tournament_payments set status = 'closed'
    where tournament_id = p_tournament and user_id = p_user and status = 'paid' and method = 'coach';
    if not found then raise exception 'They paid by card. Refund it from Payments.'; end if;
  end if;
  perform public.log_action(auth.uid(), 'tournament', p_user, null,
    case when coalesce(p_paid, true) then 'Marked ' else 'Unmarked ' end || public.person_name(p_user)
      || ' as paid for ' || t.name);
end;
$$;

--
-- Name: FUNCTION coach_mark_tournament_paid(p_tournament uuid, p_user uuid, p_paid boolean); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.coach_mark_tournament_paid(p_tournament uuid, p_user uuid, p_paid boolean) IS 'Admin-only: record that a player paid for a tournament outside the app, or undo it. No card is charged.';

--
-- Name: coach_member_credits(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_member_credits(p_user uuid) RETURNS TABLE(id uuid, kinds text[], granted integer, left_count integer, expires_on date, note text, source text, created_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select c.id, c.kinds, c.granted, public.credits_left(c.id), c.expires_on, c.note, c.source, c.created_at
  from public.credits c where c.user_id = p_user order by c.created_at desc;
end;
$$;

--
-- Name: coach_member_history(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_member_history(p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return public.history_for(p_user);
end;
$$;

--
-- Name: coach_member_note(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_member_note(p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return jsonb_build_object(
    'note', (select note from public.staff_notes where user_id = p_user),
    'teamup_note', (select string_agg(c.notes, E'\n' order by c.name) from teamup.customers c
                    where c.linked_user = p_user and nullif(trim(c.notes), '') is not null),
    'allergies', (select allergies from public.profiles where id = p_user));
end;
$$;

--
-- Name: coach_members(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_members(p_days integer DEFAULT 90) RETURNS TABLE(id uuid, email text, first_name text, last_name text, role public.app_role, phone text, usaw_number text, usaw_expires date, birthday date, age_dec31 integer, emergency_name text, emergency_relationship text, emergency_phone text, created_at timestamp with time zone, tier_id uuid, tier_name text, tier_set boolean, tier_until date, tier_note text, can_sign_up boolean, membership_status text, membership_plan text, membership_renews timestamp with time zone, agreements_ok boolean, sign_in text, practices integer, cancels integer, late_cancels integer, no_shows integer, last_practice timestamp with time zone, gender text, pronouns text, address_line1 text, address_line2 text, city text, region text, postcode text, country text, marketing_preference text, medical_notes text, profile_confirmed_at timestamp with time zone, membership_covers boolean, membership_ends boolean, membership_source text, membership_note text, complimentary boolean, credits_left integer, usaw_status text, usaw_status_as_of date, usaw_choice_pending boolean, usaw_choice_count integer, legal_name text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select p.id, p.email, p.first_name, p.last_name, p.role, p.phone,
    p.usaw_number, p.usaw_expires, p.birthday,
    case when p.birthday is null then null
         else extract(year from age(make_date(extract(year from (now() at time zone 'America/Los_Angeles'))::int, 12,
           31), p.birthday))::int end,
    p.emergency_name, p.emergency_relationship, p.emergency_phone, p.created_at,
    t.id, t.name, p.tier_id is not null and (p.tier_until is null or p.tier_until >= (now() at time zone
      'America/Los_Angeles')::date),
    p.tier_until, p.tier_note, coalesce(t.can_sign_up, true),
    m.status, pl.name, m.current_period_end,
    public.missing_agreement(p.id) is null,
    coalesce((select string_agg(x, ', ') from jsonb_array_elements_text(coalesce(u.raw_app_meta_data -> 'providers',
      '[]'::jsonb)) x), 'email'),
    coalesce(c.practices, 0) + tc.practices, coalesce(c.cancels, 0) + tc.cancels, coalesce(c.late_cancels, 0) +
      tc.late_cancels,
    coalesce(c.no_shows, 0) + tc.no_shows, greatest(c.last_practice, tc.last_practice),
    p.gender, p.pronouns, p.address_line1, p.address_line2, p.city, p.region, p.postcode, p.country,
    p.marketing_preference, p.medical_notes, p.profile_confirmed_at,
    public.member_covers(p.id, now()), m.cancel_at_period_end, m.source, m.note,
    pl.billing = 'coach' and public.member_covers(p.id, now()),
    coalesce((select sum(public.credits_left(cr.id))::int from public.credits cr where cr.user_id = p.id
              and (cr.expires_on is null or cr.expires_on >= (now() at time zone 'America/Los_Angeles')::date)), 0),
    p.usaw_status, p.usaw_status_as_of, p.usaw_choice is not null,
    case when jsonb_typeof(p.usaw_choice) = 'array' then jsonb_array_length(p.usaw_choice) end, p.legal_name
  from public.profiles p
  left join auth.users u on u.id = p.id
  left join lateral (select * from public.tier_of(p.id, now())) t on true
  left join public.memberships m on m.user_id = p.id
  left join public.plans pl on pl.id = m.plan_id
  left join lateral (
    select
      count(*) filter (where s.status = 'confirmed' and pr.ends_at < now() and not s.no_show)::int as practices,
      count(*) filter (where s.cancel_reason = 'self')::int as cancels,
      count(*) filter (where s.cancel_reason = 'self' and s.late_cancel)::int as late_cancels,
      count(*) filter (where s.status = 'confirmed' and s.no_show)::int as no_shows,
      max(pr.starts_at) filter (where s.status = 'confirmed' and pr.ends_at < now()) as last_practice
    from public.signups s join public.practices pr on pr.id = s.practice_id
    where s.user_id = p.id and (p_days is null or pr.starts_at >= now() - make_interval(days => p_days))
  ) c on true
  cross join lateral teamup.session_counts(p.id, p_days) tc
  where p.closed_at is null
  order by lower(p.last_name), lower(p.first_name), p.email;
end;
$$;

--
-- Name: coach_money_checks(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_money_checks(p_limit integer DEFAULT 10) RETURNS TABLE(id bigint, ran_at timestamp with time zone, ran_by_name text, days integer, charges_checked integer, other_apps integer, fees_updated integer, problems integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query select m.id, m.ran_at, case when m.ran_by is null then 'nightly' else public.person_name(m.ran_by) end,
    m.days, m.charges_checked, m.other_apps, m.fees_updated, jsonb_array_length(m.problems)
    from public.money_checks m order by m.id desc limit least(greatest(coalesce(p_limit, 10), 1), 100);
end;
$$;

--
-- Name: coach_money_lines(date, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_money_lines(p_from date, p_to date) RETURNS TABLE(paid_at timestamp with time zone, month date, receipt_no bigint, name text, category text, kind text, description text, amount_cents integer, fee_cents integer, stripe_id text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select p.created_at, date_trunc('month', p.created_at at time zone 'America/Los_Angeles')::date, p.receipt_no,
    coalesce(nullif(trim(pf.first_name || ' ' || pf.last_name), ''), pf.email),
    case when coalesce(o.kind, p.kind) = 'membership' then 'Memberships'
         when coalesce(o.kind, p.kind) = 'pack' then 'Bootcamps'
         when coalesce(o.kind, p.kind) = 'tournament' then 'Tournaments'
         when pr.kind = 'event' then 'Events'
         when pr.kind = 'olympic_club' then 'Olympic Club'
         when pr.kind = 'bootcamp' then 'Bootcamps'
         when pr.kind = 'practice' then 'Practices'
         else 'Other' end,
    p.kind, p.description, p.amount_cents, p.fee_cents, p.stripe_id
  from public.payments p
  join public.profiles pf on pf.id = p.user_id
  -- A refund belongs with the payment it refunded (a practice payment's intent, or a membership invoice's intent).
  left join lateral (select x.kind, x.signup_id from public.payments x
                     where p.kind = 'refund' and x.kind <> 'refund' and (x.stripe_id = p.refund_for or x.payment_intent
                       = p.refund_for)
                     limit 1) o on true
  left join public.signups s on s.id = coalesce(p.signup_id, o.signup_id)
  left join public.practices pr on pr.id = s.practice_id
  where (p.created_at at time zone 'America/Los_Angeles')::date between p_from and p_to
  order by p.created_at, p.receipt_no;
end;
$$;

--
-- Name: coach_money_report(date, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_money_report(p_from date, p_to date) RETURNS TABLE(month date, category text, payments integer, gross_cents integer, refunds_cents integer, fees_cents integer, net_cents integer, fees_unknown integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select l.month, l.category,
    count(*) filter (where l.kind <> 'refund')::int,
    coalesce(sum(l.amount_cents) filter (where l.kind <> 'refund'), 0)::int,
    coalesce(-sum(l.amount_cents) filter (where l.kind = 'refund'), 0)::int,
    coalesce(sum(l.fee_cents), 0)::int,
    (coalesce(sum(l.amount_cents), 0) - coalesce(sum(l.fee_cents), 0))::int,
    count(*) filter (where l.kind <> 'refund' and l.fee_cents is null and l.amount_cents > 0)::int
  from public.coach_money_lines(p_from, p_to) l
  group by l.month, l.category
  union all
  -- Marked paid by a coach: money that did not go through Stripe, in the month of the session.
  select date_trunc('month', pr.starts_at at time zone 'America/Los_Angeles')::date, 'Paid to a coach', count(*)::int,
    coalesce(sum(s.amount_cents), 0)::int, 0, 0, coalesce(sum(s.amount_cents), 0)::int, 0
  from public.signups s join public.practices pr on pr.id = s.practice_id
  where s.paid_via = 'manual' and s.status = 'confirmed' and s.amount_cents > 0
    and (pr.starts_at at time zone 'America/Los_Angeles')::date between p_from and p_to
  group by 1
  order by 1, 2;
end;
$$;

--
-- Name: coach_owed(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_owed() RETURNS TABLE(signup_id uuid, user_id uuid, name text, email text, practice_id uuid, label text, starts_at timestamp with time zone, amount_cents integer, owed_since timestamp with time zone, added_by_name text, card_ok boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select s.id, s.user_id, trim(p.first_name || ' ' || p.last_name), p.email, s.practice_id, public.owed_label(s.id),
         pr.starts_at, s.amount_cents, s.owed_since, trim(c.first_name || ' ' || c.last_name),
         p.card_charge_ok_at is not null and p.stripe_customer_id is not null
  from public.signups s
  join public.profiles p on p.id = s.user_id
  join public.practices pr on pr.id = s.practice_id
  left join public.profiles c on c.id = s.added_by
  where public.is_coach() and s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null
  order by pr.starts_at, p.first_name, p.last_name;
$$;

--
-- Name: coach_pack_checkout_holds(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_pack_checkout_holds() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return (
    select coalesce(jsonb_agg(to_jsonb(hold) order by hold.held_since, hold.id), '[]'::jsonb)
    from (
      select p.id, public.person_name(p.user_id) as name, p.bootcamp, p.credit_cents,
        p.created_at as held_since, r.id as reservation_id, r.stripe_customer_id,
        coalesce(r.session_id, p.stripe_session_id) as session_id,
        coalesce(r.created_at <= now() - interval '25 hours'
          and r.session_id is null and p.stripe_session_id is null
          and not exists (select 1 from public.rejected_pack_checkouts where purchase_id = p.id), false)
          as can_record_absence
      from public.pack_purchases p
      left join public.booking_checkout_reservations r on r.kind = 'pack' and r.booking_id = p.id
      where p.checkout_reconciled_at is null
        and (r.id is not null or p.stripe_session_id is not null)
        and (
          (p.status = 'pending' and p.hold_expires_at <= now())
          or (p.status = 'cancelled' and p.bootcamp = (select pack_bootcamp from public.settings)
            and not public.rejected_pack_checkouts_settled(p.id))
        )
    ) hold
  );
end;
$$;

--
-- Name: coach_pack_refund_quote(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_pack_refund_quote(p_credit uuid, p_payment uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pid uuid; q jsonb;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select pp.id into pid from public.pack_purchases pp
  where (p_credit is not null and pp.credit_id = p_credit)
     or (p_payment is not null and pp.payment_intent = (select stripe_id from public.payments where id = p_payment and kind = 'pack'))
  order by pp.created_at desc limit 1;
  if pid is null then raise exception 'That is not a bootcamp pack bought here.'; end if;
  q := public.pack_refund_quote(pid);
  return q || jsonb_build_object('failed_cents', coalesce(public.refund_failed_left((q ->> 'payment_id')::uuid), 0));
end;
$$;

--
-- Name: coach_pauses(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_pauses(p_user uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', z.id, 'user_id', z.user_id, 'name', public.person_name(z.user_id),
                                                       'starts_on', z.starts_on, 'ends_on', z.ends_on, 'shift_days', z.shift_days,
                                                       'note', z.note, 'stripe', z.stripe_subscription_id is not null,
                                                       'created_at', z.created_at)
                                    order by z.starts_on desc)
                   from public.membership_pauses z
                   where z.removed_at is null and (p_user is null or z.user_id = p_user)
                     and z.ends_on >= (now() at time zone 'America/Los_Angeles')::date - 60), '[]'::jsonb);
end;
$$;

--
-- Name: coach_player_skills(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_player_skills(p_player uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if not exists (select 1 from public.profiles where id = p_player) then
    raise exception 'Player not found.';
  end if;
  return jsonb_build_object(
    'player_id', p_player,
    'skills', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id, 'tier', s.tier, 'category', s.category, 'title', s.title, 'summary', s.summary
      ) order by s.sort), '[]'::jsonb) from public.skills s),
    'statuses', (select coalesce(jsonb_object_agg(st.skill_id, st.status), '{}'::jsonb)
      from public.player_skill_status st where st.user_id = p_player),
    'notes', (select coalesce(jsonb_object_agg(n.skill_id, jsonb_build_object(
        'note', n.note, 'updated_at', n.updated_at
      )), '{}'::jsonb) from public.player_skill_notes n where n.player_id = p_player)
  );
end;
$$;

--
-- Name: coach_post_team_news(text, text, date, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_post_team_news(p_title text, p_body text, p_expires_on date, p_link_url text DEFAULT NULL::text, p_link_label text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
    raise exception 'Choose an expiry date.';
  end if;
  if p_expires_on < (now() at time zone 'America/Los_Angeles')::date then
    raise exception 'Choose today or a future expiry date.';
  end if;
  if clean_url is not null and (clean_url !~ '^https://[A-Za-z0-9.-]+' or length(clean_url) > 400) then
    raise exception 'Enter a valid https:// link.';
  end if;
  if clean_label is not null and length(clean_label) > 60 then
    raise exception 'Keep link labels to 60 characters or fewer.';
  end if;
  insert into public.team_news (title, body, link_url, link_label, expires_on, created_by)
  values (clean_title, clean_body, clean_url, clean_label, p_expires_on, auth.uid())
  returning id into new_id;
  perform public.log_action(auth.uid(), 'team_news', null, null, 'Posted team news: ' || clean_title);
  return new_id;
end;
$$;

--
-- Name: FUNCTION coach_post_team_news(p_title text, p_body text, p_expires_on date, p_link_url text, p_link_label text); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.coach_post_team_news(p_title text, p_body text, p_expires_on date, p_link_url text, p_link_label text) IS 'Coach-only: posts a club announcement that automatically expires after p_expires_on.';

--
-- Name: coach_problems(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_problems() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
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
  return out;
end;
$_$;

--
-- Name: agreements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agreements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kind text NOT NULL,
    version integer NOT NULL,
    title text NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    url text,
    published_at timestamp with time zone DEFAULT now() NOT NULL,
    published_by uuid,
    statements text[] DEFAULT '{}'::text[] NOT NULL,
    trial_statements text[] DEFAULT '{}'::text[] NOT NULL,
    counts_from integer NOT NULL,
    CONSTRAINT agreements_counts_from_check CHECK (((counts_from >= 1) AND (counts_from <= version))),
    CONSTRAINT agreements_kind_check CHECK ((kind = ANY (ARRAY['code_of_conduct'::text, 'usa_water_polo'::text, 'privacy'::text]))),
    CONSTRAINT agreements_trial_statements_check CHECK (((cardinality(trial_statements) = 0) OR ((kind = 'usa_water_polo'::text) AND (cardinality(statements) > 0)))),
    CONSTRAINT agreements_url_https CHECK (((url IS NULL) OR (url ~* '^https://[^[:space:]]+$'::text))),
    CONSTRAINT agreements_version_check CHECK ((version > 0))
);

--
-- Name: COLUMN agreements.statements; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.agreements.statements IS 'Statements the player ticks one by one; all must be ticked to accept.';

--
-- Name: COLUMN agreements.trial_statements; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.agreements.trial_statements IS 'Statements for players on a USA Water Polo trial. When set, players choose membership or trial and tick only that list (statements is the list for members).';

--
-- Name: COLUMN agreements.counts_from; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.agreements.counts_from IS 'The earliest version whose acceptance still counts for this version. Equal to version when everyone is asked again.';

--
-- Name: coach_publish_agreement(text, text, text, text, text[], text[], boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_publish_agreement(p_kind text, p_title text, p_body text, p_url text, p_statements text[] DEFAULT NULL::text[], p_trial_statements text[] DEFAULT NULL::text[], p_ask_again boolean DEFAULT true) RETURNS public.agreements
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare a public.agreements; prev public.agreements; st text[]; tst text[]; v int;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  st := array(select trim(x) from unnest(coalesce(p_statements, '{}')) x where trim(x) <> '');
  tst := array(select trim(x) from unnest(coalesce(p_trial_statements, '{}')) x where trim(x) <> '');
  if cardinality(tst) > 0 and p_kind <> 'usa_water_polo' then
    raise exception 'Only the USA Water Polo agreement has statements for players on a trial.';
  end if;
  if cardinality(tst) > 0 and cardinality(st) = 0 then
    raise exception 'Add the statements for members too.';
  end if;
  if coalesce(trim(p_body), '') = '' and coalesce(trim(p_url), '') = '' and cardinality(st) = 0 then
    raise exception 'Add the text, a link or the statements to agree to.';
  end if;
  select * into prev from public.current_agreements where kind = p_kind;
  v := coalesce(prev.version, 0) + 1;
  insert into public.agreements (kind, version, title, body, url, statements, trial_statements, counts_from, published_by)
  values (p_kind, v,
          coalesce(nullif(trim(p_title), ''), case p_kind when 'privacy' then 'Privacy policy'
                                                          when 'usa_water_polo' then 'USA Water Polo membership'
                                                          else 'Team code of conduct' end),
          coalesce(p_body, ''), nullif(trim(coalesce(p_url, '')), ''), st, tst,
          case when coalesce(p_ask_again, true) or prev.id is null then v else prev.counts_from end, auth.uid())
  returning * into a;
  return a;
end;
$$;

--
-- Name: coach_publish_tournament_teams(uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_publish_tournament_teams(p_tournament uuid, p_published boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare t public.tournaments;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  select * into t from public.tournaments where id = p_tournament for update;
  if not found then raise exception 'Tournament not found.'; end if;
  if coalesce(p_published, false) then
    if t.team_count < 2 then raise exception 'Set two or more teams first.'; end if;
    if not exists (select 1 from public.tournament_players p where p.tournament_id = p_tournament and p.status = 'spot')
      or exists (select 1 from public.tournament_players p
                 where p.tournament_id = p_tournament and p.status = 'spot' and p.team is null) then
      raise exception 'Put every player on a team first.';
    end if;
  end if;
  update public.tournaments set teams_published_at = case when p_published then now() end where id = p_tournament;
  perform public.log_action(auth.uid(), 'tournament', null, null,
    case when p_published then 'Published teams for ' else 'Hid teams for ' end || t.name);
end;
$$;

--
-- Name: FUNCTION coach_publish_tournament_teams(p_tournament uuid, p_published boolean); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.coach_publish_tournament_teams(p_tournament uuid, p_published boolean) IS 'Coach-only: show the teams to players, or hide them again.';

--
-- Name: coach_refund_as_credit(uuid, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_refund_as_credit(p_payment uuid, p_cents integer, p_note text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare pay public.payments; lft int; bal int; n text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select * into pay from public.payments where id = p_payment for update;
  if not found or pay.kind = 'refund' then raise exception 'Payment not found.'; end if;
  if exists (select 1 from public.signups s where s.id = pay.signup_id
    and s.stripe_payment_intent = pay.stripe_id and s.refund_status = 'pending') then
    raise exception 'Stripe is still processing the cancellation refund for this payment.';
  end if;
  lft := case when pay.kind = 'pack' then public.refund_failed_left(pay.id)
    else pay.amount_cents - public.refunded_so_far(pay.stripe_id)
  end;
  if pay.kind = 'pack' and lft = 0 then
    raise exception 'Refund a bootcamp pack with its own Refund, so its unused sessions come off too.';
  end if;
  lft := lft - public.coach_refund_reserved(pay.id);
  if pay.user_id is null then raise exception 'This payment has no account to credit.'; end if;
  if coalesce(p_cents, 0) <= 0 then raise exception 'Enter an amount to refund.'; end if;
  if p_cents > lft then
    raise exception 'Only $% of this payment is left to refund.', to_char(greatest(lft, 0) / 100.0, 'FM999990.00');
  end if;
  perform public.lock_account_credit(pay.user_id);
  insert into public.account_credit (user_id, cents, reason, note, payment_id, signup_id, created_by)
    values (pay.user_id, p_cents, 'refund', coalesce(n, 'Refund as credit: ' || pay.description),
            pay.id, pay.signup_id, auth.uid());
  bal := public.account_balance(pay.user_id);
  perform public.log_action(auth.uid(), 'account_credit', pay.user_id, null,
    'Refunded $' || to_char(p_cents / 100.0, 'FM999990.00') || ' of "' || pay.description || '" as account credit for '
      || public.person_name(pay.user_id));
  return bal;
end;
$_$;

--
-- Name: coach_refund_mark_pending(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_refund_mark_pending(p_request_id text, p_refund text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  update public.coach_refund_attempts
    set status = 'pending',
        stripe_refund_id = coalesce(stripe_refund_id, p_refund),
        updated_at = now()
    where request_id = p_request_id and status = 'reserved';
end;
$$;

--
-- Name: coach_refund_pack_as_credit(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_refund_pack_as_credit(p_purchase uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pp public.pack_purchases; q jsonb; uid uuid;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select user_id into uid from public.pack_purchases where id = p_purchase;
  if uid is null then raise exception 'No such pack.'; end if;
  perform public.lock_account_credit(uid);
  select * into pp from public.pack_purchases where id = p_purchase for update;
  if pp.status = 'paid' and pp.refund_planned_at is not null then
    raise exception 'A card refund is already in progress. Retry that refund.';
  end if;
  perform 1 from public.credits where id = pp.credit_id for no key update;
  q := public.pack_refund_quote(p_purchase);
  if q ->> 'problem' is not null then raise exception '%', q ->> 'problem'; end if;
  return public.pack_refund_finish(p_purchase, auth.uid(), 0, null, (q ->> 'card_cents')::int,
                                   (q ->> 'card_cents')::int + (q ->> 'credit_cents')::int, (q ->> 'unused')::int);
end;
$$;

--
-- Name: coach_refund_plan(uuid, uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_refund_plan(p_payment uuid, p_actor uuid, p_amount integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare pay public.payments; lft int;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then raise exception 'Coaches only.'; end if;
  select * into pay from public.payments where id = p_payment for update;
  if not found or pay.kind = 'refund' then raise exception 'Payment not found.'; end if;
  if exists (select 1 from public.signups s where s.id = pay.signup_id
    and s.stripe_payment_intent = pay.stripe_id and s.refund_status = 'pending') then
    raise exception 'Stripe is still processing the cancellation refund for this payment.';
  end if;
  lft := case when pay.kind = 'pack' then public.refund_failed_left(pay.id) else pay.amount_cents - public.refunded_so_far(pay.stripe_id) end;
  if pay.kind = 'pack' and lft = 0 then
    raise exception 'Refund a bootcamp pack with its own Refund, so its unused sessions come off too.';
  end if;
  if pay.stripe_id is null then raise exception 'This payment was not made through Stripe.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount to refund.'; end if;
  if p_amount > lft then raise exception 'Only $% of this payment is left to refund.', to_char(lft / 100.0, 'FM999990.00'); end if;
  return jsonb_build_object('payment_id', pay.id, 'kind', pay.kind, 'stripe_id', pay.stripe_id,
                            'payment_intent', coalesce(pay.payment_intent, case when pay.stripe_id like 'pi\_%' then pay.stripe_id end),
                            'amount', p_amount, 'remaining', lft - p_amount);
end;
$_$;

--
-- Name: coach_refund_release(text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_refund_release(p_request_id text, p_error text, p_refund text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  update public.coach_refund_attempts
    set status = 'failed',
        stripe_refund_id = coalesce(stripe_refund_id, p_refund),
        error_message = left(coalesce(p_error, 'failed'), 300),
        updated_at = now()
    where request_id = p_request_id and status in ('reserved', 'pending');
end;
$$;

--
-- Name: coach_refund_reserve(uuid, uuid, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_refund_reserve(p_payment uuid, p_actor uuid, p_amount integer, p_request_id text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  pay public.payments;
  existing public.coach_refund_attempts;
  base_left int;
  reserved int;
  lft int;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then
    raise exception 'Admins only.';
  end if;
  if p_request_id is null or p_request_id !~ '^[A-Za-z0-9-]{8,64}$' then
    raise exception 'Invalid refund request id.';
  end if;

  select * into pay from public.payments where id = p_payment for update;
  if not found or pay.kind = 'refund' then raise exception 'Payment not found.'; end if;
  if exists (select 1 from public.signups s where s.id = pay.signup_id
    and s.stripe_payment_intent = pay.stripe_id and s.refund_status = 'pending') then
    raise exception 'Stripe is still processing the cancellation refund for this payment.';
  end if;
  if pay.stripe_id is null then raise exception 'This payment was not made through Stripe.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount to refund.'; end if;

  base_left := case when pay.kind = 'pack'
    then public.refund_failed_left(pay.id)
    else pay.amount_cents - public.refunded_so_far(pay.stripe_id)
  end;
  if pay.kind = 'pack' and base_left = 0 then
    raise exception 'Refund a bootcamp pack with its own Refund, so its unused sessions come off too.';
  end if;

  -- Idempotent retry for the same request_id under the payment lock.
  select * into existing from public.coach_refund_attempts where request_id = p_request_id for update;
  if found then
    if existing.payment_id <> pay.id or existing.amount_cents <> p_amount then
      raise exception 'That refund request id was already used for another refund.';
    end if;
    if existing.status = 'failed' then
      raise exception 'That refund attempt failed in Stripe. Start a new refund.';
    end if;
    reserved := public.coach_refund_reserved(pay.id);
    return jsonb_build_object(
      'payment_id', pay.id,
      'kind', pay.kind,
      'stripe_id', pay.stripe_id,
      'payment_intent', coalesce(pay.payment_intent, case when pay.stripe_id like 'pi\_%' then pay.stripe_id end),
      'amount', existing.amount_cents,
      'remaining', greatest(base_left - reserved, 0),
      'already_succeeded', existing.status = 'succeeded',
      'stripe_refund_id', existing.stripe_refund_id
    );
  end if;

  reserved := public.coach_refund_reserved(pay.id);
  lft := base_left - reserved;
  if p_amount > lft then
    if reserved > 0 and p_amount <= base_left then
      raise exception 'Another refund of $% is already in progress for this payment.',
        to_char(reserved / 100.0, 'FM999990.00') using errcode = 'P0002';
    end if;
    raise exception 'Only $% of this payment is left to refund.', to_char(greatest(lft, 0) / 100.0, 'FM999990.00');
  end if;

  insert into public.coach_refund_attempts (request_id, payment_id, actor_id, amount_cents, status)
    values (p_request_id, pay.id, p_actor, p_amount, 'reserved');

  return jsonb_build_object(
    'payment_id', pay.id,
    'kind', pay.kind,
    'stripe_id', pay.stripe_id,
    'payment_intent', coalesce(pay.payment_intent, case when pay.stripe_id like 'pi\_%' then pay.stripe_id end),
    'amount', p_amount,
    'remaining', lft - p_amount,
    'already_succeeded', false,
    'stripe_refund_id', null
  );
end;
$_$;

--
-- Name: coach_refund_reserved(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_refund_reserved(p_payment uuid) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(sum(amount_cents), 0)::integer
  from public.coach_refund_attempts
  where payment_id = p_payment and status in ('reserved', 'pending');
$$;

--
-- Name: coach_refunds_due(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_refunds_due() RETURNS TABLE(signup_id uuid, player text, amount_cents integer, failed boolean, payment_intent text, starts_at timestamp with time zone, title text, pending boolean)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return query
    select d.signup_id, public.person_name(s.user_id), d.amount_cents, d.failed, d.payment_intent, p.starts_at, p.title, coalesce(s.refund_status = 'pending', false)
    from public.refunds_due() d join public.signups s on s.id = d.signup_id join public.practices p on p.id = s.practice_id
    order by d.cancelled_at;
end;
$$;

--
-- Name: coach_remove_play(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_remove_play(p_play uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare name text;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  update public.plays set removed_at = now() where id = p_play and removed_at is null returning title into name;
  if name is null then return; end if;
  delete from public.practice_plays where play_id = p_play;
  perform public.log_action(auth.uid(), 'play_remove', null, null, 'Removed the play ' || name);
end;
$$;

--
-- Name: coach_remove_team_news(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_remove_team_news(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare post_title text;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  delete from public.team_news where id = p_id returning title into post_title;
  if post_title is null then raise exception 'Announcement not found.'; end if;
  perform public.log_action(auth.uid(), 'team_news', null, null, 'Removed team news: ' || post_title);
end;
$$;

--
-- Name: FUNCTION coach_remove_team_news(p_id uuid); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.coach_remove_team_news(p_id uuid) IS 'Coach-only: removes a club announcement early.';

--
-- Name: coach_remove_tournament_player(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_remove_tournament_player(p_tournament uuid, p_user uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare t public.tournaments;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  select * into t from public.tournaments where id = p_tournament for update;
  if not found then raise exception 'Tournament not found.'; end if;
  update public.tournament_players p
  set answer = 'out', role = null, status = null, said_in_at = null, team = null, answered_at = clock_timestamp()
  where p.tournament_id = p_tournament and p.user_id = p_user and p.answer = 'in';
  if not found then raise exception 'They are no longer on this list.'; end if;
  perform public.fill_tournament(p_tournament);
  perform public.log_action(auth.uid(), 'tournament', p_user, null,
    'Removed ' || public.person_name(p_user) || ' from ' || t.name);
end;
$$;

--
-- Name: FUNCTION coach_remove_tournament_player(p_tournament uuid, p_user uuid); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.coach_remove_tournament_player(p_tournament uuid, p_user uuid) IS 'Coach-only: take a player off the roster or waitlist. A free spot goes to the next player waiting.';

--
-- Name: coach_remove_video_clip(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_remove_video_clip(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare clip_title text;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  delete from public.video_clips where id = p_id returning title into clip_title;
  if clip_title is null then raise exception 'Clip not found.'; end if;
  perform public.log_action(auth.uid(), 'video_clip', null, null, 'Removed video clip: ' || clip_title);
end;
$$;

--
-- Name: FUNCTION coach_remove_video_clip(p_id uuid); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.coach_remove_video_clip(p_id uuid) IS 'Coach-only: removes a video clip link.';

--
-- Name: coach_renewal_handoff(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_renewal_handoff() RETURNS TABLE(name text, email text, teamup_membership text, teamup_type text, teamup_next_charge date, covered_until date, connected boolean, tsunami_plan text, tsunami_status text, tsunami_until date, tsunami_renews boolean, billing_owner text, action text, needs_attention boolean)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
declare
  tz constant text := 'America/Los_Angeles';
  c record; e jsonb; best jsonb; tu teamup.memberships; mem record; ends date; skipped_reason text;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  for c in
    select distinct cu.* from teamup.customers cu
    join teamup.memberships m on m.email = cu.email
    where m.status = 'active' and m.membership ~* '(monthly|quarterly|annual|complimentary)'
      and m.membership !~* '^\s*tsunami (member|waitlist)'
    order by cu.name, cu.email
  loop
    e := teamup.entitlements(c.id);
    best := nullif(e -> 'membership', 'null'::jsonb);   -- entitlements gives JSON null when nothing carries over
    select * into tu from teamup.memberships m
      where m.email = c.email and m.status = 'active'
        and (m.membership = best ->> 'membership'
             or (best is null and m.membership ~* '(monthly|quarterly|annual|complimentary)'))
      order by m.start_date desc nulls last, m.id limit 1;
    select s ->> 'reason' into skipped_reason from jsonb_array_elements(e -> 'skipped') s
      where s ->> 'membership' = tu.membership limit 1;
    ends := case when best ->> 'ends' is not null then ((best ->> 'ends')::timestamptz at time zone tz)::date - 1 end;
    select pl.name as plan, m.status, m.source, m.stripe_subscription_id, m.cancel_at_period_end,
           (m.current_period_end at time zone tz)::date - 1 as until
      into mem
      from public.memberships m left join public.plans pl on pl.id = m.plan_id
      where c.linked_user is not null and m.user_id = c.linked_user;

    name := coalesce(nullif(c.name, ''), c.email);
    email := c.email;
    teamup_membership := tu.membership;
    teamup_type := tu.type;
    covered_until := ends;
    teamup_next_charge := case when tu.type = 'recurring' and best is not null and not (best ->> 'complimentary')::boolean
                               then ends + 1 end;
    connected := c.linked_user is not null;
    tsunami_plan := mem.plan;
    tsunami_status := mem.status;
    tsunami_until := mem.until;
    tsunami_renews := mem.stripe_subscription_id is not null and mem.status in ('active', 'trialing')
                      and not coalesce(mem.cancel_at_period_end, false);
    needs_attention := false;

    if best is null then
      billing_owner := 'Nobody yet';
      action := 'Nothing carries over (' || coalesce(skipped_reason, 'already ended') || '). Make sure TeamUp will not '
                || 'charge again, and ask them to buy a membership here.';
      needs_attention := true;
    elsif (best ->> 'complimentary')::boolean then
      billing_owner := 'None (Complimentary)';
      action := 'No charges. Check TeamUp has no renewal set.';
    elsif c.linked_user is null then
      billing_owner := 'Tsunami, once they sign up';
      action := case when teamup_next_charge is not null
                  then 'Stop the TeamUp renewal before ' || to_char(teamup_next_charge, 'FMMon FMDD, YYYY') || '. '
                  else 'Check TeamUp will not renew it. ' end
                || 'No account here yet: they need one, and a membership here, before cover ends '
                || to_char(ends, 'FMMon FMDD, YYYY') || '.';
      needs_attention := true;
    elsif tsunami_renews then
      billing_owner := 'Tsunami (Stripe)';
      action := case when teamup_next_charge is not null
                  then 'Stop the TeamUp renewal before ' || to_char(teamup_next_charge, 'FMMon FMDD, YYYY')
                       || ': their membership here renews by itself.'
                  else 'Check TeamUp will not renew it: their membership here renews by itself.' end;
      -- A subscription here that takes its first charge before the TeamUp cover ends would charge twice for those days.
      needs_attention := mem.until is not null and ends is not null and mem.until < ends;
      if needs_attention then
        action := action || ' Its paid period ends before the TeamUp cover does: check for a double charge.';
      end if;
    else
      billing_owner := 'Tsunami, when they renew here';
      action := case when teamup_next_charge is not null
                  then 'Stop the TeamUp renewal before ' || to_char(teamup_next_charge, 'FMMon FMDD, YYYY') || '. '
                  else 'Check TeamUp will not renew it. ' end
                || 'Covered here until ' || to_char(ends, 'FMMon FMDD, YYYY') || '; they buy their next membership here.';
    end if;
    return next;
  end loop;
end;
$$;

--
-- Name: coach_renewals(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_renewals(p_days integer DEFAULT 30) RETURNS TABLE(user_id uuid, name text, plan text, amount_cents integer, renews_on date, ends boolean, source text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return query
  select m.user_id, public.person_name(m.user_id), pl.name,
    -- What the next renewal charges: the plan, less the code on the subscription now (009). A code that won't be live
    -- then has already set the subscription to end.
    case when m.cancel_at_period_end or m.stripe_subscription_id is null then null
         when c.id is not null then public.discounted(pl.amount_cents, c.percent_off)
         else pl.amount_cents end,
    (m.current_period_end at time zone 'America/Los_Angeles')::date,
    m.cancel_at_period_end or m.stripe_subscription_id is null,
    m.source
  from public.memberships m join public.plans pl on pl.id = m.plan_id
  left join public.discount_codes c on c.id = m.discount_code_id
  where m.status in ('active', 'trialing') and pl.billing <> 'coach' and m.current_period_end is not null
    and (m.current_period_end at time zone 'America/Los_Angeles')::date between today and today + greatest(p_days, 0)
  order by 5, 2;
end;
$$;

--
-- Name: coach_review_money_problem(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_review_money_problem(p_stripe_id text, p_note text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if coalesce(p_stripe_id, '') = '' then raise exception 'Nothing to mark.'; end if;
  insert into public.money_check_reviewed (stripe_id, reviewed_by, note) values (p_stripe_id, auth.uid(), coalesce(p_note, ''))
    on conflict (stripe_id) do update set reviewed_by = excluded.reviewed_by, reviewed_at = now(), note = excluded.note;
  perform public.log_action(auth.uid(), 'money_reviewed', null, null,
    'Marked a money-check problem as looked at (' || p_stripe_id || ')' || coalesce(': ' || nullif(p_note, ''), ''));
end;
$$;

--
-- Name: coach_revoke_credits(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_revoke_credits(p_credit uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare c public.credits; used int;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into c from public.credits where id = p_credit for update;
  if not found then raise exception 'No such credits.'; end if;
  if c.source = 'pack' then raise exception 'Use the pack refund to take back these credits.'; end if;
  used := c.granted - public.credits_left(c.id);
  if used <= 0 and not exists (select 1 from public.signups where credit_id = c.id) then
    delete from public.credits where id = c.id;
  elsif used <= 0 then
    raise exception 'These credits have history; they cannot be removed, only used up.';
  else
    update public.credits set granted = used, note = note || case when note = '' then '' else ' ' end || '(rest taken back)'
    where id = c.id;
  end if;
end;
$$;

--
-- Name: coach_save_discount_code(uuid, text, integer, date, date, integer, boolean, uuid[], boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_save_discount_code(p_id uuid, p_code text, p_percent integer, p_starts date, p_ends date, p_max_uses integer, p_practices boolean, p_plans uuid[], p_active boolean, p_note text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare cur public.discount_codes; code_ text := upper(btrim(coalesce(p_code, ''))); plans uuid[] := coalesce(p_plans, '{}');
  id_ uuid; used int;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if code_ !~ '^[A-Z0-9_-]{3,30}$' then raise exception 'A code is 3 to 30 letters, numbers, dashes or underscores.'; end if;
  if p_percent is null or p_percent < 1 or p_percent > 99 then
    raise exception 'The discount is 1 to 99%%. For free access, give the Complimentary plan.';
  end if;
  if p_starts is null then raise exception 'Pick the first day the code can be used.'; end if;
  if p_ends is not null and p_ends < p_starts then raise exception 'The last day is before the first day.'; end if;
  if p_max_uses is not null and p_max_uses < 1 then raise exception 'The usage limit is at least 1, or blank for no limit.'; end if;
  if not coalesce(p_practices, false) and cardinality(plans) = 0 then
    raise exception 'Pick what the code is for: drop-in practices, memberships, or both.';
  end if;
  if exists (select 1 from unnest(plans) x where not exists (select 1 from public.plans pl where pl.id = x and pl.billing <> 'coach')) then
    raise exception 'Codes can only be for memberships players buy.';
  end if;
  if exists (select 1 from public.discount_codes where code = code_ and id is distinct from p_id) then
    raise exception 'There is already a code %.', code_;
  end if;
  if p_id is null then
    insert into public.discount_codes (code, percent_off, starts_on, ends_on, max_uses, for_practices, plan_ids, active, note,
                                       created_by, updated_by)
      values (code_, p_percent, p_starts, p_ends, p_max_uses, coalesce(p_practices, false), plans, coalesce(p_active, true),
              coalesce(p_note, ''), auth.uid(), auth.uid())
      returning id into id_;
    return id_;
  end if;
  select * into cur from public.discount_codes where id = p_id for update;
  if not found then raise exception 'No such code.'; end if;
  used := public.code_uses(cur.id);
  if used > 0 and (code_ <> cur.code or p_percent <> cur.percent_off or coalesce(p_practices, false) <> cur.for_practices
                   or not (plans @> cur.plan_ids and cur.plan_ids @> plans)) then
    raise exception 'People have used this code, so its name, discount and what it is for cannot change. End it and make a new code.';
  end if;
  update public.discount_codes set code = code_, percent_off = p_percent, starts_on = p_starts, ends_on = p_ends,
    max_uses = p_max_uses, for_practices = coalesce(p_practices, false), plan_ids = plans, active = coalesce(p_active, true),
    note = coalesce(p_note, ''), updated_at = now(), updated_by = auth.uid()
  where id = p_id;
  return p_id;
end;
$_$;

--
-- Name: coach_save_pause(uuid, date, date, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_save_pause(p_user uuid, p_starts date, p_ends date, p_note text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare m public.memberships; today date := (now() at time zone 'America/Los_Angeles')::date; days int; pid uuid;
        renew date;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select * into m from public.memberships where user_id = p_user for update;
  if not found or not public.member_covers(p_user, now()) then raise exception 'They have no membership to pause.'; end if;
  if m.status = 'past_due' then raise exception 'Their last payment failed. Sort that out before pausing.'; end if;
  if p_starts is null or p_ends is null then raise exception 'Pick the first and last day of the pause.'; end if;
  if p_starts < today then raise exception 'A pause cannot start in the past.'; end if;
  if p_ends < p_starts then raise exception 'The last day is before the first.'; end if;
  days := p_ends - p_starts + 1;
  if days > 180 then raise exception 'A pause can be 180 days at most.'; end if;
  renew := (m.current_period_end at time zone 'America/Los_Angeles')::date;
  if renew is not null and p_starts >= renew then
    raise exception 'Start the pause before their next renewal on %. To pause later, add it after that renewal.',
      to_char(renew, 'FMDy FMMon FMDD');
  end if;
  if exists (select 1 from public.membership_pauses where user_id = p_user and removed_at is null
             and starts_on <= p_ends and ends_on >= p_starts) then
    raise exception 'That overlaps a pause they already have.';
  end if;
  insert into public.membership_pauses (user_id, starts_on, ends_on, note, shift_days, stripe_subscription_id, created_by)
    values (p_user, p_starts, p_ends, nullif(trim(coalesce(p_note, '')), ''), days, m.stripe_subscription_id, auth.uid())
    returning id into pid;
  perform public.shift_membership_end(p_user, days);
  perform public.log_action(auth.uid(), 'membership_pause', p_user, null,
    'Paused ' || public.person_name(p_user) || '''s membership ' || to_char(p_starts, 'FMMon FMDD') || '–'
      || to_char(p_ends, 'FMMon FMDD') || ' (' || public.plural_text(days, 'day') || ')');
  return jsonb_build_object('id', pid, 'shift_days', days, 'stripe_subscription_id', m.stripe_subscription_id);
end;
$$;

--
-- Name: coach_save_play(text, text, jsonb, text, uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_save_play(p_title text, p_kind text, p_body jsonb, p_formation text DEFAULT '6v6'::text, p_id uuid DEFAULT NULL::uuid, p_allow_replace boolean DEFAULT true) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare name text := trim(coalesce(p_title, '')); why text; saved uuid; replaced boolean := false;
  old_title text;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if length(name) not between 1 and 80 then raise exception 'Give the play a name of up to 80 letters.'; end if;
  if p_kind is null or p_kind not in ('steps', 'ball') then raise exception 'This isn''t a play file.'; end if;
  if p_formation is null or p_formation not in ('6v5', '6v6', 'transition') then
    raise exception 'Formation must be 6v5, 6v6, or transition.';
  end if;
  why := public.play_problem(p_body);
  if why is not null then raise exception '%', why; end if;
  if p_id is not null then
    select title into old_title from public.plays where id = p_id and removed_at is null for update;
    if old_title is null then raise exception 'That play isn''t here any more.'; end if;
    if exists (select 1 from public.plays where lower(title) = lower(name) and removed_at is null and id <> p_id) then
      raise exception 'Another play already has that name.';
    end if;
    update public.plays
      set title = name, kind = p_kind, formation = p_formation, body = p_body, updated_at = now()
      where id = p_id
      returning id into saved;
    replaced := true;
  else
    insert into public.plays as p (title, kind, formation, body) values (name, p_kind, p_formation, p_body)
    on conflict (lower(title)) where removed_at is null
      do update set title = excluded.title, kind = excluded.kind, formation = excluded.formation,
        body = excluded.body, updated_at = now()
      where p_allow_replace
    returning p.id, p.xmax <> 0 into saved, replaced;
    if not found then raise exception 'Another play already has that name.'; end if;
  end if;
  perform public.log_action(auth.uid(), 'play_save', null, null,
    case
      when old_title is not null and lower(old_title) <> lower(name) then
        'Renamed the play ' || old_title || ' to ' || name
      when replaced then 'Replaced the play ' || name
      else 'Added the play ' || name
    end);
  return saved;
end;
$$;

--
-- Name: coach_save_tournament(text, date, date, uuid, text, integer, date, date, boolean, integer, integer, integer, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_save_tournament(p_name text, p_starts_on date, p_ends_on date, p_id uuid DEFAULT NULL::uuid, p_pool_name text DEFAULT NULL::text, p_price_cents integer DEFAULT NULL::integer, p_response_due_on date DEFAULT NULL::date, p_payment_due_on date DEFAULT NULL::date, p_is_big boolean DEFAULT false, p_field_cap integer DEFAULT NULL::integer, p_goalie_cap integer DEFAULT NULL::integer, p_team_count integer DEFAULT NULL::integer, p_refund_until date DEFAULT NULL::date) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  chosen_name text := nullif(btrim(p_name), '');
  chosen_pool text := nullif(btrim(p_pool_name), '');
  t public.tournaments;
  was public.tournaments;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if chosen_name is null or length(chosen_name) > 120 then
    raise exception 'Enter a tournament name (120 characters or fewer).';
  end if;
  if p_starts_on is null or p_ends_on is null or p_ends_on < p_starts_on then
    raise exception 'Enter a start date and an end date on or after it.';
  end if;
  if length(chosen_pool) > 120 then raise exception 'Enter a pool name of 120 characters or fewer.'; end if;
  if p_price_cents < 0 then raise exception 'Enter a nonnegative tournament price.'; end if;
  if p_price_cents between 1 and 49 then raise exception 'Enter a price of $0, or at least $0.50.'; end if;
  if p_payment_due_on >= p_starts_on then raise exception 'Set the pay-by date before the start date.'; end if;
  if p_refund_until >= p_starts_on then raise exception 'Set the refund date before the start date.'; end if;
  if p_response_due_on >= p_starts_on then raise exception 'Set the reply date before the start date.'; end if;
  if (p_field_cap is null) <> (p_goalie_cap is null) then
    raise exception 'Enter both the field and goalie spots. Use 0 if there are none.';
  end if;
  if p_field_cap not between 0 and 200 or p_goalie_cap not between 0 and 50 then
    raise exception 'Enter up to 200 field spots and up to 50 goalie spots.';
  end if;
  if p_team_count not between 1 and 4 then raise exception 'Pick 1 to 4 teams.'; end if;

  if p_id is null then
    insert into public.tournaments (name, starts_on, ends_on, created_by)
    values (chosen_name, p_starts_on, p_ends_on, auth.uid()) returning * into t;
  else
    select * into t from public.tournaments where id = p_id for update;
    if not found then raise exception 'Tournament not found.'; end if;
    if p_field_cap is null and exists (
      select 1 from public.tournament_players p where p.tournament_id = p_id and p.answer = 'in'
    ) then raise exception 'Players have already answered In. Keep the field and goalie spots.'; end if;
    was := t;
  end if;
  update public.tournaments set
    name = chosen_name,
    starts_on = p_starts_on,
    ends_on = p_ends_on,
    pool_name = chosen_pool,
    price_cents = p_price_cents,
    response_due_on = p_response_due_on,
    payment_due_on = p_payment_due_on,
    refund_until = p_refund_until,
    is_big = coalesce(p_is_big, false),
    field_cap = p_field_cap,
    goalie_cap = p_goalie_cap,
    team_count = coalesce(p_team_count, team_count),
    teams_published_at = case when coalesce(p_team_count, team_count) > 1 then teams_published_at end
  where id = t.id returning * into t;
  if t.announced_at is null and public.tournament_answers_open(t) then
    update public.tournaments set announced_at = now() where id = t.id;
  end if;
  if public.tournament_payable(t) and t.payment_due_on is distinct from was.payment_due_on then
    if t.payment_due_on < public.pacific_today() then
      raise exception 'Set a pay-by date that hasn''t passed.';
    end if;
    update public.tournament_players set pay_reminded_at = null, pay_late_told_at = null where tournament_id = t.id;
  end if;
  if public.tournament_payable(t) and not coalesce(public.tournament_payable(was), false) then
    perform public.queue_email(p.user_id, 'tournament', 'Pay for ' || t.name,
      'You can now pay for ' || t.name || '.' || chr(10) || chr(10)
        || public.tournament_pay_line(t.id, p.user_id))
    from public.tournament_players p where p.tournament_id = t.id and public.tournament_payment_state(t, p) = 'due';
  end if;
  update public.tournament_players set team = null
  where tournament_id = t.id and (t.team_count = 1 or team > t.team_count) and team is not null;
  perform public.fill_tournament(t.id);
  perform public.log_action(auth.uid(), 'tournament', null, null, 'Saved tournament: ' || chosen_name);
  return t.id;
end;
$_$;

--
-- Name: FUNCTION coach_save_tournament(p_name text, p_starts_on date, p_ends_on date, p_id uuid, p_pool_name text, p_price_cents integer, p_response_due_on date, p_payment_due_on date, p_is_big boolean, p_field_cap integer, p_goalie_cap integer, p_team_count integer, p_refund_until date); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.coach_save_tournament(p_name text, p_starts_on date, p_ends_on date, p_id uuid, p_pool_name text, p_price_cents integer, p_response_due_on date, p_payment_due_on date, p_is_big boolean, p_field_cap integer, p_goalie_cap integer, p_team_count integer, p_refund_until date) IS 'Coach-only: add a tournament with its name and dates, or edit it. Players can answer once it has a reply date and both spot limits, and pay once it has a price, a pay-by date and a refund date.';

--
-- Name: coach_save_video_clip(text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_save_video_clip(p_kind text, p_target text, p_title text, p_url text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  clean_title text := trim(coalesce(p_title, ''));
  clean_url text := trim(coalesce(p_url, ''));
  new_id uuid;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if p_kind is null or p_kind not in ('play', 'skill') then
    raise exception 'Clip must attach to a play or skill.';
  end if;
  if clean_title = '' or length(clean_title) > 120 then
    raise exception 'Enter a clip title (120 characters or fewer).';
  end if;
  if clean_url !~ '^https://[A-Za-z0-9.-]+' or length(clean_url) > 400 then
    raise exception 'Enter a valid https:// video link.';
  end if;
  if p_kind = 'play' then
    if p_target is null or p_target !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
      raise exception 'Play not found.';
    end if;
    if not exists (select 1 from public.plays where id = p_target::uuid and removed_at is null) then
      raise exception 'Play not found.';
    end if;
  elsif not exists (select 1 from public.skills where id = p_target) then
    raise exception 'Skill not found.';
  end if;
  insert into public.video_clips (target_kind, target_id, title, url, created_by)
  values (p_kind, p_target, clean_title, clean_url, auth.uid())
  returning id into new_id;
  perform public.log_action(auth.uid(), 'video_clip', null, null, 'Added video clip: ' || clean_title);
  return new_id;
end;
$_$;

--
-- Name: FUNCTION coach_save_video_clip(p_kind text, p_target text, p_title text, p_url text); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.coach_save_video_clip(p_kind text, p_target text, p_title text, p_url text) IS 'Coach-only: attaches an external https:// video clip link to a play or skill.';

--
-- Name: coach_set_blocked(uuid, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_set_blocked(p_user uuid, p_blocked boolean, p_note text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare blocked uuid;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select id into blocked from public.tiers where not can_sign_up order by sort limit 1;
  if blocked is null then raise exception 'No Blocked tier.'; end if;
  update public.profiles set tier_id = case when p_blocked then blocked end, tier_until = null,
    tier_note = coalesce(p_note, '')
  where id = p_user;
  if not found then raise exception 'No such player.'; end if;
end;
$$;

--
-- Name: coach_set_bookings_paused(boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_set_bookings_paused(p_paused boolean, p_note text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  st public.settings; lost interval; h record; pr public.practices; restored int := 0; rechecked int := 0;
  note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if char_length(note) > 300 then raise exception 'Keep the note under 300 characters.'; end if;
  select * into st from public.settings where id = 1 for update;
  perform set_config('tsunami.pause_switch', 'on', true);

  if p_paused then
    update public.settings set bookings_paused_at = coalesce(st.bookings_paused_at, now()), bookings_paused_note = note,
      bookings_paused_by = (select auth.uid()) where id = 1;
    perform set_config('tsunami.pause_switch', '', true);
    perform public.log_action((select auth.uid()), 'bookings_paused', null, null,
      case when st.bookings_paused_at is null then 'Paused bookings and payments' else 'Changed the pause note' end
      || coalesce(': ' || note, ''));
    return jsonb_build_object('paused', true);
  end if;

  if st.bookings_paused_at is null then
    perform set_config('tsunami.pause_switch', '', true);
    raise exception 'Bookings are not paused.';
  end if;
  update public.settings set bookings_paused_at = null, bookings_paused_note = null, bookings_paused_by = null where id = 1;
  perform set_config('tsunami.pause_switch', '', true);
  lost := now() - st.bookings_paused_at;

  -- Holds live when the pause began get back the time they lost, oldest first, while their spot is still free.
  for h in
    select s.id, s.practice_id, s.role, s.hold_expires_at from public.signups s
    where s.status = 'pending' and s.hold_expires_at > st.bookings_paused_at
    order by s.created_at, s.id
  loop
    select * into pr from public.practices where id = h.practice_id for update;
    if pr.cancelled or pr.starts_at <= now() then continue; end if;
    if h.hold_expires_at <= now()
       and public.spots_taken(h.practice_id, h.role) >= (case h.role when 'goalie' then pr.goalie_cap else pr.field_cap end) then
      continue;   -- someone a coach added took the spot while paused; expire_holds releases this hold as usual
    end if;
    update public.signups set hold_expires_at = least(h.hold_expires_at + lost, pr.starts_at) where id = h.id;
    restored := restored + 1;
  end loop;
  update public.pack_purchases set hold_expires_at = hold_expires_at + lost
    where status = 'pending' and hold_expires_at > st.bookings_paused_at;

  -- Spots that opened while paused go to the waitlist now.
  for pr in
    select p.* from public.practices p
    where not p.cancelled and p.starts_at > now()
      and exists (select 1 from public.signups w where w.practice_id = p.id and w.status = 'waitlist')
    order by p.starts_at
  loop
    perform public.promote_waitlist(pr.id);
    rechecked := rechecked + 1;
  end loop;

  perform public.log_action((select auth.uid()), 'bookings_resumed', null, null,
    'Resumed bookings and payments after ' || public.plural_minutes(lost)
    || case when restored > 0 then '; gave ' || restored || ' held spot' || case when restored = 1 then '' else 's' end
         || ' back the time lost' else '' end);
  return jsonb_build_object('paused', false, 'holds_restored', restored, 'practices_rechecked', rechecked);
end;
$$;

--
-- Name: coach_set_complimentary(uuid, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_set_complimentary(p_user uuid, p_on boolean, p_note text) RETURNS void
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
      raise exception 'They have a paid membership until %. Cancel it first (Stripe or Payments) or wait until it ends.',
        coalesce(to_char(m.current_period_end at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY'), 'it is cancelled');
    end if;
    insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end, cancel_at_period_end,
                                    source, note, granted_by, updated_at)
      values (p_user, comp, null, 'active', null, false, 'coach', coalesce(p_note, ''), auth.uid(), now())
      on conflict (user_id) do update set plan_id = comp, stripe_subscription_id = null, status = 'active',
        current_period_end = null, cancel_at_period_end = false, source = 'coach', note = coalesce(p_note, ''),
        granted_by = auth.uid(), reminded_at = null, updated_at = now();
    perform public.membership_activated(p_user);
  else
    if m.plan_id is distinct from comp or m.status <> 'active' then raise exception 'They are not on Complimentary.'; end if;
    update public.memberships set status = 'canceled', current_period_end = now(), note = coalesce(nullif(p_note, ''), note),
      updated_at = now() where user_id = p_user;
  end if;
end;
$$;

--
-- Name: coach_set_features(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_set_features(p_features jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare defaults jsonb := public.feature_defaults(); before jsonb; f record;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if p_features is null or jsonb_typeof(p_features) <> 'object' then
    raise exception 'Choose a feature to change.';
  end if;
  for f in select * from jsonb_each(p_features) loop
    if not defaults ? f.key then raise exception 'Unknown feature: %', f.key; end if;
    if jsonb_typeof(f.value) <> 'boolean' then raise exception 'A feature is either on or off.'; end if;
  end loop;

  select defaults || st.features into before from public.settings st where st.id = 1 for update;
  perform set_config('tsunami.feature_switch', 'on', true);
  update public.settings set features = features || p_features where id = 1 and before || p_features <> before;
  perform set_config('tsunami.feature_switch', '', true);

  for f in select * from jsonb_each(p_features) order by key loop
    if before -> f.key is distinct from f.value then
      perform public.log_action((select auth.uid()), 'feature', null, null,
        case when f.value = 'true'::jsonb then 'Turned on ' else 'Turned off ' end || replace(f.key, '_', ' '));
    end if;
  end loop;
  return before || p_features;
end;
$$;

--
-- Name: coach_set_no_show(uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_set_no_show(p_signup uuid, p_value boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  update public.signups set no_show = p_value where id = p_signup;
end;
$$;

--
-- Name: coach_set_plan(uuid, uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_set_plan(p_practice uuid, p_plays uuid[]) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare names text;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  perform 1 from public.practices where id = p_practice for update;
  if not found then raise exception 'Practice not found.'; end if;
  if cardinality(p_plays) > 10 then raise exception 'Choose up to 10 plays.'; end if;
  if exists (select 1 from unnest(p_plays) x where not exists
    (select 1 from public.plays where id = x and removed_at is null)) then
    raise exception 'One of those plays was removed. Reload and choose again.';
  end if;
  delete from public.practice_plays where practice_id = p_practice;
  insert into public.practice_plays (practice_id, play_id, sort)
    select p_practice, x, min(n) from unnest(p_plays) with ordinality as l(x, n) group by x;
  select string_agg(p.title, ', ' order by pp.sort) into names
  from public.practice_plays pp join public.plays p on p.id = pp.play_id where pp.practice_id = p_practice;
  perform public.log_action(auth.uid(), 'plan', null, p_practice,
    case when names is null then 'Cleared the plan' else 'Set the plan: ' || names end);
end;
$$;

--
-- Name: coach_set_role(text, public.app_role); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_set_role(p_email text, p_role public.app_role) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare target uuid; was public.app_role;
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  select u.id into target from auth.users u
    where lower(u.email) = lower(trim(p_email)) and u.email_confirmed_at is not null
    order by u.created_at limit 1;
  if target is null then
    raise exception 'No confirmed account with that email yet. Ask them to sign up and click the link in the confirmation email first.';
  end if;
  select role into was from public.profiles where id = target;
  if not found then raise exception 'No account with that email yet. Ask them to sign up first.'; end if;
  if was = 'admin' and p_role <> 'admin'
     and (select count(*) from public.profiles where role = 'admin') <= 1 then
    raise exception 'This is the only admin. Make someone else an admin first.';
  end if;
  update public.profiles set role = p_role where id = target;
end;
$$;

--
-- Name: coach_set_skill_note(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_set_skill_note(p_player uuid, p_skill text, p_note text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare cleaned text := trim(coalesce(p_note, ''));
declare skill_title text;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if not exists (select 1 from public.profiles where id = p_player) then
    raise exception 'Player not found.';
  end if;
  select title into skill_title from public.skills where id = p_skill;
  if skill_title is null then raise exception 'Skill not found.'; end if;
  if cleaned = '' then
    delete from public.player_skill_notes where player_id = p_player and skill_id = p_skill;
    perform public.log_action(auth.uid(), 'skill_note', p_player, null, 'Cleared coach note on ' || skill_title);
    return;
  end if;
  if length(cleaned) > 600 then
    raise exception 'Keep coach notes to 600 characters or fewer.';
  end if;
  insert into public.player_skill_notes (player_id, skill_id, note, author_id, updated_at)
  values (p_player, p_skill, cleaned, auth.uid(), now())
  on conflict (player_id, skill_id) do update
    set note = excluded.note, author_id = excluded.author_id, updated_at = now();
  perform public.log_action(auth.uid(), 'skill_note', p_player, null, 'Updated coach note on ' || skill_title);
end;
$$;

--
-- Name: coach_set_staff_note(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_set_staff_note(p_user uuid, p_note text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare n text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'No account for that player.'; end if;
  if n is null then
    delete from public.staff_notes where user_id = p_user;
  else
    insert into public.staff_notes (user_id, note, updated_by) values (p_user, n, auth.uid())
    on conflict (user_id) do update set note = excluded.note, updated_by = excluded.updated_by, updated_at = now();
  end if;
  perform public.log_action(auth.uid(), 'staff_note', p_user, null,
    case when n is null then 'Removed the staff note about ' else 'Updated the staff note about ' end || public.person_name(p_user));
end;
$$;

--
-- Name: coach_set_tier(uuid, uuid, date, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_set_tier(p_user uuid, p_tier uuid, p_until date, p_note text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if not public.feature_enabled('tiers') then
    raise exception 'Player tiers are off. An admin can turn them on in Coach tools, Setup, Features.';
  end if;
  if p_tier is not null and not exists (select 1 from public.tiers where id = p_tier) then
    raise exception 'No such tier.';
  end if;
  update public.profiles set tier_id = p_tier, tier_until = case when p_tier is null then null else p_until end,
    tier_note = coalesce(p_note, '')
  where id = p_user;
  if not found then raise exception 'No such player.'; end if;
end;
$$;

--
-- Name: coach_set_tournament_teams(uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_set_tournament_teams(p_tournament uuid, p_teams jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  t public.tournaments;
  changed integer;
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  select * into t from public.tournaments where id = p_tournament for update;
  if not found then raise exception 'Tournament not found.'; end if;
  if t.team_count < 2 then raise exception 'Set two or more teams first.'; end if;
  if p_teams is null or jsonb_typeof(p_teams) <> 'object' then raise exception 'Pick a team for each player.'; end if;
  if exists (
    select 1 from jsonb_each_text(p_teams) e
    where e.value is not null and (e.value !~ '^[1-4]$' or e.value::integer > t.team_count)
  ) then raise exception 'Pick one of this tournament''s teams.'; end if;
  update public.tournament_players p set team = e.value::smallint
  from jsonb_each_text(p_teams) e
  where p.tournament_id = p_tournament and p.user_id::text = e.key and p.status = 'spot';
  get diagnostics changed = row_count;
  if changed <> (select count(*) from jsonb_object_keys(p_teams)) then
    raise exception 'The roster changed. Check it and save the teams again.';
  end if;
  perform public.log_action(auth.uid(), 'tournament', null, null, 'Saved teams for ' || t.name);
end;
$_$;

--
-- Name: FUNCTION coach_set_tournament_teams(p_tournament uuid, p_teams jsonb); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.coach_set_tournament_teams(p_tournament uuid, p_teams jsonb) IS 'Coach-only: sort players with a spot into teams. Players see teams once they are published.';

--
-- Name: coach_staff_invites(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_staff_invites() RETURNS TABLE(email text, role public.app_role, invited_by_name text, created_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return query
  select i.email, i.role, case when i.invited_by is null then '' else public.person_name(i.invited_by) end, i.created_at
    from public.staff_invites i order by i.created_at;
end;
$$;

--
-- Name: coach_teamup_duplicates(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_teamup_duplicates() RETURNS TABLE(a jsonb, b jsonb, matches text[], differences text[], can_merge boolean)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  with people as materialized (
    select c.id, c.email, c.birthday, c.linked_user,
      array(select distinct teamup.norm_name(x) from unnest(array[c.name] || c.other_names) x where teamup.norm_name(x) <> '') as nms,
      case when length(regexp_replace(coalesce(c.phone, ''), '\D', '', 'g')) >= 9
           then right(regexp_replace(c.phone, '\D', '', 'g'), 10) end as ph,
      split_part(teamup.norm_name(c.name), ' ', 1) as first_nm,
      regexp_replace(teamup.norm_name(c.name), '^.* ', '') as last_nm
    from teamup.customers c
  ), names as materialized (
    select p.id, x as nm from people p, unnest(p.nms) x
  ), pairs as (
    select least(x.id, y.id) as pa, greatest(x.id, y.id) as pb from names x join names y on y.nm = x.nm and y.id <> x.id
    union
    select least(x.id, y.id), greatest(x.id, y.id) from people x join people y on y.ph = x.ph and y.id <> x.id
    union
    select x.id, y.id from people x join people y
      on y.birthday = x.birthday and x.id < y.id and (y.first_nm = x.first_nm or y.last_nm = x.last_nm)
    union
    select h.a, h.b from teamup.dupe_hints h
  ), judged as (
    select p.pa, p.pb, ca.linked_user as la, cb.linked_user as lb,
      array_remove(array[
        case when ca.nms && cb.nms then 'same name' end,
        case when ca.ph = cb.ph then 'same phone number' end,
        case when ca.birthday = cb.birthday then 'same birthday' end,
        h.reason
      ], null) as m,
      array_remove(array[
        case when ca.birthday <> cb.birthday then 'different birthdays' end,
        case when ca.ph <> cb.ph then 'different phone numbers' end,
        case when ca.email is not null and cb.email is not null then 'two different emails' end,
        case when ca.linked_user is not null and cb.linked_user is not null and ca.linked_user <> cb.linked_user
             then 'connected to two different accounts' end
      ], null) as dif
    from pairs p
    join people ca on ca.id = p.pa
    join people cb on cb.id = p.pb
    left join teamup.dupe_hints h on h.a = p.pa and h.b = p.pb
    where not exists (select 1 from teamup.not_same ns where ns.a = p.pa and ns.b = p.pb)
  ), top as (
    select j.*, (select lower(name) from teamup.customers where id = j.pa) as sort_name from judged j
    order by cardinality(j.m) desc, cardinality(j.dif), sort_name, j.pa, j.pb
    limit 300
  )
  select teamup.dupe_side(t.pa), teamup.dupe_side(t.pb), t.m, t.dif, not (t.la is not null and t.lb is not null and t.la <> t.lb)
  from top t
  order by cardinality(t.m) desc, cardinality(t.dif), t.sort_name, t.pa, t.pb;
end;
$$;

--
-- Name: coach_teamup_history(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_teamup_history(p_customer uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
declare c teamup.customers; parts jsonb;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into c from teamup.customers where id = p_customer;
  parts := teamup.history_parts(case when c.email is null then '{}'::text[] else array[c.email] end, null);
  return teamup.history(p_customer) || parts
    || jsonb_build_object('totals', public.history_totals(parts -> 'sessions', parts -> 'payments'))
    || jsonb_build_object(
      'account_credits', coalesce((select jsonb_agg(jsonb_build_object('created', created, 'amount_cents', amount_cents,
                                                                       'balance_cents', balance_cents, 'memo', memo))
                                   from teamup.account_credits ac where ac.email = c.email), '[]'::jsonb));
end;
$$;

--
-- Name: coach_teamup_import(text, jsonb, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_teamup_import(p_kind text, p_rows jsonb, p_replace boolean DEFAULT false, p_file text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
declare r jsonb; first jsonb; need text[]; k text; n int := 0; em text; cands uuid[]; o uuid; matched int := 0;
  unmatched jsonb := '[]'; ambiguous jsonb := '[]'; review jsonb := '[]'; imp bigint; held int := 0;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Rows must be a list.'; end if;
  need := case p_kind
    when 'customer_list' then array['Full Name', 'Email']
    when 'memberships' then array['Email', 'Membership', 'Type', 'Status', 'Start Date']
    when 'attendances' then array['Email', 'Class Type', 'Status']
    when 'invoices' then array['Email', 'Status', 'Invoice date', 'Total', 'Description']
    when 'account_credits' then array['Email', 'Balance']
    when 'emails' then array['Name', 'Email'] end;
  if need is null then raise exception 'Unknown TeamUp file type: %', p_kind; end if;
  if jsonb_array_length(p_rows) > 0 then
    first := teamup.normalize_row(p_kind, p_rows -> 0);
    foreach k in array need loop
      if not first ? k then
        raise exception 'This does not look like the TeamUp % export: there is no "%" column.', replace(p_kind, '_', ' '), k;
      end if;
    end loop;
    if p_kind = 'attendances' and not (first ? 'Event Starts At' or (first ? 'Date' and first ? 'Time')) then
      raise exception 'This does not look like the TeamUp attendances export: there is no "Event Starts At" column.';
    end if;
  end if;
  if p_replace then
    case p_kind
      when 'memberships' then delete from teamup.memberships where true;
      when 'attendances' then delete from teamup.attendances where true;
      when 'invoices' then delete from teamup.invoices where true;
      when 'account_credits' then delete from teamup.account_credits where true;
      else null;
    end case;
    insert into teamup.imports (kind, file_name, imported_by) values (p_kind, p_file, auth.uid()) returning id into imp;
  else
    select id into imp from teamup.imports where kind = p_kind order by id desc limit 1;
    if imp is null then
      insert into teamup.imports (kind, file_name, imported_by) values (p_kind, p_file, auth.uid()) returning id into imp;
    end if;
  end if;

  for r in select teamup.normalize_row(p_kind, value) from jsonb_array_elements(p_rows) loop
    em := teamup.norm_email(r ->> 'Email');
    if p_kind = 'emails' then
      continue when em is null or teamup.f(r, 'Name') is null;
      select array_agg(id) into cands from teamup.customers
      where email is null and (teamup.norm_name(name) = teamup.norm_name(r ->> 'Name')
                               or teamup.norm_name(r ->> 'Name') = any (array(select teamup.norm_name(x) from unnest(other_names) x)));
      o := teamup.find_customer(em);
      if coalesce(cardinality(cands), 0) = 1 and o is null then
        perform teamup.set_email(cands[1], em);
        matched := matched + 1;
      elsif coalesce(cardinality(cands), 0) = 1 then
        -- That email already belongs to another TeamUp person: probably the same person twice. A coach confirms first.
        insert into teamup.dupe_hints (a, b, reason)
        values (least(cands[1], o), greatest(cands[1], o), 'the emails file gives them the same email')
        on conflict (a, b) do update set reason = excluded.reason;
        review := review || jsonb_build_object('name', r ->> 'Name', 'email', em);
      elsif coalesce(cardinality(cands), 0) > 1 then
        ambiguous := ambiguous || jsonb_build_object('name', r ->> 'Name', 'email', em, 'people', cardinality(cands));
      elsif o is not null then
        matched := matched + 1;                                  -- already there with this email
      else
        unmatched := unmatched || jsonb_build_object('name', r ->> 'Name', 'email', em);
      end if;
      n := n + 1;
      continue;
    end if;
    if p_kind = 'customer_list' then
      perform teamup.upsert_customer(r, p_kind);
      n := n + 1;
      continue;
    end if;
    if em is null then
      select c.email into em from teamup.customers c where c.id = teamup.no_email_owner(teamup.f(r, 'Customer'));
      if em is null then held := held + 1; continue; end if;
    else
      perform teamup.upsert_customer(r, p_kind);
    end if;
    em := teamup.resolve_email(em);
    case p_kind
      when 'memberships' then
        insert into teamup.memberships (email, customer_name, membership, type, status, start_date, renewal_date, expiration_date,
                                        processor, other_active)
        values (em, teamup.f(r, 'Customer'), coalesce(teamup.f(r, 'Membership'), ''), lower(teamup.f(r, 'Type')),
                lower(teamup.f(r, 'Status')), teamup.day(r ->> 'Start Date'), teamup.day(r ->> 'Renewal Date'),
                teamup.day(r ->> 'Expiration Date'), teamup.f(r, 'Processor'), teamup.f(r, 'Other Active Memberships'));
      when 'attendances' then
        insert into teamup.attendances (email, customer_name, starts_at, class_type, venue, instructors, booking_method, membership,
                                        booking_source, status)
        values (em, teamup.f(r, 'Customer'),
                coalesce(teamup.ts(r ->> 'Event Starts At'), teamup.local_ts(r ->> 'Date', r ->> 'Time')),
                teamup.f(r, 'Class Type'), teamup.f(r, 'Venue'), rtrim(teamup.f(r, 'Instructors'), ', '),
                teamup.f(r, 'Booking Method'), teamup.f(r, 'Membership'), teamup.f(r, 'Booking Source'),
                lower(teamup.f(r, 'Status')));
      when 'invoices' then
        insert into teamup.invoices (email, customer_name, status, invoice_date, total_cents, payment_at, customer_membership,
                                     description, processor, discount_code, discount_cents, subtotal_cents, credit_cents,
                                     refunds_cents, refund_at)
        values (em, teamup.f(r, 'Customer'), lower(teamup.f(r, 'Status')), teamup.day(r ->> 'Invoice date'),
                teamup.money(r ->> 'Total'), teamup.ts(r ->> 'Payment date'), teamup.f(r, 'Customer Membership'),
                teamup.f(r, 'Description'), teamup.f(r, 'Processor'), teamup.f(r, 'Discount code'),
                teamup.money(teamup.f(r, 'Discounts', 'Discount')), teamup.money(r ->> 'Subtotal'), teamup.money(r ->> 'Credit'),
                teamup.money(r ->> 'Refunds'), teamup.ts(r ->> 'Refund Date'));
      when 'account_credits' then
        insert into teamup.account_credits (email, customer_name, created, amount_cents, balance_cents, memo)
        values (em, teamup.f(r, 'Customer'), teamup.f(r, 'Created'), teamup.money(r ->> 'Amount'), teamup.money(r ->> 'Balance'),
                teamup.f(r, 'Memo'));
    end case;
    n := n + 1;
  end loop;
  update teamup.imports set rows = rows + n, imported_at = now() where id = imp;
  return jsonb_build_object('kind', p_kind, 'rows', n, 'matched', matched, 'unmatched', unmatched, 'ambiguous', ambiguous,
                            'review', review, 'no_email_left_out', held);
end;
$$;

--
-- Name: coach_teamup_import_begin(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_teamup_import_begin(p_files jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $_$
declare f jsonb; run_id uuid; kinds text[] := '{}'; kind text;
  rows_count bigint; chunks_count bigint; total_rows bigint := 0;
  headers text[]; need text[]; k text;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if jsonb_typeof(p_files) is distinct from 'array' then
    raise exception 'Choose one or more TeamUp reports.';
  end if;
  if jsonb_array_length(p_files) = 0 then raise exception 'Choose one or more TeamUp reports.'; end if;
  if jsonb_array_length(p_files) > 6 then raise exception 'Choose no more than six TeamUp reports.'; end if;

  for f in select value from jsonb_array_elements(p_files) loop
    if jsonb_typeof(f) is distinct from 'object' then raise exception 'Each TeamUp report must be a file entry.'; end if;
    kind := f ->> 'kind';
    if kind is null or kind not in ('customer_list', 'emails', 'memberships', 'attendances', 'invoices', 'account_credits') then
      raise exception 'Unknown TeamUp file type: %', coalesce(kind, '(missing)');
    end if;
    if f ? 'file' and (jsonb_typeof(f -> 'file') is distinct from 'string' or length(f ->> 'file') > 255) then
      raise exception 'The % report has an invalid file name.', kind;
    end if;
    if jsonb_typeof(f -> 'columns') is distinct from 'array' then
      raise exception 'The % report is missing its CSV headers.', kind;
    end if;
    if jsonb_array_length(f -> 'columns') = 0 then
      raise exception 'The % report is missing its CSV headers.', kind;
    end if;
    if exists (select 1 from jsonb_array_elements(f -> 'columns') h where jsonb_typeof(h) is distinct from 'string') then
      raise exception 'The % report has invalid CSV headers.', kind;
    end if;
    select array_agg(value) into headers from jsonb_array_elements_text(f -> 'columns') value;
    if 'Customer Email' = any(headers) and not ('Email' = any(headers)) then headers := array_append(headers, 'Email'); end if;
    if 'Membership Name' = any(headers) and not ('Membership' = any(headers)) then headers := array_append(headers, 'Membership'); end if;
    if 'Offering Type Name' = any(headers) and not ('Class Type' = any(headers)) then headers := array_append(headers, 'Class Type'); end if;
    need := case kind
      when 'customer_list' then array['Full Name', 'Email']
      when 'emails' then array['Name', 'Email']
      when 'memberships' then array['Email', 'Membership', 'Type', 'Status', 'Start Date']
      when 'attendances' then array['Email', 'Class Type', 'Status']
      when 'invoices' then array['Email', 'Status', 'Invoice date', 'Total', 'Description']
      when 'account_credits' then array['Email', 'Balance']
    end;
    foreach k in array need loop
      if not k = any(headers) then
        raise exception 'This does not look like the TeamUp % export: there is no "%" column.',
          replace(kind, '_', ' '), k;
      end if;
    end loop;
    if kind = 'attendances' and not ('Event Starts At' = any(headers)
      or ('Date' = any(headers) and 'Time' = any(headers))) then
      raise exception 'This does not look like the TeamUp attendances export: there is no "Event Starts At" column.';
    end if;
    if kind = any(kinds) then raise exception 'Only one % file can be in one import.', kind; end if;
    kinds := kinds || kind;
    if jsonb_typeof(f -> 'row_count') is distinct from 'number'
       or coalesce(f ->> 'row_count', '') !~ '^(0|[1-9][0-9]*)$'
       or jsonb_typeof(f -> 'chunk_count') is distinct from 'number'
       or coalesce(f ->> 'chunk_count', '') !~ '^(0|[1-9][0-9]*)$' then
      raise exception 'The % report has invalid row or chunk counts.', kind;
    end if;
    rows_count := (f ->> 'row_count')::bigint;
    chunks_count := (f ->> 'chunk_count')::bigint;
    if rows_count > 25000 then raise exception 'The % report is too large to import at once.', kind; end if;
    if chunks_count <> (rows_count + 499) / 500 then
      raise exception 'The % report has an invalid chunk count.', kind;
    end if;
    total_rows := total_rows + rows_count;
  end loop;
  if total_rows > 50000 then raise exception 'These TeamUp reports are too large to import at once.'; end if;

  perform public.prune_teamup_imports();
  insert into teamup.import_runs (imported_by, files) values (auth.uid(), p_files)
    returning id into run_id;
  return run_id;
end;
$_$;

--
-- Name: coach_teamup_import_chunk(uuid, text, integer, jsonb, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_teamup_import_chunk(p_run uuid, p_kind text, p_chunk integer, p_rows jsonb, p_file text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
declare run teamup.import_runs; entry jsonb; old_digest text; manifest_rows int;
  expected_rows int; r jsonb; normalized jsonb; need text[]; k text;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into run from teamup.import_runs where id = p_run for update;
  if run.id is null then raise exception 'Import run not found.'; end if;
  if run.imported_by is distinct from auth.uid() then raise exception 'You cannot add chunks to someone else''s import.'; end if;
  if run.status <> 'staging' then raise exception 'That import run is already closed.'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Rows must be a list.'; end if;
  if jsonb_array_length(p_rows) = 0 then raise exception 'Empty chunks cannot be staged.'; end if;
  if p_file is not null and length(p_file) > 255 then raise exception 'The TeamUp file name is too long.'; end if;
  select value into entry from jsonb_array_elements(run.files) value where value ->> 'kind' = p_kind;
  if entry is null then raise exception 'The % report is not in this import run.', coalesce(p_kind, '(unknown)'); end if;
  if p_chunk is null or p_chunk < 0 or p_chunk >= (entry ->> 'chunk_count')::int then
    raise exception 'Chunk is outside the report size.';
  end if;
  manifest_rows := (entry ->> 'row_count')::int;
  expected_rows := least(500, manifest_rows - p_chunk * 500);
  if jsonb_array_length(p_rows) <> expected_rows then
    raise exception 'Chunk % for the % report has % rows; expected %.', p_chunk, p_kind,
      jsonb_array_length(p_rows), expected_rows;
  end if;

  need := case p_kind
    when 'customer_list' then array['Full Name', 'Email']
    when 'emails' then array['Name', 'Email']
    when 'memberships' then array['Email', 'Membership', 'Type', 'Status', 'Start Date']
    when 'attendances' then array['Email', 'Class Type', 'Status']
    when 'invoices' then array['Email', 'Status', 'Invoice date', 'Total', 'Description']
    when 'account_credits' then array['Email', 'Balance']
  end;
  for r in select value from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(r) is distinct from 'object' then
      raise exception 'Every row in the % report must be a CSV row.', p_kind;
    end if;
    normalized := teamup.normalize_row(p_kind, r);
    foreach k in array need loop
      if not normalized ? k then
        raise exception 'This does not look like the TeamUp % export: there is no "%" column.',
          replace(p_kind, '_', ' '), k;
      end if;
    end loop;
    if p_kind = 'attendances' and not (normalized ? 'Event Starts At' or (normalized ? 'Date' and normalized ? 'Time')) then
      raise exception 'This does not look like the TeamUp attendances export: there is no "Event Starts At" column.';
    end if;
  end loop;

  select digest into old_digest from teamup.import_chunks
    where run_id = p_run and kind = p_kind and chunk_index = p_chunk;
  if old_digest is not null and old_digest is distinct from md5(p_rows::text) then
    raise exception 'Replayed chunk % for % has different rows.', p_chunk, p_kind;
  end if;
  insert into teamup.import_chunks (run_id, kind, chunk_index, file_name, rows, row_count, digest)
    values (p_run, p_kind, p_chunk, p_file, p_rows, jsonb_array_length(p_rows), md5(p_rows::text))
  on conflict (run_id, kind, chunk_index) do update set file_name = excluded.file_name;
  return jsonb_build_object('run_id', p_run, 'kind', p_kind, 'chunk', p_chunk, 'rows', jsonb_array_length(p_rows));
end;
$$;

--
-- Name: coach_teamup_import_fail(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_teamup_import_fail(p_run uuid, p_error text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
declare run teamup.import_runs;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into run from teamup.import_runs where id = p_run for update;
  if run.id is null or run.imported_by is distinct from auth.uid() then raise exception 'Import run not found.'; end if;
  if run.status = 'staging' then
    update teamup.import_runs set status = 'failed', failure = left(coalesce(p_error, 'Import failed.'), 1000)
      where id = p_run;
    delete from teamup.import_chunks where run_id = p_run;
  end if;
end;
$$;

--
-- Name: coach_teamup_import_publish(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_teamup_import_publish(p_run uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
declare run teamup.import_runs; f jsonb; report_kind text; chunk_count int; actual_rows int; i int;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into run from teamup.import_runs where id = p_run for update;
  if run.id is null then raise exception 'Import run not found.'; end if;
  if run.imported_by is distinct from auth.uid() then raise exception 'You cannot publish someone else''s import.'; end if;
  if run.status = 'published' then
    return jsonb_build_object('status', 'published', 'published', true, 'already', true,
      'sync', coalesce(run.sync_result, '{}'::jsonb), 'files', coalesce(run.published_files, '[]'::jsonb));
  end if;
  if run.status in ('queued', 'publishing') then
    return jsonb_build_object('status', run.status, 'published', false);
  end if;
  if run.status <> 'staging' then raise exception 'That import run is closed.'; end if;
  if not teamup.import_worker_healthy() then
    raise exception 'The TeamUp publication worker is unavailable. No reports were changed; contact an administrator.';
  end if;

  for f in select value from jsonb_array_elements(run.files) loop
    report_kind := f ->> 'kind';
    select count(*), coalesce(sum(row_count), 0) into chunk_count, actual_rows
      from teamup.import_chunks ic where ic.run_id = p_run and ic.kind = report_kind;
    if chunk_count <> (f ->> 'chunk_count')::int then raise exception 'Missing chunks for the % report.', report_kind; end if;
    if actual_rows <> (f ->> 'row_count')::int then raise exception 'The staged % row count changed.', report_kind; end if;
    if chunk_count > 0 then
      for i in 0..((f ->> 'chunk_count')::int - 1) loop
        if not exists (select 1 from teamup.import_chunks ic
          where ic.run_id = p_run and ic.kind = report_kind and ic.chunk_index = i) then
          raise exception 'Missing chunk % for the % report.', i, report_kind;
        end if;
      end loop;
    end if;
  end loop;
  update teamup.import_runs set status = 'queued' where id = p_run;
  return jsonb_build_object('status', 'queued', 'published', false);
end;
$$;

--
-- Name: coach_teamup_import_status(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_teamup_import_status(p_run uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
declare run teamup.import_runs;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into run from teamup.import_runs where id = p_run;
  if run.id is null or run.imported_by is distinct from auth.uid() then raise exception 'Import run not found.'; end if;
  return jsonb_build_object('status', run.status, 'published', run.status = 'published',
    'worker_stalled', run.status in ('queued', 'publishing') and not teamup.import_worker_healthy(),
    'failure', run.failure, 'sync', coalesce(run.sync_result, '{}'::jsonb),
    'files', coalesce(run.published_files, '[]'::jsonb));
end;
$$;

--
-- Name: coach_teamup_link(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_teamup_link(p_customer uuid, p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return teamup.link(p_customer, p_user, auth.uid());
end;
$$;

--
-- Name: coach_teamup_match_registrations(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_teamup_match_registrations() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return teamup.match_registrations();
end;
$$;

--
-- Name: coach_teamup_merge(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_teamup_merge(p_a uuid, p_b uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
declare ca teamup.customers; cb teamup.customers; keep uuid; drop_id uuid; na int; nb int; kept teamup.customers; res jsonb;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into ca from teamup.customers where id = p_a;
  select * into cb from teamup.customers where id = p_b;
  if ca.id is null or cb.id is null then raise exception 'No such TeamUp person.'; end if;
  if ca.id = cb.id then raise exception 'Choose two different TeamUp people.'; end if;
  select count(*) into na from teamup.attendances where email = ca.email;
  select count(*) into nb from teamup.attendances where email = cb.email;
  keep := case
    when (ca.linked_user is not null) <> (cb.linked_user is not null) then case when ca.linked_user is not null then ca.id else cb.id end
    when (ca.email is not null) <> (cb.email is not null) then case when ca.email is not null then ca.id else cb.id end
    when na + coalesce(ca.events_count, 0) >= nb + coalesce(cb.events_count, 0) then ca.id
    else cb.id end;
  drop_id := case when keep = ca.id then cb.id else ca.id end;
  perform teamup.merge(keep, drop_id);
  select * into kept from teamup.customers where id = keep;
  if kept.linked_user is not null then
    res := teamup.apply(kept.id, kept.linked_user);
  end if;
  perform teamup.auto_link();     -- the other email may belong to a verified account
  select * into kept from teamup.customers where id = keep;
  return jsonb_build_object('kept', kept.id, 'name', kept.name, 'email', kept.email,
                            'connected', kept.linked_user is not null, 'applied', res);
end;
$$;

--
-- Name: coach_teamup_not_same(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_teamup_not_same(p_a uuid, p_b uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if p_a is null or p_b is null or p_a = p_b then raise exception 'Choose two different TeamUp people.'; end if;
  insert into teamup.not_same (a, b, decided_by) values (least(p_a, p_b), greatest(p_a, p_b), auth.uid())
  on conflict (a, b) do nothing;
end;
$$;

--
-- Name: coach_teamup_people(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_teamup_people() RETURNS TABLE(id uuid, name text, email text, other_names text[], phone text, birthday date, birthday_left_out boolean, usaw_number text, odd_usaw boolean, notes text, in_customer_list boolean, events_count integer, last_seen timestamp with time zone, linked_user uuid, linked_name text, linked_email text, linked_at timestamp with time zone, linked_by_coach boolean, no_auto_link boolean, applied jsonb, entitlements jsonb, flags text[], also_emails text[])
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $_$
declare
  shared text[];
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  -- Names used by more than one person, worked out once. Comparing every person with every other person called
  -- norm_name about 220,000 times for 472 people (3.5 s): its fixed search_path (012) stops Postgres inlining it.
  select coalesce(array_agg(n), '{}') into shared
    from (select teamup.norm_name(x.name) n from teamup.customers x group by 1 having count(*) > 1) d;
  return query
  select c.id, c.name, c.email, c.other_names, c.phone, c.birthday, c.birthday_left_out,
    c.usaw_number, coalesce(c.usaw_number, '') <> '' and c.usaw_number !~ '^\d{6,7}$', c.notes, c.in_customer_list,
    greatest(coalesce(c.events_count, 0) + c.merged_events_count,
             (select count(*)::int from teamup.attendances a where a.email = c.email and a.status in ('attended', 'registered'))),
    greatest(c.last_registration, c.merged_last_seen,
             (select max(a.starts_at) from teamup.attendances a where a.email = c.email and a.starts_at < now())),
    c.linked_user, trim(pf.first_name || ' ' || pf.last_name), pf.email, c.linked_at, c.linked_by is not null, c.no_auto_link, c.applied,
    teamup.entitlements(c.id),
    array_remove(array[
      case when c.email is null then 'no email' end,
      case when teamup.norm_name(c.name) = any (shared) then 'same name as someone else' end,
      case when cardinality(c.other_names) > 0 then 'more than one name' end,
      case when (select count(*) from teamup.memberships m where m.email = c.email and m.status = 'active'
                 and m.membership !~* '^\s*tsunami (member|waitlist)') > 1 then 'more than one active membership' end,
      case when c.birthday_left_out then 'birthday left out: TeamUp had them under 18' end,
      case when c.failed_payments then 'failed payments in TeamUp' end,
      case when c.registration_blocked then 'registration blocked in TeamUp' end,
      case when (select coalesce(sum(balance_cents), 0) from teamup.account_credits ac where ac.email = c.email) > 0 then 'account credit balance' end
    ], null),
    array(select substr(a.key, 7) from teamup.aliases a where a.customer = c.id and a.key like 'email:%' order by a.key)
  from teamup.customers c left join public.profiles pf on pf.id = c.linked_user
  order by lower(c.name), c.email nulls last;
end;
$_$;

--
-- Name: coach_teamup_set_email(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_teamup_set_email(p_customer uuid, p_email text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
declare id uuid;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  id := teamup.set_email(p_customer, p_email);
  perform teamup.auto_link();
  return id;
end;
$$;

--
-- Name: coach_teamup_summary(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_teamup_summary() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return jsonb_build_object(
    'imports', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'file', file_name, 'rows', rows, 'at', imported_at) order by kind)
                         from (select distinct on (kind) * from teamup.imports order by kind, id desc) x), '[]'::jsonb),
    'people', (select count(*) from teamup.customers),
    'without_email', (select count(*) from teamup.customers where email is null),
    'connected', (select count(*) from teamup.customers where linked_user is not null),
    'future_registrations', (select count(*) from teamup.attendances where status = 'registered' and starts_at > now()),
    'unmatched_registrations', coalesce((select jsonb_agg(jsonb_build_object('name', customer_name, 'email', email, 'starts_at', starts_at,
                                                                            'class_type', class_type, 'venue', venue) order by starts_at)
                                         from teamup.attendances where status = 'registered' and starts_at > now() and practice_id is null),
                                        '[]'::jsonb));
end;
$$;

--
-- Name: coach_teamup_sync(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_teamup_sync() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
declare matched int; linked int; c record; n int := 0;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  matched := teamup.match_registrations();
  linked := teamup.auto_link();
  for c in select id, linked_user from teamup.customers where linked_user is not null loop
    perform teamup.apply(c.id, c.linked_user);
    n := n + 1;
  end loop;
  return jsonb_build_object('registrations_matched', matched, 'newly_connected', linked, 'brought_up_to_date', n);
end;
$$;

--
-- Name: coach_teamup_unlink(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_teamup_unlink(p_customer uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
declare c teamup.customers; cr record;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into c from teamup.customers where id = p_customer for update;
  if c.linked_user is null then raise exception 'This TeamUp person is not connected to an account.'; end if;
  update public.memberships set status = 'canceled', current_period_end = now(), updated_at = now()
  where user_id = c.linked_user and source = 'teamup' and teamup_customer = c.id and status = 'active';
  for cr in select id from public.credits where teamup_customer = c.id loop
    if not exists (select 1 from public.signups where credit_id = cr.id) then
      delete from public.credits where id = cr.id;
    elsif public.credits_left(cr.id) > 0 and (select granted from public.credits where id = cr.id) - public.credits_left(cr.id) > 0 then
      update public.credits set granted = granted - public.credits_left(cr.id), note = note || ' (rest taken back)' where id = cr.id;
    end if;
  end loop;
  update public.signups s set status = 'cancelled', cancelled_at = now(), cancel_reason = 'coach', hold_expires_at = null
  from public.practices pr
  where pr.id = s.practice_id and s.user_id = c.linked_user and s.from_teamup and s.status = 'confirmed' and pr.starts_at > now();
  delete from public.signups s using public.practices pr
  where pr.id = s.practice_id and s.user_id = c.linked_user and s.from_teamup and s.status = 'cancelled' and pr.starts_at > now()
    and s.cancel_reason = 'coach' and not exists (select 1 from public.payments p where p.signup_id = s.id);
  update teamup.customers set linked_user = null, linked_at = null, linked_by = null, applied_at = null, applied = null,
    no_auto_link = true
  where id = c.id;
end;
$$;

--
-- Name: coach_usaw_warnings(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_usaw_warnings(p_practices uuid[]) RETURNS TABLE(signup_id uuid, practice_id uuid, user_id uuid, warning text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select s.id, s.practice_id, s.user_id, public.usaw_warning(s.user_id, s.practice_id)
  from public.signups s
  where s.practice_id = any (p_practices) and s.status in ('pending', 'confirmed', 'waitlist')
    and public.usaw_warning(s.user_id, s.practice_id) is not null;
end;
$$;

--
-- Name: coach_usawp_answer(uuid, integer, text, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_usawp_answer(p_run uuid, p_person integer, p_kind text, p_id uuid, p_answer text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'usawp', 'teamup'
    AS $$
declare r usawp.runs; nums text[]; oc text; res jsonb; nm text; taken int; actor uuid := public.current_actor();
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if p_answer is null or p_answer not in ('same', 'not_same', 'later') then raise exception 'Unknown answer.'; end if;
  select * into r from usawp.runs where id = p_run;
  if not found then raise exception 'That import was not found.'; end if;
  if r.status <> 'staged' then raise exception 'This import can no longer be changed: upload the export again.'; end if;
  if p_kind = 'account' then
    select trim(p.first_name || ' ' || p.last_name) into nm from public.profiles p where p.id = p_id and p.closed_at is null;
    if not found then raise exception 'That player has closed their account since this export was uploaded.'; end if;
  elsif p_kind = 'teamup' then
    select c.name into nm from teamup.customers c where c.id = p_id;
    if not found then raise exception 'That TeamUp person is no longer on file: upload the export again.'; end if;
  end if;
  select rp.numbers, rp.outcome into nums, oc from usawp.run_people rp
  where rp.run_id = p_run and rp.person = p_person and cardinality(rp.numbers) > 0
    and exists (select 1 from jsonb_array_elements(rp.candidates) c
                where c ->> 'kind' = p_kind and (c ->> 'id')::uuid = p_id);
  if not found then raise exception 'That match is not on this import.'; end if;
  if oc = 'folded' then raise exception 'That membership is shown on another card: answer that card.'; end if;

  delete from usawp.answers a
  where a.member_number = any (nums)
    and ((p_kind = 'account' and (a.profile_id = p_id
                                  or a.customer_id in (select c.id from teamup.customers c where c.linked_user = p_id)))
      or (p_kind = 'teamup' and a.customer_id = p_id))
    and (p_answer <> 'later' or a.answered_at >= r.staged_at);
  get diagnostics taken = row_count;

  if p_answer <> 'later' then
    insert into usawp.answers (profile_id, customer_id, member_number, answer, answered_by, answered_at)
    select case when p_kind = 'account' then p_id end, case when p_kind = 'teamup' then p_id end,
           n, p_answer, auth.uid(), clock_timestamp()
    from unnest(nums) n;
  end if;

  if p_answer <> 'later' or taken > 0 then
    insert into public.activity_log (actor, actor_name, action, subject_user, subject_name, summary, details)
    values (actor, case when actor is null then '' else public.person_name(actor) end, 'usawp_answer',
            case when p_kind = 'account' then p_id end, coalesce(nm, ''),
            case p_answer when 'same' then 'Confirmed a USA Water Polo import match for '
                          when 'not_same' then 'Rejected a USA Water Polo import match for '
                          else 'Took back a USA Water Polo import answer for ' end || coalesce(nullif(nm, ''), 'someone'),
            jsonb_build_object('run', p_run, 'kind', p_kind, 'record', p_id, 'answer', p_answer));
  end if;

  select l.j into res from usawp.people_live(p_run) l where l.person = p_person;
  return res;
end;
$$;

--
-- Name: coach_usawp_answers(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_usawp_answers() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'usawp', 'teamup'
    AS $$
declare res jsonb;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id,
           'kind', case when a.profile_id is not null then 'account' else 'teamup' end,
           'record_id', coalesce(a.profile_id, a.customer_id),
           'name', coalesce(nullif(trim(p.first_name || ' ' || p.last_name), ''), c.name, ''),
           'member_number', a.member_number, 'answer', a.answer,
           'answered_by', case when a.answered_by is not null then public.person_name(a.answered_by) end,
           'answered_at', a.answered_at) order by a.answered_at desc, a.id), '[]'::jsonb)
  into res
  from usawp.answers a
  left join public.profiles p on p.id = a.profile_id
  left join teamup.customers c on c.id = a.customer_id;
  return res;
end;
$$;

--
-- Name: coach_usawp_apply(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_usawp_apply(p_run uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'usawp', 'teamup'
    AS $_$
declare
  r usawp.runs;
  actor uuid := public.current_actor();
  prev_actor text := coalesce(current_setting('app.actor', true), '');
  labels constant jsonb := '{"usaw_number": "member number", "usaw_expires": "expiry", "birthday": "birthday",
                             "pronouns": "pronouns", "usaw_status": "membership status"}';
  t record;
  cur record;
  ch text[];
  filled int := 0;
  asked int := 0;
  cleared int := 0;
  clear_q boolean;
  ends_num text;
  by_field jsonb := '{"usaw_number": 0, "usaw_expires": 0, "birthday": 0, "pronouns": 0, "usaw_status": 0}';
  confirmed int;
  skipped_review int;
  conflicts int;
  f text;
  ppl jsonb;
  res jsonb;
  last_applied timestamptz;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into r from usawp.runs where id = p_run for update;
  if not found then raise exception 'That import was not found.'; end if;
  if r.status = 'applied' then raise exception 'This import was already applied.'; end if;
  if r.staged_at < now() - interval '1 day' then
    raise exception 'Upload the export again: this one is more than a day old.';
  end if;
  -- any later run counts, whatever its status: two uploads at once can both be left 'staged'
  if r.status = 'superseded' or exists (select 1 from usawp.runs o where o.id <> r.id and o.staged_at > r.staged_at) then
    raise exception 'Upload the export again: a newer one was uploaded since.';
  end if;

  -- an answer given since the last applied import has not been applied yet (it may have been given on this run or on
  -- an upload this one replaced); an older one has, and its record may have changed since
  select coalesce(max(o.applied_at), '-infinity') into last_applied from usawp.runs o where o.status = 'applied';

  -- one read of the people, their live answers and conflicts, used for the counts and the fills
  select coalesce(jsonb_agg(to_jsonb(l) - 'j'), '[]'::jsonb) into ppl from usawp.people_live(p_run) l;
  select count(*) filter (where outcome = 'review' and targets <> '[]'::jsonb and not conflict),
         count(*) filter (where outcome = 'review' and targets = '[]'::jsonb and not conflict),
         count(*) filter (where conflict)
  into confirmed, skipped_review, conflicts
  from jsonb_to_recordset(ppl) as l(outcome text, targets jsonb, conflict boolean);

  for t in
    select l.person, l.outcome, x.value ->> 'kind' as kind, (x.value ->> 'id')::uuid as id,
           rp.numbers, rp.memberships as mems,
           case when rp.memberships is not null and exists (select 1 from jsonb_array_elements(rp.memberships) m
                                                            where (m ->> 'birthday')::date is distinct from rp.birthday)
                then null else rp.birthday end as pbd, rp.expires as pexp, rp.status as pstatus, usawp.map_pronouns(rp.pronouns) as ppron
    from jsonb_to_recordset(ppl) as l(person int, outcome text, targets jsonb, conflict boolean)
    join usawp.run_people rp on rp.run_id = p_run and rp.person = l.person
    cross join lateral jsonb_array_elements(l.targets) x
    where not l.conflict
    order by l.person, x.value ->> 'id'
  loop
    if t.kind = 'account' then
      select nullif(btrim(p.usaw_number), '') as num, p.usaw_expires as exp, p.birthday as bd, p.pronouns as pron,
             p.usaw_status as st, p.usaw_status_as_of as asof, trim(p.first_name || ' ' || p.last_name) as name,
             p.usaw_choice as choice, false as linked
      into cur from public.profiles p where p.id = t.id and p.closed_at is null for update;
    else
      select nullif(btrim(c.usaw_number), '') as num, c.usaw_expires as exp, c.birthday as bd, c.pronouns as pron,
             c.usaw_status as st, c.usaw_status_as_of as asof, c.name, c.usaw_choice as choice,
             c.linked_user is not null as linked
      into cur from teamup.customers c where c.id = t.id for update;
    end if;
    if not found then continue; end if;
    -- a valid number that isn't one of the person's: only a card confirmed since the last import replaces it; after an
    -- earlier confirmation the player has typed another number since, so change nothing (status included). A card
    -- answered "Same person" on two records comes back as a card each month, so the answer's age decides, not the card.
    if cur.num ~ '^\d{6,7}$' and not (cur.num = any (t.numbers))
       and not (t.outcome = 'review' and exists (
         select 1 from usawp.answers a left join teamup.customers tc on tc.id = a.customer_id
         where a.answer = 'same' and a.member_number = any (t.numbers) and a.answered_at > last_applied
           and ((t.kind = 'account' and (a.profile_id = t.id or tc.linked_user = t.id))
             or (t.kind = 'teamup' and a.customer_id = t.id)))) then
      continue;
    end if;

    ch := array_remove(array[
      case when t.numbers[1] ~ '^\d{6,7}$' and cur.num is distinct from t.numbers[1] then 'usaw_number' end,
      case when t.pexp is not null and (cur.exp is null or t.pexp > cur.exp) then 'usaw_expires' end,
      case when cur.bd is null and t.pbd is not null then 'birthday' end,
      case when btrim(coalesce(cur.pron, '')) = '' and t.ppron is not null then 'pronouns' end,
      case when cur.st is distinct from t.pstatus then 'usaw_status' end], null);
    -- a person with one membership answers a question left on the record from a month with two, once the record ends
    -- up with one of the person's numbers and none of the question's other numbers is anywhere in this file (USA Water
    -- Polo combined them; two rows that merely stopped folding keep the question)
    ends_num := coalesce(case when 'usaw_number' = any (ch) then t.numbers[1] else cur.num end, '');
    clear_q := t.mems is null and cur.choice is not null and ends_num = any (t.numbers)
               and not exists (select 1 from jsonb_array_elements(cur.choice) e join usawp.run_people o
                                 on o.run_id = p_run and btrim(e ->> 'number') = any (o.numbers)
                               where btrim(e ->> 'number') <> ends_num);
    -- a combined person's memberships go on the record as the question, and a question to clear goes, even when
    -- nothing else changed
    if cardinality(ch) = 0 and cur.asof is not distinct from r.export_date and t.mems is null and not clear_q then
      continue;
    end if;

    if t.kind = 'account' then
      -- The import writes its own usawp_fill line below. Setting app.actor to the player makes zz_activity treat this
      -- as the player's own edit, so it adds no second "profile_edited" line; restored right after. Any future
      -- profiles trigger must not take current_actor() as the editor during Apply: here it is the player, not the coach.
      perform set_config('app.actor', t.id::text, true);
      perform set_config('usawp.applying', 'on', true);   -- keeps usawp_clear_status from clearing the status written below
      update public.profiles set
        usaw_number = case when 'usaw_number' = any (ch) then t.numbers[1] else usaw_number end,
        usaw_expires = case when 'usaw_expires' = any (ch) then t.pexp else usaw_expires end,
        birthday = case when 'birthday' = any (ch) then t.pbd else birthday end,
        pronouns = case when 'pronouns' = any (ch) then t.ppron else pronouns end,
        usaw_status = t.pstatus, usaw_status_as_of = r.export_date,
        usaw_choice = case when t.mems is not null then t.mems when clear_q then null else usaw_choice end
      where id = t.id;
      perform set_config('app.actor', prev_actor, true);
      perform set_config('usawp.applying', 'off', true);
    else
      update teamup.customers set
        usaw_number = case when 'usaw_number' = any (ch) then t.numbers[1] else usaw_number end,
        usaw_expires = case when 'usaw_expires' = any (ch) then t.pexp else usaw_expires end,
        birthday = case when 'birthday' = any (ch) then t.pbd else birthday end,
        pronouns = case when 'pronouns' = any (ch) then t.ppron else pronouns end,
        usaw_status = t.pstatus, usaw_status_as_of = r.export_date,
        -- a TeamUp record linked since the upload holds no question (the next import asks on the account)
        usaw_choice = case when cur.linked then null when t.mems is not null then t.mems when clear_q then null
                           else usaw_choice end,
        updated_at = case when cardinality(ch) > 0 or clear_q then now() else updated_at end
      where id = t.id;
    end if;

    if t.mems is not null and not cur.linked then asked := asked + 1; end if;
    if clear_q then cleared := cleared + 1; end if;

    if cardinality(ch) > 0 then
      filled := filled + 1;
      foreach f in array ch loop
        by_field := jsonb_set(by_field, array[f], to_jsonb((by_field ->> f)::int + 1));
      end loop;
      -- which fields changed, never their values
      insert into public.activity_log (actor, actor_name, action, subject_user, subject_name, summary, details)
      values (actor, case when actor is null then '' else public.person_name(actor) end, 'usawp_fill',
              case when t.kind = 'account' then t.id end, coalesce(cur.name, ''),
              'Filled in ' || coalesce(nullif(cur.name, ''), 'someone') || '''s USA Water Polo details from the import: '
                || (select string_agg(labels ->> x, ', ' order by o) from unnest(ch) with ordinality u(x, o)),
              jsonb_build_object('run', p_run, 'kind', t.kind, 'record', t.id, 'fields', to_jsonb(ch)));
    end if;
  end loop;

  -- the roster: every number of every person, folded numbers too; numbers absent from this export stay. One number can
  -- sit with two people (rows that didn't fold: another spelling, a missing birthday): keep one row per number, from
  -- the person whose own number it is, then the latest expiry
  insert into usawp.roster as ro (member_number, first_name, last_name, birthday, status, expires, membership_type, pronouns,
                                  first_seen_run, last_seen_run, updated_at)
  select distinct on (n) n, rp.first_name, rp.last_name, rp.birthday, rp.status, rp.expires, rp.membership_type, rp.pronouns,
         p_run, p_run, now()
  from usawp.run_people rp cross join unnest(rp.numbers) n
  where rp.run_id = p_run
  order by n, (n = rp.numbers[1]) desc, rp.expires desc nulls last, rp.person
  on conflict (member_number) do update set
    first_name = excluded.first_name, last_name = excluded.last_name, birthday = excluded.birthday, status = excluded.status,
    expires = excluded.expires, membership_type = excluded.membership_type, pronouns = excluded.pronouns,
    first_seen_run = coalesce(ro.first_seen_run, excluded.first_seen_run), last_seen_run = excluded.last_seen_run,
    updated_at = excluded.updated_at;

  res := jsonb_build_object('filled', filled, 'by_field', by_field, 'confirmed', confirmed,
                            'skipped_review', skipped_review, 'conflicts', conflicts, 'asked', asked,
                            'cleared', cleared);
  -- wall clock: an answer given after this Apply, in the same transaction, is still newer than it
  update usawp.runs set status = 'applied', applied_at = clock_timestamp(), applied_by = actor, summary = coalesce(summary, '{}') || res
  where id = p_run;
  -- the run's people go (their candidates name accounts and TeamUp people); the summary keeps the history line
  delete from usawp.run_people where run_id = p_run;
  return res;
end;
$_$;

--
-- Name: coach_usawp_last(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_usawp_last() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'usawp'
    AS $$
declare res jsonb;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select jsonb_build_object('id', r.id, 'file_name', r.file_name, 'export_date', r.export_date, 'applied_at', r.applied_at,
                            'applied_by', case when r.applied_by is not null then public.person_name(r.applied_by) end,
                            'summary', r.summary)
  into res
  from usawp.runs r where r.status = 'applied' order by r.applied_at desc, r.staged_at desc limit 1;
  return res;
end;
$$;

--
-- Name: coach_usawp_preview(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_usawp_preview(p_run uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'usawp'
    AS $$
declare r usawp.runs; res jsonb;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into r from usawp.runs where id = p_run;
  if not found then raise exception 'That import was not found.'; end if;

  select jsonb_build_object(
    'counts', jsonb_build_object(
      'people', count(*),
      'fill', count(*) filter (where outcome = 'fill'),
      'review', count(*) filter (where outcome = 'review'),
      'no_change', count(*) filter (where outcome = 'no_change'),
      'none', count(*) filter (where outcome = 'none'),
      'no_number', count(*) filter (where outcome = 'no_number'),
      'no_name', coalesce((r.summary ->> 'no_name')::int, 0),
      'needs_action', count(*) filter (where needs_action),
      'conflicts', count(*) filter (where conflict),
      'bad_dates', count(*) filter (where bad_dates > 0),
      'folded', count(*) filter (where outcome = 'folded'),
      'two_memberships', count(*) filter (where jsonb_typeof(j -> 'memberships') = 'array')),
    'fill', coalesce(jsonb_agg(j order by person) filter (where outcome = 'fill'), '[]'),
    'review', coalesce(jsonb_agg(j order by person) filter (where outcome = 'review'), '[]'),
    'no_change', coalesce(jsonb_agg(j order by person) filter (where outcome = 'no_change'), '[]'),
    'none', coalesce(jsonb_agg(j order by person) filter (where outcome = 'none'), '[]'),
    'needs_action', coalesce(jsonb_agg(j order by person) filter (where needs_action), '[]'),
    'conflicts', coalesce(jsonb_agg(j order by person) filter (where conflict), '[]'))
  into res from usawp.people_live(p_run);
  return res || jsonb_build_object('run', to_jsonb(r));
end;
$$;

--
-- Name: coach_usawp_stage(text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_usawp_stage(p_file text, p_rows jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'usawp', 'teamup'
    AS $$
declare
  new_run uuid;
  col text;
  total int;
  nameless int;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'The file has no rows.';
  end if;
  foreach col in array array['First Name', 'Last Name', 'Date of Birth', 'Individual Membership Memb No.',
                             'Individual Membership Exp Date'] loop
    if not exists (select 1 from jsonb_array_elements(p_rows) e where jsonb_typeof(e) = 'object' and e ? col) then
      raise exception 'The file is missing the "%" column.', col;
    end if;
  end loop;
  total := jsonb_array_length(p_rows);
  -- rows with neither a first nor a last name can't be matched or folded: counted, like rows with no member number
  select count(*) into nameless from jsonb_array_elements(p_rows) e
  where jsonb_typeof(e) = 'object' and nullif(trim(e ->> 'First Name'), '') is null and nullif(trim(e ->> 'Last Name'), '') is null;

  update usawp.runs set status = 'superseded' where status = 'staged';
  -- People of runs that can no longer be applied go: their candidates hold names, birthdays and numbers of accounts and
  -- TeamUp people that may since have closed or been deleted. Each run's summary keeps the history line.
  delete from usawp.run_people where run_id in (select id from usawp.runs where status <> 'staged');
  insert into usawp.runs (staged_by, file_name, export_date, summary)
  values (auth.uid(), left(p_file, 200), (now() at time zone 'America/Los_Angeles')::date,
          jsonb_build_object('rows', total))
  returning id into new_run;

  with src as (
    select ord,
           nullif(trim(e ->> 'First Name'), '') as first_name,
           nullif(trim(e ->> 'Last Name'), '') as last_name,
           usawp.parse_date(e ->> 'Date of Birth') as birthday,
           nullif(regexp_replace(coalesce(e ->> 'Individual Membership Memb No.', ''), '\s', '', 'g'), '') as num,
           usawp.parse_date(e ->> 'Individual Membership Exp Date') as expires,
           nullif(trim(e ->> 'Individual Membership Status'), '') as status,
           nullif(trim(e ->> 'Individual Membership Membership Type'), '') as membership_type,
           nullif(trim(e ->> 'Gender Pronouns'), '') as pronouns,
           (case when nullif(trim(e ->> 'Date of Birth'), '') is not null
                      and usawp.parse_date(e ->> 'Date of Birth') is null then 1 else 0 end
            + case when nullif(trim(e ->> 'Individual Membership Exp Date'), '') is not null
                        and usawp.parse_date(e ->> 'Individual Membership Exp Date') is null then 1 else 0 end) as bad
    from jsonb_array_elements(p_rows) with ordinality as t(e, ord)
    where jsonb_typeof(e) = 'object'
  ), keyed as (
    -- rows fold on name and birthday; a row with no birthday is a person of its own (two such rows may be two people)
    select *, case when birthday is null then 'row ' || ord
                   else teamup.norm_name(coalesce(first_name, '') || ' ' || coalesce(last_name, '')) || '|' || birthday::text end as pkey
    from src
    where coalesce(first_name, last_name) is not null
  ), numbered as (
    -- the kept row is the one with the latest expiry (no expiry last, then the later row in the file)
    select *, row_number() over (partition by pkey order by expires desc nulls last, ord desc) as rk
    from keyed where num is not null
  ), people as (
    select n.pkey, n.first_name, n.last_name, n.birthday, n.expires, n.status, n.membership_type, n.pronouns,
           (select array_agg(x.num order by x.rk) from (
              select distinct on (num) num, rk from numbered m where m.pkey = n.pkey order by num, rk) x) as numbers,
           n.ord, (select sum(k.bad) from keyed k where k.pkey = n.pkey)::int as bad_dates
    from numbered n where n.rk = 1
  ), blank as (
    select distinct on (k.pkey) k.pkey, k.first_name, k.last_name, k.birthday, k.status, k.membership_type, k.pronouns, k.ord,
           (select sum(k2.bad) from keyed k2 where k2.pkey = k.pkey)::int as bad_dates
    from keyed k
    where k.num is null and not exists (select 1 from numbered n where n.pkey = k.pkey)
    order by k.pkey, k.ord
  ), allp as (
    select pkey, first_name, last_name, birthday, expires, status, membership_type, pronouns, numbers, ord, bad_dates,
           'none'::text as outcome from people
    union all
    select pkey, first_name, last_name, birthday, null, status, membership_type, pronouns, '{}', ord, bad_dates,
           'no_number' from blank
  )
  insert into usawp.run_people (run_id, person, numbers, first_name, last_name, birthday, status, expires,
                                membership_type, pronouns, bad_dates, outcome)
  select new_run, (row_number() over (order by ord))::int, numbers, first_name, last_name, birthday, status, expires,
         membership_type, pronouns, coalesce(bad_dates, 0), outcome
  from allp;

  update usawp.runs set summary = jsonb_build_object(
      'rows', total,
      'people', (select count(*) from usawp.run_people p where p.run_id = runs.id),
      'no_number', (select count(*) from usawp.run_people p where p.run_id = runs.id and p.outcome = 'no_number'),
      'no_name', nameless)
  where id = new_run;

  perform usawp.match(new_run);

  return public.coach_usawp_preview(new_run);
end;
$$;

--
-- Name: coach_usawp_undo(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_usawp_undo(p_answer uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'usawp', 'teamup'
    AS $$
declare a usawp.answers; nm text; actor uuid := public.current_actor();
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  delete from usawp.answers x where x.id = p_answer returning x.* into a;
  if not found then raise exception 'That answer was not found.'; end if;
  nm := coalesce((select nullif(trim(p.first_name || ' ' || p.last_name), '') from public.profiles p where p.id = a.profile_id),
                 (select c.name from teamup.customers c where c.id = a.customer_id), '');
  insert into public.activity_log (actor, actor_name, action, subject_user, subject_name, summary, details)
  values (actor, case when actor is null then '' else public.person_name(actor) end, 'usawp_undo', a.profile_id, nm,
          'Forgot a remembered USA Water Polo answer for ' || coalesce(nullif(nm, ''), 'someone'),
          jsonb_build_object('kind', case when a.profile_id is not null then 'account' else 'teamup' end,
                             'record', coalesce(a.profile_id, a.customer_id), 'answer', a.answer));
end;
$$;

--
-- Name: coach_waive_owed(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.coach_waive_owed(p_signup uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  update public.signups set paid_via = 'free', amount_cents = 0, owed_since = null
    where id = p_signup and status = 'confirmed' and owed_since is not null and paid_via is null;
  if not found then raise exception 'Nothing is owed for that spot.'; end if;
end;
$$;

--
-- Name: discount_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.discount_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    percent_off integer NOT NULL,
    starts_on date DEFAULT ((now() AT TIME ZONE 'America/Los_Angeles'::text))::date NOT NULL,
    ends_on date,
    max_uses integer,
    for_practices boolean DEFAULT false NOT NULL,
    plan_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    active boolean DEFAULT true NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    CONSTRAINT discount_codes_check CHECK (((ends_on IS NULL) OR (ends_on >= starts_on))),
    CONSTRAINT discount_codes_check1 CHECK ((for_practices OR (cardinality(plan_ids) > 0))),
    CONSTRAINT discount_codes_code_check CHECK ((code ~ '^[A-Z0-9_-]{3,30}$'::text)),
    CONSTRAINT discount_codes_max_uses_check CHECK (((max_uses IS NULL) OR (max_uses >= 1))),
    CONSTRAINT discount_codes_percent_off_check CHECK (((percent_off >= 1) AND (percent_off <= 99)))
);

--
-- Name: code_live_at(public.discount_codes, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.code_live_at(c public.discount_codes, p_at timestamp with time zone) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  select c.id is not null and c.active and c.starts_on <= (p_at at time zone 'America/Los_Angeles')::date
         and (c.ends_on is null or (p_at at time zone 'America/Los_Angeles')::date <= c.ends_on);
$$;

--
-- Name: memberships; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.memberships (
    user_id uuid NOT NULL,
    plan_id uuid,
    stripe_subscription_id text,
    status text NOT NULL,
    current_period_end timestamp with time zone,
    cancel_at_period_end boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    source text DEFAULT 'stripe'::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    granted_by uuid,
    reminded_at timestamp with time zone,
    teamup_customer uuid,
    past_due_since timestamp with time zone,
    discount_code_id uuid,
    code_ending_sub text,
    ended_notice_sub text,
    checkout_attempt_id text,
    CONSTRAINT memberships_source_check CHECK ((source = ANY (ARRAY['stripe'::text, 'once'::text, 'coach'::text, 'teamup'::text])))
);

--
-- Name: COLUMN memberships.source; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.memberships.source IS 'stripe: a Stripe subscription. once: a one-time payment. coach: given by a coach. teamup: carried over from TeamUp.';

--
-- Name: COLUMN memberships.past_due_since; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.memberships.past_due_since IS 'When Stripe first reported this subscription past due. It still covers practices for one day after that.';

--
-- Name: code_membership_action(public.memberships); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.code_membership_action(m public.memberships) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select case
    when m.stripe_subscription_id is null or m.discount_code_id is null or m.current_period_end is null
         or m.status not in ('active', 'trialing', 'past_due') then null
    when not m.cancel_at_period_end and not public.code_live_at(c, m.current_period_end) then 'end'
    when m.cancel_at_period_end and m.code_ending_sub = m.stripe_subscription_id
         and public.code_live_at(c, m.current_period_end) then 'resume'
  end
  from public.discount_codes c where c.id = m.discount_code_id;
$$;

--
-- Name: code_summary(public.discount_codes); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.code_summary(c public.discount_codes) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select jsonb_build_object('code', c.code, 'percent_off', c.percent_off, 'starts_on', c.starts_on, 'ends_on', c.ends_on,
    'for_practices', c.for_practices,
    'plans', coalesce((select jsonb_agg(pl.name order by pl.sort, pl.amount_cents) from public.plans pl where pl.id = any (c.plan_ids)), '[]'),
    'live', public.code_live_at(c, now()),
    'used_up', c.max_uses is not null and public.code_uses(c.id) >= c.max_uses,
    'ended', not c.active or (c.ends_on is not null and c.ends_on < (now() at time zone 'America/Los_Angeles')::date));
$$;

--
-- Name: code_uses(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.code_uses(p_code uuid) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select (select count(*) from public.signups s where s.discount_code_id = p_code
            and ((s.status = 'confirmed' and s.paid_via in ('stripe', 'credit_account'))
                 or (s.status = 'pending' and s.hold_expires_at > now())))::int
       + (select count(*) from public.discount_uses u where u.code_id = p_code)::int;
$$;

--
-- Name: complete_pack_purchase(uuid, text, text, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_pack_purchase(p_purchase uuid, p_intent text, p_session text, p_amount integer, p_receipt text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pp public.pack_purchases; owned text; uid uuid;
begin
  select user_id into uid from public.pack_purchases where id = p_purchase;
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'Purchase not found.'); end if;
  perform public.lock_account_credit(uid);      -- same order as start_pack_purchase: this lock, then the row
  select * into pp from public.pack_purchases where id = p_purchase for update;
  if exists (select 1 from public.rejected_pack_checkouts where payment_intent=p_intent) then
    return jsonb_build_object('ok',false,'reason','This payment was already refused.');
  end if;
  if pp.status in ('paid', 'refunded') then
    if pp.payment_intent is not distinct from p_intent then return jsonb_build_object('ok', true, 'already', true); end if;
    insert into public.rejected_pack_checkouts(purchase_id,payment_intent,session_id) values (p_purchase,p_intent,p_session) on conflict (payment_intent) do nothing;
    return jsonb_build_object('ok', false, 'reason', 'This pack was already paid.');
  end if;
  if pp.checkout_reconciled_at is not null then
    -- A late payment after release belongs in the webhook's rejected-payment refund path.
    insert into public.rejected_pack_checkouts(purchase_id,payment_intent,session_id)
      values (p_purchase,p_intent,p_session) on conflict (payment_intent) do nothing;
    return jsonb_build_object('ok', false, 'reason', 'This pack checkout was released.');
  end if;
  owned := public.pack_owned(pp.user_id, pp.bootcamp);
  if owned is not null then
    update public.pack_purchases set status = 'cancelled', hold_expires_at = null where id = pp.id and status = 'pending';
    insert into public.rejected_pack_checkouts(purchase_id,payment_intent,session_id) values (p_purchase,p_intent,p_session) on conflict (payment_intent) do nothing;
    return jsonb_build_object('ok', false, 'reason', owned);
  end if;
  if pp.status = 'cancelled' then
    -- The hold ran out (its credit went back) before the payment arrived. They paid: honour it.
    update public.pack_purchases set status = 'pending' where id = pp.id;
  end if;
  perform public.pack_true_up(pp.id, p_amount);
  update public.pack_purchases set amount_cents = coalesce(p_amount, 0), payment_intent = p_intent,
    stripe_session_id = coalesce(p_session, stripe_session_id) where id = pp.id;
  perform public.pack_paid(pp.id);
  if coalesce(p_amount, 0) > 0 then
    insert into public.payments (user_id, kind, description, amount_cents, stripe_id, payment_intent, receipt_url)
      values (pp.user_id, 'pack', public.pack_label(pp.sessions, pp.bootcamp), p_amount, p_intent, p_intent, p_receipt)
      on conflict (stripe_id) do nothing;
  end if;
  return jsonb_build_object('ok', true, 'already', false);
end;
$$;

--
-- Name: complete_tournament_payment(uuid, text, text, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_tournament_payment(p_payment uuid, p_intent text, p_session text, p_amount integer, p_receipt text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  t public.tournaments;
  tp public.tournament_payments;
  paid_already boolean;
  good boolean;
begin
  select * into tp from public.tournament_payments where id = p_payment;
  if not found then raise exception 'Tournament payment % not found.', p_payment; end if;
  select * into t from public.tournaments where id = tp.tournament_id for update;
  if exists (select 1 from public.tournament_payments x where x.payment_intent = p_intent) then
    select * into tp from public.tournament_payments x where x.payment_intent = p_intent;
    return jsonb_build_object('payment', tp.id, 'refund', tp.status = 'refund', 'already', true);
  end if;
  select * into tp from public.tournament_payments where id = p_payment for update;
  paid_already := exists (select 1 from public.tournament_payments x
    where x.tournament_id = tp.tournament_id and x.user_id = tp.user_id and x.status in ('paid', 'dropped'));
  good := not paid_already and exists (select 1 from public.tournament_players p
    where p.tournament_id = tp.tournament_id and p.user_id = tp.user_id and p.status = 'spot');
  if tp.payment_intent is not null or tp.method = 'coach' then
    -- This payment already has its money: keep the second one on its own row.
    insert into public.tournament_payments (tournament_id, user_id, role, status, amount_cents)
    values (tp.tournament_id, tp.user_id, tp.role, 'closed', p_amount) returning * into tp;
  end if;
  update public.tournament_payments x set
    status = case when good then 'paid' else 'refund' end,
    amount_cents = p_amount, payment_intent = p_intent, stripe_session_id = p_session, checkout_open = false,
    paid_at = clock_timestamp(), refund_owed_at = case when not good then clock_timestamp() end
  where x.id = tp.id;
  if good then
    update public.tournament_payments x set status = 'closed'
    where x.tournament_id = tp.tournament_id and x.user_id = tp.user_id and x.status = 'open';
  end if;
  insert into public.payments
    (user_id, kind, description, amount_cents, stripe_id, payment_intent, receipt_url, checkout_session_id)
  values (tp.user_id, 'tournament', 'Tournament: ' || t.name || case when good then '' else ' (refunded)' end,
    p_amount, p_intent, p_intent, p_receipt, p_session)
  on conflict (stripe_id) do nothing;
  if not good then
    perform public.tell_tournament_refund(tp.id,
      case when paid_already then 'you had already paid' else 'you no longer have a spot' end);
  end if;
  return jsonb_build_object('payment', tp.id, 'refund', not good, 'already', false);
end;
$$;

--
-- Name: confirm_my_profile(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.confirm_my_profile(p jsonb) RETURNS public.profiles
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare me public.profiles; missing text[];
  function_fields constant text[] := array['first_name', 'last_name', 'phone', 'birthday', 'gender', 'pronouns',
    'address_line1', 'address_line2', 'city', 'region', 'postcode', 'country', 'emergency_name',
      'emergency_relationship',
    'emergency_phone', 'marketing_preference', 'usaw_number', 'usaw_expires', 'medical_notes', 'allergies',
      'legal_name'];
  k text;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if char_length(btrim(p ->> 'legal_name')) > 120 then
    raise exception 'Legal name must be 120 characters or fewer.';
  end if;
  for k in select jsonb_object_keys(coalesce(p, '{}'::jsonb)) loop
    if not (k = any (function_fields)) then raise exception 'Unknown profile field: %', k; end if;
  end loop;
  update public.profiles set
    legal_name = case when p ? 'legal_name' then nullif(btrim(p ->> 'legal_name'), '') else legal_name end,
    first_name = case when p ? 'first_name' then trim(coalesce(p ->> 'first_name', '')) else first_name end,
    last_name = case when p ? 'last_name' then trim(coalesce(p ->> 'last_name', '')) else last_name end,
    phone = case when p ? 'phone' then nullif(trim(p ->> 'phone'), '') else phone end,
    birthday = case when p ? 'birthday' then nullif(p ->> 'birthday', '')::date else birthday end,
    gender = case when p ? 'gender' then nullif(trim(p ->> 'gender'), '') else gender end,
    pronouns = case when p ? 'pronouns' then nullif(trim(p ->> 'pronouns'), '') else pronouns end,
    address_line1 = case when p ? 'address_line1' then nullif(trim(p ->> 'address_line1'), '') else address_line1 end,
    address_line2 = case when p ? 'address_line2' then nullif(trim(p ->> 'address_line2'), '') else address_line2 end,
    city = case when p ? 'city' then nullif(trim(p ->> 'city'), '') else city end,
    region = case when p ? 'region' then nullif(trim(p ->> 'region'), '') else region end,
    postcode = case when p ? 'postcode' then nullif(trim(p ->> 'postcode'), '') else postcode end,
    country = case when p ? 'country' then nullif(trim(p ->> 'country'), '') else country end,
    emergency_name = case when p ? 'emergency_name' then nullif(trim(p ->> 'emergency_name'), '') else emergency_name
      end,
    emergency_relationship = case when p ? 'emergency_relationship' then nullif(trim(p ->> 'emergency_relationship'),
      '') else emergency_relationship end,
    emergency_phone = case when p ? 'emergency_phone' then nullif(trim(p ->> 'emergency_phone'), '') else
      emergency_phone end,
    marketing_preference = case when p ? 'marketing_preference' then nullif(trim(p ->> 'marketing_preference'), '') else
      marketing_preference end,
    usaw_number = case when p ? 'usaw_number' then nullif(regexp_replace(coalesce(p ->> 'usaw_number', ''), '\s', '',
      'g'), '') else usaw_number end,
    usaw_expires = case when p ? 'usaw_expires' then nullif(p ->> 'usaw_expires', '')::date else usaw_expires end,
    medical_notes = case when p ? 'medical_notes' then nullif(trim(p ->> 'medical_notes'), '') else medical_notes end,
    allergies = case when p ? 'allergies' then nullif(trim(p ->> 'allergies'), '') else allergies end
  where id = auth.uid() and closed_at is null returning * into me;
  if not found then raise exception 'Account unavailable.'; end if;
  missing := public.profile_missing(me.id);
  if cardinality(missing) > 0 then raise exception 'Please fill in: %.', array_to_string(missing, ', '); end if;
  update public.profiles set profile_confirmed_at = now() where id = me.id returning * into me;
  return me;
end;
$$;

--
-- Name: confirm_paid(uuid, text, text, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.confirm_paid(p_signup uuid, p_intent text, p_session text, p_amount integer, p_receipt text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups; pr public.practices; cap int; desc_text text; reason text;
begin
  -- The practice first, then the signup: the same order as signing up, so the two never wait on each other.
  perform 1 from public.practices where id = (select practice_id from public.signups where id = p_signup) for update;
  select * into s from public.signups where id = p_signup for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'missing'); end if;

  -- Seen this payment before: report what happened then and change nothing.
  if s.stripe_payment_intent = p_intent then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  if exists (select 1 from public.payments where stripe_id = p_intent) then
    return jsonb_build_object('ok', false, 'already', true, 'reason', 'refused');
  end if;

  select * into pr from public.practices where id = s.practice_id for update;
  desc_text := 'Practice ' || to_char(pr.starts_at at time zone 'America/Los_Angeles', 'Dy Mon DD') || ' at ' || pr.title;

  if s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null then
    perform public.true_up_credit(s.id, p_amount);
    update public.signups set paid_via = 'stripe', amount_cents = p_amount, stripe_payment_intent = p_intent,
        stripe_session_id = coalesce(p_session, stripe_session_id), owed_since = null
      where id = s.id;
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, receipt_url)
      values (s.user_id, s.id, 'drop_in', desc_text, p_amount, p_intent, p_receipt)
      on conflict (stripe_id) do nothing;
    return jsonb_build_object('ok', true, 'owed', true);
  end if;

  if s.status = 'confirmed' then
    reason := 'duplicate';                                   -- already paid for, covered or marked paid
  elsif pr.cancelled or public.booking_closes_at(pr.id) <= now() then   -- 028: was the end; late bookings pay after it
    reason := 'closed';
  elsif s.status = 'cancelled' and s.cancel_reason is distinct from 'expired' then
    reason := 'cancelled';                                   -- withdrawn or cancelled: an old Checkout doesn't undo that
  elsif exists (select 1 from public.signups o where o.practice_id = s.practice_id and o.user_id = s.user_id and o.id <> s.id
                and o.status in ('pending', 'confirmed', 'waitlist')) then
    reason := 'rebooked';                                    -- the hold lapsed and they have booked again since
  elsif not (s.status = 'pending' and s.hold_expires_at > now()) then
    -- Hold expired or waitlisted: the payment only counts if a spot is still free.
    cap := case s.role when 'goalie' then pr.goalie_cap else pr.field_cap end;
    if public.spots_taken(s.practice_id, s.role) >= cap then reason := 'full'; end if;
  end if;

  if reason is not null then
    -- Keep a record so the player's history shows the charge next to its refund.
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, receipt_url)
      values (s.user_id, s.id, 'drop_in', desc_text || ' (spot not available, refunded)', p_amount, p_intent, p_receipt)
      on conflict (stripe_id) do nothing;
    return jsonb_build_object('ok', false, 'reason', reason);
  end if;

  perform public.true_up_credit(s.id, p_amount);
  update public.signups set status = 'confirmed', paid_via = 'stripe', amount_cents = p_amount,
    stripe_payment_intent = p_intent, stripe_session_id = p_session, hold_expires_at = null,
    cancelled_at = null, late_cancel = false,
    cancel_reason = case when cancel_reason = 'expired' then null else cancel_reason end
    where id = s.id;
  insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, receipt_url)
    values (s.user_id, s.id, 'drop_in', desc_text, p_amount, p_intent, p_receipt)
    on conflict (stripe_id) do nothing;
  return jsonb_build_object('ok', true);
end;
$$;

--
-- Name: counting_minutes(timestamp with time zone, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.counting_minutes(p_from timestamp with time zone, p_to timestamp with time zone) RETURNS numeric
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  tz constant text := 'America/Los_Angeles';
  qs time; qe time; loc timestamp; stop timestamp; total interval := interval '0'; edge timestamp; n int := 0;
begin
  if p_to = p_from then return 0; end if;
  if p_to < p_from then return -public.counting_minutes(p_to, p_from); end if;
  select quiet_start, quiet_end into qs, qe from public.settings;
  if qs is null or qe is null or qs = qe then return extract(epoch from p_to - p_from) / 60; end if;
  loc := p_from at time zone tz;
  stop := p_to at time zone tz;
  while loc < stop loop
    n := n + 1;
    if n > 10000 then raise exception 'counting_minutes: too many steps'; end if;
    if public.in_quiet(loc, qs, qe) then
      edge := loc::date + qe; if edge <= loc then edge := edge + interval '1 day'; end if;
      loc := least(edge, stop);
    else
      edge := loc::date + qs; if edge <= loc then edge := edge + interval '1 day'; end if;
      total := total + (least(edge, stop) - loc);
      loc := least(edge, stop);
    end if;
  end loop;
  return extract(epoch from total) / 60;
end;
$$;

--
-- Name: credit_for(uuid, text, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.credit_for(p_user uuid, p_kind text, p_start timestamp with time zone) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select c.id from public.credits c
  where c.user_id = p_user and p_kind = any (c.kinds)
    and (c.expires_on is null or c.expires_on >= (p_start at time zone 'America/Los_Angeles')::date)
    and public.credits_left(c.id) > 0
    and not exists (select 1 from public.pack_purchases p
                    where p.credit_id = c.id and p.status = 'paid' and p.refund_planned_at is not null)
  order by c.expires_on nulls last, c.created_at, c.id
  limit 1;
$$;

--
-- Name: credit_toward(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.credit_toward(p_user uuid, p_practice uuid) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select case when p.price ->> 'via' = 'stripe' then least(public.account_balance(p_user), (p.price ->> 'amount')::int) else 0 end
  from (select public.pricing_for(p_user, p_practice) as price) p;
$$;

--
-- Name: credits_left(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.credits_left(p_credit uuid) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select c.granted - (select count(*)::int from public.signups s
                      where s.credit_id = c.id
                        and (s.status in ('pending', 'confirmed')
                             or (s.status = 'cancelled' and coalesce(s.refund_pct, case when s.late_cancel then 0 end) = 0)))
  from public.credits c where c.id = p_credit;
$$;

--
-- Name: current_actor(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.current_actor() RETURNS uuid
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  select coalesce(nullif(current_setting('app.actor', true), '')::uuid, auth.uid());
$$;

--
-- Name: database_bytes(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.database_bytes() RETURNS bigint
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select sum(pg_database_size(oid))::bigint from pg_database
$$;

--
-- Name: describe_changes(jsonb, jsonb, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.describe_changes(o jsonb, n jsonb, labels jsonb) RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  select string_agg((l.value #>> '{}') || case
      when l.key in ('note', 'body', 'statements', 'address', 'default_address', 'url', 'opens_by_tier', 'eligible_tiers',
                     'plan_ids', 'covers', 'description')
        then ' changed'
      else ' ' || public.describe_value(l.key, o -> l.key) || ' → ' || public.describe_value(l.key, n -> l.key) end,
    '; ' order by l.key)
  from jsonb_each(labels) l
  where (o -> l.key) is distinct from (n -> l.key);
$$;

--
-- Name: describe_value(text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.describe_value(k text, v jsonb) RETURNS text
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public'
    AS $$
begin
  if v is null or v = 'null'::jsonb then return 'none'; end if;
  if k like '%\_cents' then return public.fmt_money((v #>> '{}')::int); end if;
  if k in ('starts_at', 'ends_at', 'opens_at', 'cancel_by', 'full_refund_by') then return public.fmt_when((v #>> '{}')::timestamptz); end if;
  if jsonb_typeof(v) = 'boolean' then return case when v = 'true'::jsonb then 'yes' else 'no' end; end if;
  if k like '%pct' or k = 'percent_off' then return (v #>> '{}') || '%'; end if;
  return left(v #>> '{}', 60);
end;
$$;

--
-- Name: discount_subscription_actions(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.discount_subscription_actions() RETURNS TABLE(sub text, action text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare r record;
begin
  for r in select m.user_id, m.stripe_subscription_id as s, public.code_membership_action(m) as act
           from public.memberships m where m.discount_code_id is not null
  loop
    continue when r.act is null;
    if r.act = 'end' then update public.memberships set code_ending_sub = r.s where user_id = r.user_id; end if;
    sub := r.s; action := r.act;
    return next;
  end loop;
end;
$$;

--
-- Name: discounted(integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.discounted(p_amount integer, p_percent integer) RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select greatest(least(p_amount, 50), round(p_amount * (100 - p_percent) / 100.0)::int);
$$;

--
-- Name: email_batch(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.email_batch(p_limit integer DEFAULT 20) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare out jsonb; room int;
begin
  perform public.email_give_up_old();
  room := least(greatest(coalesce(p_limit, 20), 1), 50, public.email_room());
  if room = 0 then return '[]'::jsonb; end if;
  with picked as (
    select id from public.email_outbox
    where sent_at is null and attempts < 5 and (taken_at is null or taken_at < now() - interval '2 minutes')
    order by (kind = 'pool_closure') desc, id limit room
    for update skip locked
  ), taken as (
    update public.email_outbox o set attempts = o.attempts + 1, taken_at = now() from picked where o.id = picked.id
    returning o.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'to_email', t.to_email, 'subject', t.subject, 'body', t.body)
                            order by (t.kind = 'pool_closure') desc, t.id), '[]'::jsonb)
    into out from taken t;
  return out;
end;
$$;

--
-- Name: email_done(bigint, boolean, text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.email_done(p_id bigint, p_ok boolean, p_error text, p_permanent boolean DEFAULT false) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  update public.email_outbox
    set sent_at = case when p_ok then now() end,
        last_error = case when p_ok then null else left(coalesce(p_error, 'Not sent.'), 500) end,
        attempts = case when not p_ok and p_permanent then greatest(attempts, 5) else attempts end,
        taken_at = null
    where id = p_id and sent_at is null;
end;
$$;

--
-- Name: email_give_up_old(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.email_give_up_old() RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  update public.email_outbox set attempts = greatest(attempts, 5), last_error = 'Too old to send.', taken_at = null
  where sent_at is null and attempts < 5 and created_at < now() - interval '2 days';
$$;

--
-- Name: email_room(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.email_room() RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select greatest(400 - (select count(*)::int from public.email_outbox where sent_at > now() - interval '24 hours'), 0);
$$;

--
-- Name: email_to_push(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.email_to_push() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.user_id is not null then
    -- The first line that says something: past a greeting such as "Hi Alex,".
    perform public.queue_push(new.user_id, new.kind, new.subject,
      split_part(regexp_replace(new.body, '^\s*Hi [^\n]*,\s*', ''), E'\n', 1),
      case when new.kind in ('promoted', 'owed') then '/#practices'
           when new.kind = 'tournament' then '/#tournaments' else '/#account' end);
  end if;
  return null;
end;
$$;

--
-- Name: expire_holds(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.expire_holds() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if public.bookings_paused_message() is not null then return 0; end if;
  return public.expire_holds_before_pause();
end;
$$;

--
-- Name: expire_holds_before_pause(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.expire_holds_before_pause() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare n int; k int; expired record;
begin
  n := public.expire_holds_signups();
  for expired in
    select id, user_id from public.pack_purchases
    where status = 'pending' and hold_expires_at <= now()
    order by user_id, id
  loop
    perform public.lock_account_credit(expired.user_id);
    update public.pack_purchases p
      set status = 'cancelled', hold_expires_at = null
      where p.id = expired.id and p.status = 'pending' and p.hold_expires_at <= now()
        and p.stripe_session_id is null
        and not exists (
          select 1 from public.booking_checkout_reservations r
          where r.kind = 'pack' and r.booking_id = p.id
        );
    get diagnostics k = row_count;
    n := n + k;
  end loop;
  return n;
end;
$$;

--
-- Name: expire_holds_signups(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.expire_holds_signups() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare n int := 0; p uuid;
begin
  -- Lock the practices first, in id order, so this never waits on a signup that is waiting on it.
  perform 1 from public.practices
    where id in (select practice_id from public.signups where status = 'pending' and hold_expires_at <= now())
    order by id for update;
  for p in
    with gone as (
      update public.signups set status = 'cancelled', cancelled_at = now(), hold_expires_at = null, cancel_reason = 'expired'
      where status = 'pending' and hold_expires_at <= now() returning practice_id
    ) select distinct practice_id from gone
  loop
    perform public.promote_waitlist(p);
    n := n + 1;
  end loop;
  return n;
end;
$$;

--
-- Name: feature_defaults(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.feature_defaults() RETURNS jsonb
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select '{"tiers": false}'::jsonb
$$;

--
-- Name: feature_enabled(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.feature_enabled(p_key text) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare fallback jsonb := public.feature_defaults() -> p_key;
begin
  if fallback is null then raise exception 'Unknown feature: %', coalesce(p_key, 'none'); end if;
  return coalesce((select st.features -> p_key from public.settings st where st.id = 1), fallback)::boolean;
end;
$$;

--
-- Name: fill_tournament(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fill_tournament(p_tournament uuid, p_skip_notice uuid DEFAULT NULL::uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  t public.tournaments;
  position_role text;
  free integer;
  next_player uuid;
begin
  select * into t from public.tournaments where id = p_tournament;
  if t.field_cap is null or t.starts_on <= public.pacific_today() then return; end if;
  foreach position_role in array array['field', 'goalie'] loop
    select case position_role when 'field' then t.field_cap else t.goalie_cap end - count(*) into free
    from public.tournament_players p
    where p.tournament_id = p_tournament and p.role = position_role and p.status = 'spot';
    for next_player in
      select p.user_id from public.tournament_players p
      where p.tournament_id = p_tournament and p.role = position_role and p.status = 'waitlist'
        and coalesce((public.tier_of(p.user_id, now())).can_sign_up, true)
      order by p.said_in_at, p.user_id limit greatest(free, 0)
    loop
      update public.tournament_players p set status = 'spot'
      where p.tournament_id = p_tournament and p.user_id = next_player;
      if next_player is distinct from p_skip_notice then
        perform public.tell_tournament_spot(p_tournament, next_player);
      end if;
    end loop;
  end loop;
end;
$$;

--
-- Name: FUNCTION fill_tournament(p_tournament uuid, p_skip_notice uuid); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.fill_tournament(p_tournament uuid, p_skip_notice uuid) IS 'Moves waitlisted players into free spots, oldest In first, and emails them. p_skip_notice sees it on screen.';

--
-- Name: finish_coach_charge(uuid, text, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.finish_coach_charge(p_attempt uuid, p_intent text, p_amount integer, p_receipt text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare a public.coach_charge_attempts; result jsonb;
begin
  -- Match confirm_paid and account closure: practice before the attempt and signup.
  perform 1 from public.practices where id = (
    select s.practice_id from public.signups s join public.coach_charge_attempts attempt_row on attempt_row.signup_id = s.id
    where attempt_row.id = p_attempt
  ) for update;
  select * into a from public.coach_charge_attempts where id = p_attempt for update;
  if not found or a.state = 'failed' then raise exception 'Charge attempt is not active.'; end if;
  result := public.confirm_paid(a.signup_id, p_intent, null, p_amount, p_receipt);
  if (result->>'ok')::boolean and a.state = 'pending' then
    perform public.log_owed_charge(a.signup_id, a.actor, p_amount, a.card);
    update public.coach_charge_attempts set state = 'completed' where id = a.id;
  end if;
  return result;
end;
$$;

--
-- Name: finish_expired_pack_checkout(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.finish_expired_pack_checkout(p_purchase uuid, p_reservation uuid, p_session text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare uid uuid; pp public.pack_purchases; r public.booking_checkout_reservations;
begin
  select user_id into uid from public.pack_purchases where id = p_purchase;
  if uid is null then return false; end if;
  perform public.lock_account_credit(uid);

  select * into r from public.booking_checkout_reservations
    where kind = 'pack' and booking_id = p_purchase for update;
  select * into pp from public.pack_purchases where id = p_purchase for update;
  if pp.id is null or pp.user_id is distinct from uid or pp.status not in ('pending', 'cancelled')
     or (pp.status = 'pending' and (pp.hold_expires_at is null or pp.hold_expires_at > now())) then
    return false;
  end if;
  if r.id is not null then
    if p_reservation is distinct from r.id
       or (r.session_id is not null and p_session is distinct from r.session_id)
       or (p_session is null and (r.session_id is not null or pp.stripe_session_id is not null)) then
      return false;
    end if;
    delete from public.booking_checkout_reservations where kind = 'pack' and booking_id = p_purchase and id = r.id;
  elsif p_reservation is not null or p_session is distinct from pp.stripe_session_id then
    return false;
  end if;

  if pp.status = 'pending' then
    update public.pack_purchases
      set status = 'cancelled', hold_expires_at = null,
          stripe_session_id = coalesce(stripe_session_id, p_session), checkout_reconciled_at = clock_timestamp()
      where id = p_purchase;
  else
    update public.pack_purchases
      set stripe_session_id = coalesce(stripe_session_id, p_session), checkout_reconciled_at = clock_timestamp()
      where id = p_purchase;
  end if;
  return true;
end;
$$;

--
-- Name: finish_membership_checkout_attempt(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.finish_membership_checkout_attempt(p_session text, p_status text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare a public.membership_checkout_attempts; plan_name text; ends timestamptz; url text;
begin
  if p_status not in ('confirmed', 'refunded', 'failed') then raise exception 'Unknown membership Checkout status.'; end if;
  update public.membership_checkout_attempts set status = p_status, updated_at = now(),
      bank_failed_at = case when p_status = 'failed' then now() else bank_failed_at end
    where session_id = p_session and (status = 'processing' or (status = 'failed' and p_status = 'confirmed'))
    returning * into a;
  -- Stripe sending the failure again finds the attempt already failed: no second email.
  if not found or p_status <> 'failed' then return; end if;
  select pl.name into plan_name from public.plans pl where pl.id = a.plan_id;
  select m.current_period_end into ends from public.memberships m
    where m.user_id = a.user_id and m.status in ('active', 'trialing') and m.current_period_end > now();
  select site_url into url from public.settings;
  perform public.queue_email(a.user_id, 'payment_failed', 'Your SF Tsunami membership payment did not go through',
    'Your bank did not accept the payment for your ' || coalesce(plan_name, '') || ' membership, so that membership has '
    || 'not started. '
    || coalesce('Your current membership still covers practices until '
                || to_char(ends at time zone 'America/Los_Angeles', 'FMMon FMDD, YYYY') || '. ', '')
    || 'To buy it again with a card or another bank account, open your Account page: ' || coalesce(url, '') || '/#account.');
end;
$$;

--
-- Name: finish_recurring_checkout(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.finish_recurring_checkout(p_user uuid, p_attempt uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  -- An active subscription can arrive before Checkout creation stores the session ID.
  perform public.lock_member(p_user);
  if exists (
    select 1 from public.recurring_checkouts r join public.memberships m on m.user_id = r.user_id
    where r.id = p_attempt and r.user_id = p_user and r.stripe_session_id is null
      and m.checkout_attempt_id = p_attempt::text and m.stripe_subscription_id is not null
      and m.status in ('active','trialing')
  ) then return; end if;
  update public.membership_checkout_attempts set status = 'failed', updated_at = now()
    where user_id = p_user and attempt_id = p_attempt and status = 'processing' and refund_id is null;
  delete from public.recurring_checkouts where user_id = p_user and id = p_attempt;
end;
$$;

--
-- Name: fmt_money(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fmt_money(p_cents integer) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $_$
  select case when p_cents is null then 'none'
              when p_cents % 100 = 0 then '$' || (p_cents / 100)::text
              else '$' || to_char(p_cents / 100.0, 'FM999990.00') end;
$_$;

--
-- Name: fmt_when(timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fmt_when(p timestamp with time zone) RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  select case when p is null then 'none'
              else to_char(p at time zone 'America/Los_Angeles', 'Dy Mon FMDD, FMHH12:MI AM') end;
$$;

--
-- Name: forget_closed_027(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.forget_closed_027() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  new.allergies := null;
  delete from public.staff_notes where user_id = new.id;
  return new;
end;
$$;

--
-- Name: forget_closed_030(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.forget_closed_030() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  update public.membership_pauses set note = null where user_id = new.id;
  return null;
end;
$$;

--
-- Name: forget_closed_033(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.forget_closed_033() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  delete from public.push_subscriptions where user_id = new.id;
  delete from public.push_outbox where user_id = new.id;
  return null;
end;
$$;

--
-- Name: forget_closed_booking_checkouts(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.forget_closed_booking_checkouts() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  delete from public.booking_checkout_reservations where user_id=new.id;
  return new;
end;
$$;

--
-- Name: forget_closed_cap_numbers(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.forget_closed_cap_numbers() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  new.cap_numbers := null;
  new.cap_numbers_added := null;
  return new;
end;
$$;

--
-- Name: forget_closed_recurring_checkout(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.forget_closed_recurring_checkout() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  delete from public.recurring_checkouts where user_id = new.id;
  return new;
end;
$$;

--
-- Name: forget_closed_skills(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.forget_closed_skills() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  delete from public.player_skill_status where user_id = new.id;
  delete from public.player_skill_notes where player_id = new.id;
  update public.player_skill_notes set author_id = null where author_id = new.id;
  return new;
end;
$$;

--
-- Name: forget_closed_tournament_answers(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.forget_closed_tournament_answers() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  delete from public.tournament_players where user_id = new.id and answer <> 'in';
  return new;
end;
$$;

--
-- Name: guard_bookings_pause(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_bookings_pause() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin
  if (new.bookings_paused_at, new.bookings_paused_note, new.bookings_paused_by)
       is distinct from (old.bookings_paused_at, old.bookings_paused_note, old.bookings_paused_by)
     and coalesce(current_setting('tsunami.pause_switch', true), '') <> 'on' then
    raise exception 'Use the pause switch in Coach tools, Setup, to pause or resume bookings.';
  end if;
  return new;
end;
$$;

--
-- Name: guard_features(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_features() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if coalesce(current_setting('tsunami.feature_switch', true), '') <> 'on' then
    raise exception 'Use Features in Coach tools, Setup, to turn a feature on or off.';
  end if;
  return new;
end;
$$;

--
-- Name: guard_pack_credit(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_pack_credit() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.credit_id is null or new.status not in ('pending', 'confirmed') then return new; end if;
  if tg_op = 'UPDATE' and old.credit_id = new.credit_id and old.status in ('pending', 'confirmed') then
    return new;
  end if;

  perform 1 from public.credits where id = new.credit_id and source = 'pack' for no key update;
  if found and (
    exists (select 1 from public.pack_purchases
            where credit_id = new.credit_id and status = 'paid' and refund_planned_at is not null)
    or coalesce(public.credits_left(new.credit_id), 0) <= 0
  ) then
    raise exception 'These bootcamp credits are no longer available. Please try booking again.';
  end if;
  return new;
end;
$$;

--
-- Name: handle_new_user(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  fullname text := coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '');
  fn text := coalesce(new.raw_user_meta_data ->> 'first_name', nullif(split_part(fullname, ' ', 1), ''), '');
  ln text := coalesce(new.raw_user_meta_data ->> 'last_name',
                      nullif(trim(substr(fullname, length(split_part(fullname, ' ', 1)) + 1)), ''), '');
begin
  insert into public.profiles (id, email, first_name, last_name)
  values (new.id, coalesce(new.email, ''), fn, ln)
  on conflict (id) do nothing;
  return new;
end;
$$;

--
-- Name: history_for(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.history_for(p_user uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
  with app as (
    select jsonb_build_object('source', 'app', 'starts_at', pr.starts_at,
      'what', case pr.kind when 'event' then coalesce(nullif(pr.name, ''), 'Event')
                           when 'bootcamp' then coalesce(nullif(pr.name, ''), 'Bootcamp')
                           when 'olympic_club' then 'Olympic Club'
                           else 'Practice' end,
      'venue', pr.title, 'role', s.role,
      'status', case
        when s.status = 'cancelled' and s.cancel_reason = 'practice_cancelled' then 'session cancelled'
        when pr.cancelled and s.status <> 'cancelled' then 'session cancelled'
        when s.status = 'cancelled' and s.cancel_reason = 'withdrew' then 'left the waitlist'
        when s.status = 'cancelled' and s.late_cancel then 'late cancel'
        when s.status = 'cancelled' then 'cancelled'
        when s.status = 'waitlist' then case when pr.starts_at > now() then 'waitlist' else 'waitlist, did not get in' end
        when s.status = 'pending' then 'awaiting payment'
        when s.no_show then 'no-show'
        when pr.starts_at <= now() then 'came'
        else 'booked' end,
      'paid_with', s.paid_via, 'amount_cents', s.amount_cents,
      'refund_status', case when s.status = 'cancelled' then s.refund_status end) as x, pr.starts_at as at
    from public.signups s join public.practices pr on pr.id = s.practice_id
    where s.user_id = p_user and coalesce(s.cancel_reason, '') <> 'expired'
  ), app_pay as (
    select jsonb_build_object('source', 'app', 'at', p.created_at, 'description', p.description, 'kind', p.kind,
      'amount_cents', p.amount_cents, 'refunded_cents', 0, 'status', 'paid', 'receipt_url', p.receipt_url) as x, p.created_at as at
    from public.payments p where p.user_id = p_user
  ), tu as (
    select teamup.history_parts(coalesce((select array_agg(c.email) from teamup.customers c
                                          where c.linked_user = p_user and c.email is not null), '{}'), p_user) as j
  ), merged as (
    select
      (select coalesce(jsonb_agg(x order by (x ->> 'starts_at')::timestamptz desc), '[]'::jsonb)
       from (select x from app union all select x from tu, jsonb_array_elements(tu.j -> 'sessions') x) s) as sessions,
      (select coalesce(jsonb_agg(x order by (x ->> 'at')::timestamptz desc nulls last), '[]'::jsonb)
       from (select x from app_pay union all select x from tu, jsonb_array_elements(tu.j -> 'payments') x) p) as payments,
      (select j -> 'teamup_memberships' from tu) as memberships
  )
  select jsonb_build_object('sessions', sessions, 'payments', payments, 'teamup_memberships', memberships,
                            'totals', public.history_totals(sessions, payments))
  from merged;
$$;

--
-- Name: history_totals(jsonb, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.history_totals(p_sessions jsonb, p_payments jsonb) RETURNS jsonb
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select (select jsonb_build_object(
      'came', count(*) filter (where x ->> 'status' = 'came'),
      'booked', count(*) filter (where x ->> 'status' = 'booked'),
      'cancelled', count(*) filter (where x ->> 'status' in ('cancelled', 'late cancel')),
      'late_cancels', count(*) filter (where x ->> 'status' = 'late cancel'),
      'no_shows', count(*) filter (where x ->> 'status' = 'no-show'),
      'first_came', min((x ->> 'starts_at')::timestamptz) filter (where x ->> 'status' = 'came'),
      'last_came', max((x ->> 'starts_at')::timestamptz) filter (where x ->> 'status' = 'came'),
      'from_teamup', count(*) filter (where x ->> 'source' = 'teamup'))
    from jsonb_array_elements(p_sessions) x)
  || (select jsonb_build_object(
      'paid_cents', coalesce(sum((y ->> 'amount_cents')::int) filter (where y ->> 'kind' <> 'refund' and y ->> 'status' = 'paid'), 0),
      'refunded_cents', coalesce(sum(-(y ->> 'amount_cents')::int) filter (where y ->> 'kind' = 'refund'), 0)
                        + coalesce(sum((y ->> 'refunded_cents')::int), 0))
    from jsonb_array_elements(p_payments) y);
$$;

--
-- Name: in_quiet(timestamp without time zone, time without time zone, time without time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.in_quiet(p_local timestamp without time zone, p_qs time without time zone, p_qe time without time zone) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select case when p_qs is null or p_qe is null or p_qs = p_qe then false
              when p_qs > p_qe then p_local::time >= p_qs or p_local::time < p_qe
              else p_local::time >= p_qs and p_local::time < p_qe end;
$$;

--
-- Name: is_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_admin() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2'
     and exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'admin');
$$;

--
-- Name: is_coach(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_coach() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select public.is_admin();
$$;

--
-- Name: is_staff(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_staff() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2'
     and exists (select 1 from public.profiles where id = (select auth.uid()) and role in ('admin', 'coach'));
$$;

--
-- Name: is_under_18(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_under_18(p_user uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce((select public.under_18(birthday) from public.profiles where id = p_user), false)
$$;

--
-- Name: join_problem(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.join_problem(p_user uuid, p_practice uuid) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pr public.practices; t public.tiers; coach boolean; invited boolean; missing text; names text; owed text;
begin
  select * into pr from public.practices where id = p_practice;
  t := public.tier_of(p_user, pr.starts_at);
  if t.id is not null and not t.can_sign_up then return 'Your account cannot sign up right now. Talk to a coach.'; end if;
  coach := exists (select 1 from public.profiles where id = p_user and role = 'admin');
  invited := exists (select 1 from public.invites where practice_id = p_practice and user_id = p_user);
  if not coach and not invited then
    if pr.eligibility = 'invite' then return 'This is invite only.'; end if;
    if pr.eligibility = 'tiers' and (t.id is null or not (t.id = any (pr.eligible_tiers))) then
      select string_agg(name, ', ' order by sort) into names from public.tiers where id = any (pr.eligible_tiers);
      return 'This is open to ' || coalesce(names, 'invited players') || ' only.';
    end if;
    if now() < public.opens_for(p_user, p_practice) then return 'Signups have not opened yet.'; end if;
  end if;
  owed := public.owed_problem(p_user);   -- Keep the block from 022 for unpaid sessions.
  if owed is not null then return owed; end if;
  missing := public.missing_agreement(p_user);
  if missing = 'code_of_conduct' then return 'Accept the code of conduct on your Account page first.'; end if;
  if missing = 'usa_water_polo' then return 'Accept the USA Water Polo agreement on your Account page first.'; end if;
  return public.profile_problem(p_user);
end;
$$;

--
-- Name: link_checkout_invoice(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.link_checkout_invoice(p_invoice text, p_subscription text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  update public.payments set checkout_subscription_id=p_subscription
    where stripe_id=p_invoice and kind='membership';
$$;

--
-- Name: link_subscription_checkout(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.link_subscription_checkout(p_user uuid, p_attempt uuid, p_sub text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform public.lock_member(p_user);
  if exists (select 1 from public.recurring_checkouts where user_id = p_user and id = p_attempt) then
    update public.memberships set checkout_attempt_id = p_attempt::text
      where user_id = p_user and stripe_subscription_id = p_sub and status in ('active', 'trialing');
    if not found then return; end if;
    insert into public.membership_checkout_attempts(session_id, user_id, plan_id, attempt_id, status)
      select stripe_session_id, user_id, plan_id, id, 'confirmed' from public.recurring_checkouts
      where user_id = p_user and id = p_attempt and stripe_session_id is not null
      on conflict (session_id) do update set attempt_id = excluded.attempt_id;
    update public.membership_checkout_attempts set status = 'confirmed', subscription_id = p_sub, updated_at = now()
      where user_id = p_user and attempt_id = p_attempt;
  end if;
end;
$$;

--
-- Name: lock_account_credit(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.lock_account_credit(p_user uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  perform pg_advisory_xact_lock(hashtextextended('account_credit:' || p_user::text, 0));
end;
$$;

--
-- Name: lock_member(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.lock_member(p_user uuid) RETURNS void
    LANGUAGE sql
    SET search_path TO 'public'
    AS $$
  select pg_advisory_xact_lock(hashtextextended('tsunami.member:' || p_user::text, 0));
$$;

--
-- Name: lock_membership_bucket(uuid, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.lock_membership_bucket(p_user uuid, p_start timestamp with time zone) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  perform pg_advisory_xact_lock(hashtextextended(
    p_user::text || ':' || to_char(p_start at time zone 'America/Los_Angeles', 'YYYY-MM'), 0
  ));
end;
$$;

--
-- Name: lock_recurring_checkout(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.lock_recurring_checkout(p_user uuid) RETURNS void
    LANGUAGE sql
    SET search_path TO ''
    AS $$
  select pg_advisory_xact_lock(hashtextextended('recurring_checkout:' || p_user::text, 0));
$$;

--
-- Name: log_action(uuid, text, uuid, uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.log_action(p_actor uuid, p_action text, p_subject uuid, p_practice uuid, p_summary text, p_details jsonb DEFAULT '{}'::jsonb) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  insert into public.activity_log (actor, actor_name, action, subject_user, subject_name, practice_id, summary, details)
  values (p_actor, case when p_actor is null then '' else public.person_name(p_actor) end, p_action, p_subject,
          case when p_subject is null then '' else public.person_name(p_subject) end, p_practice, p_summary,
          coalesce(p_details, '{}'::jsonb));
$$;

--
-- Name: log_owed_charge(uuid, uuid, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.log_owed_charge(p_signup uuid, p_actor uuid, p_amount integer, p_card text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups;
begin
  select * into s from public.signups where id = p_signup;
  if not found then return; end if;
  perform public.log_action(p_actor, 'card_charged', s.user_id, s.practice_id,
    'Charged ' || public.person_name(s.user_id) || '''s saved card ' || coalesce(p_card, '') || ' '
    || public.fmt_money(p_amount) || ' for ' || public.session_label(s.practice_id), jsonb_build_object('signup_id', p_signup));
end;
$$;

--
-- Name: log_refund(uuid, uuid, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.log_refund(p_payment uuid, p_actor uuid, p_amount integer, p_refund text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pay public.payments;
begin
  select * into pay from public.payments where id = p_payment;
  if not found then return; end if;
  if exists (select 1 from public.activity_log where action = 'refund' and details ->> 'refund' = p_refund) then return; end if;
  perform public.log_action(p_actor, 'refund', pay.user_id, (select practice_id from public.signups where id = pay.signup_id),
    'Refunded ' || public.fmt_money(p_amount) || ' of ' || public.fmt_money(pay.amount_cents) || ' to '
    || public.person_name(pay.user_id) || ': ' || pay.description,
    jsonb_build_object('payment_id', p_payment, 'amount', p_amount, 'refund', p_refund));
end;
$$;

--
-- Name: member_covers(uuid, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.member_covers(p_user uuid, p_start timestamp with time zone) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.memberships m
    where m.user_id = p_user
      and (m.status in ('active', 'trialing')
           -- A renewal payment failed: still covered for a day while Stripe retries.
           or (m.status = 'past_due' and m.past_due_since is not null and now() < m.past_due_since + interval '1 day'))
      and (not m.cancel_at_period_end or m.current_period_end is null or m.current_period_end > p_start)
  );
$$;

--
-- Name: member_covers_at(uuid, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.member_covers_at(p_user uuid, p_at timestamp with time zone) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select public.member_covers(p_user, p_at) and not public.paused_on(p_user, p_at);
$$;

--
-- Name: membership_activated(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.membership_activated(p_user uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s record; price jsonb; n int := 0; p uuid;
begin
  -- Every future practice may get a waitlist promotion below: lock them in id order first (see expire_holds).
  perform 1 from public.practices where not cancelled and ends_at > now() order by id for update;
  for s in
    select si.id, si.practice_id, si.credit_cents from public.signups si join public.practices pr on pr.id = si.practice_id
    where si.user_id = p_user and si.status = 'pending' and si.hold_expires_at > now()
      and not pr.cancelled and pr.ends_at > now()
    order by pr.starts_at
    for update of si
  loop
    price := public.pricing_for(p_user, s.practice_id);
    if price ->> 'via' in ('membership', 'free', 'comp', 'credit') then
      -- Account credit already put toward this hold is not needed now: give it back.
      if s.credit_cents > 0 then
        insert into public.account_credit (user_id, cents, reason, signup_id, note)
          values (p_user, s.credit_cents, 'returned', s.id, 'Now covered: ' || public.session_label(s.practice_id));
      end if;
      update public.signups set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0, credit_cents = 0,
        hold_expires_at = null, credit_id = (price ->> 'credit_id')::uuid
        where id = s.id;
      n := n + 1;
    end if;
  end loop;
  for p in select id from public.practices where not cancelled and starts_at > now() order by id loop
    perform public.promote_waitlist(p);
  end loop;
  return n;
end;
$$;

--
-- Name: membership_allowance(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.membership_allowance(p_user uuid) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select public.allowance_for(p_user, now());
$$;

--
-- Name: membership_code_check(text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.membership_code_check(p_sub text, p_code uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare m public.memberships; act text;
begin
  select * into m from public.memberships where stripe_subscription_id = p_sub for update;
  if not found then return jsonb_build_object('action', null); end if;
  if p_code is not null and not exists (select 1 from public.discount_codes where id = p_code) then p_code := null; end if;
  if m.discount_code_id is distinct from p_code then
    update public.memberships set discount_code_id = p_code where user_id = m.user_id;
    m.discount_code_id := p_code;
  end if;
  if p_code is not null and m.status in ('active', 'trialing', 'past_due') then
    insert into public.discount_uses (code_id, user_id, ref, plan_id, amount_off_cents)
      select p_code, m.user_id, p_sub, pl.id, pl.amount_cents - public.discounted(pl.amount_cents, c.percent_off)
      from public.plans pl, public.discount_codes c where pl.id = m.plan_id and c.id = p_code
      on conflict (ref) do nothing;
  end if;
  act := public.code_membership_action(m);
  if act = 'end' then
    update public.memberships set code_ending_sub = p_sub where user_id = m.user_id;
  elsif act is null and m.code_ending_sub = p_sub and not m.cancel_at_period_end then
    update public.memberships set code_ending_sub = null where user_id = m.user_id;  -- resumed
  end if;
  return jsonb_build_object('action', act);
end;
$$;

--
-- Name: membership_purchase_terms(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.membership_purchase_terms(p_user uuid, p_plan uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare t jsonb; pl public.plans; c public.discount_codes;
begin
  t := public.membership_terms_before_codes(p_user, p_plan);
  select * into pl from public.plans where id = p_plan;
  if pl.id is null then return t; end if;
  t := t || jsonb_build_object('amount_cents', pl.amount_cents);
  if t ->> 'problem' is not null then return t; end if;
  c := public.usable_code(p_user, p_plan);
  if c.id is null then return t; end if;
  -- Bought now to start later: the code must still be live when it starts (its first charge).
  if not public.code_live_at(c, greatest(now(), coalesce((t ->> 'starts_at')::timestamptz, now()))) then
    return t || jsonb_build_object('code_note', 'Your code ' || c.code || ' ends before this membership starts, so it is not used.');
  end if;
  return t || jsonb_build_object('amount_cents', public.discounted(pl.amount_cents, c.percent_off), 'full_cents', pl.amount_cents,
    'code', c.code, 'code_id', c.id, 'percent_off', c.percent_off);
end;
$$;

--
-- Name: membership_terms_before_codes(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.membership_terms_before_codes(p_user uuid, p_plan uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pl public.plans; m public.memberships; cur public.plans; covering boolean;
begin
  if public.is_under_18(p_user) then return jsonb_build_object('problem', public.under_18_message()); end if;
  select * into pl from public.plans where id = p_plan and active and billing <> 'coach';
  if not found then return jsonb_build_object('problem', 'That plan is not available.'); end if;
  select * into m from public.memberships where user_id = p_user;
  if not found then return jsonb_build_object('problem', null, 'starts_at', null); end if;
  select * into cur from public.plans where id = m.plan_id;
  if m.stripe_subscription_id is not null and m.status in ('past_due', 'incomplete', 'unpaid') then
    return jsonb_build_object('problem', 'Your membership payment has not gone through. '
                                         || 'Update it with Manage billing on your Account page.');
  end if;
  if m.stripe_subscription_id is not null and m.status in ('active', 'trialing') and not m.cancel_at_period_end then
    return jsonb_build_object('problem', 'Your membership renews by itself. To switch plans, cancel it with '
                                         || 'Manage billing; a new one bought after that starts when the current '
                                         || 'one ends.');
  end if;
  covering := public.member_covers(p_user, now());
  if covering and cur.billing = 'coach' then
    return jsonb_build_object('problem', 'You are on the Complimentary plan, so you do not need to buy one.');
  end if;
  if covering and m.current_period_end is null then
    return jsonb_build_object('problem', 'You already have a membership.');
  end if;
  if covering then return jsonb_build_object('problem', null, 'starts_at', m.current_period_end); end if;
  return jsonb_build_object('problem', null, 'starts_at', null);
end;
$$;

--
-- Name: membership_used(uuid, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.membership_used(p_user uuid, p_start timestamp with time zone) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
  select (select count(*)::int
          from public.signups s join public.practices pr on pr.id = s.practice_id
          where s.user_id = p_user and pr.kind = 'practice' and s.paid_via = 'membership'
            and (s.status in ('pending', 'confirmed')
                 or (s.status = 'cancelled' and coalesce(s.refund_pct, case when s.late_cancel then 0 end) = 0))
            and date_trunc('month', pr.starts_at at time zone 'America/Los_Angeles')
                = date_trunc('month', p_start at time zone 'America/Los_Angeles'))
       + (select count(*)::int
          from teamup.attendances a join teamup.customers c on c.email = a.email
          where c.linked_user = p_user
            and lower(coalesce(a.booking_method, '')) = 'membership' and a.membership ~* '(monthly|quarterly|annual)'
            and coalesce(a.class_type, '') !~* '(bootcamp|olympic)'
            and a.status in ('attended', 'registered', 'late cancelled', 'no show')
            and date_trunc('month', a.starts_at at time zone 'America/Los_Angeles')
                = date_trunc('month', p_start at time zone 'America/Los_Angeles')
            and not teamup.cancelled_here(a.practice_id, p_user));
$$;

--
-- Name: merge_checkout_refund_state(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.merge_checkout_refund_state(p_refund text, p_state text) RETURNS text
    LANGUAGE sql
    SET search_path TO ''
    AS $$
  insert into public.checkout_refund_states as existing(refund_id,state) values (p_refund,p_state)
  on conflict (refund_id) do update set state=case
    when existing.state in ('failed','canceled') then existing.state
    when excluded.state in ('failed','canceled','succeeded') then excluded.state
    else existing.state end
  returning state;
$$;

--
-- Name: missing_agreement(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.missing_agreement(p_user uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select a.kind from public.current_agreements a
  where a.kind in ('code_of_conduct', 'usa_water_polo')
    and not exists (select 1 from public.agreement_acceptances x join public.agreements b on b.id = x.agreement_id
                    where x.user_id = p_user and b.kind = a.kind and b.version between a.counts_from and a.version)
  order by a.kind limit 1;
$$;

--
-- Name: my_account_closing(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_account_closing() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select public.account_closing(auth.uid());
$$;

--
-- Name: my_account_credit(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_account_credit() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  return public.account_credit_of(auth.uid());
end;
$$;

--
-- Name: my_cancellation_quote(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_cancellation_quote(p_signup uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select public.cancellation_quote_for(p_signup,auth.uid());
$$;

--
-- Name: my_data(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_data() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'usawp'
    AS $$
declare base jsonb := public.my_data_before_credit();
begin
  base := base || jsonb_build_object('about', (base ->> 'about') || ' It leaves out coaches'' notes on your profile '
    || 'and the coaches'' log of changes (skill notes you can see on your Skills page are included). '
    || 'To ask about those, email secretary@tsunamipolo.org.');
  return base || jsonb_build_object('account_credit', public.my_account_credit())
              || jsonb_build_object('tournaments', coalesce((select jsonb_agg(jsonb_build_object(
                   'name', t.name, 'starts_on', t.starts_on, 'ends_on', t.ends_on, 'answer', tp.answer,
                   'position', tp.role, 'place', tp.status, 'said_in_at', tp.said_in_at,
                   'team', case when t.teams_published_at is not null then tp.team end) order by t.starts_on, t.id)
                 from public.tournament_players tp join public.tournaments t on t.id = tp.tournament_id
                 where tp.user_id = auth.uid()), '[]'::jsonb))
              || jsonb_build_object('usa_water_polo', jsonb_build_object(
                   'status', (select p.usaw_status from public.profiles p where p.id = auth.uid()),
                   'status_as_of', (select p.usaw_status_as_of from public.profiles p where p.id = auth.uid()),
                   'answers', coalesce((select jsonb_agg(jsonb_build_object('member_number', a.member_number,
                                                                           'answer', a.answer,
                                                                           'answered_at', a.answered_at)
                                                         order by a.answered_at, a.member_number)
                                        from usawp.answers a where a.profile_id = auth.uid()), '[]'::jsonb),
                   'agreed_as', (select case x.on_trial when true then 'trial' else 'member' end
                                 from public.agreement_acceptances x join public.agreements b on b.id = x.agreement_id
                                 where x.user_id = auth.uid() and b.kind = 'usa_water_polo' and x.on_trial is not null
                                 order by b.version desc limit 1)))
              || jsonb_build_object('skills', jsonb_build_object(
                   'statuses', coalesce((select jsonb_object_agg(st.skill_id, st.status)
                     from public.player_skill_status st where st.user_id = auth.uid()), '{}'::jsonb),
                   'notes', coalesce((select jsonb_object_agg(n.skill_id, jsonb_build_object(
                     'note', n.note, 'updated_at', n.updated_at
                   )) from public.player_skill_notes n where n.player_id = auth.uid()), '{}'::jsonb)));
end;
$$;

--
-- Name: my_data_before_credit(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_data_before_credit() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first.'; end if;
  return jsonb_build_object(
    'about', 'Everything the SF Tsunami practice signup app holds about you, as of '
             || to_char(now() at time zone 'America/Los_Angeles', 'FMMon FMDD, YYYY "at" FMHH12:MI AM') || ' Pacific time. '
             || 'Amounts are in cents: 1500 is $15.00.',
    'profile', (select to_jsonb(p) - 'id' - 'tier_id' - 'discount_code_id' - 'stripe_customer_id'
                       || jsonb_build_object('tier', (select t.name from public.tiers t where t.id = p.tier_id),
                                             'discount_code', (select d.code from public.discount_codes d where d.id = p.discount_code_id),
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
                                          'last_day', c.expires_on, 'note', c.note, 'source', c.source, 'given_at', c.created_at)
             order by c.created_at desc)
      from public.credits c where c.user_id = me), '[]'::jsonb),
    'agreements_accepted', coalesce((
      select jsonb_agg(jsonb_build_object('agreement', a.title, 'version', a.version, 'accepted_at', aa.accepted_at)
             order by aa.accepted_at)
      from public.agreement_acceptances aa join public.agreements a on a.id = aa.agreement_id where aa.user_id = me), '[]'::jsonb),
    'discount_codes_used', coalesce((
      select jsonb_agg(jsonb_build_object('code', d.code, 'amount_off_cents', u.amount_off_cents, 'used_at', u.created_at)
             order by u.created_at)
      from public.discount_uses u join public.discount_codes d on d.id = u.code_id where u.user_id = me), '[]'::jsonb),
    'emails', coalesce((
      select jsonb_agg(jsonb_build_object('subject', e.subject, 'body', e.body, 'to', e.to_email, 'queued_at', e.created_at,
                                          'sent_at', e.sent_at)
             order by e.created_at desc)
      from public.email_outbox e where e.user_id = me), '[]'::jsonb),
    'teamup_history', public.my_teamup_history()
  );
end;
$_$;

--
-- Name: my_discount_code(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_discount_code() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select public.code_summary(c) from public.profiles p join public.discount_codes c on c.id = p.discount_code_id
  where p.id = auth.uid();
$$;

--
-- Name: my_history(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_history() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  return public.history_for(auth.uid());
end;
$$;

--
-- Name: my_membership(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_membership() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  return public.my_membership_before_bank_failure() || jsonb_build_object('bank_failed', (
    select jsonb_build_object('plan', coalesce(pl.name, 'membership'), 'at', a.bank_failed_at)
    from public.membership_checkout_attempts a left join public.plans pl on pl.id = a.plan_id
    where a.user_id = auth.uid() and a.status = 'failed' and a.bank_failed_at > now() - interval '14 days'
      and not exists (select 1 from public.membership_checkout_attempts b
                      where b.user_id = a.user_id and b.session_id <> a.session_id and b.updated_at >= a.bank_failed_at)
    order by a.bank_failed_at desc limit 1));
end;
$$;

--
-- Name: my_membership_before_bank_failure(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_membership_before_bank_failure() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  return public.my_membership_before_pause() || jsonb_build_object('pause', (
    select jsonb_build_object('starts_on', z.starts_on, 'ends_on', z.ends_on, 'now', z.starts_on <= (now() at time zone 'America/Los_Angeles')::date)
    from public.membership_pauses z
    where z.user_id = auth.uid() and z.removed_at is null and z.ends_on >= (now() at time zone 'America/Los_Angeles')::date
    order by z.starts_on limit 1));
end;
$$;

--
-- Name: my_membership_before_pause(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_membership_before_pause() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare uid uuid := auth.uid(); m public.memberships; pl public.plans; covers boolean;
begin
  select * into m from public.memberships where user_id = uid;
  select * into pl from public.plans where id = m.plan_id;
  covers := public.member_covers(uid, now());
  return jsonb_build_object(
    'active', covers and 'practice' = any (coalesce(pl.covers, '{}')),
    'allowance', case when covers then public.allowance_for(uid, now()) else 0 end,
    'unlimited', covers and pl.practices_per_month is null and 'practice' = any (coalesce(pl.covers, '{}')),
    'used', public.membership_used(uid, now()),
    'tier', (public.tier_of(uid, now())).name,
    'tier_until', (select tier_until from public.profiles where id = uid and tier_id is not null),
    'plan', pl.name, 'plan_id', pl.id, 'billing', pl.billing, 'covers', pl.covers, 'source', m.source,
    'status', m.status, 'renews', m.current_period_end, 'ends', m.cancel_at_period_end,
    'stripe', m.stripe_subscription_id is not null,
    -- A renewal failed: when it stops covering practices unless a payment goes through.
    'covered_until', case when m.status = 'past_due' and m.past_due_since is not null then m.past_due_since + interval '1 day' end,
    'credits', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'kinds', c.kinds, 'left', public.credits_left(c.id),
                                                             'granted', c.granted, 'expires_on', c.expires_on, 'note', c.note)
                                          order by c.created_at)
                         from public.credits c
                         where c.user_id = uid and public.credits_left(c.id) > 0
                           and (c.expires_on is null or c.expires_on >= (now() at time zone 'America/Los_Angeles')::date)),
                        '[]'::jsonb));
end;
$$;

--
-- Name: my_membership_terms(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_membership_terms() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(jsonb_object_agg(pl.id, public.membership_purchase_terms(auth.uid(), pl.id)), '{}'::jsonb)
  from public.plans pl where pl.active and pl.billing <> 'coach' and auth.uid() is not null;
$$;

--
-- Name: my_owed(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_owed() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(jsonb_agg(jsonb_build_object('signup_id', s.id, 'practice_id', s.practice_id,
                                               'label', public.owed_label(s.id), 'amount', s.amount_cents,
                                               'starts_at', pr.starts_at, 'owed_since', s.owed_since,
                                               'stripe_session_id', s.stripe_session_id)
                            order by pr.starts_at), '[]'::jsonb)
  from public.signups s join public.practices pr on pr.id = s.practice_id
  where s.user_id = auth.uid() and s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null;
$$;

--
-- Name: my_pack(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_pack() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select jsonb_build_object('price_cents', st.pack_price_cents, 'sessions', st.pack_sessions,
                            'on_sale', st.pack_on_sale and public.bootcamp_scheduled(), 'bootcamp_scheduled', public.bootcamp_scheduled(),
                            'bootcamp', st.pack_bootcamp, 'problem', public.pack_problem(auth.uid()),
                            'paid_at', (select paid_at from public.pack_purchases
                                        where user_id = auth.uid() and status = 'paid' and bootcamp = st.pack_bootcamp))
  from public.settings st where auth.uid() is not null;
$$;

--
-- Name: my_plays(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_plays() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if not public.can_see_plays() then
    return jsonb_build_object('allowed', false, 'plays', '[]'::jsonb, 'plans', '{}'::jsonb);
  end if;
  return jsonb_build_object('allowed', true,
    'plays', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title, 'kind', kind,
        'formation', formation, 'steps', jsonb_array_length(body -> 'steps')) order by lower(title)), '[]'::jsonb)
      from public.plays where removed_at is null),
    'plans', (select coalesce(jsonb_object_agg(practice_id, ids), '{}'::jsonb) from (
      select pp.practice_id, jsonb_agg(pp.play_id order by pp.sort) as ids
      from public.practice_plays pp join public.plays p on p.id = pp.play_id and p.removed_at is null
        join public.practices pr on pr.id = pp.practice_id and pr.ends_at > now() - interval '1 day'
      group by pp.practice_id) x));
end;
$$;

--
-- Name: my_price(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_price(p_practice uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select public.pricing_for(auth.uid(), p_practice)
    || jsonb_build_object('opens_at', public.opens_for(auth.uid(), p_practice),
                          'problem', public.join_problem(auth.uid(), p_practice),
                          'warning', public.usaw_warning(auth.uid(), p_practice),
                          'invited', exists (select 1 from public.invites where practice_id = p_practice and user_id = auth.uid()))
    || jsonb_build_object('credit', public.credit_toward(auth.uid(), p_practice));
$$;

--
-- Name: my_prices(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_prices(p_practices uuid[]) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(jsonb_object_agg(x.id, public.my_price(x.id)), '{}'::jsonb)
  from unnest(p_practices) as x(id) join public.practices pr on pr.id = x.id;
$$;

--
-- Name: my_profile(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_profile() RETURNS public.profiles
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select p from public.profiles p where p.id = auth.uid();
$$;

--
-- Name: my_season(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_season() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  return public.season_for(auth.uid(), now());
end;
$$;

--
-- Name: my_skills(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_skills() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  return jsonb_build_object(
    'skills', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id, 'tier', s.tier, 'category', s.category, 'title', s.title, 'summary', s.summary
      ) order by s.sort), '[]'::jsonb) from public.skills s),
    'statuses', (select coalesce(jsonb_object_agg(st.skill_id, st.status), '{}'::jsonb)
      from public.player_skill_status st where st.user_id = auth.uid()),
    'notes', (select coalesce(jsonb_object_agg(n.skill_id, jsonb_build_object(
        'note', n.note, 'updated_at', n.updated_at
      )), '{}'::jsonb) from public.player_skill_notes n where n.player_id = auth.uid())
  );
end;
$$;

--
-- Name: my_teamup_history(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_teamup_history() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
  select coalesce(jsonb_agg(teamup.history(c.id) || jsonb_build_object('name', c.name, 'email', c.email) order by c.linked_at), '[]'::jsonb)
  from teamup.customers c where c.linked_user = auth.uid();
$$;

--
-- Name: my_video_clips(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_video_clips() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare can_plays boolean;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  can_plays := public.can_see_plays();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', v.id,
      'target_kind', v.target_kind,
      'target_id', v.target_id,
      'title', v.title,
      'url', v.url
    ) order by v.created_at, v.id)
    from public.video_clips v
    where v.target_kind = 'skill' or (
      v.target_kind = 'play' and can_plays and exists (
        select 1 from public.plays p where p.id::text = v.target_id and p.removed_at is null
      )
    )
  ), '[]'::jsonb);
end;
$$;

--
-- Name: FUNCTION my_video_clips(); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.my_video_clips() IS 'Returns video clip links visible to the caller (skill clips for all members; play clips only if plays are open).';

--
-- Name: on_auth_user_staff_invite(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.on_auth_user_staff_invite() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare inv public.staff_invites; cur public.app_role;
begin
  if new.email_confirmed_at is null then return null; end if;
  if tg_op = 'UPDATE' and old.email_confirmed_at is not null and old.email is not distinct from new.email then return null; end if;
  select * into inv from public.staff_invites where email = lower(btrim(new.email));
  if not found then return null; end if;
  select role into cur from public.profiles where id = new.id;
  if not found then return null; end if;
  if public.staff_rank(inv.role) > public.staff_rank(cur) then
    perform public.set_actor(inv.invited_by);
    update public.profiles set role = inv.role where id = new.id;
    perform public.set_actor(null);
  end if;
  delete from public.staff_invites where email = inv.email;
  return null;
exception when others then
  raise warning 'Staff access waiting for this email was not applied for %: %', new.id, sqlerrm;
  return null;
end;
$$;

--
-- Name: opens_for(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.opens_for(p_user uuid, p_practice uuid) RETURNS timestamp with time zone
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pr public.practices; t public.tiers; hrs int;
begin
  select * into pr from public.practices where id = p_practice;
  if exists (select 1 from public.invites where practice_id = p_practice and user_id = p_user) then return '-infinity'; end if;
  if not pr.opens_by_tier then return pr.opens_at; end if;
  t := public.tier_of(p_user, pr.starts_at);
  hrs := case pr.kind when 'event' then t.event_open_hours else t.practice_open_hours end;
  return case when hrs is null then pr.opens_at else pr.starts_at - make_interval(hours => hrs) end;
end;
$$;

--
-- Name: owed_charge(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owed_charge(p_signup uuid, p_actor uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups; p public.profiles;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then
    return jsonb_build_object('problem', 'Coaches only.');
  end if;
  select * into s from public.signups where id = p_signup;
  if not found or s.status <> 'confirmed' or s.owed_since is null or s.paid_via is not null or s.amount_cents <= 0 then
    return jsonb_build_object('problem', 'Nothing is owed for that spot.');
  end if;
  select * into p from public.profiles where id = s.user_id;
  if p.card_charge_ok_at is null then
    return jsonb_build_object('problem', 'They have not allowed coaches to charge their saved card. Send them the Pay link instead.');
  end if;
  if p.stripe_customer_id is null then
    return jsonb_build_object('problem', 'They have no saved card yet. Send them the Pay link instead.');
  end if;
  return jsonb_build_object('user_id', s.user_id, 'amount', s.amount_cents, 'customer', p.stripe_customer_id,
                            'email', p.email, 'label', public.owed_label(s.id), 'name', trim(p.first_name || ' ' || p.last_name));
end;
$$;

--
-- Name: owed_label(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owed_label(p_signup uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(nullif(pr.name, ''), pr.title) || ', '
         || to_char(pr.starts_at at time zone 'America/Los_Angeles', 'FMDay Mon FMDD')
  from public.signups s join public.practices pr on pr.id = s.practice_id where s.id = p_signup;
$$;

--
-- Name: owed_problem(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owed_problem(p_user uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select case when count(*) = 1
              then 'You owe ' || public.fmt_money(sum(amount_cents)::int) || ' for ' || public.owed_label(min(id::text)::uuid)
                   || '. Pay it, then you can sign up.'
              else 'You owe ' || public.fmt_money(sum(amount_cents)::int) || ' for ' || count(*) || ' sessions.'
                   || ' Pay them, then you can sign up.' end
  from public.signups
  where user_id = p_user and status = 'confirmed' and owed_since is not null and paid_via is null and amount_cents > 0
  having count(*) > 0;
$$;

--
-- Name: owes(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.owes(p_user uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (select 1 from public.signups
                 where user_id = p_user and status = 'confirmed' and owed_since is not null and paid_via is null
                   and amount_cents > 0);
$$;

--
-- Name: pacific_today(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.pacific_today() RETURNS date
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select (now() at time zone 'America/Los_Angeles')::date
$$;

--
-- Name: pack_checkout_opened(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.pack_checkout_opened(p_purchase uuid, p_session text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  update public.pack_purchases set stripe_session_id = p_session where id = p_purchase and status = 'pending';
$$;

--
-- Name: pack_checkout_reconciliation(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.pack_checkout_reconciliation(p_purchase uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pp public.pack_purchases; r public.booking_checkout_reservations;
begin
  select * into pp from public.pack_purchases where id = p_purchase;
  if not found or pp.status not in ('pending', 'cancelled')
     or (pp.status = 'pending' and (pp.hold_expires_at is null or pp.hold_expires_at > now())) then
    return jsonb_build_object('problem', 'This pack Checkout does not need reconciliation.');
  end if;
  select * into r from public.booking_checkout_reservations
    where kind = 'pack' and booking_id = pp.id;
  if found then
    return jsonb_build_object(
      'problem', null,
      'reservation_id', r.id,
      'reservation_session_id', r.session_id,
      'session_id', r.session_id,
      'params', r.params,
      'stripe_customer_id', r.stripe_customer_id,
      'created_at', r.created_at
    );
  end if;
  if pp.stripe_session_id is not null then
    return jsonb_build_object(
      'problem', null,
      'reservation_id', null,
      'reservation_session_id', null,
      'session_id', pp.stripe_session_id,
      'params', null,
      'stripe_customer_id', null,
      'created_at', null
    );
  end if;
  return jsonb_build_object('problem', 'The previous bootcamp Checkout cannot be reconciled safely.');
end;
$$;

--
-- Name: pack_credit_back(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.pack_credit_back() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  insert into public.account_credit (user_id, cents, reason, pack_purchase_id, note)
    values (old.user_id, old.credit_cents, 'returned', old.id, public.pack_label(old.sessions, old.bootcamp) || ' not paid');
  new.amount_cents := new.amount_cents + old.credit_cents;
  new.credit_cents := 0;
  return new;
end;
$$;

--
-- Name: pack_label(integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.pack_label(p_sessions integer, p_bootcamp text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select 'Bootcamp ' || p_sessions || '-pack' || coalesce(': ' || nullif(p_bootcamp, ''), '');
$$;

--
-- Name: pack_owned(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.pack_owned(p_user uuid, p_bootcamp text DEFAULT NULL::text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select case when exists (select 1 from public.pack_purchases
                           where user_id = p_user and status = 'paid' and bootcamp = b.name)
    then coalesce('You already have the pack for ' || nullif(b.name, '') || '.', 'You already have this bootcamp''s pack.')
         || ' It is one per person per bootcamp.' end
  from (select coalesce(p_bootcamp, (select pack_bootcamp from public.settings)) as name) b;
$$;

--
-- Name: pack_paid(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.pack_paid(p_purchase uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pp public.pack_purchases; cid uuid;
begin
  select * into pp from public.pack_purchases where id = p_purchase;
  insert into public.credits (user_id, kinds, granted, expires_on, note, source)
    values (pp.user_id, '{bootcamp}', pp.sessions, null, public.pack_label(pp.sessions, pp.bootcamp), 'pack')
    returning id into cid;
  update public.pack_purchases set status = 'paid', paid_at = now(), hold_expires_at = null, credit_id = cid where id = pp.id;
end;
$$;

--
-- Name: pack_problem(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.pack_problem(p_user uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select case when public.is_under_18(p_user) then public.under_18_message()
              when not (select pack_on_sale from public.settings) then 'The bootcamp pack is not on sale right now.'
              when not public.bootcamp_scheduled() then 'The bootcamp pack goes on sale when a bootcamp is scheduled.'
              else public.pack_owned(p_user) end;
$$;

--
-- Name: pack_refund_finish(uuid, uuid, integer, text, integer, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.pack_refund_finish(p_purchase uuid, p_actor uuid, p_card integer, p_refund text, p_card_as_credit integer, p_credit integer, p_unused integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare q jsonb; pp public.pack_purchases; c public.credits; left_after int; how text;
begin
  q := public.pack_refund_quote(p_purchase);
  select * into pp from public.pack_purchases where id = p_purchase;
  select * into c from public.credits where id = pp.credit_id for update;
  left_after := c.granted - p_unused;
  if left_after > 0 then
    update public.credits set granted = left_after, note = note || ' (' || p_unused || ' refunded)' where id = c.id;
  elsif not exists (select 1 from public.signups where credit_id = c.id) then
    delete from public.credits where id = c.id;
  else   -- only bookings cancelled in time used it: keep the history, nothing left to use
    update public.credits set expires_on = (now() at time zone 'America/Los_Angeles')::date - 1, note = note || ' (refunded)'
    where id = c.id;
  end if;
  if p_card_as_credit > 0 then
    insert into public.account_credit (user_id, cents, reason, note, payment_id, created_by)
      values (pp.user_id, p_card_as_credit, 'refund', 'Refund: ' || (q ->> 'label') || ', ' || p_unused || ' unused sessions',
              (q ->> 'payment_id')::uuid, p_actor);
  end if;
  if p_credit - coalesce(p_card_as_credit, 0) > 0 then
    insert into public.account_credit (user_id, cents, reason, pack_purchase_id, note, created_by)
      values (pp.user_id, p_credit - coalesce(p_card_as_credit, 0), 'returned', pp.id,
              'Refund: ' || (q ->> 'label') || ', ' || p_unused || ' unused sessions', p_actor);
  end if;
  update public.pack_purchases set status = 'refunded', refunded_at = now(), refund_cents = coalesce(p_card, 0),
    refund_credit_cents = coalesce(p_credit, 0), refunded_sessions = p_unused, stripe_refund_id = p_refund
  where id = pp.id;
  how := concat_ws(' and ', case when p_card > 0 then public.fmt_money(p_card) || ' to the card' end,
                   case when p_credit > 0 then public.fmt_money(p_credit) || ' as account credit' end);
  perform public.log_action(p_actor, 'pack_refund', pp.user_id, null,
    'Refunded ' || coalesce(nullif(how, ''), 'nothing') || ' for ' || p_unused || ' unused sessions of ' || (q ->> 'name') || '''s '
      || (q ->> 'label'),
    jsonb_build_object('purchase_id', pp.id, 'card_cents', p_card, 'credit_cents', p_credit, 'sessions', p_unused, 'refund', p_refund));
  return jsonb_build_object('already', false, 'card_cents', coalesce(p_card, 0), 'credit_cents', coalesce(p_credit, 0),
                            'sessions', p_unused);
end;
$$;

--
-- Name: pack_refund_plan(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.pack_refund_plan(p_purchase uuid, p_actor uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare q jsonb; pp public.pack_purchases;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then raise exception 'Admins only.'; end if;
  select * into pp from public.pack_purchases where id = p_purchase for update;
  perform 1 from public.credits where id = pp.credit_id for no key update;
  q := public.pack_refund_quote(p_purchase);
  if q ->> 'problem' is not null then raise exception '%', q ->> 'problem'; end if;
  if pp.refund_planned_at is null then
    update public.pack_purchases set refund_plan_cents = (q ->> 'card_cents')::int,
      refund_plan_sessions = (q ->> 'unused')::int, refund_plan_credit_cents = (q ->> 'credit_cents')::int,
      refund_planned_at = clock_timestamp()
    where id = pp.id returning * into pp;
  end if;
  return q || jsonb_build_object('card_cents', pp.refund_plan_cents,
    'idempotency_key', 'pack-refund-' || pp.id || '-' || (extract(epoch from pp.refund_planned_at) * 1000000)::bigint);
end;
$$;

--
-- Name: pack_refund_quote(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.pack_refund_quote(p_purchase uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pp public.pack_purchases; unused int := 0; card int := 0; credit int := 0; problem text;
begin
  select * into pp from public.pack_purchases where id = p_purchase;
  if not found then return jsonb_build_object('problem', 'No such pack.'); end if;
  if pp.credit_id is not null then unused := greatest(least(public.credits_left(pp.credit_id), pp.sessions), 0); end if;
  problem := case when pp.status = 'refunded' then 'This pack was already refunded.'
                  when pp.status <> 'paid' then 'This pack was never paid for.'
                  when unused = 0 then 'Every session of this pack is used or booked, so there is nothing to refund.' end;
  if pp.status = 'paid' and pp.refund_planned_at is not null and pp.refund_plan_sessions is null then
    problem := 'An older card refund is unresolved. Match it with Stripe before refunding again.';
  end if;
  if pp.status = 'paid' and pp.refund_plan_sessions is not null then
    unused := pp.refund_plan_sessions;
    problem := null;
  end if;
  credit := round(pp.credit_cents * unused::numeric / pp.sessions)::int;
  if pp.payment_intent is not null and pp.amount_cents > 0 then
    -- Round the total once; the card gets the remainder after the rounded credit share.
    card := least(round((pp.amount_cents::numeric + pp.credit_cents) * unused / pp.sessions)::int - credit,
                  greatest(pp.amount_cents - public.refunded_so_far(pp.payment_intent), 0));
  end if;
  if pp.status = 'paid' and pp.refund_plan_sessions is not null then card := pp.refund_plan_cents; end if;
  return jsonb_build_object('purchase_id', pp.id, 'user_id', pp.user_id, 'name', public.person_name(pp.user_id),
    'label', public.pack_label(pp.sessions, pp.bootcamp), 'sessions', pp.sessions, 'unused', unused,
    'card_cents', card, 'pending', pp.status = 'paid' and pp.refund_plan_sessions is not null,
    'credit_cents', case when pp.status = 'paid' then coalesce(pp.refund_plan_credit_cents, credit) else 0 end,
    'paid_cents', pp.amount_cents, 'paid_credit_cents', pp.credit_cents, 'payment_intent', pp.payment_intent,
    'payment_id', (select id from public.payments where kind = 'pack' and stripe_id = pp.payment_intent), 'problem', problem);
end;
$$;

--
-- Name: pack_true_up(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.pack_true_up(p_purchase uuid, p_card integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pp public.pack_purchases; need int; take int;
begin
  select * into pp from public.pack_purchases where id = p_purchase;
  need := greatest(pp.price_cents - coalesce(p_card, 0), 0);
  if pp.credit_cents > need then
    insert into public.account_credit (user_id, cents, reason, pack_purchase_id, note)
      values (pp.user_id, pp.credit_cents - need, 'returned', pp.id, public.pack_label(pp.sessions, pp.bootcamp) || ' paid by card');
    update public.pack_purchases set credit_cents = need where id = pp.id;
  elsif pp.credit_cents < need then
    take := least(public.account_balance(pp.user_id), need - pp.credit_cents);
    if take > 0 then
      insert into public.account_credit (user_id, cents, reason, pack_purchase_id, note)
        values (pp.user_id, -take, 'used', pp.id, public.pack_label(pp.sessions, pp.bootcamp));
      update public.pack_purchases set credit_cents = credit_cents + take where id = pp.id;
    end if;
  end if;
end;
$$;

--
-- Name: pause_stripe_target(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.pause_stripe_target(p_user uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select jsonb_build_object('subscription', m.stripe_subscription_id,
    'days', coalesce((select sum(shift_days) from public.membership_pauses
                      where user_id = p_user and stripe_subscription_id = m.stripe_subscription_id), 0)::int)
  from public.memberships m where m.user_id = p_user;
$$;

--
-- Name: paused_on(uuid, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.paused_on(p_user uuid, p_at timestamp with time zone) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (select 1 from public.membership_pauses
                 where user_id = p_user and removed_at is null
                   and (p_at at time zone 'America/Los_Angeles')::date between starts_on and ends_on);
$$;

--
-- Name: pay_problem(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.pay_problem(p_signup uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select case when s.status = 'pending' then public.owed_problem(s.user_id) end
  from public.signups s where s.id = p_signup
$$;

--
-- Name: person_name(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.person_name(p uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce((select nullif(trim(first_name || ' ' || last_name), '') from public.profiles where id = p),
                  (select email from public.profiles where id = p), 'someone');
$$;

--
-- Name: play_details(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.play_details(p_play uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare found jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if not public.can_see_plays() then raise exception 'Plays open up after your first practice.'; end if;
  select jsonb_build_object('id', id, 'title', title, 'kind', kind, 'formation', formation, 'body', body) into found
  from public.plays where id = p_play and removed_at is null;
  if found is null then raise exception 'That play isn''t here any more.'; end if;
  return found;
end;
$$;

--
-- Name: play_problem(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.play_problem(p_body jsonb) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'public'
    AS $_$
declare step jsonb; n int := 0; part record; point jsonb;
  spot constant text := '^(X?[1-6]|G)$';
begin
  if jsonb_typeof(p_body) is distinct from 'object' or jsonb_typeof(p_body -> 'steps') is distinct from 'array' then
    return 'This isn''t a play file.';
  end if;
  if length(p_body::text) > 60000 then return 'This play is too big.'; end if;
  if jsonb_array_length(p_body -> 'steps') not between 1 and 40 then return 'A play needs 1 to 40 steps.'; end if;
  for step in select jsonb_array_elements(p_body -> 'steps') loop
    n := n + 1;
    if jsonb_typeof(step) <> 'object' or jsonb_typeof(step -> 'at') is distinct from 'object'
      or step -> 'at' = '{}' then
      return format('Step %s has no players.', n);
    end if;
    for part in select key, value from jsonb_each(step) loop
      if part.key in ('say', 'name', 'shooter') then
        if jsonb_typeof(part.value) <> 'string' or length(part.value #>> '{}') > 300 then
          return format('Step %s has text that is too long or isn''t text.', n);
        end if;
      elsif part.key = 'line' then
        if jsonb_typeof(part.value) <> 'array' or jsonb_array_length(part.value) not between 2 and 6 then
          return format('Step %s has an arrow that can''t be drawn.', n);
        end if;
      elsif part.key in ('at', 'jobs') then
        if jsonb_typeof(part.value) <> 'object'
          or exists (select 1 from jsonb_object_keys(part.value) k where k !~ spot) then
          return format('Step %s names a player that isn''t 1 to 6, X1 to X6 or G.', n);
        end if;
        if part.key = 'jobs' and exists (select 1 from jsonb_each(part.value) j
          where jsonb_typeof(j.value) <> 'string' or length(j.value #>> '{}') > 300) then
          return format('Step %s has text that is too long or isn''t text.', n);
        end if;
      elsif part.key <> 'ball' then
        return format('Step %s has something this app doesn''t know: %s.', n, left(part.key, 20));
      end if;
    end loop;
    if step ? 'shooter' and step ->> 'shooter' !~ spot then
      return format('Step %s names a player that isn''t 1 to 6, X1 to X6 or G.', n);
    end if;
    for point in select value from jsonb_each(step -> 'at')
      union all select step -> 'ball' where step ? 'ball'
      union all select jsonb_array_elements(step -> 'line') where step ? 'line'
    loop
      if jsonb_typeof(point) <> 'array' or jsonb_array_length(point) <> 2 or jsonb_typeof(point -> 0) <> 'number'
        or jsonb_typeof(point -> 1) <> 'number' then
        return format('Step %s has a position that isn''t two numbers.', n);
      end if;
      if (point ->> 0)::numeric not between 0 and 720 or (point ->> 1)::numeric not between 0 and 415 then
        return format('Step %s puts something outside the pool.', n);
      end if;
    end loop;
  end loop;
  return null;
end;
$_$;

--
-- Name: plural_minutes(interval); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.plural_minutes(p interval) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select case when m < 60 then m || ' minute' || case when m = 1 then '' else 's' end
              else round(m / 60.0, 1) || ' hours' end
  from (select greatest(0, round(extract(epoch from p) / 60))::int as m) x;
$$;

--
-- Name: plural_text(integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.plural_text(n integer, word text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select n || ' ' || word || case when n = 1 then '' else 's' end;
$$;

--
-- Name: practice_cancel_guard(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.practice_cancel_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin
  if new.cancelled and not old.cancelled and current_user in ('authenticated', 'anon') then
    raise exception 'Use Cancel in Coach tools to cancel, so paid players are refunded.';
  end if;
  return new;
end;
$$;

--
-- Name: practice_caps_raised(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.practice_caps_raised() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.field_cap > old.field_cap or new.goalie_cap > old.goalie_cap then
    perform public.promote_waitlist(new.id);
  end if;
  return null;
end;
$$;

--
-- Name: practice_card_summaries(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.practice_card_summaries(p_practices uuid[]) RETURNS TABLE(practice_id uuid, field_taken bigint, goalie_taken bigint, field_waitlist bigint, goalie_waitlist bigint, preview jsonb, my_waitlist_place bigint)
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  with listed as materialized (
    select r.* from public.practice_roster r where r.practice_id=any(p_practices)
  ), ordered as (
    select r.practice_id,r.user_id,r.display_name,
      row_number() over (partition by r.practice_id order by r.role,r.created_at,r.user_id,r.display_name) as position
    from listed r where r.status <> 'waitlist'
  ), previews as (
    select o.practice_id, jsonb_agg(jsonb_build_object('user_id',o.user_id,'display_name',o.display_name)
      order by o.position) as people
    from ordered o where o.position <= 3 group by o.practice_id
  ), my_place as (
    select r.practice_id, r.place from listed r where r.status='waitlist' and r.user_id=auth.uid()
  )
  select c.practice_id,c.field_taken,c.goalie_taken,c.field_waitlist,c.goalie_waitlist,
    coalesce(p.people,'[]'::jsonb),w.place
  from public.practice_signup_counts c
  left join previews p on p.practice_id=c.practice_id
  left join my_place w on w.practice_id=c.practice_id
  where c.practice_id=any(p_practices)
  order by c.practice_id;
$$;

--
-- Name: practice_defaults(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.practice_defaults() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare st public.settings; delta interval;
begin
  select * into st from public.settings;
  if tg_op = 'INSERT' then
    if new.fee_cents is null then
      if new.kind in ('event', 'bootcamp') then raise exception 'Set a price (0 for free).'; end if;
      new.fee_cents := case new.kind when 'olympic_club' then st.olympic_club_cents else st.drop_in_cents end;
    end if;
    if new.opens_at is null then
      new.opens_at := case when new.opens_by_tier then new.starts_at - make_interval(hours => st.opens_hours) else now() end;
    end if;
    if new.cancel_by is null then
      new.cancel_by := public.shift_counting(new.starts_at, -60 * st.cancel_hours);
      new.full_refund_by := coalesce(new.full_refund_by, public.shift_counting(new.starts_at, -60 * st.full_refund_hours));
    end if;
    new.full_refund_by := least(coalesce(new.full_refund_by, new.cancel_by), new.cancel_by);
    new.late_refund_pct := coalesce(new.late_refund_pct, st.late_refund_pct);
    return new;
  end if;

  if (new.fee_cents, new.late_refund_pct, new.refund_policy, new.kind)
       is distinct from (old.fee_cents, old.late_refund_pct, old.refund_policy, old.kind)
     and exists (select 1 from public.signups where practice_id = old.id
                 and (status in ('pending', 'confirmed', 'waitlist') or stripe_payment_intent is not null)) then
    raise exception 'The price, type and refund terms are locked once players have signed up.';
  end if;
  if new.starts_at is distinct from old.starts_at then
    delta := new.starts_at - old.starts_at;
    if new.ends_at = old.ends_at and current_setting('app.keep_practice_end', true) is distinct from 'on' then
      new.ends_at := old.ends_at + delta;
    end if;
    if new.opens_at = old.opens_at then new.opens_at := old.opens_at + delta; end if;
    if new.cancel_by = old.cancel_by then
      new.cancel_by := public.shift_counting(new.starts_at, -public.counting_minutes(old.cancel_by, old.starts_at));
    end if;
    if new.full_refund_by = old.full_refund_by then
      new.full_refund_by := public.shift_counting(new.starts_at, -public.counting_minutes(old.full_refund_by, old.starts_at));
    end if;
  end if;
  new.full_refund_by := least(new.full_refund_by, new.cancel_by);
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;

--
-- Name: practice_limits(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.practice_limits() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

--
-- Name: practice_no_delete(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.practice_no_delete() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
begin
  if exists (select 1 from public.signups where practice_id = old.id)
     or exists (select 1 from teamup.attendances where practice_id = old.id and status = 'registered') then
    raise exception 'People have signed up for this, so it cannot be deleted. Cancel it instead.';
  end if;
  return old;
end;
$$;

--
-- Name: practice_to_push(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.practice_to_push() RETURNS trigger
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
    kind := 'practice_cancelled'; title := 'Cancelled: ' || public.session_label(new.id);
    body := 'This session is cancelled. If you paid for it, that comes back in full.';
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

--
-- Name: pricing_before_codes(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.pricing_before_codes(p_user uuid, p_practice uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pr public.practices; t public.tiers; pl public.plans; used int; credit uuid; out jsonb;
begin
  select * into pr from public.practices where id = p_practice;
  t := public.tier_of(p_user, pr.starts_at);
  if t.id is not null and not t.can_sign_up then return jsonb_build_object('via', 'blocked', 'amount', 0, 'tier', t.name); end if;
  if pr.fee_cents = 0 then return jsonb_build_object('via', 'free', 'amount', 0, 'tier', t.name); end if;

  if public.member_covers_at(p_user, pr.starts_at) then
    select pl2.* into pl from public.memberships m join public.plans pl2 on pl2.id = m.plan_id where m.user_id = p_user;
    if pl.id is not null and pr.kind = any (pl.covers) then
      if pl.billing = 'coach' then
        return jsonb_build_object('via', 'comp', 'amount', 0, 'plan', pl.name, 'tier', t.name);
      end if;
      if pl.practices_per_month is null then
        return jsonb_build_object('via', 'membership', 'amount', 0, 'plan', pl.name, 'unlimited', true, 'tier', t.name);
      end if;
      used := public.membership_used(p_user, pr.starts_at);
      if used < pl.practices_per_month then
        return jsonb_build_object('via', 'membership', 'amount', 0, 'used', used, 'allowance', pl.practices_per_month,
                                  'plan', pl.name, 'tier', t.name);
      end if;
    end if;
  end if;

  credit := public.credit_for(p_user, pr.kind, pr.starts_at);
  if credit is not null then
    return jsonb_build_object('via', 'credit', 'amount', 0, 'credit_id', credit, 'credits_left', public.credits_left(credit),
                              'tier', t.name);
  end if;

  out := jsonb_build_object('via', 'stripe', 'amount', pr.fee_cents, 'tier', t.name);
  if used is not null then out := out || jsonb_build_object('used', used, 'allowance', pl.practices_per_month); end if;
  return out;
end;
$$;

--
-- Name: pricing_for(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.pricing_for(p_user uuid, p_practice uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare base jsonb; k text; c public.discount_codes;
begin
  base := public.pricing_before_codes(p_user, p_practice);
  if base ->> 'via' is distinct from 'stripe' then return base; end if;
  select kind into k from public.practices where id = p_practice;
  if k is distinct from 'practice' then return base; end if;
  c := public.usable_code(p_user, null);
  if c.id is null then return base; end if;
  return base || jsonb_build_object('amount', public.discounted((base ->> 'amount')::int, c.percent_off),
    'full_amount', (base ->> 'amount')::int, 'code', c.code, 'code_id', c.id, 'percent_off', c.percent_off);
end;
$$;

--
-- Name: process_teamup_import_queue(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.process_teamup_import_queue() RETURNS void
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
        failure = 'The database cancelled publication. No reports were changed; upload again or contact an administrator.'
        where id = target_id;
      delete from teamup.import_chunks ic where ic.run_id = target_id;
    when others then
      get stacked diagnostics err_msg = message_text;
      update teamup.import_runs set status = 'failed', failure = left(coalesce(err_msg, 'Import publication failed.'), 1000)
        where id = target_id;
      delete from teamup.import_chunks ic where ic.run_id = target_id;
  end;
end;
$$;

--
-- Name: profile_adults_only(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.profile_adults_only() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.id = auth.uid() and new.birthday <= current_date and public.under_18(new.birthday) then
    raise exception '%', public.under_18_message();
  end if;
  return new;
end $$;

--
-- Name: profile_coc_accept(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.profile_coc_accept() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.code_of_conduct_at is not null and new.code_of_conduct_at is distinct from old.code_of_conduct_at then
    insert into public.agreement_acceptances (user_id, agreement_id)
    select new.id, id from public.current_agreements where kind = 'code_of_conduct'
    on conflict do nothing;
  end if;
  return new;
end;
$$;

--
-- Name: profile_delete_guard(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.profile_delete_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if exists (select 1 from public.payments where user_id = old.id)
     or exists (select 1 from public.agreement_acceptances where user_id = old.id) then
    raise exception 'This account has payment or agreement records, which the club keeps. Block the player in Coach tools instead of deleting the account.';
  end if;
  return old;
end;
$$;

--
-- Name: profile_missing(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.profile_missing(p_user uuid) RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
  select array_remove(array[
    case when trim(coalesce(p.first_name, '')) = '' then 'first name' end,
    case when trim(coalesce(p.last_name, '')) = '' then 'last name' end,
    case when length(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g')) not between 10 and 15 then 'phone number' end,
    case when p.birthday is null or p.birthday > current_date or p.birthday < date '1900-01-01' then 'date of birth' end,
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
    case when p.usaw_expires is null then 'USA Water Polo membership expiry date' end
  ], null)
  from public.profiles p where p.id = p_user;
$_$;

--
-- Name: profile_problem(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.profile_problem(p_user uuid) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare missing text[] := public.profile_missing(p_user);
begin
  if public.is_under_18(p_user) then return public.under_18_message(); end if;
  if cardinality(missing) > 0 then
    return 'Complete your details on your Account page first (missing: ' || array_to_string(missing, ', ') || ').';
  end if;
  if (select profile_confirmed_at from public.profiles where id = p_user) is null then
    return 'Confirm your details on your Account page first.';
  end if;
  return null;
end;
$$;

--
-- Name: promote_waitlist(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.promote_waitlist(p_practice uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if public.bookings_paused_message() is not null then return; end if;
  perform public.promote_waitlist_before_pause(p_practice);
end;
$$;

--
-- Name: promote_waitlist_before_pause(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.promote_waitlist_before_pause(p_practice uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pr public.practices; st public.settings; r text; cap int; w public.signups; price jsonb; auto boolean;
        until_ timestamptz; label text; bucket bigint;
begin
  select * into pr from public.practices where id = p_practice for update;   -- one change to this list at a time
  if not found or pr.cancelled or pr.starts_at <= now() then return; end if;
  for bucket in
    select distinct hashtextextended(
      user_id::text || ':' || to_char(pr.starts_at at time zone 'America/Los_Angeles', 'YYYY-MM'), 0
    ) from public.signups where practice_id = p_practice and status = 'waitlist'
    order by 1
  loop
    perform pg_advisory_xact_lock(bucket);
  end loop;
  select * into st from public.settings;
  auto := pr.starts_at - now() > make_interval(hours => st.auto_promote_hours);
  until_ := least(public.shift_counting(now(), st.promo_hold_minutes), pr.starts_at);
  label := public.session_label(p_practice);
  foreach r in array array['field', 'goalie'] loop
    cap := case r when 'goalie' then pr.goalie_cap else pr.field_cap end;
    while public.spots_taken(p_practice, r) < cap loop
      -- 022: someone who owes for a session is passed over; they keep their place and are next once it is paid.
      select * into w from public.signups
        where practice_id = p_practice and role = r and status = 'waitlist' and not public.owes(user_id)
        order by created_at, id limit 1 for update skip locked;
      exit when not found;
      -- 019: an automatic promotion can use a membership practice, so it takes its turn like a signup does.
      perform public.lock_membership_bucket(w.user_id, pr.starts_at);
      price := public.pricing_for(w.user_id, p_practice);
      if price ->> 'via' = 'blocked' then
        update public.signups set status = 'cancelled', cancelled_at = now(), cancel_reason = 'blocked' where id = w.id;
      elsif auto and price ->> 'via' <> 'stripe' then
        update public.signups set status = 'confirmed', paid_via = price ->> 'via', amount_cents = 0, promoted_at = now(),
          hold_expires_at = null, credit_id = (price ->> 'credit_id')::uuid where id = w.id;
        perform public.queue_email(w.user_id, 'promoted', 'You''re in: ' || label,
          'A spot opened and you are now signed up for ' || label || '.' || chr(10) || chr(10)
          || 'Can''t make it? Cancel here: ' || st.site_url || '/#practice-' || p_practice, p_practice);
      else
        update public.signups set status = 'pending', amount_cents = case when price ->> 'via' = 'stripe' then (price ->> 'amount')::int else 0 end,
          promoted_at = now(), hold_expires_at = until_ where id = w.id;
        perform public.queue_email(w.user_id, 'promoted', 'A spot opened: ' || label,
          'A spot opened for ' || label || '. It is yours if you claim it'
          || case when price ->> 'via' = 'stripe' then ' and pay' else '' end
          || ' by ' || to_char(until_ at time zone 'America/Los_Angeles', 'FMHH12:MI AM "on" FMDay') || '.' || chr(10) || chr(10)
          || 'Claim it here: ' || st.site_url || '/#practice-' || p_practice, p_practice);
      end if;
    end loop;
  end loop;
end;
$$;

--
-- Name: prune_app_errors(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prune_app_errors() RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare n bigint;
begin
  delete from public.app_errors where last_at < now() - interval '90 days';
  get diagnostics n = row_count;
  return n;
end;
$$;

--
-- Name: prune_booking_checkout_requests(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prune_booking_checkout_requests() RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  update public.booking_checkout_reservations set params=null
    where params is not null and created_at <= clock_timestamp() - interval '24 hours';
$$;

--
-- Name: prune_old_records(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prune_old_records() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare n bigint; gone jsonb := '{}'::jsonb;
begin
  delete from public.email_outbox where created_at < now() - interval '90 days';
  get diagnostics n = row_count; gone := gone || jsonb_build_object('emails', n);
  delete from public.push_outbox where created_at < now() - interval '90 days';
  get diagnostics n = row_count; gone := gone || jsonb_build_object('phone_alerts', n);
  delete from public.discount_code_tries where tried_at < now() - interval '30 days';
  get diagnostics n = row_count; gone := gone || jsonb_build_object('discount_code_tries', n);
  delete from public.activity_log where at < now() - interval '2 years';
  get diagnostics n = row_count; gone := gone || jsonb_build_object('activity_log', n);
  -- pg_cron's own log, which nothing else trims. It only exists where pg_cron does.
  if to_regclass('cron.job_run_details') is not null then
    execute $q$ delete from cron.job_run_details where start_time < now() - interval '14 days' $q$;
    get diagnostics n = row_count; gone := gone || jsonb_build_object('job_runs', n);
  end if;
  return gone;
end;
$_$;

--
-- Name: prune_teamup_imports(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prune_teamup_imports() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
declare removed int;
begin
  delete from teamup.import_runs
  where (status in ('staging', 'queued', 'publishing') and created_at < now() - interval '1 day')
     or created_at < now() - interval '30 days';
  get diagnostics removed = row_count;
  return removed;
end;
$$;

--
-- Name: public_schedule(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.public_schedule(p_days integer DEFAULT 28) RETURNS TABLE(id uuid, kind text, name text, title text, address text, starts_at timestamp with time zone, ends_at timestamp with time zone, opens_at timestamp with time zone, fee_cents integer, field_cap integer, goalie_cap integer, field_taken integer, goalie_taken integer, waiting integer, cancelled boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select p.id, p.kind, p.name, p.title, p.address, p.starts_at, p.ends_at, p.opens_at, p.fee_cents,
         p.field_cap, p.goalie_cap,
         (select count(*) from public.signups s where s.practice_id = p.id and s.role = 'field' and s.status in ('pending', 'confirmed'))::int,
         (select count(*) from public.signups s where s.practice_id = p.id and s.role = 'goalie' and s.status in ('pending', 'confirmed'))::int,
         (select count(*) from public.signups s where s.practice_id = p.id and s.status = 'waitlist')::int,
         p.cancelled
  from public.practices p
  where p.ends_at > now()
    and p.starts_at < now() + make_interval(days => least(greatest(coalesce(p_days, 28), 1), 90))
    and coalesce(p.eligibility, 'everyone') = 'everyone'
  order by p.starts_at, p.id;
$$;

--
-- Name: push_batch(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.push_batch(p_limit integer DEFAULT 50) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare out jsonb;
begin
  update public.push_outbox o set attempts = greatest(o.attempts, 5),
      last_error = case when o.created_at < now() - interval '6 hours' then 'Too old to send.' else
        'No device to send to.' end
    where o.sent_at is null and o.attempts < 5
      and (o.created_at < now() - interval '6 hours'
           or not exists (select 1 from public.push_subscriptions s where s.user_id = o.user_id));
  with picked as (
    select id from public.push_outbox
    where sent_at is null and attempts < 5 and (taken_at is null or taken_at < now() - interval '2 minutes')
    order by (kind = 'pool_closure') desc, id limit least(greatest(coalesce(p_limit, 50), 1), 200)
    for update skip locked
  ), taken as (
    update public.push_outbox o set attempts = o.attempts + 1, taken_at = now() from picked where o.id = picked.id
      returning o.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'body', t.body, 'url', t.url,
           'subscriptions', (select coalesce(jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh,
             'auth', s.auth)), '[]'::jsonb)
                             from public.push_subscriptions s where s.user_id = t.user_id)) order by (t.kind =
                               'pool_closure') desc, t.id), '[]'::jsonb)
    into out from taken t;
  return out;
end;
$$;

--
-- Name: push_done(bigint, boolean, text, text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.push_done(p_id bigint, p_ok boolean, p_error text, p_gone_endpoints text[]) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  delete from public.push_subscriptions where endpoint = any (coalesce(p_gone_endpoints, '{}'));
  update public.push_outbox set sent_at = case when p_ok then now() end, last_error = left(p_error, 500), taken_at = null
    where id = p_id;
end;
$$;

--
-- Name: queue_email(uuid, text, text, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.queue_email(p_user uuid, p_kind text, p_subject text, p_body text, p_practice uuid DEFAULT NULL::uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  insert into public.email_outbox (user_id, to_email, kind, subject, body, practice_id)
  select p.id, p.email, p_kind, p_subject, p_body, p_practice from public.profiles p where p.id = p_user and p.email <> '';
$$;

--
-- Name: queue_membership_reminders(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.queue_membership_reminders() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare r record; n int := 0; url text;
  ends text;
begin
  select site_url into url from public.settings;
  -- 005: memberships that do not renew by itself (TeamUp, the annual plan), 14 days before they end.
  for r in
    select m.user_id, m.current_period_end, pl.name from public.memberships m join public.plans pl on pl.id = m.plan_id
    where m.status = 'active' and m.stripe_subscription_id is null and pl.billing <> 'coach'
      and m.current_period_end is not null and m.reminded_at is null
      and m.current_period_end > now() and m.current_period_end <= now() + interval '14 days'
    for update of m
  loop
    perform public.queue_email(r.user_id, 'membership_ending', 'Your SF Tsunami membership ends soon',
      'Your ' || r.name || ' membership ends on '
      || to_char((r.current_period_end - interval '1 second') at time zone 'America/Los_Angeles', 'FMDay, Mon FMDD') || '.'
      || chr(10) || chr(10) || 'Renew in the app; a renewal starts when this one ends: ' || url || '/#account');
    update public.memberships set reminded_at = now() where user_id = r.user_id;
    n := n + 1;
  end loop;
  -- A subscription that will not renew because its discount code ended: 14 days before it ends.
  for r in
    select m.user_id, m.current_period_end, pl.name, c.code from public.memberships m
      join public.plans pl on pl.id = m.plan_id join public.discount_codes c on c.id = m.discount_code_id
    where m.stripe_subscription_id is not null and m.status in ('active', 'trialing', 'past_due') and m.cancel_at_period_end
      and m.reminded_at is null and m.current_period_end > now() and m.current_period_end <= now() + interval '14 days'
      and not public.code_live_at(c, m.current_period_end)
    for update of m
  loop
    ends := to_char(r.current_period_end at time zone 'America/Los_Angeles', 'FMDay, Mon FMDD');
    perform public.queue_email(r.user_id, 'membership_code_ending', 'Your SF Tsunami membership ends ' || ends,
      'Your ' || r.name || ' membership ends on ' || ends || '. It was discounted with the code ' || r.code
      || ', which has ended, so it will not renew by itself.' || chr(10) || chr(10)
      || 'To keep your membership, renew in the app at full price or with a new code. A renewal starts when this one ends: '
      || url || '/#account');
    update public.memberships set reminded_at = now() where user_id = r.user_id;
    n := n + 1;
  end loop;
  -- ...and once it has ended (unless they have already renewed: a renewal replaces this membership).
  for r in
    select m.user_id, m.stripe_subscription_id, pl.name, c.code from public.memberships m
      join public.plans pl on pl.id = m.plan_id join public.discount_codes c on c.id = m.discount_code_id
    where m.stripe_subscription_id is not null and m.ended_notice_sub is distinct from m.stripe_subscription_id
      and (m.status = 'canceled' or m.current_period_end <= now())
      and m.current_period_end > now() - interval '7 days' and not public.code_live_at(c, m.current_period_end)
    for update of m
  loop
    perform public.queue_email(r.user_id, 'membership_code_ended', 'Your SF Tsunami membership has ended',
      'Your ' || r.name || ' membership has ended. It was discounted with the code ' || r.code || ', which has ended.'
      || chr(10) || chr(10) || 'Renew in the app at full price or with a new code: ' || url || '/#account');
    update public.memberships set ended_notice_sub = r.stripe_subscription_id where user_id = r.user_id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

--
-- Name: queue_push(uuid, text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.queue_push(p_user uuid, p_kind text, p_title text, p_body text, p_url text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  insert into public.push_outbox (user_id, kind, title, body, url)
  select p_user, p_kind, left(p_title, 120), left(coalesce(p_body, ''), 240), coalesce(p_url, '/')
  where exists (select 1 from public.push_subscriptions where user_id = p_user);
$$;

--
-- Name: record_cancellation_refund_pending(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_cancellation_refund_pending(p_signup uuid, p_intent text, p_refund text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform 1 from public.payments
    where stripe_id = p_intent and signup_id = p_signup and kind <> 'refund' for no key update;
  if not found then return; end if;

  update public.signups set refund_status = 'pending', pending_cancellation_refund_id = p_refund,
      pending_cancellation_refund_checked_at = clock_timestamp()
    where id = p_signup and stripe_payment_intent = p_intent and status = 'cancelled'
      and refunded_at is null and refund_owed_cents > public.refunded_so_far(p_intent)
      and not exists (select 1 from public.payments where stripe_id = p_refund)
      and not exists (select 1 from public.refund_failures where refund_id = p_refund);
end;
$$;

--
-- Name: record_discount_use(uuid, text, uuid, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_discount_use(p_user uuid, p_customer text, p_code uuid, p_ref text, p_plan uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare uid uuid; pl public.plans; c public.discount_codes;
begin
  uid := public.user_for_stripe(p_user, p_customer);
  select * into c from public.discount_codes where id = p_code;
  select * into pl from public.plans where id = p_plan;
  if uid is null or c.id is null then return jsonb_build_object('ok', false); end if;
  insert into public.discount_uses (code_id, user_id, ref, plan_id, amount_off_cents)
    values (c.id, uid, p_ref, pl.id, coalesce(pl.amount_cents - public.discounted(pl.amount_cents, c.percent_off), 0))
    on conflict (ref) do nothing;
  return jsonb_build_object('ok', true);
end;
$$;

--
-- Name: record_membership_checkout_refund(text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_membership_checkout_refund(p_session text, p_refund text, p_state text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare state text := public.merge_checkout_refund_state(p_refund,p_state);
begin
  update public.membership_checkout_attempts
    set status = case when state='succeeded' then 'refunded' when state in ('failed','canceled') then 'failed' else 'processing' end,
      refund_id=p_refund, refund_state=state, updated_at=now()
    where session_id=p_session and status <> 'confirmed';
end;
$$;

--
-- Name: record_membership_invoice(uuid, text, text, integer, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_membership_invoice(p_user uuid, p_customer text, p_invoice text, p_amount integer, p_receipt text, p_description text, p_intent text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare uid uuid;
begin
  -- The invoice is paid, whoever it belongs to: its failure, if any, is resolved.
  update public.payment_failures set status = 'paid', resolved_at = coalesce(resolved_at, now()), next_attempt_at = null
  where stripe_invoice_id = p_invoice and status <> 'paid';
  uid := coalesce(public.user_for_stripe(p_user, p_customer),
                  (select user_id from public.payment_failures where stripe_invoice_id = p_invoice));
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'unknown_user'); end if;
  if p_amount <= 0 then return jsonb_build_object('ok', true, 'skipped', true); end if;
  insert into public.payments (user_id, kind, description, amount_cents, stripe_id, receipt_url, payment_intent)
    values (uid, 'membership', coalesce(nullif(p_description, ''), 'Membership'), p_amount, p_invoice, p_receipt, p_intent)
    on conflict (stripe_id) do update set payment_intent = coalesce(public.payments.payment_intent, excluded.payment_intent);
  return jsonb_build_object('ok', true);
end;
$$;

--
-- Name: record_membership_once(uuid, text, uuid, text, text, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_membership_once(p_user uuid, p_customer text, p_plan uuid, p_session text, p_intent text, p_amount integer, p_receipt text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare uid uuid; pl public.plans; terms jsonb; start_ timestamptz; end_ timestamptz;
begin
  uid := public.user_for_stripe(p_user, p_customer);
  if uid is null then
    if exists (select 1 from public.payments where stripe_id = p_intent) then
      return jsonb_build_object('ok', true, 'already', true);
    end if;
    update public.membership_checkout_attempts set rejected = true where session_id = p_session;
    return jsonb_build_object('ok', false, 'reason', 'unknown_user');
  end if;
  perform public.lock_member(uid);
  if exists (select 1 from public.payments where stripe_id = p_intent) then
    update public.payments set checkout_session_id = coalesce(checkout_session_id, p_session) where stripe_id = p_intent;
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  perform 1 from public.profiles where id = uid and closed_at is null for share;
  if not found then
    update public.membership_checkout_attempts set rejected = true where session_id = p_session;
    return jsonb_build_object('ok', false, 'reason', 'unknown_user');
  end if;
  if exists (select 1 from public.membership_checkout_attempts where session_id = p_session and rejected) then
    return jsonb_build_object('ok', false, 'reason', 'already_refused');
  end if;
  select * into pl from public.plans where id = p_plan and billing = 'once';
  if not found then
    update public.membership_checkout_attempts set rejected = true where session_id = p_session;
    return jsonb_build_object('ok', false, 'reason', 'not_a_one_time_plan');
  end if;
  perform 1 from public.memberships where user_id = uid for update;
  terms := public.membership_purchase_terms(uid, p_plan);
  if terms ->> 'problem' is not null and (terms ->> 'problem') <> 'That plan is not available.' then
    update public.membership_checkout_attempts set rejected = true where session_id = p_session;
    return jsonb_build_object('ok', false, 'reason', 'conflict', 'detail', terms ->> 'problem');
  end if;
  start_ := greatest(now(), coalesce((terms ->> 'starts_at')::timestamptz, now()));
  end_ := start_ + make_interval(days => pl.duration_days);
  insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end,
                                  cancel_at_period_end, source, reminded_at, updated_at)
    values (uid, pl.id, null, 'active', end_, true, 'once', null, now())
  on conflict (user_id) do update set plan_id = excluded.plan_id, stripe_subscription_id = null, status = 'active',
    current_period_end = excluded.current_period_end, cancel_at_period_end = true, source = 'once', note = '',
    reminded_at = null, updated_at = now();
  insert into public.payments (user_id, kind, description, amount_cents, stripe_id, receipt_url,
                               payment_intent, checkout_session_id)
    values (uid, 'membership',
            pl.name || ' membership, ' || to_char(start_ at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY') || ' to '
              || to_char((end_ - interval '1 second') at time zone 'America/Los_Angeles', 'Mon FMDD, YYYY'),
            p_amount, p_intent, p_receipt, p_intent, p_session)
  on conflict (stripe_id) do update set checkout_session_id = coalesce(public.payments.checkout_session_id, excluded.checkout_session_id);
  perform public.membership_activated(uid);
  return jsonb_build_object('ok', true, 'user_id', uid, 'starts', start_, 'ends', end_);
end;
$$;

--
-- Name: record_money_check(timestamp with time zone, integer, jsonb, jsonb, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_money_check(p_since timestamp with time zone, p_days integer, p_charges jsonb, p_undelivered jsonb, p_ran_by uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  c jsonb; pay public.payments; app_refunded int; problems jsonb := '[]'::jsonb; matched uuid[] := '{}';
  other int := 0; fees int := 0; checked int := 0; r record; types text; n int; check_id bigint; sid text;
  day_of text;
begin
  for c in select value from jsonb_array_elements(coalesce(p_charges, '[]'::jsonb)) loop
    if coalesce(c ->> 'application', '') <> '' then other := other + 1; continue; end if;
    checked := checked + 1;
    sid := coalesce(c ->> 'payment_intent', c ->> 'id');
    day_of := to_char(to_timestamp((c ->> 'created')::bigint) at time zone 'America/Los_Angeles', 'Mon FMDD');
    select * into pay from public.payments p
      where p.kind <> 'refund'
        and (p.stripe_id in (c ->> 'payment_intent', c ->> 'invoice', c ->> 'id') or p.payment_intent = c ->> 'payment_intent')
      order by p.created_at limit 1;
    if not found then
      if not exists (select 1 from public.money_check_reviewed where stripe_id = sid) then
        problems := problems || jsonb_build_object('kind', 'missing_in_app', 'stripe_id', sid, 'amount', (c ->> 'amount')::int,
          'message', 'Stripe took ' || public.fmt_money((c ->> 'amount')::int)
            || coalesce(' from ' || nullif(c ->> 'email', ''), '') || ' on ' || day_of
            || coalesce(' (' || nullif(c ->> 'description', '') || ')', '') || ', but the app has no record of it.');
      end if;
      continue;
    end if;
    matched := matched || pay.id;
    if pay.amount_cents <> (c ->> 'amount')::int and not exists (select 1 from public.money_check_reviewed where stripe_id = sid) then
      problems := problems || jsonb_build_object('kind', 'amount_differs', 'stripe_id', sid, 'payment_id', pay.id,
        'message', 'Stripe took ' || public.fmt_money((c ->> 'amount')::int) || ' for "' || pay.description || '" on ' || day_of
          || ', but the app recorded ' || public.fmt_money(pay.amount_cents) || '.');
    end if;
    select coalesce(-sum(amount_cents), 0) into app_refunded from public.payments where kind = 'refund' and refund_for = pay.stripe_id;
    if app_refunded <> coalesce((c ->> 'refunded')::int, 0) and not exists (select 1 from public.money_check_reviewed where stripe_id = sid) then
      problems := problems || jsonb_build_object('kind', 'refund_differs', 'stripe_id', sid, 'payment_id', pay.id,
        'message', 'Stripe has refunded ' || public.fmt_money(coalesce((c ->> 'refunded')::int, 0)) || ' of "' || pay.description
          || '" (' || public.person_name(pay.user_id) || '), but the app shows ' || public.fmt_money(app_refunded) || ' refunded.');
    end if;
    if c ->> 'fee' is not null and pay.fee_cents is distinct from (c ->> 'fee')::int then
      update public.payments set fee_cents = (c ->> 'fee')::int where id = pay.id;
      fees := fees + 1;
    end if;
  end loop;

  -- Recorded here, but no matching charge in Stripe. Stripe's list starts a day earlier than this, so a payment the
  -- webhook recorded late still finds its charge; the last few minutes are left for the next check.
  for r in
    select p.* from public.payments p
    where p.kind <> 'refund' and p.stripe_id is not null and p.amount_cents > 0
      and p.created_at >= p_since and p.created_at < now() - interval '10 minutes'
      and not (p.id = any (matched))
      and not exists (select 1 from public.money_check_reviewed v where v.stripe_id in (p.stripe_id, p.payment_intent))
  loop
    problems := problems || jsonb_build_object('kind', 'missing_in_stripe', 'stripe_id', r.stripe_id, 'payment_id', r.id,
      'message', 'The app recorded ' || public.fmt_money(r.amount_cents) || ' from ' || public.person_name(r.user_id) || ' on '
        || to_char(r.created_at at time zone 'America/Los_Angeles', 'Mon FMDD') || ' ("' || r.description
        || '"), but Stripe shows no such charge.');
  end loop;

  n := jsonb_array_length(coalesce(p_undelivered, '[]'::jsonb));
  if n > 0 then
    select string_agg(distinct value ->> 'type', ', ') into types from jsonb_array_elements(p_undelivered);
    problems := problems || jsonb_build_object('kind', 'undelivered', 'count', n,
      'message', 'Stripe could not deliver ' || n || case when n = 1 then ' update' else ' updates' end
        || ' to the app (' || types || '). A payment, refund or membership change may be missing; Stripe keeps retrying for 3 days.');
  end if;

  insert into public.money_checks (ran_by, days, charges_checked, other_apps, fees_updated, problems)
    values (p_ran_by, p_days, checked, other, fees, problems) returning id into check_id;
  return jsonb_build_object('id', check_id, 'checked', checked, 'other_apps', other, 'fees_updated', fees, 'problems', problems);
end;
$$;

--
-- Name: record_pack_refund(uuid, uuid, text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_pack_refund(p_purchase uuid, p_actor uuid, p_refund text, p_card integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pp public.pack_purchases; q jsonb; uid uuid;
begin
  select user_id into uid from public.pack_purchases where id = p_purchase;
  if uid is null then raise exception 'No such pack.'; end if;
  perform public.lock_account_credit(uid);       -- the same order as buying: this lock, then the row
  select * into pp from public.pack_purchases where id = p_purchase for update;
  if pp.status = 'refunded' then
    return jsonb_build_object('already', true, 'card_cents', pp.refund_cents, 'credit_cents', pp.refund_credit_cents,
                              'sessions', pp.refunded_sessions);
  end if;
  if pp.refund_plan_sessions is null or p_card is distinct from pp.refund_plan_cents
     or (p_card > 0 and p_refund is null) then
    raise exception 'The card refund does not match the reserved pack refund.';
  end if;
  q := public.pack_refund_quote(p_purchase);
  if q ->> 'problem' is not null then raise exception '%', q ->> 'problem'; end if;
  if p_refund is not null and coalesce(p_card, 0) > 0 then
    perform public.record_payment_refund((q ->> 'payment_id')::uuid, p_refund, p_card);
  end if;
  return public.pack_refund_finish(p_purchase, p_actor, coalesce(p_card, 0), p_refund, 0, pp.refund_plan_credit_cents, pp.refund_plan_sessions);
end;
$$;

--
-- Name: record_payment_failed(uuid, text, text, text, uuid, integer, integer, timestamp with time zone, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_payment_failed(p_user uuid, p_customer text, p_invoice text, p_sub text, p_plan uuid, p_amount integer, p_attempts integer, p_next_attempt timestamp with time zone, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare uid uuid; f public.payment_failures; pl public.plans; url text;
begin
  -- Older Stripe API versions leave the subscription's metadata off the invoice: the subscription id finds the member.
  uid := coalesce(public.user_for_stripe(p_user, p_customer),
                  (select user_id from public.memberships where stripe_subscription_id = p_sub and p_sub is not null));
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'unknown_user'); end if;
  select * into pl from public.plans
  where id = coalesce(p_plan, (select plan_id from public.memberships where user_id = uid and stripe_subscription_id = p_sub));
  insert into public.payment_failures (stripe_invoice_id, user_id, stripe_subscription_id, plan_id, amount_cents, attempts,
                                       next_attempt_at, reason)
    values (p_invoice, uid, p_sub, pl.id, coalesce(p_amount, 0), greatest(coalesce(p_attempts, 1), 1), p_next_attempt, p_reason)
    on conflict (stripe_invoice_id) do update set
      last_failed_at = case when excluded.attempts > public.payment_failures.attempts then now() else public.payment_failures.last_failed_at end,
      attempts = greatest(public.payment_failures.attempts, excluded.attempts),
      next_attempt_at = case when excluded.attempts >= public.payment_failures.attempts then excluded.next_attempt_at
                             else public.payment_failures.next_attempt_at end,
      reason = coalesce(excluded.reason, public.payment_failures.reason),
      plan_id = coalesce(public.payment_failures.plan_id, excluded.plan_id)
    returning * into f;
  if f.status = 'retrying' and f.emailed_at is null then
    select site_url into url from public.settings;
    perform public.queue_email(uid, 'payment_failed', 'Your SF Tsunami membership payment did not go through',
      'We could not take the ' || to_char(f.amount_cents / 100.0, 'FM$999,990.00') || ' payment for your '
      || coalesce(pl.name, '') || ' membership' || coalesce(' (' || f.reason || ')', '') || '. '
      || case when f.next_attempt_at is not null then 'Stripe will try again over the next week or two. '
              else 'Stripe will not try again by itself, so please pay it from Manage billing. ' end
      || 'Your membership stops covering practices a day after a payment fails, and covers them again as soon '
      || 'as a payment goes through.' || chr(10) || chr(10)
      || 'Update your card or bank account: ' || coalesce(url, '') || '/#account (Manage billing).');
    update public.payment_failures set emailed_at = now() where id = f.id;
  end if;
  return jsonb_build_object('ok', true, 'user_id', uid, 'status', f.status, 'attempts', f.attempts);
end;
$_$;

--
-- Name: record_payment_refund(uuid, text, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_payment_refund(p_payment uuid, p_refund text, p_amount integer, p_request_id text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pay public.payments;
begin
  select * into pay from public.payments where id = p_payment for no key update;
  if not found then return; end if;
  insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
    values (pay.user_id, pay.signup_id, 'refund', 'Refund: ' || pay.description,
            -abs(p_amount), p_refund, pay.stripe_id)
    on conflict (stripe_id) do nothing;
  if exists (select 1 from public.refund_failures where refund_id = p_refund) then
    raise exception 'This refund failed in Stripe, so the money did not go back.';
  end if;
  update public.coach_refund_attempts
    set status = 'succeeded',
        stripe_refund_id = coalesce(stripe_refund_id, p_refund),
        updated_at = now()
    where payment_id = pay.id
      and (request_id = p_request_id or stripe_refund_id = p_refund)
      and status in ('reserved', 'pending');
  if pay.kind = 'drop_in' and public.refunded_so_far(pay.stripe_id) >= pay.amount_cents then
    update public.signups set refunded_at = coalesce(refunded_at, now()), refund_id = coalesce(refund_id, p_refund),
        refund_status = 'refunded'
      where id = pay.signup_id and stripe_payment_intent = pay.stripe_id;
  end if;
end;
$$;

--
-- Name: record_refund(uuid, text, integer, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_refund(p_signup uuid, p_refund text, p_amount integer, p_ok boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups; d text;
begin
  select * into s from public.signups where id = p_signup;
  if not found then return; end if;
  if p_ok then
    select description into d from public.payments where stripe_id = s.stripe_payment_intent for no key update;
    if exists (select 1 from public.refund_failures where refund_id = p_refund) then return; end if;
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
      values (s.user_id, s.id, 'refund', 'Refund: ' || coalesce(d, 'practice'), -abs(p_amount), p_refund, s.stripe_payment_intent)
      on conflict (stripe_id) do nothing;
    if not exists (select 1 from public.refund_failures where refund_id = p_refund) then
      update public.signups set refunded_at = coalesce(refunded_at, now()), refund_id = coalesce(refund_id, p_refund),
        refund_status = 'refunded', pending_cancellation_refund_id = null, pending_cancellation_refund_checked_at = null where id = p_signup;
    end if;
  else
    update public.signups set refund_status = 'failed' where id = p_signup and refund_status is distinct from 'pending';
  end if;
end;
$$;

--
-- Name: record_refund_failed(text, text, integer, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_refund_failed(p_refund text, p_intent text, p_amount integer, p_reason text, p_meta jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  pay public.payments;
  pack public.pack_purchases;
  back int;
  unposted_cancellation boolean;
  unposted_coach boolean;
begin
  select * into pay from public.payments p
    where p.kind <> 'refund' and (p.stripe_id = p_intent or p.payment_intent = p_intent
      or p.stripe_id = (select r.refund_for from public.payments r where r.stripe_id = p_refund and r.kind = 'refund'))
    order by p.created_at limit 1;

  if pay.id is null then
    if not (coalesce(p_meta, '{}') ?| array['signup_id', 'payment_id', 'pack_purchase_id']
            or coalesce(p_meta ->> 'kind', '') in ('membership_once', 'pack')) then
      return jsonb_build_object('known', false);
    end if;
    insert into public.refund_failures (refund_id, payment_intent, amount_cents, reason)
      values (p_refund, p_intent, p_amount, p_reason) on conflict (refund_id) do nothing;
    if not found then return jsonb_build_object('known', true, 'already', true); end if;
    perform public.log_action(null, 'refund_failed', null, null,
      'A ' || public.fmt_money(p_amount) || ' refund failed: ' || public.refund_failed_why(p_reason),
      jsonb_build_object('refund', p_refund, 'amount', p_amount, 'reason', p_reason));
    return jsonb_build_object('known', true, 'already', false);
  end if;

  if pay.kind = 'pack' then
    select * into pack from public.pack_purchases where payment_intent = pay.stripe_id for update;
  end if;
  perform 1 from public.payments where id = pay.id for no key update;

  if exists (select 1 from public.refund_failures where refund_id = p_refund) then
    return jsonb_build_object('known', true, 'already', true);
  end if;

  select exists (
    select 1 from public.signups s where s.id = pay.signup_id and s.status = 'cancelled'
      and s.stripe_payment_intent = pay.stripe_id and s.refund_owed_cents > 0
      and (s.pending_cancellation_refund_id = p_refund or p_meta ->> 'signup_id' = s.id::text)
  ) and not exists (select 1 from public.payments where stripe_id = p_refund) into unposted_cancellation;

  select exists (
    select 1 from public.coach_refund_attempts a
    where a.payment_id = pay.id and a.status in ('reserved', 'pending', 'failed')
      and (a.stripe_refund_id = p_refund or a.request_id = p_meta ->> 'request_id')
  ) and not exists (select 1 from public.payments where stripe_id = p_refund) into unposted_coach;

  if not unposted_cancellation and not unposted_coach then
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
      values (pay.user_id, pay.signup_id, 'refund', 'Refund: ' || pay.description,
            -abs(p_amount), p_refund, pay.stripe_id)
      on conflict (stripe_id) do nothing;
  end if;

  back := least(public.refunded_so_far(pay.stripe_id), pay.amount_cents);
  insert into public.refund_failures (refund_id, payment_id, payment_intent, amount_cents, reason, back_cents)
    values (p_refund, pay.id, p_intent, p_amount, p_reason, case when pack.status is distinct from 'paid' then back end)
    on conflict (refund_id) do nothing;
  if not found then return jsonb_build_object('known', true, 'already', true); end if;

  if not unposted_cancellation and not unposted_coach then
    insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
      values (pay.user_id, pay.signup_id, 'refund', 'Refund failed: ' || pay.description, abs(p_amount),
              p_refund || '-failed', pay.stripe_id);
  end if;

  update public.coach_refund_attempts
    set status = 'failed',
        stripe_refund_id = coalesce(stripe_refund_id, p_refund),
        error_message = left(coalesce(p_reason, 'failed'), 300),
        updated_at = now()
    where payment_id = pay.id
      and (stripe_refund_id = p_refund or request_id = p_meta ->> 'request_id')
      and status in ('reserved', 'pending', 'succeeded');

  update public.signups set refunded_at = null, refund_id = null, refund_status = 'failed',
    pending_cancellation_refund_id = null, pending_cancellation_refund_checked_at = null
    where id = pay.signup_id and stripe_payment_intent = pay.stripe_id
      and (refunded_at is not null or (status = 'cancelled' and refund_owed_cents > 0))
      and public.refunded_so_far(pay.stripe_id) < coalesce(refund_owed_cents, amount_cents);

  if pack.status = 'paid' then
    perform public.release_failed_pack_refund(pack.id, p_meta ->> 'pack_refund_key');
  elsif pack.stripe_refund_id = p_refund then
    update public.pack_purchases set refund_cents = greatest(refund_cents - p_amount, 0), stripe_refund_id = null
      where id = pack.id;
  end if;

  perform public.log_action(null, 'refund_failed', pay.user_id,
    (select practice_id from public.signups where id = pay.signup_id),
    public.fmt_money(p_amount) || ' refund to ' || public.person_name(pay.user_id) || ' failed: '
      || public.refund_failed_why(p_reason) || ' (' || pay.description || ')',
    jsonb_build_object('payment_id', pay.id, 'refund', p_refund, 'amount', p_amount, 'reason', p_reason));
  return jsonb_build_object('known', true, 'already', false);
end;
$$;

--
-- Name: record_refund_for_intent(text, text, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_refund_for_intent(p_intent text, p_refund text, p_amount integer, p_request_id text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pay public.payments;
begin
  select * into pay from public.payments
  where kind <> 'refund' and (stripe_id = p_intent or payment_intent = p_intent)
  order by created_at limit 1 for no key update;
  if not found or exists (select 1 from public.refund_failures where refund_id = p_refund) then return; end if;
  insert into public.payments (user_id, signup_id, kind, description, amount_cents, stripe_id, refund_for)
    values (pay.user_id, pay.signup_id, 'refund', 'Refund: ' || pay.description,
            -abs(p_amount), p_refund, pay.stripe_id)
    on conflict (stripe_id) do nothing;
  update public.coach_refund_attempts
    set status = 'succeeded',
        stripe_refund_id = coalesce(stripe_refund_id, p_refund),
        updated_at = now()
    where payment_id = pay.id
      and (stripe_refund_id = p_refund or (request_id = p_request_id and amount_cents = abs(p_amount)))
      and status in ('reserved', 'pending');
  if pay.kind = 'drop_in' then
    update public.signups
      set refunded_at = coalesce(refunded_at, now()), refund_id = coalesce(refund_id, p_refund),
          refund_status = 'refunded',
          pending_cancellation_refund_id = null, pending_cancellation_refund_checked_at = null
      where id = pay.signup_id and stripe_payment_intent = p_intent
        and public.refunded_so_far(pay.stripe_id) >=
          case when status = 'cancelled' and refund_owed_cents > 0 then refund_owed_cents else pay.amount_cents end;
    if not found then
      update public.signups set pending_cancellation_refund_id = null,
        pending_cancellation_refund_checked_at = null, refund_status = null
        where id = pay.signup_id and pending_cancellation_refund_id = p_refund and refund_status = 'pending';
    end if;
  end if;
end;
$$;

--
-- Name: record_refund_refused(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_refund_refused(p_signup uuid, p_try integer) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  update public.signups set refund_status = 'failed', refund_tries = p_try + 1
    where id = p_signup and refund_tries = p_try and refunded_at is null;
$$;

--
-- Name: record_rejected_pack_checkout(uuid, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_rejected_pack_checkout(p_purchase uuid, p_intent text, p_refund text, p_state text DEFAULT 'succeeded'::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare state text := public.merge_checkout_refund_state(p_refund,p_state);
begin
  update public.rejected_pack_checkouts set refund_id=p_refund, refund_state=state
    where purchase_id=p_purchase and payment_intent=p_intent;
end;
$$;

--
-- Name: record_signup_checkout_refund(text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_signup_checkout_refund(p_session text, p_refund text, p_state text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform public.merge_checkout_refund_state(p_refund, p_state);
  update public.signup_checkout_attempts set refund_id = p_refund
    where session_id = p_session and (refund_id is null or refund_id = p_refund);
end;
$$;

--
-- Name: record_treasurer_payout_days(date, date, boolean, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_treasurer_payout_days(p_start date, p_end date, p_live boolean, p_days jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform public.treasurer_check_range(p_start, p_end);
  insert into public.treasurer_payout_days (day, live, cents)
    select d.day, p_live, coalesce((p_days ->> d.day::text)::bigint, 0)
    from (select p_start + i as day from generate_series(0, p_end - p_start) i) d
  on conflict (day, live) do update set cents = excluded.cents, synced_at = excluded.synced_at;
end;
$$;

--
-- Name: refund_failed_left(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refund_failed_left(p_payment uuid) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select greatest(coalesce((select max(f.back_cents) from public.refund_failures f where f.payment_id = p.id), 0)
                  - public.refunded_so_far(p.stripe_id), 0)
  from public.payments p where p.id = p_payment;
$$;

--
-- Name: refund_failed_why(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refund_failed_why(p_reason text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select case p_reason
    when 'expired_or_canceled_card' then 'the card has expired or was canceled'
    when 'lost_or_stolen_card' then 'the card was lost or stolen'
    when 'declined' then 'the bank declined it'
    when 'insufficient_funds' then 'the club''s Stripe balance stayed too low to pay it'
    when 'charge_for_pending_refund_disputed' then 'they disputed the payment with their bank'
    when 'merchant_request' then 'it was canceled in Stripe'
    when 'canceled' then 'it was canceled in Stripe'
    else 'the bank did not say why' end;
$$;

--
-- Name: refunded_so_far(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refunded_so_far(p_intent text) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select (coalesce((select -sum(amount_cents) from public.payments where kind = 'refund' and refund_for = p_intent), 0)
        + coalesce((select sum(ac.cents) from public.account_credit ac join public.payments p on p.id = ac.payment_id
                    where p.stripe_id = p_intent and ac.reason = 'refund'), 0))::int;
$$;

--
-- Name: refunds_due(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refunds_due(p_signup uuid DEFAULT NULL::uuid) RETURNS TABLE(signup_id uuid, payment_intent text, amount_cents integer, failed boolean, cancelled_at timestamp with time zone, tries integer)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select s.id, s.stripe_payment_intent, s.refund_owed_cents - r.back, coalesce(s.refund_status = 'failed', false), s.cancelled_at, s.refund_tries
  from public.signups s cross join lateral (select public.refunded_so_far(s.stripe_payment_intent) as back) r
  where s.status = 'cancelled' and s.refunded_at is null and s.refund_owed_cents > r.back
    and (p_signup is null or s.id = p_signup)
    and not exists (select 1 from public.payments p join public.refund_failures f on f.payment_id = p.id
                    where p.stripe_id = s.stripe_payment_intent and f.failed_at >= s.cancelled_at)
  order by s.pending_cancellation_refund_checked_at nulls first, 4, 5, s.id;
$$;

--
-- Name: refuse_if_bookings_paused(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refuse_if_bookings_paused() RETURNS void
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare msg text := public.bookings_paused_message();
begin
  if msg is not null then raise exception '%', msg; end if;
end;
$$;

--
-- Name: refuse_tier_changes_when_off(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refuse_tier_changes_when_off() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if auth.uid() is not null and not public.feature_enabled('tiers') then
    raise exception 'Player tiers are off. An admin can turn them on in Coach tools, Setup, Features.';
  end if;
  return coalesce(new, old);
end;
$$;

--
-- Name: rejected_pack_checkouts_settled(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.rejected_pack_checkouts_settled(p_purchase uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
      select 1 from public.rejected_pack_checkouts rejected where rejected.purchase_id = p_purchase
    )
    and not exists (
      select 1 from public.rejected_pack_checkouts rejected
      where rejected.purchase_id = p_purchase
        and (
          rejected.refund_state is distinct from 'succeeded'
          or rejected.refund_id is null
          or rejected.session_id is null
          or exists (
            select 1 from public.refund_failures failed
            where failed.refund_id = rejected.refund_id
          )
        )
    )
    and not exists (
      select 1 from public.booking_checkout_reservations reservation
      where reservation.kind = 'pack' and reservation.booking_id = p_purchase
        and (
          reservation.session_id is null
          or not exists (
            select 1 from public.rejected_pack_checkouts rejected
            where rejected.purchase_id = p_purchase and rejected.session_id = reservation.session_id
          )
        )
    )
    and not exists (
      select 1 from public.pack_purchases purchase
      where purchase.id = p_purchase and purchase.stripe_session_id is not null
        and not exists (
          select 1 from public.rejected_pack_checkouts rejected
          where rejected.purchase_id = p_purchase and rejected.session_id = purchase.stripe_session_id
        )
    );
$$;

--
-- Name: release_failed_pack_refund(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.release_failed_pack_refund(p_purchase uuid, p_key text, p_refund text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare intent text;
begin
  update public.pack_purchases set refund_planned_at = null, refund_plan_cents = null,
      refund_plan_sessions = null, refund_plan_credit_cents = null
    where id = p_purchase and status = 'paid' and refund_plan_sessions is not null
      and p_key = 'pack-refund-' || id || '-' || (extract(epoch from refund_planned_at) * 1000000)::bigint
    returning payment_intent into intent;
  if found and p_refund is not null then
    delete from public.payments where kind = 'refund' and stripe_id = p_refund and refund_for = intent;
  end if;
end;
$$;

--
-- Name: release_uncreated_pack_checkout(uuid, uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.release_uncreated_pack_checkout(p_purchase uuid, p_reservation uuid, p_actor uuid, p_stripe_case text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare uid uuid; pp public.pack_purchases; r public.booking_checkout_reservations;
begin
  if p_stripe_case is null or p_stripe_case !~ '^[A-Za-z0-9_-]{6,100}$' then return false; end if;
  select user_id into uid from public.pack_purchases where id = p_purchase;
  if uid is null then return false; end if;
  perform public.lock_account_credit(uid);

  select * into r from public.booking_checkout_reservations
    where kind = 'pack' and booking_id = p_purchase for update;
  select * into pp from public.pack_purchases where id = p_purchase for update;
  -- Checkout creation freezes its expiry at most 23 hours ahead. Give provider requests time to finish
  -- and recheck the same reservation plus the local payment evidence under the purchase lock.
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin' and closed_at is null)
     or r.id is null or r.id is distinct from p_reservation or r.user_id is distinct from uid
     or r.created_at > now() - interval '25 hours' or r.stripe_customer_id is null
     or r.session_id is not null or pp.stripe_session_id is not null or pp.payment_intent is not null
     or pp.checkout_reconciled_at is not null
     or exists (select 1 from public.rejected_pack_checkouts where purchase_id = p_purchase) then
    return false;
  end if;

  if not public.finish_expired_pack_checkout(p_purchase, p_reservation, null) then return false; end if;
  insert into public.activity_log(actor, actor_name, action, subject_user, subject_name, summary, details)
    values (p_actor, public.person_name(p_actor), 'pack_checkout_reconciled', uid, public.person_name(uid),
      'Released a bootcamp checkout hold after Stripe confirmed no session. Case ' || p_stripe_case,
      jsonb_build_object('purchase_id', p_purchase, 'reservation_id', p_reservation, 'stripe_case', p_stripe_case));
  return true;
end;
$_$;

--
-- Name: remove_push_subscription(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.remove_push_subscription(p_endpoint text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;

--
-- Name: report_app_error(text, text, text, text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.report_app_error(p_kind text, p_message text, p_place text, p_screen text, p_build text, p_browser text, p_details text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  is_note boolean := p_kind = 'note';
  is_auth boolean := auth.uid() is not null;
  msg text := case when p_kind = 'note' then left(btrim(coalesce(p_message, '')), 1000)
                   else public.app_error_clean(p_message, 300) end;
  at_place text := public.app_error_clean(p_place, 200);
  on_screen text := public.app_error_clean(p_screen, 40);
  ver text := public.app_error_clean(p_build, 20);
  daily_cap int := case
    when is_note and is_auth then 50
    when is_note then 10
    when is_auth then 200
    else 40
  end;
  mark text;
begin
  if p_kind is null or p_kind not in ('error', 'note') then raise exception 'Unknown kind of report.'; end if;
  if msg = '' then raise exception 'Say what went wrong.'; end if;
  mark := case when is_note then gen_random_uuid()::text else md5(concat_ws('|', msg, at_place, ver)) end;
  update public.app_errors
    set times = least(times + 1, 1000000),
        last_at = now(),
        screen = on_screen,
        from_auth = app_errors.from_auth or is_auth,
        auth_times = least(auth_times + is_auth::integer, 1000000)
    where fingerprint = mark;
  if found then return true; end if;
  perform pg_advisory_xact_lock(hashtext('app_errors')); -- one at a time, so the limit holds
  if (select count(*) from public.app_errors
      where kind = p_kind and from_auth = is_auth and first_at > now() - interval '24 hours')
     >= daily_cap then
    return false;
  end if;
  insert into public.app_errors (kind, fingerprint, message, place, screen, build, browser, details,
    from_auth, auth_times)
    values (p_kind, mark, msg, at_place, on_screen, ver, public.app_error_clean(p_browser, 80),
            public.app_error_clean(p_details, 2000), is_auth, is_auth::integer)
    on conflict (fingerprint) do update
      set times = least(app_errors.times + 1, 1000000),
          last_at = now(),
          from_auth = app_errors.from_auth or excluded.from_auth,
          auth_times = least(app_errors.auth_times + excluded.auth_times, 1000000);
  return true;
end;
$$;

--
-- Name: reprice_my_holds(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reprice_my_holds(p_user uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups; price jsonb; p int; keep int;
begin
  for s in select * from public.signups where user_id = p_user and status = 'pending' and hold_expires_at > now()
             and (amount_cents > 0 or credit_cents > 0) for update
  loop
    price := public.pricing_for(p_user, s.practice_id);
    p := (price ->> 'amount')::int;
    if price ->> 'via' = 'stripe' and p <> s.amount_cents + s.credit_cents then
      keep := least(s.credit_cents, p);
      if s.credit_cents > keep then
        insert into public.account_credit (user_id, cents, reason, signup_id, note)
          values (s.user_id, s.credit_cents - keep, 'returned', s.id, 'Price changed: ' || public.session_label(s.practice_id));
      end if;
      update public.signups set amount_cents = p - keep, credit_cents = keep where id = s.id;
      perform public.use_account_credit(s.id);
    end if;
  end loop;
end;
$$;

--
-- Name: request_email_send(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.request_email_send() RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare url text; token text; req bigint;
begin
  perform public.email_give_up_old();
  if public.email_room() = 0 or not exists (
       select 1 from public.email_outbox where sent_at is null and attempts < 5
       and (taken_at is null or taken_at < now() - interval '2 minutes')) then
    return null;
  end if;
  select decrypted_secret into url from vault.decrypted_secrets where name = 'project_url';
  select coalesce(
    (select decrypted_secret from vault.decrypted_secrets where name = 'send_email_token'),
    (select decrypted_secret from vault.decrypted_secrets where name = 'money_check_token')
  ) into token;
  if url is null or token is null then return null; end if;
  select net.http_post(url := rtrim(url, '/') || '/functions/v1/send-email',
                       headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', token),
                       body := '{}'::jsonb, timeout_milliseconds := 60000) into req;
  return req;
end;
$$;

--
-- Name: request_money_check(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.request_money_check() RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare url text; token text; req bigint;
begin
  select decrypted_secret into url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into token from vault.decrypted_secrets where name = 'money_check_token';
  if url is null or token is null then
    raise exception 'Vault has no project_url or money_check_token; see README.';
  end if;
  select net.http_post(url := rtrim(url, '/') || '/functions/v1/money-check',
                       headers := jsonb_build_object(
                         'Content-Type', 'application/json', 'x-cron-token', token, 'x-money-check-token', token
                       ),
                       body := '{"days": 3}'::jsonb, timeout_milliseconds := 60000) into req;
  return req;
end;
$$;

--
-- Name: request_push_send(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.request_push_send() RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare url text; token text; req bigint;
begin
  if not exists (select 1 from public.push_outbox where sent_at is null and attempts < 5
                 and (taken_at is null or taken_at < now() - interval '2 minutes')) then
    return null;
  end if;
  select decrypted_secret into url from vault.decrypted_secrets where name = 'project_url';
  select coalesce(
    (select decrypted_secret from vault.decrypted_secrets where name = 'send_push_token'),
    (select decrypted_secret from vault.decrypted_secrets where name = 'money_check_token')
  ) into token;
  if url is null or token is null then return null; end if;
  select net.http_post(url := rtrim(url, '/') || '/functions/v1/send-push',
                       headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', token),
                       body := '{}'::jsonb, timeout_milliseconds := 30000) into req;
  return req;
end;
$$;

--
-- Name: request_refund_send(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.request_refund_send() RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare url text; token text; req bigint;
begin
  if not exists (
    select 1 from public.refunds_due() d where d.cancelled_at < now() - interval '5 minutes'
  ) and not exists (select 1 from public.tournament_refunds_due())
    and not exists (select 1 from public.tournament_checkouts_to_close()) then return null; end if;
  select decrypted_secret into url from vault.decrypted_secrets where name = 'project_url';
  select coalesce(
    (select decrypted_secret from vault.decrypted_secrets where name = 'send_refunds_token'),
    (select decrypted_secret from vault.decrypted_secrets where name = 'money_check_token')
  ) into token;
  if url is null or token is null then return null; end if;   -- the problems list reports the refund after 2 hours
  select net.http_post(url := rtrim(url, '/') || '/functions/v1/send-refunds',
                       headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', token),
                       body := '{}'::jsonb, timeout_milliseconds := 60000) into req;
  return req;
end;
$$;

--
-- Name: reserve_booking_checkout(text, uuid, jsonb, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reserve_booking_checkout(p_kind text, p_booking uuid, p_params jsonb, p_expired text DEFAULT NULL::text, p_uncreated uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  perform public.refuse_if_bookings_paused();
  return public.reserve_booking_checkout_before_pause(p_kind, p_booking, p_params, p_expired, p_uncreated);
end;
$$;

--
-- Name: reserve_booking_checkout_before_pause(text, uuid, jsonb, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reserve_booking_checkout_before_pause(p_kind text, p_booking uuid, p_params jsonb, p_expired text DEFAULT NULL::text, p_uncreated uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare r public.booking_checkout_reservations; owner_id uuid; s public.signups; pp public.pack_purchases;
  checkout_amount int;
  tp public.tournament_payments;
begin
  if p_kind = 'practice' then
    select user_id into owner_id from public.signups where id = p_booking;
  elsif p_kind = 'pack' then
    select user_id into owner_id from public.pack_purchases where id = p_booking;
  elsif p_kind = 'tournament' then
    select user_id into owner_id from public.tournament_payments where id = p_booking;
  else
    return jsonb_build_object('problem', 'This booking is no longer available.');
  end if;
  if p_kind = 'pack' and owner_id is not null then perform public.lock_account_credit(owner_id); end if;
  perform 1 from public.profiles where id = owner_id and closed_at is null for share;
  if not found then return jsonb_build_object('problem', 'This booking is no longer available.'); end if;

  select * into r from public.booking_checkout_reservations
    where kind = p_kind and booking_id = p_booking for update;

  if p_kind = 'practice' then
    select * into s from public.signups where id = p_booking for update;
    if not found or s.user_id is distinct from owner_id or s.stripe_payment_intent is not null
       or not ((s.status = 'pending' and s.paid_via is null and s.hold_expires_at > now())
         or (s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null)) then
      return jsonb_build_object('problem', 'This spot is no longer waiting for payment.');
    end if;
    checkout_amount := (p_params #>> '{line_items,0,price_data,unit_amount}')::int;
    if checkout_amount is null or checkout_amount <= 0 or checkout_amount is distinct from s.amount_cents then
      return jsonb_build_object('problem', 'Your payment details changed. Try checkout again.');
    end if;
  elsif p_kind = 'tournament' then
    select * into tp from public.tournament_payments where id = p_booking for update;
    if not found or tp.user_id is distinct from owner_id or tp.status <> 'open' then
      return jsonb_build_object('problem', 'You need a spot on the roster to pay.');
    end if;
    checkout_amount := (p_params #>> '{line_items,0,price_data,unit_amount}')::int;
    if checkout_amount is distinct from tp.amount_cents then
      return jsonb_build_object('problem', 'Your payment details changed. Try checkout again.');
    end if;
  else
    select * into pp from public.pack_purchases where id = p_booking for update;
    if not found or pp.user_id is distinct from owner_id or pp.status <> 'pending'
       or pp.hold_expires_at is null or pp.hold_expires_at <= now() then
      return jsonb_build_object('problem', 'This pack is no longer waiting for payment.');
    end if;
  end if;

  insert into public.booking_checkout_reservations as existing(kind, booking_id, user_id, params, stripe_customer_id)
    values (p_kind, p_booking, owner_id, p_params, p_params->>'customer')
    on conflict (kind, booking_id) do update
      set id = gen_random_uuid(), params = excluded.params, session_id = null,
        stripe_customer_id = excluded.stripe_customer_id, created_at = clock_timestamp()
    where existing.session_id = p_expired or (existing.session_id is null and existing.id = p_uncreated);
  select * into r from public.booking_checkout_reservations where kind = p_kind and booking_id = p_booking;
  return to_jsonb(r);
end;
$$;

--
-- Name: reserve_coach_charge(uuid, uuid, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reserve_coach_charge(p_signup uuid, p_actor uuid, p_customer text, p_card_id text, p_card text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare t jsonb; credit jsonb; a public.coach_charge_attempts; attempt_id uuid := gen_random_uuid();
begin
  -- The signup lock also serializes credit use and competing coaches' reservations.
  perform 1 from public.signups where id = p_signup for update;
  -- Serialize with account closure, which removes receipt addresses from completed attempts.
  perform 1 from public.profiles where id = (select user_id from public.signups where id = p_signup) for share;
  t := public.coach_charge_terms(p_signup, p_actor);
  if t ? 'problem' or t ? 'attempt' then return t; end if;
  if t->>'customer' is distinct from p_customer then
    return jsonb_build_object('problem', 'The saved customer changed. Try again.');
  end if;
  credit := public.use_account_credit(p_signup);
  if (credit->>'paid')::boolean then return jsonb_build_object('credit', true); end if;
  if p_card_id is null then
    return jsonb_build_object('needs_card', true, 'customer', t->>'customer');
  end if;
  insert into public.coach_charge_attempts(id, signup_id, actor, card, idempotency_key, params)
  values (attempt_id, p_signup, p_actor, p_card,
    'coach-charge-' || p_signup || '-' || p_card_id || '-' || (credit->>'amount_cents') || '-' || attempt_id,
    jsonb_build_object(
    'amount', (credit->>'amount_cents')::int, 'currency', 'usd', 'customer', t->>'customer',
    'payment_method', p_card_id, 'payment_method_types', jsonb_build_array('card'),
    'off_session', true, 'confirm', true,
    'description', 'SF Tsunami: ' || (t->>'label') || ' (added by a coach)',
    'metadata', jsonb_build_object('signup_id', p_signup, 'user_id', t->>'user_id', 'coach_attempt', attempt_id),
    'expand', jsonb_build_array('latest_charge'))
    || case when coalesce(t->>'email', '') <> '' then jsonb_build_object('receipt_email', t->>'email') else '{}'::jsonb end)
  returning * into a;
  return jsonb_build_object('attempt', to_jsonb(a), 'expired', false);
end;
$$;

--
-- Name: reserve_recurring_checkout(uuid, uuid, jsonb, jsonb, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reserve_recurring_checkout(p_user uuid, p_plan uuid, p_terms jsonb, p_params jsonb, p_replace uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  perform public.refuse_if_bookings_paused();
  return public.reserve_recurring_checkout_before_pause(p_user, p_plan, p_terms, p_params, p_replace);
end;
$$;

--
-- Name: reserve_recurring_checkout_before_pause(uuid, uuid, jsonb, jsonb, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reserve_recurring_checkout_before_pause(p_user uuid, p_plan uuid, p_terms jsonb, p_params jsonb, p_replace uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare checkout public.recurring_checkouts; terms jsonb;
begin
  perform public.lock_recurring_checkout(p_user);
  select * into checkout from public.recurring_checkouts where user_id = p_user;
  if found and checkout.id is distinct from p_replace then
    return to_jsonb(checkout) || jsonb_build_object('current',
      checkout.plan_id = p_plan and checkout.terms is not distinct from p_terms);
  end if;
  terms := public.membership_purchase_terms(p_user, p_plan);
  if terms ->> 'problem' is not null then return terms; end if;
  if not exists (select 1 from public.plans where id = p_plan and billing in ('subscription', 'once')) then
    return jsonb_build_object('problem', 'That membership plan is not available.');
  end if;
  if terms is distinct from p_terms then
    return jsonb_build_object('problem', 'Your membership price or start date changed. Try checkout again.');
  end if;
  delete from public.recurring_checkouts where user_id = p_user;
  insert into public.recurring_checkouts (user_id, plan_id, terms, params)
    values (p_user, p_plan, p_terms, p_params) returning * into checkout;
  return to_jsonb(checkout) || '{"current": true}';
end;
$$;

--
-- Name: reset_closed_member_status(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reset_closed_member_status() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  new.member_status := 'active';
  return new;
end;
$$;

--
-- Name: reset_practice_teams(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reset_practice_teams() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  update public.signups set team = null where practice_id = new.id and team is not null;
  return new;
end;
$$;

--
-- Name: run_tournament_payments(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.run_tournament_payments() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  t public.tournaments;
  p public.tournament_players;
  began timestamptz;
  taken integer;
  changed integer := 0;
begin
  if public.bookings_paused_message() is not null then return 0; end if;
  for t in select * from public.tournaments x where public.tournament_payable(x) order by x.id loop
    select * into t from public.tournaments x where x.id = t.id for update;
    if not public.tournament_payable(t) then continue; end if;
    for p in
      select * from public.tournament_players x
      where x.tournament_id = t.id and x.status = 'spot' order by x.spot_at, x.user_id
    loop
      case public.tournament_payment_state(t, p)
      when 'due' then
        if p.pay_reminded_at is null and public.tournament_pay_by(t, p.spot_at) <= public.pacific_today() + 2 then
          update public.tournament_players x set pay_reminded_at = now()
          where x.tournament_id = t.id and x.user_id = p.user_id;
          perform public.queue_email(p.user_id, 'tournament', 'Pay for ' || t.name,
            public.tournament_pay_line(t.id, p.user_id)
              || 'If you don''t pay by then, your spot can go to the next player on the waitlist.');
          changed := changed + 1;
        end if;
      when 'late' then
        select count(*) into taken from public.tournament_players x
        where x.tournament_id = t.id and x.role = p.role and x.status = 'spot';
        if taken <= (case p.role when 'goalie' then t.goalie_cap else t.field_cap end) and exists (
          select 1 from public.tournament_players x
          where x.tournament_id = t.id and x.role = p.role and x.status = 'waitlist'
            and coalesce((public.tier_of(x.user_id, now())).can_sign_up, true)
        ) then
          began := clock_timestamp();
          update public.tournament_players x
          set answer = 'out', role = null, status = null, said_in_at = null, team = null, answered_at = began
          where x.tournament_id = t.id and x.user_id = p.user_id;
          perform public.fill_tournament(t.id);
          perform public.queue_email(p.user_id, 'tournament', 'You no longer have a spot: ' || t.name,
            'We didn''t get your payment for ' || t.name || ' by the pay-by date, so your spot went to the next '
              || 'player on the waitlist. Talk to a coach if you still want to play.');
          perform public.tell_coaches_spot_lost(t.id, p.user_id, p.role, began, 'didn''t pay in time');
          perform public.log_action(null, 'tournament', p.user_id, null,
            public.person_name(p.user_id) || ' lost their spot at ' || t.name || ': not paid in time');
          changed := changed + 1;
        elsif p.pay_late_told_at is null then
          update public.tournament_players x set pay_late_told_at = now()
          where x.tournament_id = t.id and x.user_id = p.user_id;
          perform public.tell_coaches(public.person_name(p.user_id) || ' didn''t pay in time: ' || t.name,
            public.person_name(p.user_id) || ' hasn''t paid for ' || t.name || '. Nobody is waiting for a '
              || p.role || ' spot, so they still have it and can still pay.');
          changed := changed + 1;
        end if;
      else null;
      end case;
    end loop;
  end loop;
  return changed;
end;
$$;

--
-- Name: FUNCTION run_tournament_payments(); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.run_tournament_payments() IS 'Scheduled every morning: payment reminders, and spots that were not paid for in time.';

--
-- Name: save_booking_checkout(text, uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_booking_checkout(p_kind text, p_booking uuid, p_reservation uuid, p_session text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare owner_id uuid;
begin
  select user_id into owner_id from public.booking_checkout_reservations where kind = p_kind and booking_id = p_booking;
  if owner_id is null then return false; end if;
  if p_kind = 'pack' then perform public.lock_account_credit(owner_id); end if;
  perform 1 from public.profiles where closed_at is null and id = owner_id for share;
  if not found then return false; end if;
  update public.booking_checkout_reservations set session_id = p_session, params = null
    where kind = p_kind and booking_id = p_booking and id = p_reservation
      and (session_id is null or session_id = p_session);
  if not found then return false; end if;
  if p_kind = 'practice' then
    perform public.save_signup_checkout(p_booking, p_session);
    update public.signups set stripe_session_id = p_session
      where id = p_booking and status in ('pending', 'confirmed')
        and stripe_payment_intent is null;
  elsif p_kind = 'tournament' then
    -- Marked open whatever happened to the spot meanwhile, so tournament_checkouts_to_close finds it.
    update public.tournament_payments set stripe_session_id = p_session, checkout_open = true
      where id = p_booking and status in ('open', 'closed');
  else
    perform public.pack_checkout_opened(p_booking, p_session);
  end if;
  return true;
end;
$$;

--
-- Name: save_coach_charge_refund(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_coach_charge_refund(p_attempt uuid, p_refund text, p_status text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if p_status is null or p_status not in ('pending', 'requires_action', 'succeeded', 'failed', 'canceled') then
    raise exception 'Invalid Stripe refund status.';
  end if;
  update public.coach_charge_attempts
  set stripe_refund_id = p_refund,
      stripe_refund_status = p_status,
      state = case
        when p_status = 'succeeded' then 'completed'
        when p_status in ('failed', 'canceled') then 'pending'
        else state
      end
  where id = p_attempt and state <> 'failed'
    and (stripe_refund_id is null or stripe_refund_id = p_refund);
  if not found then raise exception 'Coach charge refund does not match an active attempt.'; end if;
end;
$$;

--
-- Name: save_membership_checkout_attempt(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_membership_checkout_attempt(p_user uuid, p_plan uuid, p_session text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  insert into public.membership_checkout_attempts(session_id, user_id, plan_id, status)
    select p_session, owner.id, (select p.id from public.plans p where p.id = p_plan for key share), 'processing'
    from (select id from public.profiles where id = p_user and closed_at is null for key share) owner
    on conflict (session_id) do nothing;
$$;

--
-- Name: save_my_cap_numbers(text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_my_cap_numbers(p_numbers text[]) RETURNS text[]
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare picks text[]; saved text[];
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  -- Blank choices are skipped, so a second choice without a first becomes the first.
  select array_agg(upper(trim(n)) order by ord) into picks
    from unnest(p_numbers) with ordinality as x(n, ord) where trim(n) <> '';
  if cardinality(picks) > 3 then raise exception 'Pick up to three cap numbers.'; end if;
  if exists (select 1 from unnest(picks) n where n !~ '^(1A|[1-9]|1[0-5])$') then
    raise exception 'Pick a cap from 1, 1A and 2 to 15.';
  end if;
  if (select count(distinct n) from unnest(picks) n) < cardinality(picks) then
    raise exception 'Pick a different number for each choice.';
  end if;
  update public.profiles pf set cap_numbers = picks,
      cap_numbers_added = (select jsonb_object_agg(n, coalesce(pf.cap_numbers_added -> n, to_jsonb(now())))
                           from unnest(picks) n)
    where pf.id = auth.uid() and pf.closed_at is null returning pf.cap_numbers into saved;
  if not found then raise exception 'Account not found.'; end if;
  return saved;
end;
$_$;

--
-- Name: save_push_subscription(text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first.'; end if;
  -- Only the browsers' push services: send-push posts to this address, so it must not be just any web address.
  if p_endpoint is null or char_length(p_endpoint) > 1000 or p_endpoint !~ ('^https://(fcm\.googleapis\.com|[a-z0-9.-]+\.push\.apple\.com'
       || '|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)/') then
    raise exception 'That is not a push address.';
  end if;
  if coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' or char_length(p_p256dh) > 200 or char_length(p_auth) > 100 then
    raise exception 'The browser gave no keys for alerts.';
  end if;
  -- One device signed in to another account moves to this one.
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (uid, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = uid, p256dh = excluded.p256dh, auth = excluded.auth, updated_at = now();
  -- At most 10 devices each: the oldest go.
  delete from public.push_subscriptions where user_id = uid and id not in
    (select id from public.push_subscriptions where user_id = uid order by updated_at desc, id desc limit 10);
end;
$$;

--
-- Name: save_recurring_checkout(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_recurring_checkout(p_user uuid, p_attempt uuid, p_session text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare sub text;
begin
  perform public.lock_member(p_user);
  update public.recurring_checkouts set stripe_session_id = p_session
    where user_id = p_user and id = p_attempt and stripe_session_id is null;
  insert into public.membership_checkout_attempts(session_id, user_id, plan_id, attempt_id, status)
    select p_session, rc.user_id, (select p.id from public.plans p where p.id = rc.plan_id for key share), rc.id, 'processing'
    from public.recurring_checkouts rc
    where rc.user_id = p_user and rc.id = p_attempt and rc.stripe_session_id = p_session
    on conflict (session_id) do update set attempt_id = excluded.attempt_id;

  select stripe_subscription_id into sub from public.memberships
    where user_id = p_user and checkout_attempt_id = p_attempt::text and status in ('active','trialing');
  if sub is not null and exists (
    select 1 from public.membership_checkout_attempts
    where session_id = p_session and user_id = p_user and attempt_id = p_attempt
  ) then
    perform public.link_subscription_checkout(p_user, p_attempt, sub);
    perform public.finish_recurring_checkout(p_user, p_attempt);
  end if;
end;
$$;

--
-- Name: save_signup_checkout(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_signup_checkout(p_signup uuid, p_session text, p_intent text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  insert into public.signup_checkout_attempts(session_id, signup_id)
    select p_session, id from public.signups where id = p_signup
    on conflict (session_id) do nothing;
  if p_intent is not null then
    update public.payments set checkout_session_id = p_session
      where signup_id = p_signup and stripe_id = p_intent;
  end if;
end;
$$;

--
-- Name: saves_card(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.saves_card(p_user uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce((select card_charge_ok_at is not null from public.profiles where id = p_user), false);
$$;

--
-- Name: season_for(uuid, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.season_for(p_user uuid, p_now timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare today date := (p_now at time zone 'America/Los_Angeles')::date;
  this_year int := extract(year from today); recap_year int; mine jsonb; milestone int; recap jsonb; back boolean;
  my_rank int; my_match jsonb; match_on boolean;
begin
  select p.season_match_on into match_on
    from public.profiles p where p.id = p_user and p.closed_at is null and not p.season_notes_off;
  if not found then
    return jsonb_build_object('on', false);
  end if;
  recap_year := case when extract(month from today) = 1 then this_year - 1 else this_year end;

  select coalesce(jsonb_agg(jsonb_build_object('at', at, 'day', (at at time zone 'America/Los_Angeles')::date,
    'pool', pool)), '[]'::jsonb) into mine
  from (
    select pr.starts_at as at, pr.title as pool
    from public.signups s join public.practices pr on pr.id = s.practice_id
    where s.user_id = p_user and s.status = 'confirmed' and not s.no_show and not pr.cancelled
      and pr.kind <> 'event' and pr.ends_at <= p_now
    union all
    select (x ->> 'starts_at')::timestamptz, x ->> 'venue'
    from jsonb_array_elements(teamup.history_parts(coalesce((select array_agg(c.email) from teamup.customers c
      where c.linked_user = p_user and c.email is not null), '{}'), p_user) -> 'sessions') x
    where x ->> 'status' = 'came' and (x ->> 'starts_at')::timestamptz <= p_now
  ) went;

  select case when count(*) in (5, 10, 25, 50, 75, 100, 150, 200) and max((x ->> 'at')::timestamptz)
    > p_now - interval '7 days' then count(*) end into milestone
  from jsonb_array_elements(mine) x where extract(year from (x ->> 'day')::date) = this_year;

  select coalesce(max((x ->> 'at')::timestamptz) < p_now - interval '60 days', false) into back
  from jsonb_array_elements(mine) x;

  -- All club attendances in recap_year for active (non-closed) profiles, used for private rank and opted-in match.
  with all_went as (
    select s.user_id, (pr.starts_at at time zone 'America/Los_Angeles')::date as day
    from public.signups s
    join public.practices pr on pr.id = s.practice_id
    join public.profiles pf on pf.id = s.user_id and pf.closed_at is null
    where s.status = 'confirmed' and not s.no_show and not pr.cancelled
      and pr.kind <> 'event' and pr.ends_at <= p_now
      and extract(year from (pr.starts_at at time zone 'America/Los_Angeles')::date) = recap_year
    union all
    select c.linked_user as user_id, (a.starts_at at time zone 'America/Los_Angeles')::date as day
    from teamup.attendances a
    join teamup.customers c on lower(c.email) = lower(a.email) and c.linked_user is not null
    join public.profiles pf on pf.id = c.linked_user and pf.closed_at is null
    where a.status = 'Attended' and a.starts_at <= p_now
      and extract(year from (a.starts_at at time zone 'America/Los_Angeles')::date) = recap_year
  ), totals as (
    select user_id, count(*) as n from all_went group by user_id
  ), ranked as (
    select user_id, dense_rank() over (order by n desc) as rk from totals
  )
  select rk into my_rank from ranked where user_id = p_user;

  if match_on then
    with my_days as (
      select distinct (x ->> 'day')::date as day
      from jsonb_array_elements(mine) x
      where extract(year from (x ->> 'day')::date) = recap_year
    ), other_days as (
      select distinct s.user_id, (pr.starts_at at time zone 'America/Los_Angeles')::date as day
      from public.signups s
      join public.practices pr on pr.id = s.practice_id
      join public.profiles pf on pf.id = s.user_id and pf.closed_at is null
        and not pf.season_notes_off and pf.season_match_on
      where s.user_id <> p_user and s.status = 'confirmed' and not s.no_show and not pr.cancelled
        and pr.kind <> 'event' and pr.ends_at <= p_now
        and extract(year from (pr.starts_at at time zone 'America/Los_Angeles')::date) = recap_year
      union
      select distinct c.linked_user as user_id, (a.starts_at at time zone 'America/Los_Angeles')::date as day
      from teamup.attendances a
      join teamup.customers c on lower(c.email) = lower(a.email)
        and c.linked_user is not null and c.linked_user <> p_user
      join public.profiles pf on pf.id = c.linked_user and pf.closed_at is null
        and not pf.season_notes_off and pf.season_match_on
      where a.status = 'Attended' and a.starts_at <= p_now
        and extract(year from (a.starts_at at time zone 'America/Los_Angeles')::date) = recap_year
    ), shared as (
      select o.user_id, count(*) as shared_days, max(o.day) as last_day
      from other_days o join my_days m on m.day = o.day
      group by o.user_id
      having count(*) >= 2
      order by count(*) desc, max(o.day) desc, o.user_id asc
      limit 1
    )
    select jsonb_build_object(
      'name', trim(coalesce(pf.first_name, '') || case when nullif(trim(pf.last_name), '') is not null
        then ' ' || left(trim(pf.last_name), 1) || '.' else '' end),
      'shared_days', s.shared_days
    ) into my_match
    from shared s join public.profiles pf on pf.id = s.user_id;
  end if;

  with days as (
    select (x ->> 'day')::date as day, nullif(trim(x ->> 'pool'), '') as pool from jsonb_array_elements(mine) x
    where extract(year from (x ->> 'day')::date) = recap_year
  ), pools as (
    select pool, count(*) as n from days where pool is not null group by pool order by n desc, max(day) desc limit 1
  ), weeks as (
    select distinct date_trunc('week', day)::date as week from days
  ), runs as (
    select count(*) as n from (select week - 7 * (row_number() over (order by week))::int as run from weeks) w
    group by run
  )
  select jsonb_build_object('season', recap_year, 'practices', count(*),
    'pool', (select pool from pools), 'pool_practices', (select n from pools),
    'streak', (select max(n) from runs),
    'rank', my_rank,
    'match', my_match,
    'ready', today >= make_date(recap_year, 12, 15)) into recap
  from days having count(*) > 0;

  return jsonb_build_object('on', true, 'milestone', milestone, 'recap', recap, 'back', back, 'match_on', match_on);
end;
$$;

--
-- Name: self_check_in(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.self_check_in(p_practice uuid, p_code text) RETURNS timestamp with time zone
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups; pr public.practices; c text;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select * into pr from public.practices where id = p_practice;
  if not found or pr.cancelled then raise exception 'Practice not found.'; end if;
  select * into s from public.signups where practice_id = p_practice and user_id = auth.uid() and status = 'confirmed' for update;
  if not found then raise exception 'You are not on the list for this. Ask a coach to add you.'; end if;
  if s.checked_in_at is not null then return s.checked_in_at; end if;
  if now() < public.checkin_opens(pr.starts_at) or now() > pr.ends_at then
    raise exception 'Check-in is open from 30 minutes before the start until the end.';
  end if;
  select code into c from public.checkin_codes where practice_id = p_practice;
  if c is null then raise exception 'Self check-in isn''t open yet. Ask a coach.'; end if;
  if c is distinct from trim(coalesce(p_code, '')) then raise exception 'That code isn''t right. The coach has it on their check-in screen.'; end if;
  update public.signups set checked_in_at = now(), checked_in_by = auth.uid(), no_show = false
    where id = s.id returning * into s;
  return s.checked_in_at;
end;
$$;

--
-- Name: send_tournament_refunds_soon(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.send_tournament_refunds_soon() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform public.request_refund_send();
exception when others then
  raise warning 'refund request failed: %', sqlerrm;
end;
$$;

--
-- Name: session_label(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.session_label(p_practice uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(nullif(pr.name, ''), pr.title) || ', '
         || to_char(pr.starts_at at time zone 'America/Los_Angeles', 'FMDay Mon FMDD "at" FMHH12:MI AM')
  from public.practices pr where pr.id = p_practice;
$$;

--
-- Name: set_actor(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_actor(p_actor uuid) RETURNS void
    LANGUAGE sql
    SET search_path TO 'public'
    AS $$
  select set_config('app.actor', coalesce(p_actor::text, ''), true);
$$;

--
-- Name: set_card_charge_ok(boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_card_charge_ok(p_ok boolean) RETURNS timestamp with time zone
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare t timestamptz;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  update public.profiles set card_charge_ok_at = case when p_ok then coalesce(card_charge_ok_at, now()) end
    where id = auth.uid() returning card_charge_ok_at into t;
  return t;
end;
$$;

--
-- Name: set_my_discount_code(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_my_discount_code(p_code text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare uid uuid := auth.uid(); c public.discount_codes;
begin
  if uid is null then raise exception 'Sign in first.'; end if;
  if (select count(*) from public.discount_code_tries where user_id = uid and tried_at > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('ok', false, 'message', 'Too many tries. Try again in an hour.');
  end if;
  select * into c from public.discount_codes where code = upper(btrim(coalesce(p_code, '')));
  if c.id is null or not c.active or (c.ends_on is not null and c.ends_on < (now() at time zone 'America/Los_Angeles')::date) then
    insert into public.discount_code_tries (user_id) values (uid);
    return jsonb_build_object('ok', false, 'message', 'That code isn''t valid.');
  end if;
  if c.max_uses is not null and public.code_uses(c.id) >= c.max_uses then
    return jsonb_build_object('ok', false, 'message', 'That code has been used up.');
  end if;
  update public.profiles set discount_code_id = c.id where id = uid;
  perform public.reprice_my_holds(uid);
  return jsonb_build_object('ok', true, 'code', public.code_summary(c));
end;
$$;

--
-- Name: set_my_member_status(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_my_member_status(p_status text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_status is null or p_status not in ('active', 'break', 'social_only') then
    raise exception 'Choose a valid playing status.';
  end if;
  update public.profiles set member_status = p_status where id = auth.uid() and closed_at is null;
  if not found then raise exception 'Account unavailable.'; end if;
  return p_status;
end;
$$;

--
-- Name: set_my_season_match(boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_my_season_match(p_on boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_on is null then raise exception 'Choose on or off.'; end if;
  update public.profiles set season_match_on = p_on
    where id = auth.uid() and closed_at is null and (not p_on or not season_notes_off);
  if not found then raise exception 'Turn on your season recap first.'; end if;
end;
$$;

--
-- Name: set_my_season_notes(boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_my_season_notes(p_on boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_on is null then raise exception 'Choose on or off.'; end if;
  update public.profiles set season_notes_off = not p_on where id = auth.uid() and closed_at is null;
  if not found then raise exception 'Account not found.'; end if;
end;
$$;

--
-- Name: set_my_skill_status(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_my_skill_status(p_skill text, p_status text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_status is null or p_status not in ('not_yet', 'working', 'comfortable') then
    raise exception 'Choose Not yet, Working on it, or Comfortable.';
  end if;
  if not exists (select 1 from public.skills where id = p_skill) then
    raise exception 'Skill not found.';
  end if;
  insert into public.player_skill_status (user_id, skill_id, status, updated_at)
  values (auth.uid(), p_skill, p_status, now())
  on conflict (user_id, skill_id) do update
    set status = excluded.status, updated_at = now();
end;
$$;

--
-- Name: settle_tournament_spot(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.settle_tournament_spot() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  had boolean := tg_op = 'UPDATE' and old.status is not distinct from 'spot';
  has boolean := new.status is not distinct from 'spot';
  cutoff date;
  freed uuid;
begin
  if had = has then return null; end if;
  if has then
    -- Back on the roster with money the club still holds: that pays for this spot too.
    update public.tournament_payments set status = 'paid', left_at = null
    where tournament_id = new.tournament_id and user_id = new.user_id and status = 'dropped';
    if found then return null; end if;
    -- Otherwise this fills the spot of whoever has waited longest for a refund.
    update public.tournament_payments set status = 'refund', refund_owed_at = clock_timestamp()
    where id = (
      select tp.id from public.tournament_payments tp
      where tp.tournament_id = new.tournament_id and tp.status = 'dropped' and tp.role = new.role
      order by tp.left_at, tp.id limit 1
    ) returning id into freed;
    if freed is null then return null; end if;
    perform public.tell_tournament_refund(freed, 'another player took your spot');
  else
    select t.refund_until into cutoff from public.tournaments t where t.id = new.tournament_id;
    update public.tournament_payments tp set
      role = old.role,
      left_at = clock_timestamp(),
      status = case when tp.status = 'open' or tp.method = 'coach' then 'closed'
                    when cutoff < public.pacific_today() then 'dropped' else 'refund' end,
      refund_owed_at = case when tp.status = 'paid' and tp.method = 'card'
                             and coalesce(cutoff >= public.pacific_today(), true) then clock_timestamp() end
    where tp.tournament_id = new.tournament_id and tp.user_id = new.user_id and tp.status in ('open', 'paid');
  end if;
  perform public.send_tournament_refunds_soon();
  return null;
end;
$$;

--
-- Name: shift_counting(timestamp with time zone, numeric); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.shift_counting(p_at timestamp with time zone, p_minutes numeric) RETURNS timestamp with time zone
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  tz constant text := 'America/Los_Angeles';
  qs time; qe time; loc timestamp; left_ interval; edge timestamp; n int := 0;
begin
  select quiet_start, quiet_end into qs, qe from public.settings;
  if p_minutes = 0 or qs is null or qe is null or qs = qe then
    return p_at + make_interval(secs => p_minutes * 60);
  end if;
  loc := p_at at time zone tz;
  left_ := make_interval(secs => abs(p_minutes) * 60);
  while left_ > interval '0' loop
    n := n + 1;
    if n > 10000 then raise exception 'shift_counting: too many steps'; end if;
    if p_minutes > 0 then
      if public.in_quiet(loc, qs, qe) then
        edge := loc::date + qe; if edge <= loc then edge := edge + interval '1 day'; end if;
        loc := edge;
      else
        edge := loc::date + qs; if edge <= loc then edge := edge + interval '1 day'; end if;
        if edge - loc >= left_ then loc := loc + left_; left_ := interval '0';
        else left_ := left_ - (edge - loc); loc := edge; end if;
      end if;
    else
      if public.in_quiet(loc - interval '1 microsecond', qs, qe) then
        edge := loc::date + qs; if edge >= loc then edge := edge - interval '1 day'; end if;
        loc := edge;
      else
        edge := loc::date + qe; if edge > loc then edge := edge - interval '1 day'; end if;
        if loc - edge >= left_ then loc := loc - left_; left_ := interval '0';
        else left_ := left_ - (loc - edge); loc := edge; end if;
      end if;
    end if;
  end loop;
  return loc at time zone tz;
end;
$$;

--
-- Name: shift_membership_end(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.shift_membership_end(p_user uuid, p_days integer) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  update public.memberships set current_period_end = current_period_end + make_interval(days => p_days), updated_at = now()
  where user_id = p_user and stripe_subscription_id is null and current_period_end is not null and p_days <> 0;
$$;

--
-- Name: signup_adults_only(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.signup_adults_only() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if public.is_under_18(new.user_id) then
    raise exception 'Their birthday says they are under 18. If it is wrong, ask them to correct it on their Account '
      'page.';
  end if;
  return new;
end $$;

--
-- Name: signup_cancellation_matches(uuid, uuid, jsonb, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.signup_cancellation_matches(p_signup uuid, p_actor uuid, p_quote jsonb, p_session text, p_status text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1 from public.signups s where s.id = p_signup and s.status::text = p_status
      and s.stripe_session_id is not distinct from p_session
      and (s.user_id = p_actor or exists (
        select 1 from public.profiles where id = p_actor and role = 'admin' and closed_at is null
      ))
      and (p_quote is null or (s.user_id = p_actor
        and public.cancellation_quote_for(p_signup, p_actor) = p_quote))
  );
$$;

--
-- Name: signup_credit_back(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.signup_credit_back() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare amt int;
begin
  if old.status = 'pending' then
    insert into public.account_credit (user_id, cents, reason, signup_id, note)
      values (old.user_id, old.credit_cents, 'returned', old.id, public.session_label(old.practice_id));
    new.amount_cents := coalesce(new.amount_cents, 0) + new.credit_cents;
    new.credit_cents := 0;
  elsif old.status = 'confirmed' then
    amt := (old.credit_cents * coalesce(new.refund_pct, 0)) / 100;
    if amt > 0 then
      insert into public.account_credit (user_id, cents, reason, signup_id, note)
        values (old.user_id, amt, 'refund', old.id, public.session_label(old.practice_id));
    end if;
  end if;
  return new;
end;
$$;

--
-- Name: signup_discount_code(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.signup_discount_code() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare price jsonb; total int := coalesce(new.amount_cents, 0) + coalesce(new.credit_cents, 0);
begin
  if new.status = 'pending' and total > 0 then
    if tg_op = 'UPDATE' and old.status = 'pending'
       and coalesce(old.amount_cents, 0) + coalesce(old.credit_cents, 0) = total then
      return new;
    end if;
    price := public.pricing_for(new.user_id, new.practice_id);
    new.discount_code_id := case when price ->> 'via' = 'stripe' and (price ->> 'amount')::int = total
                                 then (price ->> 'code_id')::uuid end;
  elsif new.status = 'confirmed' and new.paid_via is null and new.owed_since is not null then
    return new;
  elsif new.status in ('pending', 'confirmed') and coalesce(new.paid_via, '') not in ('stripe', 'credit_account') then
    new.discount_code_id := null;
  end if;
  return new;
end;
$$;

--
-- Name: signup_refund_owed(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.signup_refund_owed() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare back int;
begin
  if new.status <> 'cancelled' then
    new.refund_owed_cents := null;   -- a late payment brought the spot back
  elsif old.status <> 'cancelled' and new.paid_via = 'stripe' and new.stripe_payment_intent is not null
        and new.refunded_at is null and new.refund_pct > 0 then
    back := public.refunded_so_far(new.stripe_payment_intent);
    new.refund_owed_cents := back + least((new.amount_cents * new.refund_pct) / 100, greatest(new.amount_cents - back, 0));
  end if;
  return new;
end;
$$;

--
-- Name: signups_goalie_no_team(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.signups_goalie_no_team() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin
  if new.role = 'goalie' or new.status <> 'confirmed' then new.team := null; end if;
  return new;
end;
$$;

--
-- Name: spots_taken(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.spots_taken(p_practice uuid, p_role text) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select (select count(*)::int from public.signups
          where practice_id = p_practice and role = p_role
            and (status = 'confirmed' or (status = 'pending' and hold_expires_at > now())))
       + teamup.reserved(p_practice, p_role);
$$;

--
-- Name: staff_check_in(uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.staff_check_in(p_signup uuid, p_here boolean) RETURNS timestamp with time zone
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
  if pr.cancelled then raise exception 'This was cancelled.'; end if;
  if now() < public.checkin_opens(pr.starts_at) then raise exception 'Check-in opens 30 minutes before the start.'; end if;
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

--
-- Name: staff_checkin_code(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.staff_checkin_code(p_practice uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare c text;
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  if not exists (select 1 from public.practices where id = p_practice and not cancelled) then raise exception 'Practice not found.'; end if;
  insert into public.checkin_codes (practice_id, code)
    values (p_practice, lpad((floor(random() * 10000))::int::text, 4, '0'))
    on conflict (practice_id) do nothing;
  select code into c from public.checkin_codes where practice_id = p_practice;
  return c;
end;
$$;

--
-- Name: staff_find_players(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.staff_find_players(p_query text) RETURNS TABLE(id uuid, first_name text, last_name text, pronouns text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare ql text := lower(trim(coalesce(p_query, '')));
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  if length(ql) < 2 then return; end if;
  return query
  select pf.id, pf.first_name, pf.last_name, pf.pronouns from public.profiles pf
  where pf.closed_at is null
    and (position(ql in lower(coalesce(pf.first_name, '') || ' ' || coalesce(pf.last_name, ''))) > 0 or lower(pf.email) = ql)
  order by pf.first_name, pf.last_name limit 10;
end;
$$;

--
-- Name: staff_rank(public.app_role); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.staff_rank(r public.app_role) RETURNS integer
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select case r when 'admin' then 2 when 'coach' then 1 else 0 end;
$$;

--
-- Name: staff_roster(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.staff_roster(p_practices uuid[]) RETURNS TABLE(signup_id uuid, practice_id uuid, user_id uuid, first_name text, last_name text, pronouns text, role text, status text, place integer, paid_via text, owes_cents integer, no_show boolean, created_at timestamp with time zone, phone text, emergency_name text, emergency_relationship text, emergency_phone text, medical_notes text, usaw_expires date, warning text, no_shows integer, birthday_days integer, checked_in_at timestamp with time zone, team text, walk_in boolean, cohort text, email text, allergies text, staff_note text, usaw_status text, usaw_status_as_of date, cap_numbers text[])
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  return query
  select s.id, s.practice_id, s.user_id, pf.first_name, pf.last_name, pf.pronouns, s.role, s.status::text,
    case when s.status = 'waitlist'
      then (row_number() over (partition by s.practice_id, s.role, s.status order by s.created_at, s.id))::int end,
    s.paid_via,
    case when s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null then s.amount_cents end,
    s.no_show, s.created_at, pf.phone, pf.emergency_name, pf.emergency_relationship, pf.emergency_phone,
    pf.medical_notes, pf.usaw_expires, public.usaw_warning(s.user_id, s.practice_id),
    (select count(*)::int from public.signups x where x.user_id = s.user_id and x.no_show)
      + (select tc.no_shows from teamup.session_counts(s.user_id, null) tc),
    public.birthday_days(pf.birthday, (pr.starts_at at time zone 'America/Los_Angeles')::date),
    s.checked_in_at, s.team, s.added_by is not null, pc.cohort,
    pf.email, pf.allergies, nullif(concat_ws(E'\n', sn.note, 'From TeamUp: ' || tc.notes), ''),
    pf.usaw_status, pf.usaw_status_as_of,
    case when pr.kind = 'event' then pf.cap_numbers end
  from public.signups s join public.profiles pf on pf.id = s.user_id join public.practices pr on pr.id = s.practice_id
  left join public.player_cohorts pc on pc.user_id = s.user_id
  left join public.staff_notes sn on sn.user_id = s.user_id
  left join lateral (select string_agg(c.notes, E'\n' order by c.name) as notes from teamup.customers c
                     where c.linked_user = s.user_id and nullif(trim(c.notes), '') is not null) tc on true
  where s.practice_id = any (p_practices) and s.status in ('pending', 'confirmed', 'waitlist');
end;
$$;

--
-- Name: staff_set_teams(jsonb, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.staff_set_teams(p_teams jsonb, p_expected jsonb DEFAULT NULL::jsonb) RETURNS integer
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
  for k, v in select key, value #>> '{}' from jsonb_each(p_teams) order by key loop   -- in order, so two coaches can't deadlock
    if v is not null and v not in ('black', 'blue', 'white', 'orange', 'brown', 'green') then
      raise exception 'Pick black, blue, white, orange, brown or green.';
    end if;
    select * into s from public.signups where id = k::uuid for update;
    if not found or s.status <> 'confirmed' then raise exception 'Only people on the list can be put on a team.'; end if;
    if p_expected is not null and (not (p_expected ? k) or s.team is distinct from (p_expected ->> k)) then
      raise exception 'Teams changed. Check the latest roster and try again.';
    end if;
    if s.role = 'goalie' and v is not null then raise exception 'Goalies don''t get a team.'; end if;
    select * into pr from public.practices where id = s.practice_id;
    if pr.cancelled or now() > public.checkin_closes(pr.ends_at) then raise exception 'This one is closed.'; end if;
    if v is not null and not (v = any(pr.team_colors)) then
      raise exception 'That cap colour is unavailable at this pool.';
    end if;
    update public.signups set team = v where id = s.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

--
-- Name: stamp_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.stamp_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;

--
-- Name: stamp_tournament_spot(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.stamp_tournament_spot() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if new.status is distinct from 'spot' then
    new.spot_at := null;
  elsif tg_op = 'INSERT' or old.status is distinct from 'spot' then
    new.spot_at := clock_timestamp();
    new.pay_reminded_at := null;
    new.pay_late_told_at := null;
  end if;
  return new;
end;
$$;

--
-- Name: start_pack_purchase(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.start_pack_purchase(p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  perform public.refuse_if_bookings_paused();
  return public.start_pack_purchase_before_pause(p_user);
end;
$$;

--
-- Name: start_pack_purchase_before_pause(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.start_pack_purchase_before_pause(p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pp public.pack_purchases; st public.settings; problem text; take int;
begin
  perform public.lock_account_credit(p_user);
  select * into st from public.settings;

  -- Expired pending rows still occupy the user's one-pending-purchase slot, whatever the bootcamp.
  -- A cancelled row blocks only its own bootcamp, unless its rejected payments and known Checkout links are settled.
  select * into pp
    from public.pack_purchases p
    where p.user_id = p_user
      and p.checkout_reconciled_at is null
      and (
        (p.status = 'pending' and p.hold_expires_at <= now())
        or (
          p.status = 'cancelled' and p.bootcamp = st.pack_bootcamp
          and not public.rejected_pack_checkouts_settled(p.id)
        )
      )
      and (p.stripe_session_id is not null or exists (
        select 1 from public.booking_checkout_reservations r
        where r.kind = 'pack' and r.booking_id = p.id
      ) or exists (
        select 1 from public.rejected_pack_checkouts rejected
        where rejected.purchase_id = p.id
      ))
    order by case when p.status = 'pending' then 0 else 1 end, p.created_at desc
    limit 1;
  if found then
    return to_jsonb(pp) || jsonb_build_object('problem', null, 'reconcile_checkout', true);
  end if;

  update public.pack_purchases p
    set status = 'cancelled', hold_expires_at = null
    where p.user_id = p_user and p.status = 'pending' and p.hold_expires_at <= now()
      and p.stripe_session_id is null
      and not exists (
        select 1 from public.booking_checkout_reservations r
        where r.kind = 'pack' and r.booking_id = p.id
      );
  select * into pp from public.pack_purchases where user_id = p_user and status = 'pending';
  if found then return to_jsonb(pp) || jsonb_build_object('problem', null); end if;

  problem := public.pack_problem(p_user);
  if problem is not null then return jsonb_build_object('problem', problem); end if;
  insert into public.pack_purchases (user_id, bootcamp, sessions, price_cents, amount_cents, hold_expires_at)
    values (p_user, st.pack_bootcamp, st.pack_sessions, st.pack_price_cents, st.pack_price_cents,
            now() + make_interval(mins => st.hold_minutes))
    returning * into pp;
  take := least(public.account_balance(p_user), pp.price_cents);
  if take > 0 then
    insert into public.account_credit (user_id, cents, reason, pack_purchase_id, note)
      values (p_user, -take, 'used', pp.id, public.pack_label(pp.sessions, pp.bootcamp));
    update public.pack_purchases set credit_cents = take, amount_cents = amount_cents - take where id = pp.id;
  end if;
  if take = pp.price_cents then perform public.pack_paid(pp.id); end if;
  select * into pp from public.pack_purchases where id = pp.id;
  return to_jsonb(pp) || jsonb_build_object('problem', null);
end;
$$;

--
-- Name: start_tournament_payment(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.start_tournament_payment(p_user uuid, p_tournament uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  t public.tournaments;
  mine public.tournament_payments;
  problem text;
begin
  perform public.refuse_if_bookings_paused();
  select * into t from public.tournaments where id = p_tournament for update;
  problem := case
    when t.id is null then 'Tournament not found.'
    when not exists (select 1 from public.tournament_players p join public.profiles pf on pf.id = p.user_id
                     where p.tournament_id = t.id and p.user_id = p_user and p.status = 'spot'
                       and pf.closed_at is null)
      then 'You need a spot on the roster to pay.'
    when exists (select 1 from public.tournament_payments tp
                 where tp.tournament_id = t.id and tp.user_id = p_user and tp.status = 'paid')
      then 'You already paid for this tournament.'
    when t.starts_on <= public.pacific_today() then 'This tournament has started. Talk to a coach about paying.'
    when not public.tournament_payable(t) then 'This tournament isn''t taking payments yet.'
  end;
  if problem is not null then return jsonb_build_object('problem', problem); end if;
  insert into public.tournament_payments as tp (tournament_id, user_id, role, amount_cents)
  select t.id, p_user, p.role, t.price_cents from public.tournament_players p
  where p.tournament_id = t.id and p.user_id = p_user
  on conflict (tournament_id, user_id) where status = 'open'
    do update set amount_cents = excluded.amount_cents, role = excluded.role
  returning * into mine;
  return jsonb_build_object('problem', null, 'id', mine.id, 'amount_cents', mine.amount_cents, 'name', t.name,
    'starts_on', t.starts_on, 'stripe_session_id', mine.stripe_session_id);
end;
$$;

--
-- Name: FUNCTION start_tournament_payment(p_user uuid, p_tournament uuid); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.start_tournament_payment(p_user uuid, p_tournament uuid) IS 'For create-checkout: the payment to open Checkout for, or why this player can''t pay now.';

--
-- Name: switch_role(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.switch_role(p_signup uuid) RETURNS public.signups
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare r public.signups;
begin
  perform public.refuse_if_bookings_paused();
  select * into r from public.switch_role_before_pause(p_signup);
  return r;
end;
$$;

--
-- Name: switch_role_before_pause(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.switch_role_before_pause(p_signup uuid) RETURNS public.signups
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups; pr public.practices; target text; cap int;
begin
  -- The practice first, then the signup: the same order as signing up, so the two never wait on each other.
  perform 1 from public.practices where id = (select practice_id from public.signups where id = p_signup) for update;
  select * into s from public.signups where id = p_signup and user_id = auth.uid() for update;
  if not found then raise exception 'Signup not found.'; end if;
  select * into pr from public.practices where id = s.practice_id for update;
  if s.status not in ('pending', 'confirmed', 'waitlist') or pr.ends_at <= now() then
    raise exception 'This signup cannot be changed.';
  end if;
  target := case s.role when 'field' then 'goalie' else 'field' end;
  if s.status = 'waitlist' then
    -- 019: keep created_at, so changing lists does not reset the player's place in the queue.
    update public.signups set role = target where id = s.id returning * into s;
    return s;
  end if;
  cap := case target when 'goalie' then pr.goalie_cap else pr.field_cap end;
  if public.spots_taken(s.practice_id, target) >= cap then
    raise exception 'The % list is full.', target;
  end if;
  update public.signups set role = target where id = s.id returning * into s;
  perform public.promote_waitlist(s.practice_id);   -- the role we left may have opened a spot
  return s;
end;
$$;

--
-- Name: team_news_feed(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.team_news_feed() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', n.id,
      'title', n.title,
      'body', n.body,
      'link_url', n.link_url,
      'link_label', n.link_label,
      'expires_on', n.expires_on,
      'created_at', n.created_at
    ) order by n.created_at desc, n.id desc)
    from public.team_news n
    where n.expires_on >= today
  ), '[]'::jsonb);
end;
$$;

--
-- Name: FUNCTION team_news_feed(); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.team_news_feed() IS 'Returns non-expired club announcements for signed-in members.';

--
-- Name: teamup_credit_cents(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.teamup_credit_cents(p_user uuid) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
  select coalesce(sum(ac.balance_cents), 0)::int from teamup.account_credits ac
  where ac.email in (select c.email from teamup.customers c where c.linked_user = p_user and c.email is not null)
    and ac.balance_cents > 0;
$$;

--
-- Name: tell_admins(text, text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.tell_admins(p_subject text, p_text text, p_phone boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  perform public.queue_email(id, 'app_alert', p_subject, p_text || E'\n\n'
      || 'What to do: https://github.com/jeinersm/tsunami/blob/main/docs/runbook.md')
    from public.profiles where role = 'admin';
  if p_phone then
    perform public.queue_push(id, 'app_alert', p_subject, p_text, '/') from public.profiles where role = 'admin';
  end if;
end;
$$;

--
-- Name: tell_coaches(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.tell_coaches(p_subject text, p_body text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select public.queue_email(p.id, 'tournament', p_subject, p_body || chr(10) || chr(10) || 'Roster: '
    || (select s.site_url from public.settings s where s.id = 1) || '/#tournaments')
  from public.profiles p where p.role in ('admin', 'coach') and p.closed_at is null
$$;

--
-- Name: tell_coaches_spot_lost(uuid, uuid, text, timestamp with time zone, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.tell_coaches_spot_lost(p_tournament uuid, p_user uuid, p_role text, p_since timestamp with time zone, p_why text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  t public.tournaments;
  took text;
begin
  select * into t from public.tournaments where id = p_tournament;
  select string_agg(public.person_name(p.user_id), ', ' order by p.spot_at) into took
  from public.tournament_players p
  where p.tournament_id = p_tournament and p.role = p_role and p.status = 'spot' and p.spot_at >= p_since;
  perform public.tell_coaches(
    public.person_name(p_user) || ' ' || p_why || ': ' || t.name,
    public.person_name(p_user) || ' ' || p_why || ' and no longer has a ' || p_role || ' spot at ' || t.name || '. '
      || case when took is null then 'Nobody took the spot.'
              else took || ' got it from the waitlist. You can give it to someone else.' end);
end;
$$;

--
-- Name: tell_tournament_refund(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.tell_tournament_refund(p_payment uuid, p_why text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select public.queue_email(tp.user_id, 'tournament', 'Your refund for ' || t.name,
    'We''re refunding the ' || public.fmt_money(tp.amount_cents) || ' you paid for ' || t.name || ' because ' || p_why
      || '. It goes back to the card you used.')
  from public.tournament_payments tp join public.tournaments t on t.id = tp.tournament_id where tp.id = p_payment
$$;

--
-- Name: tell_tournament_spot(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.tell_tournament_spot(p_tournament uuid, p_user uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select public.queue_email(p_user, 'tournament', 'You have a spot: ' || t.name,
    'You have a spot on the roster for ' || t.name || ', starting '
      || to_char(t.starts_on, 'FMDay Mon FMDD') || '.' || chr(10) || chr(10)
      || public.tournament_pay_line(p_tournament, p_user)
      || 'If you can''t make it, change your answer to Out: '
      || (select s.site_url from public.settings s where s.id = 1) || '/#tournaments')
  from public.tournaments t where t.id = p_tournament
$$;

--
-- Name: tiers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tiers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    sort integer DEFAULT 0 NOT NULL,
    can_sign_up boolean DEFAULT true NOT NULL,
    practice_fee_cents integer,
    practices_per_month integer,
    practice_open_hours integer,
    event_open_hours integer,
    auto text,
    note text DEFAULT ''::text NOT NULL,
    CONSTRAINT tiers_auto_check CHECK ((auto = ANY (ARRAY['drop_in'::text, 'member'::text]))),
    CONSTRAINT tiers_event_open_hours_check CHECK ((event_open_hours >= 0)),
    CONSTRAINT tiers_name_check CHECK ((TRIM(BOTH FROM name) <> ''::text)),
    CONSTRAINT tiers_no_fees CHECK (((practice_fee_cents IS NULL) AND (practices_per_month IS NULL))),
    CONSTRAINT tiers_practice_fee_cents_check CHECK ((practice_fee_cents >= 0)),
    CONSTRAINT tiers_practice_open_hours_check CHECK ((practice_open_hours >= 0)),
    CONSTRAINT tiers_practices_per_month_check CHECK ((practices_per_month > 0))
);

--
-- Name: tier_of(uuid, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.tier_of(p_user uuid, p_at timestamp with time zone DEFAULT now()) RETURNS public.tiers
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare p public.profiles; t public.tiers;
begin
  select * into p from public.profiles where id = p_user;
  if p.tier_id is not null and (p.tier_until is null or p.tier_until >= (p_at at time zone 'America/Los_Angeles')::date) then
    select * into t from public.tiers where id = p.tier_id;
    if found then return t; end if;
  end if;
  select * into t from public.tiers
  where auto = case when public.member_covers_at(p_user, p_at) then 'member' else 'drop_in' end;
  return t;
end;
$$;

--
-- Name: tournaments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tournaments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    starts_on date NOT NULL,
    ends_on date NOT NULL,
    pool_name text,
    price_cents integer,
    response_due_on date,
    payment_due_on date,
    is_big boolean DEFAULT false NOT NULL,
    created_by uuid,
    field_cap integer,
    goalie_cap integer,
    team_count smallint DEFAULT 1 NOT NULL,
    teams_published_at timestamp with time zone,
    announced_at timestamp with time zone,
    refund_until date,
    CONSTRAINT tournaments_caps_together CHECK (((field_cap IS NULL) = (goalie_cap IS NULL))),
    CONSTRAINT tournaments_check CHECK ((ends_on >= starts_on)),
    CONSTRAINT tournaments_field_cap_check CHECK (((field_cap >= 0) AND (field_cap <= 200))),
    CONSTRAINT tournaments_goalie_cap_check CHECK (((goalie_cap >= 0) AND (goalie_cap <= 50))),
    CONSTRAINT tournaments_name_check CHECK (((length(name) >= 1) AND (length(name) <= 120))),
    CONSTRAINT tournaments_pool_name_check CHECK (((length(pool_name) >= 1) AND (length(pool_name) <= 120))),
    CONSTRAINT tournaments_price_cents_check CHECK ((price_cents >= 0)),
    CONSTRAINT tournaments_team_count_check CHECK (((team_count >= 1) AND (team_count <= 4)))
);

--
-- Name: TABLE tournaments; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.tournaments IS 'Calendar for club tournaments, separate from practices and events.';

--
-- Name: COLUMN tournaments.announced_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.tournaments.announced_at IS 'When players could first answer In. Cap number clashes count from it (T5); it never moves once set.';

--
-- Name: COLUMN tournaments.refund_until; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.tournaments.refund_until IS 'The last Pacific day a player who drops out gets a full refund whether or not their spot is filled.';

--
-- Name: tournament_answers_open(public.tournaments); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.tournament_answers_open(t public.tournaments) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select t.response_due_on is not null and t.field_cap is not null
    and t.response_due_on >= public.pacific_today() and t.starts_on > public.pacific_today()
$$;

--
-- Name: FUNCTION tournament_answers_open(t public.tournaments); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.tournament_answers_open(t public.tournaments) IS 'Players can answer In or Maybe: the reply date and both limits are set, and neither the date nor the start passed.';

--
-- Name: tournament_calendar(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.tournament_calendar() RETURNS TABLE(id uuid, name text, starts_on date, ends_on date, pool_name text, price_cents integer, response_due_on date, payment_due_on date, is_big boolean, golden_gate_from date, field_cap integer, goalie_cap integer, team_count smallint, teams_published boolean, answers_open boolean, field_taken integer, goalie_taken integer, my_answer text, my_role text, my_status text, my_place integer, my_team smallint, refund_until date, my_payment text, my_payment_cents integer, my_pay_by date)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.closed_at is null) then
    raise exception 'Sign in to view tournaments.';
  end if;
  return query
    select t.id, t.name, t.starts_on, t.ends_on, t.pool_name, t.price_cents,
      t.response_due_on, t.payment_due_on, t.is_big,
      case when t.is_big then date_trunc('week', t.starts_on::timestamp)::date end,
      t.field_cap, t.goalie_cap, t.team_count, t.team_count > 1 and t.teams_published_at is not null,
      public.tournament_answers_open(t), taken.field, taken.goalie,
      me.answer, me.role, me.status,
      case when me.status = 'waitlist' then (
        select count(*)::integer from public.tournament_players w
        where w.tournament_id = t.id and w.role = me.role and w.status = 'waitlist'
          and (w.said_in_at, w.user_id) <= (me.said_in_at, me.user_id)
      ) end,
      case when t.team_count > 1 and t.teams_published_at is not null then me.team end,
      t.refund_until, public.tournament_payment_state(t, me),
      coalesce((select tp.amount_cents from public.tournament_payments tp
                where tp.tournament_id = t.id and tp.user_id = auth.uid() and tp.status in ('paid', 'dropped', 'refund')
                order by tp.status = 'paid' desc, greatest(tp.refund_owed_at, tp.left_at) desc limit 1), t.price_cents),
      case when me.status = 'spot' then public.tournament_pay_by(t, me.spot_at) end
    from public.tournaments t
    left join public.tournament_players me on me.tournament_id = t.id and me.user_id = auth.uid()
    cross join lateral (
      select count(*) filter (where p.role = 'field')::integer as field,
        count(*) filter (where p.role = 'goalie')::integer as goalie
      from public.tournament_players p where p.tournament_id = t.id and p.status = 'spot'
    ) taken
    where t.ends_on >= public.pacific_today()
    order by t.starts_on, t.ends_on, t.name, t.id;
end;
$$;

--
-- Name: FUNCTION tournament_calendar(); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.tournament_calendar() IS 'Upcoming tournaments for signed-in players, with their own answer, spot, payment and published team, and the Monday of each flagged tournament week.';

--
-- Name: tournament_checkout_closed(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.tournament_checkout_closed(p_payment uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  update public.tournament_payments set checkout_open = false where id = p_payment and status = 'closed'
$$;

--
-- Name: tournament_checkouts_to_close(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.tournament_checkouts_to_close() RETURNS TABLE(payment_id uuid, session_id text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select tp.id, tp.stripe_session_id from public.tournament_payments tp
  where tp.status = 'closed' and tp.checkout_open and tp.stripe_session_id is not null
$$;

--
-- Name: FUNCTION tournament_checkouts_to_close(); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.tournament_checkouts_to_close() IS 'Stripe pages still open for a spot the player no longer has, so nobody pays for a spot they lost.';

--
-- Name: tournament_join_problem(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.tournament_join_problem(p_user uuid) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  tier public.tiers := public.tier_of(p_user, now());
  missing text;
  owed text := public.owed_problem(p_user);
begin
  if tier.id is not null and not tier.can_sign_up then
    return 'Your account cannot sign up right now. Talk to a coach.';
  end if;
  if owed is not null then return owed; end if;
  missing := public.missing_agreement(p_user);
  if missing = 'code_of_conduct' then return 'Accept the code of conduct on your Account page first.'; end if;
  if missing = 'usa_water_polo' then return 'Accept the USA Water Polo agreement on your Account page first.'; end if;
  return public.profile_problem(p_user);
end;
$$;

--
-- Name: tournament_pay_by(public.tournaments, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.tournament_pay_by(t public.tournaments, p_spot_at timestamp with time zone) RETURNS date
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select case when t.price_cents > 0 and p_spot_at is not null
    then greatest(t.payment_due_on, (p_spot_at at time zone 'America/Los_Angeles')::date + 3) end
  where t.payment_due_on is not null
$$;

--
-- Name: FUNCTION tournament_pay_by(t public.tournaments, p_spot_at timestamp with time zone); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.tournament_pay_by(t public.tournaments, p_spot_at timestamp with time zone) IS 'The last Pacific day to pay for a spot: the tournament''s pay-by date, or 3 days after getting the spot if later.';

--
-- Name: tournament_pay_line(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.tournament_pay_line(p_tournament uuid, p_user uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce((
    select 'Pay ' || public.fmt_money(t.price_cents) || ' by '
      || to_char(public.tournament_pay_by(t, p.spot_at), 'FMDay Mon FMDD') || ' to keep your spot: '
      || (select s.site_url from public.settings s where s.id = 1) || '/#tournaments' || chr(10) || chr(10)
    from public.tournaments t join public.tournament_players p on p.tournament_id = t.id
    where t.id = p_tournament and p.user_id = p_user and public.tournament_payment_state(t, p) in ('due', 'late')
  ), '')
$$;

--
-- Name: tournament_payable(public.tournaments); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.tournament_payable(t public.tournaments) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select t.price_cents > 0 and t.payment_due_on is not null and t.refund_until is not null
    and t.starts_on > public.pacific_today()
$$;

--
-- Name: FUNCTION tournament_payable(t public.tournaments); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.tournament_payable(t public.tournaments) IS 'Players with a spot can pay: the price, the pay-by date and the refund date are set, and it hasn''t started.';

--
-- Name: tournament_players; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tournament_players (
    tournament_id uuid NOT NULL,
    user_id uuid NOT NULL,
    answer text NOT NULL,
    role text,
    status text,
    said_in_at timestamp with time zone,
    team smallint,
    answered_at timestamp with time zone DEFAULT now() NOT NULL,
    spot_at timestamp with time zone,
    pay_reminded_at timestamp with time zone,
    pay_late_told_at timestamp with time zone,
    CONSTRAINT tournament_players_answer_check CHECK ((answer = ANY (ARRAY['in'::text, 'maybe'::text, 'out'::text]))),
    CONSTRAINT tournament_players_in CHECK (
CASE
    WHEN (answer = 'in'::text) THEN ((role IS NOT NULL) AND (status IS NOT NULL) AND (said_in_at IS NOT NULL))
    ELSE ((role IS NULL) AND (status IS NULL) AND (said_in_at IS NULL))
END),
    CONSTRAINT tournament_players_role_check CHECK ((role = ANY (ARRAY['field'::text, 'goalie'::text]))),
    CONSTRAINT tournament_players_spot_at CHECK (((spot_at IS NULL) = (status IS DISTINCT FROM 'spot'::text))),
    CONSTRAINT tournament_players_status_check CHECK ((status = ANY (ARRAY['spot'::text, 'waitlist'::text]))),
    CONSTRAINT tournament_players_team_check CHECK (((team >= 1) AND (team <= 4))),
    CONSTRAINT tournament_players_team_needs_spot CHECK (((team IS NULL) OR (status = 'spot'::text)))
);

--
-- Name: TABLE tournament_players; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.tournament_players IS 'Each player''s answer to a tournament, with their spot or waitlist place and team. One row a player, so one team.';

--
-- Name: COLUMN tournament_players.said_in_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.tournament_players.said_in_at IS 'When their current In was given. It sets the order of spots, and later the order for cap numbers.';

--
-- Name: COLUMN tournament_players.spot_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.tournament_players.spot_at IS 'When they got their current spot. A spot given near or after the pay-by date gets 3 days to pay.';

--
-- Name: tournament_payment_state(public.tournaments, public.tournament_players); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.tournament_payment_state(t public.tournaments, p public.tournament_players) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case
    when p.status = 'spot' then coalesce(
      (select case tp.method when 'coach' then 'paid_outside' else 'paid' end from public.tournament_payments tp
       where tp.tournament_id = t.id and tp.user_id = p.user_id and tp.status = 'paid'),
      case when public.tournament_payable(t) then
        case when public.tournament_pay_by(t, p.spot_at) < public.pacific_today() then 'late' else 'due' end end)
    else (
      select case when tp.status = 'refund' and public.refunded_so_far(tp.payment_intent) >= tp.amount_cents
                  then 'refunded' else tp.status end
      from public.tournament_payments tp
      where tp.tournament_id = t.id and tp.user_id = p.user_id and tp.status in ('dropped', 'refund')
      order by greatest(tp.refund_owed_at, tp.left_at) desc limit 1
    ) end
$$;

--
-- Name: tournament_refund_refused(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.tournament_refund_refused(p_payment uuid, p_try integer) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  update public.tournament_payments set refund_tries = p_try + 1 where id = p_payment and refund_tries = p_try
$$;

--
-- Name: tournament_refunds_due(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.tournament_refunds_due(p_payment uuid DEFAULT NULL::uuid) RETURNS TABLE(payment_id uuid, payment_intent text, amount_cents integer, owed_since timestamp with time zone, tries integer)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select tp.id, tp.payment_intent, tp.amount_cents - public.refunded_so_far(tp.payment_intent), tp.refund_owed_at,
    tp.refund_tries
  from public.tournament_payments tp
  where tp.status = 'refund' and (p_payment is null or tp.id = p_payment)
    and tp.amount_cents > public.refunded_so_far(tp.payment_intent)
    and not exists (select 1 from public.payments p join public.refund_failures f on f.payment_id = p.id
                    where p.stripe_id = tp.payment_intent and f.failed_at >= tp.refund_owed_at)
  order by tp.refund_owed_at, tp.id
$$;

--
-- Name: FUNCTION tournament_refunds_due(p_payment uuid); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.tournament_refunds_due(p_payment uuid) IS 'Tournament refunds still to send. One that failed in Stripe leaves this list and shows under Needs review instead.';

--
-- Name: tournament_rosters(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.tournament_rosters() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare staff boolean := public.is_staff();
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.closed_at is null) then
    raise exception 'Sign in to view tournaments.';
  end if;
  return coalesce((
    select jsonb_object_agg(r.tournament_id, r.players) from (
      select p.tournament_id, jsonb_agg(
        case when staff then jsonb_build_object(
          'user_id', p.user_id, 'name', public.person_name(p.user_id), 'answer', p.answer, 'role', p.role,
          'status', p.status, 'said_in_at', p.said_in_at, 'team', p.team, 'cap_numbers', pf.cap_numbers,
          'payment', public.tournament_payment_state(t, p), 'pay_by', public.tournament_pay_by(t, p.spot_at)
        ) else jsonb_build_object(
          'name', coalesce(nullif(btrim(pf.first_name || case when pf.last_name <> ''
            then ' ' || left(pf.last_name, 1) || '.' else '' end), ''), 'Player'),
          'role', p.role, 'status', p.status,
          'team', case when t.team_count > 1 and t.teams_published_at is not null then p.team end
        ) end
        order by p.answer, p.status, p.role, p.said_in_at, p.answered_at, p.user_id
      ) as players
      from public.tournament_players p
      join public.tournaments t on t.id = p.tournament_id
      join public.profiles pf on pf.id = p.user_id
      where t.ends_on >= public.pacific_today() and (staff or p.status = 'spot')
      group by p.tournament_id
    ) r
  ), '{}'::jsonb);
end;
$$;

--
-- Name: FUNCTION tournament_rosters(); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.tournament_rosters() IS 'Rosters of upcoming tournaments, as much of each as the caller may see.';

--
-- Name: treasurer_check_range(date, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.treasurer_check_range(p_start date, p_end date) RETURNS void
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $$
begin
  if p_start is null or p_end is null or not isfinite(p_start) or not isfinite(p_end)
       or p_end < p_start or p_end - p_start > 370 then
    raise exception 'Choose a report range of up to 371 days.';
  end if;
end;
$$;

--
-- Name: true_up_credit(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.true_up_credit(p_signup uuid, p_card integer) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups; need int; take int;
begin
  select * into s from public.signups where id = p_signup for update;
  need := greatest(coalesce(s.amount_cents, 0) + s.credit_cents - coalesce(p_card, 0), 0);
  if s.credit_cents > need then
    insert into public.account_credit (user_id, cents, reason, signup_id, note)
      values (s.user_id, s.credit_cents - need, 'returned', s.id, 'Paid by card: ' || public.session_label(s.practice_id));
    update public.signups set credit_cents = need where id = s.id;
    return need;
  elsif s.credit_cents < need then
    perform public.lock_account_credit(s.user_id);
    take := least(public.account_balance(s.user_id), need - s.credit_cents);
    if take > 0 then
      insert into public.account_credit (user_id, cents, reason, signup_id, note)
        values (s.user_id, -take, 'used', s.id, public.session_label(s.practice_id));
      update public.signups set credit_cents = credit_cents + take where id = s.id;
    end if;
    return s.credit_cents + take;
  end if;
  return s.credit_cents;
end;
$$;

--
-- Name: under_18(date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.under_18(p_birthday date) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select coalesce(p_birthday > ((now() at time zone 'America/Los_Angeles')::date - interval '18 years')::date, false)
$$;

--
-- Name: under_18_message(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.under_18_message() RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select 'Your birthday says you''re under 18, and this app is for adults only. If it''s wrong, correct it on your '
    || 'Account page. If it''s right, email secretary@tsunamipolo.org.'
$$;

--
-- Name: update_checkout_refund_state(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_checkout_refund_state(p_refund text, p_state text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if p_state not in ('succeeded','failed','canceled') then return; end if;
  p_state := public.merge_checkout_refund_state(p_refund,p_state);
  update public.membership_checkout_attempts set refund_state=p_state,
    status=case when p_state='succeeded' then 'refunded' else 'failed' end, updated_at=now()
    where refund_id=p_refund and coalesce(refund_state,'') not in ('failed','canceled');
  update public.rejected_pack_checkouts set refund_state=p_state
    where refund_id=p_refund and coalesce(refund_state,'') not in ('failed','canceled');
end;
$$;

--
-- Name: update_coach_charge_refund_status(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_coach_charge_refund_status(p_refund text, p_status text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if p_status is null or p_status not in ('pending', 'requires_action', 'succeeded', 'failed', 'canceled') then
    raise exception 'Invalid Stripe refund status.';
  end if;
  update public.coach_charge_attempts
  set stripe_refund_status = p_status,
      state = case
        when p_status = 'succeeded' then 'completed'
        when p_status in ('failed', 'canceled') then 'pending'
        else state
      end
  where stripe_refund_id = p_refund and state <> 'failed';
end;
$$;

--
-- Name: usable_code(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.usable_code(p_user uuid, p_plan uuid DEFAULT NULL::uuid) RETURNS public.discount_codes
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select c.* from public.profiles p join public.discount_codes c on c.id = p.discount_code_id
  where p.id = p_user and public.code_live_at(c, now())
    and case when p_plan is null then c.for_practices else p_plan = any (c.plan_ids) end
    and (c.max_uses is null or public.code_uses(c.id) < c.max_uses);
$$;

--
-- Name: usaw_warning(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.usaw_warning(p_user uuid, p_practice uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(
    (select 'USA Water Polo shows your membership as ' || p.usaw_status
            || coalesce(' (as of ' || to_char(p.usaw_status_as_of, 'Mon FMDD, YYYY') || ')', '')
            || '. Sign in at USA Water Polo to finish it so you''re covered at practice.'
     from public.profiles p
     where p.id = p_user and p.usaw_status in ('Action Required', 'Unpaid', 'Invalid')),
    (select 'Your USA Water Polo membership expires before this '
            || case pr.kind when 'practice' then 'practice' when 'event' then 'event' else 'session' end
            || '. Renew it before then so you''re covered.'
     from public.profiles p, public.practices pr
     where p.id = p_user and pr.id = p_practice and p.usaw_expires is not null
       and p.usaw_expires < (pr.starts_at at time zone 'America/Los_Angeles')::date));
$$;

--
-- Name: use_account_credit(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.use_account_credit(p_signup uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare s public.signups; take int; owed boolean;
begin
  select * into s from public.signups where id = p_signup for update;
  if not found then raise exception 'Signup not found.'; end if;
  owed := s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null;
  if not (owed or (s.status = 'pending' and s.hold_expires_at > now())) then
    return jsonb_build_object('paid', false, 'amount_cents', s.amount_cents, 'credit_cents', s.credit_cents, 'used', 0);
  end if;
  if s.status = 'pending' and public.owed_problem(s.user_id) is not null then
    return jsonb_build_object('paid', false, 'amount_cents', s.amount_cents, 'credit_cents', s.credit_cents,
      'used', 0, 'problem', public.owed_problem(s.user_id));
  end if;
  if exists (select 1 from public.booking_checkout_reservations
             where kind = 'practice' and booking_id = s.id) then
    return jsonb_build_object('paid', false, 'amount_cents', s.amount_cents, 'credit_cents', s.credit_cents,
      'used', 0, 'checkout_in_flight', true);
  end if;
  take := 0;
  if coalesce(s.amount_cents, 0) > 0 then
    perform public.lock_account_credit(s.user_id);
    take := least(public.account_balance(s.user_id), s.amount_cents);
    if take > 0 then
      insert into public.account_credit (user_id, cents, reason, signup_id, note)
        values (s.user_id, -take, 'used', s.id, public.session_label(s.practice_id));
    end if;
  end if;
  if take = 0 and not (coalesce(s.amount_cents, 0) = 0 and s.credit_cents > 0) then
    return jsonb_build_object('paid', false, 'amount_cents', s.amount_cents, 'credit_cents', s.credit_cents, 'used', 0);
  end if;
  update public.signups set amount_cents = amount_cents - take, credit_cents = credit_cents + take
    where id = s.id returning * into s;
  if s.amount_cents = 0 then
    update public.signups set status = 'confirmed', paid_via = 'credit_account', hold_expires_at = null, owed_since = null
      where id = s.id returning * into s;
  end if;
  return jsonb_build_object('paid', s.amount_cents = 0, 'amount_cents', s.amount_cents, 'credit_cents', s.credit_cents, 'used', take);
end;
$$;

--
-- Name: user_for_stripe(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.user_for_stripe(p_user uuid, p_customer text) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce((select id from public.profiles where id = p_user),
                  (select id from public.profiles where stripe_customer_id = p_customer and p_customer is not null limit 1));
$$;

--
-- Name: apply(uuid, uuid); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.apply(p_customer uuid, p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
declare c teamup.customers; e jsonb; mem jsonb; cr jsonb; a record; s record; n int := 0; gone int := 0; blocked uuid;
  ours public.memberships; packs text[] := '{}'; used_here int; cid uuid;
begin
  select * into c from teamup.customers where id = p_customer for update;
  e := teamup.entitlements(c.id);
  mem := e -> 'membership';

  -- Membership
  select * into ours from public.memberships where user_id = p_user for update;
  if jsonb_typeof(mem) = 'object' then
    if ours.user_id is not null and not (ours.source = 'teamup' and ours.teamup_customer = c.id)
       and public.member_covers(p_user, now()) then
      e := e || jsonb_build_object('membership_not_applied', 'They already had a membership here; nothing was changed.');
    else
      insert into public.memberships (user_id, plan_id, stripe_subscription_id, status, current_period_end, cancel_at_period_end,
                                      source, note, teamup_customer, updated_at)
      values (p_user, (mem ->> 'plan_id')::uuid, null, 'active', (mem ->> 'ends')::timestamptz, mem ->> 'ends' is not null,
              'teamup', 'Carried over from TeamUp: ' || (mem ->> 'membership'), c.id, now())
      on conflict (user_id) do update set plan_id = excluded.plan_id, stripe_subscription_id = null, status = 'active',
        current_period_end = excluded.current_period_end, cancel_at_period_end = excluded.cancel_at_period_end,
        source = 'teamup', note = excluded.note, teamup_customer = c.id,
        reminded_at = case when public.memberships.current_period_end is distinct from excluded.current_period_end
                           then null else public.memberships.reminded_at end,
        updated_at = now();
    end if;
  elsif ours.source = 'teamup' and ours.teamup_customer = c.id and ours.status = 'active' then
    -- The latest exports no longer show an active membership: it ended in TeamUp.
    update public.memberships set status = 'canceled', current_period_end = least(coalesce(current_period_end, now()), now()),
      updated_at = now() where user_id = p_user;
  end if;

  -- Credits: one row per TeamUp pack, granted = what TeamUp says is left (uses here are subtracted by credits_left).
  for cr in select * from jsonb_array_elements(e -> 'credits') loop
    packs := packs || (cr ->> 'membership');
    select id into cid from public.credits where teamup_customer = c.id and teamup_pack = cr ->> 'membership' and user_id = p_user;
    if cid is null then
      insert into public.credits (user_id, kinds, granted, expires_on, note, source, teamup_customer, teamup_pack)
      values (p_user, array(select jsonb_array_elements_text(cr -> 'kinds')), (cr ->> 'count')::int, (cr ->> 'expires_on')::date,
              'TeamUp ' || (cr ->> 'membership'), 'teamup', c.id, cr ->> 'membership');
    else
      used_here := (select granted from public.credits where id = cid) - public.credits_left(cid);
      update public.credits set granted = greatest((cr ->> 'count')::int + used_here, used_here, 1),
        expires_on = (cr ->> 'expires_on')::date where id = cid;
    end if;
  end loop;
  for cid in select id from public.credits where teamup_customer = c.id and user_id = p_user and not (teamup_pack = any (packs)) loop
    used_here := (select granted from public.credits where id = cid) - public.credits_left(cid);
    if used_here = 0 then delete from public.credits where id = cid;
    else update public.credits set granted = used_here where id = cid; end if;
  end loop;

  if coalesce(c.registration_blocked, false) and (select tier_id from public.profiles where id = p_user) is null then
    select id into blocked from public.tiers where not can_sign_up order by sort limit 1;
    update public.profiles set tier_id = blocked, tier_until = null, tier_note = 'Registration blocked in TeamUp' where id = p_user;
  end if;

  -- Future registrations become signups here (they already held the spot). Paid or covered in TeamUp.
  for a in
    select distinct on (x.practice_id) x.*, pr.kind from teamup.attendances x join public.practices pr on pr.id = x.practice_id
    where x.email = c.email and x.status = 'registered' and pr.starts_at > now() and not pr.cancelled
    order by x.practice_id, x.id
  loop
    continue when exists (select 1 from public.signups s2 where s2.practice_id = a.practice_id and s2.user_id = p_user);
    insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents, from_teamup)
    values (a.practice_id, p_user, a.role, 'confirmed', 'teamup', 0, true);
    n := n + 1;
  end loop;
  -- Registrations cancelled in TeamUp since the last import: cancel their signups here and offer the spot.
  for s in
    select s2.id, s2.practice_id from public.signups s2 join public.practices pr on pr.id = s2.practice_id
    where s2.user_id = p_user and s2.from_teamup and s2.paid_via = 'teamup' and s2.status = 'confirmed' and pr.starts_at > now()
      and not exists (select 1 from teamup.attendances x where x.email = c.email and x.practice_id = s2.practice_id
                      and x.status = 'registered')
  loop
    update public.signups set status = 'cancelled', cancelled_at = now(), cancel_reason = 'coach', hold_expires_at = null
    where id = s.id;
    perform public.promote_waitlist(s.practice_id);
    gone := gone + 1;
  end loop;

  e := e || jsonb_build_object('signups_made', n, 'signups_cancelled', gone);
  update teamup.customers set applied_at = now(), applied = e where id = c.id;
  return e;
end;
$$;

--
-- Name: auto_link(); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.auto_link() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
declare r record; n int := 0;
begin
  for r in
    with uu as materialized (
      select u.id, u.created_at, teamup.norm_email(u.email) as em, teamup.find_customer(u.email) as customer
      from auth.users u join public.profiles pf on pf.id = u.id
      where u.email_confirmed_at is not null
        and not exists (select 1 from teamup.customers x where x.linked_user = u.id))
    select uu.customer, uu.id as user_id from uu join teamup.customers c on c.id = uu.customer
    where c.linked_user is null and not c.no_auto_link
    order by coalesce(uu.em = c.email, false) desc, uu.created_at, uu.id
  loop
    continue when exists (select 1 from teamup.customers where id = r.customer and linked_user is not null)
               or exists (select 1 from teamup.customers where linked_user = r.user_id);
    perform teamup.link(r.customer, r.user_id, null);
    n := n + 1;
  end loop;
  return n;
end;
$$;

--
-- Name: base_class(text); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.base_class(p text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'teamup', 'public'
    AS $$
  select coalesce(nullif(trim(regexp_replace(coalesce(p, ''), '^\s*goalies?\s*[-:]\s*', '', 'i')), ''), 'Session');
$$;

--
-- Name: cancelled_here(uuid, uuid); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.cancelled_here(p_practice uuid, p_user uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
  select p_practice is not null and p_user is not null and exists (
    select 1 from public.signups s where s.practice_id = p_practice and s.user_id = p_user and s.from_teamup
      and s.status = 'cancelled' and not s.late_cancel);
$$;

--
-- Name: class_kind(text); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.class_kind(p text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'teamup', 'public'
    AS $$
  select case when p ilike '%bootcamp%' then 'bootcamp'
              when p ilike '%olympic%' then 'olympic_club'
              when p ilike '%practice%' then 'practice'
              else 'event' end;
$$;

--
-- Name: clean_notes(text); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.clean_notes(t text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'teamup', 'public'
    AS $$
  select nullif(string_agg(trim(x), '; '), '')
  from regexp_split_to_table(coalesce(t, ''), '\s*[\r\n;,]+\s*') as x
  where trim(x) <> '' and trim(x) !~* '(covid|vaccin|vax|booster|dose|moderna|pfizer|janssen|novavax|immuni[sz]|jab|shot)';
$$;

--
-- Name: closed_hash(text); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.closed_hash(p text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'teamup', 'public'
    AS $$
  select case when nullif(trim(p), '') is null then null
              else encode(sha256(convert_to('tsunami closed account|' || p, 'UTF8')), 'hex') end;
$$;

--
-- Name: day(text); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.day(t text) RETURNS date
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'teamup', 'public'
    AS $$
begin
  if t is null or t !~ '^\s*\d{4}-\d{2}-\d{2}' then return null; end if;
  return left(trim(t), 10)::date;
exception when others then return null;
end;
$$;

--
-- Name: drop_bad_emails(); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.drop_bad_emails() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'teamup', 'public'
    AS $_$
declare n int;
begin
  delete from teamup.attendances where email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$';
  delete from teamup.invoices where email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$';
  delete from teamup.memberships where email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$';
  delete from teamup.account_credits where email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$';
  delete from teamup.customers where email is not null and email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and linked_user is null;
  get diagnostics n = row_count;
  return n;
end;
$_$;

--
-- Name: dupe_side(uuid); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.dupe_side(p_customer uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
  select jsonb_build_object(
    'id', c.id, 'name', c.name, 'email', c.email, 'other_names', to_jsonb(c.other_names),
    'also_emails', coalesce((select jsonb_agg(substr(a.key, 7) order by a.key) from teamup.aliases a
                             where a.customer = c.id and a.key like 'email:%'), '[]'::jsonb),
    'phone', c.phone, 'birthday', c.birthday, 'in_customer_list', c.in_customer_list,
    'sessions', greatest(coalesce(c.events_count, 0) + c.merged_events_count, coalesce(s.n, 0)),
    'first_session', s.first_at, 'last_session', greatest(c.last_registration, c.merged_last_seen, s.last_at),
    'active_memberships', coalesce((select jsonb_agg(distinct m.membership) from teamup.memberships m
                                    where m.email = c.email and m.status = 'active'), '[]'::jsonb),
    'linked', c.linked_user is not null,
    'linked_name', case when c.linked_user is not null then public.person_name(c.linked_user) end)
  from teamup.customers c
  left join lateral (select count(*) filter (where a.status in ('attended', 'registered') and a.starts_at < now())::int as n,
                            min(a.starts_at) as first_at, max(a.starts_at) filter (where a.starts_at < now()) as last_at
                     from teamup.attendances a where a.email = c.email) s on true
  where c.id = p_customer;
$$;

--
-- Name: entitlements(uuid); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.entitlements(p_customer uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
declare
  tz constant text := 'America/Los_Angeles';
  c teamup.customers; ref date; ref_ts timestamptz; m record; best jsonb; cand jsonb;
  credits jsonb := '[]'; notes jsonb := '[]'; skipped jsonb := '[]';
  pl public.plans; ends timestamptz; k int; i int; nxt date; size int; uses int; last_inv text;
begin
  select * into c from teamup.customers where id = p_customer;
  if not found then return null; end if;
  select max(imported_at) into ref_ts from teamup.imports where kind = 'memberships';
  ref_ts := coalesce(ref_ts, now());
  ref := (ref_ts at time zone tz)::date;
  for m in select * from teamup.memberships where email = c.email and status = 'active' order by start_date nulls last, id loop
    if m.membership ~* '^\s*tsunami (member|waitlist)' then
      notes := notes || to_jsonb(m.membership || ' (TeamUp tag, not carried over)');
      continue;
    end if;
    if m.type = 'pack' or m.membership ~* '\d+\s*-?\s*pack' then
      size := (regexp_match(m.membership, '(\d+)\s*-?\s*[Pp]ack'))[1]::int;
      if size is null then
        skipped := skipped || jsonb_build_object('membership', m.membership, 'reason', 'pack size unknown');
        continue;
      end if;
      select count(*) into uses from teamup.attendances a
      where a.email = c.email and a.membership = m.membership
        and a.status in ('attended', 'registered', 'late cancelled', 'no show')
        and not teamup.cancelled_here(a.practice_id, c.linked_user);
      if size - uses > 0 then
        credits := credits || jsonb_build_object('membership', m.membership, 'size', size, 'used', uses, 'count', size - uses,
                     'kinds', case when m.membership ilike '%bootcamp%' then '["bootcamp"]'::jsonb
                                   when m.membership ilike '%olympic%' then '["olympic_club"]'::jsonb else '["practice"]'::jsonb end,
                     'expires_on', m.expiration_date);
      else
        notes := notes || to_jsonb(m.membership || ': all ' || size || ' used');
      end if;
      continue;
    end if;

    select lower(i2.status) into last_inv from teamup.invoices i2
    where i2.email = c.email and (i2.customer_membership = m.membership or i2.description ilike '%' || m.membership || '%')
    order by coalesce(i2.payment_at, i2.invoice_date::timestamptz) desc nulls last, i2.id desc limit 1;
    if last_inv = 'failed' and m.membership !~* 'complimentary' then
      skipped := skipped || jsonb_build_object('membership', m.membership, 'reason', 'its last payment failed');
      continue;
    end if;

    pl := null; ends := null;
    if m.membership ~* 'complimentary' then
      select * into pl from public.plans where billing = 'coach' order by sort limit 1;
      ends := case when m.expiration_date is not null then (m.expiration_date + 1)::timestamp at time zone tz end;
    elsif m.membership ~* 'annual' then
      select * into pl from public.plans where billing = 'once' and active order by sort limit 1;
      if m.expiration_date is null and m.start_date is null then
        skipped := skipped || jsonb_build_object('membership', m.membership, 'reason', 'no start or expiration date');
        continue;
      end if;
      ends := (coalesce(m.expiration_date, m.start_date + 364) + 1)::timestamp at time zone tz;
    elsif m.membership ~* '(monthly|quarterly)' then
      k := case when m.membership ~* 'quarterly' then 3 else 1 end;
      select * into pl from public.plans where billing = 'subscription' and interval = 'month' and interval_count = k and active
        order by sort limit 1;
      if m.expiration_date is not null then
        ends := (m.expiration_date + 1)::timestamp at time zone tz;
      elsif m.start_date is null then
        skipped := skipped || jsonb_build_object('membership', m.membership, 'reason', 'no start date');
        continue;
      else
        i := 0; nxt := m.start_date;
        while nxt <= ref loop
          i := i + 1;
          nxt := (m.start_date + make_interval(months => i * k))::date;
        end loop;
        ends := nxt::timestamp at time zone tz;            -- covered through the day before the next billing date
      end if;
    else
      skipped := skipped || jsonb_build_object('membership', m.membership, 'reason', 'not a membership the new app has');
      continue;
    end if;
    if pl.id is null then
      skipped := skipped || jsonb_build_object('membership', m.membership, 'reason', 'no matching plan in the new app');
      continue;
    end if;
    cand := jsonb_build_object('membership', m.membership, 'plan_id', pl.id, 'plan', pl.name, 'ends', ends,
                               'complimentary', pl.billing = 'coach');
    if best is null
       or ((cand ->> 'complimentary')::boolean and not (best ->> 'complimentary')::boolean)
       or (not (best ->> 'complimentary')::boolean and not (cand ->> 'complimentary')::boolean
           and (cand ->> 'ends')::timestamptz > (best ->> 'ends')::timestamptz) then
      if best is not null then notes := notes || to_jsonb('Also had ' || (best ->> 'membership')); end if;
      best := cand;
    else
      notes := notes || to_jsonb('Also had ' || m.membership);
    end if;
  end loop;
  if best is not null and best ->> 'ends' is not null and (best ->> 'ends')::timestamptz <= now() then
    notes := notes || to_jsonb((best ->> 'membership') || ' has already ended');
    best := null;
  end if;
  return jsonb_build_object('membership', best, 'credits', credits, 'notes', notes, 'skipped', skipped,
    'credit_balance_cents', (select coalesce(sum(balance_cents), 0)::int from teamup.account_credits where email = c.email),
    'blocked', coalesce(c.registration_blocked, false),
    'registrations', (select count(*)::int from teamup.attendances a join public.practices pr on pr.id = a.practice_id
                      where a.email = c.email and a.status = 'registered' and pr.starts_at > now() and not pr.cancelled));
end;
$$;

--
-- Name: f(jsonb, text[]); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.f(j jsonb, VARIADIC keys text[]) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'teamup', 'public'
    AS $$
  select nullif(trim(j ->> k), '') from unnest(keys) with ordinality as u(k, n)
  where nullif(trim(j ->> k), '') is not null order by n limit 1;
$$;

--
-- Name: find_customer(text); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.find_customer(p_email text) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
  select coalesce((select id from teamup.customers where email = teamup.norm_email(p_email)),
                  (select customer from teamup.aliases where key = 'email:' || teamup.norm_email(p_email)));
$$;

--
-- Name: forget_aliases(); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.forget_aliases() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'teamup', 'public'
    AS $$
begin
  insert into teamup.closed_people (hash)
  select teamup.closed_hash(substr(key, strpos(key, ':') + 1)) from teamup.aliases where customer = old.id
  on conflict do nothing;
  return old;
end;
$$;

--
-- Name: history(uuid); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.history(p_customer uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
  select jsonb_build_object(
    'attendances', coalesce((select jsonb_agg(jsonb_build_object('starts_at', a.starts_at, 'class_type', a.class_type, 'venue', a.venue,
                                                                 'status', a.status, 'booking_method', a.booking_method, 'membership', a.membership)
                                              order by a.starts_at desc)
                             from teamup.attendances a where a.email = c.email), '[]'::jsonb),
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('date', coalesce(i.payment_at::date, i.invoice_date), 'description', i.description,
                                                              'total_cents', i.total_cents, 'refunds_cents', i.refunds_cents, 'status', i.status,
                                                              'discount_code', i.discount_code)
                                           order by coalesce(i.payment_at::date, i.invoice_date) desc)
                          from teamup.invoices i where i.email = c.email), '[]'::jsonb),
    'memberships', coalesce((select jsonb_agg(jsonb_build_object('membership', m.membership, 'type', m.type, 'status', m.status,
                                                                 'start_date', m.start_date, 'expiration_date', m.expiration_date)
                                              order by m.start_date desc nulls last)
                             from teamup.memberships m where m.email = c.email), '[]'::jsonb))
  from teamup.customers c where c.id = p_customer;
$$;

--
-- Name: history_parts(text[], uuid); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.history_parts(p_emails text[], p_user uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
  select jsonb_build_object(
    'sessions', coalesce((select jsonb_agg(jsonb_build_object('source', 'teamup', 'starts_at', a.starts_at,
          'what', teamup.session_name(a.class_type), 'venue', a.venue, 'role', a.role,
          'status', teamup.session_status(a.status, a.starts_at),
          'paid_with', nullif(concat_ws(': ', nullif(a.booking_method, ''), nullif(a.membership, '')), ''), 'amount_cents', null)
        order by a.starts_at desc)
      from teamup.attendances a
      where a.email = any (p_emails) and a.starts_at is not null
        and not exists (select 1 from public.signups s
                        where p_user is not null and s.user_id = p_user and s.practice_id = a.practice_id and s.from_teamup)), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('source', 'teamup', 'at', coalesce(i.payment_at, i.invoice_date::timestamptz),
          'description', coalesce(teamup.nice_item(i.description), ''), 'kind', 'teamup', 'amount_cents', coalesce(i.total_cents, 0),
          'refunded_cents', coalesce(i.refunds_cents, 0), 'status', lower(coalesce(i.status, '')), 'receipt_url', null)
        order by coalesce(i.payment_at, i.invoice_date::timestamptz) desc nulls last)
      from teamup.invoices i where i.email = any (p_emails)), '[]'::jsonb),
    'teamup_memberships', coalesce((select jsonb_agg(jsonb_build_object('membership', m.membership, 'type', m.type,
          'status', m.status, 'start_date', m.start_date, 'expiration_date', m.expiration_date)
        order by m.start_date desc nulls last)
      from teamup.memberships m where m.email = any (p_emails)), '[]'::jsonb));
$$;

--
-- Name: import_worker_healthy(); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.import_worker_healthy() RETURNS boolean
    LANGUAGE sql
    SET search_path TO ''
    AS $$
  select exists (select 1 from teamup.import_worker_config
    where singleton and available and last_worker_run_at >= clock_timestamp() - interval '7 minutes');
$$;

--
-- Name: is_closed(text, text); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.is_closed(p_email text, p_fingerprint text DEFAULT NULL::text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'teamup', 'public'
    AS $$
  select exists (select 1 from teamup.closed_people
                 where hash in (teamup.closed_hash(teamup.norm_email(p_email)), teamup.closed_hash(p_fingerprint)));
$$;

--
-- Name: link(uuid, uuid, uuid); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.link(p_customer uuid, p_user uuid, p_by uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
declare c teamup.customers; other uuid; before public.profiles; after public.profiles;
begin
  select * into c from teamup.customers where id = p_customer for update;
  if not found then raise exception 'No such TeamUp person.'; end if;
  if c.linked_user is not null and c.linked_user <> p_user then
    raise exception 'This TeamUp record is already connected to another account.';
  end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'No such account.'; end if;
  select id into other from teamup.customers where linked_user = p_user and id <> c.id order by linked_at nulls last, id limit 1;
  if other is not null then
    perform teamup.merge(other, c.id);
    select * into c from teamup.customers where id = other for update;
  end if;
  update teamup.customers set linked_user = p_user, linked_at = coalesce(linked_at, now()), linked_by = p_by, no_auto_link = false
  where id = c.id;
  select * into before from public.profiles where id = p_user;
  perform set_config('usawp.applying', 'on', true);   -- a link filling the number is not the player choosing (usawp_clear_status)
  update public.profiles p set
    first_name = case when p.first_name = '' then split_part(trim(c.name), ' ', 1) else p.first_name end,
    last_name = case when p.last_name = '' then regexp_replace(trim(c.name), '^\S+\s*', '') else p.last_name end,
    phone = coalesce(p.phone, c.phone), birthday = coalesce(p.birthday, c.birthday),
    gender = coalesce(p.gender, c.gender), pronouns = coalesce(p.pronouns, c.pronouns),
    address_line1 = coalesce(p.address_line1, c.address_line1), address_line2 = coalesce(p.address_line2, c.address_line2),
    city = coalesce(p.city, c.city), region = coalesce(p.region, c.region), postcode = coalesce(p.postcode, c.postcode),
    country = coalesce(p.country, c.country),
    emergency_name = coalesce(p.emergency_name, c.emergency_name),
    emergency_relationship = coalesce(p.emergency_relationship, c.emergency_relationship),
    emergency_phone = coalesce(p.emergency_phone, c.emergency_phone),
    usaw_number = coalesce(p.usaw_number, c.usaw_number),
    usaw_expires = greatest(p.usaw_expires, case when btrim(coalesce(p.usaw_number, c.usaw_number)) is not distinct from btrim(c.usaw_number)
                                                 then c.usaw_expires end),
    -- the TeamUp person's expiry and status come over only when the account ends up with the person's number; the status when it is newer than the account's and belongs to the number the account ends up with
    usaw_status = case when c.usaw_status_as_of is not null and (p.usaw_status_as_of is null or p.usaw_status_as_of < c.usaw_status_as_of)
                            and btrim(coalesce(p.usaw_number, c.usaw_number)) is not distinct from btrim(c.usaw_number)
                       then c.usaw_status else p.usaw_status end,
    usaw_status_as_of = case when c.usaw_status_as_of is not null and (p.usaw_status_as_of is null or p.usaw_status_as_of < c.usaw_status_as_of)
                                  and btrim(coalesce(p.usaw_number, c.usaw_number)) is not distinct from btrim(c.usaw_number)
                             then c.usaw_status_as_of else p.usaw_status_as_of end,
    marketing_preference = coalesce(p.marketing_preference, c.marketing_preference),
    -- the TeamUp person's open question comes along when the account has none and ends up with one of the offered numbers or none
    usaw_choice = case when p.usaw_choice is null and c.usaw_choice is not null
                            and (coalesce(p.usaw_number, c.usaw_number) is null
                                 or btrim(coalesce(p.usaw_number, c.usaw_number)) in (select e ->> 'number' from jsonb_array_elements(c.usaw_choice) e))
                       then c.usaw_choice else p.usaw_choice end
  where p.id = p_user
  returning p.* into after;
  perform set_config('usawp.applying', 'off', true);
  -- Anything filled in from TeamUp: the player confirms their details before signing up.
  -- (USA Water Polo's own details, expiry, status and question, never ask the player to confirm again)
  if to_jsonb(after) - array['usaw_expires', 'usaw_status', 'usaw_status_as_of', 'usaw_choice']
     is distinct from to_jsonb(before) - array['usaw_expires', 'usaw_status', 'usaw_status_as_of', 'usaw_choice'] then
    update public.profiles set profile_confirmed_at = null where id = p_user;
  end if;
  -- A linked TeamUp record holds no question: it moved to the account above, or it goes (the player only sees the
  -- account's question; the next import asks on the account if the two memberships are still there)
  if c.usaw_choice is not null then
    update teamup.customers set usaw_choice = null where id = c.id;
  end if;
  -- The person's remembered USA Water Polo answers now belong to the account. On the same member number the later
  -- answer wins (usawp.answers has no uniqueness rule, so say it here).
  delete from usawp.answers x using teamup.customers tc
  where x.customer_id = tc.id and tc.linked_user = p_user
    and exists (select 1 from usawp.answers y where y.profile_id = p_user and y.member_number = x.member_number
                                                and y.answered_at >= x.answered_at);
  delete from usawp.answers y
  where y.profile_id = p_user
    and exists (select 1 from usawp.answers x join teamup.customers tc on tc.id = x.customer_id
                where tc.linked_user = p_user and x.member_number = y.member_number);
  update usawp.answers x set profile_id = p_user, customer_id = null
  from teamup.customers tc where x.customer_id = tc.id and tc.linked_user = p_user;
  -- The import's log lines about the TeamUp person (filled in, answered) now belong to the account, so closing it
  -- finds them. (A merge above already moved the other record's lines to c.)
  update public.activity_log set subject_user = p_user
  where subject_user is null and action in ('usawp_fill', 'usawp_answer', 'usawp_undo') and details ->> 'kind' = 'teamup'
    and details ->> 'record' in (c.id::text, p_customer::text);
  return teamup.apply(c.id, p_user);
end;
$$;

--
-- Name: local_ts(text, text); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.local_ts(p_date text, p_time text) RETURNS timestamp with time zone
    LANGUAGE plpgsql STABLE
    SET search_path TO 'teamup', 'public'
    AS $_$
declare d date := teamup.day(p_date); m text[]; h int;
begin
  if d is null then return null; end if;
  m := regexp_match(lower(coalesce(p_time, '')), '^\s*(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\.?\s*$');
  if m is not null then
    h := m[1]::int % 12 + case when m[3] = 'p' then 12 else 0 end;
    return (d + make_time(h, coalesce(m[2], '0')::int, 0)) at time zone 'America/Los_Angeles';
  end if;
  m := regexp_match(coalesce(p_time, ''), '^\s*(\d{1,2}):(\d{2})');
  if m is not null then return (d + make_time(m[1]::int, m[2]::int, 0)) at time zone 'America/Los_Angeles'; end if;
  return null;
exception when others then return null;
end;
$_$;

--
-- Name: match_registrations(); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.match_registrations() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
declare n int;
begin
  update teamup.attendances a set
    role = case when a.class_type ilike '%goalie%' then 'goalie' else 'field' end,
    practice_id = (select pr.id from public.practices pr
                   where not pr.cancelled
                     and pr.kind = case when a.class_type ilike '%bootcamp%' then 'bootcamp'
                                        when a.class_type ilike '%olympic%' then 'olympic_club' else 'practice' end
                     and (pr.starts_at at time zone 'America/Los_Angeles')::date = (a.starts_at at time zone 'America/Los_Angeles')::date
                     and abs(extract(epoch from pr.starts_at - a.starts_at)) <= 5400
                   order by abs(extract(epoch from pr.starts_at - a.starts_at)), pr.id limit 1)
  where a.starts_at is not null;
  select count(*) into n from teamup.attendances where status = 'registered' and starts_at > now() and practice_id is not null;
  return n;
end;
$$;

--
-- Name: merge(uuid, uuid); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.merge(p_keep uuid, p_drop uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
declare k teamup.customers; d teamup.customers; moved_fp text;
begin
  if p_keep is null or p_drop is null or p_keep = p_drop then raise exception 'Choose two different TeamUp people.'; end if;
  -- Lock both in a fixed order so two merges at once cannot deadlock.
  perform 1 from teamup.customers where id in (p_keep, p_drop) order by id for update;
  select * into k from teamup.customers where id = p_keep;
  select * into d from teamup.customers where id = p_drop;
  if k.id is null or d.id is null then raise exception 'No such TeamUp person.'; end if;
  if k.linked_user is not null and d.linked_user is not null and k.linked_user <> d.linked_user then
    raise exception 'These two TeamUp records are connected to different accounts. Disconnect one first.';
  end if;

  -- The other record's TeamUp rows are filed under the combined record's email (if it has none, it takes theirs).
  if d.email is not null and k.email is not null then
    update teamup.attendances set email = k.email where email = d.email;
    update teamup.invoices set email = k.email where email = d.email;
    update teamup.memberships set email = k.email where email = d.email;
    update teamup.account_credits set email = k.email where email = d.email;
  end if;
  update public.memberships set teamup_customer = k.id where teamup_customer = d.id;
  update public.credits set teamup_customer = k.id where teamup_customer = d.id;
  update teamup.aliases set customer = k.id where customer = d.id;
  -- Review notes about the other record: suggestions it was part of are worked out again from the combined record.
  delete from teamup.dupe_hints where d.id in (a, b);
  delete from teamup.not_same where d.id in (a, b);
  -- The other record's remembered USA Water Polo answers move to the combined record (the later answer wins on a number).
  delete from usawp.answers x
  where x.customer_id = d.id
    and exists (select 1 from usawp.answers y where y.customer_id = k.id and y.member_number = x.member_number
                                                and y.answered_at >= x.answered_at);
  delete from usawp.answers y
  where y.customer_id = k.id
    and exists (select 1 from usawp.answers x where x.customer_id = d.id and x.member_number = y.member_number);
  update usawp.answers set customer_id = k.id where customer_id = d.id;
  -- The import's log lines about the other record now point at the combined one, and at its account if either has one.
  update public.activity_log set details = jsonb_set(details, '{record}', to_jsonb(k.id::text)),
    subject_user = coalesce(subject_user, k.linked_user, d.linked_user)
  where action in ('usawp_fill', 'usawp_answer', 'usawp_undo') and details ->> 'kind' = 'teamup' and details ->> 'record' = d.id::text;
  update public.activity_log set subject_user = coalesce(k.linked_user, d.linked_user)
  where coalesce(k.linked_user, d.linked_user) is not null and subject_user is null
    and action in ('usawp_fill', 'usawp_answer', 'usawp_undo') and details ->> 'kind' = 'teamup' and details ->> 'record' = k.id::text;
  delete from teamup.customers where id = d.id;    -- its email and fingerprint are unique: free them first

  -- Remember the other record, so later uploads add to this one and either email connects it. A record with an email
  -- is found by its email; a no-email fingerprint is kept only as an alias, so that person's no-email Customer List
  -- row fills gaps instead of overwriting the row TeamUp has under the email.
  moved_fp := case when k.email is null and d.email is not null then k.fingerprint end;
  insert into teamup.aliases (key, customer, added_by)
  select x, k.id, auth.uid()
  from unnest(array[case when d.email is not null and k.email is not null then 'email:' || d.email end,
                    'fp:' || d.fingerprint, 'fp:' || moved_fp]) x
  where x is not null
  on conflict (key) do update set customer = excluded.customer;

  update teamup.customers set
    email = coalesce(email, d.email),
    fingerprint = case when moved_fp is not null then null else fingerprint end,
    name = case when name = '' then d.name else name end,
    other_names = (
      select coalesce(array_agg(x order by o), '{}')
      from (select distinct on (teamup.norm_name(x)) x, o
            from unnest(k.other_names || array[d.name] || d.other_names) with ordinality u(x, o)
            where teamup.norm_name(x) <> '' and teamup.norm_name(x) <> teamup.norm_name(case when k.name = '' then d.name else k.name end)
            order by teamup.norm_name(x), o) s),
    phone = coalesce(phone, d.phone), usaw_number = coalesce(usaw_number, d.usaw_number),
    usaw_choice = coalesce(usaw_choice, d.usaw_choice),
    -- the other record's expiry and status come over only when they belong to the number the combined record ends up with
    usaw_expires = greatest(usaw_expires, case when (coalesce(nullif(btrim(d.usaw_number), ''), '') = coalesce(nullif(btrim(coalesce(usaw_number, d.usaw_number)), ''), '')) then d.usaw_expires end),
    usaw_status = case when (coalesce(nullif(btrim(d.usaw_number), ''), '') = coalesce(nullif(btrim(coalesce(usaw_number, d.usaw_number)), ''), '')) and d.usaw_status_as_of is not null
                            and (usaw_status_as_of is null or usaw_status_as_of < d.usaw_status_as_of)
                       then d.usaw_status else usaw_status end,
    usaw_status_as_of = case when (coalesce(nullif(btrim(d.usaw_number), ''), '') = coalesce(nullif(btrim(coalesce(usaw_number, d.usaw_number)), ''), '')) and d.usaw_status_as_of is not null
                                  and (usaw_status_as_of is null or usaw_status_as_of < d.usaw_status_as_of)
                             then d.usaw_status_as_of else usaw_status_as_of end,
    gender = coalesce(gender, d.gender), pronouns = coalesce(pronouns, d.pronouns),
    address_line1 = coalesce(address_line1, d.address_line1), address_line2 = coalesce(address_line2, d.address_line2),
    city = coalesce(city, d.city), region = coalesce(region, d.region), postcode = coalesce(postcode, d.postcode),
    country = coalesce(country, d.country), marketing_preference = coalesce(marketing_preference, d.marketing_preference),
    birthday = coalesce(birthday, d.birthday),
    birthday_left_out = (birthday_left_out or d.birthday_left_out) and coalesce(birthday, d.birthday) is null,
    emergency_name = coalesce(emergency_name, d.emergency_name),
    emergency_relationship = coalesce(emergency_relationship, d.emergency_relationship),
    emergency_phone = coalesce(emergency_phone, d.emergency_phone),
    sign_up_date = least(sign_up_date, d.sign_up_date),
    registration_blocked = case when registration_blocked or d.registration_blocked then true
                                else coalesce(registration_blocked, d.registration_blocked) end,
    failed_payments = case when failed_payments or d.failed_payments then true else coalesce(failed_payments, d.failed_payments) end,
    active_memberships = nullif(concat_ws(', ', active_memberships, d.active_memberships), ''),
    merged_events_count = merged_events_count + coalesce(d.events_count, 0) + d.merged_events_count,
    merged_last_seen = greatest(merged_last_seen, d.last_registration, d.merged_last_seen),
    notes = nullif(concat_ws('; ', notes, case when d.notes is distinct from notes then d.notes end), ''),
    in_customer_list = in_customer_list or d.in_customer_list,
    linked_user = coalesce(linked_user, d.linked_user),
    linked_at = coalesce(linked_at, d.linked_at), linked_by = coalesce(linked_by, d.linked_by),
    no_auto_link = no_auto_link or d.no_auto_link,
    updated_at = now()
  where id = k.id;

  -- The combined record is linked to an account, so it holds no question: the question goes to the account, as
  -- teamup.link moves it (the account has none, and its number is one of the question's or none), or it goes.
  if coalesce(k.linked_user, d.linked_user) is not null then
    update public.profiles p set usaw_choice = c.usaw_choice
    from teamup.customers c
    where c.id = k.id and c.usaw_choice is not null
      and p.id = coalesce(k.linked_user, d.linked_user) and p.usaw_choice is null
      and (nullif(btrim(p.usaw_number), '') is null
           or btrim(p.usaw_number) in (select btrim(e ->> 'number') from jsonb_array_elements(c.usaw_choice) e));
    update teamup.customers set usaw_choice = null where id = k.id and usaw_choice is not null;
  end if;

  perform public.log_action(public.current_actor(), 'teamup_merged', coalesce(k.linked_user, d.linked_user), null,
    'Combined two TeamUp records into one: ' || coalesce(nullif(k.name, ''), 'a TeamUp person')
    || case when teamup.norm_name(d.name) <> teamup.norm_name(k.name) and d.name <> '' then ' and ' || d.name else ' (twice)' end);
  return k.id;
end;
$$;

--
-- Name: money(text); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.money(t text) RETURNS integer
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'teamup', 'public'
    AS $$
begin
  return round(nullif(regexp_replace(coalesce(t, ''), '[^0-9.-]', '', 'g'), '')::numeric * 100)::int;
exception when others then return null;
end;
$$;

--
-- Name: nice_item(text); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.nice_item(p text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  select string_agg(teamup.nice_part(part), '; ' order by n)
  from regexp_split_to_table(btrim(p), ',\s*(?=(class registration|course registration|membership purchase)\s*:)', 'i')
       with ordinality t(part, n);
$$;

--
-- Name: nice_part(text); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.nice_part(p text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $_$
  select case
    when x is null then null
    when x ~* '^goalies?\s*-\s*water polo practice' then regexp_replace(x, '^goalies?\s*-\s*water polo practice', 'Practice (goalie)', 'i')
    when x ~* '^water polo practice' then regexp_replace(x, '^water polo practice', 'Practice', 'i')
    when x ~* '^goalies?\s*-\s*olympic club' then regexp_replace(x, '^goalies?\s*-\s*olympic club(\s+at\s+olympic club)?', 'Olympic Club (goalie)', 'i')
    when x ~* '^olympic club' then regexp_replace(x, '^olympic club(\s+at\s+olympic club)?', 'Olympic Club', 'i')
    else x end
  from (select regexp_replace(regexp_replace(btrim(p), '^(class registration|course registration|membership purchase)\s*:\s*', '', 'i'),
                              '\s*\(SF Tsunami Water Polo\)\s*$', '', 'i') as x) s;
$_$;

--
-- Name: no_email_owner(text); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.no_email_owner(p_name text) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'teamup', 'public'
    AS $$
  select case when count(*) = 1 then min(x.id::text)::uuid end
  from (select distinct c.id from teamup.customers c
        where teamup.norm_name(p_name) <> ''
          and (c.fingerprint is not null or exists (select 1 from teamup.aliases a where a.customer = c.id and a.key like 'fp:%'))
          and (teamup.norm_name(c.name) = teamup.norm_name(p_name)
               or teamup.norm_name(p_name) = any (array(select teamup.norm_name(x) from unnest(c.other_names) x)))) x;
$$;

--
-- Name: norm_email(text); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.norm_email(t text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'teamup', 'public'
    AS $$ select nullif(lower(trim(coalesce(t, ''))), '') $$;

--
-- Name: norm_name(text); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.norm_name(t text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'teamup', 'public'
    AS $$ select lower(regexp_replace(trim(coalesce(t, '')), '\s+', ' ', 'g')) $$;

--
-- Name: normalize_row(text, jsonb); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.normalize_row(p_kind text, r jsonb) RETURNS jsonb
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'teamup', 'public'
    AS $_$
declare a text[]; k text; pairs text[][] := array[
    array['Customer Name', 'Customer'], array['Customer Email', 'Email'], array['Membership Name', 'Membership'],
    array['Offering Type Name', 'Class Type'], array['Venue Name', 'Venue'], array['Payment Processor', 'Processor'],
    array['Other Active', 'Other Active Memberships']];
begin
  if jsonb_typeof(r) is distinct from 'object' then return r; end if;
  -- "none", "n/a", "-": not an email address, so no email.
  foreach k in array array['Email', 'Customer Email'] loop
    if nullif(trim(coalesce(r ->> k, '')), '') is not null and trim(r ->> k) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      r := jsonb_set(r, array[k], '""');
    end if;
  end loop;
  foreach a slice 1 in array pairs loop
    if r ? a[1] and teamup.f(r, a[2]) is null then
      r := jsonb_set(r, array[a[2]], to_jsonb(coalesce(r ->> a[1], '')));
    end if;
  end loop;
  if p_kind = 'customer_list' and coalesce(r ->> 'Gender', '') ~* '^\s*(male|female)\s*$' then
    r := r - 'Gender';
  end if;
  return r;
end;
$_$;

--
-- Name: on_auth_user(); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.on_auth_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
declare cid uuid;
begin
  if new.email_confirmed_at is null then return null; end if;
  if tg_op = 'UPDATE' and old.email_confirmed_at is not null and old.email is not distinct from new.email then return null; end if;
  if exists (select 1 from teamup.customers where linked_user = new.id) then return null; end if;
  cid := teamup.find_customer(new.email);
  if cid is not null and exists (select 1 from teamup.customers where id = cid and linked_user is null and not no_auto_link)
     and exists (select 1 from public.profiles where id = new.id) then
    perform teamup.link(cid, new.id, null);
  end if;
  return null;
exception when others then
  raise warning 'TeamUp auto-connect skipped for %: %', new.id, sqlerrm;
  return null;
end;
$$;

--
-- Name: publish_import(uuid); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.publish_import(p_run uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    SET statement_timeout TO '5min'
    SET lock_timeout TO '5s'
    AS $$
declare run teamup.import_runs; f jsonb; ch teamup.import_chunks; i int; chunk_count int;
  actual_rows int; sync jsonb; report_files jsonb := '[]';
  kind_order text[] := array['customer_list','emails','memberships','attendances','invoices','account_credits'];
  kind text; requested_kind text; chunk_result jsonb; file_name text;
  matched int; held int; unmatched jsonb; ambiguous jsonb; review jsonb;
begin
  select * into run from teamup.import_runs where id = p_run for update;
  if run.id is null then raise exception 'Import run not found.'; end if;
  if run.status = 'published' then
    return jsonb_build_object('published', true, 'already', true, 'sync', coalesce(run.sync_result, '{}'::jsonb),
      'files', coalesce(run.published_files, '[]'::jsonb));
  end if;
  if run.status <> 'publishing' then raise exception 'That import run is not queued for publication.'; end if;

  perform pg_advisory_xact_lock(hashtextextended('teamup-import-publish', 0));
  if exists (select 1 from teamup.import_runs newer
    where newer.status = 'published' and newer.id <> run.id and newer.published_at >= run.created_at
      and exists (select 1 from jsonb_array_elements(newer.files) n
        join jsonb_array_elements(run.files) incoming on n->>'kind' = incoming->>'kind'))
  then raise exception 'These reports changed after this upload began. Review the current data and stage a fresh export.'; end if;

  for f in select value from jsonb_array_elements(run.files) loop
    requested_kind := f ->> 'kind';
    select count(*), coalesce(sum(row_count), 0) into chunk_count, actual_rows
      from teamup.import_chunks ic where ic.run_id = p_run and ic.kind = requested_kind;
    if chunk_count <> (f ->> 'chunk_count')::int then raise exception 'Missing chunks for the % report.', requested_kind; end if;
    if actual_rows <> (f ->> 'row_count')::int then raise exception 'The staged % row count changed.', requested_kind; end if;
    if chunk_count > 0 then
      for i in 0..((f ->> 'chunk_count')::int - 1) loop
        if not exists (select 1 from teamup.import_chunks ic
          where ic.run_id = p_run and ic.kind = requested_kind and ic.chunk_index = i) then
          raise exception 'Missing chunk % for the % report.', i, requested_kind;
        end if;
      end loop;
    end if;
  end loop;

  for kind in select k from unnest(kind_order) with ordinality as x(k, n) order by n loop
    select value into f from jsonb_array_elements(run.files) value where value ->> 'kind' = kind;
    if f is null then continue; end if;
    requested_kind := kind;
    matched := 0; held := 0; unmatched := '[]'; ambiguous := '[]'; review := '[]';
    file_name := f ->> 'file';
    select (f ->> 'chunk_count')::int into chunk_count;
    if chunk_count = 0 then
      chunk_result := public.coach_teamup_import(requested_kind, '[]'::jsonb, true, file_name);
    else
      i := 0;
      for ch in select * from teamup.import_chunks ic
        where ic.run_id = p_run and ic.kind = requested_kind order by ic.chunk_index loop
        select public.coach_teamup_import(requested_kind, ch.rows, i = 0, ch.file_name) into chunk_result;
        matched := matched + coalesce((chunk_result ->> 'matched')::int, 0);
        held := held + coalesce((chunk_result ->> 'no_email_left_out')::int, 0);
        unmatched := unmatched || coalesce(chunk_result -> 'unmatched', '[]'::jsonb);
        ambiguous := ambiguous || coalesce(chunk_result -> 'ambiguous', '[]'::jsonb);
        review := review || coalesce(chunk_result -> 'review', '[]'::jsonb);
        i := i + 1;
      end loop;
    end if;
    report_files := report_files || jsonb_build_object(
      'kind', requested_kind, 'file', file_name, 'rows', (f ->> 'row_count')::int,
      'matched', matched, 'held', held, 'unmatched', unmatched,
      'ambiguous', ambiguous, 'review', review);
  end loop;

  sync := public.coach_teamup_sync();
  update teamup.import_runs set status = 'published', published_at = clock_timestamp(), sync_result = sync,
    published_files = report_files where id = p_run;
  delete from teamup.import_chunks where run_id = p_run;
  return jsonb_build_object('published', true, 'already', false, 'sync', sync, 'files', report_files);
end;
$$;

--
-- Name: reserved(uuid, text); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.reserved(p_practice uuid, p_role text) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
  select count(*)::int from teamup.attendances a
  where a.practice_id = p_practice and a.role = p_role and a.status = 'registered'
    and not exists (select 1 from teamup.customers c join public.signups s on s.user_id = c.linked_user
                    where c.email = a.email and s.practice_id = a.practice_id);
$$;

--
-- Name: resolve_email(text); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.resolve_email(p_email text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
  select coalesce((select c.email from teamup.aliases a join teamup.customers c on c.id = a.customer
                   where a.key = 'email:' || teamup.norm_email(p_email) and c.email is not null),
                  teamup.norm_email(p_email));
$$;

--
-- Name: session_counts(uuid, integer); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.session_counts(p_user uuid, p_days integer DEFAULT NULL::integer) RETURNS TABLE(practices integer, cancels integer, late_cancels integer, no_shows integer, last_practice timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $$
  select
    count(*) filter (where x.st = 'came')::int,
    count(*) filter (where x.st = 'late cancel')::int,
    count(*) filter (where x.st = 'late cancel')::int,
    count(*) filter (where x.st = 'no-show')::int,
    max(a.starts_at) filter (where x.st = 'came')
  from teamup.attendances a
  cross join lateral (select teamup.session_status(a.status, a.starts_at) as st) x
  where p_user is not null
    and a.email in (select c.email from teamup.customers c where c.linked_user = p_user and c.email is not null)
    and a.starts_at is not null and a.starts_at <= now()
    and (p_days is null or a.starts_at >= now() - make_interval(days => p_days))
    and not exists (select 1 from public.signups s
                    where s.user_id = p_user and s.practice_id = a.practice_id and s.from_teamup);
$$;

--
-- Name: session_name(text); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.session_name(p text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  select regexp_replace(teamup.nice_item(coalesce(nullif(btrim(p), ''), 'Session')), '\s*\(goalie\)', '', 'i');
$$;

--
-- Name: session_status(text, timestamp with time zone); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.session_status(p_status text, p_starts timestamp with time zone) RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'teamup'
    AS $$
  select case lower(coalesce(p_status, ''))
    when 'attended' then 'came'
    when 'no show' then 'no-show'
    when 'late cancelled' then 'late cancel'
    when 'registered' then case when p_starts <= now() then 'came' else 'booked' end
    else lower(coalesce(p_status, '')) end;
$$;

--
-- Name: set_email(uuid, text); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.set_email(p_customer uuid, p_email text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $_$
declare em text := teamup.norm_email(p_email); c teamup.customers; o uuid;
begin
  if em is null or em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That is not an email address.'; end if;
  select * into c from teamup.customers where id = p_customer for update;
  if not found then raise exception 'No such TeamUp person.'; end if;
  if c.email = em then return c.id; end if;
  if c.email is not null then raise exception 'This person already has an email (%).', c.email; end if;
  o := teamup.find_customer(em);
  if o is not null and o <> c.id then
    raise exception 'Another TeamUp person (%) already has that email. If they are the same person, merge them instead.',
      coalesce(nullif((select name from teamup.customers where id = o), ''), 'no name');
  end if;
  update teamup.customers set email = em, updated_at = now() where id = c.id;
  return c.id;
end;
$_$;

--
-- Name: skip_closed(); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.skip_closed() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'teamup', 'public'
    AS $$
begin
  if teamup.is_closed(new.email, to_jsonb(new) ->> 'fingerprint') then return null; end if;
  return new;
end;
$$;

--
-- Name: ts(text); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.ts(t text) RETURNS timestamp with time zone
    LANGUAGE plpgsql STABLE
    SET search_path TO 'teamup', 'public'
    AS $_$
begin
  if nullif(trim(coalesce(t, '')), '') is null then return null; end if;
  if trim(t) ~ '(Z|z|[+-]\d{2}(:?\d{2})?)$' then return trim(t)::timestamptz; end if;
  return trim(t)::timestamp at time zone 'America/Los_Angeles';
exception when others then return null;
end;
$_$;

--
-- Name: upsert_customer(jsonb, text); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.upsert_customer(j jsonb, p_src text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
    AS $_$
declare
  em text := teamup.norm_email(j ->> 'Email');
  nm text := coalesce(teamup.f(j, 'Full Name', 'Customer', 'Customer Name'), '');
  dob date := teamup.day(teamup.f(j, 'Date of birth', 'Date of Birth'));
  ph text := teamup.f(j, 'Phone', 'Phone Number');
  lst boolean := p_src = 'customer_list';
  kid boolean := false; fp text; c teamup.customers;
  via_alias boolean := false;   -- this row belongs to a record that was merged into c
begin
  -- James: nobody on the team is under 18, so a TeamUp birthday that says so is wrong. Leave it out; the player
  -- enters their birthday when they confirm their details.
  if dob is not null and dob > (now() at time zone 'America/Los_Angeles')::date - interval '18 years' then
    dob := null; kid := true;
  end if;
  if em is null then
    if not lst or nm = '' then return null; end if;
    fp := teamup.norm_name(nm) || '|' || coalesce(dob::text, '') || '|' || coalesce(regexp_replace(ph, '\D', '', 'g'), '');
    select * into c from teamup.customers where fingerprint = fp;
    if c.id is null then
      select cu.* into c from teamup.aliases a join teamup.customers cu on cu.id = a.customer where a.key = 'fp:' || fp;
      via_alias := c.id is not null;
    end if;
  else
    select * into c from teamup.customers where email = em;
    if c.id is null then
      select cu.* into c from teamup.aliases a join teamup.customers cu on cu.id = a.customer where a.key = 'email:' || em;
      via_alias := c.id is not null;
    end if;
  end if;
  if c.id is null then
    insert into teamup.customers (email, fingerprint, name) values (em, fp, nm) returning * into c;
  end if;

  if via_alias then
    -- The combined record keeps its own values; the other record's row only fills what is missing. TeamUp's
    -- per-record totals (spend, counts, last booking) are left to the combined record's own row.
    update teamup.customers set
      other_names = case when nm <> '' and teamup.norm_name(nm) <> teamup.norm_name(name)
                              and not (teamup.norm_name(nm) = any (array(select teamup.norm_name(x) from unnest(other_names) x)))
                         then other_names || nm else other_names end,
      phone = coalesce(phone, ph),
      usaw_number = coalesce(usaw_number, teamup.f(j, 'USAWP #')),
      gender = coalesce(gender, teamup.f(j, 'Gender')),
      pronouns = coalesce(pronouns, teamup.f(j, 'Pronouns')),
      address_line1 = coalesce(address_line1, teamup.f(j, 'Address Line 1')),
      address_line2 = coalesce(address_line2, teamup.f(j, 'Address Line 2')),
      city = coalesce(city, teamup.f(j, 'City')),
      region = coalesce(region, teamup.f(j, 'Region')),
      postcode = coalesce(postcode, teamup.f(j, 'Postcode')),
      country = coalesce(country, teamup.f(j, 'Country')),
      marketing_preference = coalesce(marketing_preference, teamup.f(j, 'Marketing Preference')),
      birthday = coalesce(birthday, dob),
      birthday_left_out = (birthday_left_out or kid) and coalesce(birthday, dob) is null,
      emergency_name = coalesce(emergency_name, teamup.f(j, 'Emergency Contact Name')),
      emergency_relationship = coalesce(emergency_relationship, teamup.f(j, 'Emergency Contact Relationship')),
      emergency_phone = coalesce(emergency_phone, teamup.f(j, 'Emergency Contact Phone')),
      in_customer_list = in_customer_list or lst,
      updated_at = now()
    where id = c.id;
    return c.id;
  end if;

  update teamup.customers set
    name = case when name = '' then nm else name end,
    other_names = case when nm <> '' and name <> '' and teamup.norm_name(nm) <> teamup.norm_name(name)
                            and not (teamup.norm_name(nm) = any (array(select teamup.norm_name(x) from unnest(other_names) x)))
                       then other_names || nm else other_names end,
    phone = coalesce(ph, phone),
    -- a valid member number already on the record stays (it may have come from USA Water Polo)
    usaw_number = case when usaw_number ~ '^\d{6,7}$' then usaw_number else coalesce(teamup.f(j, 'USAWP #'), usaw_number) end,
    -- The Customer List's first Gender column is the person's gender (teamup.normalize_row drops TeamUp's binary
    -- "Male"/"Female" field), so it counts like the other reports'.
    gender = coalesce(teamup.f(j, 'Gender'), gender),
    pronouns = coalesce(nullif(btrim(pronouns), ''), teamup.f(j, 'Pronouns'), pronouns),
    address_line1 = coalesce(teamup.f(j, 'Address Line 1'), address_line1),
    address_line2 = coalesce(teamup.f(j, 'Address Line 2'), address_line2),
    city = coalesce(teamup.f(j, 'City'), city),
    region = coalesce(teamup.f(j, 'Region'), region),
    postcode = coalesce(teamup.f(j, 'Postcode'), postcode),
    country = coalesce(teamup.f(j, 'Country'), country),
    marketing_preference = coalesce(teamup.f(j, 'Marketing Preference'), marketing_preference),
    birthday = coalesce(dob, birthday),
    birthday_left_out = (birthday_left_out or kid) and coalesce(dob, birthday) is null,
    emergency_name = coalesce(teamup.f(j, 'Emergency Contact Name'), emergency_name),
    emergency_relationship = coalesce(teamup.f(j, 'Emergency Contact Relationship'), emergency_relationship),
    emergency_phone = coalesce(teamup.f(j, 'Emergency Contact Phone'), emergency_phone),
    sign_up_date = case when lst then coalesce(teamup.day(j ->> 'Sign Up Date'), sign_up_date) else sign_up_date end,
    registration_blocked = case when lst then teamup.yes(teamup.f(j, 'Registration Blocked', 'Has Registration Block')) else registration_blocked end,
    failed_payments = case when lst then teamup.yes(teamup.f(j, 'Failed Payments', 'Has Failed Payments')) else failed_payments end,
    active_memberships = case when lst then teamup.f(j, 'Active Customer Memberships', 'Memberships') else active_memberships end,
    total_spend_cents = case when lst then teamup.money(j ->> 'Total Spend') else total_spend_cents end,
    last_payment_cents = case when lst then teamup.money(j ->> 'Last Payment Amount') else last_payment_cents end,
    events_count = case when lst then nullif(regexp_replace(coalesce(teamup.f(j, '# Events with Registered or Attended Status', 'Total Registrations'), ''), '\D', '', 'g'), '')::int
                        else events_count end,
    next_registration = case when lst then teamup.ts(j ->> 'Next Registration - Starts At') else next_registration end,
    last_registration = case when lst then teamup.ts(j ->> 'Last Registration - Starts At') else last_registration end,
    notes = case when lst then teamup.clean_notes(teamup.f(j, 'Customer Issues', 'Issues')) else notes end,
    in_customer_list = in_customer_list or lst,
    updated_at = now()
  where id = c.id;
  return c.id;
end;
$_$;

--
-- Name: yes(text); Type: FUNCTION; Schema: teamup; Owner: -
--

CREATE FUNCTION teamup.yes(t text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'teamup', 'public'
    AS $$ select lower(trim(coalesce(t, ''))) in ('yes', 'y', 'true', '1') $$;

--
-- Name: clear_status(); Type: FUNCTION; Schema: usawp; Owner: -
--

CREATE FUNCTION usawp.clear_status() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare m record; actor uuid;
begin
  if nullif(lower(btrim(new.usaw_number)), '') is distinct from nullif(lower(btrim(old.usaw_number)), '')
     and new.usaw_status_as_of is not distinct from old.usaw_status_as_of
     and coalesce(current_setting('usawp.applying', true), '') <> 'on' then
    select * into m from usawp.pick_membership(old.usaw_choice, new.usaw_number, old.usaw_number, old.usaw_expires,
                                               old.usaw_status, new.birthday);
    if m.number is not null then
      actor := public.current_actor();
      -- as choose_usawp_membership (the status keeps its date), except that an expiry or birthday typed in the same
      -- save wins over the export's copy; with a typed expiry the export's status no longer applies
      new.usaw_number := m.number;
      if new.usaw_expires is not distinct from old.usaw_expires then
        new.usaw_expires := m.expires;
        new.usaw_status := m.status;
      else
        new.usaw_status := null;
        new.usaw_status_as_of := null;
      end if;
      if new.birthday is not distinct from old.birthday then
        new.birthday := m.birthday;
      end if;
      perform usawp.remember_choice(new.id, old.usaw_choice, m.number, actor);
      -- the same log line as choose_usawp_membership: which profile, never the member numbers
      insert into public.activity_log (actor, actor_name, action, subject_user, subject_name, summary, details)
      values (actor, case when actor is null then '' else public.person_name(actor) end, 'usawp_choice', new.id,
              public.person_name(new.id), 'Chose their USA Water Polo membership',
              pg_catalog.jsonb_build_object('record', new.id));
    else
      new.usaw_status := null;
      new.usaw_status_as_of := null;
    end if;
    new.usaw_choice := null;
  end if;
  return new;
end;
$$;

--
-- Name: map_pronouns(text); Type: FUNCTION; Schema: usawp; Owner: -
--

CREATE FUNCTION usawp.map_pronouns(t text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select case lower(regexp_replace(coalesce(t, ''), '\s', '', 'g'))
    when 'he/him/his/himself' then 'he/him'
    when 'she/her/hers/herself' then 'she/her'
    when 'they/them/theirs/themselves' then 'they/them'
  end
$$;

--
-- Name: match(uuid); Type: FUNCTION; Schema: usawp; Owner: -
--

CREATE FUNCTION usawp.match(p_run uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'usawp', 'teamup'
    AS $_$
begin
  -- A kept person's own numbers come first and the folded people's were appended after them, so matching again strips
  -- the folded people's numbers (never the kept person's first number). The subquery reads the rows as they were
  -- before this statement, so folded_into is still there to read.
  update usawp.run_people k
  set outcome = 'none', reason = null, candidates = null, folded_into = null, memberships = null,
      numbers = case when k.memberships is null then k.numbers else array(
        select u.n from unnest(k.numbers) with ordinality u(n, o)
        where u.o = 1 or not exists (select 1 from usawp.run_people f
                                     where f.run_id = p_run and f.folded_into = k.person and u.n = any (f.numbers))
        order by u.o) end
  where k.run_id = p_run and k.outcome <> 'no_number';

  with p as (
    select rp.person, rp.numbers, rp.birthday as pbd, rp.expires as pexp, rp.status as pstatus, rp.pronouns as ppron,
           teamup.norm_name(coalesce(rp.first_name, '') || ' ' || coalesce(rp.last_name, '')) as fullname,
           teamup.norm_name(rp.last_name) as lastname, teamup.norm_name(rp.first_name) as firstname
    from usawp.run_people rp
    where rp.run_id = p_run and rp.outcome <> 'no_number'
  ), recs as (
    -- record numbers are trimmed before they are compared or judged valid
    select 'account'::text as kind, pr.id, trim(pr.first_name || ' ' || pr.last_name) as name,
           array[teamup.norm_name(pr.first_name || ' ' || pr.last_name)] as names,
           teamup.norm_name(pr.legal_name) as legal,
           pr.birthday, nullif(btrim(pr.usaw_number), '') as num, pr.usaw_expires as expires, pr.usaw_status as status,
             pr.pronouns
    from public.profiles pr where pr.closed_at is null
    union all
    select 'teamup', c.id, c.name, array(select teamup.norm_name(x) from unnest(c.name || c.other_names) x),
           null::text, c.birthday, nullif(btrim(c.usaw_number), ''), c.usaw_expires, c.usaw_status, c.pronouns
    from teamup.customers c where c.linked_user is null
  ), answers as (
    -- an answer about a TeamUp person who has since linked counts for their account
    select coalesce(a.profile_id, c.linked_user) as acct, a.customer_id as cust, a.member_number, a.answer
    from usawp.answers a left join teamup.customers c on c.id = a.customer_id
  ), said as (
    select p.person, r.kind, r.id,
           bool_or(a.answer = 'same') as same, bool_or(a.answer = 'not_same') as rejected
    from p
    join answers a on a.member_number = any (p.numbers)
    join recs r on (r.kind = 'account' and r.id = a.acct) or (r.kind = 'teamup' and r.id = a.cust)
    group by 1, 2, 3
  ), pairs as (
    select p.person, p.numbers, p.pbd, p.pexp, p.pstatus, p.ppron, r.kind, r.id, r.name, r.birthday, r.num, r.expires,
           r.status, r.pronouns,
           coalesce(s.same, false) as same, coalesce(s.rejected, false) as rejected,
           (r.num = any (p.numbers)) as num_hit,
           (p.fullname = any (r.names) or coalesce(p.fullname = r.legal, false)) as name_eq,
           (coalesce(p.fullname = r.legal, false) and not (p.fullname = any (r.names))) as legal_hit,
           (p.pbd is not null and r.birthday = p.pbd) as bd_eq,
           exists (select 1 from unnest(r.names) n
                   where p.lastname is not null and n <> p.fullname
                     and right(n, length(p.lastname) + 1) = ' ' || p.lastname) as last_eq
    from p cross join recs r
    left join said s on s.person = p.person and s.kind = r.kind and s.id = r.id
  ), ranked as (
    select *, case
      when same then 1
      when num_hit then 2
      when name_eq and bd_eq then 3
      when last_eq and bd_eq and not name_eq then 4
      when name_eq and (birthday is null or pbd is null) then 5
      when name_eq and birthday <> pbd then 6
    end as rule
    from pairs where not rejected
  ), best as (
    select *, min(rule) over (partition by person) as best_rule,
           min(case when legal_hit and rule in (3, 5, 6) then 1 else 0 end)
             over (partition by person, rule) as best_source
    from ranked where rule is not null
  ), chosen as (
    select *, count(*) over (partition by person) as n,
           (rule = 1 and coalesce(num, '') ~ '^\d{6,7}$' and not (num = any (numbers))) as confirmed_differs,
           (rule = 3 and coalesce(num, '') ~ '^\d{6,7}$' and not (num = any (numbers))) as review_differs
    from best where rule = best_rule
      and (case when legal_hit and rule in (3, 5, 6) then 1 else 0 end) = best_source
  ), grouped as (
    -- people whose one candidate is a record
    select c.person, c.rule, c.kind, c.id, c.pexp from chosen c where c.n = 1
  ), mates as (
    -- two people on the same record who are one person by the "same person" rule: both birthdays, and the same full
    -- name with birthdays at most 7 days apart, or the same last name and birthday (a nickname), or the same last name
    -- and first letter with birthdays at most 7 days apart
    select s.person, o.person as mate
    from grouped s join grouped o on o.kind = s.kind and o.id = s.id and o.person <> s.person
    join p a on a.person = s.person join p b on b.person = o.person
    where a.pbd is not null and b.pbd is not null
      and ((a.fullname = b.fullname and abs(a.pbd - b.pbd) <= 7)
        or (a.lastname <> '' and a.lastname = b.lastname and a.pbd = b.pbd)
        or (a.lastname <> '' and a.lastname = b.lastname and a.firstname <> ''
            and left(a.firstname, 1) = left(b.firstname, 1) and abs(a.pbd - b.pbd) <= 7))
  ), keepers as (
    -- the kept membership of each record, among the people who fold together (those the rule pairs with someone): the
    -- latest expiry (no expiry last), then the earlier person. A person the rule pairs with nobody is never kept.
    select distinct on (g.kind, g.id) g.person as keeper, g.rule
    from grouped g where exists (select 1 from mates m where m.person = g.person)
    order by g.kind, g.id, g.pexp desc nulls last, g.person
  ), passing as (
    -- the people that pass the rule with the kept membership
    select m.mate as person, k.keeper, g.rule
    from keepers k join mates m on m.person = k.keeper join grouped g on g.person = m.mate
  ), fold as (
    -- the kept membership and the people that pass the rule with it fold when none of them is matched by a remembered
    -- answer, or all of them are (a coach confirmed a combined card, so every number is remembered); mixed ones don't.
    -- Other people on the same record don't count: they stay cards of their own.
    select x.person, x.keeper from (
      select s.person, s.keeper,
             (bool_and(s.rule = 1) over (partition by s.keeper) and k.rule = 1)
             or (bool_and(s.rule <> 1) over (partition by s.keeper) and k.rule <> 1) as foldable
      from passing s join keepers k on k.keeper = s.keeper) x
    where x.foldable
  ), grp as (
    -- each kept person's folded memberships: the best rule any of them has against the record, and their numbers
    select fo.keeper, min(cf.rule) as rule, array_agg(u.num) as nums
    from fold fo join chosen cf on cf.person = fo.person cross join unnest(cf.numbers) u(num)
    group by fo.keeper
  ), filled as (
    select c.*, x.grule, x.gconfirmed_differs, x.greview_differs,
      case when x.gconfirmed_differs then '{}'::text[] else array_remove(array[
        case when c.numbers[1] ~ '^\d{6,7}$' and c.num is distinct from c.numbers[1] then 'usaw_number' end,
        case when c.pexp is not null and (c.expires is null or c.pexp > c.expires) then 'usaw_expires' end,
        -- not when a folded membership has another birthday: the player says which is theirs
        case when c.birthday is null and c.pbd is not null
                  and not exists (select 1 from fold fo join p fp on fp.person = fo.person
                                  where fo.keeper = c.person and fp.pbd <> c.pbd) then 'birthday' end,
        case when btrim(coalesce(c.pronouns, '')) = '' and usawp.map_pronouns(c.ppron) is not null then 'pronouns' end,
        case when c.pstatus is distinct from c.status then 'usaw_status' end], null) end as would_fill,
      -- folded people don't count: the kept person is worked out as if it were alone
      count(*) filter (where c.n = 1 and f.person is null) over (partition by c.kind, c.id) as wanted_by
    from chosen c left join fold f on f.person = c.person left join grp g on g.keeper = c.person
    -- a combined person matches by its best membership, and every number in it counts as its own
    cross join lateral (select least(c.rule, coalesce(g.rule, c.rule)) as grule,
                               coalesce(c.num = any (c.numbers || coalesce(g.nums, '{}')), false) as ours) y
    cross join lateral (select y.grule,
                               (y.grule = 1 and coalesce(c.num, '') ~ '^\d{6,7}$' and not y.ours) as gconfirmed_differs,
                               (y.grule = 3 and coalesce(c.num, '') ~ '^\d{6,7}$' and not y.ours) as greview_differs) x
  ), verdict as (
    select person,
           max(n) as n, max(grule) as rule, bool_and(gconfirmed_differs) as confirmed_differs,
           -- a remembered confirmation keeps its record; only the other contender goes to review
           bool_and(greview_differs) as review_differs, bool_or(wanted_by > 1 and grule <> 1) as shared,
           bool_and(cardinality(would_fill) = 0) as nothing,
           jsonb_agg(jsonb_build_object(
             'kind', kind, 'id', id, 'name', name, 'birthday', birthday, 'usaw_number', num, 'usaw_expires', expires,
             'usaw_status', status, 'legal_name_match', legal_hit and rule in (3, 5, 6),
             'would_fill', to_jsonb(would_fill)) order by kind, name, id) as candidates
    from filled group by person
  ), result as (
    select person, candidates,
      case when shared or n > 1 then 'review'
           when rule = 1 then case when confirmed_differs or nothing then 'no_change' else 'fill' end
           when rule = 2 then case when nothing then 'no_change' else 'fill' end
           when rule = 3 and not review_differs then case when nothing then 'no_change' else 'fill' end
           else 'review' end as outcome,
      case when shared then 'shared_record'
           when n > 1 then 'several'
           when rule = 1 then case when confirmed_differs then 'number_differs' else 'remembered' end
           when rule = 2 then 'number'
           when rule = 3 then case when review_differs then 'number_differs' else 'name_birthday' end
           when rule = 4 then 'first_name_differs'
           when rule = 5 then 'name_only'
           when rule = 6 then 'birthday_differs'
      end as reason
    from verdict
  )
  -- a folded person keeps its candidates (closing an account still finds it) and names the person it folded into
  update usawp.run_people rp
  set outcome = case when f.person is not null then 'folded' else r.outcome end,
      reason = case when f.person is not null then 'second_membership' else r.reason end,
      folded_into = f.keeper, candidates = r.candidates
  from result r left join fold f on f.person = r.person
  where rp.run_id = p_run and rp.person = r.person;

  -- each kept person: the folded people's numbers after its own (no repeats), and every membership, the kept one first,
  -- then newest expiry first
  update usawp.run_people k
  set numbers = k.numbers || array(
        select x.n from (
          select distinct on (u.n) u.n, f.expires, f.person, u.o
          from usawp.run_people f cross join unnest(f.numbers) with ordinality u(n, o)
          where f.run_id = p_run and f.folded_into = k.person and not (u.n = any (k.numbers))
          order by u.n, f.expires desc nulls last, f.person, u.o) x
        order by x.expires desc nulls last, x.person, x.o),
      memberships = (
        select jsonb_agg(jsonb_build_object('number', m.numbers[1], 'birthday', m.birthday, 'expires', m.expires,
                                            'status', m.status, 'membership_type', m.membership_type)
                         order by (m.person = k.person) desc, m.expires desc nulls last, m.person)
        from usawp.run_people m where m.run_id = p_run and (m.person = k.person or m.folded_into = k.person))
  where k.run_id = p_run
    and exists (select 1 from usawp.run_people f where f.run_id = p_run and f.folded_into = k.person);
end;
$_$;

--
-- Name: parse_date(text); Type: FUNCTION; Schema: usawp; Owner: -
--

CREATE FUNCTION usawp.parse_date(t text) RETURNS date
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $_$
declare s text := trim(coalesce(t, '')); m text[];
begin
  if s = '' then return null; end if;
  begin
    m := regexp_match(s, '^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$');
    if m is not null then return make_date(m[1]::int, m[2]::int, m[3]::int); end if;
    m := regexp_match(s, '^(\d{1,2})/(\d{1,2})/(\d{4})(?:[ T].*)?$');
    if m is not null then return make_date(m[3]::int, m[1]::int, m[2]::int); end if;
  exception when others then return null;
  end;
  return null;
end;
$_$;

--
-- Name: people_live(uuid); Type: FUNCTION; Schema: usawp; Owner: -
--

CREATE FUNCTION usawp.people_live(p_run uuid) RETURNS TABLE(person integer, outcome text, bad_dates integer, needs_action boolean, conflict boolean, targets jsonb, j jsonb)
    LANGUAGE sql STABLE
    SET search_path TO 'public', 'usawp', 'teamup'
    AS $$
  with live as (
    -- each candidate gets the latest answer about that record and any of the person's numbers; an answer about a
    -- TeamUp person who has since linked counts for their account
    select rp.*,
      coalesce((select jsonb_agg(c.value || jsonb_build_object('answer', (
                  select a.answer from usawp.answers a left join teamup.customers tc on tc.id = a.customer_id
                  where a.member_number = any (rp.numbers)
                    and ((c.value ->> 'kind' = 'account'
                          and (a.profile_id = (c.value ->> 'id')::uuid or tc.linked_user = (c.value ->> 'id')::uuid))
                      or (c.value ->> 'kind' = 'teamup' and a.customer_id = (c.value ->> 'id')::uuid))
                  order by a.answered_at desc, a.id limit 1)) order by c.ord)
                from jsonb_array_elements(rp.candidates) with ordinality c(value, ord)), '[]'::jsonb) as cands
    from usawp.run_people rp where rp.run_id = p_run
  ), ans as (
    select l.*, x.answer,
      coalesce((select jsonb_agg(jsonb_build_object('kind', e ->> 'kind', 'id', e ->> 'id'))
                from jsonb_array_elements(l.cands) e
                where (l.outcome = 'review' and e ->> 'answer' = 'same')
                   or (l.outcome in ('fill', 'no_change') and l.reason is distinct from 'number_differs'
                       and e ->> 'answer' is distinct from 'not_same')), '[]'::jsonb) as targets
    from live l
    cross join lateral (select case
      when exists (select 1 from jsonb_array_elements(l.cands) e where e ->> 'answer' = 'same') then 'same'
      when jsonb_array_length(l.cands) > 0
           and not exists (select 1 from jsonb_array_elements(l.cands) e where e ->> 'answer' is distinct from 'not_same') then 'not_same'
      end as answer) x
  ), hits as (
    select a.person, t.value as rec from ans a, jsonb_array_elements(a.targets) t
  ), clash as (
    select h.person from hits h join hits o on o.rec = h.rec and o.person <> h.person
    union
    select a.person from ans a join ans b on b.person <> a.person and a.numbers && b.numbers
    where a.targets <> '[]'::jsonb and b.targets <> '[]'::jsonb
  )
  select a.person, a.outcome, a.bad_dates,
    (a.status in ('Action Required', 'Unpaid', 'Invalid')
     and ((a.outcome in ('fill', 'no_change') and a.reason is distinct from 'number_differs')
          or (a.outcome = 'review' and a.answer = 'same'))),
    k.person is not null, a.targets,
    jsonb_build_object(
      'person', a.person, 'numbers', to_jsonb(a.numbers), 'first_name', a.first_name, 'last_name', a.last_name,
      'birthday', a.birthday, 'status', a.status, 'expires', a.expires, 'membership_type', a.membership_type,
      'pronouns', a.pronouns, 'outcome', a.outcome, 'reason', a.reason,
      'candidates', a.cands, 'answer', a.answer, 'conflict', k.person is not null,
      'memberships', a.memberships, 'folded_into', a.folded_into)
  from ans a left join clash k on k.person = a.person
$$;

--
-- Name: pick_membership(jsonb, text, text, date, text, date); Type: FUNCTION; Schema: usawp; Owner: -
--

CREATE FUNCTION usawp.pick_membership(p_choice jsonb, p_pick text, p_number text, p_expires date, p_status text, p_birthday date) RETURNS TABLE(number text, expires date, status text, birthday date)
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select btrim(e ->> 'number'),
         case when k.keep then p_expires else (e ->> 'expires')::date end,
         case when k.keep then p_status else e ->> 'status' end,
         coalesce((e ->> 'birthday')::date, p_birthday)
  from pg_catalog.jsonb_array_elements(p_choice) e
  cross join lateral (select nullif(btrim(p_number), '') = btrim(e ->> 'number') and p_expires is not null
                             and (e ->> 'expires' is null or p_expires >= (e ->> 'expires')::date) as keep) k
  where nullif(btrim(e ->> 'number'), '') = btrim(p_pick)
  limit 1
$$;

--
-- Name: remember_choice(uuid, jsonb, text, uuid); Type: FUNCTION; Schema: usawp; Owner: -
--

CREATE FUNCTION usawp.remember_choice(p_profile uuid, p_choice jsonb, p_pick text, p_by uuid) RETURNS void
    LANGUAGE sql
    SET search_path TO ''
    AS $$
  delete from usawp.answers
  where member_number in (select btrim(e ->> 'number') from pg_catalog.jsonb_array_elements(p_choice) e)
    and (profile_id = p_profile or customer_id in (select tc.id from teamup.customers tc where tc.linked_user = p_profile));
  insert into usawp.answers (profile_id, member_number, answer, answered_by, answered_at)
  select p_profile, n, case when n = btrim(p_pick) then 'same' else 'not_same' end, p_by, pg_catalog.clock_timestamp()
  from (select distinct nullif(btrim(e ->> 'number'), '') as n from pg_catalog.jsonb_array_elements(p_choice) e) x
  where n is not null;
$$;

--
-- Name: account_credit; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.account_credit (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    cents integer NOT NULL,
    reason text NOT NULL,
    note text,
    signup_id uuid,
    pack_purchase_id uuid,
    payment_id uuid,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT account_credit_cents_check CHECK ((cents <> 0)),
    CONSTRAINT account_credit_note_check CHECK ((char_length(note) <= 500)),
    CONSTRAINT account_credit_reason_check CHECK ((reason = ANY (ARRAY['added'::text, 'removed'::text, 'refund'::text, 'used'::text, 'returned'::text])))
);

--
-- Name: TABLE account_credit; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.account_credit IS 'Account credit in cents: + added/refunded/returned, - removed/used. Written only by the functions in 029.';

--
-- Name: account_credit_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.account_credit ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.account_credit_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: activity_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.activity_log (
    id bigint NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    actor uuid,
    actor_name text DEFAULT ''::text NOT NULL,
    action text NOT NULL,
    subject_user uuid,
    subject_name text DEFAULT ''::text NOT NULL,
    practice_id uuid,
    summary text NOT NULL,
    details jsonb DEFAULT '{}'::jsonb NOT NULL
);

--
-- Name: activity_log_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.activity_log ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.activity_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: agreement_acceptances; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agreement_acceptances (
    user_id uuid NOT NULL,
    agreement_id uuid NOT NULL,
    accepted_at timestamp with time zone DEFAULT now() NOT NULL,
    on_trial boolean
);

--
-- Name: COLUMN agreement_acceptances.on_trial; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.agreement_acceptances.on_trial IS 'For an agreement with trial statements: true if the player said they are on a trial, false if they have a membership.';

--
-- Name: current_agreements; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.current_agreements WITH (security_invoker='true') AS
 SELECT DISTINCT ON (kind) id,
    kind,
    version,
    title,
    body,
    url,
    published_at,
    published_by,
    statements,
    trial_statements,
    counts_from
   FROM public.agreements
  ORDER BY kind, version DESC;

--
-- Name: agreement_status; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.agreement_status WITH (security_invoker='true') AS
 SELECT DISTINCT ON (aa.user_id, a.id) aa.user_id,
    a.id AS agreement_id,
    a.kind,
    b.version AS accepted_version,
    aa.accepted_at,
    aa.on_trial
   FROM ((public.agreement_acceptances aa
     JOIN public.agreements b ON ((b.id = aa.agreement_id)))
     JOIN public.current_agreements a ON (((a.kind = b.kind) AND ((b.version >= a.counts_from) AND (b.version <= a.version)))))
  ORDER BY aa.user_id, a.id, b.version DESC;

--
-- Name: app_errors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.app_errors (
    id bigint NOT NULL,
    kind text NOT NULL,
    fingerprint text NOT NULL,
    message text NOT NULL,
    place text NOT NULL,
    screen text NOT NULL,
    build text NOT NULL,
    browser text NOT NULL,
    details text NOT NULL,
    times integer DEFAULT 1 NOT NULL,
    first_at timestamp with time zone DEFAULT now() NOT NULL,
    last_at timestamp with time zone DEFAULT now() NOT NULL,
    from_auth boolean DEFAULT false NOT NULL,
    auth_times integer DEFAULT 0 NOT NULL,
    CONSTRAINT app_errors_kind_check CHECK ((kind = ANY (ARRAY['error'::text, 'note'::text])))
);

--
-- Name: TABLE app_errors; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.app_errors IS 'Script errors and "Report a problem" notes from the app, without who sent them. Written by report_app_error.';

--
-- Name: app_errors_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.app_errors ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.app_errors_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: app_health; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.app_health (
    name text NOT NULL,
    request_id bigint,
    failing integer DEFAULT 0 NOT NULL,
    down_since timestamp with time zone,
    checked_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: TABLE app_health; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.app_health IS 'What check_app_health looks at: bad checks in a row, and since when admins have been told it is down.';

--
-- Name: booking_checkout_reservations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.booking_checkout_reservations (
    kind text NOT NULL,
    booking_id uuid NOT NULL,
    user_id uuid NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    params jsonb,
    stripe_customer_id text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    session_id text,
    CONSTRAINT booking_checkout_reservations_kind_check CHECK ((kind = ANY (ARRAY['practice'::text, 'pack'::text, 'tournament'::text])))
);

--
-- Name: checkin_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.checkin_codes (
    practice_id uuid NOT NULL,
    code text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: checkout_refund_states; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.checkout_refund_states (
    refund_id text NOT NULL,
    state text NOT NULL
);

--
-- Name: club_alerts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.club_alerts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    practice_id uuid NOT NULL,
    title text NOT NULL,
    pivot_note text,
    pin_until timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: coach_charge_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.coach_charge_attempts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    signup_id uuid NOT NULL,
    actor uuid NOT NULL,
    idempotency_key text NOT NULL,
    params jsonb NOT NULL,
    card text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    state text DEFAULT 'pending'::text NOT NULL,
    stripe_refund_id text,
    stripe_refund_status text,
    CONSTRAINT coach_charge_attempts_state_check CHECK ((state = ANY (ARRAY['pending'::text, 'failed'::text, 'completed'::text]))),
    CONSTRAINT coach_charge_attempts_stripe_refund_status_check CHECK (((stripe_refund_status IS NULL) OR (stripe_refund_status = ANY (ARRAY['pending'::text, 'requires_action'::text, 'succeeded'::text, 'failed'::text, 'canceled'::text]))))
);

--
-- Name: coach_refund_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.coach_refund_attempts (
    request_id text NOT NULL,
    payment_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    amount_cents integer NOT NULL,
    status text DEFAULT 'reserved'::text NOT NULL,
    stripe_refund_id text,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT coach_refund_attempts_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT coach_refund_attempts_request_id_check CHECK ((request_id ~ '^[A-Za-z0-9-]{8,64}$'::text)),
    CONSTRAINT coach_refund_attempts_status_check CHECK ((status = ANY (ARRAY['reserved'::text, 'pending'::text, 'succeeded'::text, 'failed'::text])))
);

--
-- Name: discount_code_tries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.discount_code_tries (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    tried_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: discount_code_tries_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.discount_code_tries ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.discount_code_tries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: discount_uses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.discount_uses (
    id bigint NOT NULL,
    code_id uuid NOT NULL,
    user_id uuid,
    ref text NOT NULL,
    plan_id uuid,
    amount_off_cents integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: discount_uses_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.discount_uses ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.discount_uses_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: email_outbox; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_outbox (
    id bigint NOT NULL,
    user_id uuid,
    to_email text NOT NULL,
    kind text NOT NULL,
    subject text NOT NULL,
    body text NOT NULL,
    practice_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    taken_at timestamp with time zone
);

--
-- Name: email_outbox_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.email_outbox ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.email_outbox_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: invites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invites (
    practice_id uuid NOT NULL,
    user_id uuid NOT NULL,
    invited_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: membership_checkout_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.membership_checkout_attempts (
    session_id text NOT NULL,
    user_id uuid NOT NULL,
    plan_id uuid,
    status text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    attempt_id uuid,
    refund_id text,
    refund_state text,
    subscription_id text,
    rejected boolean DEFAULT false NOT NULL,
    bank_failed_at timestamp with time zone,
    CONSTRAINT membership_checkout_attempts_status_check CHECK ((status = ANY (ARRAY['processing'::text, 'confirmed'::text, 'refunded'::text, 'failed'::text])))
);

--
-- Name: membership_pauses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.membership_pauses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    starts_on date NOT NULL,
    ends_on date NOT NULL,
    note text,
    shift_days integer DEFAULT 0 NOT NULL,
    stripe_subscription_id text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    removed_at timestamp with time zone,
    CONSTRAINT membership_pauses_check CHECK ((ends_on >= starts_on)),
    CONSTRAINT membership_pauses_note_check CHECK ((char_length(note) <= 500)),
    CONSTRAINT membership_pauses_shift_days_check CHECK ((shift_days >= 0))
);

--
-- Name: TABLE membership_pauses; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.membership_pauses IS 'Membership pauses. shift_days: how many days the renewal moved for this one (0 once removed).';

--
-- Name: money_check_reviewed; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.money_check_reviewed (
    stripe_id text NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone DEFAULT now() NOT NULL,
    note text DEFAULT ''::text NOT NULL
);

--
-- Name: money_checks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.money_checks (
    id bigint NOT NULL,
    ran_at timestamp with time zone DEFAULT now() NOT NULL,
    ran_by uuid,
    days integer NOT NULL,
    charges_checked integer DEFAULT 0 NOT NULL,
    other_apps integer DEFAULT 0 NOT NULL,
    fees_updated integer DEFAULT 0 NOT NULL,
    problems jsonb DEFAULT '[]'::jsonb NOT NULL
);

--
-- Name: money_checks_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.money_checks ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.money_checks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: pack_purchases; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pack_purchases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    bootcamp text DEFAULT ''::text NOT NULL,
    sessions integer DEFAULT 4 NOT NULL,
    price_cents integer NOT NULL,
    credit_cents integer DEFAULT 0 NOT NULL,
    amount_cents integer NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    stripe_session_id text,
    payment_intent text,
    hold_expires_at timestamp with time zone,
    credit_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    paid_at timestamp with time zone,
    refunded_at timestamp with time zone,
    refund_cents integer,
    refund_credit_cents integer,
    refunded_sessions integer,
    stripe_refund_id text,
    refund_plan_cents integer,
    refund_planned_at timestamp with time zone,
    refund_plan_sessions integer,
    refund_plan_credit_cents integer,
    checkout_reconciled_at timestamp with time zone,
    CONSTRAINT pack_purchases_amount_cents_check CHECK ((amount_cents >= 0)),
    CONSTRAINT pack_purchases_credit_cents_check CHECK ((credit_cents >= 0)),
    CONSTRAINT pack_purchases_price_cents_check CHECK ((price_cents > 0)),
    CONSTRAINT pack_purchases_refund_plan_credit_cents_check CHECK ((refund_plan_credit_cents >= 0)),
    CONSTRAINT pack_purchases_refund_plan_sessions_check CHECK ((refund_plan_sessions > 0)),
    CONSTRAINT pack_purchases_sessions_check CHECK (((sessions >= 1) AND (sessions <= 50))),
    CONSTRAINT pack_purchases_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'paid'::text, 'cancelled'::text, 'refunded'::text])))
);

--
-- Name: payment_failures; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payment_failures (
    id bigint NOT NULL,
    stripe_invoice_id text NOT NULL,
    user_id uuid,
    stripe_subscription_id text,
    plan_id uuid,
    amount_cents integer DEFAULT 0 NOT NULL,
    first_failed_at timestamp with time zone DEFAULT now() NOT NULL,
    last_failed_at timestamp with time zone DEFAULT now() NOT NULL,
    attempts integer DEFAULT 1 NOT NULL,
    next_attempt_at timestamp with time zone,
    reason text,
    status text DEFAULT 'retrying'::text NOT NULL,
    resolved_at timestamp with time zone,
    emailed_at timestamp with time zone,
    CONSTRAINT payment_failures_status_check CHECK ((status = ANY (ARRAY['retrying'::text, 'paid'::text, 'gave_up'::text])))
);

--
-- Name: payment_failures_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.payment_failures ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.payment_failures_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: payments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    signup_id uuid,
    kind text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    amount_cents integer NOT NULL,
    stripe_id text,
    receipt_url text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    receipt_no bigint NOT NULL,
    refund_for text,
    payment_intent text,
    fee_cents integer,
    checkout_session_id text,
    checkout_subscription_id text,
    CONSTRAINT payments_kind_check CHECK ((kind = ANY (ARRAY['drop_in'::text, 'membership'::text, 'refund'::text, 'pack'::text, 'tournament'::text])))
);

--
-- Name: practices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.practices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    title text NOT NULL,
    address text DEFAULT ''::text NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    field_cap integer DEFAULT 28 NOT NULL,
    goalie_cap integer DEFAULT 4 NOT NULL,
    fee_cents integer NOT NULL,
    opens_at timestamp with time zone NOT NULL,
    cancel_by timestamp with time zone NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    cancelled boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    kind text DEFAULT 'practice'::text NOT NULL,
    name text DEFAULT ''::text NOT NULL,
    full_refund_by timestamp with time zone NOT NULL,
    late_refund_pct integer NOT NULL,
    refund_policy text DEFAULT 'standard'::text NOT NULL,
    eligibility text DEFAULT 'everyone'::text NOT NULL,
    eligible_tiers uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    opens_by_tier boolean DEFAULT true NOT NULL,
    updated_at timestamp with time zone,
    updated_by uuid,
    team_colors text[] GENERATED ALWAYS AS (
CASE
    WHEN ((kind = 'olympic_club'::text) OR (title ~* 'olympic club'::text)) THEN '{}'::text[]
    WHEN (title ~* '\m(ccsf|city college of san francisco)\M'::text) THEN ARRAY['black'::text, 'white'::text, 'blue'::text, 'green'::text]
    WHEN (title ~* '\m(mlk|martin luther king)\M'::text) THEN ARRAY['blue'::text, 'white'::text, 'orange'::text, 'brown'::text]
    WHEN (title ~* '\m(pacifica|brink)\M'::text) THEN ARRAY['green'::text, 'white'::text, 'orange'::text]
    ELSE '{}'::text[]
END) STORED,
    CONSTRAINT practices_check CHECK ((ends_at > starts_at)),
    CONSTRAINT practices_eligibility_check CHECK ((eligibility = ANY (ARRAY['everyone'::text, 'tiers'::text, 'invite'::text]))),
    CONSTRAINT practices_fee_cents_check CHECK ((fee_cents >= 0)),
    CONSTRAINT practices_field_cap_check CHECK ((field_cap >= 0)),
    CONSTRAINT practices_goalie_cap_check CHECK ((goalie_cap >= 0)),
    CONSTRAINT practices_kind_check CHECK ((kind = ANY (ARRAY['practice'::text, 'event'::text, 'olympic_club'::text, 'bootcamp'::text]))),
    CONSTRAINT practices_late_refund_pct_check CHECK (((late_refund_pct >= 0) AND (late_refund_pct <= 100))),
    CONSTRAINT practices_refund_policy_check CHECK ((refund_policy = ANY (ARRAY['standard'::text, 'none'::text])))
);

--
-- Name: payment_list; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.payment_list WITH (security_invoker='true') AS
 SELECT p.id,
    p.receipt_no,
    p.created_at,
    p.kind,
    p.description,
    p.amount_cents,
    p.stripe_id,
    p.receipt_url,
    p.user_id,
    TRIM(BOTH FROM ((pf.first_name || ' '::text) || pf.last_name)) AS name,
    pf.email,
    s.practice_id,
    pc.starts_at AS practice_starts_at,
    COALESCE(NULLIF(pc.name, ''::text), pc.title) AS practice_title,
    (COALESCE(r.refunded, (0)::bigint))::integer AS refunded_cents,
        CASE
            WHEN ((COALESCE(r.refunded, (0)::bigint) + COALESCE(c.credited, (0)::bigint)) = 0) THEN 'paid'::text
            WHEN ((COALESCE(r.refunded, (0)::bigint) + COALESCE(c.credited, (0)::bigint)) >= p.amount_cents) THEN 'refunded'::text
            ELSE 'partly_refunded'::text
        END AS status,
    (COALESCE(c.credited, (0)::bigint))::integer AS credit_refunded_cents
   FROM (((((public.payments p
     JOIN public.profiles pf ON ((pf.id = p.user_id)))
     LEFT JOIN public.signups s ON ((s.id = p.signup_id)))
     LEFT JOIN public.practices pc ON ((pc.id = s.practice_id)))
     LEFT JOIN LATERAL ( SELECT (- sum(x.amount_cents)) AS refunded
           FROM public.payments x
          WHERE ((x.kind = 'refund'::text) AND (x.refund_for = p.stripe_id))) r ON (true))
     LEFT JOIN LATERAL ( SELECT sum(ac.cents) AS credited
           FROM public.account_credit ac
          WHERE ((ac.payment_id = p.id) AND (ac.reason = 'refund'::text))) c ON (true))
  WHERE (p.kind <> 'refund'::text);

--
-- Name: payments_receipt_no_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.payments ALTER COLUMN receipt_no ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.payments_receipt_no_seq
    START WITH 1001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: plans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.plans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    amount_cents integer NOT NULL,
    "interval" text NOT NULL,
    interval_count integer DEFAULT 1 NOT NULL,
    practices_per_month integer DEFAULT 8,
    active boolean DEFAULT true NOT NULL,
    sort integer DEFAULT 0 NOT NULL,
    billing text DEFAULT 'subscription'::text NOT NULL,
    duration_days integer,
    covers text[] DEFAULT '{practice}'::text[] NOT NULL,
    CONSTRAINT plans_amount_cents_check CHECK ((amount_cents >= 0)),
    CONSTRAINT plans_billing_check CHECK ((billing = ANY (ARRAY['subscription'::text, 'once'::text, 'coach'::text]))),
    CONSTRAINT plans_covers_check CHECK ((covers <@ ARRAY['practice'::text, 'event'::text, 'olympic_club'::text, 'bootcamp'::text])),
    CONSTRAINT plans_duration_days_check CHECK ((duration_days > 0)),
    CONSTRAINT plans_interval_check CHECK (("interval" = ANY (ARRAY['month'::text, 'year'::text]))),
    CONSTRAINT plans_interval_count_check CHECK ((interval_count > 0)),
    CONSTRAINT plans_once_duration CHECK (((billing <> 'once'::text) OR (duration_days IS NOT NULL))),
    CONSTRAINT plans_practices_per_month_check CHECK ((practices_per_month > 0)),
    CONSTRAINT plans_sold_have_price CHECK (((billing = 'coach'::text) OR (amount_cents > 0)))
);

--
-- Name: COLUMN plans.billing; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.plans.billing IS 'subscription: renews in Stripe. once: one payment for duration_days. coach: given by a coach, never sold.';

--
-- Name: COLUMN plans.covers; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.plans.covers IS 'Session types the plan makes free (practices count against practices_per_month).';

--
-- Name: player_cohorts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.player_cohorts (
    user_id uuid NOT NULL,
    cohort text,
    CONSTRAINT player_cohorts_cohort_check CHECK ((cohort = ANY (ARRAY['A'::text, 'B'::text, 'C'::text])))
);

--
-- Name: player_skill_notes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.player_skill_notes (
    player_id uuid NOT NULL,
    skill_id text NOT NULL,
    note text NOT NULL,
    author_id uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT player_skill_notes_note_check CHECK (((length(note) >= 1) AND (length(note) <= 600)))
);

--
-- Name: TABLE player_skill_notes; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.player_skill_notes IS 'Private coach notes per player and skill. Readable only by that player and staff via security definer functions.';

--
-- Name: player_skill_status; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.player_skill_status (
    user_id uuid NOT NULL,
    skill_id text NOT NULL,
    status text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT player_skill_status_status_check CHECK ((status = ANY (ARRAY['not_yet'::text, 'working'::text, 'comfortable'::text])))
);

--
-- Name: TABLE player_skill_status; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.player_skill_status IS 'A player''s self-check status for each skill. Read and updated only via my_skills, set_my_skill_status, and coach_player_skills.';

--
-- Name: plays; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.plays (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    title text NOT NULL,
    kind text NOT NULL,
    body jsonb NOT NULL,
    removed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    formation text DEFAULT '6v6'::text NOT NULL,
    CONSTRAINT plays_formation_check CHECK ((formation = ANY (ARRAY['6v5'::text, '6v6'::text, 'transition'::text]))),
    CONSTRAINT plays_kind_check CHECK ((kind = ANY (ARRAY['steps'::text, 'ball'::text]))),
    CONSTRAINT plays_title_check CHECK (((length(title) >= 1) AND (length(title) <= 80)))
);

--
-- Name: TABLE plays; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.plays IS 'Plays the site draws. Private to the club: read only through my_plays and play_details.';

--
-- Name: practice_plays; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.practice_plays (
    practice_id uuid NOT NULL,
    play_id uuid NOT NULL,
    sort integer NOT NULL
);

--
-- Name: TABLE practice_plays; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.practice_plays IS 'The plays a coach attached to a practice: its Plan for tonight.';

--
-- Name: attendances; Type: TABLE; Schema: teamup; Owner: -
--

CREATE TABLE teamup.attendances (
    id bigint NOT NULL,
    email text NOT NULL,
    customer_name text,
    starts_at timestamp with time zone,
    class_type text,
    venue text,
    instructors text,
    booking_method text,
    membership text,
    booking_source text,
    status text,
    practice_id uuid,
    role text,
    CONSTRAINT attendances_role_check CHECK ((role = ANY (ARRAY['field'::text, 'goalie'::text])))
);

--
-- Name: customers; Type: TABLE; Schema: teamup; Owner: -
--

CREATE TABLE teamup.customers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text,
    fingerprint text,
    name text DEFAULT ''::text NOT NULL,
    other_names text[] DEFAULT '{}'::text[] NOT NULL,
    phone text,
    usaw_number text,
    gender text,
    pronouns text,
    address_line1 text,
    address_line2 text,
    city text,
    region text,
    postcode text,
    country text,
    marketing_preference text,
    birthday date,
    birthday_left_out boolean DEFAULT false NOT NULL,
    emergency_name text,
    emergency_relationship text,
    emergency_phone text,
    sign_up_date date,
    registration_blocked boolean,
    failed_payments boolean,
    active_memberships text,
    total_spend_cents integer,
    last_payment_cents integer,
    events_count integer,
    next_registration timestamp with time zone,
    last_registration timestamp with time zone,
    notes text,
    in_customer_list boolean DEFAULT false NOT NULL,
    linked_user uuid,
    linked_at timestamp with time zone,
    linked_by uuid,
    no_auto_link boolean DEFAULT false NOT NULL,
    applied_at timestamp with time zone,
    applied jsonb,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    merged_events_count integer DEFAULT 0 NOT NULL,
    merged_last_seen timestamp with time zone,
    usaw_expires date,
    usaw_status text,
    usaw_status_as_of date,
    usaw_choice jsonb,
    CONSTRAINT customers_email_check CHECK (((email = lower(TRIM(BOTH FROM email))) AND (email <> ''::text)))
);

--
-- Name: practice_roster; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.practice_roster AS
 SELECT s.practice_id,
    s.user_id,
    s.role,
    (s.status)::text AS status,
    COALESCE(NULLIF(TRIM(BOTH FROM (p.first_name ||
        CASE
            WHEN (p.last_name <> ''::text) THEN ((' '::text || "left"(p.last_name, 1)) || '.'::text)
            ELSE ''::text
        END)), ''::text), 'Player'::text) AS display_name,
        CASE
            WHEN (s.status = 'waitlist'::public.signup_status) THEN row_number() OVER (PARTITION BY s.practice_id, s.role, s.status ORDER BY s.created_at, s.id)
            ELSE NULL::bigint
        END AS place,
    s.created_at
   FROM (public.signups s
     JOIN public.profiles p ON ((p.id = s.user_id)))
  WHERE ((s.status = ANY (ARRAY['confirmed'::public.signup_status, 'waitlist'::public.signup_status])) OR ((s.status = 'pending'::public.signup_status) AND (s.hold_expires_at > now())))
UNION ALL
 SELECT a.practice_id,
    NULL::uuid AS user_id,
    a.role,
    'confirmed'::text AS status,
    (COALESCE(NULLIF(TRIM(BOTH FROM (split_part(TRIM(BOTH FROM c.name), ' '::text, 1) || COALESCE(((' '::text || "left"(NULLIF(regexp_replace(TRIM(BOTH FROM c.name), '^\S+\s*'::text, ''::text), ''::text), 1)) || '.'::text), ''::text))), ''::text), 'Player'::text) || ' (TeamUp)'::text) AS display_name,
    NULL::bigint AS place,
    a.starts_at AS created_at
   FROM (teamup.attendances a
     JOIN teamup.customers c ON ((c.email = a.email)))
  WHERE ((a.practice_id IS NOT NULL) AND (a.status = 'registered'::text) AND (NOT (EXISTS ( SELECT 1
           FROM public.signups s2
          WHERE ((s2.user_id = c.linked_user) AND (s2.practice_id = a.practice_id))))));

--
-- Name: practice_signup_counts; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.practice_signup_counts AS
 SELECT pr.id AS practice_id,
    (count(*) FILTER (WHERE ((s.role = 'field'::text) AND ((s.status = 'confirmed'::public.signup_status) OR ((s.status = 'pending'::public.signup_status) AND (s.hold_expires_at > now()))))) + teamup.reserved(pr.id, 'field'::text)) AS field_taken,
    (count(*) FILTER (WHERE ((s.role = 'goalie'::text) AND ((s.status = 'confirmed'::public.signup_status) OR ((s.status = 'pending'::public.signup_status) AND (s.hold_expires_at > now()))))) + teamup.reserved(pr.id, 'goalie'::text)) AS goalie_taken,
    count(*) FILTER (WHERE ((s.role = 'field'::text) AND (s.status = 'waitlist'::public.signup_status))) AS field_waitlist,
    count(*) FILTER (WHERE ((s.role = 'goalie'::text) AND (s.status = 'waitlist'::public.signup_status))) AS goalie_waitlist
   FROM (public.practices pr
     LEFT JOIN public.signups s ON ((s.practice_id = pr.id)))
  GROUP BY pr.id;

--
-- Name: push_outbox; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.push_outbox (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    title text NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    url text DEFAULT '/'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    taken_at timestamp with time zone,
    sent_at timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text
);

--
-- Name: push_outbox_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.push_outbox ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.push_outbox_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: push_subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.push_subscriptions (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    endpoint text NOT NULL,
    p256dh text NOT NULL,
    auth text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT push_subscriptions_auth_check CHECK ((char_length(auth) <= 100)),
    CONSTRAINT push_subscriptions_endpoint_check CHECK (((endpoint ~~ 'https://%'::text) AND (char_length(endpoint) <= 1000))),
    CONSTRAINT push_subscriptions_p256dh_check CHECK ((char_length(p256dh) <= 200))
);

--
-- Name: push_subscriptions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.push_subscriptions ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.push_subscriptions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: recurring_checkouts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recurring_checkouts (
    user_id uuid NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    plan_id uuid NOT NULL,
    terms jsonb NOT NULL,
    params jsonb NOT NULL,
    created_at bigint DEFAULT (floor(EXTRACT(epoch FROM now())))::bigint NOT NULL,
    expires_at bigint DEFAULT ((floor(EXTRACT(epoch FROM now())))::bigint + 7200) NOT NULL,
    stripe_session_id text
);

--
-- Name: refund_failures; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.refund_failures (
    refund_id text NOT NULL,
    payment_id uuid,
    payment_intent text,
    amount_cents integer NOT NULL,
    reason text NOT NULL,
    back_cents integer,
    failed_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);

--
-- Name: rejected_pack_checkouts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rejected_pack_checkouts (
    payment_intent text NOT NULL,
    purchase_id uuid NOT NULL,
    session_id text,
    refund_id text,
    refund_state text
);

--
-- Name: settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.settings (
    id integer DEFAULT 1 NOT NULL,
    drop_in_cents integer DEFAULT 0 NOT NULL,
    opens_hours integer DEFAULT 168 NOT NULL,
    cancel_hours integer DEFAULT 2 NOT NULL,
    hold_minutes integer DEFAULT 35 NOT NULL,
    promo_hold_minutes integer DEFAULT 30 NOT NULL,
    field_cap integer DEFAULT 28 NOT NULL,
    goalie_cap integer DEFAULT 4 NOT NULL,
    default_title text DEFAULT 'Martin Luther King Jr. Pool'::text NOT NULL,
    default_address text DEFAULT ''::text NOT NULL,
    full_refund_hours integer DEFAULT 2 NOT NULL,
    late_refund_pct integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone,
    updated_by uuid,
    auto_promote_hours integer DEFAULT 3 NOT NULL,
    quiet_start time without time zone DEFAULT '20:00:00'::time without time zone,
    quiet_end time without time zone DEFAULT '09:00:00'::time without time zone,
    olympic_club_cents integer DEFAULT 2000 NOT NULL,
    site_url text DEFAULT 'https://app.tsunamipolo.org'::text NOT NULL,
    late_booking_hours integer DEFAULT 72 NOT NULL,
    pack_price_cents integer DEFAULT 6500 NOT NULL,
    pack_sessions integer DEFAULT 4 NOT NULL,
    pack_on_sale boolean DEFAULT true NOT NULL,
    pack_bootcamp text DEFAULT ''::text NOT NULL,
    bookings_paused_at timestamp with time zone,
    bookings_paused_note text,
    bookings_paused_by uuid,
    features jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT settings_auto_promote_hours_check CHECK ((auto_promote_hours >= 0)),
    CONSTRAINT settings_bookings_paused_note_check CHECK ((char_length(bookings_paused_note) <= 300)),
    CONSTRAINT settings_drop_in_cents_check CHECK ((drop_in_cents >= 0)),
    CONSTRAINT settings_features_check CHECK ((jsonb_typeof(features) = 'object'::text)),
    CONSTRAINT settings_full_refund_hours_check CHECK ((full_refund_hours >= 0)),
    CONSTRAINT settings_id_check CHECK ((id = 1)),
    CONSTRAINT settings_late_booking_hours_check CHECK (((late_booking_hours >= 0) AND (late_booking_hours <= 336))),
    CONSTRAINT settings_late_refund_pct_check CHECK (((late_refund_pct >= 0) AND (late_refund_pct <= 100))),
    CONSTRAINT settings_olympic_club_cents_check CHECK ((olympic_club_cents >= 0)),
    CONSTRAINT settings_pack_bootcamp_check CHECK ((char_length(pack_bootcamp) <= 60)),
    CONSTRAINT settings_pack_price_cents_check CHECK ((pack_price_cents > 0)),
    CONSTRAINT settings_pack_sessions_check CHECK (((pack_sessions >= 1) AND (pack_sessions <= 50)))
);

--
-- Name: COLUMN settings.cancel_hours; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.settings.cancel_hours IS 'No refund (and a member''s practice is used) when cancelling within this many hours of the start.';

--
-- Name: COLUMN settings.promo_hold_minutes; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.settings.promo_hold_minutes IS 'Minutes (not counting quiet hours) the next person on the waitlist has to claim an open spot.';

--
-- Name: COLUMN settings.full_refund_hours; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.settings.full_refund_hours IS 'Full refund when cancelling at least this many hours before the start.';

--
-- Name: COLUMN settings.late_refund_pct; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.settings.late_refund_pct IS 'Percent refunded when cancelling between full_refund_hours and cancel_hours before the start.';

--
-- Name: COLUMN settings.auto_promote_hours; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.settings.auto_promote_hours IS 'A spot opening more than this many hours before the start goes straight to a covered member on the waitlist.';

--
-- Name: COLUMN settings.quiet_start; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.settings.quiet_start IS 'Claim windows and cancel cutoffs stop counting from this time (Pacific)...';

--
-- Name: COLUMN settings.quiet_end; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.settings.quiet_end IS '...until this time. Equal or empty: no quiet hours.';

--
-- Name: COLUMN settings.pack_bootcamp; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.settings.pack_bootcamp IS 'The bootcamp the pack is sold for, such as "Spring 2027". One pack per person per name.';

--
-- Name: COLUMN settings.bookings_paused_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.settings.bookings_paused_at IS 'When an admin paused bookings and payments; null when open. Change it only with coach_set_bookings_paused().';

--
-- Name: COLUMN settings.features; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.settings.features IS 'Feature switches an admin has changed from feature_defaults(). Change it only with coach_set_features().';

--
-- Name: signup_checkout_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.signup_checkout_attempts (
    session_id text NOT NULL,
    signup_id uuid NOT NULL,
    refund_id text
);

--
-- Name: skills; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.skills (
    id text NOT NULL,
    tier text NOT NULL,
    category text NOT NULL,
    title text NOT NULL,
    summary text NOT NULL,
    sort integer NOT NULL,
    CONSTRAINT skills_category_check CHECK (((length(category) >= 1) AND (length(category) <= 60))),
    CONSTRAINT skills_id_check CHECK (((id ~ '^[a-z0-9-]+$'::text) AND ((length(id) >= 2) AND (length(id) <= 60)))),
    CONSTRAINT skills_summary_check CHECK (((length(summary) >= 1) AND (length(summary) <= 300))),
    CONSTRAINT skills_tier_check CHECK ((tier = ANY (ARRAY['recreational'::text, 'intermediate'::text, 'competitive'::text, 'goalie'::text]))),
    CONSTRAINT skills_title_check CHECK (((length(title) >= 1) AND (length(title) <= 120)))
);

--
-- Name: TABLE skills; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.skills IS 'Club water polo skill progression across Recreational Fundamentals, Intermediate, Competitive, and Goalie tracks.';

--
-- Name: staff_invites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_invites (
    email text NOT NULL,
    role public.app_role NOT NULL,
    invited_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_invites_email_check CHECK (((email = lower(btrim(email))) AND (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'::text))),
    CONSTRAINT staff_invites_role_check CHECK ((role = ANY (ARRAY['admin'::public.app_role, 'coach'::public.app_role])))
);

--
-- Name: staff_notes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_notes (
    user_id uuid NOT NULL,
    note text NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_notes_note_check CHECK (((note <> ''::text) AND (char_length(note) <= 4000)))
);

--
-- Name: TABLE staff_notes; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.staff_notes IS 'A staff-only general note about a person. Read through staff_roster and coach_member_note only.';

--
-- Name: team_news; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_news (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    link_url text,
    link_label text,
    expires_on date NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT team_news_body_check CHECK (((length(body) >= 1) AND (length(body) <= 600))),
    CONSTRAINT team_news_link_label_check CHECK (((link_label IS NULL) OR ((length(link_label) >= 1) AND (length(link_label) <= 60)))),
    CONSTRAINT team_news_link_url_check CHECK (((link_url IS NULL) OR ((link_url ~ '^https://[A-Za-z0-9.-]+'::text) AND (length(link_url) <= 400)))),
    CONSTRAINT team_news_title_check CHECK (((length(title) >= 1) AND (length(title) <= 120)))
);

--
-- Name: TABLE team_news; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.team_news IS 'Coach-posted club announcements that disappear automatically after expires_on.';

--
-- Name: tournament_payments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tournament_payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tournament_id uuid NOT NULL,
    user_id uuid NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    method text DEFAULT 'card'::text NOT NULL,
    role text,
    amount_cents integer NOT NULL,
    payment_intent text,
    stripe_session_id text,
    checkout_open boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    paid_at timestamp with time zone,
    left_at timestamp with time zone,
    refund_owed_at timestamp with time zone,
    refund_tries integer DEFAULT 0 NOT NULL,
    CONSTRAINT tournament_payments_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT tournament_payments_method_check CHECK ((method = ANY (ARRAY['card'::text, 'coach'::text]))),
    CONSTRAINT tournament_payments_money CHECK (((status <> ALL (ARRAY['paid'::text, 'dropped'::text, 'refund'::text])) OR (paid_at IS NOT NULL))),
    CONSTRAINT tournament_payments_refund CHECK (((status = 'refund'::text) = (refund_owed_at IS NOT NULL))),
    CONSTRAINT tournament_payments_role_check CHECK ((role = ANY (ARRAY['field'::text, 'goalie'::text]))),
    CONSTRAINT tournament_payments_status_check CHECK ((status = ANY (ARRAY['open'::text, 'paid'::text, 'dropped'::text, 'refund'::text, 'closed'::text])))
);

--
-- Name: TABLE tournament_payments; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.tournament_payments IS 'What each player paid for a tournament. open: at checkout. paid: covers their spot. dropped: they left after the refund date, and get it back if the spot is filled. refund: all of it goes back. closed: nothing was paid by card.';

--
-- Name: treasurer_payout_days; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.treasurer_payout_days (
    day date NOT NULL,
    live boolean NOT NULL,
    cents bigint NOT NULL,
    synced_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);

--
-- Name: venues; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.venues (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    address text DEFAULT ''::text NOT NULL,
    sort integer DEFAULT 0 NOT NULL
);

--
-- Name: video_clips; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.video_clips (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    target_kind text NOT NULL,
    target_id text NOT NULL,
    title text NOT NULL,
    url text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT video_clips_target_id_check CHECK (((length(target_id) >= 1) AND (length(target_id) <= 80))),
    CONSTRAINT video_clips_target_kind_check CHECK ((target_kind = ANY (ARRAY['play'::text, 'skill'::text]))),
    CONSTRAINT video_clips_title_check CHECK (((length(title) >= 1) AND (length(title) <= 120))),
    CONSTRAINT video_clips_url_check CHECK (((url ~ '^https://[A-Za-z0-9.-]+'::text) AND (length(url) <= 400)))
);

--
-- Name: TABLE video_clips; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.video_clips IS 'External video clip links attached to a play or skill. Opened only when a player taps the link.';

--
-- Name: account_credits; Type: TABLE; Schema: teamup; Owner: -
--

CREATE TABLE teamup.account_credits (
    id bigint NOT NULL,
    email text NOT NULL,
    customer_name text,
    created text,
    amount_cents integer,
    balance_cents integer,
    memo text
);

--
-- Name: account_credits_id_seq; Type: SEQUENCE; Schema: teamup; Owner: -
--

ALTER TABLE teamup.account_credits ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME teamup.account_credits_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: aliases; Type: TABLE; Schema: teamup; Owner: -
--

CREATE TABLE teamup.aliases (
    key text NOT NULL,
    customer uuid NOT NULL,
    added_at timestamp with time zone DEFAULT now() NOT NULL,
    added_by uuid
);

--
-- Name: attendances_id_seq; Type: SEQUENCE; Schema: teamup; Owner: -
--

ALTER TABLE teamup.attendances ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME teamup.attendances_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: closed_people; Type: TABLE; Schema: teamup; Owner: -
--

CREATE TABLE teamup.closed_people (
    hash text NOT NULL,
    closed_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: dupe_hints; Type: TABLE; Schema: teamup; Owner: -
--

CREATE TABLE teamup.dupe_hints (
    a uuid NOT NULL,
    b uuid NOT NULL,
    reason text NOT NULL,
    added_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT dupe_hints_check CHECK ((a < b))
);

--
-- Name: import_chunks; Type: TABLE; Schema: teamup; Owner: -
--

CREATE TABLE teamup.import_chunks (
    run_id uuid NOT NULL,
    kind text NOT NULL,
    chunk_index integer NOT NULL,
    file_name text,
    rows jsonb NOT NULL,
    row_count integer NOT NULL,
    digest text NOT NULL,
    CONSTRAINT import_chunks_chunk_index_check CHECK ((chunk_index >= 0)),
    CONSTRAINT import_chunks_row_count_check CHECK ((row_count >= 0))
);

--
-- Name: import_runs; Type: TABLE; Schema: teamup; Owner: -
--

CREATE TABLE teamup.import_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    imported_by uuid,
    status text DEFAULT 'staging'::text NOT NULL,
    files jsonb NOT NULL,
    failure text,
    sync_result jsonb,
    published_files jsonb,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    published_at timestamp with time zone,
    CONSTRAINT import_runs_status_check CHECK ((status = ANY (ARRAY['staging'::text, 'queued'::text, 'publishing'::text, 'published'::text, 'failed'::text])))
);

--
-- Name: import_worker_config; Type: TABLE; Schema: teamup; Owner: -
--

CREATE TABLE teamup.import_worker_config (
    singleton boolean DEFAULT true NOT NULL,
    available boolean DEFAULT false NOT NULL,
    last_worker_run_at timestamp with time zone,
    CONSTRAINT import_worker_config_singleton_check CHECK (singleton)
);

--
-- Name: imports; Type: TABLE; Schema: teamup; Owner: -
--

CREATE TABLE teamup.imports (
    id bigint NOT NULL,
    kind text NOT NULL,
    file_name text,
    rows integer DEFAULT 0 NOT NULL,
    imported_by uuid,
    imported_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: imports_id_seq; Type: SEQUENCE; Schema: teamup; Owner: -
--

ALTER TABLE teamup.imports ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME teamup.imports_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: invoices; Type: TABLE; Schema: teamup; Owner: -
--

CREATE TABLE teamup.invoices (
    id bigint NOT NULL,
    email text NOT NULL,
    customer_name text,
    status text,
    invoice_date date,
    total_cents integer,
    payment_at timestamp with time zone,
    customer_membership text,
    description text,
    processor text,
    discount_code text,
    discount_cents integer,
    subtotal_cents integer,
    credit_cents integer,
    refunds_cents integer,
    refund_at timestamp with time zone
);

--
-- Name: invoices_id_seq; Type: SEQUENCE; Schema: teamup; Owner: -
--

ALTER TABLE teamup.invoices ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME teamup.invoices_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: memberships; Type: TABLE; Schema: teamup; Owner: -
--

CREATE TABLE teamup.memberships (
    id bigint NOT NULL,
    email text NOT NULL,
    customer_name text,
    membership text NOT NULL,
    type text,
    status text,
    start_date date,
    renewal_date date,
    expiration_date date,
    processor text,
    other_active text
);

--
-- Name: memberships_id_seq; Type: SEQUENCE; Schema: teamup; Owner: -
--

ALTER TABLE teamup.memberships ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME teamup.memberships_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: not_same; Type: TABLE; Schema: teamup; Owner: -
--

CREATE TABLE teamup.not_same (
    a uuid NOT NULL,
    b uuid NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT not_same_check CHECK ((a < b))
);

--
-- Name: answers; Type: TABLE; Schema: usawp; Owner: -
--

CREATE TABLE usawp.answers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid,
    customer_id uuid,
    member_number text NOT NULL,
    answer text NOT NULL,
    answered_by uuid,
    answered_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT answers_answer_check CHECK ((answer = ANY (ARRAY['same'::text, 'not_same'::text]))),
    CONSTRAINT answers_check CHECK ((num_nonnulls(profile_id, customer_id) = 1))
);

--
-- Name: roster; Type: TABLE; Schema: usawp; Owner: -
--

CREATE TABLE usawp.roster (
    member_number text NOT NULL,
    first_name text,
    last_name text,
    birthday date,
    status text,
    expires date,
    membership_type text,
    pronouns text,
    first_seen_run uuid,
    last_seen_run uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: run_people; Type: TABLE; Schema: usawp; Owner: -
--

CREATE TABLE usawp.run_people (
    run_id uuid NOT NULL,
    person integer NOT NULL,
    numbers text[] DEFAULT '{}'::text[] NOT NULL,
    first_name text,
    last_name text,
    birthday date,
    status text,
    expires date,
    membership_type text,
    pronouns text,
    bad_dates integer DEFAULT 0 NOT NULL,
    outcome text DEFAULT 'none'::text NOT NULL,
    reason text,
    candidates jsonb,
    folded_into integer,
    memberships jsonb,
    CONSTRAINT run_people_outcome_check CHECK ((outcome = ANY (ARRAY['fill'::text, 'review'::text, 'none'::text, 'no_change'::text, 'no_number'::text, 'folded'::text])))
);

--
-- Name: runs; Type: TABLE; Schema: usawp; Owner: -
--

CREATE TABLE usawp.runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staged_by uuid,
    file_name text,
    export_date date NOT NULL,
    staged_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    status text DEFAULT 'staged'::text NOT NULL,
    applied_at timestamp with time zone,
    applied_by uuid,
    summary jsonb,
    CONSTRAINT runs_status_check CHECK ((status = ANY (ARRAY['staged'::text, 'applied'::text, 'superseded'::text])))
);

--
-- Name: account_credit account_credit_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_credit
    ADD CONSTRAINT account_credit_pkey PRIMARY KEY (id);

--
-- Name: activity_log activity_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_log
    ADD CONSTRAINT activity_log_pkey PRIMARY KEY (id);

--
-- Name: agreement_acceptances agreement_acceptances_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreement_acceptances
    ADD CONSTRAINT agreement_acceptances_pkey PRIMARY KEY (user_id, agreement_id);

--
-- Name: agreements agreements_kind_version_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreements
    ADD CONSTRAINT agreements_kind_version_key UNIQUE (kind, version);

--
-- Name: agreements agreements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreements
    ADD CONSTRAINT agreements_pkey PRIMARY KEY (id);

--
-- Name: app_errors app_errors_fingerprint_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.app_errors
    ADD CONSTRAINT app_errors_fingerprint_key UNIQUE (fingerprint);

--
-- Name: app_errors app_errors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.app_errors
    ADD CONSTRAINT app_errors_pkey PRIMARY KEY (id);

--
-- Name: app_health app_health_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.app_health
    ADD CONSTRAINT app_health_pkey PRIMARY KEY (name);

--
-- Name: booking_checkout_reservations booking_checkout_reservations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_checkout_reservations
    ADD CONSTRAINT booking_checkout_reservations_pkey PRIMARY KEY (kind, booking_id);

--
-- Name: checkin_codes checkin_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checkin_codes
    ADD CONSTRAINT checkin_codes_pkey PRIMARY KEY (practice_id);

--
-- Name: checkout_refund_states checkout_refund_states_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checkout_refund_states
    ADD CONSTRAINT checkout_refund_states_pkey PRIMARY KEY (refund_id);

--
-- Name: club_alerts club_alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.club_alerts
    ADD CONSTRAINT club_alerts_pkey PRIMARY KEY (id);

--
-- Name: coach_charge_attempts coach_charge_attempts_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.coach_charge_attempts
    ADD CONSTRAINT coach_charge_attempts_idempotency_key_key UNIQUE (idempotency_key);

--
-- Name: coach_charge_attempts coach_charge_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.coach_charge_attempts
    ADD CONSTRAINT coach_charge_attempts_pkey PRIMARY KEY (id);

--
-- Name: coach_charge_attempts coach_charge_attempts_stripe_refund_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.coach_charge_attempts
    ADD CONSTRAINT coach_charge_attempts_stripe_refund_id_key UNIQUE (stripe_refund_id);

--
-- Name: coach_refund_attempts coach_refund_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.coach_refund_attempts
    ADD CONSTRAINT coach_refund_attempts_pkey PRIMARY KEY (request_id);

--
-- Name: coach_refund_attempts coach_refund_attempts_stripe_refund_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.coach_refund_attempts
    ADD CONSTRAINT coach_refund_attempts_stripe_refund_id_key UNIQUE (stripe_refund_id);

--
-- Name: credits credits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credits
    ADD CONSTRAINT credits_pkey PRIMARY KEY (id);

--
-- Name: discount_code_tries discount_code_tries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_code_tries
    ADD CONSTRAINT discount_code_tries_pkey PRIMARY KEY (id);

--
-- Name: discount_codes discount_codes_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_codes
    ADD CONSTRAINT discount_codes_code_key UNIQUE (code);

--
-- Name: discount_codes discount_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_codes
    ADD CONSTRAINT discount_codes_pkey PRIMARY KEY (id);

--
-- Name: discount_uses discount_uses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_uses
    ADD CONSTRAINT discount_uses_pkey PRIMARY KEY (id);

--
-- Name: discount_uses discount_uses_ref_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_uses
    ADD CONSTRAINT discount_uses_ref_key UNIQUE (ref);

--
-- Name: email_outbox email_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_outbox
    ADD CONSTRAINT email_outbox_pkey PRIMARY KEY (id);

--
-- Name: invites invites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invites
    ADD CONSTRAINT invites_pkey PRIMARY KEY (practice_id, user_id);

--
-- Name: membership_checkout_attempts membership_checkout_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.membership_checkout_attempts
    ADD CONSTRAINT membership_checkout_attempts_pkey PRIMARY KEY (session_id);

--
-- Name: membership_pauses membership_pauses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.membership_pauses
    ADD CONSTRAINT membership_pauses_pkey PRIMARY KEY (id);

--
-- Name: memberships memberships_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_pkey PRIMARY KEY (user_id);

--
-- Name: memberships memberships_stripe_subscription_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_stripe_subscription_id_key UNIQUE (stripe_subscription_id);

--
-- Name: money_check_reviewed money_check_reviewed_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.money_check_reviewed
    ADD CONSTRAINT money_check_reviewed_pkey PRIMARY KEY (stripe_id);

--
-- Name: money_checks money_checks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.money_checks
    ADD CONSTRAINT money_checks_pkey PRIMARY KEY (id);

--
-- Name: pack_purchases pack_purchases_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pack_purchases
    ADD CONSTRAINT pack_purchases_pkey PRIMARY KEY (id);

--
-- Name: payment_failures payment_failures_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_failures
    ADD CONSTRAINT payment_failures_pkey PRIMARY KEY (id);

--
-- Name: payment_failures payment_failures_stripe_invoice_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_failures
    ADD CONSTRAINT payment_failures_stripe_invoice_id_key UNIQUE (stripe_invoice_id);

--
-- Name: payments payments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_pkey PRIMARY KEY (id);

--
-- Name: payments payments_stripe_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_stripe_id_key UNIQUE (stripe_id);

--
-- Name: plans plans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.plans
    ADD CONSTRAINT plans_pkey PRIMARY KEY (id);

--
-- Name: player_cohorts player_cohorts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_cohorts
    ADD CONSTRAINT player_cohorts_pkey PRIMARY KEY (user_id);

--
-- Name: player_skill_notes player_skill_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_skill_notes
    ADD CONSTRAINT player_skill_notes_pkey PRIMARY KEY (player_id, skill_id);

--
-- Name: player_skill_status player_skill_status_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_skill_status
    ADD CONSTRAINT player_skill_status_pkey PRIMARY KEY (user_id, skill_id);

--
-- Name: plays plays_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.plays
    ADD CONSTRAINT plays_pkey PRIMARY KEY (id);

--
-- Name: practice_plays practice_plays_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_plays
    ADD CONSTRAINT practice_plays_pkey PRIMARY KEY (practice_id, play_id);

--
-- Name: practices practices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practices
    ADD CONSTRAINT practices_pkey PRIMARY KEY (id);

--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);

--
-- Name: push_outbox push_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_outbox
    ADD CONSTRAINT push_outbox_pkey PRIMARY KEY (id);

--
-- Name: push_subscriptions push_subscriptions_endpoint_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_endpoint_key UNIQUE (endpoint);

--
-- Name: push_subscriptions push_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_pkey PRIMARY KEY (id);

--
-- Name: recurring_checkouts recurring_checkouts_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recurring_checkouts
    ADD CONSTRAINT recurring_checkouts_id_key UNIQUE (id);

--
-- Name: recurring_checkouts recurring_checkouts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recurring_checkouts
    ADD CONSTRAINT recurring_checkouts_pkey PRIMARY KEY (user_id);

--
-- Name: refund_failures refund_failures_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refund_failures
    ADD CONSTRAINT refund_failures_pkey PRIMARY KEY (refund_id);

--
-- Name: rejected_pack_checkouts rejected_pack_checkouts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rejected_pack_checkouts
    ADD CONSTRAINT rejected_pack_checkouts_pkey PRIMARY KEY (payment_intent);

--
-- Name: rejected_pack_checkouts rejected_pack_checkouts_session_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rejected_pack_checkouts
    ADD CONSTRAINT rejected_pack_checkouts_session_id_key UNIQUE (session_id);

--
-- Name: settings settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.settings
    ADD CONSTRAINT settings_pkey PRIMARY KEY (id);

--
-- Name: signup_checkout_attempts signup_checkout_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.signup_checkout_attempts
    ADD CONSTRAINT signup_checkout_attempts_pkey PRIMARY KEY (session_id);

--
-- Name: signups signups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.signups
    ADD CONSTRAINT signups_pkey PRIMARY KEY (id);

--
-- Name: skills skills_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.skills
    ADD CONSTRAINT skills_pkey PRIMARY KEY (id);

--
-- Name: staff_invites staff_invites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_invites
    ADD CONSTRAINT staff_invites_pkey PRIMARY KEY (email);

--
-- Name: staff_notes staff_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_notes
    ADD CONSTRAINT staff_notes_pkey PRIMARY KEY (user_id);

--
-- Name: team_news team_news_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_news
    ADD CONSTRAINT team_news_pkey PRIMARY KEY (id);

--
-- Name: tiers tiers_auto_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tiers
    ADD CONSTRAINT tiers_auto_key UNIQUE (auto);

--
-- Name: tiers tiers_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tiers
    ADD CONSTRAINT tiers_name_key UNIQUE (name);

--
-- Name: tiers tiers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tiers
    ADD CONSTRAINT tiers_pkey PRIMARY KEY (id);

--
-- Name: tournament_payments tournament_payments_payment_intent_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tournament_payments
    ADD CONSTRAINT tournament_payments_payment_intent_key UNIQUE (payment_intent);

--
-- Name: tournament_payments tournament_payments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tournament_payments
    ADD CONSTRAINT tournament_payments_pkey PRIMARY KEY (id);

--
-- Name: tournament_players tournament_players_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tournament_players
    ADD CONSTRAINT tournament_players_pkey PRIMARY KEY (tournament_id, user_id);

--
-- Name: tournaments tournaments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tournaments
    ADD CONSTRAINT tournaments_pkey PRIMARY KEY (id);

--
-- Name: treasurer_payout_days treasurer_payout_days_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.treasurer_payout_days
    ADD CONSTRAINT treasurer_payout_days_pkey PRIMARY KEY (day, live);

--
-- Name: venues venues_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.venues
    ADD CONSTRAINT venues_pkey PRIMARY KEY (id);

--
-- Name: video_clips video_clips_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_clips
    ADD CONSTRAINT video_clips_pkey PRIMARY KEY (id);

--
-- Name: account_credits account_credits_pkey; Type: CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.account_credits
    ADD CONSTRAINT account_credits_pkey PRIMARY KEY (id);

--
-- Name: aliases aliases_pkey; Type: CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.aliases
    ADD CONSTRAINT aliases_pkey PRIMARY KEY (key);

--
-- Name: attendances attendances_pkey; Type: CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.attendances
    ADD CONSTRAINT attendances_pkey PRIMARY KEY (id);

--
-- Name: closed_people closed_people_pkey; Type: CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.closed_people
    ADD CONSTRAINT closed_people_pkey PRIMARY KEY (hash);

--
-- Name: customers customers_email_key; Type: CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.customers
    ADD CONSTRAINT customers_email_key UNIQUE (email);

--
-- Name: customers customers_fingerprint_key; Type: CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.customers
    ADD CONSTRAINT customers_fingerprint_key UNIQUE (fingerprint);

--
-- Name: customers customers_pkey; Type: CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.customers
    ADD CONSTRAINT customers_pkey PRIMARY KEY (id);

--
-- Name: dupe_hints dupe_hints_pkey; Type: CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.dupe_hints
    ADD CONSTRAINT dupe_hints_pkey PRIMARY KEY (a, b);

--
-- Name: import_chunks import_chunks_pkey; Type: CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.import_chunks
    ADD CONSTRAINT import_chunks_pkey PRIMARY KEY (run_id, kind, chunk_index);

--
-- Name: import_runs import_runs_pkey; Type: CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.import_runs
    ADD CONSTRAINT import_runs_pkey PRIMARY KEY (id);

--
-- Name: import_worker_config import_worker_config_pkey; Type: CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.import_worker_config
    ADD CONSTRAINT import_worker_config_pkey PRIMARY KEY (singleton);

--
-- Name: imports imports_pkey; Type: CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.imports
    ADD CONSTRAINT imports_pkey PRIMARY KEY (id);

--
-- Name: invoices invoices_pkey; Type: CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.invoices
    ADD CONSTRAINT invoices_pkey PRIMARY KEY (id);

--
-- Name: memberships memberships_pkey; Type: CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.memberships
    ADD CONSTRAINT memberships_pkey PRIMARY KEY (id);

--
-- Name: not_same not_same_pkey; Type: CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.not_same
    ADD CONSTRAINT not_same_pkey PRIMARY KEY (a, b);

--
-- Name: answers answers_pkey; Type: CONSTRAINT; Schema: usawp; Owner: -
--

ALTER TABLE ONLY usawp.answers
    ADD CONSTRAINT answers_pkey PRIMARY KEY (id);

--
-- Name: roster roster_pkey; Type: CONSTRAINT; Schema: usawp; Owner: -
--

ALTER TABLE ONLY usawp.roster
    ADD CONSTRAINT roster_pkey PRIMARY KEY (member_number);

--
-- Name: run_people run_people_pkey; Type: CONSTRAINT; Schema: usawp; Owner: -
--

ALTER TABLE ONLY usawp.run_people
    ADD CONSTRAINT run_people_pkey PRIMARY KEY (run_id, person);

--
-- Name: runs runs_pkey; Type: CONSTRAINT; Schema: usawp; Owner: -
--

ALTER TABLE ONLY usawp.runs
    ADD CONSTRAINT runs_pkey PRIMARY KEY (id);

--
-- Name: account_credit_created_by_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX account_credit_created_by_idx ON public.account_credit USING btree (created_by);

--
-- Name: account_credit_pack_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX account_credit_pack_idx ON public.account_credit USING btree (pack_purchase_id);

--
-- Name: account_credit_payment_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX account_credit_payment_idx ON public.account_credit USING btree (payment_id);

--
-- Name: account_credit_signup_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX account_credit_signup_idx ON public.account_credit USING btree (signup_id);

--
-- Name: account_credit_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX account_credit_user_idx ON public.account_credit USING btree (user_id, created_at);

--
-- Name: activity_log_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX activity_log_at_idx ON public.activity_log USING btree (at DESC);

--
-- Name: activity_log_subject_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX activity_log_subject_idx ON public.activity_log USING btree (subject_user, at DESC);

--
-- Name: activity_log_usawp_record_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX activity_log_usawp_record_idx ON public.activity_log USING btree (((details ->> 'record'::text))) WHERE (action = ANY (ARRAY['usawp_fill'::text, 'usawp_answer'::text, 'usawp_undo'::text]));

--
-- Name: agreement_acceptances_agreement_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agreement_acceptances_agreement_id_idx ON public.agreement_acceptances USING btree (agreement_id);

--
-- Name: agreements_published_by_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agreements_published_by_idx ON public.agreements USING btree (published_by);

--
-- Name: app_errors_kind_auth_first_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX app_errors_kind_auth_first_at_idx ON public.app_errors USING btree (kind, from_auth, first_at);

--
-- Name: app_errors_last_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX app_errors_last_at_idx ON public.app_errors USING btree (last_at);

--
-- Name: booking_checkout_reservations_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX booking_checkout_reservations_user_idx ON public.booking_checkout_reservations USING btree (user_id);

--
-- Name: coach_charge_attempts_actor_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX coach_charge_attempts_actor_idx ON public.coach_charge_attempts USING btree (actor);

--
-- Name: coach_charge_one_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX coach_charge_one_pending ON public.coach_charge_attempts USING btree (signup_id) WHERE (state = 'pending'::text);

--
-- Name: coach_refund_attempts_payment_open_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX coach_refund_attempts_payment_open_idx ON public.coach_refund_attempts USING btree (payment_id) WHERE (status = ANY (ARRAY['reserved'::text, 'pending'::text]));

--
-- Name: credits_created_by_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX credits_created_by_idx ON public.credits USING btree (created_by);

--
-- Name: credits_teamup_customer_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX credits_teamup_customer_idx ON public.credits USING btree (teamup_customer);

--
-- Name: credits_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX credits_user_idx ON public.credits USING btree (user_id);

--
-- Name: discount_code_tries_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX discount_code_tries_user_idx ON public.discount_code_tries USING btree (user_id, tried_at);

--
-- Name: discount_codes_created_by_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX discount_codes_created_by_idx ON public.discount_codes USING btree (created_by);

--
-- Name: discount_codes_updated_by_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX discount_codes_updated_by_idx ON public.discount_codes USING btree (updated_by);

--
-- Name: discount_uses_code_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX discount_uses_code_idx ON public.discount_uses USING btree (code_id);

--
-- Name: discount_uses_plan_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX discount_uses_plan_id_idx ON public.discount_uses USING btree (plan_id);

--
-- Name: discount_uses_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX discount_uses_user_id_idx ON public.discount_uses USING btree (user_id);

--
-- Name: email_outbox_practice_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX email_outbox_practice_id_idx ON public.email_outbox USING btree (practice_id);

--
-- Name: email_outbox_unsent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX email_outbox_unsent ON public.email_outbox USING btree (created_at) WHERE (sent_at IS NULL);

--
-- Name: email_outbox_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX email_outbox_user_id_idx ON public.email_outbox USING btree (user_id);

--
-- Name: invites_invited_by_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invites_invited_by_idx ON public.invites USING btree (invited_by);

--
-- Name: invites_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invites_user_id_idx ON public.invites USING btree (user_id);

--
-- Name: membership_checkout_attempts_attempt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX membership_checkout_attempts_attempt_idx ON public.membership_checkout_attempts USING btree (attempt_id) WHERE (attempt_id IS NOT NULL);

--
-- Name: membership_checkout_attempts_plan_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX membership_checkout_attempts_plan_idx ON public.membership_checkout_attempts USING btree (plan_id);

--
-- Name: membership_checkout_attempts_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX membership_checkout_attempts_user_idx ON public.membership_checkout_attempts USING btree (user_id);

--
-- Name: membership_pauses_created_by_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX membership_pauses_created_by_idx ON public.membership_pauses USING btree (created_by);

--
-- Name: membership_pauses_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX membership_pauses_user_idx ON public.membership_pauses USING btree (user_id, starts_on);

--
-- Name: memberships_discount_code_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX memberships_discount_code_id_idx ON public.memberships USING btree (discount_code_id);

--
-- Name: memberships_granted_by_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX memberships_granted_by_idx ON public.memberships USING btree (granted_by);

--
-- Name: memberships_plan_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX memberships_plan_id_idx ON public.memberships USING btree (plan_id);

--
-- Name: memberships_teamup_customer_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX memberships_teamup_customer_idx ON public.memberships USING btree (teamup_customer);

--
-- Name: pack_purchases_credit_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pack_purchases_credit_idx ON public.pack_purchases USING btree (credit_id);

--
-- Name: pack_purchases_hold_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pack_purchases_hold_idx ON public.pack_purchases USING btree (hold_expires_at) WHERE (status = 'pending'::text);

--
-- Name: pack_purchases_one_paid; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX pack_purchases_one_paid ON public.pack_purchases USING btree (user_id, bootcamp) WHERE (status = 'paid'::text);

--
-- Name: pack_purchases_one_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX pack_purchases_one_pending ON public.pack_purchases USING btree (user_id) WHERE (status = 'pending'::text);

--
-- Name: pack_purchases_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pack_purchases_user_idx ON public.pack_purchases USING btree (user_id);

--
-- Name: payment_failures_plan_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payment_failures_plan_id_idx ON public.payment_failures USING btree (plan_id);

--
-- Name: payment_failures_sub_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payment_failures_sub_idx ON public.payment_failures USING btree (stripe_subscription_id);

--
-- Name: payment_failures_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payment_failures_user_idx ON public.payment_failures USING btree (user_id);

--
-- Name: payments_checkout_session_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payments_checkout_session_idx ON public.payments USING btree (checkout_session_id) WHERE (checkout_session_id IS NOT NULL);

--
-- Name: payments_intent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payments_intent ON public.payments USING btree (payment_intent) WHERE (payment_intent IS NOT NULL);

--
-- Name: payments_receipt_no; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX payments_receipt_no ON public.payments USING btree (receipt_no);

--
-- Name: payments_refund_for; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payments_refund_for ON public.payments USING btree (refund_for) WHERE (refund_for IS NOT NULL);

--
-- Name: payments_signup_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payments_signup_id_idx ON public.payments USING btree (signup_id);

--
-- Name: payments_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payments_user_idx ON public.payments USING btree (user_id, created_at DESC);

--
-- Name: player_skill_notes_author_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX player_skill_notes_author_idx ON public.player_skill_notes USING btree (author_id);

--
-- Name: player_skill_notes_skill_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX player_skill_notes_skill_idx ON public.player_skill_notes USING btree (skill_id);

--
-- Name: player_skill_status_skill_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX player_skill_status_skill_idx ON public.player_skill_status USING btree (skill_id);

--
-- Name: plays_title; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX plays_title ON public.plays USING btree (lower(title)) WHERE (removed_at IS NULL);

--
-- Name: practice_plays_play; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX practice_plays_play ON public.practice_plays USING btree (play_id);

--
-- Name: practices_one_per_slot; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX practices_one_per_slot ON public.practices USING btree (title, starts_at) WHERE ((kind = 'practice'::text) AND (NOT cancelled));

--
-- Name: practices_starts_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX practices_starts_idx ON public.practices USING btree (starts_at);

--
-- Name: practices_updated_by_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX practices_updated_by_idx ON public.practices USING btree (updated_by);

--
-- Name: profiles_discount_code_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX profiles_discount_code_id_idx ON public.profiles USING btree (discount_code_id);

--
-- Name: profiles_tier_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX profiles_tier_id_idx ON public.profiles USING btree (tier_id);

--
-- Name: push_outbox_unsent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX push_outbox_unsent ON public.push_outbox USING btree (id) WHERE ((sent_at IS NULL) AND (attempts < 5));

--
-- Name: push_outbox_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX push_outbox_user_idx ON public.push_outbox USING btree (user_id);

--
-- Name: push_subscriptions_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX push_subscriptions_user_idx ON public.push_subscriptions USING btree (user_id);

--
-- Name: refund_failures_payment_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX refund_failures_payment_idx ON public.refund_failures USING btree (payment_id);

--
-- Name: rejected_pack_checkouts_purchase_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rejected_pack_checkouts_purchase_idx ON public.rejected_pack_checkouts USING btree (purchase_id);

--
-- Name: settings_bookings_paused_by_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX settings_bookings_paused_by_idx ON public.settings USING btree (bookings_paused_by);

--
-- Name: settings_updated_by_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX settings_updated_by_idx ON public.settings USING btree (updated_by);

--
-- Name: signup_checkout_attempts_signup_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX signup_checkout_attempts_signup_idx ON public.signup_checkout_attempts USING btree (signup_id);

--
-- Name: signups_added_by_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX signups_added_by_idx ON public.signups USING btree (added_by);

--
-- Name: signups_checked_in_by_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX signups_checked_in_by_idx ON public.signups USING btree (checked_in_by);

--
-- Name: signups_credit_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX signups_credit_id_idx ON public.signups USING btree (credit_id);

--
-- Name: signups_discount_code_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX signups_discount_code_id_idx ON public.signups USING btree (discount_code_id);

--
-- Name: signups_one_active; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX signups_one_active ON public.signups USING btree (practice_id, user_id) WHERE (status = ANY (ARRAY['pending'::public.signup_status, 'confirmed'::public.signup_status, 'waitlist'::public.signup_status]));

--
-- Name: signups_owed_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX signups_owed_idx ON public.signups USING btree (user_id) WHERE (owed_since IS NOT NULL);

--
-- Name: signups_practice_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX signups_practice_idx ON public.signups USING btree (practice_id, role, status);

--
-- Name: signups_refund_owed_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX signups_refund_owed_idx ON public.signups USING btree (cancelled_at) WHERE ((refund_owed_cents IS NOT NULL) AND (refunded_at IS NULL));

--
-- Name: signups_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX signups_user_idx ON public.signups USING btree (user_id);

--
-- Name: staff_notes_updated_by_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_notes_updated_by_idx ON public.staff_notes USING btree (updated_by);

--
-- Name: team_news_author_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX team_news_author_idx ON public.team_news USING btree (created_by);

--
-- Name: team_news_expires_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX team_news_expires_idx ON public.team_news USING btree (expires_on, created_at DESC);

--
-- Name: tournament_payments_open; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX tournament_payments_open ON public.tournament_payments USING btree (tournament_id, user_id) WHERE (status = 'open'::text);

--
-- Name: tournament_payments_paid; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX tournament_payments_paid ON public.tournament_payments USING btree (tournament_id, user_id) WHERE (status = ANY (ARRAY['paid'::text, 'dropped'::text]));

--
-- Name: tournament_payments_refund_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tournament_payments_refund_idx ON public.tournament_payments USING btree (refund_owed_at) WHERE (status = 'refund'::text);

--
-- Name: tournament_payments_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tournament_payments_user_idx ON public.tournament_payments USING btree (user_id);

--
-- Name: tournament_players_line_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tournament_players_line_idx ON public.tournament_players USING btree (tournament_id, role, status, said_in_at);

--
-- Name: tournament_players_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tournament_players_user_idx ON public.tournament_players USING btree (user_id);

--
-- Name: tournaments_calendar_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tournaments_calendar_idx ON public.tournaments USING btree (ends_on, starts_on);

--
-- Name: video_clips_author_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX video_clips_author_idx ON public.video_clips USING btree (created_by);

--
-- Name: video_clips_target_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX video_clips_target_idx ON public.video_clips USING btree (target_kind, target_id, created_at);

--
-- Name: customers_linked_by_idx; Type: INDEX; Schema: teamup; Owner: -
--

CREATE INDEX customers_linked_by_idx ON teamup.customers USING btree (linked_by);

--
-- Name: customers_linked_idx; Type: INDEX; Schema: teamup; Owner: -
--

CREATE INDEX customers_linked_idx ON teamup.customers USING btree (linked_user) WHERE (linked_user IS NOT NULL);

--
-- Name: imports_imported_by_idx; Type: INDEX; Schema: teamup; Owner: -
--

CREATE INDEX imports_imported_by_idx ON teamup.imports USING btree (imported_by);

--
-- Name: teamup_import_runs_imported_by_idx; Type: INDEX; Schema: teamup; Owner: -
--

CREATE INDEX teamup_import_runs_imported_by_idx ON teamup.import_runs USING btree (imported_by);

--
-- Name: tu_aliases_added_by; Type: INDEX; Schema: teamup; Owner: -
--

CREATE INDEX tu_aliases_added_by ON teamup.aliases USING btree (added_by);

--
-- Name: tu_aliases_customer; Type: INDEX; Schema: teamup; Owner: -
--

CREATE INDEX tu_aliases_customer ON teamup.aliases USING btree (customer);

--
-- Name: tu_attendances_email; Type: INDEX; Schema: teamup; Owner: -
--

CREATE INDEX tu_attendances_email ON teamup.attendances USING btree (email, starts_at);

--
-- Name: tu_attendances_practice; Type: INDEX; Schema: teamup; Owner: -
--

CREATE INDEX tu_attendances_practice ON teamup.attendances USING btree (practice_id, role) WHERE (practice_id IS NOT NULL);

--
-- Name: tu_credits_email; Type: INDEX; Schema: teamup; Owner: -
--

CREATE INDEX tu_credits_email ON teamup.account_credits USING btree (email);

--
-- Name: tu_customers_linked_email; Type: INDEX; Schema: teamup; Owner: -
--

CREATE INDEX tu_customers_linked_email ON teamup.customers USING btree (linked_user, email) WHERE (linked_user IS NOT NULL);

--
-- Name: tu_dupe_hints_b; Type: INDEX; Schema: teamup; Owner: -
--

CREATE INDEX tu_dupe_hints_b ON teamup.dupe_hints USING btree (b);

--
-- Name: tu_invoices_email; Type: INDEX; Schema: teamup; Owner: -
--

CREATE INDEX tu_invoices_email ON teamup.invoices USING btree (email);

--
-- Name: tu_memberships_email; Type: INDEX; Schema: teamup; Owner: -
--

CREATE INDEX tu_memberships_email ON teamup.memberships USING btree (email);

--
-- Name: tu_not_same_b; Type: INDEX; Schema: teamup; Owner: -
--

CREATE INDEX tu_not_same_b ON teamup.not_same USING btree (b);

--
-- Name: tu_not_same_decided_by; Type: INDEX; Schema: teamup; Owner: -
--

CREATE INDEX tu_not_same_decided_by ON teamup.not_same USING btree (decided_by);

--
-- Name: usawp_answers_answered_by_idx; Type: INDEX; Schema: usawp; Owner: -
--

CREATE INDEX usawp_answers_answered_by_idx ON usawp.answers USING btree (answered_by);

--
-- Name: usawp_answers_customer_idx; Type: INDEX; Schema: usawp; Owner: -
--

CREATE INDEX usawp_answers_customer_idx ON usawp.answers USING btree (customer_id);

--
-- Name: usawp_answers_number_idx; Type: INDEX; Schema: usawp; Owner: -
--

CREATE INDEX usawp_answers_number_idx ON usawp.answers USING btree (member_number);

--
-- Name: usawp_answers_profile_idx; Type: INDEX; Schema: usawp; Owner: -
--

CREATE INDEX usawp_answers_profile_idx ON usawp.answers USING btree (profile_id);

--
-- Name: usawp_runs_applied_by_idx; Type: INDEX; Schema: usawp; Owner: -
--

CREATE INDEX usawp_runs_applied_by_idx ON usawp.runs USING btree (applied_by);

--
-- Name: usawp_runs_staged_by_idx; Type: INDEX; Schema: usawp; Owner: -
--

CREATE INDEX usawp_runs_staged_by_idx ON usawp.runs USING btree (staged_by);

--
-- Name: agreements agreements_url_check; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER agreements_url_check BEFORE INSERT OR UPDATE OF url ON public.agreements FOR EACH ROW EXECUTE FUNCTION public.agreement_url_check();

--
-- Name: profiles clear_closed_cohort; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER clear_closed_cohort AFTER UPDATE OF closed_at ON public.profiles FOR EACH ROW WHEN ((new.closed_at IS NOT NULL)) EXECUTE FUNCTION public.clear_closed_cohort();

--
-- Name: profiles clear_closed_legal_name; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER clear_closed_legal_name BEFORE UPDATE OF closed_at ON public.profiles FOR EACH ROW WHEN ((new.closed_at IS NOT NULL)) EXECUTE FUNCTION public.clear_closed_legal_name();

--
-- Name: profiles coach_charge_close_account; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER coach_charge_close_account BEFORE UPDATE OF closed_at ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.coach_charge_close_account();

--
-- Name: email_outbox email_outbox_push; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER email_outbox_push AFTER INSERT ON public.email_outbox FOR EACH ROW WHEN ((new.kind = ANY (ARRAY['promoted'::text, 'owed'::text, 'payment_failed'::text, 'membership_ending'::text, 'membership_code_ending'::text, 'membership_code_ended'::text, 'tournament'::text]))) EXECUTE FUNCTION public.email_to_push();

--
-- Name: pack_purchases pack_purchases_credit_back; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER pack_purchases_credit_back BEFORE UPDATE OF status ON public.pack_purchases FOR EACH ROW WHEN (((old.credit_cents > 0) AND (old.status = 'pending'::text) AND (new.status = 'cancelled'::text))) EXECUTE FUNCTION public.pack_credit_back();

--
-- Name: practices practices_cancel_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER practices_cancel_guard BEFORE UPDATE OF cancelled ON public.practices FOR EACH ROW EXECUTE FUNCTION public.practice_cancel_guard();

--
-- Name: practices practices_caps_raised; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER practices_caps_raised AFTER UPDATE OF field_cap, goalie_cap ON public.practices FOR EACH ROW EXECUTE FUNCTION public.practice_caps_raised();

--
-- Name: practices practices_defaults; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER practices_defaults BEFORE INSERT OR UPDATE ON public.practices FOR EACH ROW EXECUTE FUNCTION public.practice_defaults();

--
-- Name: practices practices_limits; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER practices_limits BEFORE INSERT OR UPDATE OF title, starts_at, kind, cancelled, field_cap, goalie_cap ON public.practices FOR EACH ROW EXECUTE FUNCTION public.practice_limits();

--
-- Name: practices practices_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER practices_no_delete BEFORE DELETE ON public.practices FOR EACH ROW EXECUTE FUNCTION public.practice_no_delete();

--
-- Name: practices practices_push; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER practices_push AFTER UPDATE OF cancelled, starts_at, ends_at, title, address ON public.practices FOR EACH ROW EXECUTE FUNCTION public.practice_to_push();

--
-- Name: practices practices_tiers_feature_switch_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER practices_tiers_feature_switch_insert BEFORE INSERT ON public.practices FOR EACH ROW WHEN ((new.eligibility = 'tiers'::text)) EXECUTE FUNCTION public.refuse_tier_changes_when_off();

--
-- Name: practices practices_tiers_feature_switch_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER practices_tiers_feature_switch_update BEFORE UPDATE OF eligibility ON public.practices FOR EACH ROW WHEN (((new.eligibility = 'tiers'::text) AND (old.eligibility <> 'tiers'::text))) EXECUTE FUNCTION public.refuse_tier_changes_when_off();

--
-- Name: profiles profiles_closed_027; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER profiles_closed_027 BEFORE UPDATE OF closed_at ON public.profiles FOR EACH ROW WHEN (((old.closed_at IS NULL) AND (new.closed_at IS NOT NULL))) EXECUTE FUNCTION public.forget_closed_027();

--
-- Name: profiles profiles_closed_030; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER profiles_closed_030 AFTER UPDATE OF closed_at ON public.profiles FOR EACH ROW WHEN (((old.closed_at IS NULL) AND (new.closed_at IS NOT NULL))) EXECUTE FUNCTION public.forget_closed_030();

--
-- Name: profiles profiles_closed_033; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER profiles_closed_033 AFTER UPDATE OF closed_at ON public.profiles FOR EACH ROW WHEN (((old.closed_at IS NULL) AND (new.closed_at IS NOT NULL))) EXECUTE FUNCTION public.forget_closed_033();

--
-- Name: profiles profiles_closed_booking_checkouts; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER profiles_closed_booking_checkouts BEFORE UPDATE OF closed_at ON public.profiles FOR EACH ROW WHEN (((old.closed_at IS NULL) AND (new.closed_at IS NOT NULL))) EXECUTE FUNCTION public.forget_closed_booking_checkouts();

--
-- Name: profiles profiles_closed_cap_numbers; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER profiles_closed_cap_numbers BEFORE UPDATE OF closed_at ON public.profiles FOR EACH ROW WHEN (((old.closed_at IS NULL) AND (new.closed_at IS NOT NULL))) EXECUTE FUNCTION public.forget_closed_cap_numbers();

--
-- Name: profiles profiles_closed_recurring_checkout; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER profiles_closed_recurring_checkout BEFORE UPDATE OF closed_at ON public.profiles FOR EACH ROW WHEN (((old.closed_at IS NULL) AND (new.closed_at IS NOT NULL))) EXECUTE FUNCTION public.forget_closed_recurring_checkout();

--
-- Name: profiles profiles_closed_skills; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER profiles_closed_skills BEFORE UPDATE OF closed_at ON public.profiles FOR EACH ROW WHEN (((old.closed_at IS NULL) AND (new.closed_at IS NOT NULL))) EXECUTE FUNCTION public.forget_closed_skills();

--
-- Name: profiles profiles_closed_tournaments; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER profiles_closed_tournaments AFTER UPDATE OF closed_at ON public.profiles FOR EACH ROW WHEN (((old.closed_at IS NULL) AND (new.closed_at IS NOT NULL))) EXECUTE FUNCTION public.forget_closed_tournament_answers();

--
-- Name: profiles profiles_coc_accept; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER profiles_coc_accept AFTER UPDATE OF code_of_conduct_at ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.profile_coc_accept();

--
-- Name: profiles profiles_delete_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER profiles_delete_guard BEFORE DELETE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.profile_delete_guard();

--
-- Name: profiles reset_closed_member_status; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reset_closed_member_status BEFORE UPDATE OF closed_at ON public.profiles FOR EACH ROW WHEN ((new.closed_at IS NOT NULL)) EXECUTE FUNCTION public.reset_closed_member_status();

--
-- Name: practices reset_practice_teams; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reset_practice_teams AFTER UPDATE ON public.practices FOR EACH ROW WHEN ((old.team_colors IS DISTINCT FROM new.team_colors)) EXECUTE FUNCTION public.reset_practice_teams();

--
-- Name: settings settings_guard_bookings_pause; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER settings_guard_bookings_pause BEFORE UPDATE ON public.settings FOR EACH ROW EXECUTE FUNCTION public.guard_bookings_pause();

--
-- Name: settings settings_guard_features; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER settings_guard_features BEFORE UPDATE ON public.settings FOR EACH ROW WHEN ((new.features IS DISTINCT FROM old.features)) EXECUTE FUNCTION public.guard_features();

--
-- Name: settings settings_stamp; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER settings_stamp BEFORE UPDATE ON public.settings FOR EACH ROW EXECUTE FUNCTION public.stamp_change();

--
-- Name: signups signup_adults_only; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER signup_adults_only BEFORE INSERT ON public.signups FOR EACH ROW WHEN ((NOT new.from_teamup)) EXECUTE FUNCTION public.signup_adults_only();

--
-- Name: signups signups_credit_back; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER signups_credit_back BEFORE UPDATE OF status ON public.signups FOR EACH ROW WHEN (((old.credit_cents > 0) AND (new.status = 'cancelled'::public.signup_status) AND (old.status = ANY (ARRAY['pending'::public.signup_status, 'confirmed'::public.signup_status])))) EXECUTE FUNCTION public.signup_credit_back();

--
-- Name: signups signups_discount_code; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER signups_discount_code BEFORE INSERT OR UPDATE OF status, amount_cents ON public.signups FOR EACH ROW EXECUTE FUNCTION public.signup_discount_code();

--
-- Name: signups signups_goalie_no_team; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER signups_goalie_no_team BEFORE INSERT OR UPDATE OF role, team, status ON public.signups FOR EACH ROW EXECUTE FUNCTION public.signups_goalie_no_team();

--
-- Name: signups signups_guard_pack_credit; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER signups_guard_pack_credit BEFORE INSERT OR UPDATE OF credit_id, status ON public.signups FOR EACH ROW EXECUTE FUNCTION public.guard_pack_credit();

--
-- Name: signups signups_owed_settled; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER signups_owed_settled AFTER UPDATE ON public.signups FOR EACH ROW WHEN (((old.status = 'confirmed'::public.signup_status) AND (old.owed_since IS NOT NULL) AND (old.paid_via IS NULL) AND (NOT ((new.status = 'confirmed'::public.signup_status) AND (new.owed_since IS NOT NULL) AND (new.paid_via IS NULL))))) EXECUTE FUNCTION public.after_owed_settled();

--
-- Name: signups signups_refund_owed; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER signups_refund_owed BEFORE UPDATE OF status ON public.signups FOR EACH ROW EXECUTE FUNCTION public.signup_refund_owed();

--
-- Name: tiers tiers_feature_switch; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tiers_feature_switch BEFORE INSERT OR DELETE OR UPDATE ON public.tiers FOR EACH ROW EXECUTE FUNCTION public.refuse_tier_changes_when_off();

--
-- Name: tournament_players tournament_players_money; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tournament_players_money AFTER INSERT OR UPDATE ON public.tournament_players FOR EACH ROW EXECUTE FUNCTION public.settle_tournament_spot();

--
-- Name: tournament_players tournament_players_spot_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tournament_players_spot_at BEFORE INSERT OR UPDATE ON public.tournament_players FOR EACH ROW EXECUTE FUNCTION public.stamp_tournament_spot();

--
-- Name: profiles usawp_clear_status; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER usawp_clear_status BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION usawp.clear_status();

--
-- Name: agreements zz_activity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER zz_activity AFTER INSERT OR DELETE OR UPDATE ON public.agreements FOR EACH ROW EXECUTE FUNCTION public.activity_trigger();

--
-- Name: credits zz_activity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER zz_activity AFTER INSERT OR DELETE OR UPDATE ON public.credits FOR EACH ROW EXECUTE FUNCTION public.activity_trigger();

--
-- Name: discount_codes zz_activity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER zz_activity AFTER INSERT OR DELETE OR UPDATE ON public.discount_codes FOR EACH ROW EXECUTE FUNCTION public.activity_trigger();

--
-- Name: invites zz_activity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER zz_activity AFTER INSERT OR DELETE OR UPDATE ON public.invites FOR EACH ROW EXECUTE FUNCTION public.activity_trigger();

--
-- Name: memberships zz_activity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER zz_activity AFTER INSERT OR DELETE OR UPDATE ON public.memberships FOR EACH ROW EXECUTE FUNCTION public.activity_trigger();

--
-- Name: plans zz_activity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER zz_activity AFTER INSERT OR DELETE OR UPDATE ON public.plans FOR EACH ROW EXECUTE FUNCTION public.activity_trigger();

--
-- Name: practices zz_activity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER zz_activity AFTER INSERT OR DELETE OR UPDATE ON public.practices FOR EACH ROW EXECUTE FUNCTION public.activity_trigger();

--
-- Name: profiles zz_activity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER zz_activity AFTER INSERT OR DELETE OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.activity_trigger();

--
-- Name: settings zz_activity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER zz_activity AFTER INSERT OR DELETE OR UPDATE ON public.settings FOR EACH ROW EXECUTE FUNCTION public.activity_trigger();

--
-- Name: signups zz_activity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER zz_activity AFTER INSERT OR DELETE OR UPDATE ON public.signups FOR EACH ROW EXECUTE FUNCTION public.activity_trigger();

--
-- Name: tiers zz_activity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER zz_activity AFTER INSERT OR DELETE OR UPDATE ON public.tiers FOR EACH ROW EXECUTE FUNCTION public.activity_trigger();

--
-- Name: venues zz_activity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER zz_activity AFTER INSERT OR DELETE OR UPDATE ON public.venues FOR EACH ROW EXECUTE FUNCTION public.activity_trigger();

--
-- Name: profiles zz_adults_only; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER zz_adults_only BEFORE UPDATE ON public.profiles FOR EACH ROW WHEN ((new.birthday IS DISTINCT FROM old.birthday)) EXECUTE FUNCTION public.profile_adults_only();

--
-- Name: customers aa_forget_aliases; Type: TRIGGER; Schema: teamup; Owner: -
--

CREATE TRIGGER aa_forget_aliases BEFORE DELETE ON teamup.customers FOR EACH ROW EXECUTE FUNCTION teamup.forget_aliases();

--
-- Name: account_credits closed_skip; Type: TRIGGER; Schema: teamup; Owner: -
--

CREATE TRIGGER closed_skip BEFORE INSERT ON teamup.account_credits FOR EACH ROW EXECUTE FUNCTION teamup.skip_closed();

--
-- Name: attendances closed_skip; Type: TRIGGER; Schema: teamup; Owner: -
--

CREATE TRIGGER closed_skip BEFORE INSERT ON teamup.attendances FOR EACH ROW EXECUTE FUNCTION teamup.skip_closed();

--
-- Name: customers closed_skip; Type: TRIGGER; Schema: teamup; Owner: -
--

CREATE TRIGGER closed_skip BEFORE INSERT ON teamup.customers FOR EACH ROW EXECUTE FUNCTION teamup.skip_closed();

--
-- Name: invoices closed_skip; Type: TRIGGER; Schema: teamup; Owner: -
--

CREATE TRIGGER closed_skip BEFORE INSERT ON teamup.invoices FOR EACH ROW EXECUTE FUNCTION teamup.skip_closed();

--
-- Name: memberships closed_skip; Type: TRIGGER; Schema: teamup; Owner: -
--

CREATE TRIGGER closed_skip BEFORE INSERT ON teamup.memberships FOR EACH ROW EXECUTE FUNCTION teamup.skip_closed();

--
-- Name: customers zz_activity; Type: TRIGGER; Schema: teamup; Owner: -
--

CREATE TRIGGER zz_activity AFTER INSERT OR DELETE OR UPDATE ON teamup.customers FOR EACH ROW EXECUTE FUNCTION public.activity_trigger();

--
-- Name: imports zz_activity; Type: TRIGGER; Schema: teamup; Owner: -
--

CREATE TRIGGER zz_activity AFTER INSERT OR DELETE OR UPDATE ON teamup.imports FOR EACH ROW EXECUTE FUNCTION public.activity_trigger();

--
-- Name: account_credit account_credit_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_credit
    ADD CONSTRAINT account_credit_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: account_credit account_credit_pack_purchase_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_credit
    ADD CONSTRAINT account_credit_pack_purchase_fkey FOREIGN KEY (pack_purchase_id) REFERENCES public.pack_purchases(id) ON DELETE SET NULL;

--
-- Name: account_credit account_credit_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_credit
    ADD CONSTRAINT account_credit_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.payments(id) ON DELETE SET NULL;

--
-- Name: account_credit account_credit_signup_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_credit
    ADD CONSTRAINT account_credit_signup_id_fkey FOREIGN KEY (signup_id) REFERENCES public.signups(id) ON DELETE SET NULL;

--
-- Name: account_credit account_credit_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_credit
    ADD CONSTRAINT account_credit_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: agreement_acceptances agreement_acceptances_agreement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreement_acceptances
    ADD CONSTRAINT agreement_acceptances_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.agreements(id) ON DELETE CASCADE;

--
-- Name: agreement_acceptances agreement_acceptances_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreement_acceptances
    ADD CONSTRAINT agreement_acceptances_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;

--
-- Name: agreements agreements_published_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreements
    ADD CONSTRAINT agreements_published_by_fkey FOREIGN KEY (published_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: booking_checkout_reservations booking_checkout_reservations_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_checkout_reservations
    ADD CONSTRAINT booking_checkout_reservations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: checkin_codes checkin_codes_practice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checkin_codes
    ADD CONSTRAINT checkin_codes_practice_id_fkey FOREIGN KEY (practice_id) REFERENCES public.practices(id) ON DELETE CASCADE;

--
-- Name: club_alerts club_alerts_practice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.club_alerts
    ADD CONSTRAINT club_alerts_practice_id_fkey FOREIGN KEY (practice_id) REFERENCES public.practices(id) ON DELETE CASCADE;

--
-- Name: coach_charge_attempts coach_charge_attempts_actor_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.coach_charge_attempts
    ADD CONSTRAINT coach_charge_attempts_actor_fkey FOREIGN KEY (actor) REFERENCES public.profiles(id);

--
-- Name: coach_charge_attempts coach_charge_attempts_signup_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.coach_charge_attempts
    ADD CONSTRAINT coach_charge_attempts_signup_id_fkey FOREIGN KEY (signup_id) REFERENCES public.signups(id);

--
-- Name: coach_refund_attempts coach_refund_attempts_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.coach_refund_attempts
    ADD CONSTRAINT coach_refund_attempts_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.profiles(id);

--
-- Name: coach_refund_attempts coach_refund_attempts_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.coach_refund_attempts
    ADD CONSTRAINT coach_refund_attempts_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.payments(id) ON DELETE CASCADE;

--
-- Name: credits credits_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credits
    ADD CONSTRAINT credits_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: credits credits_teamup_customer_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credits
    ADD CONSTRAINT credits_teamup_customer_fkey FOREIGN KEY (teamup_customer) REFERENCES teamup.customers(id) ON DELETE SET NULL;

--
-- Name: credits credits_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credits
    ADD CONSTRAINT credits_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: discount_code_tries discount_code_tries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_code_tries
    ADD CONSTRAINT discount_code_tries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: discount_codes discount_codes_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_codes
    ADD CONSTRAINT discount_codes_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: discount_codes discount_codes_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_codes
    ADD CONSTRAINT discount_codes_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: discount_uses discount_uses_code_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_uses
    ADD CONSTRAINT discount_uses_code_id_fkey FOREIGN KEY (code_id) REFERENCES public.discount_codes(id) ON DELETE CASCADE;

--
-- Name: discount_uses discount_uses_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_uses
    ADD CONSTRAINT discount_uses_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.plans(id) ON DELETE SET NULL;

--
-- Name: discount_uses discount_uses_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_uses
    ADD CONSTRAINT discount_uses_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: email_outbox email_outbox_practice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_outbox
    ADD CONSTRAINT email_outbox_practice_id_fkey FOREIGN KEY (practice_id) REFERENCES public.practices(id) ON DELETE SET NULL;

--
-- Name: email_outbox email_outbox_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_outbox
    ADD CONSTRAINT email_outbox_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: invites invites_invited_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invites
    ADD CONSTRAINT invites_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: invites invites_practice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invites
    ADD CONSTRAINT invites_practice_id_fkey FOREIGN KEY (practice_id) REFERENCES public.practices(id) ON DELETE CASCADE;

--
-- Name: invites invites_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invites
    ADD CONSTRAINT invites_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: membership_checkout_attempts membership_checkout_attempts_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.membership_checkout_attempts
    ADD CONSTRAINT membership_checkout_attempts_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.plans(id) ON DELETE SET NULL;

--
-- Name: membership_checkout_attempts membership_checkout_attempts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.membership_checkout_attempts
    ADD CONSTRAINT membership_checkout_attempts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: membership_pauses membership_pauses_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.membership_pauses
    ADD CONSTRAINT membership_pauses_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: membership_pauses membership_pauses_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.membership_pauses
    ADD CONSTRAINT membership_pauses_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: memberships memberships_discount_code_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_discount_code_id_fkey FOREIGN KEY (discount_code_id) REFERENCES public.discount_codes(id) ON DELETE SET NULL;

--
-- Name: memberships memberships_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: memberships memberships_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.plans(id);

--
-- Name: memberships memberships_teamup_customer_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_teamup_customer_fkey FOREIGN KEY (teamup_customer) REFERENCES teamup.customers(id) ON DELETE SET NULL;

--
-- Name: memberships memberships_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: pack_purchases pack_purchases_credit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pack_purchases
    ADD CONSTRAINT pack_purchases_credit_id_fkey FOREIGN KEY (credit_id) REFERENCES public.credits(id) ON DELETE SET NULL;

--
-- Name: pack_purchases pack_purchases_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pack_purchases
    ADD CONSTRAINT pack_purchases_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: payment_failures payment_failures_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_failures
    ADD CONSTRAINT payment_failures_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.plans(id) ON DELETE SET NULL;

--
-- Name: payment_failures payment_failures_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_failures
    ADD CONSTRAINT payment_failures_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: payments payments_signup_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_signup_id_fkey FOREIGN KEY (signup_id) REFERENCES public.signups(id) ON DELETE SET NULL;

--
-- Name: payments payments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;

--
-- Name: player_cohorts player_cohorts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_cohorts
    ADD CONSTRAINT player_cohorts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: player_skill_notes player_skill_notes_author_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_skill_notes
    ADD CONSTRAINT player_skill_notes_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: player_skill_notes player_skill_notes_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_skill_notes
    ADD CONSTRAINT player_skill_notes_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: player_skill_notes player_skill_notes_skill_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_skill_notes
    ADD CONSTRAINT player_skill_notes_skill_id_fkey FOREIGN KEY (skill_id) REFERENCES public.skills(id) ON DELETE CASCADE;

--
-- Name: player_skill_status player_skill_status_skill_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_skill_status
    ADD CONSTRAINT player_skill_status_skill_id_fkey FOREIGN KEY (skill_id) REFERENCES public.skills(id) ON DELETE CASCADE;

--
-- Name: player_skill_status player_skill_status_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_skill_status
    ADD CONSTRAINT player_skill_status_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: practice_plays practice_plays_play_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_plays
    ADD CONSTRAINT practice_plays_play_id_fkey FOREIGN KEY (play_id) REFERENCES public.plays(id) ON DELETE CASCADE;

--
-- Name: practice_plays practice_plays_practice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practice_plays
    ADD CONSTRAINT practice_plays_practice_id_fkey FOREIGN KEY (practice_id) REFERENCES public.practices(id) ON DELETE CASCADE;

--
-- Name: practices practices_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.practices
    ADD CONSTRAINT practices_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: profiles profiles_discount_code_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_discount_code_id_fkey FOREIGN KEY (discount_code_id) REFERENCES public.discount_codes(id) ON DELETE SET NULL;

--
-- Name: profiles profiles_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: profiles profiles_tier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_tier_id_fkey FOREIGN KEY (tier_id) REFERENCES public.tiers(id) ON DELETE SET NULL;

--
-- Name: push_outbox push_outbox_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_outbox
    ADD CONSTRAINT push_outbox_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: push_subscriptions push_subscriptions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: recurring_checkouts recurring_checkouts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recurring_checkouts
    ADD CONSTRAINT recurring_checkouts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: refund_failures refund_failures_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refund_failures
    ADD CONSTRAINT refund_failures_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.payments(id) ON DELETE SET NULL;

--
-- Name: rejected_pack_checkouts rejected_pack_checkouts_purchase_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rejected_pack_checkouts
    ADD CONSTRAINT rejected_pack_checkouts_purchase_id_fkey FOREIGN KEY (purchase_id) REFERENCES public.pack_purchases(id) ON DELETE CASCADE;

--
-- Name: settings settings_bookings_paused_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.settings
    ADD CONSTRAINT settings_bookings_paused_by_fkey FOREIGN KEY (bookings_paused_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: settings settings_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.settings
    ADD CONSTRAINT settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: signup_checkout_attempts signup_checkout_attempts_signup_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.signup_checkout_attempts
    ADD CONSTRAINT signup_checkout_attempts_signup_id_fkey FOREIGN KEY (signup_id) REFERENCES public.signups(id) ON DELETE CASCADE;

--
-- Name: signups signups_added_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.signups
    ADD CONSTRAINT signups_added_by_fkey FOREIGN KEY (added_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: signups signups_checked_in_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.signups
    ADD CONSTRAINT signups_checked_in_by_fkey FOREIGN KEY (checked_in_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: signups signups_credit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.signups
    ADD CONSTRAINT signups_credit_id_fkey FOREIGN KEY (credit_id) REFERENCES public.credits(id) ON DELETE SET NULL;

--
-- Name: signups signups_discount_code_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.signups
    ADD CONSTRAINT signups_discount_code_id_fkey FOREIGN KEY (discount_code_id) REFERENCES public.discount_codes(id) ON DELETE SET NULL;

--
-- Name: signups signups_practice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.signups
    ADD CONSTRAINT signups_practice_id_fkey FOREIGN KEY (practice_id) REFERENCES public.practices(id) ON DELETE CASCADE;

--
-- Name: signups signups_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.signups
    ADD CONSTRAINT signups_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: staff_notes staff_notes_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_notes
    ADD CONSTRAINT staff_notes_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: staff_notes staff_notes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_notes
    ADD CONSTRAINT staff_notes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: team_news team_news_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_news
    ADD CONSTRAINT team_news_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: tournament_payments tournament_payments_tournament_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tournament_payments
    ADD CONSTRAINT tournament_payments_tournament_id_fkey FOREIGN KEY (tournament_id) REFERENCES public.tournaments(id);

--
-- Name: tournament_payments tournament_payments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tournament_payments
    ADD CONSTRAINT tournament_payments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: tournament_players tournament_players_tournament_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tournament_players
    ADD CONSTRAINT tournament_players_tournament_id_fkey FOREIGN KEY (tournament_id) REFERENCES public.tournaments(id) ON DELETE CASCADE;

--
-- Name: tournament_players tournament_players_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tournament_players
    ADD CONSTRAINT tournament_players_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: tournaments tournaments_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tournaments
    ADD CONSTRAINT tournaments_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: video_clips video_clips_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_clips
    ADD CONSTRAINT video_clips_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: aliases aliases_added_by_fkey; Type: FK CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.aliases
    ADD CONSTRAINT aliases_added_by_fkey FOREIGN KEY (added_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: aliases aliases_customer_fkey; Type: FK CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.aliases
    ADD CONSTRAINT aliases_customer_fkey FOREIGN KEY (customer) REFERENCES teamup.customers(id) ON DELETE CASCADE;

--
-- Name: attendances attendances_practice_id_fkey; Type: FK CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.attendances
    ADD CONSTRAINT attendances_practice_id_fkey FOREIGN KEY (practice_id) REFERENCES public.practices(id) ON DELETE SET NULL;

--
-- Name: customers customers_linked_by_fkey; Type: FK CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.customers
    ADD CONSTRAINT customers_linked_by_fkey FOREIGN KEY (linked_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: customers customers_linked_user_fkey; Type: FK CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.customers
    ADD CONSTRAINT customers_linked_user_fkey FOREIGN KEY (linked_user) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: dupe_hints dupe_hints_a_fkey; Type: FK CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.dupe_hints
    ADD CONSTRAINT dupe_hints_a_fkey FOREIGN KEY (a) REFERENCES teamup.customers(id) ON DELETE CASCADE;

--
-- Name: dupe_hints dupe_hints_b_fkey; Type: FK CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.dupe_hints
    ADD CONSTRAINT dupe_hints_b_fkey FOREIGN KEY (b) REFERENCES teamup.customers(id) ON DELETE CASCADE;

--
-- Name: import_chunks import_chunks_run_id_fkey; Type: FK CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.import_chunks
    ADD CONSTRAINT import_chunks_run_id_fkey FOREIGN KEY (run_id) REFERENCES teamup.import_runs(id) ON DELETE CASCADE;

--
-- Name: import_runs import_runs_imported_by_fkey; Type: FK CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.import_runs
    ADD CONSTRAINT import_runs_imported_by_fkey FOREIGN KEY (imported_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: imports imports_imported_by_fkey; Type: FK CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.imports
    ADD CONSTRAINT imports_imported_by_fkey FOREIGN KEY (imported_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: not_same not_same_a_fkey; Type: FK CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.not_same
    ADD CONSTRAINT not_same_a_fkey FOREIGN KEY (a) REFERENCES teamup.customers(id) ON DELETE CASCADE;

--
-- Name: not_same not_same_b_fkey; Type: FK CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.not_same
    ADD CONSTRAINT not_same_b_fkey FOREIGN KEY (b) REFERENCES teamup.customers(id) ON DELETE CASCADE;

--
-- Name: not_same not_same_decided_by_fkey; Type: FK CONSTRAINT; Schema: teamup; Owner: -
--

ALTER TABLE ONLY teamup.not_same
    ADD CONSTRAINT not_same_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: answers answers_answered_by_fkey; Type: FK CONSTRAINT; Schema: usawp; Owner: -
--

ALTER TABLE ONLY usawp.answers
    ADD CONSTRAINT answers_answered_by_fkey FOREIGN KEY (answered_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: answers answers_customer_id_fkey; Type: FK CONSTRAINT; Schema: usawp; Owner: -
--

ALTER TABLE ONLY usawp.answers
    ADD CONSTRAINT answers_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES teamup.customers(id) ON DELETE CASCADE;

--
-- Name: answers answers_profile_id_fkey; Type: FK CONSTRAINT; Schema: usawp; Owner: -
--

ALTER TABLE ONLY usawp.answers
    ADD CONSTRAINT answers_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: run_people run_people_run_id_fkey; Type: FK CONSTRAINT; Schema: usawp; Owner: -
--

ALTER TABLE ONLY usawp.run_people
    ADD CONSTRAINT run_people_run_id_fkey FOREIGN KEY (run_id) REFERENCES usawp.runs(id) ON DELETE CASCADE;

--
-- Name: runs runs_applied_by_fkey; Type: FK CONSTRAINT; Schema: usawp; Owner: -
--

ALTER TABLE ONLY usawp.runs
    ADD CONSTRAINT runs_applied_by_fkey FOREIGN KEY (applied_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: runs runs_staged_by_fkey; Type: FK CONSTRAINT; Schema: usawp; Owner: -
--

ALTER TABLE ONLY usawp.runs
    ADD CONSTRAINT runs_staged_by_fkey FOREIGN KEY (staged_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: agreement_acceptances acceptances_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY acceptances_read ON public.agreement_acceptances FOR SELECT TO authenticated USING (((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.is_coach() AS is_coach)));

--
-- Name: account_credit; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.account_credit ENABLE ROW LEVEL SECURITY;

--
-- Name: account_credit account_credit_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY account_credit_read ON public.account_credit FOR SELECT TO authenticated USING (((( SELECT auth.uid() AS uid) = user_id) OR ( SELECT public.is_admin() AS is_admin)));

--
-- Name: activity_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.activity_log ENABLE ROW LEVEL SECURITY;

--
-- Name: agreement_acceptances; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.agreement_acceptances ENABLE ROW LEVEL SECURITY;

--
-- Name: agreements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.agreements ENABLE ROW LEVEL SECURITY;

--
-- Name: agreements agreements_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY agreements_read ON public.agreements FOR SELECT TO authenticated USING (true);

--
-- Name: app_errors; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.app_errors ENABLE ROW LEVEL SECURITY;

--
-- Name: app_health; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.app_health ENABLE ROW LEVEL SECURITY;

--
-- Name: booking_checkout_reservations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.booking_checkout_reservations ENABLE ROW LEVEL SECURITY;

--
-- Name: checkin_codes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.checkin_codes ENABLE ROW LEVEL SECURITY;

--
-- Name: checkout_refund_states; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.checkout_refund_states ENABLE ROW LEVEL SECURITY;

--
-- Name: club_alerts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.club_alerts ENABLE ROW LEVEL SECURITY;

--
-- Name: club_alerts club_alerts_active; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY club_alerts_active ON public.club_alerts FOR SELECT TO anon, authenticated USING ((pin_until > now()));

--
-- Name: coach_charge_attempts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.coach_charge_attempts ENABLE ROW LEVEL SECURITY;

--
-- Name: coach_refund_attempts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.coach_refund_attempts ENABLE ROW LEVEL SECURITY;

--
-- Name: player_cohorts cohort_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY cohort_admin ON public.player_cohorts TO authenticated USING (( SELECT public.is_admin() AS is_admin)) WITH CHECK ((( SELECT public.is_admin() AS is_admin) AND (EXISTS ( SELECT 1
   FROM public.profiles pf
  WHERE ((pf.id = player_cohorts.user_id) AND (pf.closed_at IS NULL))))));

--
-- Name: credits; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.credits ENABLE ROW LEVEL SECURITY;

--
-- Name: credits credits_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY credits_read ON public.credits FOR SELECT TO authenticated USING (((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.is_coach() AS is_coach)));

--
-- Name: discount_code_tries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.discount_code_tries ENABLE ROW LEVEL SECURITY;

--
-- Name: discount_codes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.discount_codes ENABLE ROW LEVEL SECURITY;

--
-- Name: discount_uses; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.discount_uses ENABLE ROW LEVEL SECURITY;

--
-- Name: email_outbox; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.email_outbox ENABLE ROW LEVEL SECURITY;

--
-- Name: email_outbox email_outbox_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY email_outbox_read ON public.email_outbox FOR SELECT TO authenticated USING (public.is_coach());

--
-- Name: invites; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.invites ENABLE ROW LEVEL SECURITY;

--
-- Name: invites invites_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invites_delete ON public.invites FOR DELETE TO authenticated USING (public.is_coach());

--
-- Name: invites invites_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invites_read ON public.invites FOR SELECT TO authenticated USING (((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.is_coach() AS is_coach)));

--
-- Name: membership_checkout_attempts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.membership_checkout_attempts ENABLE ROW LEVEL SECURITY;

--
-- Name: membership_pauses; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.membership_pauses ENABLE ROW LEVEL SECURITY;

--
-- Name: memberships; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;

--
-- Name: memberships memberships_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY memberships_read ON public.memberships FOR SELECT TO authenticated USING (((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.is_coach() AS is_coach)));

--
-- Name: money_check_reviewed; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.money_check_reviewed ENABLE ROW LEVEL SECURITY;

--
-- Name: money_checks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.money_checks ENABLE ROW LEVEL SECURITY;

--
-- Name: pack_purchases; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pack_purchases ENABLE ROW LEVEL SECURITY;

--
-- Name: payment_failures; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.payment_failures ENABLE ROW LEVEL SECURITY;

--
-- Name: payments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

--
-- Name: payments payments_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY payments_read ON public.payments FOR SELECT TO authenticated USING (((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.is_coach() AS is_coach)));

--
-- Name: plans; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.plans ENABLE ROW LEVEL SECURITY;

--
-- Name: plans plans_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY plans_delete ON public.plans FOR DELETE TO authenticated USING (( SELECT public.is_coach() AS is_coach));

--
-- Name: plans plans_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY plans_insert ON public.plans FOR INSERT TO authenticated WITH CHECK (( SELECT public.is_coach() AS is_coach));

--
-- Name: plans plans_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY plans_read ON public.plans FOR SELECT TO authenticated USING (((active AND (billing <> 'coach'::text)) OR ( SELECT public.is_coach() AS is_coach)));

--
-- Name: plans plans_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY plans_update ON public.plans FOR UPDATE TO authenticated USING (( SELECT public.is_coach() AS is_coach)) WITH CHECK (( SELECT public.is_coach() AS is_coach));

--
-- Name: player_cohorts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.player_cohorts ENABLE ROW LEVEL SECURITY;

--
-- Name: player_skill_notes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.player_skill_notes ENABLE ROW LEVEL SECURITY;

--
-- Name: player_skill_status; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.player_skill_status ENABLE ROW LEVEL SECURITY;

--
-- Name: plays; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.plays ENABLE ROW LEVEL SECURITY;

--
-- Name: practice_plays; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.practice_plays ENABLE ROW LEVEL SECURITY;

--
-- Name: practices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.practices ENABLE ROW LEVEL SECURITY;

--
-- Name: practices practices_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY practices_delete ON public.practices FOR DELETE TO authenticated USING (( SELECT public.is_coach() AS is_coach));

--
-- Name: practices practices_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY practices_insert ON public.practices FOR INSERT TO authenticated WITH CHECK (( SELECT public.is_coach() AS is_coach));

--
-- Name: practices practices_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY practices_read ON public.practices FOR SELECT TO authenticated USING (true);

--
-- Name: practices practices_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY practices_update ON public.practices FOR UPDATE TO authenticated USING (( SELECT public.is_coach() AS is_coach)) WITH CHECK (( SELECT public.is_coach() AS is_coach));

--
-- Name: profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: profiles profiles_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_read ON public.profiles FOR SELECT TO authenticated USING (((id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.is_coach() AS is_coach)));

--
-- Name: profiles profiles_update_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_update_own ON public.profiles FOR UPDATE TO authenticated USING ((id = ( SELECT auth.uid() AS uid))) WITH CHECK ((id = ( SELECT auth.uid() AS uid)));

--
-- Name: push_outbox; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.push_outbox ENABLE ROW LEVEL SECURITY;

--
-- Name: push_subscriptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

--
-- Name: recurring_checkouts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.recurring_checkouts ENABLE ROW LEVEL SECURITY;

--
-- Name: refund_failures; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.refund_failures ENABLE ROW LEVEL SECURITY;

--
-- Name: rejected_pack_checkouts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.rejected_pack_checkouts ENABLE ROW LEVEL SECURITY;

--
-- Name: settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;

--
-- Name: settings settings_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY settings_read ON public.settings FOR SELECT TO authenticated USING (true);

--
-- Name: settings settings_write; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY settings_write ON public.settings FOR UPDATE TO authenticated USING (public.is_coach()) WITH CHECK (public.is_coach());

--
-- Name: signup_checkout_attempts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.signup_checkout_attempts ENABLE ROW LEVEL SECURITY;

--
-- Name: signups; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.signups ENABLE ROW LEVEL SECURITY;

--
-- Name: signups signups_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY signups_read ON public.signups FOR SELECT TO authenticated USING (((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.is_coach() AS is_coach)));

--
-- Name: skills; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.skills ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_invites; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_invites ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_notes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_notes ENABLE ROW LEVEL SECURITY;

--
-- Name: team_news; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.team_news ENABLE ROW LEVEL SECURITY;

--
-- Name: tiers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tiers ENABLE ROW LEVEL SECURITY;

--
-- Name: tiers tiers_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tiers_delete ON public.tiers FOR DELETE TO authenticated USING (( SELECT public.is_coach() AS is_coach));

--
-- Name: tiers tiers_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tiers_insert ON public.tiers FOR INSERT TO authenticated WITH CHECK (( SELECT public.is_coach() AS is_coach));

--
-- Name: tiers tiers_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tiers_read ON public.tiers FOR SELECT TO authenticated USING (true);

--
-- Name: tiers tiers_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tiers_update ON public.tiers FOR UPDATE TO authenticated USING (( SELECT public.is_coach() AS is_coach)) WITH CHECK (( SELECT public.is_coach() AS is_coach));

--
-- Name: tournament_payments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tournament_payments ENABLE ROW LEVEL SECURITY;

--
-- Name: tournament_players; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tournament_players ENABLE ROW LEVEL SECURITY;

--
-- Name: tournaments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tournaments ENABLE ROW LEVEL SECURITY;

--
-- Name: treasurer_payout_days; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.treasurer_payout_days ENABLE ROW LEVEL SECURITY;

--
-- Name: venues; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.venues ENABLE ROW LEVEL SECURITY;

--
-- Name: venues venues_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY venues_delete ON public.venues FOR DELETE TO authenticated USING (( SELECT public.is_coach() AS is_coach));

--
-- Name: venues venues_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY venues_insert ON public.venues FOR INSERT TO authenticated WITH CHECK (( SELECT public.is_coach() AS is_coach));

--
-- Name: venues venues_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY venues_read ON public.venues FOR SELECT TO authenticated USING (true);

--
-- Name: venues venues_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY venues_update ON public.venues FOR UPDATE TO authenticated USING (( SELECT public.is_coach() AS is_coach)) WITH CHECK (( SELECT public.is_coach() AS is_coach));

--
-- Name: video_clips; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.video_clips ENABLE ROW LEVEL SECURITY;

--
-- Name: aliases; Type: ROW SECURITY; Schema: teamup; Owner: -
--

ALTER TABLE teamup.aliases ENABLE ROW LEVEL SECURITY;

--
-- Name: closed_people; Type: ROW SECURITY; Schema: teamup; Owner: -
--

ALTER TABLE teamup.closed_people ENABLE ROW LEVEL SECURITY;

--
-- Name: dupe_hints; Type: ROW SECURITY; Schema: teamup; Owner: -
--

ALTER TABLE teamup.dupe_hints ENABLE ROW LEVEL SECURITY;

--
-- Name: not_same; Type: ROW SECURITY; Schema: teamup; Owner: -
--

ALTER TABLE teamup.not_same ENABLE ROW LEVEL SECURITY;

--
-- Name: answers; Type: ROW SECURITY; Schema: usawp; Owner: -
--

ALTER TABLE usawp.answers ENABLE ROW LEVEL SECURITY;

--
-- Name: roster; Type: ROW SECURITY; Schema: usawp; Owner: -
--

ALTER TABLE usawp.roster ENABLE ROW LEVEL SECURITY;

--
-- Name: run_people; Type: ROW SECURITY; Schema: usawp; Owner: -
--

ALTER TABLE usawp.run_people ENABLE ROW LEVEL SECURITY;

--
-- Name: runs; Type: ROW SECURITY; Schema: usawp; Owner: -
--

ALTER TABLE usawp.runs ENABLE ROW LEVEL SECURITY;

--
-- Name: SCHEMA practice_scheduling; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA practice_scheduling TO authenticated;

--
-- Name: SCHEMA public; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO service_role;

--
-- Name: FUNCTION cancel_practice_impl(p_practice uuid, p_actor uuid); Type: ACL; Schema: practice_scheduling; Owner: -
--

REVOKE ALL ON FUNCTION practice_scheduling.cancel_practice_impl(p_practice uuid, p_actor uuid) FROM PUBLIC;

--
-- Name: FUNCTION occupied(p_practice uuid); Type: ACL; Schema: practice_scheduling; Owner: -
--

REVOKE ALL ON FUNCTION practice_scheduling.occupied(p_practice uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION practice_scheduling.occupied(p_practice uuid) TO authenticated;

--
-- Name: FUNCTION accept_agreement(p_agreement uuid, p_checked integer[], p_on_trial boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.accept_agreement(p_agreement uuid, p_checked integer[], p_on_trial boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.accept_agreement(p_agreement uuid, p_checked integer[], p_on_trial boolean) TO service_role;
GRANT ALL ON FUNCTION public.accept_agreement(p_agreement uuid, p_checked integer[], p_on_trial boolean) TO authenticated;

--
-- Name: FUNCTION account_balance(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.account_balance(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.account_balance(p_user uuid) TO service_role;

--
-- Name: FUNCTION account_closing(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.account_closing(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.account_closing(p_user uuid) TO service_role;

--
-- Name: FUNCTION account_credit_of(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.account_credit_of(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.account_credit_of(p_user uuid) TO service_role;

--
-- Name: FUNCTION activity_trigger(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.activity_trigger() FROM PUBLIC;
GRANT ALL ON FUNCTION public.activity_trigger() TO service_role;

--
-- Name: FUNCTION admin_deferred_revenue(p_as_of date); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_deferred_revenue(p_as_of date) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_deferred_revenue(p_as_of date) TO service_role;
GRANT ALL ON FUNCTION public.admin_deferred_revenue(p_as_of date) TO authenticated;

--
-- Name: FUNCTION admin_pool_permit_roi(p_start date, p_end date); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_pool_permit_roi(p_start date, p_end date) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_pool_permit_roi(p_start date, p_end date) TO service_role;
GRANT ALL ON FUNCTION public.admin_pool_permit_roi(p_start date, p_end date) TO authenticated;

--
-- Name: FUNCTION admin_treasurer_summary(p_start date, p_end date); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_treasurer_summary(p_start date, p_end date) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_treasurer_summary(p_start date, p_end date) TO service_role;
GRANT ALL ON FUNCTION public.admin_treasurer_summary(p_start date, p_end date) TO authenticated;

--
-- Name: FUNCTION after_owed_settled(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.after_owed_settled() FROM PUBLIC;
GRANT ALL ON FUNCTION public.after_owed_settled() TO service_role;

--
-- Name: FUNCTION agreement_url_check(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.agreement_url_check() FROM PUBLIC;
GRANT ALL ON FUNCTION public.agreement_url_check() TO service_role;

--
-- Name: FUNCTION allowance_for(p_user uuid, p_at timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.allowance_for(p_user uuid, p_at timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.allowance_for(p_user uuid, p_at timestamp with time zone) TO service_role;

--
-- Name: FUNCTION answer_tournament(p_tournament uuid, p_answer text, p_role text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.answer_tournament(p_tournament uuid, p_answer text, p_role text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.answer_tournament(p_tournament uuid, p_answer text, p_role text) TO service_role;
GRANT ALL ON FUNCTION public.answer_tournament(p_tournament uuid, p_answer text, p_role text) TO authenticated;

--
-- Name: FUNCTION app_error_clean(p_text text, p_max integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.app_error_clean(p_text text, p_max integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.app_error_clean(p_text text, p_max integer) TO service_role;

--
-- Name: FUNCTION app_problems(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.app_problems() FROM PUBLIC;

--
-- Name: FUNCTION apply_subscription(p_user uuid, p_customer text, p_plan uuid, p_sub text, p_status text, p_period_end timestamp with time zone, p_cancel_at_end boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.apply_subscription(p_user uuid, p_customer text, p_plan uuid, p_sub text, p_status text, p_period_end timestamp with time zone, p_cancel_at_end boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.apply_subscription(p_user uuid, p_customer text, p_plan uuid, p_sub text, p_status text, p_period_end timestamp with time zone, p_cancel_at_end boolean) TO service_role;

--
-- Name: FUNCTION armor(bytea); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.armor(bytea) FROM PUBLIC;
GRANT ALL ON FUNCTION public.armor(bytea) TO service_role;

--
-- Name: FUNCTION armor(bytea, text[], text[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.armor(bytea, text[], text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.armor(bytea, text[], text[]) TO service_role;

--
-- Name: FUNCTION attendance_sessions(p_from timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.attendance_sessions(p_from timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.attendance_sessions(p_from timestamp with time zone) TO service_role;

--
-- Name: FUNCTION been_to_practice(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.been_to_practice(p_user uuid) FROM PUBLIC;

--
-- Name: FUNCTION birthday_days(p_birthday date, p_on date); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.birthday_days(p_birthday date, p_on date) FROM PUBLIC;
GRANT ALL ON FUNCTION public.birthday_days(p_birthday date, p_on date) TO service_role;

--
-- Name: FUNCTION booking_closes_at(p_practice uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.booking_closes_at(p_practice uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.booking_closes_at(p_practice uuid) TO service_role;

--
-- Name: FUNCTION bookings_paused_message(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.bookings_paused_message() FROM PUBLIC;
GRANT ALL ON FUNCTION public.bookings_paused_message() TO service_role;
GRANT ALL ON FUNCTION public.bookings_paused_message() TO authenticated;

--
-- Name: FUNCTION bootcamp_scheduled(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.bootcamp_scheduled() FROM PUBLIC;
GRANT ALL ON FUNCTION public.bootcamp_scheduled() TO service_role;

--
-- Name: FUNCTION can_see_plays(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.can_see_plays() FROM PUBLIC;

--
-- Name: FUNCTION cancel_practice_db(p_practice uuid, p_actor uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.cancel_practice_db(p_practice uuid, p_actor uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.cancel_practice_db(p_practice uuid, p_actor uuid) TO service_role;

--
-- Name: FUNCTION cancel_signup_after_checkout_check(p_signup uuid, p_actor uuid, p_quote jsonb, p_session text, p_status text, p_force_refund boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.cancel_signup_after_checkout_check(p_signup uuid, p_actor uuid, p_quote jsonb, p_session text, p_status text, p_force_refund boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.cancel_signup_after_checkout_check(p_signup uuid, p_actor uuid, p_quote jsonb, p_session text, p_status text, p_force_refund boolean) TO service_role;

--
-- Name: FUNCTION cancel_signup_db(p_signup uuid, p_actor uuid, p_force_refund boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.cancel_signup_db(p_signup uuid, p_actor uuid, p_force_refund boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.cancel_signup_db(p_signup uuid, p_actor uuid, p_force_refund boolean) TO service_role;

--
-- Name: FUNCTION cancel_signup_with_quote(p_signup uuid, p_actor uuid, p_quote jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.cancel_signup_with_quote(p_signup uuid, p_actor uuid, p_quote jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.cancel_signup_with_quote(p_signup uuid, p_actor uuid, p_quote jsonb) TO service_role;

--
-- Name: FUNCTION cancellation_quote_for(p_signup uuid, p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.cancellation_quote_for(p_signup uuid, p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.cancellation_quote_for(p_signup uuid, p_user uuid) TO service_role;

--
-- Name: FUNCTION cancellation_refund_status(p_signup uuid, p_refund text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.cancellation_refund_status(p_signup uuid, p_refund text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.cancellation_refund_status(p_signup uuid, p_refund text) TO service_role;

--
-- Name: FUNCTION check_app_health(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.check_app_health() FROM PUBLIC;

--
-- Name: FUNCTION checkin_closes(p_end timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.checkin_closes(p_end timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.checkin_closes(p_end timestamp with time zone) TO service_role;

--
-- Name: FUNCTION checkin_opens(p_start timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.checkin_opens(p_start timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.checkin_opens(p_start timestamp with time zone) TO service_role;

--
-- Name: FUNCTION checkout_attempt_current(p_user uuid, p_attempt uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.checkout_attempt_current(p_user uuid, p_attempt uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.checkout_attempt_current(p_user uuid, p_attempt uuid) TO service_role;

--
-- Name: FUNCTION checkout_status(p_kind text, p_ref text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.checkout_status(p_kind text, p_ref text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.checkout_status(p_kind text, p_ref text) TO service_role;
GRANT ALL ON FUNCTION public.checkout_status(p_kind text, p_ref text) TO authenticated;

--
-- Name: TABLE profiles; Type: ACL; Schema: public; Owner: -
--

GRANT INSERT,DELETE ON TABLE public.profiles TO anon;
GRANT INSERT,DELETE ON TABLE public.profiles TO authenticated;
GRANT ALL ON TABLE public.profiles TO service_role;

--
-- Name: COLUMN profiles.id; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(id) ON TABLE public.profiles TO anon;
GRANT SELECT(id) ON TABLE public.profiles TO authenticated;

--
-- Name: COLUMN profiles.email; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(email) ON TABLE public.profiles TO anon;
GRANT SELECT(email) ON TABLE public.profiles TO authenticated;

--
-- Name: COLUMN profiles.first_name; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(first_name),UPDATE(first_name) ON TABLE public.profiles TO authenticated;
GRANT SELECT(first_name) ON TABLE public.profiles TO anon;

--
-- Name: COLUMN profiles.last_name; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(last_name),UPDATE(last_name) ON TABLE public.profiles TO authenticated;
GRANT SELECT(last_name) ON TABLE public.profiles TO anon;

--
-- Name: COLUMN profiles.phone; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(phone),UPDATE(phone) ON TABLE public.profiles TO authenticated;
GRANT SELECT(phone) ON TABLE public.profiles TO anon;

--
-- Name: COLUMN profiles.usaw_number; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(usaw_number),UPDATE(usaw_number) ON TABLE public.profiles TO authenticated;
GRANT SELECT(usaw_number) ON TABLE public.profiles TO anon;

--
-- Name: COLUMN profiles.usaw_expires; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(usaw_expires),UPDATE(usaw_expires) ON TABLE public.profiles TO authenticated;
GRANT SELECT(usaw_expires) ON TABLE public.profiles TO anon;

--
-- Name: COLUMN profiles.birthday; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(birthday),UPDATE(birthday) ON TABLE public.profiles TO authenticated;
GRANT SELECT(birthday) ON TABLE public.profiles TO anon;

--
-- Name: COLUMN profiles.emergency_name; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(emergency_name),UPDATE(emergency_name) ON TABLE public.profiles TO authenticated;
GRANT SELECT(emergency_name) ON TABLE public.profiles TO anon;

--
-- Name: COLUMN profiles.emergency_relationship; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(emergency_relationship),UPDATE(emergency_relationship) ON TABLE public.profiles TO authenticated;
GRANT SELECT(emergency_relationship) ON TABLE public.profiles TO anon;

--
-- Name: COLUMN profiles.emergency_phone; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(emergency_phone),UPDATE(emergency_phone) ON TABLE public.profiles TO authenticated;
GRANT SELECT(emergency_phone) ON TABLE public.profiles TO anon;

--
-- Name: COLUMN profiles.code_of_conduct_at; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(code_of_conduct_at) ON TABLE public.profiles TO anon;
GRANT SELECT(code_of_conduct_at) ON TABLE public.profiles TO authenticated;

--
-- Name: COLUMN profiles.role; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(role) ON TABLE public.profiles TO anon;
GRANT SELECT(role) ON TABLE public.profiles TO authenticated;

--
-- Name: COLUMN profiles.stripe_customer_id; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(stripe_customer_id) ON TABLE public.profiles TO anon;
GRANT SELECT(stripe_customer_id) ON TABLE public.profiles TO authenticated;

--
-- Name: COLUMN profiles.created_at; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(created_at) ON TABLE public.profiles TO anon;
GRANT SELECT(created_at) ON TABLE public.profiles TO authenticated;

--
-- Name: COLUMN profiles.tier_id; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(tier_id) ON TABLE public.profiles TO anon;
GRANT SELECT(tier_id) ON TABLE public.profiles TO authenticated;

--
-- Name: COLUMN profiles.tier_until; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(tier_until) ON TABLE public.profiles TO anon;
GRANT SELECT(tier_until) ON TABLE public.profiles TO authenticated;

--
-- Name: COLUMN profiles.tier_note; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(tier_note) ON TABLE public.profiles TO anon;
GRANT SELECT(tier_note) ON TABLE public.profiles TO authenticated;

--
-- Name: COLUMN profiles.gender; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(gender),UPDATE(gender) ON TABLE public.profiles TO authenticated;
GRANT SELECT(gender) ON TABLE public.profiles TO anon;

--
-- Name: COLUMN profiles.pronouns; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(pronouns),UPDATE(pronouns) ON TABLE public.profiles TO authenticated;
GRANT SELECT(pronouns) ON TABLE public.profiles TO anon;

--
-- Name: COLUMN profiles.address_line1; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(address_line1),UPDATE(address_line1) ON TABLE public.profiles TO authenticated;
GRANT SELECT(address_line1) ON TABLE public.profiles TO anon;

--
-- Name: COLUMN profiles.address_line2; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(address_line2),UPDATE(address_line2) ON TABLE public.profiles TO authenticated;
GRANT SELECT(address_line2) ON TABLE public.profiles TO anon;

--
-- Name: COLUMN profiles.city; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(city),UPDATE(city) ON TABLE public.profiles TO authenticated;
GRANT SELECT(city) ON TABLE public.profiles TO anon;

--
-- Name: COLUMN profiles.region; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(region),UPDATE(region) ON TABLE public.profiles TO authenticated;
GRANT SELECT(region) ON TABLE public.profiles TO anon;

--
-- Name: COLUMN profiles.postcode; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(postcode),UPDATE(postcode) ON TABLE public.profiles TO authenticated;
GRANT SELECT(postcode) ON TABLE public.profiles TO anon;

--
-- Name: COLUMN profiles.country; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(country),UPDATE(country) ON TABLE public.profiles TO authenticated;
GRANT SELECT(country) ON TABLE public.profiles TO anon;

--
-- Name: COLUMN profiles.marketing_preference; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(marketing_preference),UPDATE(marketing_preference) ON TABLE public.profiles TO authenticated;
GRANT SELECT(marketing_preference) ON TABLE public.profiles TO anon;

--
-- Name: COLUMN profiles.medical_notes; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(medical_notes),UPDATE(medical_notes) ON TABLE public.profiles TO authenticated;
GRANT SELECT(medical_notes) ON TABLE public.profiles TO anon;

--
-- Name: COLUMN profiles.profile_confirmed_at; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(profile_confirmed_at) ON TABLE public.profiles TO anon;
GRANT SELECT(profile_confirmed_at) ON TABLE public.profiles TO authenticated;

--
-- Name: COLUMN profiles.discount_code_id; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(discount_code_id) ON TABLE public.profiles TO anon;
GRANT SELECT(discount_code_id) ON TABLE public.profiles TO authenticated;

--
-- Name: COLUMN profiles.card_charge_ok_at; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(card_charge_ok_at) ON TABLE public.profiles TO anon;
GRANT SELECT(card_charge_ok_at) ON TABLE public.profiles TO authenticated;

--
-- Name: COLUMN profiles.closed_at; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(closed_at) ON TABLE public.profiles TO anon;
GRANT SELECT(closed_at) ON TABLE public.profiles TO authenticated;

--
-- Name: COLUMN profiles.allergies; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(allergies),UPDATE(allergies) ON TABLE public.profiles TO authenticated;
GRANT SELECT(allergies) ON TABLE public.profiles TO anon;

--
-- Name: COLUMN profiles.usaw_status; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(usaw_status) ON TABLE public.profiles TO anon;
GRANT SELECT(usaw_status) ON TABLE public.profiles TO authenticated;

--
-- Name: COLUMN profiles.usaw_status_as_of; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(usaw_status_as_of) ON TABLE public.profiles TO anon;
GRANT SELECT(usaw_status_as_of) ON TABLE public.profiles TO authenticated;

--
-- Name: COLUMN profiles.usaw_choice; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(usaw_choice) ON TABLE public.profiles TO anon;
GRANT SELECT(usaw_choice) ON TABLE public.profiles TO authenticated;

--
-- Name: COLUMN profiles.cap_numbers; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(cap_numbers) ON TABLE public.profiles TO anon;
GRANT SELECT(cap_numbers) ON TABLE public.profiles TO authenticated;

--
-- Name: COLUMN profiles.cap_numbers_added; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(cap_numbers_added) ON TABLE public.profiles TO anon;
GRANT SELECT(cap_numbers_added) ON TABLE public.profiles TO authenticated;

--
-- Name: COLUMN profiles.season_notes_off; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(season_notes_off) ON TABLE public.profiles TO anon;
GRANT SELECT(season_notes_off) ON TABLE public.profiles TO authenticated;

--
-- Name: COLUMN profiles.season_match_on; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(season_match_on) ON TABLE public.profiles TO anon;
GRANT SELECT(season_match_on) ON TABLE public.profiles TO authenticated;

--
-- Name: COLUMN profiles.member_status; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(member_status) ON TABLE public.profiles TO authenticated;

--
-- Name: FUNCTION choose_usawp_membership(p_number text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.choose_usawp_membership(p_number text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.choose_usawp_membership(p_number text) TO service_role;
GRANT ALL ON FUNCTION public.choose_usawp_membership(p_number text) TO authenticated;

--
-- Name: TABLE signups; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.signups TO anon;
GRANT SELECT ON TABLE public.signups TO authenticated;
GRANT ALL ON TABLE public.signups TO service_role;

--
-- Name: FUNCTION claim_held_spot(p_signup uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.claim_held_spot(p_signup uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_held_spot(p_signup uuid) TO service_role;
GRANT ALL ON FUNCTION public.claim_held_spot(p_signup uuid) TO authenticated;

--
-- Name: FUNCTION claim_held_spot_before_pause(p_signup uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.claim_held_spot_before_pause(p_signup uuid) FROM PUBLIC;

--
-- Name: FUNCTION claim_spot(p_practice uuid, p_role text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.claim_spot(p_practice uuid, p_role text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_spot(p_practice uuid, p_role text) TO service_role;
GRANT ALL ON FUNCTION public.claim_spot(p_practice uuid, p_role text) TO authenticated;

--
-- Name: FUNCTION claim_spot_before_pause(p_practice uuid, p_role text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.claim_spot_before_pause(p_practice uuid, p_role text) FROM PUBLIC;

--
-- Name: FUNCTION clear_closed_cohort(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.clear_closed_cohort() FROM PUBLIC;
GRANT ALL ON FUNCTION public.clear_closed_cohort() TO service_role;

--
-- Name: FUNCTION clear_closed_legal_name(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.clear_closed_legal_name() FROM PUBLIC;
GRANT ALL ON FUNCTION public.clear_closed_legal_name() TO service_role;

--
-- Name: FUNCTION clear_my_discount_code(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.clear_my_discount_code() FROM PUBLIC;
GRANT ALL ON FUNCTION public.clear_my_discount_code() TO service_role;
GRANT ALL ON FUNCTION public.clear_my_discount_code() TO authenticated;

--
-- Name: FUNCTION clear_test_mode_data(p_confirm text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.clear_test_mode_data(p_confirm text) FROM PUBLIC;

--
-- Name: FUNCTION close_account(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.close_account(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.close_account(p_user uuid) TO service_role;

--
-- Name: FUNCTION close_account_stripe_done(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.close_account_stripe_done(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.close_account_stripe_done(p_user uuid) TO service_role;

--
-- Name: FUNCTION close_coach_charge(p_attempt uuid, p_state text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.close_coach_charge(p_attempt uuid, p_state text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.close_coach_charge(p_attempt uuid, p_state text) TO service_role;

--
-- Name: FUNCTION coach_account_credit(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_account_credit(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_account_credit(p_user uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_account_credit(p_user uuid) TO authenticated;

--
-- Name: FUNCTION coach_activity(p_user uuid, p_before bigint, p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_activity(p_user uuid, p_before bigint, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_activity(p_user uuid, p_before bigint, p_limit integer) TO service_role;
GRANT ALL ON FUNCTION public.coach_activity(p_user uuid, p_before bigint, p_limit integer) TO authenticated;

--
-- Name: FUNCTION coach_add_player(p_practice uuid, p_user uuid, p_role text, p_how text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_add_player(p_practice uuid, p_user uuid, p_role text, p_how text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_add_player(p_practice uuid, p_user uuid, p_role text, p_how text) TO service_role;
GRANT ALL ON FUNCTION public.coach_add_player(p_practice uuid, p_user uuid, p_role text, p_how text) TO authenticated;

--
-- Name: FUNCTION coach_add_practices(p_pool uuid, p_start time without time zone, p_end time without time zone, p_field_cap integer, p_goalie_cap integer, p_from date, p_through date, p_weekdays integer[], p_dates date[], p_token text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_add_practices(p_pool uuid, p_start time without time zone, p_end time without time zone, p_field_cap integer, p_goalie_cap integer, p_from date, p_through date, p_weekdays integer[], p_dates date[], p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_add_practices(p_pool uuid, p_start time without time zone, p_end time without time zone, p_field_cap integer, p_goalie_cap integer, p_from date, p_through date, p_weekdays integer[], p_dates date[], p_token text) TO service_role;
GRANT ALL ON FUNCTION public.coach_add_practices(p_pool uuid, p_start time without time zone, p_end time without time zone, p_field_cap integer, p_goalie_cap integer, p_from date, p_through date, p_weekdays integer[], p_dates date[], p_token text) TO authenticated;

--
-- Name: FUNCTION coach_app_errors(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_app_errors() FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_app_errors() TO service_role;
GRANT ALL ON FUNCTION public.coach_app_errors() TO authenticated;

--
-- Name: FUNCTION coach_attendance_sessions(p_weeks integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_attendance_sessions(p_weeks integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_attendance_sessions(p_weeks integer) TO service_role;
GRANT ALL ON FUNCTION public.coach_attendance_sessions(p_weeks integer) TO authenticated;

--
-- Name: FUNCTION coach_attendance_slots(p_days integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_attendance_slots(p_days integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_attendance_slots(p_days integer) TO service_role;
GRANT ALL ON FUNCTION public.coach_attendance_slots(p_days integer) TO authenticated;

--
-- Name: FUNCTION coach_attendance_weeks(p_weeks integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_attendance_weeks(p_weeks integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_attendance_weeks(p_weeks integer) TO service_role;
GRANT ALL ON FUNCTION public.coach_attendance_weeks(p_weeks integer) TO authenticated;

--
-- Name: FUNCTION coach_birthdays(p_days integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_birthdays(p_days integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_birthdays(p_days integer) TO service_role;
GRANT ALL ON FUNCTION public.coach_birthdays(p_days integer) TO authenticated;

--
-- Name: FUNCTION coach_cancel_staff_invite(p_email text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_cancel_staff_invite(p_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_cancel_staff_invite(p_email text) TO service_role;
GRANT ALL ON FUNCTION public.coach_cancel_staff_invite(p_email text) TO authenticated;

--
-- Name: FUNCTION coach_change_account_credit(p_user uuid, p_cents integer, p_note text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_change_account_credit(p_user uuid, p_cents integer, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_change_account_credit(p_user uuid, p_cents integer, p_note text) TO service_role;
GRANT ALL ON FUNCTION public.coach_change_account_credit(p_user uuid, p_cents integer, p_note text) TO authenticated;

--
-- Name: FUNCTION coach_charge_close_account(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_charge_close_account() FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_charge_close_account() TO service_role;

--
-- Name: FUNCTION coach_charge_terms(p_signup uuid, p_actor uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_charge_terms(p_signup uuid, p_actor uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_charge_terms(p_signup uuid, p_actor uuid) TO service_role;

--
-- Name: FUNCTION coach_credit_balances(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_credit_balances() FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_credit_balances() TO service_role;
GRANT ALL ON FUNCTION public.coach_credit_balances() TO authenticated;

--
-- Name: FUNCTION coach_crisis_cancel_practice(p_practice uuid, p_pivot_note text, p_pin_until timestamp with time zone, p_publish boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_crisis_cancel_practice(p_practice uuid, p_pivot_note text, p_pin_until timestamp with time zone, p_publish boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_crisis_cancel_practice(p_practice uuid, p_pivot_note text, p_pin_until timestamp with time zone, p_publish boolean) TO service_role;
GRANT ALL ON FUNCTION public.coach_crisis_cancel_practice(p_practice uuid, p_pivot_note text, p_pin_until timestamp with time zone, p_publish boolean) TO authenticated;

--
-- Name: FUNCTION coach_discount_codes(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_discount_codes() FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_discount_codes() TO service_role;
GRANT ALL ON FUNCTION public.coach_discount_codes() TO authenticated;

--
-- Name: FUNCTION coach_dismiss_club_alert(p_alert uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_dismiss_club_alert(p_alert uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_dismiss_club_alert(p_alert uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_dismiss_club_alert(p_alert uuid) TO authenticated;

--
-- Name: FUNCTION coach_edit_agreement(p_agreement uuid, p_title text, p_body text, p_url text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_edit_agreement(p_agreement uuid, p_title text, p_body text, p_url text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_edit_agreement(p_agreement uuid, p_title text, p_body text, p_url text) TO authenticated;
GRANT ALL ON FUNCTION public.coach_edit_agreement(p_agreement uuid, p_title text, p_body text, p_url text) TO service_role;

--
-- Name: FUNCTION coach_edit_practices(p_from date, p_through date, p_weekdays integer[], p_pool text, p_current_start time without time zone, p_new_pool uuid, p_start time without time zone, p_end time without time zone, p_field_cap integer, p_goalie_cap integer, p_token text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_edit_practices(p_from date, p_through date, p_weekdays integer[], p_pool text, p_current_start time without time zone, p_new_pool uuid, p_start time without time zone, p_end time without time zone, p_field_cap integer, p_goalie_cap integer, p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_edit_practices(p_from date, p_through date, p_weekdays integer[], p_pool text, p_current_start time without time zone, p_new_pool uuid, p_start time without time zone, p_end time without time zone, p_field_cap integer, p_goalie_cap integer, p_token text) TO service_role;
GRANT ALL ON FUNCTION public.coach_edit_practices(p_from date, p_through date, p_weekdays integer[], p_pool text, p_current_start time without time zone, p_new_pool uuid, p_start time without time zone, p_end time without time zone, p_field_cap integer, p_goalie_cap integer, p_token text) TO authenticated;

--
-- Name: FUNCTION coach_end_pause(p_pause uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_end_pause(p_pause uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_end_pause(p_pause uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_end_pause(p_pause uuid) TO authenticated;

--
-- Name: FUNCTION coach_failed_payments(p_days integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_failed_payments(p_days integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_failed_payments(p_days integer) TO authenticated;
GRANT ALL ON FUNCTION public.coach_failed_payments(p_days integer) TO service_role;

--
-- Name: FUNCTION coach_find_tournament_players(p_tournament uuid, p_query text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_find_tournament_players(p_tournament uuid, p_query text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_find_tournament_players(p_tournament uuid, p_query text) TO service_role;
GRANT ALL ON FUNCTION public.coach_find_tournament_players(p_tournament uuid, p_query text) TO authenticated;

--
-- Name: FUNCTION coach_find_walk_in_players(p_practice uuid, p_query text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_find_walk_in_players(p_practice uuid, p_query text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_find_walk_in_players(p_practice uuid, p_query text) TO service_role;
GRANT ALL ON FUNCTION public.coach_find_walk_in_players(p_practice uuid, p_query text) TO authenticated;

--
-- Name: FUNCTION coach_give_tournament_spot(p_tournament uuid, p_user uuid, p_role text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_give_tournament_spot(p_tournament uuid, p_user uuid, p_role text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_give_tournament_spot(p_tournament uuid, p_user uuid, p_role text) TO service_role;
GRANT ALL ON FUNCTION public.coach_give_tournament_spot(p_tournament uuid, p_user uuid, p_role text) TO authenticated;

--
-- Name: TABLE credits; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.credits TO anon;
GRANT SELECT ON TABLE public.credits TO authenticated;
GRANT ALL ON TABLE public.credits TO service_role;

--
-- Name: FUNCTION coach_grant_credits(p_user uuid, p_kinds text[], p_count integer, p_expires date, p_note text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_grant_credits(p_user uuid, p_kinds text[], p_count integer, p_expires date, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_grant_credits(p_user uuid, p_kinds text[], p_count integer, p_expires date, p_note text) TO authenticated;
GRANT ALL ON FUNCTION public.coach_grant_credits(p_user uuid, p_kinds text[], p_count integer, p_expires date, p_note text) TO service_role;

--
-- Name: FUNCTION coach_invite(p_practice uuid, p_email text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_invite(p_practice uuid, p_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_invite(p_practice uuid, p_email text) TO authenticated;
GRANT ALL ON FUNCTION public.coach_invite(p_practice uuid, p_email text) TO service_role;

--
-- Name: FUNCTION coach_invite_staff(p_email text, p_role public.app_role); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_invite_staff(p_email text, p_role public.app_role) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_invite_staff(p_email text, p_role public.app_role) TO service_role;
GRANT ALL ON FUNCTION public.coach_invite_staff(p_email text, p_role public.app_role) TO authenticated;

--
-- Name: FUNCTION coach_mark_paid(p_signup uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_mark_paid(p_signup uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_mark_paid(p_signup uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_mark_paid(p_signup uuid) TO authenticated;

--
-- Name: FUNCTION coach_mark_tournament_paid(p_tournament uuid, p_user uuid, p_paid boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_mark_tournament_paid(p_tournament uuid, p_user uuid, p_paid boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_mark_tournament_paid(p_tournament uuid, p_user uuid, p_paid boolean) TO service_role;
GRANT ALL ON FUNCTION public.coach_mark_tournament_paid(p_tournament uuid, p_user uuid, p_paid boolean) TO authenticated;

--
-- Name: FUNCTION coach_member_credits(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_member_credits(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_member_credits(p_user uuid) TO authenticated;
GRANT ALL ON FUNCTION public.coach_member_credits(p_user uuid) TO service_role;

--
-- Name: FUNCTION coach_member_history(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_member_history(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_member_history(p_user uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_member_history(p_user uuid) TO authenticated;

--
-- Name: FUNCTION coach_member_note(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_member_note(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_member_note(p_user uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_member_note(p_user uuid) TO authenticated;

--
-- Name: FUNCTION coach_members(p_days integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_members(p_days integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_members(p_days integer) TO service_role;
GRANT ALL ON FUNCTION public.coach_members(p_days integer) TO authenticated;

--
-- Name: FUNCTION coach_money_checks(p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_money_checks(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_money_checks(p_limit integer) TO service_role;
GRANT ALL ON FUNCTION public.coach_money_checks(p_limit integer) TO authenticated;

--
-- Name: FUNCTION coach_money_lines(p_from date, p_to date); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_money_lines(p_from date, p_to date) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_money_lines(p_from date, p_to date) TO authenticated;
GRANT ALL ON FUNCTION public.coach_money_lines(p_from date, p_to date) TO service_role;

--
-- Name: FUNCTION coach_money_report(p_from date, p_to date); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_money_report(p_from date, p_to date) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_money_report(p_from date, p_to date) TO authenticated;
GRANT ALL ON FUNCTION public.coach_money_report(p_from date, p_to date) TO service_role;

--
-- Name: FUNCTION coach_owed(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_owed() FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_owed() TO service_role;
GRANT ALL ON FUNCTION public.coach_owed() TO authenticated;

--
-- Name: FUNCTION coach_pack_checkout_holds(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_pack_checkout_holds() FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_pack_checkout_holds() TO service_role;
GRANT ALL ON FUNCTION public.coach_pack_checkout_holds() TO authenticated;

--
-- Name: FUNCTION coach_pack_refund_quote(p_credit uuid, p_payment uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_pack_refund_quote(p_credit uuid, p_payment uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_pack_refund_quote(p_credit uuid, p_payment uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_pack_refund_quote(p_credit uuid, p_payment uuid) TO authenticated;

--
-- Name: FUNCTION coach_pauses(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_pauses(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_pauses(p_user uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_pauses(p_user uuid) TO authenticated;

--
-- Name: FUNCTION coach_player_skills(p_player uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_player_skills(p_player uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_player_skills(p_player uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_player_skills(p_player uuid) TO authenticated;

--
-- Name: FUNCTION coach_post_team_news(p_title text, p_body text, p_expires_on date, p_link_url text, p_link_label text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_post_team_news(p_title text, p_body text, p_expires_on date, p_link_url text, p_link_label text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_post_team_news(p_title text, p_body text, p_expires_on date, p_link_url text, p_link_label text) TO service_role;
GRANT ALL ON FUNCTION public.coach_post_team_news(p_title text, p_body text, p_expires_on date, p_link_url text, p_link_label text) TO authenticated;

--
-- Name: FUNCTION coach_problems(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_problems() FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_problems() TO service_role;
GRANT ALL ON FUNCTION public.coach_problems() TO authenticated;

--
-- Name: TABLE agreements; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.agreements TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.agreements TO authenticated;
GRANT ALL ON TABLE public.agreements TO service_role;

--
-- Name: FUNCTION coach_publish_agreement(p_kind text, p_title text, p_body text, p_url text, p_statements text[], p_trial_statements text[], p_ask_again boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_publish_agreement(p_kind text, p_title text, p_body text, p_url text, p_statements text[], p_trial_statements text[], p_ask_again boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_publish_agreement(p_kind text, p_title text, p_body text, p_url text, p_statements text[], p_trial_statements text[], p_ask_again boolean) TO service_role;
GRANT ALL ON FUNCTION public.coach_publish_agreement(p_kind text, p_title text, p_body text, p_url text, p_statements text[], p_trial_statements text[], p_ask_again boolean) TO authenticated;

--
-- Name: FUNCTION coach_publish_tournament_teams(p_tournament uuid, p_published boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_publish_tournament_teams(p_tournament uuid, p_published boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_publish_tournament_teams(p_tournament uuid, p_published boolean) TO service_role;
GRANT ALL ON FUNCTION public.coach_publish_tournament_teams(p_tournament uuid, p_published boolean) TO authenticated;

--
-- Name: FUNCTION coach_refund_as_credit(p_payment uuid, p_cents integer, p_note text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_refund_as_credit(p_payment uuid, p_cents integer, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_refund_as_credit(p_payment uuid, p_cents integer, p_note text) TO service_role;
GRANT ALL ON FUNCTION public.coach_refund_as_credit(p_payment uuid, p_cents integer, p_note text) TO authenticated;

--
-- Name: FUNCTION coach_refund_mark_pending(p_request_id text, p_refund text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_refund_mark_pending(p_request_id text, p_refund text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_refund_mark_pending(p_request_id text, p_refund text) TO service_role;

--
-- Name: FUNCTION coach_refund_pack_as_credit(p_purchase uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_refund_pack_as_credit(p_purchase uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_refund_pack_as_credit(p_purchase uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_refund_pack_as_credit(p_purchase uuid) TO authenticated;

--
-- Name: FUNCTION coach_refund_plan(p_payment uuid, p_actor uuid, p_amount integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_refund_plan(p_payment uuid, p_actor uuid, p_amount integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_refund_plan(p_payment uuid, p_actor uuid, p_amount integer) TO service_role;

--
-- Name: FUNCTION coach_refund_release(p_request_id text, p_error text, p_refund text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_refund_release(p_request_id text, p_error text, p_refund text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_refund_release(p_request_id text, p_error text, p_refund text) TO service_role;

--
-- Name: FUNCTION coach_refund_reserve(p_payment uuid, p_actor uuid, p_amount integer, p_request_id text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_refund_reserve(p_payment uuid, p_actor uuid, p_amount integer, p_request_id text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_refund_reserve(p_payment uuid, p_actor uuid, p_amount integer, p_request_id text) TO service_role;

--
-- Name: FUNCTION coach_refund_reserved(p_payment uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_refund_reserved(p_payment uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_refund_reserved(p_payment uuid) TO service_role;

--
-- Name: FUNCTION coach_refunds_due(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_refunds_due() FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_refunds_due() TO service_role;
GRANT ALL ON FUNCTION public.coach_refunds_due() TO authenticated;

--
-- Name: FUNCTION coach_remove_play(p_play uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_remove_play(p_play uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_remove_play(p_play uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_remove_play(p_play uuid) TO authenticated;

--
-- Name: FUNCTION coach_remove_team_news(p_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_remove_team_news(p_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_remove_team_news(p_id uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_remove_team_news(p_id uuid) TO authenticated;

--
-- Name: FUNCTION coach_remove_tournament_player(p_tournament uuid, p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_remove_tournament_player(p_tournament uuid, p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_remove_tournament_player(p_tournament uuid, p_user uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_remove_tournament_player(p_tournament uuid, p_user uuid) TO authenticated;

--
-- Name: FUNCTION coach_remove_video_clip(p_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_remove_video_clip(p_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_remove_video_clip(p_id uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_remove_video_clip(p_id uuid) TO authenticated;

--
-- Name: FUNCTION coach_renewal_handoff(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_renewal_handoff() FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_renewal_handoff() TO service_role;
GRANT ALL ON FUNCTION public.coach_renewal_handoff() TO authenticated;

--
-- Name: FUNCTION coach_renewals(p_days integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_renewals(p_days integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_renewals(p_days integer) TO service_role;
GRANT ALL ON FUNCTION public.coach_renewals(p_days integer) TO authenticated;

--
-- Name: FUNCTION coach_review_money_problem(p_stripe_id text, p_note text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_review_money_problem(p_stripe_id text, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_review_money_problem(p_stripe_id text, p_note text) TO service_role;
GRANT ALL ON FUNCTION public.coach_review_money_problem(p_stripe_id text, p_note text) TO authenticated;

--
-- Name: FUNCTION coach_revoke_credits(p_credit uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_revoke_credits(p_credit uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_revoke_credits(p_credit uuid) TO authenticated;
GRANT ALL ON FUNCTION public.coach_revoke_credits(p_credit uuid) TO service_role;

--
-- Name: FUNCTION coach_save_discount_code(p_id uuid, p_code text, p_percent integer, p_starts date, p_ends date, p_max_uses integer, p_practices boolean, p_plans uuid[], p_active boolean, p_note text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_save_discount_code(p_id uuid, p_code text, p_percent integer, p_starts date, p_ends date, p_max_uses integer, p_practices boolean, p_plans uuid[], p_active boolean, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_save_discount_code(p_id uuid, p_code text, p_percent integer, p_starts date, p_ends date, p_max_uses integer, p_practices boolean, p_plans uuid[], p_active boolean, p_note text) TO service_role;
GRANT ALL ON FUNCTION public.coach_save_discount_code(p_id uuid, p_code text, p_percent integer, p_starts date, p_ends date, p_max_uses integer, p_practices boolean, p_plans uuid[], p_active boolean, p_note text) TO authenticated;

--
-- Name: FUNCTION coach_save_pause(p_user uuid, p_starts date, p_ends date, p_note text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_save_pause(p_user uuid, p_starts date, p_ends date, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_save_pause(p_user uuid, p_starts date, p_ends date, p_note text) TO service_role;
GRANT ALL ON FUNCTION public.coach_save_pause(p_user uuid, p_starts date, p_ends date, p_note text) TO authenticated;

--
-- Name: FUNCTION coach_save_play(p_title text, p_kind text, p_body jsonb, p_formation text, p_id uuid, p_allow_replace boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_save_play(p_title text, p_kind text, p_body jsonb, p_formation text, p_id uuid, p_allow_replace boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_save_play(p_title text, p_kind text, p_body jsonb, p_formation text, p_id uuid, p_allow_replace boolean) TO service_role;
GRANT ALL ON FUNCTION public.coach_save_play(p_title text, p_kind text, p_body jsonb, p_formation text, p_id uuid, p_allow_replace boolean) TO authenticated;

--
-- Name: FUNCTION coach_save_tournament(p_name text, p_starts_on date, p_ends_on date, p_id uuid, p_pool_name text, p_price_cents integer, p_response_due_on date, p_payment_due_on date, p_is_big boolean, p_field_cap integer, p_goalie_cap integer, p_team_count integer, p_refund_until date); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_save_tournament(p_name text, p_starts_on date, p_ends_on date, p_id uuid, p_pool_name text, p_price_cents integer, p_response_due_on date, p_payment_due_on date, p_is_big boolean, p_field_cap integer, p_goalie_cap integer, p_team_count integer, p_refund_until date) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_save_tournament(p_name text, p_starts_on date, p_ends_on date, p_id uuid, p_pool_name text, p_price_cents integer, p_response_due_on date, p_payment_due_on date, p_is_big boolean, p_field_cap integer, p_goalie_cap integer, p_team_count integer, p_refund_until date) TO service_role;
GRANT ALL ON FUNCTION public.coach_save_tournament(p_name text, p_starts_on date, p_ends_on date, p_id uuid, p_pool_name text, p_price_cents integer, p_response_due_on date, p_payment_due_on date, p_is_big boolean, p_field_cap integer, p_goalie_cap integer, p_team_count integer, p_refund_until date) TO authenticated;

--
-- Name: FUNCTION coach_save_video_clip(p_kind text, p_target text, p_title text, p_url text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_save_video_clip(p_kind text, p_target text, p_title text, p_url text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_save_video_clip(p_kind text, p_target text, p_title text, p_url text) TO service_role;
GRANT ALL ON FUNCTION public.coach_save_video_clip(p_kind text, p_target text, p_title text, p_url text) TO authenticated;

--
-- Name: FUNCTION coach_set_blocked(p_user uuid, p_blocked boolean, p_note text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_set_blocked(p_user uuid, p_blocked boolean, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_set_blocked(p_user uuid, p_blocked boolean, p_note text) TO authenticated;
GRANT ALL ON FUNCTION public.coach_set_blocked(p_user uuid, p_blocked boolean, p_note text) TO service_role;

--
-- Name: FUNCTION coach_set_bookings_paused(p_paused boolean, p_note text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_set_bookings_paused(p_paused boolean, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_set_bookings_paused(p_paused boolean, p_note text) TO service_role;
GRANT ALL ON FUNCTION public.coach_set_bookings_paused(p_paused boolean, p_note text) TO authenticated;

--
-- Name: FUNCTION coach_set_complimentary(p_user uuid, p_on boolean, p_note text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_set_complimentary(p_user uuid, p_on boolean, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_set_complimentary(p_user uuid, p_on boolean, p_note text) TO authenticated;
GRANT ALL ON FUNCTION public.coach_set_complimentary(p_user uuid, p_on boolean, p_note text) TO service_role;

--
-- Name: FUNCTION coach_set_features(p_features jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_set_features(p_features jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_set_features(p_features jsonb) TO service_role;
GRANT ALL ON FUNCTION public.coach_set_features(p_features jsonb) TO authenticated;

--
-- Name: FUNCTION coach_set_no_show(p_signup uuid, p_value boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_set_no_show(p_signup uuid, p_value boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_set_no_show(p_signup uuid, p_value boolean) TO service_role;
GRANT ALL ON FUNCTION public.coach_set_no_show(p_signup uuid, p_value boolean) TO authenticated;

--
-- Name: FUNCTION coach_set_plan(p_practice uuid, p_plays uuid[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_set_plan(p_practice uuid, p_plays uuid[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_set_plan(p_practice uuid, p_plays uuid[]) TO service_role;
GRANT ALL ON FUNCTION public.coach_set_plan(p_practice uuid, p_plays uuid[]) TO authenticated;

--
-- Name: FUNCTION coach_set_role(p_email text, p_role public.app_role); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_set_role(p_email text, p_role public.app_role) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_set_role(p_email text, p_role public.app_role) TO service_role;
GRANT ALL ON FUNCTION public.coach_set_role(p_email text, p_role public.app_role) TO authenticated;

--
-- Name: FUNCTION coach_set_skill_note(p_player uuid, p_skill text, p_note text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_set_skill_note(p_player uuid, p_skill text, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_set_skill_note(p_player uuid, p_skill text, p_note text) TO service_role;
GRANT ALL ON FUNCTION public.coach_set_skill_note(p_player uuid, p_skill text, p_note text) TO authenticated;

--
-- Name: FUNCTION coach_set_staff_note(p_user uuid, p_note text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_set_staff_note(p_user uuid, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_set_staff_note(p_user uuid, p_note text) TO service_role;
GRANT ALL ON FUNCTION public.coach_set_staff_note(p_user uuid, p_note text) TO authenticated;

--
-- Name: FUNCTION coach_set_tier(p_user uuid, p_tier uuid, p_until date, p_note text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_set_tier(p_user uuid, p_tier uuid, p_until date, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_set_tier(p_user uuid, p_tier uuid, p_until date, p_note text) TO authenticated;
GRANT ALL ON FUNCTION public.coach_set_tier(p_user uuid, p_tier uuid, p_until date, p_note text) TO service_role;

--
-- Name: FUNCTION coach_set_tournament_teams(p_tournament uuid, p_teams jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_set_tournament_teams(p_tournament uuid, p_teams jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_set_tournament_teams(p_tournament uuid, p_teams jsonb) TO service_role;
GRANT ALL ON FUNCTION public.coach_set_tournament_teams(p_tournament uuid, p_teams jsonb) TO authenticated;

--
-- Name: FUNCTION coach_staff_invites(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_staff_invites() FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_staff_invites() TO service_role;
GRANT ALL ON FUNCTION public.coach_staff_invites() TO authenticated;

--
-- Name: FUNCTION coach_teamup_duplicates(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_teamup_duplicates() FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_teamup_duplicates() TO service_role;
GRANT ALL ON FUNCTION public.coach_teamup_duplicates() TO authenticated;

--
-- Name: FUNCTION coach_teamup_history(p_customer uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_teamup_history(p_customer uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_teamup_history(p_customer uuid) TO authenticated;
GRANT ALL ON FUNCTION public.coach_teamup_history(p_customer uuid) TO service_role;

--
-- Name: FUNCTION coach_teamup_import(p_kind text, p_rows jsonb, p_replace boolean, p_file text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_teamup_import(p_kind text, p_rows jsonb, p_replace boolean, p_file text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_teamup_import(p_kind text, p_rows jsonb, p_replace boolean, p_file text) TO service_role;

--
-- Name: FUNCTION coach_teamup_import_begin(p_files jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_teamup_import_begin(p_files jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_teamup_import_begin(p_files jsonb) TO service_role;
GRANT ALL ON FUNCTION public.coach_teamup_import_begin(p_files jsonb) TO authenticated;

--
-- Name: FUNCTION coach_teamup_import_chunk(p_run uuid, p_kind text, p_chunk integer, p_rows jsonb, p_file text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_teamup_import_chunk(p_run uuid, p_kind text, p_chunk integer, p_rows jsonb, p_file text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_teamup_import_chunk(p_run uuid, p_kind text, p_chunk integer, p_rows jsonb, p_file text) TO service_role;
GRANT ALL ON FUNCTION public.coach_teamup_import_chunk(p_run uuid, p_kind text, p_chunk integer, p_rows jsonb, p_file text) TO authenticated;

--
-- Name: FUNCTION coach_teamup_import_fail(p_run uuid, p_error text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_teamup_import_fail(p_run uuid, p_error text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_teamup_import_fail(p_run uuid, p_error text) TO service_role;
GRANT ALL ON FUNCTION public.coach_teamup_import_fail(p_run uuid, p_error text) TO authenticated;

--
-- Name: FUNCTION coach_teamup_import_publish(p_run uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_teamup_import_publish(p_run uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_teamup_import_publish(p_run uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_teamup_import_publish(p_run uuid) TO authenticated;

--
-- Name: FUNCTION coach_teamup_import_status(p_run uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_teamup_import_status(p_run uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_teamup_import_status(p_run uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_teamup_import_status(p_run uuid) TO authenticated;

--
-- Name: FUNCTION coach_teamup_link(p_customer uuid, p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_teamup_link(p_customer uuid, p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_teamup_link(p_customer uuid, p_user uuid) TO authenticated;
GRANT ALL ON FUNCTION public.coach_teamup_link(p_customer uuid, p_user uuid) TO service_role;

--
-- Name: FUNCTION coach_teamup_match_registrations(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_teamup_match_registrations() FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_teamup_match_registrations() TO authenticated;
GRANT ALL ON FUNCTION public.coach_teamup_match_registrations() TO service_role;

--
-- Name: FUNCTION coach_teamup_merge(p_a uuid, p_b uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_teamup_merge(p_a uuid, p_b uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_teamup_merge(p_a uuid, p_b uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_teamup_merge(p_a uuid, p_b uuid) TO authenticated;

--
-- Name: FUNCTION coach_teamup_not_same(p_a uuid, p_b uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_teamup_not_same(p_a uuid, p_b uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_teamup_not_same(p_a uuid, p_b uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_teamup_not_same(p_a uuid, p_b uuid) TO authenticated;

--
-- Name: FUNCTION coach_teamup_people(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_teamup_people() FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_teamup_people() TO service_role;
GRANT ALL ON FUNCTION public.coach_teamup_people() TO authenticated;

--
-- Name: FUNCTION coach_teamup_set_email(p_customer uuid, p_email text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_teamup_set_email(p_customer uuid, p_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_teamup_set_email(p_customer uuid, p_email text) TO authenticated;
GRANT ALL ON FUNCTION public.coach_teamup_set_email(p_customer uuid, p_email text) TO service_role;

--
-- Name: FUNCTION coach_teamup_summary(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_teamup_summary() FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_teamup_summary() TO authenticated;
GRANT ALL ON FUNCTION public.coach_teamup_summary() TO service_role;

--
-- Name: FUNCTION coach_teamup_sync(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_teamup_sync() FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_teamup_sync() TO authenticated;
GRANT ALL ON FUNCTION public.coach_teamup_sync() TO service_role;

--
-- Name: FUNCTION coach_teamup_unlink(p_customer uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_teamup_unlink(p_customer uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_teamup_unlink(p_customer uuid) TO authenticated;
GRANT ALL ON FUNCTION public.coach_teamup_unlink(p_customer uuid) TO service_role;

--
-- Name: FUNCTION coach_usaw_warnings(p_practices uuid[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_usaw_warnings(p_practices uuid[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_usaw_warnings(p_practices uuid[]) TO authenticated;
GRANT ALL ON FUNCTION public.coach_usaw_warnings(p_practices uuid[]) TO service_role;

--
-- Name: FUNCTION coach_usawp_answer(p_run uuid, p_person integer, p_kind text, p_id uuid, p_answer text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_usawp_answer(p_run uuid, p_person integer, p_kind text, p_id uuid, p_answer text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_usawp_answer(p_run uuid, p_person integer, p_kind text, p_id uuid, p_answer text) TO service_role;
GRANT ALL ON FUNCTION public.coach_usawp_answer(p_run uuid, p_person integer, p_kind text, p_id uuid, p_answer text) TO authenticated;

--
-- Name: FUNCTION coach_usawp_answers(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_usawp_answers() FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_usawp_answers() TO service_role;
GRANT ALL ON FUNCTION public.coach_usawp_answers() TO authenticated;

--
-- Name: FUNCTION coach_usawp_apply(p_run uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_usawp_apply(p_run uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_usawp_apply(p_run uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_usawp_apply(p_run uuid) TO authenticated;

--
-- Name: FUNCTION coach_usawp_last(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_usawp_last() FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_usawp_last() TO service_role;
GRANT ALL ON FUNCTION public.coach_usawp_last() TO authenticated;

--
-- Name: FUNCTION coach_usawp_preview(p_run uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_usawp_preview(p_run uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_usawp_preview(p_run uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_usawp_preview(p_run uuid) TO authenticated;

--
-- Name: FUNCTION coach_usawp_stage(p_file text, p_rows jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_usawp_stage(p_file text, p_rows jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_usawp_stage(p_file text, p_rows jsonb) TO service_role;
GRANT ALL ON FUNCTION public.coach_usawp_stage(p_file text, p_rows jsonb) TO authenticated;

--
-- Name: FUNCTION coach_usawp_undo(p_answer uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_usawp_undo(p_answer uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_usawp_undo(p_answer uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_usawp_undo(p_answer uuid) TO authenticated;

--
-- Name: FUNCTION coach_waive_owed(p_signup uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.coach_waive_owed(p_signup uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.coach_waive_owed(p_signup uuid) TO service_role;
GRANT ALL ON FUNCTION public.coach_waive_owed(p_signup uuid) TO authenticated;

--
-- Name: TABLE discount_codes; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.discount_codes TO service_role;

--
-- Name: FUNCTION code_live_at(c public.discount_codes, p_at timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.code_live_at(c public.discount_codes, p_at timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.code_live_at(c public.discount_codes, p_at timestamp with time zone) TO service_role;

--
-- Name: TABLE memberships; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.memberships TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.memberships TO authenticated;
GRANT ALL ON TABLE public.memberships TO service_role;

--
-- Name: FUNCTION code_membership_action(m public.memberships); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.code_membership_action(m public.memberships) FROM PUBLIC;
GRANT ALL ON FUNCTION public.code_membership_action(m public.memberships) TO service_role;

--
-- Name: FUNCTION code_summary(c public.discount_codes); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.code_summary(c public.discount_codes) FROM PUBLIC;
GRANT ALL ON FUNCTION public.code_summary(c public.discount_codes) TO service_role;

--
-- Name: FUNCTION code_uses(p_code uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.code_uses(p_code uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.code_uses(p_code uuid) TO service_role;

--
-- Name: FUNCTION complete_pack_purchase(p_purchase uuid, p_intent text, p_session text, p_amount integer, p_receipt text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.complete_pack_purchase(p_purchase uuid, p_intent text, p_session text, p_amount integer, p_receipt text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.complete_pack_purchase(p_purchase uuid, p_intent text, p_session text, p_amount integer, p_receipt text) TO service_role;

--
-- Name: FUNCTION complete_tournament_payment(p_payment uuid, p_intent text, p_session text, p_amount integer, p_receipt text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.complete_tournament_payment(p_payment uuid, p_intent text, p_session text, p_amount integer, p_receipt text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.complete_tournament_payment(p_payment uuid, p_intent text, p_session text, p_amount integer, p_receipt text) TO service_role;

--
-- Name: FUNCTION confirm_my_profile(p jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.confirm_my_profile(p jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.confirm_my_profile(p jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.confirm_my_profile(p jsonb) TO service_role;

--
-- Name: FUNCTION confirm_paid(p_signup uuid, p_intent text, p_session text, p_amount integer, p_receipt text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.confirm_paid(p_signup uuid, p_intent text, p_session text, p_amount integer, p_receipt text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.confirm_paid(p_signup uuid, p_intent text, p_session text, p_amount integer, p_receipt text) TO service_role;

--
-- Name: FUNCTION counting_minutes(p_from timestamp with time zone, p_to timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.counting_minutes(p_from timestamp with time zone, p_to timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.counting_minutes(p_from timestamp with time zone, p_to timestamp with time zone) TO service_role;

--
-- Name: FUNCTION credit_for(p_user uuid, p_kind text, p_start timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.credit_for(p_user uuid, p_kind text, p_start timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.credit_for(p_user uuid, p_kind text, p_start timestamp with time zone) TO service_role;

--
-- Name: FUNCTION credit_toward(p_user uuid, p_practice uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.credit_toward(p_user uuid, p_practice uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.credit_toward(p_user uuid, p_practice uuid) TO service_role;

--
-- Name: FUNCTION credits_left(p_credit uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.credits_left(p_credit uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.credits_left(p_credit uuid) TO service_role;

--
-- Name: FUNCTION crypt(text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.crypt(text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.crypt(text, text) TO service_role;

--
-- Name: FUNCTION current_actor(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.current_actor() FROM PUBLIC;
GRANT ALL ON FUNCTION public.current_actor() TO service_role;

--
-- Name: FUNCTION database_bytes(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.database_bytes() FROM PUBLIC;

--
-- Name: FUNCTION dearmor(text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.dearmor(text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.dearmor(text) TO service_role;

--
-- Name: FUNCTION decrypt(bytea, bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.decrypt(bytea, bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.decrypt(bytea, bytea, text) TO service_role;

--
-- Name: FUNCTION decrypt_iv(bytea, bytea, bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.decrypt_iv(bytea, bytea, bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.decrypt_iv(bytea, bytea, bytea, text) TO service_role;

--
-- Name: FUNCTION describe_changes(o jsonb, n jsonb, labels jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.describe_changes(o jsonb, n jsonb, labels jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.describe_changes(o jsonb, n jsonb, labels jsonb) TO service_role;

--
-- Name: FUNCTION describe_value(k text, v jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.describe_value(k text, v jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.describe_value(k text, v jsonb) TO service_role;

--
-- Name: FUNCTION digest(bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.digest(bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.digest(bytea, text) TO service_role;

--
-- Name: FUNCTION digest(text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.digest(text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.digest(text, text) TO service_role;

--
-- Name: FUNCTION discount_subscription_actions(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.discount_subscription_actions() FROM PUBLIC;
GRANT ALL ON FUNCTION public.discount_subscription_actions() TO service_role;

--
-- Name: FUNCTION discounted(p_amount integer, p_percent integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.discounted(p_amount integer, p_percent integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.discounted(p_amount integer, p_percent integer) TO service_role;

--
-- Name: FUNCTION email_batch(p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.email_batch(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.email_batch(p_limit integer) TO service_role;

--
-- Name: FUNCTION email_done(p_id bigint, p_ok boolean, p_error text, p_permanent boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.email_done(p_id bigint, p_ok boolean, p_error text, p_permanent boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.email_done(p_id bigint, p_ok boolean, p_error text, p_permanent boolean) TO service_role;

--
-- Name: FUNCTION email_give_up_old(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.email_give_up_old() FROM PUBLIC;
GRANT ALL ON FUNCTION public.email_give_up_old() TO service_role;

--
-- Name: FUNCTION email_room(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.email_room() FROM PUBLIC;
GRANT ALL ON FUNCTION public.email_room() TO service_role;

--
-- Name: FUNCTION email_to_push(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.email_to_push() FROM PUBLIC;
GRANT ALL ON FUNCTION public.email_to_push() TO service_role;

--
-- Name: FUNCTION encrypt(bytea, bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.encrypt(bytea, bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.encrypt(bytea, bytea, text) TO service_role;

--
-- Name: FUNCTION encrypt_iv(bytea, bytea, bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.encrypt_iv(bytea, bytea, bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.encrypt_iv(bytea, bytea, bytea, text) TO service_role;

--
-- Name: FUNCTION expire_holds(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.expire_holds() FROM PUBLIC;
GRANT ALL ON FUNCTION public.expire_holds() TO service_role;

--
-- Name: FUNCTION expire_holds_before_pause(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.expire_holds_before_pause() FROM PUBLIC;

--
-- Name: FUNCTION expire_holds_signups(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.expire_holds_signups() FROM PUBLIC;
GRANT ALL ON FUNCTION public.expire_holds_signups() TO service_role;

--
-- Name: FUNCTION feature_defaults(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.feature_defaults() FROM PUBLIC;
GRANT ALL ON FUNCTION public.feature_defaults() TO service_role;

--
-- Name: FUNCTION feature_enabled(p_key text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.feature_enabled(p_key text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.feature_enabled(p_key text) TO service_role;

--
-- Name: FUNCTION fill_tournament(p_tournament uuid, p_skip_notice uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.fill_tournament(p_tournament uuid, p_skip_notice uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.fill_tournament(p_tournament uuid, p_skip_notice uuid) TO service_role;

--
-- Name: FUNCTION finish_coach_charge(p_attempt uuid, p_intent text, p_amount integer, p_receipt text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.finish_coach_charge(p_attempt uuid, p_intent text, p_amount integer, p_receipt text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.finish_coach_charge(p_attempt uuid, p_intent text, p_amount integer, p_receipt text) TO service_role;

--
-- Name: FUNCTION finish_expired_pack_checkout(p_purchase uuid, p_reservation uuid, p_session text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.finish_expired_pack_checkout(p_purchase uuid, p_reservation uuid, p_session text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.finish_expired_pack_checkout(p_purchase uuid, p_reservation uuid, p_session text) TO service_role;

--
-- Name: FUNCTION finish_membership_checkout_attempt(p_session text, p_status text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.finish_membership_checkout_attempt(p_session text, p_status text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.finish_membership_checkout_attempt(p_session text, p_status text) TO service_role;

--
-- Name: FUNCTION finish_recurring_checkout(p_user uuid, p_attempt uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.finish_recurring_checkout(p_user uuid, p_attempt uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.finish_recurring_checkout(p_user uuid, p_attempt uuid) TO service_role;

--
-- Name: FUNCTION fmt_money(p_cents integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.fmt_money(p_cents integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.fmt_money(p_cents integer) TO service_role;

--
-- Name: FUNCTION fmt_when(p timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.fmt_when(p timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.fmt_when(p timestamp with time zone) TO service_role;

--
-- Name: FUNCTION forget_closed_027(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.forget_closed_027() FROM PUBLIC;
GRANT ALL ON FUNCTION public.forget_closed_027() TO service_role;

--
-- Name: FUNCTION forget_closed_030(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.forget_closed_030() FROM PUBLIC;
GRANT ALL ON FUNCTION public.forget_closed_030() TO service_role;

--
-- Name: FUNCTION forget_closed_033(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.forget_closed_033() FROM PUBLIC;
GRANT ALL ON FUNCTION public.forget_closed_033() TO service_role;

--
-- Name: FUNCTION forget_closed_booking_checkouts(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.forget_closed_booking_checkouts() FROM PUBLIC;
GRANT ALL ON FUNCTION public.forget_closed_booking_checkouts() TO service_role;

--
-- Name: FUNCTION forget_closed_cap_numbers(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.forget_closed_cap_numbers() FROM PUBLIC;
GRANT ALL ON FUNCTION public.forget_closed_cap_numbers() TO service_role;

--
-- Name: FUNCTION forget_closed_recurring_checkout(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.forget_closed_recurring_checkout() FROM PUBLIC;
GRANT ALL ON FUNCTION public.forget_closed_recurring_checkout() TO service_role;

--
-- Name: FUNCTION forget_closed_skills(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.forget_closed_skills() FROM PUBLIC;
GRANT ALL ON FUNCTION public.forget_closed_skills() TO service_role;

--
-- Name: FUNCTION forget_closed_tournament_answers(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.forget_closed_tournament_answers() FROM PUBLIC;
GRANT ALL ON FUNCTION public.forget_closed_tournament_answers() TO service_role;

--
-- Name: FUNCTION gen_random_bytes(integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gen_random_bytes(integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.gen_random_bytes(integer) TO service_role;

--
-- Name: FUNCTION gen_random_uuid(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gen_random_uuid() FROM PUBLIC;
GRANT ALL ON FUNCTION public.gen_random_uuid() TO service_role;

--
-- Name: FUNCTION gen_salt(text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gen_salt(text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.gen_salt(text) TO service_role;

--
-- Name: FUNCTION gen_salt(text, integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.gen_salt(text, integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.gen_salt(text, integer) TO service_role;

--
-- Name: FUNCTION guard_bookings_pause(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.guard_bookings_pause() FROM PUBLIC;
GRANT ALL ON FUNCTION public.guard_bookings_pause() TO service_role;

--
-- Name: FUNCTION guard_features(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.guard_features() FROM PUBLIC;
GRANT ALL ON FUNCTION public.guard_features() TO service_role;

--
-- Name: FUNCTION guard_pack_credit(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.guard_pack_credit() FROM PUBLIC;
GRANT ALL ON FUNCTION public.guard_pack_credit() TO service_role;

--
-- Name: FUNCTION handle_new_user(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC;
GRANT ALL ON FUNCTION public.handle_new_user() TO service_role;

--
-- Name: FUNCTION history_for(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.history_for(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.history_for(p_user uuid) TO service_role;

--
-- Name: FUNCTION history_totals(p_sessions jsonb, p_payments jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.history_totals(p_sessions jsonb, p_payments jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.history_totals(p_sessions jsonb, p_payments jsonb) TO service_role;

--
-- Name: FUNCTION hmac(bytea, bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hmac(bytea, bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hmac(bytea, bytea, text) TO service_role;

--
-- Name: FUNCTION hmac(text, text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hmac(text, text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hmac(text, text, text) TO service_role;

--
-- Name: FUNCTION in_quiet(p_local timestamp without time zone, p_qs time without time zone, p_qe time without time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.in_quiet(p_local timestamp without time zone, p_qs time without time zone, p_qe time without time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.in_quiet(p_local timestamp without time zone, p_qs time without time zone, p_qe time without time zone) TO service_role;

--
-- Name: FUNCTION is_admin(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_admin() TO service_role;
GRANT ALL ON FUNCTION public.is_admin() TO authenticated;

--
-- Name: FUNCTION is_coach(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.is_coach() FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_coach() TO service_role;
GRANT ALL ON FUNCTION public.is_coach() TO authenticated;

--
-- Name: FUNCTION is_staff(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.is_staff() FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_staff() TO service_role;
GRANT ALL ON FUNCTION public.is_staff() TO authenticated;

--
-- Name: FUNCTION is_under_18(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.is_under_18(p_user uuid) FROM PUBLIC;

--
-- Name: FUNCTION join_problem(p_user uuid, p_practice uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.join_problem(p_user uuid, p_practice uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.join_problem(p_user uuid, p_practice uuid) TO service_role;

--
-- Name: FUNCTION link_checkout_invoice(p_invoice text, p_subscription text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.link_checkout_invoice(p_invoice text, p_subscription text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.link_checkout_invoice(p_invoice text, p_subscription text) TO service_role;

--
-- Name: FUNCTION link_subscription_checkout(p_user uuid, p_attempt uuid, p_sub text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.link_subscription_checkout(p_user uuid, p_attempt uuid, p_sub text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.link_subscription_checkout(p_user uuid, p_attempt uuid, p_sub text) TO service_role;

--
-- Name: FUNCTION lock_account_credit(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.lock_account_credit(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.lock_account_credit(p_user uuid) TO service_role;

--
-- Name: FUNCTION lock_member(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.lock_member(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.lock_member(p_user uuid) TO service_role;

--
-- Name: FUNCTION lock_membership_bucket(p_user uuid, p_start timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.lock_membership_bucket(p_user uuid, p_start timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.lock_membership_bucket(p_user uuid, p_start timestamp with time zone) TO service_role;

--
-- Name: FUNCTION lock_recurring_checkout(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.lock_recurring_checkout(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.lock_recurring_checkout(p_user uuid) TO service_role;

--
-- Name: FUNCTION log_action(p_actor uuid, p_action text, p_subject uuid, p_practice uuid, p_summary text, p_details jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.log_action(p_actor uuid, p_action text, p_subject uuid, p_practice uuid, p_summary text, p_details jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.log_action(p_actor uuid, p_action text, p_subject uuid, p_practice uuid, p_summary text, p_details jsonb) TO service_role;

--
-- Name: FUNCTION log_owed_charge(p_signup uuid, p_actor uuid, p_amount integer, p_card text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.log_owed_charge(p_signup uuid, p_actor uuid, p_amount integer, p_card text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.log_owed_charge(p_signup uuid, p_actor uuid, p_amount integer, p_card text) TO service_role;

--
-- Name: FUNCTION log_refund(p_payment uuid, p_actor uuid, p_amount integer, p_refund text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.log_refund(p_payment uuid, p_actor uuid, p_amount integer, p_refund text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.log_refund(p_payment uuid, p_actor uuid, p_amount integer, p_refund text) TO service_role;

--
-- Name: FUNCTION member_covers(p_user uuid, p_start timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.member_covers(p_user uuid, p_start timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.member_covers(p_user uuid, p_start timestamp with time zone) TO service_role;

--
-- Name: FUNCTION member_covers_at(p_user uuid, p_at timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.member_covers_at(p_user uuid, p_at timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.member_covers_at(p_user uuid, p_at timestamp with time zone) TO service_role;

--
-- Name: FUNCTION membership_activated(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.membership_activated(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.membership_activated(p_user uuid) TO service_role;

--
-- Name: FUNCTION membership_allowance(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.membership_allowance(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.membership_allowance(p_user uuid) TO service_role;

--
-- Name: FUNCTION membership_code_check(p_sub text, p_code uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.membership_code_check(p_sub text, p_code uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.membership_code_check(p_sub text, p_code uuid) TO service_role;

--
-- Name: FUNCTION membership_purchase_terms(p_user uuid, p_plan uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.membership_purchase_terms(p_user uuid, p_plan uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.membership_purchase_terms(p_user uuid, p_plan uuid) TO service_role;

--
-- Name: FUNCTION membership_terms_before_codes(p_user uuid, p_plan uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.membership_terms_before_codes(p_user uuid, p_plan uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.membership_terms_before_codes(p_user uuid, p_plan uuid) TO service_role;

--
-- Name: FUNCTION membership_used(p_user uuid, p_start timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.membership_used(p_user uuid, p_start timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.membership_used(p_user uuid, p_start timestamp with time zone) TO service_role;

--
-- Name: FUNCTION merge_checkout_refund_state(p_refund text, p_state text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.merge_checkout_refund_state(p_refund text, p_state text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.merge_checkout_refund_state(p_refund text, p_state text) TO service_role;

--
-- Name: FUNCTION missing_agreement(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.missing_agreement(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.missing_agreement(p_user uuid) TO service_role;

--
-- Name: FUNCTION my_account_closing(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_account_closing() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_account_closing() TO service_role;
GRANT ALL ON FUNCTION public.my_account_closing() TO authenticated;

--
-- Name: FUNCTION my_account_credit(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_account_credit() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_account_credit() TO service_role;
GRANT ALL ON FUNCTION public.my_account_credit() TO authenticated;

--
-- Name: FUNCTION my_cancellation_quote(p_signup uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_cancellation_quote(p_signup uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_cancellation_quote(p_signup uuid) TO service_role;
GRANT ALL ON FUNCTION public.my_cancellation_quote(p_signup uuid) TO authenticated;

--
-- Name: FUNCTION my_data(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_data() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_data() TO service_role;
GRANT ALL ON FUNCTION public.my_data() TO authenticated;

--
-- Name: FUNCTION my_data_before_credit(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_data_before_credit() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_data_before_credit() TO service_role;

--
-- Name: FUNCTION my_discount_code(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_discount_code() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_discount_code() TO service_role;
GRANT ALL ON FUNCTION public.my_discount_code() TO authenticated;

--
-- Name: FUNCTION my_history(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_history() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_history() TO service_role;
GRANT ALL ON FUNCTION public.my_history() TO authenticated;

--
-- Name: FUNCTION my_membership(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_membership() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_membership() TO service_role;
GRANT ALL ON FUNCTION public.my_membership() TO authenticated;

--
-- Name: FUNCTION my_membership_before_bank_failure(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_membership_before_bank_failure() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_membership_before_bank_failure() TO service_role;

--
-- Name: FUNCTION my_membership_before_pause(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_membership_before_pause() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_membership_before_pause() TO service_role;

--
-- Name: FUNCTION my_membership_terms(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_membership_terms() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_membership_terms() TO authenticated;
GRANT ALL ON FUNCTION public.my_membership_terms() TO service_role;

--
-- Name: FUNCTION my_owed(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_owed() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_owed() TO service_role;
GRANT ALL ON FUNCTION public.my_owed() TO authenticated;

--
-- Name: FUNCTION my_pack(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_pack() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_pack() TO service_role;
GRANT ALL ON FUNCTION public.my_pack() TO authenticated;

--
-- Name: FUNCTION my_plays(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_plays() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_plays() TO service_role;
GRANT ALL ON FUNCTION public.my_plays() TO authenticated;

--
-- Name: FUNCTION my_price(p_practice uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_price(p_practice uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_price(p_practice uuid) TO service_role;
GRANT ALL ON FUNCTION public.my_price(p_practice uuid) TO authenticated;

--
-- Name: FUNCTION my_prices(p_practices uuid[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_prices(p_practices uuid[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_prices(p_practices uuid[]) TO authenticated;
GRANT ALL ON FUNCTION public.my_prices(p_practices uuid[]) TO service_role;

--
-- Name: FUNCTION my_profile(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_profile() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_profile() TO service_role;
GRANT ALL ON FUNCTION public.my_profile() TO authenticated;

--
-- Name: FUNCTION my_season(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_season() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_season() TO service_role;
GRANT ALL ON FUNCTION public.my_season() TO authenticated;

--
-- Name: FUNCTION my_skills(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_skills() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_skills() TO service_role;
GRANT ALL ON FUNCTION public.my_skills() TO authenticated;

--
-- Name: FUNCTION my_teamup_history(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_teamup_history() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_teamup_history() TO authenticated;
GRANT ALL ON FUNCTION public.my_teamup_history() TO service_role;

--
-- Name: FUNCTION my_video_clips(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_video_clips() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_video_clips() TO service_role;
GRANT ALL ON FUNCTION public.my_video_clips() TO authenticated;

--
-- Name: FUNCTION on_auth_user_staff_invite(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.on_auth_user_staff_invite() FROM PUBLIC;
GRANT ALL ON FUNCTION public.on_auth_user_staff_invite() TO service_role;

--
-- Name: FUNCTION opens_for(p_user uuid, p_practice uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.opens_for(p_user uuid, p_practice uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.opens_for(p_user uuid, p_practice uuid) TO service_role;

--
-- Name: FUNCTION owed_charge(p_signup uuid, p_actor uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.owed_charge(p_signup uuid, p_actor uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.owed_charge(p_signup uuid, p_actor uuid) TO service_role;

--
-- Name: FUNCTION owed_label(p_signup uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.owed_label(p_signup uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.owed_label(p_signup uuid) TO service_role;

--
-- Name: FUNCTION owed_problem(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.owed_problem(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.owed_problem(p_user uuid) TO service_role;

--
-- Name: FUNCTION owes(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.owes(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.owes(p_user uuid) TO service_role;

--
-- Name: FUNCTION pacific_today(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pacific_today() FROM PUBLIC;
GRANT ALL ON FUNCTION public.pacific_today() TO service_role;

--
-- Name: FUNCTION pack_checkout_opened(p_purchase uuid, p_session text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pack_checkout_opened(p_purchase uuid, p_session text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pack_checkout_opened(p_purchase uuid, p_session text) TO service_role;

--
-- Name: FUNCTION pack_checkout_reconciliation(p_purchase uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pack_checkout_reconciliation(p_purchase uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pack_checkout_reconciliation(p_purchase uuid) TO service_role;

--
-- Name: FUNCTION pack_credit_back(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pack_credit_back() FROM PUBLIC;
GRANT ALL ON FUNCTION public.pack_credit_back() TO service_role;

--
-- Name: FUNCTION pack_label(p_sessions integer, p_bootcamp text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pack_label(p_sessions integer, p_bootcamp text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pack_label(p_sessions integer, p_bootcamp text) TO service_role;

--
-- Name: FUNCTION pack_owned(p_user uuid, p_bootcamp text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pack_owned(p_user uuid, p_bootcamp text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pack_owned(p_user uuid, p_bootcamp text) TO service_role;

--
-- Name: FUNCTION pack_paid(p_purchase uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pack_paid(p_purchase uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pack_paid(p_purchase uuid) TO service_role;

--
-- Name: FUNCTION pack_problem(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pack_problem(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pack_problem(p_user uuid) TO service_role;

--
-- Name: FUNCTION pack_refund_finish(p_purchase uuid, p_actor uuid, p_card integer, p_refund text, p_card_as_credit integer, p_credit integer, p_unused integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pack_refund_finish(p_purchase uuid, p_actor uuid, p_card integer, p_refund text, p_card_as_credit integer, p_credit integer, p_unused integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pack_refund_finish(p_purchase uuid, p_actor uuid, p_card integer, p_refund text, p_card_as_credit integer, p_credit integer, p_unused integer) TO service_role;

--
-- Name: FUNCTION pack_refund_plan(p_purchase uuid, p_actor uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pack_refund_plan(p_purchase uuid, p_actor uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pack_refund_plan(p_purchase uuid, p_actor uuid) TO service_role;

--
-- Name: FUNCTION pack_refund_quote(p_purchase uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pack_refund_quote(p_purchase uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pack_refund_quote(p_purchase uuid) TO service_role;

--
-- Name: FUNCTION pack_true_up(p_purchase uuid, p_card integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pack_true_up(p_purchase uuid, p_card integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pack_true_up(p_purchase uuid, p_card integer) TO service_role;

--
-- Name: FUNCTION pause_stripe_target(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pause_stripe_target(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pause_stripe_target(p_user uuid) TO service_role;

--
-- Name: FUNCTION paused_on(p_user uuid, p_at timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.paused_on(p_user uuid, p_at timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.paused_on(p_user uuid, p_at timestamp with time zone) TO service_role;

--
-- Name: FUNCTION pay_problem(p_signup uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pay_problem(p_signup uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pay_problem(p_signup uuid) TO service_role;

--
-- Name: FUNCTION person_name(p uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.person_name(p uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.person_name(p uuid) TO service_role;

--
-- Name: FUNCTION pgp_armor_headers(text, OUT key text, OUT value text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_armor_headers(text, OUT key text, OUT value text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pgp_armor_headers(text, OUT key text, OUT value text) TO service_role;

--
-- Name: FUNCTION pgp_key_id(bytea); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_key_id(bytea) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pgp_key_id(bytea) TO service_role;

--
-- Name: FUNCTION pgp_pub_decrypt(bytea, bytea); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_pub_decrypt(bytea, bytea) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pgp_pub_decrypt(bytea, bytea) TO service_role;

--
-- Name: FUNCTION pgp_pub_decrypt(bytea, bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_pub_decrypt(bytea, bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pgp_pub_decrypt(bytea, bytea, text) TO service_role;

--
-- Name: FUNCTION pgp_pub_decrypt(bytea, bytea, text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_pub_decrypt(bytea, bytea, text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pgp_pub_decrypt(bytea, bytea, text, text) TO service_role;

--
-- Name: FUNCTION pgp_pub_decrypt_bytea(bytea, bytea); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_pub_decrypt_bytea(bytea, bytea) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pgp_pub_decrypt_bytea(bytea, bytea) TO service_role;

--
-- Name: FUNCTION pgp_pub_decrypt_bytea(bytea, bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_pub_decrypt_bytea(bytea, bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pgp_pub_decrypt_bytea(bytea, bytea, text) TO service_role;

--
-- Name: FUNCTION pgp_pub_decrypt_bytea(bytea, bytea, text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_pub_decrypt_bytea(bytea, bytea, text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pgp_pub_decrypt_bytea(bytea, bytea, text, text) TO service_role;

--
-- Name: FUNCTION pgp_pub_encrypt(text, bytea); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_pub_encrypt(text, bytea) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pgp_pub_encrypt(text, bytea) TO service_role;

--
-- Name: FUNCTION pgp_pub_encrypt(text, bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_pub_encrypt(text, bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pgp_pub_encrypt(text, bytea, text) TO service_role;

--
-- Name: FUNCTION pgp_pub_encrypt_bytea(bytea, bytea); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_pub_encrypt_bytea(bytea, bytea) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pgp_pub_encrypt_bytea(bytea, bytea) TO service_role;

--
-- Name: FUNCTION pgp_pub_encrypt_bytea(bytea, bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_pub_encrypt_bytea(bytea, bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pgp_pub_encrypt_bytea(bytea, bytea, text) TO service_role;

--
-- Name: FUNCTION pgp_sym_decrypt(bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_sym_decrypt(bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pgp_sym_decrypt(bytea, text) TO service_role;

--
-- Name: FUNCTION pgp_sym_decrypt(bytea, text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_sym_decrypt(bytea, text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pgp_sym_decrypt(bytea, text, text) TO service_role;

--
-- Name: FUNCTION pgp_sym_decrypt_bytea(bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_sym_decrypt_bytea(bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pgp_sym_decrypt_bytea(bytea, text) TO service_role;

--
-- Name: FUNCTION pgp_sym_decrypt_bytea(bytea, text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_sym_decrypt_bytea(bytea, text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pgp_sym_decrypt_bytea(bytea, text, text) TO service_role;

--
-- Name: FUNCTION pgp_sym_encrypt(text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_sym_encrypt(text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pgp_sym_encrypt(text, text) TO service_role;

--
-- Name: FUNCTION pgp_sym_encrypt(text, text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_sym_encrypt(text, text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pgp_sym_encrypt(text, text, text) TO service_role;

--
-- Name: FUNCTION pgp_sym_encrypt_bytea(bytea, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_sym_encrypt_bytea(bytea, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pgp_sym_encrypt_bytea(bytea, text) TO service_role;

--
-- Name: FUNCTION pgp_sym_encrypt_bytea(bytea, text, text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pgp_sym_encrypt_bytea(bytea, text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pgp_sym_encrypt_bytea(bytea, text, text) TO service_role;

--
-- Name: FUNCTION play_details(p_play uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.play_details(p_play uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.play_details(p_play uuid) TO service_role;
GRANT ALL ON FUNCTION public.play_details(p_play uuid) TO authenticated;

--
-- Name: FUNCTION play_problem(p_body jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.play_problem(p_body jsonb) FROM PUBLIC;

--
-- Name: FUNCTION plural_minutes(p interval); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.plural_minutes(p interval) FROM PUBLIC;
GRANT ALL ON FUNCTION public.plural_minutes(p interval) TO service_role;

--
-- Name: FUNCTION plural_text(n integer, word text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.plural_text(n integer, word text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.plural_text(n integer, word text) TO service_role;

--
-- Name: FUNCTION practice_cancel_guard(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.practice_cancel_guard() FROM PUBLIC;
GRANT ALL ON FUNCTION public.practice_cancel_guard() TO service_role;

--
-- Name: FUNCTION practice_caps_raised(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.practice_caps_raised() FROM PUBLIC;
GRANT ALL ON FUNCTION public.practice_caps_raised() TO service_role;

--
-- Name: FUNCTION practice_card_summaries(p_practices uuid[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.practice_card_summaries(p_practices uuid[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.practice_card_summaries(p_practices uuid[]) TO service_role;
GRANT ALL ON FUNCTION public.practice_card_summaries(p_practices uuid[]) TO authenticated;

--
-- Name: FUNCTION practice_defaults(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.practice_defaults() FROM PUBLIC;
GRANT ALL ON FUNCTION public.practice_defaults() TO service_role;

--
-- Name: FUNCTION practice_limits(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.practice_limits() FROM PUBLIC;
GRANT ALL ON FUNCTION public.practice_limits() TO service_role;

--
-- Name: FUNCTION practice_no_delete(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.practice_no_delete() FROM PUBLIC;
GRANT ALL ON FUNCTION public.practice_no_delete() TO service_role;

--
-- Name: FUNCTION practice_to_push(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.practice_to_push() FROM PUBLIC;
GRANT ALL ON FUNCTION public.practice_to_push() TO service_role;

--
-- Name: FUNCTION pricing_before_codes(p_user uuid, p_practice uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pricing_before_codes(p_user uuid, p_practice uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pricing_before_codes(p_user uuid, p_practice uuid) TO service_role;

--
-- Name: FUNCTION pricing_for(p_user uuid, p_practice uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.pricing_for(p_user uuid, p_practice uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pricing_for(p_user uuid, p_practice uuid) TO service_role;

--
-- Name: FUNCTION process_teamup_import_queue(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.process_teamup_import_queue() FROM PUBLIC;
GRANT ALL ON FUNCTION public.process_teamup_import_queue() TO service_role;

--
-- Name: FUNCTION profile_adults_only(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.profile_adults_only() FROM PUBLIC;

--
-- Name: FUNCTION profile_coc_accept(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.profile_coc_accept() FROM PUBLIC;
GRANT ALL ON FUNCTION public.profile_coc_accept() TO service_role;

--
-- Name: FUNCTION profile_delete_guard(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.profile_delete_guard() FROM PUBLIC;
GRANT ALL ON FUNCTION public.profile_delete_guard() TO service_role;

--
-- Name: FUNCTION profile_missing(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.profile_missing(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.profile_missing(p_user uuid) TO service_role;

--
-- Name: FUNCTION profile_problem(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.profile_problem(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.profile_problem(p_user uuid) TO service_role;

--
-- Name: FUNCTION promote_waitlist(p_practice uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.promote_waitlist(p_practice uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.promote_waitlist(p_practice uuid) TO service_role;

--
-- Name: FUNCTION promote_waitlist_before_pause(p_practice uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.promote_waitlist_before_pause(p_practice uuid) FROM PUBLIC;

--
-- Name: FUNCTION prune_app_errors(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.prune_app_errors() FROM PUBLIC;
GRANT ALL ON FUNCTION public.prune_app_errors() TO service_role;

--
-- Name: FUNCTION prune_booking_checkout_requests(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.prune_booking_checkout_requests() FROM PUBLIC;
GRANT ALL ON FUNCTION public.prune_booking_checkout_requests() TO service_role;

--
-- Name: FUNCTION prune_old_records(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.prune_old_records() FROM PUBLIC;

--
-- Name: FUNCTION prune_teamup_imports(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.prune_teamup_imports() FROM PUBLIC;
GRANT ALL ON FUNCTION public.prune_teamup_imports() TO service_role;

--
-- Name: FUNCTION public_schedule(p_days integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.public_schedule(p_days integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.public_schedule(p_days integer) TO service_role;
GRANT ALL ON FUNCTION public.public_schedule(p_days integer) TO anon;
GRANT ALL ON FUNCTION public.public_schedule(p_days integer) TO authenticated;

--
-- Name: FUNCTION push_batch(p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.push_batch(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.push_batch(p_limit integer) TO service_role;

--
-- Name: FUNCTION push_done(p_id bigint, p_ok boolean, p_error text, p_gone_endpoints text[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.push_done(p_id bigint, p_ok boolean, p_error text, p_gone_endpoints text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.push_done(p_id bigint, p_ok boolean, p_error text, p_gone_endpoints text[]) TO service_role;

--
-- Name: FUNCTION queue_email(p_user uuid, p_kind text, p_subject text, p_body text, p_practice uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.queue_email(p_user uuid, p_kind text, p_subject text, p_body text, p_practice uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.queue_email(p_user uuid, p_kind text, p_subject text, p_body text, p_practice uuid) TO service_role;

--
-- Name: FUNCTION queue_membership_reminders(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.queue_membership_reminders() FROM PUBLIC;
GRANT ALL ON FUNCTION public.queue_membership_reminders() TO service_role;

--
-- Name: FUNCTION queue_push(p_user uuid, p_kind text, p_title text, p_body text, p_url text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.queue_push(p_user uuid, p_kind text, p_title text, p_body text, p_url text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.queue_push(p_user uuid, p_kind text, p_title text, p_body text, p_url text) TO service_role;

--
-- Name: FUNCTION record_cancellation_refund_pending(p_signup uuid, p_intent text, p_refund text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_cancellation_refund_pending(p_signup uuid, p_intent text, p_refund text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_cancellation_refund_pending(p_signup uuid, p_intent text, p_refund text) TO service_role;

--
-- Name: FUNCTION record_discount_use(p_user uuid, p_customer text, p_code uuid, p_ref text, p_plan uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_discount_use(p_user uuid, p_customer text, p_code uuid, p_ref text, p_plan uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_discount_use(p_user uuid, p_customer text, p_code uuid, p_ref text, p_plan uuid) TO service_role;

--
-- Name: FUNCTION record_membership_checkout_refund(p_session text, p_refund text, p_state text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_membership_checkout_refund(p_session text, p_refund text, p_state text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_membership_checkout_refund(p_session text, p_refund text, p_state text) TO service_role;

--
-- Name: FUNCTION record_membership_invoice(p_user uuid, p_customer text, p_invoice text, p_amount integer, p_receipt text, p_description text, p_intent text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_membership_invoice(p_user uuid, p_customer text, p_invoice text, p_amount integer, p_receipt text, p_description text, p_intent text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_membership_invoice(p_user uuid, p_customer text, p_invoice text, p_amount integer, p_receipt text, p_description text, p_intent text) TO service_role;

--
-- Name: FUNCTION record_membership_once(p_user uuid, p_customer text, p_plan uuid, p_session text, p_intent text, p_amount integer, p_receipt text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_membership_once(p_user uuid, p_customer text, p_plan uuid, p_session text, p_intent text, p_amount integer, p_receipt text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_membership_once(p_user uuid, p_customer text, p_plan uuid, p_session text, p_intent text, p_amount integer, p_receipt text) TO service_role;

--
-- Name: FUNCTION record_money_check(p_since timestamp with time zone, p_days integer, p_charges jsonb, p_undelivered jsonb, p_ran_by uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_money_check(p_since timestamp with time zone, p_days integer, p_charges jsonb, p_undelivered jsonb, p_ran_by uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_money_check(p_since timestamp with time zone, p_days integer, p_charges jsonb, p_undelivered jsonb, p_ran_by uuid) TO service_role;

--
-- Name: FUNCTION record_pack_refund(p_purchase uuid, p_actor uuid, p_refund text, p_card integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_pack_refund(p_purchase uuid, p_actor uuid, p_refund text, p_card integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_pack_refund(p_purchase uuid, p_actor uuid, p_refund text, p_card integer) TO service_role;

--
-- Name: FUNCTION record_payment_failed(p_user uuid, p_customer text, p_invoice text, p_sub text, p_plan uuid, p_amount integer, p_attempts integer, p_next_attempt timestamp with time zone, p_reason text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_payment_failed(p_user uuid, p_customer text, p_invoice text, p_sub text, p_plan uuid, p_amount integer, p_attempts integer, p_next_attempt timestamp with time zone, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_payment_failed(p_user uuid, p_customer text, p_invoice text, p_sub text, p_plan uuid, p_amount integer, p_attempts integer, p_next_attempt timestamp with time zone, p_reason text) TO service_role;

--
-- Name: FUNCTION record_payment_refund(p_payment uuid, p_refund text, p_amount integer, p_request_id text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_payment_refund(p_payment uuid, p_refund text, p_amount integer, p_request_id text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_payment_refund(p_payment uuid, p_refund text, p_amount integer, p_request_id text) TO service_role;

--
-- Name: FUNCTION record_refund(p_signup uuid, p_refund text, p_amount integer, p_ok boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_refund(p_signup uuid, p_refund text, p_amount integer, p_ok boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_refund(p_signup uuid, p_refund text, p_amount integer, p_ok boolean) TO service_role;

--
-- Name: FUNCTION record_refund_failed(p_refund text, p_intent text, p_amount integer, p_reason text, p_meta jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_refund_failed(p_refund text, p_intent text, p_amount integer, p_reason text, p_meta jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_refund_failed(p_refund text, p_intent text, p_amount integer, p_reason text, p_meta jsonb) TO service_role;

--
-- Name: FUNCTION record_refund_for_intent(p_intent text, p_refund text, p_amount integer, p_request_id text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_refund_for_intent(p_intent text, p_refund text, p_amount integer, p_request_id text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_refund_for_intent(p_intent text, p_refund text, p_amount integer, p_request_id text) TO service_role;

--
-- Name: FUNCTION record_refund_refused(p_signup uuid, p_try integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_refund_refused(p_signup uuid, p_try integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_refund_refused(p_signup uuid, p_try integer) TO service_role;

--
-- Name: FUNCTION record_rejected_pack_checkout(p_purchase uuid, p_intent text, p_refund text, p_state text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_rejected_pack_checkout(p_purchase uuid, p_intent text, p_refund text, p_state text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_rejected_pack_checkout(p_purchase uuid, p_intent text, p_refund text, p_state text) TO service_role;

--
-- Name: FUNCTION record_signup_checkout_refund(p_session text, p_refund text, p_state text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_signup_checkout_refund(p_session text, p_refund text, p_state text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_signup_checkout_refund(p_session text, p_refund text, p_state text) TO service_role;

--
-- Name: FUNCTION record_treasurer_payout_days(p_start date, p_end date, p_live boolean, p_days jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_treasurer_payout_days(p_start date, p_end date, p_live boolean, p_days jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_treasurer_payout_days(p_start date, p_end date, p_live boolean, p_days jsonb) TO service_role;

--
-- Name: FUNCTION refund_failed_left(p_payment uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.refund_failed_left(p_payment uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.refund_failed_left(p_payment uuid) TO service_role;

--
-- Name: FUNCTION refund_failed_why(p_reason text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.refund_failed_why(p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.refund_failed_why(p_reason text) TO service_role;

--
-- Name: FUNCTION refunded_so_far(p_intent text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.refunded_so_far(p_intent text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.refunded_so_far(p_intent text) TO service_role;

--
-- Name: FUNCTION refunds_due(p_signup uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.refunds_due(p_signup uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.refunds_due(p_signup uuid) TO service_role;

--
-- Name: FUNCTION refuse_if_bookings_paused(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.refuse_if_bookings_paused() FROM PUBLIC;
GRANT ALL ON FUNCTION public.refuse_if_bookings_paused() TO service_role;

--
-- Name: FUNCTION refuse_tier_changes_when_off(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.refuse_tier_changes_when_off() FROM PUBLIC;
GRANT ALL ON FUNCTION public.refuse_tier_changes_when_off() TO service_role;

--
-- Name: FUNCTION rejected_pack_checkouts_settled(p_purchase uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.rejected_pack_checkouts_settled(p_purchase uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rejected_pack_checkouts_settled(p_purchase uuid) TO service_role;

--
-- Name: FUNCTION release_failed_pack_refund(p_purchase uuid, p_key text, p_refund text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.release_failed_pack_refund(p_purchase uuid, p_key text, p_refund text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.release_failed_pack_refund(p_purchase uuid, p_key text, p_refund text) TO service_role;

--
-- Name: FUNCTION release_uncreated_pack_checkout(p_purchase uuid, p_reservation uuid, p_actor uuid, p_stripe_case text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.release_uncreated_pack_checkout(p_purchase uuid, p_reservation uuid, p_actor uuid, p_stripe_case text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.release_uncreated_pack_checkout(p_purchase uuid, p_reservation uuid, p_actor uuid, p_stripe_case text) TO service_role;

--
-- Name: FUNCTION remove_push_subscription(p_endpoint text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.remove_push_subscription(p_endpoint text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.remove_push_subscription(p_endpoint text) TO service_role;
GRANT ALL ON FUNCTION public.remove_push_subscription(p_endpoint text) TO authenticated;

--
-- Name: FUNCTION report_app_error(p_kind text, p_message text, p_place text, p_screen text, p_build text, p_browser text, p_details text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.report_app_error(p_kind text, p_message text, p_place text, p_screen text, p_build text, p_browser text, p_details text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.report_app_error(p_kind text, p_message text, p_place text, p_screen text, p_build text, p_browser text, p_details text) TO service_role;
GRANT ALL ON FUNCTION public.report_app_error(p_kind text, p_message text, p_place text, p_screen text, p_build text, p_browser text, p_details text) TO anon;
GRANT ALL ON FUNCTION public.report_app_error(p_kind text, p_message text, p_place text, p_screen text, p_build text, p_browser text, p_details text) TO authenticated;

--
-- Name: FUNCTION reprice_my_holds(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.reprice_my_holds(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.reprice_my_holds(p_user uuid) TO service_role;

--
-- Name: FUNCTION request_email_send(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.request_email_send() FROM PUBLIC;
GRANT ALL ON FUNCTION public.request_email_send() TO service_role;

--
-- Name: FUNCTION request_money_check(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.request_money_check() FROM PUBLIC;
GRANT ALL ON FUNCTION public.request_money_check() TO service_role;

--
-- Name: FUNCTION request_push_send(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.request_push_send() FROM PUBLIC;
GRANT ALL ON FUNCTION public.request_push_send() TO service_role;

--
-- Name: FUNCTION request_refund_send(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.request_refund_send() FROM PUBLIC;
GRANT ALL ON FUNCTION public.request_refund_send() TO service_role;

--
-- Name: FUNCTION reserve_booking_checkout(p_kind text, p_booking uuid, p_params jsonb, p_expired text, p_uncreated uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.reserve_booking_checkout(p_kind text, p_booking uuid, p_params jsonb, p_expired text, p_uncreated uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.reserve_booking_checkout(p_kind text, p_booking uuid, p_params jsonb, p_expired text, p_uncreated uuid) TO service_role;

--
-- Name: FUNCTION reserve_booking_checkout_before_pause(p_kind text, p_booking uuid, p_params jsonb, p_expired text, p_uncreated uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.reserve_booking_checkout_before_pause(p_kind text, p_booking uuid, p_params jsonb, p_expired text, p_uncreated uuid) FROM PUBLIC;

--
-- Name: FUNCTION reserve_coach_charge(p_signup uuid, p_actor uuid, p_customer text, p_card_id text, p_card text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.reserve_coach_charge(p_signup uuid, p_actor uuid, p_customer text, p_card_id text, p_card text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.reserve_coach_charge(p_signup uuid, p_actor uuid, p_customer text, p_card_id text, p_card text) TO service_role;

--
-- Name: FUNCTION reserve_recurring_checkout(p_user uuid, p_plan uuid, p_terms jsonb, p_params jsonb, p_replace uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.reserve_recurring_checkout(p_user uuid, p_plan uuid, p_terms jsonb, p_params jsonb, p_replace uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.reserve_recurring_checkout(p_user uuid, p_plan uuid, p_terms jsonb, p_params jsonb, p_replace uuid) TO service_role;

--
-- Name: FUNCTION reserve_recurring_checkout_before_pause(p_user uuid, p_plan uuid, p_terms jsonb, p_params jsonb, p_replace uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.reserve_recurring_checkout_before_pause(p_user uuid, p_plan uuid, p_terms jsonb, p_params jsonb, p_replace uuid) FROM PUBLIC;

--
-- Name: FUNCTION reset_closed_member_status(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.reset_closed_member_status() FROM PUBLIC;
GRANT ALL ON FUNCTION public.reset_closed_member_status() TO service_role;

--
-- Name: FUNCTION reset_practice_teams(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.reset_practice_teams() FROM PUBLIC;
GRANT ALL ON FUNCTION public.reset_practice_teams() TO service_role;

--
-- Name: FUNCTION run_tournament_payments(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.run_tournament_payments() FROM PUBLIC;

--
-- Name: FUNCTION save_booking_checkout(p_kind text, p_booking uuid, p_reservation uuid, p_session text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.save_booking_checkout(p_kind text, p_booking uuid, p_reservation uuid, p_session text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_booking_checkout(p_kind text, p_booking uuid, p_reservation uuid, p_session text) TO service_role;

--
-- Name: FUNCTION save_coach_charge_refund(p_attempt uuid, p_refund text, p_status text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.save_coach_charge_refund(p_attempt uuid, p_refund text, p_status text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_coach_charge_refund(p_attempt uuid, p_refund text, p_status text) TO service_role;

--
-- Name: FUNCTION save_membership_checkout_attempt(p_user uuid, p_plan uuid, p_session text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.save_membership_checkout_attempt(p_user uuid, p_plan uuid, p_session text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_membership_checkout_attempt(p_user uuid, p_plan uuid, p_session text) TO service_role;

--
-- Name: FUNCTION save_my_cap_numbers(p_numbers text[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.save_my_cap_numbers(p_numbers text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_my_cap_numbers(p_numbers text[]) TO service_role;
GRANT ALL ON FUNCTION public.save_my_cap_numbers(p_numbers text[]) TO authenticated;

--
-- Name: FUNCTION save_push_subscription(p_endpoint text, p_p256dh text, p_auth text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text) TO service_role;
GRANT ALL ON FUNCTION public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text) TO authenticated;

--
-- Name: FUNCTION save_recurring_checkout(p_user uuid, p_attempt uuid, p_session text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.save_recurring_checkout(p_user uuid, p_attempt uuid, p_session text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_recurring_checkout(p_user uuid, p_attempt uuid, p_session text) TO service_role;

--
-- Name: FUNCTION save_signup_checkout(p_signup uuid, p_session text, p_intent text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.save_signup_checkout(p_signup uuid, p_session text, p_intent text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_signup_checkout(p_signup uuid, p_session text, p_intent text) TO service_role;

--
-- Name: FUNCTION saves_card(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.saves_card(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.saves_card(p_user uuid) TO service_role;

--
-- Name: FUNCTION season_for(p_user uuid, p_now timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.season_for(p_user uuid, p_now timestamp with time zone) FROM PUBLIC;

--
-- Name: FUNCTION self_check_in(p_practice uuid, p_code text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.self_check_in(p_practice uuid, p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.self_check_in(p_practice uuid, p_code text) TO service_role;
GRANT ALL ON FUNCTION public.self_check_in(p_practice uuid, p_code text) TO authenticated;

--
-- Name: FUNCTION send_tournament_refunds_soon(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.send_tournament_refunds_soon() FROM PUBLIC;

--
-- Name: FUNCTION session_label(p_practice uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.session_label(p_practice uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.session_label(p_practice uuid) TO service_role;

--
-- Name: FUNCTION set_actor(p_actor uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_actor(p_actor uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_actor(p_actor uuid) TO service_role;

--
-- Name: FUNCTION set_card_charge_ok(p_ok boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_card_charge_ok(p_ok boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_card_charge_ok(p_ok boolean) TO service_role;
GRANT ALL ON FUNCTION public.set_card_charge_ok(p_ok boolean) TO authenticated;

--
-- Name: FUNCTION set_my_discount_code(p_code text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_my_discount_code(p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_my_discount_code(p_code text) TO service_role;
GRANT ALL ON FUNCTION public.set_my_discount_code(p_code text) TO authenticated;

--
-- Name: FUNCTION set_my_member_status(p_status text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_my_member_status(p_status text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_my_member_status(p_status text) TO service_role;
GRANT ALL ON FUNCTION public.set_my_member_status(p_status text) TO authenticated;

--
-- Name: FUNCTION set_my_season_match(p_on boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_my_season_match(p_on boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_my_season_match(p_on boolean) TO service_role;
GRANT ALL ON FUNCTION public.set_my_season_match(p_on boolean) TO authenticated;

--
-- Name: FUNCTION set_my_season_notes(p_on boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_my_season_notes(p_on boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_my_season_notes(p_on boolean) TO service_role;
GRANT ALL ON FUNCTION public.set_my_season_notes(p_on boolean) TO authenticated;

--
-- Name: FUNCTION set_my_skill_status(p_skill text, p_status text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_my_skill_status(p_skill text, p_status text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_my_skill_status(p_skill text, p_status text) TO service_role;
GRANT ALL ON FUNCTION public.set_my_skill_status(p_skill text, p_status text) TO authenticated;

--
-- Name: FUNCTION settle_tournament_spot(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.settle_tournament_spot() FROM PUBLIC;

--
-- Name: FUNCTION shift_counting(p_at timestamp with time zone, p_minutes numeric); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.shift_counting(p_at timestamp with time zone, p_minutes numeric) FROM PUBLIC;
GRANT ALL ON FUNCTION public.shift_counting(p_at timestamp with time zone, p_minutes numeric) TO service_role;

--
-- Name: FUNCTION shift_membership_end(p_user uuid, p_days integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.shift_membership_end(p_user uuid, p_days integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.shift_membership_end(p_user uuid, p_days integer) TO service_role;

--
-- Name: FUNCTION signup_adults_only(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.signup_adults_only() FROM PUBLIC;

--
-- Name: FUNCTION signup_cancellation_matches(p_signup uuid, p_actor uuid, p_quote jsonb, p_session text, p_status text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.signup_cancellation_matches(p_signup uuid, p_actor uuid, p_quote jsonb, p_session text, p_status text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.signup_cancellation_matches(p_signup uuid, p_actor uuid, p_quote jsonb, p_session text, p_status text) TO service_role;

--
-- Name: FUNCTION signup_credit_back(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.signup_credit_back() FROM PUBLIC;
GRANT ALL ON FUNCTION public.signup_credit_back() TO service_role;

--
-- Name: FUNCTION signup_discount_code(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.signup_discount_code() FROM PUBLIC;
GRANT ALL ON FUNCTION public.signup_discount_code() TO service_role;

--
-- Name: FUNCTION signup_refund_owed(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.signup_refund_owed() FROM PUBLIC;
GRANT ALL ON FUNCTION public.signup_refund_owed() TO service_role;

--
-- Name: FUNCTION signups_goalie_no_team(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.signups_goalie_no_team() FROM PUBLIC;
GRANT ALL ON FUNCTION public.signups_goalie_no_team() TO service_role;

--
-- Name: FUNCTION spots_taken(p_practice uuid, p_role text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.spots_taken(p_practice uuid, p_role text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.spots_taken(p_practice uuid, p_role text) TO service_role;

--
-- Name: FUNCTION staff_check_in(p_signup uuid, p_here boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.staff_check_in(p_signup uuid, p_here boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.staff_check_in(p_signup uuid, p_here boolean) TO service_role;
GRANT ALL ON FUNCTION public.staff_check_in(p_signup uuid, p_here boolean) TO authenticated;

--
-- Name: FUNCTION staff_checkin_code(p_practice uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.staff_checkin_code(p_practice uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.staff_checkin_code(p_practice uuid) TO service_role;
GRANT ALL ON FUNCTION public.staff_checkin_code(p_practice uuid) TO authenticated;

--
-- Name: FUNCTION staff_find_players(p_query text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.staff_find_players(p_query text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.staff_find_players(p_query text) TO service_role;
GRANT ALL ON FUNCTION public.staff_find_players(p_query text) TO authenticated;

--
-- Name: FUNCTION staff_rank(r public.app_role); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.staff_rank(r public.app_role) FROM PUBLIC;
GRANT ALL ON FUNCTION public.staff_rank(r public.app_role) TO service_role;

--
-- Name: FUNCTION staff_roster(p_practices uuid[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.staff_roster(p_practices uuid[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.staff_roster(p_practices uuid[]) TO service_role;
GRANT ALL ON FUNCTION public.staff_roster(p_practices uuid[]) TO authenticated;

--
-- Name: FUNCTION staff_set_teams(p_teams jsonb, p_expected jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.staff_set_teams(p_teams jsonb, p_expected jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.staff_set_teams(p_teams jsonb, p_expected jsonb) TO service_role;
GRANT ALL ON FUNCTION public.staff_set_teams(p_teams jsonb, p_expected jsonb) TO authenticated;

--
-- Name: FUNCTION stamp_change(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.stamp_change() FROM PUBLIC;
GRANT ALL ON FUNCTION public.stamp_change() TO service_role;

--
-- Name: FUNCTION stamp_tournament_spot(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.stamp_tournament_spot() FROM PUBLIC;

--
-- Name: FUNCTION start_pack_purchase(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.start_pack_purchase(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.start_pack_purchase(p_user uuid) TO service_role;

--
-- Name: FUNCTION start_pack_purchase_before_pause(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.start_pack_purchase_before_pause(p_user uuid) FROM PUBLIC;

--
-- Name: FUNCTION start_tournament_payment(p_user uuid, p_tournament uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.start_tournament_payment(p_user uuid, p_tournament uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.start_tournament_payment(p_user uuid, p_tournament uuid) TO service_role;

--
-- Name: FUNCTION switch_role(p_signup uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.switch_role(p_signup uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.switch_role(p_signup uuid) TO service_role;
GRANT ALL ON FUNCTION public.switch_role(p_signup uuid) TO authenticated;

--
-- Name: FUNCTION switch_role_before_pause(p_signup uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.switch_role_before_pause(p_signup uuid) FROM PUBLIC;

--
-- Name: FUNCTION team_news_feed(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.team_news_feed() FROM PUBLIC;
GRANT ALL ON FUNCTION public.team_news_feed() TO service_role;
GRANT ALL ON FUNCTION public.team_news_feed() TO authenticated;

--
-- Name: FUNCTION teamup_credit_cents(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.teamup_credit_cents(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.teamup_credit_cents(p_user uuid) TO service_role;

--
-- Name: FUNCTION tell_admins(p_subject text, p_text text, p_phone boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.tell_admins(p_subject text, p_text text, p_phone boolean) FROM PUBLIC;

--
-- Name: FUNCTION tell_coaches(p_subject text, p_body text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.tell_coaches(p_subject text, p_body text) FROM PUBLIC;

--
-- Name: FUNCTION tell_coaches_spot_lost(p_tournament uuid, p_user uuid, p_role text, p_since timestamp with time zone, p_why text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.tell_coaches_spot_lost(p_tournament uuid, p_user uuid, p_role text, p_since timestamp with time zone, p_why text) FROM PUBLIC;

--
-- Name: FUNCTION tell_tournament_refund(p_payment uuid, p_why text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.tell_tournament_refund(p_payment uuid, p_why text) FROM PUBLIC;

--
-- Name: FUNCTION tell_tournament_spot(p_tournament uuid, p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.tell_tournament_spot(p_tournament uuid, p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.tell_tournament_spot(p_tournament uuid, p_user uuid) TO service_role;

--
-- Name: TABLE tiers; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,MAINTAIN,UPDATE ON TABLE public.tiers TO anon;
GRANT SELECT,INSERT,DELETE,MAINTAIN,UPDATE ON TABLE public.tiers TO authenticated;
GRANT ALL ON TABLE public.tiers TO service_role;

--
-- Name: FUNCTION tier_of(p_user uuid, p_at timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.tier_of(p_user uuid, p_at timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.tier_of(p_user uuid, p_at timestamp with time zone) TO service_role;

--
-- Name: TABLE tournaments; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.tournaments TO service_role;

--
-- Name: FUNCTION tournament_answers_open(t public.tournaments); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.tournament_answers_open(t public.tournaments) FROM PUBLIC;
GRANT ALL ON FUNCTION public.tournament_answers_open(t public.tournaments) TO service_role;

--
-- Name: FUNCTION tournament_calendar(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.tournament_calendar() FROM PUBLIC;
GRANT ALL ON FUNCTION public.tournament_calendar() TO service_role;
GRANT ALL ON FUNCTION public.tournament_calendar() TO authenticated;

--
-- Name: FUNCTION tournament_checkout_closed(p_payment uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.tournament_checkout_closed(p_payment uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.tournament_checkout_closed(p_payment uuid) TO service_role;

--
-- Name: FUNCTION tournament_checkouts_to_close(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.tournament_checkouts_to_close() FROM PUBLIC;
GRANT ALL ON FUNCTION public.tournament_checkouts_to_close() TO service_role;

--
-- Name: FUNCTION tournament_join_problem(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.tournament_join_problem(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.tournament_join_problem(p_user uuid) TO service_role;

--
-- Name: FUNCTION tournament_pay_by(t public.tournaments, p_spot_at timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.tournament_pay_by(t public.tournaments, p_spot_at timestamp with time zone) FROM PUBLIC;

--
-- Name: FUNCTION tournament_pay_line(p_tournament uuid, p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.tournament_pay_line(p_tournament uuid, p_user uuid) FROM PUBLIC;

--
-- Name: FUNCTION tournament_payable(t public.tournaments); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.tournament_payable(t public.tournaments) FROM PUBLIC;

--
-- Name: TABLE tournament_players; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.tournament_players TO service_role;

--
-- Name: FUNCTION tournament_payment_state(t public.tournaments, p public.tournament_players); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.tournament_payment_state(t public.tournaments, p public.tournament_players) FROM PUBLIC;

--
-- Name: FUNCTION tournament_refund_refused(p_payment uuid, p_try integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.tournament_refund_refused(p_payment uuid, p_try integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.tournament_refund_refused(p_payment uuid, p_try integer) TO service_role;

--
-- Name: FUNCTION tournament_refunds_due(p_payment uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.tournament_refunds_due(p_payment uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.tournament_refunds_due(p_payment uuid) TO service_role;

--
-- Name: FUNCTION tournament_rosters(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.tournament_rosters() FROM PUBLIC;
GRANT ALL ON FUNCTION public.tournament_rosters() TO service_role;
GRANT ALL ON FUNCTION public.tournament_rosters() TO authenticated;

--
-- Name: FUNCTION treasurer_check_range(p_start date, p_end date); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.treasurer_check_range(p_start date, p_end date) FROM PUBLIC;
GRANT ALL ON FUNCTION public.treasurer_check_range(p_start date, p_end date) TO service_role;

--
-- Name: FUNCTION true_up_credit(p_signup uuid, p_card integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.true_up_credit(p_signup uuid, p_card integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.true_up_credit(p_signup uuid, p_card integer) TO service_role;

--
-- Name: FUNCTION under_18(p_birthday date); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.under_18(p_birthday date) FROM PUBLIC;

--
-- Name: FUNCTION under_18_message(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.under_18_message() FROM PUBLIC;

--
-- Name: FUNCTION update_checkout_refund_state(p_refund text, p_state text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_checkout_refund_state(p_refund text, p_state text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_checkout_refund_state(p_refund text, p_state text) TO service_role;

--
-- Name: FUNCTION update_coach_charge_refund_status(p_refund text, p_status text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_coach_charge_refund_status(p_refund text, p_status text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_coach_charge_refund_status(p_refund text, p_status text) TO service_role;

--
-- Name: FUNCTION usable_code(p_user uuid, p_plan uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.usable_code(p_user uuid, p_plan uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.usable_code(p_user uuid, p_plan uuid) TO service_role;

--
-- Name: FUNCTION usaw_warning(p_user uuid, p_practice uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.usaw_warning(p_user uuid, p_practice uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.usaw_warning(p_user uuid, p_practice uuid) TO service_role;

--
-- Name: FUNCTION use_account_credit(p_signup uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.use_account_credit(p_signup uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.use_account_credit(p_signup uuid) TO service_role;

--
-- Name: FUNCTION user_for_stripe(p_user uuid, p_customer text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.user_for_stripe(p_user uuid, p_customer text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.user_for_stripe(p_user uuid, p_customer text) TO service_role;

--
-- Name: FUNCTION apply(p_customer uuid, p_user uuid); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.apply(p_customer uuid, p_user uuid) FROM PUBLIC;

--
-- Name: FUNCTION auto_link(); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.auto_link() FROM PUBLIC;

--
-- Name: FUNCTION base_class(p text); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.base_class(p text) FROM PUBLIC;

--
-- Name: FUNCTION cancelled_here(p_practice uuid, p_user uuid); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.cancelled_here(p_practice uuid, p_user uuid) FROM PUBLIC;

--
-- Name: FUNCTION class_kind(p text); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.class_kind(p text) FROM PUBLIC;

--
-- Name: FUNCTION clean_notes(t text); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.clean_notes(t text) FROM PUBLIC;

--
-- Name: FUNCTION closed_hash(p text); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.closed_hash(p text) FROM PUBLIC;

--
-- Name: FUNCTION day(t text); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.day(t text) FROM PUBLIC;

--
-- Name: FUNCTION drop_bad_emails(); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.drop_bad_emails() FROM PUBLIC;

--
-- Name: FUNCTION dupe_side(p_customer uuid); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.dupe_side(p_customer uuid) FROM PUBLIC;

--
-- Name: FUNCTION entitlements(p_customer uuid); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.entitlements(p_customer uuid) FROM PUBLIC;

--
-- Name: FUNCTION f(j jsonb, VARIADIC keys text[]); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.f(j jsonb, VARIADIC keys text[]) FROM PUBLIC;

--
-- Name: FUNCTION find_customer(p_email text); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.find_customer(p_email text) FROM PUBLIC;

--
-- Name: FUNCTION forget_aliases(); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.forget_aliases() FROM PUBLIC;

--
-- Name: FUNCTION history(p_customer uuid); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.history(p_customer uuid) FROM PUBLIC;

--
-- Name: FUNCTION history_parts(p_emails text[], p_user uuid); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.history_parts(p_emails text[], p_user uuid) FROM PUBLIC;

--
-- Name: FUNCTION import_worker_healthy(); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.import_worker_healthy() FROM PUBLIC;

--
-- Name: FUNCTION is_closed(p_email text, p_fingerprint text); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.is_closed(p_email text, p_fingerprint text) FROM PUBLIC;

--
-- Name: FUNCTION link(p_customer uuid, p_user uuid, p_by uuid); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.link(p_customer uuid, p_user uuid, p_by uuid) FROM PUBLIC;

--
-- Name: FUNCTION local_ts(p_date text, p_time text); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.local_ts(p_date text, p_time text) FROM PUBLIC;

--
-- Name: FUNCTION match_registrations(); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.match_registrations() FROM PUBLIC;

--
-- Name: FUNCTION merge(p_keep uuid, p_drop uuid); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.merge(p_keep uuid, p_drop uuid) FROM PUBLIC;

--
-- Name: FUNCTION money(t text); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.money(t text) FROM PUBLIC;

--
-- Name: FUNCTION nice_item(p text); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.nice_item(p text) FROM PUBLIC;

--
-- Name: FUNCTION nice_part(p text); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.nice_part(p text) FROM PUBLIC;

--
-- Name: FUNCTION no_email_owner(p_name text); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.no_email_owner(p_name text) FROM PUBLIC;

--
-- Name: FUNCTION norm_email(t text); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.norm_email(t text) FROM PUBLIC;

--
-- Name: FUNCTION norm_name(t text); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.norm_name(t text) FROM PUBLIC;

--
-- Name: FUNCTION normalize_row(p_kind text, r jsonb); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.normalize_row(p_kind text, r jsonb) FROM PUBLIC;

--
-- Name: FUNCTION on_auth_user(); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.on_auth_user() FROM PUBLIC;

--
-- Name: FUNCTION publish_import(p_run uuid); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.publish_import(p_run uuid) FROM PUBLIC;

--
-- Name: FUNCTION reserved(p_practice uuid, p_role text); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.reserved(p_practice uuid, p_role text) FROM PUBLIC;
GRANT ALL ON FUNCTION teamup.reserved(p_practice uuid, p_role text) TO authenticated;

--
-- Name: FUNCTION resolve_email(p_email text); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.resolve_email(p_email text) FROM PUBLIC;

--
-- Name: FUNCTION session_counts(p_user uuid, p_days integer); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.session_counts(p_user uuid, p_days integer) FROM PUBLIC;

--
-- Name: FUNCTION session_name(p text); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.session_name(p text) FROM PUBLIC;

--
-- Name: FUNCTION session_status(p_status text, p_starts timestamp with time zone); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.session_status(p_status text, p_starts timestamp with time zone) FROM PUBLIC;

--
-- Name: FUNCTION set_email(p_customer uuid, p_email text); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.set_email(p_customer uuid, p_email text) FROM PUBLIC;

--
-- Name: FUNCTION skip_closed(); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.skip_closed() FROM PUBLIC;

--
-- Name: FUNCTION ts(t text); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.ts(t text) FROM PUBLIC;

--
-- Name: FUNCTION upsert_customer(j jsonb, p_src text); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.upsert_customer(j jsonb, p_src text) FROM PUBLIC;

--
-- Name: FUNCTION yes(t text); Type: ACL; Schema: teamup; Owner: -
--

REVOKE ALL ON FUNCTION teamup.yes(t text) FROM PUBLIC;

--
-- Name: FUNCTION clear_status(); Type: ACL; Schema: usawp; Owner: -
--

REVOKE ALL ON FUNCTION usawp.clear_status() FROM PUBLIC;

--
-- Name: FUNCTION map_pronouns(t text); Type: ACL; Schema: usawp; Owner: -
--

REVOKE ALL ON FUNCTION usawp.map_pronouns(t text) FROM PUBLIC;

--
-- Name: FUNCTION match(p_run uuid); Type: ACL; Schema: usawp; Owner: -
--

REVOKE ALL ON FUNCTION usawp.match(p_run uuid) FROM PUBLIC;

--
-- Name: FUNCTION parse_date(t text); Type: ACL; Schema: usawp; Owner: -
--

REVOKE ALL ON FUNCTION usawp.parse_date(t text) FROM PUBLIC;

--
-- Name: FUNCTION people_live(p_run uuid); Type: ACL; Schema: usawp; Owner: -
--

REVOKE ALL ON FUNCTION usawp.people_live(p_run uuid) FROM PUBLIC;

--
-- Name: FUNCTION pick_membership(p_choice jsonb, p_pick text, p_number text, p_expires date, p_status text, p_birthday date); Type: ACL; Schema: usawp; Owner: -
--

REVOKE ALL ON FUNCTION usawp.pick_membership(p_choice jsonb, p_pick text, p_number text, p_expires date, p_status text, p_birthday date) FROM PUBLIC;

--
-- Name: FUNCTION remember_choice(p_profile uuid, p_choice jsonb, p_pick text, p_by uuid); Type: ACL; Schema: usawp; Owner: -
--

REVOKE ALL ON FUNCTION usawp.remember_choice(p_profile uuid, p_choice jsonb, p_pick text, p_by uuid) FROM PUBLIC;

--
-- Name: TABLE account_credit; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.account_credit TO service_role;
GRANT SELECT ON TABLE public.account_credit TO authenticated;

--
-- Name: SEQUENCE account_credit_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.account_credit_id_seq TO anon;
GRANT ALL ON SEQUENCE public.account_credit_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.account_credit_id_seq TO service_role;

--
-- Name: TABLE activity_log; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.activity_log TO service_role;

--
-- Name: SEQUENCE activity_log_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.activity_log_id_seq TO anon;
GRANT ALL ON SEQUENCE public.activity_log_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.activity_log_id_seq TO service_role;

--
-- Name: TABLE agreement_acceptances; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.agreement_acceptances TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.agreement_acceptances TO authenticated;
GRANT ALL ON TABLE public.agreement_acceptances TO service_role;

--
-- Name: TABLE current_agreements; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.current_agreements TO authenticated;
GRANT ALL ON TABLE public.current_agreements TO service_role;

--
-- Name: TABLE agreement_status; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.agreement_status TO authenticated;
GRANT ALL ON TABLE public.agreement_status TO service_role;

--
-- Name: TABLE app_errors; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.app_errors TO service_role;

--
-- Name: SEQUENCE app_errors_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.app_errors_id_seq TO anon;
GRANT ALL ON SEQUENCE public.app_errors_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.app_errors_id_seq TO service_role;

--
-- Name: TABLE app_health; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.app_health TO service_role;

--
-- Name: TABLE booking_checkout_reservations; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.booking_checkout_reservations TO service_role;

--
-- Name: TABLE checkin_codes; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.checkin_codes TO service_role;

--
-- Name: TABLE checkout_refund_states; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.checkout_refund_states TO service_role;

--
-- Name: TABLE club_alerts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.club_alerts TO service_role;
GRANT SELECT ON TABLE public.club_alerts TO anon;
GRANT SELECT ON TABLE public.club_alerts TO authenticated;

--
-- Name: TABLE coach_charge_attempts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.coach_charge_attempts TO service_role;

--
-- Name: TABLE coach_refund_attempts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.coach_refund_attempts TO service_role;

--
-- Name: TABLE discount_code_tries; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.discount_code_tries TO service_role;

--
-- Name: SEQUENCE discount_code_tries_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.discount_code_tries_id_seq TO anon;
GRANT ALL ON SEQUENCE public.discount_code_tries_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.discount_code_tries_id_seq TO service_role;

--
-- Name: TABLE discount_uses; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.discount_uses TO service_role;

--
-- Name: SEQUENCE discount_uses_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.discount_uses_id_seq TO anon;
GRANT ALL ON SEQUENCE public.discount_uses_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.discount_uses_id_seq TO service_role;

--
-- Name: TABLE email_outbox; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.email_outbox TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.email_outbox TO authenticated;
GRANT ALL ON TABLE public.email_outbox TO service_role;

--
-- Name: SEQUENCE email_outbox_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.email_outbox_id_seq TO anon;
GRANT ALL ON SEQUENCE public.email_outbox_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.email_outbox_id_seq TO service_role;

--
-- Name: TABLE invites; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,MAINTAIN,UPDATE ON TABLE public.invites TO anon;
GRANT SELECT,INSERT,DELETE,MAINTAIN,UPDATE ON TABLE public.invites TO authenticated;
GRANT ALL ON TABLE public.invites TO service_role;

--
-- Name: TABLE membership_checkout_attempts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.membership_checkout_attempts TO service_role;

--
-- Name: TABLE membership_pauses; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.membership_pauses TO service_role;

--
-- Name: TABLE money_check_reviewed; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.money_check_reviewed TO service_role;

--
-- Name: TABLE money_checks; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.money_checks TO service_role;

--
-- Name: SEQUENCE money_checks_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.money_checks_id_seq TO anon;
GRANT ALL ON SEQUENCE public.money_checks_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.money_checks_id_seq TO service_role;

--
-- Name: TABLE pack_purchases; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.pack_purchases TO service_role;

--
-- Name: TABLE payment_failures; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.payment_failures TO service_role;

--
-- Name: SEQUENCE payment_failures_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.payment_failures_id_seq TO anon;
GRANT ALL ON SEQUENCE public.payment_failures_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.payment_failures_id_seq TO service_role;

--
-- Name: TABLE payments; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,MAINTAIN ON TABLE public.payments TO anon;
GRANT SELECT,MAINTAIN ON TABLE public.payments TO authenticated;
GRANT ALL ON TABLE public.payments TO service_role;

--
-- Name: TABLE practices; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,MAINTAIN,UPDATE ON TABLE public.practices TO anon;
GRANT SELECT,INSERT,DELETE,MAINTAIN,UPDATE ON TABLE public.practices TO authenticated;
GRANT ALL ON TABLE public.practices TO service_role;

--
-- Name: TABLE payment_list; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.payment_list TO authenticated;
GRANT ALL ON TABLE public.payment_list TO service_role;

--
-- Name: SEQUENCE payments_receipt_no_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.payments_receipt_no_seq TO anon;
GRANT ALL ON SEQUENCE public.payments_receipt_no_seq TO authenticated;
GRANT ALL ON SEQUENCE public.payments_receipt_no_seq TO service_role;

--
-- Name: TABLE plans; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,MAINTAIN,UPDATE ON TABLE public.plans TO anon;
GRANT SELECT,INSERT,DELETE,MAINTAIN,UPDATE ON TABLE public.plans TO authenticated;
GRANT ALL ON TABLE public.plans TO service_role;

--
-- Name: TABLE player_cohorts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.player_cohorts TO service_role;
GRANT SELECT,INSERT,UPDATE ON TABLE public.player_cohorts TO authenticated;

--
-- Name: TABLE player_skill_notes; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.player_skill_notes TO service_role;

--
-- Name: TABLE player_skill_status; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.player_skill_status TO service_role;

--
-- Name: TABLE plays; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.plays TO service_role;

--
-- Name: TABLE practice_plays; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.practice_plays TO service_role;

--
-- Name: TABLE practice_roster; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.practice_roster TO authenticated;
GRANT ALL ON TABLE public.practice_roster TO service_role;

--
-- Name: TABLE practice_signup_counts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.practice_signup_counts TO authenticated;
GRANT ALL ON TABLE public.practice_signup_counts TO service_role;

--
-- Name: TABLE push_outbox; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.push_outbox TO service_role;

--
-- Name: SEQUENCE push_outbox_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.push_outbox_id_seq TO anon;
GRANT ALL ON SEQUENCE public.push_outbox_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.push_outbox_id_seq TO service_role;

--
-- Name: TABLE push_subscriptions; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.push_subscriptions TO service_role;

--
-- Name: SEQUENCE push_subscriptions_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.push_subscriptions_id_seq TO anon;
GRANT ALL ON SEQUENCE public.push_subscriptions_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.push_subscriptions_id_seq TO service_role;

--
-- Name: TABLE recurring_checkouts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.recurring_checkouts TO service_role;

--
-- Name: TABLE refund_failures; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.refund_failures TO service_role;

--
-- Name: TABLE rejected_pack_checkouts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.rejected_pack_checkouts TO service_role;

--
-- Name: TABLE settings; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,MAINTAIN,UPDATE ON TABLE public.settings TO anon;
GRANT SELECT,INSERT,DELETE,MAINTAIN,UPDATE ON TABLE public.settings TO authenticated;
GRANT ALL ON TABLE public.settings TO service_role;

--
-- Name: TABLE signup_checkout_attempts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.signup_checkout_attempts TO service_role;

--
-- Name: TABLE skills; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.skills TO service_role;

--
-- Name: TABLE staff_invites; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.staff_invites TO service_role;

--
-- Name: TABLE staff_notes; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.staff_notes TO service_role;

--
-- Name: TABLE team_news; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.team_news TO service_role;

--
-- Name: TABLE tournament_payments; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.tournament_payments TO service_role;

--
-- Name: TABLE treasurer_payout_days; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.treasurer_payout_days TO service_role;

--
-- Name: TABLE venues; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,MAINTAIN,UPDATE ON TABLE public.venues TO anon;
GRANT SELECT,INSERT,DELETE,MAINTAIN,UPDATE ON TABLE public.venues TO authenticated;
GRANT ALL ON TABLE public.venues TO service_role;

--
-- Name: TABLE video_clips; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.video_clips TO service_role;

--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;

--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;

--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT,INSERT,DELETE,MAINTAIN,UPDATE ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT,INSERT,DELETE,MAINTAIN,UPDATE ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO service_role;

--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: -; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE ALL ON FUNCTIONS FROM PUBLIC;

--
-- PostgreSQL database dump complete
--

