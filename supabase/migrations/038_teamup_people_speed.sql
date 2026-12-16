-- 038: the TeamUp tab took 3.5 seconds to load with the real import (472 people), almost all of it the
-- "same name as someone else" flag. Same columns and rules as 030; only how that flag is worked out changes.

create or replace function public.coach_teamup_people()
returns table (id uuid, name text, email text, other_names text[], phone text, birthday date, birthday_left_out boolean,
  usaw_number text, odd_usaw boolean, notes text, in_customer_list boolean, events_count int, last_seen timestamptz,
  linked_user uuid, linked_name text, linked_email text, linked_at timestamptz, linked_by_coach boolean, no_auto_link boolean, applied jsonb,
  entitlements jsonb, flags text[], also_emails text[])
language plpgsql stable security definer set search_path = public, teamup as $$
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
$$;
