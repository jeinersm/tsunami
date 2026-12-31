-- A letter for a visiting player: a private link with one practice's time, pool and price, and who will meet them. The
-- visitor has no account yet, so anyone with the link can read it, until a day after the practice.
create table public.visitor_letters (
  id uuid primary key default gen_random_uuid(),
  practice_id uuid not null references public.practices(id) on delete cascade,
  greeter text not null constraint visitor_letters_greeter_check check (char_length(greeter) between 1 and 80),
  note text not null default '' constraint visitor_letters_note_check check (char_length(note) <= 300),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
comment on table public.visitor_letters is
  'Letters for visiting players, read by link. Deleted 30 days after the practice.';
create index visitor_letters_practice_id_idx on public.visitor_letters (practice_id);
create index visitor_letters_created_by_idx on public.visitor_letters (created_by);
alter table public.visitor_letters enable row level security;
revoke all on public.visitor_letters from public, anon, authenticated;
grant all on public.visitor_letters to service_role;

create function public.staff_write_visitor_letter(p_practice uuid, p_greeter text, p_note text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare p public.practices; letter uuid; meets text := btrim(coalesce(p_greeter, ''));
  says text := btrim(coalesce(p_note, ''));
begin
  if not public.is_staff() then raise exception 'Coaches and admins only.'; end if;
  if meets = '' then raise exception 'Say who will meet them.'; end if;
  if char_length(meets) > 80 then raise exception 'Use up to 80 characters for who will meet them.'; end if;
  if char_length(says) > 300 then raise exception 'Use up to 300 characters for the note.'; end if;
  select * into p from public.practices where id = p_practice;
  if not found or p.cancelled or p.kind = 'event' or p.starts_at <= now() then
    raise exception 'Choose an upcoming practice.';
  end if;
  if coalesce(p.eligibility, 'everyone') <> 'everyone' or public.cohort_limit(null, p.id) = 'only' then
    raise exception 'Visitors can only book a practice that is open to everyone.';
  end if;
  delete from public.visitor_letters l using public.practices old
    where old.id = l.practice_id and old.ends_at < now() - interval '30 days';
  insert into public.visitor_letters (practice_id, greeter, note, created_by)
    values (p.id, meets, says, auth.uid()) returning id into letter;
  return letter;
end;
$$;
revoke all on function public.staff_write_visitor_letter(uuid, text, text) from public, anon;
grant execute on function public.staff_write_visitor_letter(uuid, text, text) to authenticated;

-- Open to signed-out visitors: it returns one letter to whoever has its random link, and nothing without one.
create function public.visitor_letter(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('practice_id', p.id, 'title', p.title, 'address', p.address, 'starts_at', p.starts_at,
    'ends_at', p.ends_at, 'fee_cents', p.fee_cents, 'cancelled', p.cancelled, 'greeter', l.greeter, 'note', l.note)
  from public.visitor_letters l join public.practices p on p.id = l.practice_id
  where l.id = p_id and p.ends_at > now() - interval '1 day'
$$;
revoke all on function public.visitor_letter(uuid) from public;
grant execute on function public.visitor_letter(uuid) to anon, authenticated;

-- The letters someone wrote can name them, so they go when the account closes.
create function public.forget_closed_letters() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.visitor_letters where created_by = new.id;
  return new;
end;
$$;
revoke all on function public.forget_closed_letters() from public, anon, authenticated;
create trigger profiles_closed_letters after update of closed_at on public.profiles
  for each row when (old.closed_at is null and new.closed_at is not null)
  execute function public.forget_closed_letters();

-- The form fills in the writer's own name as who will meet the visitor. When they change their name, those letters
-- change too. A name typed in by hand stays as it was typed.
create function public.rename_letter_greeter() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.visitor_letters set greeter = left(btrim(new.first_name || ' ' || new.last_name), 80)
    where created_by = new.id and greeter = btrim(old.first_name || ' ' || old.last_name)
      and btrim(new.first_name || ' ' || new.last_name) <> '';
  return null;
end;
$$;
revoke all on function public.rename_letter_greeter() from public, anon, authenticated;
create trigger profiles_letter_greeter after update of first_name, last_name on public.profiles for each row
  when (new.closed_at is null and (old.first_name, old.last_name) is distinct from (new.first_name, new.last_name))
  execute function public.rename_letter_greeter();
