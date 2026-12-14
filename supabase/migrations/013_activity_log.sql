-- 013: coach activity log.
--
-- Who changed what, and when: every change a coach makes to practices, other people's signups, memberships, credits,
-- tiers and roles, settings, plans, venues, discount codes, agreements, invites and the TeamUp import, plus refunds
-- and saved-card charges. Coaches read it in Coach tools > Reports > Activity (coach_activity()).
--
-- How: triggers on those tables write a plain-English line when the person making the change is a coach acting on
-- something that isn't only their own (a coach signing themselves up is not logged). The person is auth.uid() for
-- changes made from the browser; edge functions acting for a coach with the service key say who through the
-- transaction setting app.actor (cancel_signup_db and cancel_practice_db set it from p_actor) or call log_refund /
-- log_owed_charge after Stripe succeeds. Changes nobody made by hand (Stripe webhooks, the hold timer) are not logged.
-- A logging problem never blocks the change itself: the trigger catches its own errors.
-- Personal details are never copied into the log: edits to someone's profile list which fields changed, not values.

create table if not exists public.activity_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor uuid,                         -- no foreign keys: the log outlives accounts and never holds a lock on them
  actor_name text not null default '',
  action text not null,
  subject_user uuid,
  subject_name text not null default '',
  practice_id uuid,
  summary text not null,
  details jsonb not null default '{}'::jsonb
);
create index if not exists activity_log_at_idx on public.activity_log (at desc);
create index if not exists activity_log_subject_idx on public.activity_log (subject_user, at desc);
alter table public.activity_log enable row level security;   -- no policies: coaches read it through coach_activity()
revoke all on public.activity_log from anon, authenticated;

create or replace function public.current_actor() returns uuid
language sql stable set search_path = public as $$
  select coalesce(nullif(current_setting('app.actor', true), '')::uuid, auth.uid());
$$;

create or replace function public.person_name(p uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select nullif(trim(first_name || ' ' || last_name), '') from public.profiles where id = p),
                  (select email from public.profiles where id = p), 'someone');
$$;

create or replace function public.fmt_money(p_cents int) returns text
language sql immutable set search_path = public as $$
  select case when p_cents is null then 'none'
              when p_cents % 100 = 0 then '$' || (p_cents / 100)::text
              else '$' || to_char(p_cents / 100.0, 'FM999990.00') end;
$$;

create or replace function public.fmt_when(p timestamptz) returns text
language sql stable set search_path = public as $$
  select case when p is null then 'none'
              else to_char(p at time zone 'America/Los_Angeles', 'Dy Mon FMDD, FMHH12:MI AM') end;
$$;

create or replace function public.log_action(p_actor uuid, p_action text, p_subject uuid, p_practice uuid, p_summary text,
                                             p_details jsonb default '{}'::jsonb) returns void
language sql security definer set search_path = public as $$
  insert into public.activity_log (actor, actor_name, action, subject_user, subject_name, practice_id, summary, details)
  values (p_actor, case when p_actor is null then '' else public.person_name(p_actor) end, p_action, p_subject,
          case when p_subject is null then '' else public.person_name(p_subject) end, p_practice, p_summary,
          coalesce(p_details, '{}'::jsonb));
$$;

