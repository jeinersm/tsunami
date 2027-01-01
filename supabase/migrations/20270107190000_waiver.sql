-- The injury and liability waiver, an agreement of its own (James, Dec 31). Nothing changes for anyone until an admin
-- publishes its text in Setup, Agreements. From then on it is required like the code of conduct, players sign it by
-- typing their name, and they get a copy by email.
alter table public.agreements drop constraint agreements_kind_check, add constraint agreements_kind_check check (
  kind in ('code_of_conduct', 'usa_water_polo', 'privacy', 'team_culture_pledge', 'payment', 'waiver'));
-- A link's page can change after people sign, so the waiver holds its whole text.
alter table public.agreements add constraint agreements_waiver_text_check check (
  kind <> 'waiver' or (btrim(body) <> '' and url is null and cardinality(statements) > 0));

-- Kept apart from agreement_acceptances, which the PDC can read: only the player and admins see what someone typed.
create table public.waiver_signatures (
  user_id uuid not null references public.profiles(id) on delete restrict,
  agreement_id uuid not null references public.agreements(id) on delete restrict,
  signed_name text not null check (length(signed_name) between 2 and 120),
  signed_at timestamptz not null default now(),
  primary key (user_id, agreement_id)
);
create index waiver_signatures_agreement_id_idx on public.waiver_signatures (agreement_id);
comment on table public.waiver_signatures is
  'The name each player typed to sign the waiver. Kept for 3 years after an account closes, then deleted.';
alter table public.waiver_signatures enable row level security;
revoke all on table public.waiver_signatures from public, anon, authenticated;
grant select on table public.waiver_signatures to authenticated;
grant all on table public.waiver_signatures to service_role;
create policy waiver_signatures_read on public.waiver_signatures for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

-- Any name they go by will do: it is never compared with the name on their account or their legal name.
create function public.sign_waiver(p_agreement uuid, p_checked integer[], p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  a public.agreements; me uuid := auth.uid();
  typed text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  br constant text := chr(10) || chr(10);
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if not exists (select 1 from public.profiles where id = me and closed_at is null) then
    raise exception 'This account is closed.';
  end if;
  select * into a from public.current_agreements where id = p_agreement and kind = 'waiver';
  if not found then raise exception 'That is not the current version. Reload the page.'; end if;
  if not (array(select generate_series(1, cardinality(a.statements))) <@ coalesce(p_checked, '{}')) then
    raise exception 'Check each statement before you sign.';
  end if;
  if length(typed) not between 2 and 120 then raise exception 'Type your name to sign.'; end if;
  insert into public.agreement_acceptances (user_id, agreement_id) values (me, a.id) on conflict do nothing;
  insert into public.waiver_signatures (user_id, agreement_id, signed_name) values (me, a.id, typed)
    on conflict do nothing;
  if not found then return; end if;
  perform public.queue_email(me, 'waiver_copy', 'Your copy of the Tsunami waiver',
    'You signed this as ' || typed || ' on '
    || to_char(now() at time zone 'America/Los_Angeles', 'FMMonth FMDD, YYYY "at" FMHH12:MI AM')
    || ' Pacific time. It''s version ' || a.version || '. Keep this email as your copy.' || br
    || a.title || br || a.body || br || 'You checked:' || chr(10)
    || (select string_agg('- ' || s, chr(10) order by i) from unnest(a.statements) with ordinality x(s, i)));
end;
$$;
revoke all on function public.sign_waiver(uuid, integer[], text) from public, anon;
grant execute on function public.sign_waiver(uuid, integer[], text) to authenticated, service_role;

-- The functions that list the required agreements by name learn about this one. Each change stops if the text it looks
-- for has moved.
create function pg_temp.swap(p_function regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare source text := pg_get_functiondef(p_function);
begin
  if (length(source) - length(replace(source, p_old, ''))) / length(p_old) <> 1 then
    raise exception 'The text to change in % was not found once.', p_function;
  end if;
  execute replace(source, p_old, p_new);
end;
$$;

select pg_temp.swap('public.accept_agreement(uuid, integer[], boolean)',
$o$  if cardinality(a.trial_statements) > 0 then$o$,
$n$  if a.kind = 'waiver' then raise exception 'Reload the page, then type your name to sign the waiver.'; end if;
  if cardinality(a.trial_statements) > 0 then$n$);

select pg_temp.swap('public.missing_agreement(uuid)', $o$'payment', 'usa_water_polo')$o$,
  $n$'payment', 'usa_water_polo', 'waiver')$n$);

