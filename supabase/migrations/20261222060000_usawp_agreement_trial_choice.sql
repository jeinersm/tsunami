-- The USA Water Polo agreement: players say whether they have a membership or a trial, and tick only the statements for
-- that choice. Most players are not on a trial, so they no longer acknowledge the trial's two-day wait.
-- A new version of any agreement can now keep earlier agreements counting, so publishing version 2 here does not ask
-- the players who agreed to version 1 again (James, Dec 22 2026).

alter table public.agreements add column if not exists trial_statements text[] not null default '{}';
comment on column public.agreements.trial_statements is
  'Statements for players on a USA Water Polo trial. When set, players choose membership or trial and tick only that list (statements is the list for members).';
alter table public.agreements drop constraint if exists agreements_trial_statements_check;
alter table public.agreements add constraint agreements_trial_statements_check
  check (cardinality(trial_statements) = 0 or (kind = 'usa_water_polo' and cardinality(statements) > 0));

alter table public.agreements add column if not exists counts_from int;
update public.agreements set counts_from = version where counts_from is null;
alter table public.agreements alter column counts_from set not null;
alter table public.agreements drop constraint if exists agreements_counts_from_check;
alter table public.agreements add constraint agreements_counts_from_check check (counts_from between 1 and version);
comment on column public.agreements.counts_from is
  'The earliest version whose acceptance still counts for this version. Equal to version when everyone is asked again.';

alter table public.agreement_acceptances add column if not exists on_trial boolean;
comment on column public.agreement_acceptances.on_trial is
  'For an agreement with trial statements: true if the player said they are on a trial, false if they have a membership.';

-- The new columns, appended; the view stays security invoker (012).
create or replace view public.current_agreements with (security_invoker = true) as
select distinct on (kind) * from public.agreements order by kind, version desc;

-- For each player and current agreement: the acceptance that covers it, if any (the latest version from counts_from on).
-- Security invoker, so players read only their own rows and coaches read everyone's (acceptances_read).
create or replace view public.agreement_status with (security_invoker = true) as
select distinct on (aa.user_id, a.id)
       aa.user_id, a.id as agreement_id, a.kind, b.version as accepted_version, aa.accepted_at, aa.on_trial
from public.agreement_acceptances aa
join public.agreements b on b.id = aa.agreement_id
join public.current_agreements a on a.kind = b.kind and b.version between a.counts_from and a.version
order by aa.user_id, a.id, b.version desc;
revoke all on public.agreement_status from public, anon;
grant select on public.agreement_status to authenticated;

create or replace function public.missing_agreement(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select a.kind from public.current_agreements a
  where a.kind in ('code_of_conduct', 'usa_water_polo')
    and not exists (select 1 from public.agreement_acceptances x join public.agreements b on b.id = x.agreement_id
                    where x.user_id = p_user and b.kind = a.kind and b.version between a.counts_from and a.version)
  order by a.kind limit 1;
$$;

-- Accepting: an agreement with trial statements needs the player's choice, then every statement for that choice ticked
-- (p_checked: their numbers, from 1). Other agreements ignore p_on_trial.
drop function if exists public.accept_agreement(uuid, int[]);
create or replace function public.accept_agreement(p_agreement uuid, p_checked int[] default null, p_on_trial boolean default null)
returns void
language plpgsql security definer set search_path = public as $$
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
revoke all on function public.accept_agreement(uuid, int[], boolean) from public, anon;
grant execute on function public.accept_agreement(uuid, int[], boolean) to authenticated;

-- Publishing: statements for members and, for the USA Water Polo agreement, for players on a trial; one per entry,
-- trimmed, blanks dropped. p_ask_again false keeps earlier agreements counting.
drop function if exists public.coach_publish_agreement(text, text, text, text, text[]);
create or replace function public.coach_publish_agreement(p_kind text, p_title text, p_body text, p_url text,
  p_statements text[] default null, p_trial_statements text[] default null, p_ask_again boolean default true)
returns public.agreements
language plpgsql security definer set search_path = public as $$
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
revoke all on function public.coach_publish_agreement(text, text, text, text, text[], text[], boolean) from public, anon;
grant execute on function public.coach_publish_agreement(text, text, text, text, text[], text[], boolean) to authenticated;

-- James's wording, word for word (Dec 22 2026). Version 1 agreements keep counting.
insert into public.agreements (kind, version, title, body, url, statements, trial_statements, counts_from)
select c.kind, c.version + 1, c.title, c.body, c.url,
       array['I have an active USA Water Polo membership.'],
       array['I have registered, or will register, for a USA Water Polo trial membership.',
             'I acknowledge that USA Water Polo''s trial membership does not go into effect immediately and that I must register for the trial at least two days before attending practice.'],
       c.counts_from
from public.current_agreements c
where c.kind = 'usa_water_polo' and cardinality(c.trial_statements) = 0;

-- The data download includes the choice ('member' or 'trial') from the player's latest USA Water Polo agreement.
create or replace function public.my_data() returns jsonb
language plpgsql stable security definer set search_path = public, usawp as $$
declare base jsonb := public.my_data_before_credit();
begin
  return base || jsonb_build_object('account_credit', public.my_account_credit())
              || jsonb_build_object('usa_water_polo', jsonb_build_object(
                   'status', (select p.usaw_status from public.profiles p where p.id = auth.uid()),
                   'status_as_of', (select p.usaw_status_as_of from public.profiles p where p.id = auth.uid()),
                   'answers', coalesce((select jsonb_agg(jsonb_build_object('member_number', a.member_number, 'answer', a.answer,
                                                                           'answered_at', a.answered_at)
                                                         order by a.answered_at, a.member_number)
                                        from usawp.answers a where a.profile_id = auth.uid()), '[]'::jsonb),
                   'agreed_as', (select case x.on_trial when true then 'trial' else 'member' end
                                 from public.agreement_acceptances x join public.agreements b on b.id = x.agreement_id
                                 where x.user_id = auth.uid() and b.kind = 'usa_water_polo' and x.on_trial is not null
                                 order by b.version desc limit 1)));
end;
$$;
