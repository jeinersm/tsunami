-- Searches for a player forgive a typo (James, Dec 31 2026). When nobody has the name that was typed, the searches that
-- run in the database find the names spelled almost like it, and the site says they are only similar (similarNote in
-- site/search-words.js). Whoever matches exactly is still found alone, so nobody similar is in the way.

-- Whether each word typed starts a word of the name, give or take one letter: missing, added, wrong or swapped with the
-- next. Accents don't count. Words under four letters have to be right. Anything with a digit or an @ is no name.
-- It compares only what it is given and reads no table.
create function public.name_is_close(p_typed text, p_first text, p_last text) returns boolean
language sql immutable set search_path = '' as $$
  with plain as (
    select regexp_replace(normalize(lower(coalesce(p_typed, '')), nfd), '[\u0300-\u036f]', '', 'g') as typed,
      regexp_split_to_array(regexp_replace(normalize(lower(concat_ws(' ', p_first, p_last)), nfd),
        '[\u0300-\u036f]', '', 'g'), '[^[:alnum:]]+') as names
  ), words as (
    select w from plain, regexp_split_to_table(typed, '[^[:alnum:]]+') w where w <> ''
  )
  select plain.typed !~ '[@0-9]' and exists (select 1 from words) and not exists (
    select 1 from words where not exists (
      select 1 from unnest(plain.names) n where starts_with(n, w) or length(w) >= 4 and exists (
        select 1 from generate_series(1, length(w)) i where
          starts_with(n, left(w, i - 1) || substr(w, i + 1))
          or starts_with(n, left(w, i - 1) || substr(n, i, 1) || substr(w, i + 1))
          or starts_with(n, left(w, i - 1) || substr(n, i, 1) || substr(w, i))
          or starts_with(n, left(w, i - 1) || substr(w, i + 1, 1) || substr(w, i, 1) || substr(w, i + 2)))))
  from plain;
$$;
revoke all on function public.name_is_close(text, text, text) from public, anon;
grant execute on function public.name_is_close(text, text, text) to authenticated;

create or replace function public.staff_find_players(p_query text)
  RETURNS TABLE(id uuid, first_name text, last_name text, pronouns text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare ql text := lower(trim(coalesce(p_query, '')));
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  if length(ql) < 2 then return; end if;
  return query
  select pf.id, pf.first_name, pf.last_name, pf.pronouns from public.profiles pf
  where pf.closed_at is null
    and (position(ql in lower(coalesce(pf.first_name, '') || ' ' || coalesce(pf.last_name, ''))) > 0
      or lower(pf.email) = ql)
  order by pf.first_name, pf.last_name limit 10;
  if found then return; end if;
  return query
  select pf.id, pf.first_name, pf.last_name, pf.pronouns from public.profiles pf
  where pf.closed_at is null and public.name_is_close(ql, pf.first_name, pf.last_name)
  order by pf.first_name, pf.last_name limit 10;
end;
$$;

create or replace function public.coach_find_walk_in_players(p_practice uuid, p_query text)
  RETURNS TABLE(id uuid, first_name text, last_name text, email text, card_charge_ok boolean)
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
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
  if found then return; end if;
  return query
  select pf.id,pf.first_name,pf.last_name,pf.email,pf.card_charge_ok_at is not null
  from public.profiles pf
  where pf.closed_at is null and public.name_is_close(needle, pf.first_name, pf.last_name)
    and not exists (select 1 from public.signups s
      where s.practice_id=p_practice and s.user_id=pf.id and s.status='confirmed')
  order by pf.first_name,pf.last_name,pf.id limit 8;
end;
$$;

create or replace function public.coach_find_tournament_players(p_tournament uuid, p_query text)
  RETURNS TABLE(id uuid, name text, email text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare needle text := lower(btrim(coalesce(p_query, '')));
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if char_length(needle) not between 2 and 254 then return; end if;
  return query
    select pf.id, public.person_name(pf.id), case when public.is_admin() then pf.email end
    from public.profiles pf
    where pf.closed_at is null
      and (strpos(lower(concat_ws(' ', pf.first_name, pf.last_name)), needle) > 0
           or (public.is_admin() and strpos(lower(pf.email), needle) > 0))
      and not exists (select 1 from public.tournament_players p
                      where p.tournament_id = p_tournament and p.user_id = pf.id and p.status = 'spot')
    order by pf.first_name, pf.last_name, pf.id limit 8;
  if found then return; end if;
  return query
    select pf.id, public.person_name(pf.id), case when public.is_admin() then pf.email end
    from public.profiles pf
    where pf.closed_at is null and public.name_is_close(needle, pf.first_name, pf.last_name)
      and not exists (select 1 from public.tournament_players p
                      where p.tournament_id = p_tournament and p.user_id = pf.id and p.status = 'spot')
    order by pf.first_name, pf.last_name, pf.id limit 8;
end;
$$;
