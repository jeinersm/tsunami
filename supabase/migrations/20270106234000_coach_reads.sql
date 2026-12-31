-- "Read by a Tsunami coach" on the club's starter plans, sets, drills, scrimmage rules and at-home content. Their text
-- is in the site's code, so a mark keeps a fingerprint of the text the coach read. The site shows the mark only while
-- its own text gives the same fingerprint: changed text has to be read again.
create table public.coach_reads (
  item text primary key,
  fingerprint text not null,
  read_at timestamptz not null default now(),
  constraint coach_reads_item_check check (item ~ '^(set|plan|exercise|class|program):[A-Za-z0-9-]{1,60}$'),
  constraint coach_reads_fingerprint_check check (fingerprint ~ '^[a-z0-9]{4,20}$')
);
comment on table public.coach_reads is
  'Which sets, drills, rules, starter plans and at-home content a coach has read. Read through coach_reads and changed '
  'through coach_set_read. The activity log has who marked each one.';
alter table public.coach_reads enable row level security;
revoke all on public.coach_reads from public, anon, authenticated;
grant all on public.coach_reads to service_role;

-- Open to everyone, because the sets and the at-home program are. It says what was read, and not who read it.
create function public.coach_read_marks() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('can_mark', public.is_staff(),
    'reads', (select coalesce(jsonb_object_agg(item, fingerprint), '{}'::jsonb) from public.coach_reads))
$$;
revoke all on function public.coach_read_marks() from public;
grant execute on function public.coach_read_marks() to anon, authenticated;

-- No fingerprint takes the mark away.
create function public.coach_set_read(p_item text, p_title text, p_fingerprint text) returns void
language plpgsql security definer set search_path = '' as $$
declare called text := left(btrim(coalesce(p_title, '')), 120);
begin
  if not public.is_staff() then raise exception 'Coaches only.'; end if;
  if p_item is null or p_item !~ '^(set|plan|exercise|class|program):[A-Za-z0-9-]{1,60}$' or called = ''
    or p_fingerprint !~ '^[a-z0-9]{4,20}$' then
    raise exception 'Couldn''t save that. Reload and try again.';
  end if;
  if p_fingerprint is null then
    delete from public.coach_reads where item = p_item;
    if not found then return; end if;
  else
    insert into public.coach_reads (item, fingerprint) values (p_item, p_fingerprint)
      on conflict (item) do update set fingerprint = excluded.fingerprint, read_at = now();
  end if;
  perform public.log_action(auth.uid(), 'coach_read', null, null,
    case when p_fingerprint is null then 'Took away "read by a coach" from ' else 'Marked as read by a coach: ' end
      || called);
end;
$$;
revoke all on function public.coach_set_read(text, text, text) from public, anon;
grant execute on function public.coach_set_read(text, text, text) to authenticated;

-- This month's focus and skills from the season plan, for the at-home exercises that go with them. The coaches' note
-- isn't in it.
create function public.month_focus() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare this_month date := date_trunc('month', now() at time zone 'America/Los_Angeles')::date;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  return jsonb_build_object('month', this_month,
    'focus', coalesce((select focus from public.monthly_focus where month = this_month), ''),
    'skills', coalesce((select to_jsonb(skills) from public.season_months where month = this_month), '[]'::jsonb));
end;
$$;
revoke all on function public.month_focus() from public, anon;
grant execute on function public.month_focus() to authenticated;
