-- Players agree when they join that Tsunami can charge their saved card for a practice or event they come to without
-- signing up (James, Dec 31 2026). It was an optional setting on the Account page. It is an agreement like the code of
-- conduct, so agreement_acceptances keeps who agreed, when and to which version, and a new player's next booking waits
-- for it. Spots, waitlist places and check-in don't. Current players can agree if they like, until the day an admin
-- sets in Setup (settings.payment_agreement_all_from). Anyone who turned the old setting on keeps it.

alter table public.agreements drop constraint agreements_kind_check;
alter table public.agreements add constraint agreements_kind_check
  check (kind in ('code_of_conduct', 'usa_water_polo', 'privacy', 'team_culture_pledge', 'payment'));

insert into public.agreements (kind, version, title, statements, body, counts_from)
values ('payment', 1, 'Payment agreement',
  array['I''ll sign up and pay for every practice and event I come to. If I come without signing up, Tsunami can '
    'charge what I owe to my saved card.'],
  'If you come without signing up, someone from the club adds you to that practice or event. Tsunami can then '
    'charge your saved card for it.'
  || E'\n\n' || 'You pay the usual price for that practice or event. If your membership or a credit covers it, '
    'your card isn''t charged. You get an email receipt each time.'
  || E'\n\n' || 'Tsunami charges the card on your membership, or else the last card you saved by paying in the '
    'app. If you don''t have a saved card, we''ll email you a link to pay.'
  || E'\n\n' || 'You can take this back on your Account page at any time. If the club requires you to agree, you''d '
    'need to agree again before you book another practice.',
  1);

comment on column public.profiles.card_charge_ok_at is
  'When the player agreed that Tsunami can charge their saved card for what they come to without signing up: by the '
    'payment agreement, or before it by the setting it replaced. Null: not agreed, or taken back.';

alter table public.settings add column payment_agreement_all_from date;
comment on column public.settings.payment_agreement_all_from is
  'From this day current players must accept the payment agreement before they book, as new players do. Null: they can '
    'choose.';

create function public.log_payment_agreement_setting() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
declare actor uuid := public.current_actor(); changes text;
begin
  if actor is null then return null; end if;
  changes := public.describe_changes(to_jsonb(old), to_jsonb(new),
    '{"payment_agreement_all_from": "current players must accept the payment agreement from"}');
  if changes is not null then
    perform public.log_action(actor, 'settings', null, null, 'Changed settings: ' || changes);
  end if;
  return null;
end;
$$;
revoke all on function public.log_payment_agreement_setting() from public, anon, authenticated;
create trigger log_payment_agreement_setting after update of payment_agreement_all_from on public.settings
  for each row execute function public.log_payment_agreement_setting();

-- New players must accept it. A current player is anyone who had an account before the agreement came out, is
-- connected to their TeamUp record, or was marked as not a new player by an admin on the Members page.
create function public.payment_agreement_required(p_user uuid) returns boolean
    language sql stable security definer
    set search_path to ''
    as $$
  select coalesce((select st.payment_agreement_all_from <= public.pacific_today() from public.settings st
      where st.id = 1), false)
    or not exists (select 1 from public.profiles p where p.id = p_user and (
      p.new_player is false
      or p.created_at < (select min(a.published_at) from public.agreements a where a.kind = 'payment')
      or exists (select 1 from teamup.customers c where c.linked_user = p.id)));
$$;
revoke all on function public.payment_agreement_required(uuid) from public, anon, authenticated;

create function public.my_payment_agreement_required() returns boolean
    language sql stable security definer
    set search_path to ''
    as $$
  select public.payment_agreement_required((select auth.uid()));
$$;
revoke all on function public.my_payment_agreement_required() from public, anon;
grant execute on function public.my_payment_agreement_required() to authenticated;

