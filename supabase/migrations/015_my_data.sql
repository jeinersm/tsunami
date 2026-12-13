-- 015_my_data.sql: a player can download everything the app holds about them, and close their account.
--
-- Closing keeps the club's records (signups, payments, memberships, credits, agreements accepted), because the club's
-- accounts need them, but takes the person out of them:
--   * the profile is blanked and renamed "Closed account";
--   * their TeamUp history is deleted, and a one-way hash of their email keeps them out of later TeamUp re-imports;
--   * their name is taken out of the coach activity log;
--   * unsent emails, invites and discount-code tries are deleted; any membership ends now; unused credits lapse.
-- The close-account Edge Function then deletes their Stripe customer (which also stops any renewal) and removes the
-- sign-in with Supabase's soft delete. A soft delete keeps the auth.users row, so nothing cascades: profiles, signups
-- and payments all reference it with "on delete cascade".
--
-- A player can't close their account while they have an upcoming signup (cancel it first, so the refund rules apply),
-- owe money for a session, or are a coach.

alter table public.profiles add column if not exists closed_at timestamptz;
comment on column public.profiles.closed_at is 'When the player closed their account. The profile is blanked then.';

-- ---------------------------------------------------------------------------
-- Keeping closed accounts out of TeamUp re-imports
-- ---------------------------------------------------------------------------

-- One-way hashes of the emails (and, for TeamUp people without one, the name|birthday|phone fingerprint) of people
-- who closed their account. Not the email itself.
create table if not exists teamup.closed_people (
  hash text primary key,
  closed_at timestamptz not null default now()
);
alter table teamup.closed_people enable row level security;
revoke all on teamup.closed_people from public, anon, authenticated;

create or replace function teamup.closed_hash(p text) returns text
language sql immutable set search_path = teamup, public as $$
  select case when nullif(trim(p), '') is null then null
              else encode(sha256(convert_to('tsunami closed account|' || p, 'UTF8')), 'hex') end;
$$;

create or replace function teamup.is_closed(p_email text, p_fingerprint text default null) returns boolean
language sql stable security definer set search_path = teamup, public as $$
  select exists (select 1 from teamup.closed_people
                 where hash in (teamup.closed_hash(teamup.norm_email(p_email)), teamup.closed_hash(p_fingerprint)));
$$;

-- A TeamUp import row for someone who closed their account is skipped.
create or replace function teamup.skip_closed() returns trigger
language plpgsql security definer set search_path = teamup, public as $$
begin
  if teamup.is_closed(new.email, to_jsonb(new) ->> 'fingerprint') then return null; end if;
  return new;
