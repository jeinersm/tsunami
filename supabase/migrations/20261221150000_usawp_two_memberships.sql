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

-- Two memberships of one person: the open question for the player. It holds the person's memberships, newest first
-- (see run_people.memberships), and is written by Apply only. No update grant: a player reads it and never writes it.
alter table public.profiles add column usaw_choice jsonb;
alter table teamup.customers add column usaw_choice jsonb;

-- Changed: a kept person's memberships are saved on its record as the question for the player (usaw_choice, counted as
-- asked), and the birthday is left out when the memberships disagree on it. A person with one membership whose record
-- holds a question and ends up with one of the person's numbers clears the question (USA Water Polo combined the two, or
-- only one is left; counted as cleared), even when nothing else changes.
-- Apply a staged run: fill each sure match and each card answered "same" by the spec's fill rules, set the membership
-- status and its date, write the roster, and mark the run applied. Answers are read live.
create or replace function public.coach_usawp_apply(p_run uuid) returns jsonb
language plpgsql security definer set search_path = public, usawp, teamup as $$
declare
  r usawp.runs;
  actor uuid := public.current_actor();
  prev_actor text := coalesce(current_setting('app.actor', true), '');
  labels constant jsonb := '{"usaw_number": "member number", "usaw_expires": "expiry", "birthday": "birthday",
                             "pronouns": "pronouns", "usaw_status": "membership status"}';
  t record;
  cur record;
  ch text[];
  filled int := 0;
  asked int := 0;
  cleared int := 0;
  clear_q boolean;
  by_field jsonb := '{"usaw_number": 0, "usaw_expires": 0, "birthday": 0, "pronouns": 0, "usaw_status": 0}';
  confirmed int;
  skipped_review int;
  conflicts int;
  f text;
  ppl jsonb;
  res jsonb;
  last_applied timestamptz;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select * into r from usawp.runs where id = p_run for update;
  if not found then raise exception 'That import was not found.'; end if;
  if r.status = 'applied' then raise exception 'This import was already applied.'; end if;
  if r.staged_at < now() - interval '1 day' then
    raise exception 'Upload the export again: this one is more than a day old.';
  end if;
  -- any later run counts, whatever its status: two uploads at once can both be left 'staged'
  if r.status = 'superseded' or exists (select 1 from usawp.runs o where o.id <> r.id and o.staged_at > r.staged_at) then
    raise exception 'Upload the export again: a newer one was uploaded since.';
  end if;

  -- an answer given since the last applied import has not been applied yet (it may have been given on this run or on
  -- an upload this one replaced); an older one has, and its record may have changed since
  select coalesce(max(o.applied_at), '-infinity') into last_applied from usawp.runs o where o.status = 'applied';

  -- one read of the people, their live answers and conflicts, used for the counts and the fills
  select coalesce(jsonb_agg(to_jsonb(l) - 'j'), '[]'::jsonb) into ppl from usawp.people_live(p_run) l;
  select count(*) filter (where outcome = 'review' and targets <> '[]'::jsonb and not conflict),
         count(*) filter (where outcome = 'review' and targets = '[]'::jsonb and not conflict),
         count(*) filter (where conflict)
  into confirmed, skipped_review, conflicts
  from jsonb_to_recordset(ppl) as l(outcome text, targets jsonb, conflict boolean);

  for t in
    select l.person, l.outcome, x.value ->> 'kind' as kind, (x.value ->> 'id')::uuid as id,
           rp.numbers, rp.memberships as mems,
           case when rp.memberships is not null and exists (select 1 from jsonb_array_elements(rp.memberships) m
                                                            where (m ->> 'birthday')::date is distinct from rp.birthday)
                then null else rp.birthday end as pbd, rp.expires as pexp, rp.status as pstatus, usawp.map_pronouns(rp.pronouns) as ppron
    from jsonb_to_recordset(ppl) as l(person int, outcome text, targets jsonb, conflict boolean)
    join usawp.run_people rp on rp.run_id = p_run and rp.person = l.person
    cross join lateral jsonb_array_elements(l.targets) x
    where not l.conflict
    order by l.person, x.value ->> 'id'
  loop
    if t.kind = 'account' then
      select nullif(btrim(p.usaw_number), '') as num, p.usaw_expires as exp, p.birthday as bd, p.pronouns as pron,
             p.usaw_status as st, p.usaw_status_as_of as asof, trim(p.first_name || ' ' || p.last_name) as name,
             p.usaw_choice as choice
      into cur from public.profiles p where p.id = t.id and p.closed_at is null for update;
    else
      select nullif(btrim(c.usaw_number), '') as num, c.usaw_expires as exp, c.birthday as bd, c.pronouns as pron,
             c.usaw_status as st, c.usaw_status_as_of as asof, c.name, c.usaw_choice as choice
      into cur from teamup.customers c where c.id = t.id for update;
    end if;
    if not found then continue; end if;
    -- a valid number that isn't one of the person's: only a card confirmed since the last import replaces it; after an
    -- earlier confirmation the player has typed another number since, so change nothing (status included). A card
    -- answered "Same person" on two records comes back as a card each month, so the answer's age decides, not the card.
    if cur.num ~ '^\d{6,7}$' and not (cur.num = any (t.numbers))
       and not (t.outcome = 'review' and exists (
         select 1 from usawp.answers a left join teamup.customers tc on tc.id = a.customer_id
         where a.answer = 'same' and a.member_number = any (t.numbers) and a.answered_at > last_applied
           and ((t.kind = 'account' and (a.profile_id = t.id or tc.linked_user = t.id))
             or (t.kind = 'teamup' and a.customer_id = t.id)))) then
      continue;
    end if;

    ch := array_remove(array[
      case when t.numbers[1] ~ '^\d{6,7}$' and cur.num is distinct from t.numbers[1] then 'usaw_number' end,
      case when t.pexp is not null and (cur.exp is null or t.pexp > cur.exp) then 'usaw_expires' end,
      case when cur.bd is null and t.pbd is not null then 'birthday' end,
      case when btrim(coalesce(cur.pron, '')) = '' and t.ppron is not null then 'pronouns' end,
      case when cur.st is distinct from t.pstatus then 'usaw_status' end], null);
    -- a person with one membership answers a question left on the record from a month with two, once the record ends
    -- up with one of the person's numbers
    clear_q := t.mems is null and cur.choice is not null
               and coalesce(case when 'usaw_number' = any (ch) then t.numbers[1] else cur.num end, '') = any (t.numbers);
    -- a combined person's memberships go on the record as the question, and a question to clear goes, even when
    -- nothing else changed
    if cardinality(ch) = 0 and cur.asof is not distinct from r.export_date and t.mems is null and not clear_q then
      continue;
    end if;

    if t.kind = 'account' then
      -- The import writes its own usawp_fill line below. Setting app.actor to the player makes zz_activity treat this
      -- as the player's own edit, so it adds no second "profile_edited" line; restored right after. Any future
      -- profiles trigger must not take current_actor() as the editor during Apply: here it is the player, not the coach.
      perform set_config('app.actor', t.id::text, true);
      perform set_config('usawp.applying', 'on', true);   -- keeps usawp_clear_status from clearing the status written below
      update public.profiles set
        usaw_number = case when 'usaw_number' = any (ch) then t.numbers[1] else usaw_number end,
        usaw_expires = case when 'usaw_expires' = any (ch) then t.pexp else usaw_expires end,
        birthday = case when 'birthday' = any (ch) then t.pbd else birthday end,
        pronouns = case when 'pronouns' = any (ch) then t.ppron else pronouns end,
        usaw_status = t.pstatus, usaw_status_as_of = r.export_date,
        usaw_choice = case when t.mems is not null then t.mems when clear_q then null else usaw_choice end
      where id = t.id;
      perform set_config('app.actor', prev_actor, true);
      perform set_config('usawp.applying', 'off', true);
    else
      update teamup.customers set
        usaw_number = case when 'usaw_number' = any (ch) then t.numbers[1] else usaw_number end,
        usaw_expires = case when 'usaw_expires' = any (ch) then t.pexp else usaw_expires end,
        birthday = case when 'birthday' = any (ch) then t.pbd else birthday end,
        pronouns = case when 'pronouns' = any (ch) then t.ppron else pronouns end,
        usaw_status = t.pstatus, usaw_status_as_of = r.export_date,
        usaw_choice = case when t.mems is not null then t.mems when clear_q then null else usaw_choice end,
        updated_at = case when cardinality(ch) > 0 or clear_q then now() else updated_at end
      where id = t.id;
    end if;

    if t.mems is not null then asked := asked + 1; end if;
    if clear_q then cleared := cleared + 1; end if;

    if cardinality(ch) > 0 then
      filled := filled + 1;
      foreach f in array ch loop
        by_field := jsonb_set(by_field, array[f], to_jsonb((by_field ->> f)::int + 1));
      end loop;
      -- which fields changed, never their values
      insert into public.activity_log (actor, actor_name, action, subject_user, subject_name, summary, details)
      values (actor, case when actor is null then '' else public.person_name(actor) end, 'usawp_fill',
              case when t.kind = 'account' then t.id end, coalesce(cur.name, ''),
              'Filled in ' || coalesce(nullif(cur.name, ''), 'someone') || '''s USA Water Polo details from the import: '
                || (select string_agg(labels ->> x, ', ' order by o) from unnest(ch) with ordinality u(x, o)),
              jsonb_build_object('run', p_run, 'kind', t.kind, 'record', t.id, 'fields', to_jsonb(ch)));
    end if;
  end loop;

  -- the roster: every number of every person, folded numbers too; numbers absent from this export stay. One number can
  -- sit with two people (rows that didn't fold: another spelling, a missing birthday): keep one row per number, from
  -- the person whose own number it is, then the latest expiry
  insert into usawp.roster as ro (member_number, first_name, last_name, birthday, status, expires, membership_type, pronouns,
                                  first_seen_run, last_seen_run, updated_at)
  select distinct on (n) n, rp.first_name, rp.last_name, rp.birthday, rp.status, rp.expires, rp.membership_type, rp.pronouns,
         p_run, p_run, now()
  from usawp.run_people rp cross join unnest(rp.numbers) n
  where rp.run_id = p_run
  order by n, (n = rp.numbers[1]) desc, rp.expires desc nulls last, rp.person
  on conflict (member_number) do update set
    first_name = excluded.first_name, last_name = excluded.last_name, birthday = excluded.birthday, status = excluded.status,
    expires = excluded.expires, membership_type = excluded.membership_type, pronouns = excluded.pronouns,
    first_seen_run = coalesce(ro.first_seen_run, excluded.first_seen_run), last_seen_run = excluded.last_seen_run,
    updated_at = excluded.updated_at;

  res := jsonb_build_object('filled', filled, 'by_field', by_field, 'confirmed', confirmed,
                            'skipped_review', skipped_review, 'conflicts', conflicts, 'asked', asked,
                            'cleared', cleared);
  -- wall clock: an answer given after this Apply, in the same transaction, is still newer than it
  update usawp.runs set status = 'applied', applied_at = clock_timestamp(), applied_by = actor, summary = coalesce(summary, '{}') || res
  where id = p_run;
  -- the run's people go (their candidates name accounts and TeamUp people); the summary keeps the history line
  delete from usawp.run_people where run_id = p_run;
  return res;
end;
$$;


-- Changed: a final column, usaw_choice_pending, true while a player has a USA Water Polo question to answer.
-- Members show the status and the question. Their columns change, so each is dropped and made again with its grants.
drop function if exists public.coach_members(integer);
create function public.coach_members(p_days integer DEFAULT 90)
 RETURNS TABLE(id uuid, email text, first_name text, last_name text, role app_role, phone text, usaw_number text, usaw_expires date, birthday date, age_dec31 integer, emergency_name text, emergency_relationship text, emergency_phone text, created_at timestamp with time zone, tier_id uuid, tier_name text, tier_set boolean, tier_until date, tier_note text, can_sign_up boolean, membership_status text, membership_plan text, membership_renews timestamp with time zone, agreements_ok boolean, sign_in text, practices integer, cancels integer, late_cancels integer, no_shows integer, last_practice timestamp with time zone, gender text, pronouns text, address_line1 text, address_line2 text, city text, region text, postcode text, country text, marketing_preference text, medical_notes text, profile_confirmed_at timestamp with time zone, membership_covers boolean, membership_ends boolean, membership_source text, membership_note text, complimentary boolean, credits_left integer, usaw_status text, usaw_status_as_of date, usaw_choice_pending boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  return query
  select p.id, p.email, p.first_name, p.last_name, p.role, p.phone,
    p.usaw_number, p.usaw_expires, p.birthday,
    case when p.birthday is null then null
         else extract(year from age(make_date(extract(year from (now() at time zone 'America/Los_Angeles'))::int, 12, 31), p.birthday))::int end,
    p.emergency_name, p.emergency_relationship, p.emergency_phone, p.created_at,
    t.id, t.name, p.tier_id is not null and (p.tier_until is null or p.tier_until >= (now() at time zone 'America/Los_Angeles')::date),
    p.tier_until, p.tier_note, coalesce(t.can_sign_up, true),
    m.status, pl.name, m.current_period_end,
    public.missing_agreement(p.id) is null,
    coalesce((select string_agg(x, ', ') from jsonb_array_elements_text(coalesce(u.raw_app_meta_data -> 'providers', '[]'::jsonb)) x), 'email'),
    coalesce(c.practices, 0) + tc.practices, coalesce(c.cancels, 0) + tc.cancels, coalesce(c.late_cancels, 0) + tc.late_cancels,
    coalesce(c.no_shows, 0) + tc.no_shows, greatest(c.last_practice, tc.last_practice),
    p.gender, p.pronouns, p.address_line1, p.address_line2, p.city, p.region, p.postcode, p.country,
    p.marketing_preference, p.medical_notes, p.profile_confirmed_at,
    public.member_covers(p.id, now()), m.cancel_at_period_end, m.source, m.note,
    pl.billing = 'coach' and public.member_covers(p.id, now()),
    coalesce((select sum(public.credits_left(cr.id))::int from public.credits cr where cr.user_id = p.id
              and (cr.expires_on is null or cr.expires_on >= (now() at time zone 'America/Los_Angeles')::date)), 0),
    p.usaw_status, p.usaw_status_as_of, p.usaw_choice is not null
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
$function$;

revoke execute on function public.coach_members(int) from public, anon;
grant execute on function public.coach_members(int) to authenticated;



-- ---- The player's answer, and the question's life ------------------------------------------------------------------

-- The player's choice, remembered for the next import: same for the picked number, not the same for the other numbers of
-- the question. Earlier answers on those numbers for this profile, and for its linked TeamUp records (they count as the
-- account's), are replaced. Called only by choose_usawp_membership and the usawp_clear_status trigger, for the profile
-- they are changing; nobody else may run it.
create or replace function usawp.remember_choice(p_profile uuid, p_choice jsonb, p_pick text, p_by uuid) returns void
language sql set search_path = '' as $$
  delete from usawp.answers
  where member_number in (select e ->> 'number' from jsonb_array_elements(p_choice) e)
    and (profile_id = p_profile or customer_id in (select tc.id from teamup.customers tc where tc.linked_user = p_profile));
  insert into usawp.answers (profile_id, member_number, answer, answered_by, answered_at)
  select p_profile, n, case when n = p_pick then 'same' else 'not_same' end, p_by, clock_timestamp()
  from (select distinct e ->> 'number' as n from jsonb_array_elements(p_choice) e) x
  where n is not null;
$$;
revoke execute on function usawp.remember_choice(uuid, jsonb, text, uuid) from public, anon, authenticated;

-- Changed: a number that changes outside Apply (and outside a choice) also clears the open question: the player typed
-- their own number, so the question is answered. When the typed number is one the question offered, the answers are
-- saved as a choice of it would save them (usawp.remember_choice), so the next import keeps it. A number not on offer
-- saves no answers. Security definer so it can write those answers, which a player cannot; as a trigger function it
-- cannot be called directly, and it writes answers only for the profile being updated.
create or replace function usawp.clear_status() returns trigger
language plpgsql security definer set search_path = '' as $$
declare typed text := nullif(btrim(new.usaw_number), '');
begin
  if new.usaw_number is distinct from old.usaw_number
     and new.usaw_status_as_of is not distinct from old.usaw_status_as_of
     and coalesce(current_setting('usawp.applying', true), '') <> 'on' then
    new.usaw_status := null;
    new.usaw_status_as_of := null;
    if old.usaw_choice is not null
       and typed in (select e ->> 'number' from jsonb_array_elements(old.usaw_choice) e) then
      perform usawp.remember_choice(new.id, old.usaw_choice, typed, public.current_actor());
    end if;
    new.usaw_choice := null;
  end if;
  return new;
end;
$$;

-- The player picks which membership is theirs. The number, expiry, status and birthday (when the membership has one)
-- come from the picked entry of the question; the question closes; the answer is remembered for the next import:
-- same for the pick, not the same for the others. Only the signed-in player's own profile is touched. When the picked
-- number is the one the profile already holds, its expiry never moves back: a later expiry (an import renewed it since)
-- stays, with its status.
create or replace function public.choose_usawp_membership(p_number text) returns public.profiles
language plpgsql security definer set search_path = public, usawp as $$
declare
  me uuid := auth.uid();
  pf public.profiles;
  pick jsonb;
  keep boolean;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  select * into pf from public.profiles where id = me for update;
  if not found or pf.usaw_choice is null then raise exception 'There is nothing to choose.'; end if;
  select e into pick from jsonb_array_elements(pf.usaw_choice) e where e ->> 'number' = btrim(p_number) limit 1;
  if pick is null then raise exception 'That membership is not one of yours.'; end if;
  keep := nullif(btrim(pf.usaw_number), '') = pick ->> 'number' and pf.usaw_expires is not null
          and (pick ->> 'expires' is null or pf.usaw_expires > (pick ->> 'expires')::date);
  -- answers filed under the player's linked TeamUp records count as the account's, so they are replaced too
  perform usawp.remember_choice(me, pf.usaw_choice, pick ->> 'number', me);

  perform set_config('usawp.applying', 'on', true);   -- keeps usawp_clear_status from clearing the status written below
  update public.profiles set
    usaw_number = pick ->> 'number',
    usaw_expires = case when keep then usaw_expires else (pick ->> 'expires')::date end,
    usaw_status = case when keep then usaw_status else pick ->> 'status' end,
    birthday = coalesce((pick ->> 'birthday')::date, birthday),
    usaw_choice = null
  where id = me
  returning * into pf;
  perform set_config('usawp.applying', 'off', true);

  -- which profile, never the member numbers
  insert into public.activity_log (actor, actor_name, action, subject_user, subject_name, summary, details)
  values (me, public.person_name(me), 'usawp_choice', me, public.person_name(me),
          'Chose their USA Water Polo membership', jsonb_build_object('record', me));
  return pf;
end;
$$;
revoke execute on function public.choose_usawp_membership(text) from public, anon;
grant execute on function public.choose_usawp_membership(text) to authenticated;

-- Changed: the TeamUp person's open question (usaw_choice) comes to the account when the account has none and ends up
-- with one of the offered numbers or none (and then leaves the TeamUp record), and it is left out of the "details changed, confirm again" comparison.
create or replace function teamup.link(p_customer uuid, p_user uuid, p_by uuid) returns jsonb
language plpgsql security definer set search_path = public, teamup as $$
declare c teamup.customers; other uuid; before public.profiles; after public.profiles;
begin
  select * into c from teamup.customers where id = p_customer for update;
  if not found then raise exception 'No such TeamUp person.'; end if;
  if c.linked_user is not null and c.linked_user <> p_user then
    raise exception 'This TeamUp record is already connected to another account.';
  end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'No such account.'; end if;
  select id into other from teamup.customers where linked_user = p_user and id <> c.id order by linked_at nulls last, id limit 1;
  if other is not null then
    perform teamup.merge(other, c.id);
    select * into c from teamup.customers where id = other for update;
  end if;
  update teamup.customers set linked_user = p_user, linked_at = coalesce(linked_at, now()), linked_by = p_by, no_auto_link = false
  where id = c.id;
  select * into before from public.profiles where id = p_user;
  update public.profiles p set
    first_name = case when p.first_name = '' then split_part(trim(c.name), ' ', 1) else p.first_name end,
    last_name = case when p.last_name = '' then regexp_replace(trim(c.name), '^\S+\s*', '') else p.last_name end,
    phone = coalesce(p.phone, c.phone), birthday = coalesce(p.birthday, c.birthday),
    gender = coalesce(p.gender, c.gender), pronouns = coalesce(p.pronouns, c.pronouns),
    address_line1 = coalesce(p.address_line1, c.address_line1), address_line2 = coalesce(p.address_line2, c.address_line2),
    city = coalesce(p.city, c.city), region = coalesce(p.region, c.region), postcode = coalesce(p.postcode, c.postcode),
    country = coalesce(p.country, c.country),
    emergency_name = coalesce(p.emergency_name, c.emergency_name),
    emergency_relationship = coalesce(p.emergency_relationship, c.emergency_relationship),
    emergency_phone = coalesce(p.emergency_phone, c.emergency_phone),
    usaw_number = coalesce(p.usaw_number, c.usaw_number),
    usaw_expires = greatest(p.usaw_expires, case when btrim(coalesce(p.usaw_number, c.usaw_number)) is not distinct from btrim(c.usaw_number)
                                                 then c.usaw_expires end),
    -- the TeamUp person's expiry and status come over only when the account ends up with the person's number; the status when it is newer than the account's and belongs to the number the account ends up with
    usaw_status = case when c.usaw_status_as_of is not null and (p.usaw_status_as_of is null or p.usaw_status_as_of < c.usaw_status_as_of)
                            and btrim(coalesce(p.usaw_number, c.usaw_number)) is not distinct from btrim(c.usaw_number)
                       then c.usaw_status else p.usaw_status end,
    usaw_status_as_of = case when c.usaw_status_as_of is not null and (p.usaw_status_as_of is null or p.usaw_status_as_of < c.usaw_status_as_of)
                                  and btrim(coalesce(p.usaw_number, c.usaw_number)) is not distinct from btrim(c.usaw_number)
                             then c.usaw_status_as_of else p.usaw_status_as_of end,
    marketing_preference = coalesce(p.marketing_preference, c.marketing_preference),
    -- the TeamUp person's open question comes along when the account has none and ends up with one of the offered numbers or none
    usaw_choice = case when p.usaw_choice is null and c.usaw_choice is not null
                            and (coalesce(p.usaw_number, c.usaw_number) is null
                                 or btrim(coalesce(p.usaw_number, c.usaw_number)) in (select e ->> 'number' from jsonb_array_elements(c.usaw_choice) e))
                       then c.usaw_choice else p.usaw_choice end
  where p.id = p_user
  returning p.* into after;
  -- Anything filled in from TeamUp: the player confirms their details before signing up.
  -- (USA Water Polo's own details, expiry, status and question, never ask the player to confirm again)
  if to_jsonb(after) - array['usaw_expires', 'usaw_status', 'usaw_status_as_of', 'usaw_choice']
     is distinct from to_jsonb(before) - array['usaw_expires', 'usaw_status', 'usaw_status_as_of', 'usaw_choice'] then
    update public.profiles set profile_confirmed_at = null where id = p_user;
  end if;
  -- the question moved to the account: it no longer stays on the TeamUp record (it would come back at a later link)
  if c.usaw_choice is not null and after.usaw_choice is not distinct from c.usaw_choice then
    update teamup.customers set usaw_choice = null where id = c.id;
  end if;
  -- The person's remembered USA Water Polo answers now belong to the account. On the same member number the later
  -- answer wins (usawp.answers has no uniqueness rule, so say it here).
  delete from usawp.answers x using teamup.customers tc
  where x.customer_id = tc.id and tc.linked_user = p_user
    and exists (select 1 from usawp.answers y where y.profile_id = p_user and y.member_number = x.member_number
                                                and y.answered_at >= x.answered_at);
  delete from usawp.answers y
  where y.profile_id = p_user
    and exists (select 1 from usawp.answers x join teamup.customers tc on tc.id = x.customer_id
                where tc.linked_user = p_user and x.member_number = y.member_number);
  update usawp.answers x set profile_id = p_user, customer_id = null
  from teamup.customers tc where x.customer_id = tc.id and tc.linked_user = p_user;
  -- The import's log lines about the TeamUp person (filled in, answered) now belong to the account, so closing it
  -- finds them. (A merge above already moved the other record's lines to c.)
  update public.activity_log set subject_user = p_user
  where subject_user is null and action in ('usawp_fill', 'usawp_answer', 'usawp_undo') and details ->> 'kind' = 'teamup'
    and details ->> 'record' in (c.id::text, p_customer::text);
  return teamup.apply(c.id, p_user);
end;
$$;

-- Changed: the combined record keeps the other record's open question when it has none (usaw_choice).
create or replace function teamup.merge(p_keep uuid, p_drop uuid) returns uuid
language plpgsql security definer set search_path = public, teamup as $$
declare k teamup.customers; d teamup.customers; moved_fp text;
begin
  if p_keep is null or p_drop is null or p_keep = p_drop then raise exception 'Choose two different TeamUp people.'; end if;
  -- Lock both in a fixed order so two merges at once cannot deadlock.
  perform 1 from teamup.customers where id in (p_keep, p_drop) order by id for update;
  select * into k from teamup.customers where id = p_keep;
  select * into d from teamup.customers where id = p_drop;
  if k.id is null or d.id is null then raise exception 'No such TeamUp person.'; end if;
  if k.linked_user is not null and d.linked_user is not null and k.linked_user <> d.linked_user then
    raise exception 'These two TeamUp records are connected to different accounts. Disconnect one first.';
  end if;

  -- The other record's TeamUp rows are filed under the combined record's email (if it has none, it takes theirs).
  if d.email is not null and k.email is not null then
    update teamup.attendances set email = k.email where email = d.email;
    update teamup.invoices set email = k.email where email = d.email;
    update teamup.memberships set email = k.email where email = d.email;
    update teamup.account_credits set email = k.email where email = d.email;
  end if;
  update public.memberships set teamup_customer = k.id where teamup_customer = d.id;
  update public.credits set teamup_customer = k.id where teamup_customer = d.id;
  update teamup.aliases set customer = k.id where customer = d.id;
  -- Review notes about the other record: suggestions it was part of are worked out again from the combined record.
  delete from teamup.dupe_hints where d.id in (a, b);
  delete from teamup.not_same where d.id in (a, b);
  -- The other record's remembered USA Water Polo answers move to the combined record (the later answer wins on a number).
  delete from usawp.answers x
  where x.customer_id = d.id
    and exists (select 1 from usawp.answers y where y.customer_id = k.id and y.member_number = x.member_number
                                                and y.answered_at >= x.answered_at);
  delete from usawp.answers y
  where y.customer_id = k.id
    and exists (select 1 from usawp.answers x where x.customer_id = d.id and x.member_number = y.member_number);
  update usawp.answers set customer_id = k.id where customer_id = d.id;
  -- The import's log lines about the other record now point at the combined one, and at its account if either has one.
  update public.activity_log set details = jsonb_set(details, '{record}', to_jsonb(k.id::text)),
    subject_user = coalesce(subject_user, k.linked_user, d.linked_user)
  where action in ('usawp_fill', 'usawp_answer', 'usawp_undo') and details ->> 'kind' = 'teamup' and details ->> 'record' = d.id::text;
  update public.activity_log set subject_user = coalesce(k.linked_user, d.linked_user)
  where coalesce(k.linked_user, d.linked_user) is not null and subject_user is null
    and action in ('usawp_fill', 'usawp_answer', 'usawp_undo') and details ->> 'kind' = 'teamup' and details ->> 'record' = k.id::text;
  delete from teamup.customers where id = d.id;    -- its email and fingerprint are unique: free them first

  -- Remember the other record, so later uploads add to this one and either email connects it. A record with an email
  -- is found by its email; a no-email fingerprint is kept only as an alias, so that person's no-email Customer List
  -- row fills gaps instead of overwriting the row TeamUp has under the email.
  moved_fp := case when k.email is null and d.email is not null then k.fingerprint end;
  insert into teamup.aliases (key, customer, added_by)
  select x, k.id, auth.uid()
  from unnest(array[case when d.email is not null and k.email is not null then 'email:' || d.email end,
                    'fp:' || d.fingerprint, 'fp:' || moved_fp]) x
  where x is not null
  on conflict (key) do update set customer = excluded.customer;

  update teamup.customers set
    email = coalesce(email, d.email),
    fingerprint = case when moved_fp is not null then null else fingerprint end,
    name = case when name = '' then d.name else name end,
    other_names = (
      select coalesce(array_agg(x order by o), '{}')
      from (select distinct on (teamup.norm_name(x)) x, o
            from unnest(k.other_names || array[d.name] || d.other_names) with ordinality u(x, o)
            where teamup.norm_name(x) <> '' and teamup.norm_name(x) <> teamup.norm_name(case when k.name = '' then d.name else k.name end)
            order by teamup.norm_name(x), o) s),
    phone = coalesce(phone, d.phone), usaw_number = coalesce(usaw_number, d.usaw_number),
    usaw_choice = coalesce(usaw_choice, d.usaw_choice),
    -- the other record's expiry and status come over only when they belong to the number the combined record ends up with
    usaw_expires = greatest(usaw_expires, case when (coalesce(nullif(btrim(d.usaw_number), ''), '') = coalesce(nullif(btrim(coalesce(usaw_number, d.usaw_number)), ''), '')) then d.usaw_expires end),
    usaw_status = case when (coalesce(nullif(btrim(d.usaw_number), ''), '') = coalesce(nullif(btrim(coalesce(usaw_number, d.usaw_number)), ''), '')) and d.usaw_status_as_of is not null
                            and (usaw_status_as_of is null or usaw_status_as_of < d.usaw_status_as_of)
                       then d.usaw_status else usaw_status end,
    usaw_status_as_of = case when (coalesce(nullif(btrim(d.usaw_number), ''), '') = coalesce(nullif(btrim(coalesce(usaw_number, d.usaw_number)), ''), '')) and d.usaw_status_as_of is not null
                                  and (usaw_status_as_of is null or usaw_status_as_of < d.usaw_status_as_of)
                             then d.usaw_status_as_of else usaw_status_as_of end,
    gender = coalesce(gender, d.gender), pronouns = coalesce(pronouns, d.pronouns),
    address_line1 = coalesce(address_line1, d.address_line1), address_line2 = coalesce(address_line2, d.address_line2),
    city = coalesce(city, d.city), region = coalesce(region, d.region), postcode = coalesce(postcode, d.postcode),
    country = coalesce(country, d.country), marketing_preference = coalesce(marketing_preference, d.marketing_preference),
    birthday = coalesce(birthday, d.birthday),
    birthday_left_out = (birthday_left_out or d.birthday_left_out) and coalesce(birthday, d.birthday) is null,
    emergency_name = coalesce(emergency_name, d.emergency_name),
    emergency_relationship = coalesce(emergency_relationship, d.emergency_relationship),
    emergency_phone = coalesce(emergency_phone, d.emergency_phone),
    sign_up_date = least(sign_up_date, d.sign_up_date),
    registration_blocked = case when registration_blocked or d.registration_blocked then true
                                else coalesce(registration_blocked, d.registration_blocked) end,
    failed_payments = case when failed_payments or d.failed_payments then true else coalesce(failed_payments, d.failed_payments) end,
    active_memberships = nullif(concat_ws(', ', active_memberships, d.active_memberships), ''),
    merged_events_count = merged_events_count + coalesce(d.events_count, 0) + d.merged_events_count,
    merged_last_seen = greatest(merged_last_seen, d.last_registration, d.merged_last_seen),
    notes = nullif(concat_ws('; ', notes, case when d.notes is distinct from notes then d.notes end), ''),
    in_customer_list = in_customer_list or d.in_customer_list,
    linked_user = coalesce(linked_user, d.linked_user),
    linked_at = coalesce(linked_at, d.linked_at), linked_by = coalesce(linked_by, d.linked_by),
    no_auto_link = no_auto_link or d.no_auto_link,
    updated_at = now()
  where id = k.id;

  perform public.log_action(public.current_actor(), 'teamup_merged', coalesce(k.linked_user, d.linked_user), null,
    'Combined two TeamUp records into one: ' || coalesce(nullif(k.name, ''), 'a TeamUp person')
    || case when teamup.norm_name(d.name) <> teamup.norm_name(k.name) and d.name <> '' then ' and ' || d.name else ' (twice)' end);
  return k.id;
end;
$$;

-- Changed: closing an account clears its open question (usaw_choice = null). The player's own usawp_choice log line is
-- scrubbed with the rest by subject_user and actor.
create or replace function public.close_account(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public, teamup as $$
declare
  pf public.profiles; chk jsonb; nm text; c teamup.customers;
  today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  -- The same lock order as every signup change: the player's open sessions first, then the profile.
  perform 1 from public.practices
  where id in (select practice_id from public.signups where user_id = p_user and status in ('pending', 'confirmed', 'waitlist'))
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
                   or (e ->> 'kind' = 'teamup' and e ->> 'id' in (select tc.id::text from teamup.customers tc where tc.linked_user = p_user)));

  -- TeamUp: forget the history, and keep them out of later imports.
  for c in select * from teamup.customers where linked_user = p_user loop
    -- the import's log lines about this TeamUp record join the account's, scrubbed below
    update public.activity_log set subject_user = p_user
    where subject_user is null and action in ('usawp_fill', 'usawp_answer', 'usawp_undo') and details ->> 'kind' = 'teamup'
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
  delete from public.discount_code_tries where user_id = p_user;
  update public.memberships set status = 'canceled', cancel_at_period_end = true,
    current_period_end = least(coalesce(current_period_end, now()), now()), updated_at = now()
  where user_id = p_user and status <> 'canceled';
  update public.credits set expires_on = today - 1
  where user_id = p_user and (expires_on is null or expires_on >= today);

  update public.profiles set
    email = '', first_name = 'Closed account', last_name = '', phone = null, usaw_number = null, usaw_expires = null, usaw_status = null, usaw_status_as_of = null, usaw_choice = null,
    birthday = null, emergency_name = null, emergency_relationship = null, emergency_phone = null, gender = null,
    pronouns = null, address_line1 = null, address_line2 = null, city = null, region = null, postcode = null,
    country = null, marketing_preference = null, medical_notes = null, tier_id = null, tier_until = null, tier_note = '',
    discount_code_id = null, card_charge_ok_at = null, closed_at = now()
  where id = p_user;

  -- Remembered USA Water Polo answers go with the account; the roster rows stay (they mirror the club's monthly roster).
  delete from usawp.answers where profile_id = p_user;

  perform public.log_action(p_user, 'account_closed', p_user, null, 'A player closed their account', '{}'::jsonb);
  return jsonb_build_object('already', false, 'stripe_customer_id', pf.stripe_customer_id);
end;
$$;
