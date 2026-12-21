-- The USA Water Polo expiry warning told players to "register for a trial at least two days before". Trial
-- memberships are only for new players, and the warning only shows to someone with an expiry on file, so they have
-- been a member before and can only renew. Same rule as 005 (a warning, never a block); only the wording changes.
create or replace function public.usaw_warning(p_user uuid, p_practice uuid) returns text
language sql stable security definer set search_path = public as $$
  select 'Your USA Water Polo membership expires before this '
         || case pr.kind when 'practice' then 'practice' when 'event' then 'event' else 'session' end
         || '. Renew it before then so you''re covered.'
  from public.profiles p, public.practices pr
  where p.id = p_user and pr.id = p_practice and p.usaw_expires is not null
    and p.usaw_expires < (pr.starts_at at time zone 'America/Los_Angeles')::date;
$$;