end;
$$;
do $$
declare t text;
begin
  foreach t in array array['customers', 'attendances', 'invoices', 'memberships', 'account_credits'] loop
    execute format('drop trigger if exists closed_skip on teamup.%I', t);
    execute format('create trigger closed_skip before insert on teamup.%I for each row execute function teamup.skip_closed()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Closing an account
-- ---------------------------------------------------------------------------

-- What stops this player closing their account now, and what they would lose. {closed, blockers[], warnings[]}
create or replace function public.account_closing(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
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

  if pf.role = 'coach' then
    blockers := blockers || 'Coaches can''t close their account. Ask another coach to make you a player first.'::text;
  end if;
  select count(*) into n from public.signups s join public.practices pr on pr.id = s.practice_id
  where s.user_id = p_user and s.status in ('pending', 'confirmed', 'waitlist') and not pr.cancelled and pr.starts_at > now();
  if n > 0 then
    blockers := blockers || format('You''re signed up for %s upcoming %s. Cancel %s first, so any refund comes back to you.',
                                   n, case when n = 1 then 'session' else 'sessions' end,
                                   case when n = 1 then 'it' else 'them' end);
  end if;
  select count(*), coalesce(sum(s.amount_cents), 0)::int into owed_n, owed from public.signups s
  where s.user_id = p_user and s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null and s.amount_cents > 0;
  if owed_n > 0 then
    blockers := blockers || format('You owe %s for %s %s you came to. Pay it first.', public.fmt_money(owed), owed_n,
                                   case when owed_n = 1 then 'session' else 'sessions' end);
  end if;

  select ms.*, pl.name as plan_name, pl.billing into m
  from public.memberships ms join public.plans pl on pl.id = ms.plan_id
  where ms.user_id = p_user and ms.status in ('active', 'past_due') and coalesce(ms.current_period_end, 'infinity') > now();
  if found then
    if m.billing = 'coach' then
      warnings := warnings || 'Your Complimentary plan ends.'::text;
    else
      warnings := warnings || format('Your %s membership ends now%s, with no refund for the time left.%s', m.plan_name,
        case when m.current_period_end is null then ''
             else ' (it would have run through ' || to_char((m.current_period_end - interval '1 minute') at time zone 'America/Los_Angeles', 'FMMon FMDD, YYYY') || ')' end,
        case when m.stripe_subscription_id is not null and not m.cancel_at_period_end then ' It won''t renew.' else '' end);
    end if;
  end if;
  select coalesce(sum(public.credits_left(c.id)), 0)::int into left_n from public.credits c
  where c.user_id = p_user and (c.expires_on is null or c.expires_on >= today);
  if left_n > 0 then
    warnings := warnings || format('Your %s unused %s will be lost.', left_n, case when left_n = 1 then 'credit' else 'credits' end);
  end if;

  return jsonb_build_object('closed', false, 'blockers', to_jsonb(blockers), 'warnings', to_jsonb(warnings));
end;
$$;

create or replace function public.my_account_closing() returns jsonb
language sql stable security definer set search_path = public as $$
  select public.account_closing(auth.uid());
$$;

-- Called by the close-account Edge Function (service role) for the signed-in player. Safe to call again: a closed
-- account just returns its Stripe customer, so a retry can finish the Stripe and sign-in steps.
create or replace function public.close_account(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public, teamup as $$
declare
  pf public.profiles; chk jsonb; nm text; c teamup.customers;
  today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  -- The same lock order as every signup change: the player's open sessions first, then the profile.
  perform 1 from public.practices
  where id in (select practice_id from public.signups where user_id = p_user and status in ('pending', 'confirmed', 'waitlist'))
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

  -- TeamUp: forget the history, and keep them out of later imports.
  for c in select * from teamup.customers where linked_user = p_user loop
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

  -- Coach activity log: keep what happened, without who.
  update public.activity_log set
    summary = replace(replace(summary, nm, 'Closed account'), pf.email, 'Closed account'),
    subject_name = case when subject_user = p_user then 'Closed account' else subject_name end,
    actor_name = case when actor = p_user then 'Closed account' else actor_name end
  where subject_user = p_user or actor = p_user;

  -- What only matters to an open account.
  delete from public.invites where user_id = p_user;
  delete from public.email_outbox where user_id = p_user;
  delete from public.discount_code_tries where user_id = p_user;
  update public.memberships set status = 'canceled', cancel_at_period_end = true,
    current_period_end = least(coalesce(current_period_end, now()), now()), updated_at = now()
  where user_id = p_user and status <> 'canceled';
  update public.credits set expires_on = today - 1
  where user_id = p_user and (expires_on is null or expires_on >= today);

  update public.profiles set
    email = '', first_name = 'Closed account', last_name = '', phone = null, usaw_number = null, usaw_expires = null,
    birthday = null, emergency_name = null, emergency_relationship = null, emergency_phone = null, gender = null,
    pronouns = null, address_line1 = null, address_line2 = null, city = null, region = null, postcode = null,
    country = null, marketing_preference = null, medical_notes = null, tier_id = null, tier_until = null, tier_note = '',
    discount_code_id = null, card_charge_ok_at = null, closed_at = now()
  where id = p_user;

  perform public.log_action(p_user, 'account_closed', p_user, null, 'A player closed their account', '{}'::jsonb);
  return jsonb_build_object('already', false, 'stripe_customer_id', pf.stripe_customer_id);
end;
$$;

-- The Edge Function deleted the Stripe customer: forget its id.
create or replace function public.close_account_stripe_done(p_user uuid) returns void
language sql security definer set search_path = public as $$
  update public.profiles set stripe_customer_id = null where id = p_user and closed_at is not null;
$$;

-- Coaches' member list leaves closed accounts out. Their past signups and payments still show, as "Closed account".
do $$
declare def text; fixed text;
begin
  def := pg_get_functiondef('public.coach_members(int)'::regprocedure);
  fixed := replace(def, E'  ) c on true\n  order by lower(p.last_name)', E'  ) c on true\n  where p.closed_at is null\n  order by lower(p.last_name)');
  if fixed = def then raise exception '015: could not find where to leave closed accounts out of coach_members'; end if;
  execute fixed;
end $$;

-- ---------------------------------------------------------------------------
-- Download my data
-- ---------------------------------------------------------------------------

-- Everything the app holds about the signed-in player, as one JSON document.
create or replace function public.my_data() returns jsonb
language plpgsql stable security definer set search_path = public as $$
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
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema teamup from public, anon, authenticated;
revoke execute on function public.account_closing(uuid), public.close_account(uuid), public.close_account_stripe_done(uuid),
  public.my_data(), public.my_account_closing() from public, anon, authenticated;
grant execute on function public.my_data(), public.my_account_closing() to authenticated;
grant execute on function public.close_account(uuid), public.close_account_stripe_done(uuid) to service_role;
