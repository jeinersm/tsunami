-- Profile rows read on deck cannot select this column, even for an admin. The account and membership
-- administration RPCs below have permission to return it in their own scopes.
alter table public.profiles add column legal_name text
  check (legal_name is null or (legal_name = btrim(legal_name) and char_length(legal_name) between 1 and 120));
revoke select on public.profiles from anon, authenticated;

do $$
declare cols text;
begin
  select string_agg(quote_ident(attname), ', ' order by attnum) into cols
  from pg_attribute where attrelid = 'public.profiles'::regclass
    and attnum > 0 and not attisdropped and attname <> 'legal_name';
  execute format('grant select (%s) on public.profiles to anon, authenticated', cols);
end;
$$;

create function public.my_profile() returns public.profiles
language sql stable security definer set search_path = '' as $$
  select p from public.profiles p where p.id = auth.uid();
$$;
revoke all on function public.my_profile() from public, anon;
grant execute on function public.my_profile() to authenticated;

-- close_account() sets closed_at as part of its existing scrub. Keep this field out of closed profiles
-- even when other account cleanup migrations are applied later.
create function public.clear_closed_legal_name() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.legal_name := null;
  return new;
end;
$$;
revoke all on function public.clear_closed_legal_name() from public, anon, authenticated;
create trigger clear_closed_legal_name before update of closed_at on public.profiles
  for each row when (new.closed_at is not null) execute function public.clear_closed_legal_name();
alter table public.profiles add constraint profiles_closed_without_legal_name
  check (closed_at is null or legal_name is null);

CREATE OR REPLACE FUNCTION public.confirm_my_profile(p jsonb) RETURNS public.profiles
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
  return me;
end;
$$;