create or replace function public.describe_value(k text, v jsonb) returns text
language plpgsql stable set search_path = public as $$
begin
  if v is null or v = 'null'::jsonb then return 'none'; end if;
  if k like '%\_cents' then return public.fmt_money((v #>> '{}')::int); end if;
  if k in ('starts_at', 'ends_at', 'opens_at', 'cancel_by', 'full_refund_by') then return public.fmt_when((v #>> '{}')::timestamptz); end if;
  if jsonb_typeof(v) = 'boolean' then return case when v = 'true'::jsonb then 'yes' else 'no' end; end if;
  if k like '%pct' or k = 'percent_off' then return (v #>> '{}') || '%'; end if;
  return left(v #>> '{}', 60);
end;
$$;

-- "field spots 13 → 14; note changed" for the labelled keys that differ. Other keys are internal and left out.
create or replace function public.describe_changes(o jsonb, n jsonb, labels jsonb) returns text
language sql stable set search_path = public as $$
  select string_agg((l.value #>> '{}') || case
      when l.key in ('note', 'body', 'statements', 'address', 'default_address', 'url', 'opens_by_tier', 'eligible_tiers',
                     'plan_ids', 'covers', 'description')
        then ' changed'
      else ' ' || public.describe_value(l.key, o -> l.key) || ' → ' || public.describe_value(l.key, n -> l.key) end,
    '; ' order by l.key)
  from jsonb_each(labels) l
  where (o -> l.key) is distinct from (n -> l.key);
$$;

create or replace function public.activity_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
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
  if not exists (select 1 from public.profiles where id = actor and role = 'coach') then return null; end if;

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
          case when n ->> 'role' = 'coach' then 'Made ' || who || ' a coach' else 'Made ' || who || ' a player (not a coach)' end);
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

do $$
declare t text;
begin
  foreach t in array array['public.practices', 'public.signups', 'public.profiles', 'public.memberships', 'public.credits',
                           'public.settings', 'public.plans', 'public.tiers', 'public.venues', 'public.discount_codes',
                           'public.agreements', 'public.invites', 'teamup.imports', 'teamup.customers'] loop
    execute format('drop trigger if exists zz_activity on %s', t);
    execute format('create trigger zz_activity after insert or update or delete on %s for each row execute function public.activity_trigger()', t);
  end loop;
end $$;

-- Edge functions acting for a coach with the service key: say who, so the triggers can log it.
create or replace function public.set_actor(p_actor uuid) returns void
language sql set search_path = public as $$
  select set_config('app.actor', coalesce(p_actor::text, ''), true);
$$;

-- Called by refund-payment after Stripe accepts a coach's refund. Once per Stripe refund.
create or replace function public.log_refund(p_payment uuid, p_actor uuid, p_amount int, p_refund text) returns void
language plpgsql security definer set search_path = public as $$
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

-- Called by charge-saved-card after the card is charged.
create or replace function public.log_owed_charge(p_signup uuid, p_actor uuid, p_amount int, p_card text) returns void
language plpgsql security definer set search_path = public as $$
declare s public.signups;
begin
  select * into s from public.signups where id = p_signup;
  if not found then return; end if;
  perform public.log_action(p_actor, 'card_charged', s.user_id, s.practice_id,
    'Charged ' || public.person_name(s.user_id) || '''s saved card ' || coalesce(p_card, '') || ' '
    || public.fmt_money(p_amount) || ' for ' || public.session_label(s.practice_id), jsonb_build_object('signup_id', p_signup));
end;
$$;

-- Coach tools: newest first; optionally one person's, or older than an id (paging).
create or replace function public.coach_activity(p_user uuid default null, p_before bigint default null, p_limit int default 200)
returns table (id bigint, at timestamptz, actor_name text, action text, subject_user uuid, subject_name text,
               practice_id uuid, summary text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
    select a.id, a.at, a.actor_name, a.action, a.subject_user, a.subject_name, a.practice_id, a.summary
    from public.activity_log a
    where (p_user is null or a.subject_user = p_user) and (p_before is null or a.id < p_before)
    order by a.id desc limit least(greatest(coalesce(p_limit, 200), 1), 1000);
end;
$$;

-- cancel_signup_db and cancel_practice_db run for a coach through edge functions: record who.
do $$
declare src text;
begin
  select pg_get_functiondef('public.cancel_signup_db(uuid, uuid, boolean)'::regprocedure) into src;
  if position('set_actor' in src) = 0 then
    execute regexp_replace(src, E'\nbegin\n', E'\nbegin\n  perform public.set_actor(p_actor);\n');
  end if;
  select pg_get_functiondef('public.cancel_practice_db(uuid, uuid)'::regprocedure) into src;
  if position('set_actor' in src) = 0 then
    execute regexp_replace(src, E'\nbegin\n', E'\nbegin\n  perform public.set_actor(p_actor);\n');
  end if;
end $$;

revoke all on function public.current_actor(), public.person_name(uuid), public.fmt_money(int), public.fmt_when(timestamptz),
  public.log_action(uuid, text, uuid, uuid, text, jsonb), public.describe_changes(jsonb, jsonb, jsonb),
  public.describe_value(text, jsonb), public.activity_trigger(), public.set_actor(uuid), public.log_refund(uuid, uuid, int, text),
  public.log_owed_charge(uuid, uuid, int, text), public.coach_activity(uuid, bigint, int)
  from public, anon, authenticated;
grant execute on function public.coach_activity(uuid, bigint, int) to authenticated;
grant execute on function public.log_refund(uuid, uuid, int, text), public.log_owed_charge(uuid, uuid, int, text),
  public.set_actor(uuid) to service_role;
