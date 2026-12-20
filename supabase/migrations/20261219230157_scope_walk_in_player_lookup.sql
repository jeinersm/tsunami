-- Walk-in search is intentionally small. Roster details are read independently
-- for the opened roster, and are never part of the search response.
create function public.coach_find_walk_in_players(p_practice uuid, p_query text)
returns table (id uuid, first_name text, last_name text, email text, card_charge_ok boolean)
language plpgsql stable security invoker set search_path = '' as $$
declare needle text := lower(trim(coalesce(p_query, '')));
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  if char_length(needle) < 2 or char_length(needle) > 254
    or not exists (select 1 from public.practices pr where pr.id=p_practice) then return; end if;

  return query
  select pf.id,pf.first_name,pf.last_name,pf.email,pf.card_charge_ok_at is not null
  from public.profiles pf
  where pf.closed_at is null
    and (strpos(lower(concat_ws(' ',pf.first_name,pf.last_name)),needle)>0 or strpos(lower(pf.email),needle)>0)
    and not exists (select 1 from public.signups s
      where s.practice_id=p_practice and s.user_id=pf.id and s.status='confirmed')
  order by pf.first_name,pf.last_name,pf.id limit 8;
end;
$$;
revoke all on function public.coach_find_walk_in_players(uuid,text) from public, anon;
grant execute on function public.coach_find_walk_in_players(uuid,text) to authenticated;
