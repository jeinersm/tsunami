-- A coach's reason for a block or a tier (profiles.tier_note) is for coaches, as "Download my data" says. Keep it out
-- of what players get. Coaches still read it on the Members page, and the activity log still records it. The functions
-- below are otherwise unchanged.
revoke select (tier_note) on public.profiles from anon, authenticated;
comment on column public.profiles.tier_note is
  'The coach''s reason for a block or a tier. For coaches only: leave it out of anything a player can read.';

create or replace function public.my_profile() returns public.profiles
    language sql stable security definer
    set search_path to ''
    as $$
  select pg_catalog.jsonb_populate_record(p, '{"tier_note": ""}') from public.profiles p where p.id = auth.uid();
$$;

create or replace function public.confirm_my_profile(p jsonb) returns public.profiles
    language plpgsql security definer
    set search_path to 'public'
    as $$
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
  me.tier_note := '';
  return me;
end;
$$;

create or replace function public.choose_usawp_membership(p_number text) returns public.profiles
    language plpgsql security definer
    set search_path to ''
    as $$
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
  pf.tier_note := '';
  return pf;
end;
$$;

create or replace function public.my_data() returns jsonb
    language plpgsql stable security definer
    set search_path to 'public', 'usawp'
    as $_$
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
    'profile', (select to_jsonb(p) - 'id' - 'tier_id' - 'tier_note' - 'discount_code_id' - 'stripe_customer_id'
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
    'membership_pauses', coalesce((
      select jsonb_agg(jsonb_build_object('starts_on', z.starts_on, 'ends_on', z.ends_on, 'shift_days', z.shift_days,
                                          'note', z.note, 'removed_at', z.removed_at)
             order by z.starts_on desc, z.id)
      from public.membership_pauses z where z.user_id = me), '[]'::jsonb),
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