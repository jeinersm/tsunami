-- USA Water Polo import: one person with two memberships (docs/superpowers/specs/2026-12-21-usawp-two-memberships-design.md).
-- USA Water Polo sometimes keeps two memberships for one person. Two people in one upload who are each the single
-- candidate of the same record, and are one person by the rule below, become one card: the newest membership is kept
-- and the others fold into it. Each function below is its definition in 20261221120000_usawp_import.sql with only the
-- lines this feature needs changed. Gender is never read or stored.

-- 'folded': a membership folded into another person of the same upload (folded_into names that person).
-- memberships: on a kept person with folded memberships, each membership ({number, birthday, expires, status,
-- membership_type}), the kept one first, then newest expiry first; null otherwise.
alter table usawp.run_people drop constraint run_people_outcome_check;
alter table usawp.run_people add constraint run_people_outcome_check
  check (outcome in ('fill', 'review', 'none', 'no_change', 'no_number', 'folded'));
alter table usawp.run_people
  add column folded_into int,
  add column memberships jsonb;

-- Changed: the reset also clears folded_into and memberships and gives a kept person back its own numbers; the "same
-- person" rule folds people (fold) in groups that are all or none remembered; a kept person matches by the best rule in
-- its group, with every number in it counted as its own; folded people don't count towards wanted_by; the birthday
-- isn't filled when the memberships disagree on it; folded people are marked; and a second statement gives the kept
-- person their numbers and memberships.
create or replace function usawp.match(p_run uuid) returns void
language plpgsql security definer set search_path = public, usawp, teamup as $$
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
           pr.birthday, nullif(btrim(pr.usaw_number), '') as num, pr.usaw_expires as expires, pr.usaw_status as status, pr.pronouns
    from public.profiles pr where pr.closed_at is null
    union all
    select 'teamup', c.id, c.name, array(select teamup.norm_name(x) from unnest(c.name || c.other_names) x),
           c.birthday, nullif(btrim(c.usaw_number), ''), c.usaw_expires, c.usaw_status, c.pronouns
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
           (p.fullname = any (r.names)) as name_eq,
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
    select *, min(rule) over (partition by person) as best_rule
    from ranked where rule is not null
  ), chosen as (
    select *, count(*) over (partition by person) as n,
           (rule = 1 and coalesce(num, '') ~ '^\d{6,7}$' and not (num = any (numbers))) as confirmed_differs,
           (rule = 3 and coalesce(num, '') ~ '^\d{6,7}$' and not (num = any (numbers))) as review_differs
    from best where rule = best_rule
  ), grouped as (
    -- people whose one candidate is a record, grouped by that record; the kept membership is the latest expiry (no
    -- expiry last), then the earlier person
    select c.person, first_value(c.person) over w as keeper,
           bool_and(c.rule = 1) over w or bool_and(c.rule <> 1) over w as foldable
    from chosen c where c.n = 1
    window w as (partition by c.kind, c.id order by c.pexp desc nulls last, c.person
                 rows between unbounded preceding and unbounded following)
  ), single as (
    -- a group folds when none of it is matched by a remembered answer, or all of it is (a coach confirmed a combined
    -- card, so every number is remembered); mixed groups don't
    select person, keeper from grouped where foldable
  ), fold as (
    -- the "same person" rule, against the kept membership: both birthdays, and the same full name with birthdays at
    -- most 7 days apart, or the same last name and birthday (a nickname), or the same last name and first letter with
    -- birthdays at most 7 days apart
    select s.person, s.keeper
    from single s join p a on a.person = s.person join p b on b.person = s.keeper
    where s.person <> s.keeper and a.pbd is not null and b.pbd is not null
      and ((a.fullname = b.fullname and abs(a.pbd - b.pbd) <= 7)
        or (a.lastname <> '' and a.lastname = b.lastname and a.pbd = b.pbd)
        or (a.lastname <> '' and a.lastname = b.lastname and a.firstname <> ''
            and left(a.firstname, 1) = left(b.firstname, 1) and abs(a.pbd - b.pbd) <= 7))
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
             'usaw_status', status, 'would_fill', to_jsonb(would_fill)) order by kind, name, id) as candidates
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
$$;