create or replace function public.missing_agreement(p_user uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select a.kind from public.current_agreements a
  where a.kind in ('code_of_conduct', 'payment', 'usa_water_polo')
    and not exists (select 1 from public.agreement_acceptances x join public.agreements b on b.id = x.agreement_id
                    where x.user_id = p_user and b.kind = a.kind and b.version between a.counts_from and a.version)
    and (a.kind <> 'payment' or public.payment_agreement_required(p_user))
  order by a.kind limit 1;
$$;

create or replace function public.join_problem(p_user uuid, p_practice uuid) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare pr public.practices; t public.tiers; coach boolean; invited boolean; missing text; names text; owed text;
  dropins jsonb;
begin
  select * into pr from public.practices where id = p_practice;
  t := public.tier_of(p_user, pr.starts_at);
  if t.id is not null and not t.can_sign_up then return 'Your account cannot sign up right now. Talk to a coach.';
    end if;
  coach := exists (select 1 from public.profiles where id = p_user and role = 'admin');
  invited := exists (select 1 from public.invites where practice_id = p_practice and user_id = p_user);
  if not coach and not invited then
    if pr.eligibility = 'invite' then return 'This is invite only.'; end if;
    if pr.eligibility = 'tiers' and (t.id is null or not (t.id = any (pr.eligible_tiers))) then
      select string_agg(name, ', ' order by sort) into names from public.tiers where id = any (pr.eligible_tiers);
      return 'This is open to ' || coalesce(names, 'invited players') || ' only.';
    end if;
    if public.cohort_limit(p_user, p_practice) = 'only' then
      select public.cohort_name(c.cohort) into names from public.player_cohorts c where c.user_id = p_user;
      return 'This practice is for ' || public.cohort_name(pr.cohort) || ' only. '
        || coalesce('You''re in ' || names || '.', 'You don''t have a cohort yet, so ask a coach to set one.');
    end if;
    if now() < public.opens_for(p_user, p_practice) then return 'Signups have not opened yet.'; end if;
  end if;
  if not invited then
    missing := public.new_account_problem(p_user, pr.starts_at);
    if missing is not null then return missing; end if;
  end if;
  owed := public.owed_problem(p_user);   -- Keep the block from 022 for unpaid sessions.
  if owed is not null then return owed; end if;
  if (public.missing_agreement(p_user) is not null or public.profile_problem(p_user) is not null)
      and public.can_hold_first_spot(p_user, p_practice) then
    if cardinality(public.first_spot_missing(p_user)) = 0
        and exists (select 1 from public.profiles f where f.id = p_user and f.first_spot_at is not null) then
      return null;
    end if;
    return 'Add your name, phone number and an emergency contact to hold your first spot.';
  end if;
  missing := public.missing_agreement(p_user);
  if missing = 'code_of_conduct' then return 'Accept the code of conduct on your Account page first.'; end if;
  if missing = 'usa_water_polo' then return 'Accept the USA Water Polo agreement on your Account page first.'; end if;
  if missing = 'payment' then return 'Agree to the payment agreement on your Account page first.'; end if;
  missing := public.profile_problem(p_user);
  if missing is not null then return missing; end if;
  -- An admin's invite gets a new player into that practice past the drop-in limit.
  if not invited then
    dropins := public.dropin_standing(p_user, p_practice);
    if (dropins ->> 'used')::integer >= (dropins ->> 'limit')::integer then
      return 'New players can book ' || public.plural_text((dropins ->> 'limit')::integer, 'drop-in practice')
        || ', including upcoming ones and waitlists. To book more, buy a membership on your Account page.';
    end if;
  end if;
  return null;
end;
$$;

create or replace function public.tournament_join_problem(p_user uuid) RETURNS text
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
  missing := public.new_account_problem(p_user, null);
  if missing is not null then return missing; end if;
  if owed is not null then return owed; end if;
  missing := public.missing_agreement(p_user);
  if missing = 'code_of_conduct' then return 'Accept the code of conduct on your Account page first.'; end if;
  if missing = 'usa_water_polo' then return 'Accept the USA Water Polo agreement on your Account page first.'; end if;
  if missing = 'payment' then return 'Agree to the payment agreement on your Account page first.'; end if;
  return public.profile_problem(p_user);
end;
$$;

create or replace function public.accept_agreement(p_agreement uuid,
    p_checked integer[] DEFAULT NULL::integer[], p_on_trial boolean DEFAULT NULL::boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare a public.agreements; st text[]; choice boolean;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select * into a from public.current_agreements where id = p_agreement;
  if not found then raise exception 'That is not the current version. Reload the page.'; end if;
  if cardinality(a.trial_statements) > 0 then
    if p_on_trial is null then
      raise exception 'Choose whether you have a USA Water Polo membership or a trial.';
    end if;
    choice := p_on_trial;
    st := case when p_on_trial then a.trial_statements else a.statements end;
  else
    st := a.statements;
  end if;
  if cardinality(st) > 0
     and not (array(select generate_series(1, cardinality(st))) <@ coalesce(p_checked, '{}')) then
    raise exception 'Tick each statement to accept.';
  end if;
  insert into public.agreement_acceptances (user_id, agreement_id, on_trial) values (auth.uid(), a.id, choice)
    on conflict do nothing;
  if a.kind = 'payment' then
    update public.profiles set card_charge_ok_at = now() where id = auth.uid() and (found or card_charge_ok_at is null);
  end if;
  if a.kind = 'code_of_conduct' then
    update public.profiles set code_of_conduct_at = coalesce(code_of_conduct_at, now()) where id = auth.uid();
  end if;
end;
$$;

-- Clearing test-mode payments forgets which cards players agreed to, so it asks for this agreement again too.
do $do$
declare source text := pg_get_functiondef('public.clear_test_mode_data(text)'::regprocedure);
  found constant text := $sql$    update public.profiles set stripe_customer_id = null, card_charge_ok_at = null$sql$;
begin
  if strpos(source, found) = 0 then raise exception 'The saved cards in clear_test_mode_data were not found.'; end if;
  execute replace(source, found, $sql$    delete from public.agreement_acceptances x using public.agreements a
      where a.id = x.agreement_id and a.kind = 'payment';
$sql$ || found);
end;
$do$;

-- Taking the agreement back. The activity log keeps which version it was and when they had agreed (no version for the
-- setting it replaced). Turning it on is only by agreeing: a page from before this version still has the old checkbox.
create or replace function public.set_card_charge_ok(p_ok boolean) returns timestamp with time zone
    language plpgsql security definer
    set search_path to 'public'
    as $$
declare gone jsonb; had timestamptz;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_ok then raise exception 'Reload the page, then agree to the payment agreement on your Account page.'; end if;
  with taken as (
    delete from public.agreement_acceptances x using public.agreements a
    where a.id = x.agreement_id and a.kind = 'payment' and x.user_id = auth.uid()
    returning a.version, x.accepted_at
  )
  select jsonb_agg(jsonb_build_object('version', version, 'accepted_at', accepted_at) order by version) into gone
  from taken;
  select card_charge_ok_at into had from public.profiles where id = auth.uid() for update;
  update public.profiles set card_charge_ok_at = null where id = auth.uid();
  if gone is null and had is not null then
    gone := jsonb_build_array(jsonb_build_object('version', null, 'accepted_at', had));
  end if;
  if gone is not null then
    perform public.log_action(auth.uid(), 'payment_agreement_withdrawn', auth.uid(), null,
      public.person_name(auth.uid()) || ' took back the payment agreement', jsonb_build_object('agreed', gone));
  end if;
  return null;
end;
$$;

create or replace function public.coach_publish_agreement(p_kind text, p_title text, p_body text, p_url text,
    p_statements text[] DEFAULT NULL::text[],
    p_trial_statements text[] DEFAULT NULL::text[], p_ask_again boolean DEFAULT true) RETURNS public.agreements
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
  insert into public.agreements (kind, version, title, body, url, statements, trial_statements, counts_from,
    published_by)
  values (p_kind, v,
          coalesce(nullif(trim(p_title), ''), case p_kind when 'privacy' then 'Privacy policy'
                                                          when 'team_culture_pledge' then 'Team culture pledge'
                                                          when 'usa_water_polo' then 'USA Water Polo membership'
                                                          when 'payment' then 'Payment agreement'
                                                          else 'Team code of conduct' end),
          coalesce(p_body, ''), nullif(trim(coalesce(p_url, '')), ''), st, tst,
          case when coalesce(p_ask_again, true) or prev.id is null then v else prev.counts_from end, auth.uid())
  returning * into a;
  return a;
end;
$$;

create or replace function public.coach_edit_agreement(p_agreement uuid, p_title text,
    p_body text, p_url text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  -- What someone agreed to about their card stays exactly as they read it.
  if exists (select 1 from public.agreements where id = p_agreement and kind = 'payment') then
    raise exception 'The payment agreement can''t be edited, because players agreed to these exact words. '
    'Publish a new version instead.';
  end if;
  update public.agreements set title = coalesce(nullif(trim(p_title), ''), title), body = coalesce(p_body, ''),
    url = nullif(trim(coalesce(p_url, '')), '')
  where id = p_agreement;
end;
$$;