select pg_temp.swap('public.join_problem(uuid, uuid)',
$o$  if missing = 'payment' then return 'Agree to the payment agreement on your Account page first.'; end if;$o$,
$n$  if missing = 'payment' then return 'Agree to the payment agreement on your Account page first.'; end if;
  if missing = 'waiver' then return 'Sign the waiver on your Account page first.'; end if;$n$);
select pg_temp.swap('public.tournament_join_problem(uuid)',
$o$  if missing = 'payment' then return 'Agree to the payment agreement on your Account page first.'; end if;$o$,
$n$  if missing = 'payment' then return 'Agree to the payment agreement on your Account page first.'; end if;
  if missing = 'waiver' then return 'Sign the waiver on your Account page first.'; end if;$n$);

-- A new player signs it before they get in the water, like the other agreements.
select pg_temp.swap('public.water_needs(uuid, date)',
$o$    case when exists (select 1 from unnest(missing) m where m like 'USA Water Polo%')$o$,
$n$    case when exists (select 1 from public.current_agreements a where a.kind = 'waiver'
        and not public.agreement_done(p_user, a.kind)) then 'waiver' end,
    case when exists (select 1 from unnest(missing) m where m like 'USA Water Polo%')$n$);
select pg_temp.swap('public.water_needs_text(text[], text)',
$o$      when 'usa_water_polo' then 'the USA Water Polo agreement'$o$,
$n$      when 'usa_water_polo' then 'the USA Water Polo agreement'
      when 'waiver' then 'the waiver'$n$);

-- Nobody can change the words people signed.
select pg_temp.swap('public.coach_publish_agreement(text, text, text, text, text[], text[], boolean)',
$o$  if cardinality(tst) > 0 and p_kind <> 'usa_water_polo' then$o$,
$n$  if p_kind = 'waiver' and (coalesce(trim(p_body), '') = ''
      or coalesce(trim(p_url), '') <> '' or cardinality(st) = 0) then
    raise exception 'The waiver needs its full text and the statements to check, and no link.';
  end if;
  if cardinality(tst) > 0 and p_kind <> 'usa_water_polo' then$n$);
select pg_temp.swap('public.coach_publish_agreement(text, text, text, text, text[], text[], boolean)',
$o$when 'payment' then 'Payment agreement'$o$,
$n$when 'payment' then 'Payment agreement'
                                                          when 'waiver' then 'Waiver'$n$);
select pg_temp.swap('public.coach_edit_agreement(uuid, text, text, text)',
$o$  update public.agreements set title$o$,
$n$  if exists (select 1 from public.agreements where id = p_agreement and kind = 'waiver') then
    raise exception 'The waiver can''t be edited, because players signed these exact words. '
    'Publish a new version instead.';
  end if;
  update public.agreements set title$n$);

select pg_temp.swap('public.my_data()',
$o$'version', a.version, 'accepted_at', aa.accepted_at)$o$,
$n$'version', a.version, 'accepted_at', aa.accepted_at,
                                          'signed_as', (select w.signed_name from public.waiver_signatures w
                                            where w.user_id = me and w.agreement_id = a.id))$n$);

-- Someone can bring a claim for a while after they leave, so the signature outlives the account, but not forever.
select pg_temp.swap('public.prune_old_records()', $o$  return gone;$o$,
$n$  delete from public.waiver_signatures w using public.profiles p
    where p.id = w.user_id and p.closed_at < now() - interval '3 years';
  get diagnostics n = row_count; gone := gone || jsonb_build_object('waiver_signatures', n);
  return gone;$n$);
select pg_temp.swap('public.account_closing(uuid)',
$o$  return jsonb_build_object('closed', false,$o$,
$n$  if exists (select 1 from public.waiver_signatures w where w.user_id = p_user) then
    warnings := warnings || 'You signed the waiver, so the club keeps the name you signed with for 3 years.'::text;
  end if;

  return jsonb_build_object('closed', false,$n$);
drop function pg_temp.swap(regprocedure, text, text);