-- Changed: j also carries memberships and folded_into. A folded person has no targets (its outcome is neither a sure
-- match nor a review card), so it is never needs_action or a conflict.
create or replace function usawp.people_live(p_run uuid)
returns table (person int, outcome text, bad_dates int, needs_action boolean, conflict boolean, targets jsonb, j jsonb)
language sql stable set search_path = public, usawp, teamup as $$
  with live as (
    -- each candidate gets the latest answer about that record and any of the person's numbers; an answer about a
    -- TeamUp person who has since linked counts for their account
    select rp.*,
      coalesce((select jsonb_agg(c.value || jsonb_build_object('answer', (
                  select a.answer from usawp.answers a left join teamup.customers tc on tc.id = a.customer_id
                  where a.member_number = any (rp.numbers)
                    and ((c.value ->> 'kind' = 'account'
                          and (a.profile_id = (c.value ->> 'id')::uuid or tc.linked_user = (c.value ->> 'id')::uuid))
                      or (c.value ->> 'kind' = 'teamup' and a.customer_id = (c.value ->> 'id')::uuid))
                  order by a.answered_at desc, a.id limit 1)) order by c.ord)
                from jsonb_array_elements(rp.candidates) with ordinality c(value, ord)), '[]'::jsonb) as cands
    from usawp.run_people rp where rp.run_id = p_run
  ), ans as (
    select l.*, x.answer,
      coalesce((select jsonb_agg(jsonb_build_object('kind', e ->> 'kind', 'id', e ->> 'id'))
                from jsonb_array_elements(l.cands) e
                where (l.outcome = 'review' and e ->> 'answer' = 'same')
                   or (l.outcome in ('fill', 'no_change') and l.reason is distinct from 'number_differs'
                       and e ->> 'answer' is distinct from 'not_same')), '[]'::jsonb) as targets
    from live l
    cross join lateral (select case
      when exists (select 1 from jsonb_array_elements(l.cands) e where e ->> 'answer' = 'same') then 'same'
      when jsonb_array_length(l.cands) > 0
           and not exists (select 1 from jsonb_array_elements(l.cands) e where e ->> 'answer' is distinct from 'not_same') then 'not_same'
      end as answer) x
  ), hits as (
    select a.person, t.value as rec from ans a, jsonb_array_elements(a.targets) t
  ), clash as (
    select h.person from hits h join hits o on o.rec = h.rec and o.person <> h.person
    union
    select a.person from ans a join ans b on b.person <> a.person and a.numbers && b.numbers
    where a.targets <> '[]'::jsonb and b.targets <> '[]'::jsonb
  )
  select a.person, a.outcome, a.bad_dates,
    (a.status in ('Action Required', 'Unpaid', 'Invalid')
     and ((a.outcome in ('fill', 'no_change') and a.reason is distinct from 'number_differs')
          or (a.outcome = 'review' and a.answer = 'same'))),
    k.person is not null, a.targets,
    jsonb_build_object(
      'person', a.person, 'numbers', to_jsonb(a.numbers), 'first_name', a.first_name, 'last_name', a.last_name,
      'birthday', a.birthday, 'status', a.status, 'expires', a.expires, 'membership_type', a.membership_type,
      'pronouns', a.pronouns, 'outcome', a.outcome, 'reason', a.reason,
      'candidates', a.cands, 'answer', a.answer, 'conflict', k.person is not null,
      'memberships', a.memberships, 'folded_into', a.folded_into)
  from ans a left join clash k on k.person = a.person
$$;

-- Changed: counts.folded (folded people) and counts.two_memberships (kept people with memberships). Folded people are
-- in no list: they are shown inside the kept person's card.
create or replace function public.coach_usawp_preview(p_run uuid) returns jsonb
language plpgsql security definer set search_path = public, usawp as $$
declare r usawp.runs; res jsonb;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into r from usawp.runs where id = p_run;
  if not found then raise exception 'That import was not found.'; end if;

  select jsonb_build_object(
    'counts', jsonb_build_object(
      'people', count(*),
      'fill', count(*) filter (where outcome = 'fill'),
      'review', count(*) filter (where outcome = 'review'),
      'no_change', count(*) filter (where outcome = 'no_change'),
      'none', count(*) filter (where outcome = 'none'),
      'no_number', count(*) filter (where outcome = 'no_number'),
      'no_name', coalesce((r.summary ->> 'no_name')::int, 0),
      'needs_action', count(*) filter (where needs_action),
      'conflicts', count(*) filter (where conflict),
      'bad_dates', count(*) filter (where bad_dates > 0),
      'folded', count(*) filter (where outcome = 'folded'),
      'two_memberships', count(*) filter (where jsonb_typeof(j -> 'memberships') = 'array')),
    'fill', coalesce(jsonb_agg(j order by person) filter (where outcome = 'fill'), '[]'),
    'review', coalesce(jsonb_agg(j order by person) filter (where outcome = 'review'), '[]'),
    'no_change', coalesce(jsonb_agg(j order by person) filter (where outcome = 'no_change'), '[]'),
    'none', coalesce(jsonb_agg(j order by person) filter (where outcome = 'none'), '[]'),
    'needs_action', coalesce(jsonb_agg(j order by person) filter (where needs_action), '[]'),
    'conflicts', coalesce(jsonb_agg(j order by person) filter (where conflict), '[]'))
  into res from usawp.people_live(p_run);
  return res || jsonb_build_object('run', to_jsonb(r));
end;
$$;
