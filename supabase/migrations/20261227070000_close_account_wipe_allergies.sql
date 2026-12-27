-- Hotfix: ensure close_account() also wipes allergies (health PII), cap_numbers, season flags, and push queues.

create or replace function public.close_account(p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'teamup'
  as $$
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
