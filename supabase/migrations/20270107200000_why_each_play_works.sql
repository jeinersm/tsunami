-- Why each play works (James, Jan 1 2027): a play can explain itself to both sides. body.about holds why it works, what
-- we hope the other team does, what to do when a team runs it on us, and the sources. play_problem already ran on every
-- play before it was saved. It now checks this part too. Nothing that is saved today changes.

create or replace function public.play_problem(p_body jsonb) returns text
    language plpgsql immutable
    set search_path = public
    as $_$
declare step jsonb; n int := 0; part record; point jsonb; about jsonb := p_body -> 'about'; source jsonb;
  spot constant text := '^(X?[1-6]|G)$';
begin
  if jsonb_typeof(p_body) is distinct from 'object' or jsonb_typeof(p_body -> 'steps') is distinct from 'array' then
    return 'This isn''t a play file.';
  end if;
  if length(p_body::text) > 60000 then return 'This play is too big.'; end if;
  if jsonb_array_length(p_body -> 'steps') not between 1 and 40 then return 'A play needs 1 to 40 steps.'; end if;
  if p_body ? 'about' then
    if jsonb_typeof(about) <> 'object' then
      return 'The explanation of this play isn''t written in a way this app can read.';
    end if;
    for part in select key, value from jsonb_each(about) loop
      if part.key in ('why', 'hope', 'stop', 'note') then
        if jsonb_typeof(part.value) <> 'string' or length(part.value #>> '{}') > 1500 then
          return 'The explanation of this play has text that is too long or isn''t text.';
        end if;
      elsif part.key = 'sources' then
        if jsonb_typeof(part.value) <> 'array' or jsonb_array_length(part.value) > 8 then
          return 'A play can list up to 8 sources.';
        end if;
      else
        return format('The explanation of this play has something this app doesn''t know: %s.', left(part.key, 20));
      end if;
    end loop;
    for source in select jsonb_array_elements(about -> 'sources') where about ? 'sources' loop
      if jsonb_typeof(source) <> 'object' or not source ?& array['name', 'by', 'backs', 'read']
        or exists (select 1 from jsonb_each(source) s where s.key not in ('name', 'by', 'date', 'link', 'backs', 'read')
          or jsonb_typeof(s.value) <> 'string' or length(s.value #>> '{}') not between 1 and 300) then
        return 'Each source needs a name, who made it, what it backs and the day it was read.';
      end if;
      if source ->> 'read' !~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$' then
        return 'The day a source was read is written like 2027-01-31.';
      end if;
      -- The link opens from the play's page, so nothing but a web address is kept.
      if source ? 'link' and source ->> 'link' !~* '^https?://[^\s]+$' then
        return 'A source''s link has to start with https://.';
      end if;
    end loop;
  end if;
  for step in select jsonb_array_elements(p_body -> 'steps') loop
    n := n + 1;
    if jsonb_typeof(step) <> 'object' or jsonb_typeof(step -> 'at') is distinct from 'object'
      or step -> 'at' = '{}' then
      return format('Step %s has no players.', n);
    end if;
    for part in select key, value from jsonb_each(step) loop
      if part.key in ('say', 'name', 'shooter') then
        if jsonb_typeof(part.value) <> 'string' or length(part.value #>> '{}') > 300 then
          return format('Step %s has text that is too long or isn''t text.', n);
        end if;
      elsif part.key = 'line' then
        if jsonb_typeof(part.value) <> 'array' or jsonb_array_length(part.value) not between 2 and 6 then
          return format('Step %s has an arrow that can''t be drawn.', n);
        end if;
      elsif part.key in ('at', 'jobs') then
        if jsonb_typeof(part.value) <> 'object'
          or exists (select 1 from jsonb_object_keys(part.value) k where k !~ spot) then
          return format('Step %s names a player that isn''t 1 to 6, X1 to X6 or G.', n);
        end if;
        if part.key = 'jobs' and exists (select 1 from jsonb_each(part.value) j
          where jsonb_typeof(j.value) <> 'string' or length(j.value #>> '{}') > 300) then
          return format('Step %s has text that is too long or isn''t text.', n);
        end if;
      elsif part.key <> 'ball' then
        return format('Step %s has something this app doesn''t know: %s.', n, left(part.key, 20));
      end if;
    end loop;
    if step ? 'shooter' and step ->> 'shooter' !~ spot then
      return format('Step %s names a player that isn''t 1 to 6, X1 to X6 or G.', n);
    end if;
    for point in select value from jsonb_each(step -> 'at')
      union all select step -> 'ball' where step ? 'ball'
      union all select jsonb_array_elements(step -> 'line') where step ? 'line'
    loop
      if jsonb_typeof(point) <> 'array' or jsonb_array_length(point) <> 2 or jsonb_typeof(point -> 0) <> 'number'
        or jsonb_typeof(point -> 1) <> 'number' then
        return format('Step %s has a position that isn''t two numbers.', n);
      end if;
      if (point ->> 0)::numeric not between 0 and 720 or (point ->> 1)::numeric not between 0 and 415 then
        return format('Step %s puts something outside the pool.', n);
      end if;
    end loop;
  end loop;
  return null;
end;
$_$;