-- The directory retains its admin gate and includes the legal name for membership administration.
drop function public.coach_members(integer);
CREATE FUNCTION public.coach_members(p_days integer DEFAULT 90) RETURNS TABLE(id uuid, email text, first_name text,
  last_name text, role public.app_role, phone text, usaw_number text, usaw_expires date, birthday date, age_dec31
  integer, emergency_name text, emergency_relationship text, emergency_phone text, created_at timestamp with time zone,
  tier_id uuid, tier_name text, tier_set boolean, tier_until date, tier_note text, can_sign_up boolean,
  membership_status text, membership_plan text, membership_renews timestamp with time zone, agreements_ok boolean,
  sign_in text, practices integer, cancels integer, late_cancels integer, no_shows integer, last_practice timestamp with
  time zone, gender text, pronouns text, address_line1 text, address_line2 text, city text, region text, postcode text,
  country text, marketing_preference text, medical_notes text, profile_confirmed_at timestamp with time zone,
  membership_covers boolean, membership_ends boolean, membership_source text, membership_note text, complimentary
  boolean, credits_left integer, usaw_status text, usaw_status_as_of date, usaw_choice_pending boolean,
  usaw_choice_count integer, legal_name text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select p.id, p.email, p.first_name, p.last_name, p.role, p.phone,
    p.usaw_number, p.usaw_expires, p.birthday,
    case when p.birthday is null then null
         else extract(year from age(make_date(extract(year from (now() at time zone 'America/Los_Angeles'))::int, 12,
           31), p.birthday))::int end,
    p.emergency_name, p.emergency_relationship, p.emergency_phone, p.created_at,
    t.id, t.name, p.tier_id is not null and (p.tier_until is null or p.tier_until >= (now() at time zone
      'America/Los_Angeles')::date),
    p.tier_until, p.tier_note, coalesce(t.can_sign_up, true),
    m.status, pl.name, m.current_period_end,
    public.missing_agreement(p.id) is null,
    coalesce((select string_agg(x, ', ') from jsonb_array_elements_text(coalesce(u.raw_app_meta_data -> 'providers',
      '[]'::jsonb)) x), 'email'),
    coalesce(c.practices, 0) + tc.practices, coalesce(c.cancels, 0) + tc.cancels, coalesce(c.late_cancels, 0) +
      tc.late_cancels,
    coalesce(c.no_shows, 0) + tc.no_shows, greatest(c.last_practice, tc.last_practice),
    p.gender, p.pronouns, p.address_line1, p.address_line2, p.city, p.region, p.postcode, p.country,
    p.marketing_preference, p.medical_notes, p.profile_confirmed_at,
    public.member_covers(p.id, now()), m.cancel_at_period_end, m.source, m.note,
    pl.billing = 'coach' and public.member_covers(p.id, now()),
    coalesce((select sum(public.credits_left(cr.id))::int from public.credits cr where cr.user_id = p.id
              and (cr.expires_on is null or cr.expires_on >= (now() at time zone 'America/Los_Angeles')::date)), 0),
    p.usaw_status, p.usaw_status_as_of, p.usaw_choice is not null,
    case when jsonb_typeof(p.usaw_choice) = 'array' then jsonb_array_length(p.usaw_choice) end, p.legal_name
  from public.profiles p
  left join auth.users u on u.id = p.id
  left join lateral (select * from public.tier_of(p.id, now())) t on true
  left join public.memberships m on m.user_id = p.id
  left join public.plans pl on pl.id = m.plan_id
  left join lateral (
    select
      count(*) filter (where s.status = 'confirmed' and pr.ends_at < now() and not s.no_show)::int as practices,
      count(*) filter (where s.cancel_reason = 'self')::int as cancels,
      count(*) filter (where s.cancel_reason = 'self' and s.late_cancel)::int as late_cancels,
      count(*) filter (where s.status = 'confirmed' and s.no_show)::int as no_shows,
      max(pr.starts_at) filter (where s.status = 'confirmed' and pr.ends_at < now()) as last_practice
    from public.signups s join public.practices pr on pr.id = s.practice_id
    where s.user_id = p.id and (p_days is null or pr.starts_at >= now() - make_interval(days => p_days))
  ) c on true
  cross join lateral teamup.session_counts(p.id, p_days) tc
  where p.closed_at is null
  order by lower(p.last_name), lower(p.first_name), p.email;
end;
$$;
revoke all on function public.coach_members(integer) from public, anon;
grant execute on function public.coach_members(integer) to authenticated, service_role;

CREATE OR REPLACE FUNCTION usawp.match(p_run uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'usawp', 'teamup'
    AS $_$
begin
  -- A kept person's own numbers come first and the folded people's were appended after them, so matching again strips
  -- the folded people's numbers (never the kept person's first number). The subquery reads the rows as they were
  -- before this statement, so folded_into is still there to read.
  update usawp.run_people k
  set outcome = 'none', reason = null, candidates = null, folded_into = null, memberships = null,
      numbers = case when k.memberships is null then k.numbers else array(
        select u.n from unnest(k.numbers) with ordinality u(n, o)
        where u.o = 1 or not exists (select 1 from usawp.run_people f
                                     where f.run_id = p_run and f.folded_into = k.person and u.n = any (f.numbers))
        order by u.o) end
  where k.run_id = p_run and k.outcome <> 'no_number';

  with p as (
    select rp.person, rp.numbers, rp.birthday as pbd, rp.expires as pexp, rp.status as pstatus, rp.pronouns as ppron,
           teamup.norm_name(coalesce(rp.first_name, '') || ' ' || coalesce(rp.last_name, '')) as fullname,
           teamup.norm_name(rp.last_name) as lastname, teamup.norm_name(rp.first_name) as firstname
    from usawp.run_people rp
    where rp.run_id = p_run and rp.outcome <> 'no_number'
  ), recs as (
    -- record numbers are trimmed before they are compared or judged valid
    select 'account'::text as kind, pr.id, trim(pr.first_name || ' ' || pr.last_name) as name,
           array[teamup.norm_name(pr.first_name || ' ' || pr.last_name)] as names,
           teamup.norm_name(pr.legal_name) as legal,
           pr.birthday, nullif(btrim(pr.usaw_number), '') as num, pr.usaw_expires as expires, pr.usaw_status as status,
             pr.pronouns
    from public.profiles pr where pr.closed_at is null
    union all
    select 'teamup', c.id, c.name, array(select teamup.norm_name(x) from unnest(c.name || c.other_names) x),
           null::text, c.birthday, nullif(btrim(c.usaw_number), ''), c.usaw_expires, c.usaw_status, c.pronouns
    from teamup.customers c where c.linked_user is null
  ), answers as (
    -- an answer about a TeamUp person who has since linked counts for their account
    select coalesce(a.profile_id, c.linked_user) as acct, a.customer_id as cust, a.member_number, a.answer
    from usawp.answers a left join teamup.customers c on c.id = a.customer_id
  ), said as (
    select p.person, r.kind, r.id,
           bool_or(a.answer = 'same') as same, bool_or(a.answer = 'not_same') as rejected
    from p
    join answers a on a.member_number = any (p.numbers)
    join recs r on (r.kind = 'account' and r.id = a.acct) or (r.kind = 'teamup' and r.id = a.cust)
    group by 1, 2, 3
  ), pairs as (
    select p.person, p.numbers, p.pbd, p.pexp, p.pstatus, p.ppron, r.kind, r.id, r.name, r.birthday, r.num, r.expires,
           r.status, r.pronouns,
           coalesce(s.same, false) as same, coalesce(s.rejected, false) as rejected,
           (r.num = any (p.numbers)) as num_hit,
           (p.fullname = any (r.names) or coalesce(p.fullname = r.legal, false)) as name_eq,
           (coalesce(p.fullname = r.legal, false) and not (p.fullname = any (r.names))) as legal_hit,
           (p.pbd is not null and r.birthday = p.pbd) as bd_eq,
           exists (select 1 from unnest(r.names) n
                   where p.lastname is not null and n <> p.fullname
                     and right(n, length(p.lastname) + 1) = ' ' || p.lastname) as last_eq
    from p cross join recs r
    left join said s on s.person = p.person and s.kind = r.kind and s.id = r.id
  ), ranked as (
    select *, case
      when same then 1
      when num_hit then 2
      when name_eq and bd_eq then 3
      when last_eq and bd_eq and not name_eq then 4
      when name_eq and (birthday is null or pbd is null) then 5
      when name_eq and birthday <> pbd then 6
    end as rule
    from pairs where not rejected
  ), best as (
    select *, min(rule) over (partition by person) as best_rule,
           min(case when legal_hit and rule in (3, 5, 6) then 1 else 0 end)
             over (partition by person, rule) as best_source
    from ranked where rule is not null
  ), chosen as (
    select *, count(*) over (partition by person) as n,
           (rule = 1 and coalesce(num, '') ~ '^\d{6,7}$' and not (num = any (numbers))) as confirmed_differs,
           (rule = 3 and coalesce(num, '') ~ '^\d{6,7}$' and not (num = any (numbers))) as review_differs
    from best where rule = best_rule
      and (case when legal_hit and rule in (3, 5, 6) then 1 else 0 end) = best_source
  ), grouped as (
    -- people whose one candidate is a record
    select c.person, c.rule, c.kind, c.id, c.pexp from chosen c where c.n = 1
  ), mates as (
    -- two people on the same record who are one person by the "same person" rule: both birthdays, and the same full
    -- name with birthdays at most 7 days apart, or the same last name and birthday (a nickname), or the same last name
    -- and first letter with birthdays at most 7 days apart
    select s.person, o.person as mate
    from grouped s join grouped o on o.kind = s.kind and o.id = s.id and o.person <> s.person
    join p a on a.person = s.person join p b on b.person = o.person
    where a.pbd is not null and b.pbd is not null
      and ((a.fullname = b.fullname and abs(a.pbd - b.pbd) <= 7)
        or (a.lastname <> '' and a.lastname = b.lastname and a.pbd = b.pbd)
        or (a.lastname <> '' and a.lastname = b.lastname and a.firstname <> ''
            and left(a.firstname, 1) = left(b.firstname, 1) and abs(a.pbd - b.pbd) <= 7))
  ), keepers as (
    -- the kept membership of each record, among the people who fold together (those the rule pairs with someone): the
    -- latest expiry (no expiry last), then the earlier person. A person the rule pairs with nobody is never kept.
    select distinct on (g.kind, g.id) g.person as keeper, g.rule
    from grouped g where exists (select 1 from mates m where m.person = g.person)
    order by g.kind, g.id, g.pexp desc nulls last, g.person
  ), passing as (
    -- the people that pass the rule with the kept membership
    select m.mate as person, k.keeper, g.rule
    from keepers k join mates m on m.person = k.keeper join grouped g on g.person = m.mate
  ), fold as (
    -- the kept membership and the people that pass the rule with it fold when none of them is matched by a remembered
    -- answer, or all of them are (a coach confirmed a combined card, so every number is remembered); mixed ones don't.
    -- Other people on the same record don't count: they stay cards of their own.
    select x.person, x.keeper from (
      select s.person, s.keeper,
             (bool_and(s.rule = 1) over (partition by s.keeper) and k.rule = 1)
             or (bool_and(s.rule <> 1) over (partition by s.keeper) and k.rule <> 1) as foldable
      from passing s join keepers k on k.keeper = s.keeper) x
    where x.foldable
  ), grp as (
    -- each kept person's folded memberships: the best rule any of them has against the record, and their numbers
    select fo.keeper, min(cf.rule) as rule, array_agg(u.num) as nums
    from fold fo join chosen cf on cf.person = fo.person cross join unnest(cf.numbers) u(num)
    group by fo.keeper
  ), filled as (
    select c.*, x.grule, x.gconfirmed_differs, x.greview_differs,
      case when x.gconfirmed_differs then '{}'::text[] else array_remove(array[
        case when c.numbers[1] ~ '^\d{6,7}$' and c.num is distinct from c.numbers[1] then 'usaw_number' end,
        case when c.pexp is not null and (c.expires is null or c.pexp > c.expires) then 'usaw_expires' end,
        -- not when a folded membership has another birthday: the player says which is theirs
        case when c.birthday is null and c.pbd is not null
                  and not exists (select 1 from fold fo join p fp on fp.person = fo.person
                                  where fo.keeper = c.person and fp.pbd <> c.pbd) then 'birthday' end,
        case when btrim(coalesce(c.pronouns, '')) = '' and usawp.map_pronouns(c.ppron) is not null then 'pronouns' end,
        case when c.pstatus is distinct from c.status then 'usaw_status' end], null) end as would_fill,
      -- folded people don't count: the kept person is worked out as if it were alone
      count(*) filter (where c.n = 1 and f.person is null) over (partition by c.kind, c.id) as wanted_by
    from chosen c left join fold f on f.person = c.person left join grp g on g.keeper = c.person
    -- a combined person matches by its best membership, and every number in it counts as its own
    cross join lateral (select least(c.rule, coalesce(g.rule, c.rule)) as grule,
                               coalesce(c.num = any (c.numbers || coalesce(g.nums, '{}')), false) as ours) y
    cross join lateral (select y.grule,
                               (y.grule = 1 and coalesce(c.num, '') ~ '^\d{6,7}$' and not y.ours) as gconfirmed_differs,
                               (y.grule = 3 and coalesce(c.num, '') ~ '^\d{6,7}$' and not y.ours) as greview_differs) x
  ), verdict as (
    select person,
           max(n) as n, max(grule) as rule, bool_and(gconfirmed_differs) as confirmed_differs,
           -- a remembered confirmation keeps its record; only the other contender goes to review
           bool_and(greview_differs) as review_differs, bool_or(wanted_by > 1 and grule <> 1) as shared,
           bool_and(cardinality(would_fill) = 0) as nothing,
           jsonb_agg(jsonb_build_object(
             'kind', kind, 'id', id, 'name', name, 'birthday', birthday, 'usaw_number', num, 'usaw_expires', expires,
             'usaw_status', status, 'legal_name_match', legal_hit and rule in (3, 5, 6),
             'would_fill', to_jsonb(would_fill)) order by kind, name, id) as candidates
    from filled group by person
  ), result as (
    select person, candidates,
      case when shared or n > 1 then 'review'
           when rule = 1 then case when confirmed_differs or nothing then 'no_change' else 'fill' end
           when rule = 2 then case when nothing then 'no_change' else 'fill' end
           when rule = 3 and not review_differs then case when nothing then 'no_change' else 'fill' end
           else 'review' end as outcome,
      case when shared then 'shared_record'
           when n > 1 then 'several'
           when rule = 1 then case when confirmed_differs then 'number_differs' else 'remembered' end
           when rule = 2 then 'number'
           when rule = 3 then case when review_differs then 'number_differs' else 'name_birthday' end
           when rule = 4 then 'first_name_differs'
           when rule = 5 then 'name_only'
           when rule = 6 then 'birthday_differs'
      end as reason
    from verdict
  )
  -- a folded person keeps its candidates (closing an account still finds it) and names the person it folded into
  update usawp.run_people rp
  set outcome = case when f.person is not null then 'folded' else r.outcome end,
      reason = case when f.person is not null then 'second_membership' else r.reason end,
      folded_into = f.keeper, candidates = r.candidates
  from result r left join fold f on f.person = r.person
  where rp.run_id = p_run and rp.person = r.person;

  -- each kept person: the folded people's numbers after its own (no repeats), and every membership, the kept one first,
  -- then newest expiry first
  update usawp.run_people k
  set numbers = k.numbers || array(
        select x.n from (
          select distinct on (u.n) u.n, f.expires, f.person, u.o
          from usawp.run_people f cross join unnest(f.numbers) with ordinality u(n, o)
          where f.run_id = p_run and f.folded_into = k.person and not (u.n = any (k.numbers))
          order by u.n, f.expires desc nulls last, f.person, u.o) x
        order by x.expires desc nulls last, x.person, x.o),
      memberships = (
        select jsonb_agg(jsonb_build_object('number', m.numbers[1], 'birthday', m.birthday, 'expires', m.expires,
                                            'status', m.status, 'membership_type', m.membership_type)
                         order by (m.person = k.person) desc, m.expires desc nulls last, m.person)
        from usawp.run_people m where m.run_id = p_run and (m.person = k.person or m.folded_into = k.person))
  where k.run_id = p_run
    and exists (select 1 from usawp.run_people f where f.run_id = p_run and f.folded_into = k.person);
end;
$_$;
