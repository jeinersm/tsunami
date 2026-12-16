-- 035: the profile no longer asks about marketing (team news by email), and "came" becomes "attended".
-- James, Dec 16: "remove the marketing preferences question". The team's news goes out through its Google Groups,
-- so the app has nothing to ask. profile_missing stops requiring it; everything else is unchanged.
-- The column stays (TeamUp's exports still carry it, and it is blank for everyone), and confirm_my_profile still
-- accepts the key so a tab opened before this change can save. Nobody is asked and coaches are not shown it.

create or replace function public.profile_missing(p_user uuid) returns text[]
language sql stable security definer set search_path = public as $$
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
$$;

comment on column public.profiles.marketing_preference is
  'No longer asked (035). Kept for TeamUp''s exports; not required and not shown to coaches.';

-- James, Dec 16: "I don't love 'came'". The app now says "attended" (TeamUp's own word). The status codes inside
-- the database ('came', 'booked', ...) stay as they are; only words a person reads change. The one such message
-- here is the reason an account can't be closed yet. Otherwise unchanged from 024.
CREATE OR REPLACE FUNCTION public.account_closing(p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  where s.user_id = p_user and s.status in ('pending', 'confirmed', 'waitlist') and not pr.cancelled and pr.starts_at > now();
  if n > 0 then
    blockers := blockers || format('You''re signed up for %s upcoming %s. Cancel %s first, so any refund comes back to you.',
                                   n, case when n = 1 then 'session' else 'sessions' end,
                                   case when n = 1 then 'it' else 'them' end);
  end if;
  select count(*), coalesce(sum(s.amount_cents), 0)::int into owed_n, owed from public.signups s
  where s.user_id = p_user and s.status = 'confirmed' and s.owed_since is not null and s.paid_via is null and s.amount_cents > 0;
  if owed_n > 0 then
    blockers := blockers || format('You owe %s for %s %s you attended. Pay it first.', public.fmt_money(owed), owed_n,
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
$function$;
