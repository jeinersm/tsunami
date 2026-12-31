-- An optional note for whoever has to call a player's emergency contact, such as the name that person knows them by, or
-- that they don't know about the team. Staff see it beside the phone number, on the roster and in Members. It has no
-- column grants, so nobody reads or changes it from the profiles table itself.
alter table public.profiles add column emergency_note text
  constraint profiles_emergency_note_check
  check (emergency_note = btrim(emergency_note) and char_length(emergency_note) between 1 and 300);
comment on column public.profiles.emergency_note is
  'Optional. What to know before calling the emergency contact. Seen by the player, coaches and admins.';

-- The four functions below change in place: each edit stops the migration if the text it replaces isn't there once.
create function pg_temp.edited(source text, original text, changed text) returns text language plpgsql as $$
begin
  if (length(source) - length(replace(source, original, ''))) <> length(original) then
    raise exception 'Expected this once: %', original;
  end if;
  return replace(source, original, changed);
end;
$$;

do $$
declare source text;
begin
  source := pg_get_functiondef('public.confirm_my_profile(jsonb)'::regprocedure);
  source := pg_temp.edited(source, $t$      'legal_name'];$t$, $t$      'legal_name', 'emergency_note'];$t$);
  source := pg_temp.edited(source, $t$  for k in select jsonb_object_keys($t$,
    $t$  if char_length(btrim(p ->> 'emergency_note')) > 300 then
    raise exception 'The note about your emergency contact must be 300 characters or fewer.';
  end if;
  for k in select jsonb_object_keys($t$);
  source := pg_temp.edited(source, $t$    marketing_preference = case when$t$,
    $t$    emergency_note = case when p ? 'emergency_note' then nullif(btrim(p ->> 'emergency_note'), '') else
      emergency_note end,
    marketing_preference = case when$t$);
  execute source;

  source := pg_get_functiondef('public.activity_trigger()'::regprocedure);
  source := pg_temp.edited(source, $t$"emergency_phone": "emergency contact",$t$,
    $t$"emergency_phone": "emergency contact", "emergency_note": "emergency contact",$t$);
  execute source;

  -- A function's columns can't be added to, so these two are dropped and made again, then granted again below.
  source := pg_get_functiondef('public.staff_roster(uuid[])'::regprocedure);
  source := pg_temp.edited(source, 'plays_hole_d boolean, lefty boolean)',
    'plays_hole_d boolean, lefty boolean, emergency_note text)');
  source := pg_temp.edited(source, 'coalesce(pc.lefty, false)', 'coalesce(pc.lefty, false), pf.emergency_note');
  drop function public.staff_roster(uuid[]);
  execute source;

  source := pg_get_functiondef('public.coach_members(integer)'::regprocedure);
  source := pg_temp.edited(source, 'usaw_choice_count integer, legal_name text)',
    'usaw_choice_count integer, legal_name text, emergency_note text)');
  source := pg_temp.edited(source, 'jsonb_array_length(p.usaw_choice) end, p.legal_name',
    'jsonb_array_length(p.usaw_choice) end, p.legal_name, p.emergency_note');
  drop function public.coach_members(integer);
  execute source;
end;
$$;
drop function pg_temp.edited(text, text, text);

revoke all on function public.staff_roster(uuid[]) from public, anon;
grant execute on function public.staff_roster(uuid[]) to authenticated, service_role;
revoke all on function public.coach_members(integer) from public, anon;
grant execute on function public.coach_members(integer) to authenticated, service_role;

-- close_account() sets closed_at while it erases everything else, and this trigger runs with it.
create or replace function public.clear_closed_legal_name() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.legal_name := null;
  new.emergency_note := null;
  return new;
end;
$$;
