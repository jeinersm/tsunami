-- Questions, comments and concerns: a form for members, and a list the board (admins) reads. It replaces the club's
-- Google Form, which was anonymous unless someone added a name. Off until an admin turns it on in Setup, Features.
--   * Without a name, nothing here says who sent it: no account, and only the day it was sent, so its time can't
--     be matched to anything else.
--   * Opening the form gives out a pass, and a message without a name uses one up. Each account gets 20 a day. A pass
--     doesn't say whose it is, so one account can't flood the board and nothing records who sent a message.
--   * Someone can keep a concern from particular admins. Those admins never get it, a count of it, or a line about it
--     in the activity log. The admins who do get it see who it was kept from.
--   * A message marked done is deleted two years later. One nobody has marked done stays.
create table public.member_feedback (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('question', 'comment', 'concern')),
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  author uuid references public.profiles(id) on delete set null,
  kept_from uuid[] not null default '{}',
  sent_on date not null default public.pacific_today(),
  done_at timestamptz,
  done_by uuid references public.profiles(id) on delete set null
);
comment on table public.member_feedback is
  'Questions, comments and concerns for the board. A null author sent it without a name. Only functions use it.';
comment on column public.member_feedback.kept_from is 'Admins who must not see this message or learn that it exists.';
create index member_feedback_author on public.member_feedback (author);
create index member_feedback_done_by on public.member_feedback (done_by);
alter table public.member_feedback enable row level security;
revoke all on public.member_feedback from public, anon, authenticated;
grant all on public.member_feedback to service_role;

create table public.feedback_passes (
  id uuid primary key default gen_random_uuid(),
  given_on date not null default public.pacific_today()
);
comment on table public.feedback_passes is
  'Each lets one message without a name through. It must never say whose it is. Only functions use it.';
create table public.feedback_openings (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  opened_on date not null,
  times integer not null
);
comment on table public.feedback_openings is
  'How often someone opened the form today, whether or not they sent anything. Only functions use it.';
alter table public.feedback_passes enable row level security;
alter table public.feedback_openings enable row level security;
revoke all on public.feedback_passes, public.feedback_openings from public, anon, authenticated;
grant all on public.feedback_passes, public.feedback_openings to service_role;

-- Added to whatever these functions hold now, so what other migrations added stays.
do $do$
declare
  source text;
  ending text := $x$}'::jsonb$x$;
  emails text := $x$    'teamup_history', public.my_teamup_history(),$x$;
  jobs text := $x$  -- pg_cron's own log$x$;
begin
  source := pg_get_functiondef('public.feature_defaults()'::regprocedure);
  if strpos(source, ending) = 0 then raise exception 'The list of feature switches was not found.'; end if;
  execute replace(source, ending, E',\n    "member_feedback": false' || ending);

  source := pg_get_functiondef('public.my_data()'::regprocedure);
  if strpos(source, emails) = 0 then raise exception 'The place in my_data was not found.'; end if;
  execute replace(source, emails, $x$    'questions_and_concerns', coalesce((
      select jsonb_agg(jsonb_build_object('kind', f.kind, 'message', f.body, 'sent_on', f.sent_on)
             order by f.sent_on desc, f.id)
      from public.member_feedback f where f.author = me), '[]'::jsonb),
$x$ || emails);

  source := pg_get_functiondef('public.prune_old_records()'::regprocedure);
  if strpos(source, jobs) = 0 then raise exception 'The place in prune_old_records was not found.'; end if;
  execute replace(source, jobs, $x$  delete from public.member_feedback where done_at < now() - interval '2 years';
  get diagnostics n = row_count; gone := gone || jsonb_build_object('member_feedback', n);
  delete from public.feedback_openings where opened_on < public.pacific_today();
  delete from public.feedback_passes where given_on < public.pacific_today() - 1;
$x$ || jobs);
end;
$do$;

-- A closed account keeps nothing that names its owner. The message stays, without a name.
create function public.forget_closed_feedback() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.member_feedback set author = null where author = new.id;
  delete from public.feedback_openings where user_id = new.id;
  return new;
end;
$$;
revoke all on function public.forget_closed_feedback() from public, anon, authenticated;
create trigger profiles_closed_feedback before update of closed_at on public.profiles for each row
  when (old.closed_at is null and new.closed_at is not null) execute function public.forget_closed_feedback();

create function public.feedback_name(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(btrim(p.first_name || case when p.last_name <> '' then ' ' || left(p.last_name, 1) || '.'
    else '' end), ''), 'Someone without a name') from public.profiles p where p.id = p_user
$$;
revoke all on function public.feedback_name(uuid) from public, anon, authenticated;

-- Who reads the messages, so someone can choose who shouldn't. The person asking isn't listed. Someone who hasn't been
-- to a practice gets no names unless settings.roster_names lets every account see names. Someone who has been gets them
-- whatever that setting is, or they couldn't keep a concern from the person it is about.
create function public.feedback_readers() returns table (id uuid, name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  return query select p.id, public.feedback_name(p.id) from public.profiles p
    where p.role = 'admin' and p.closed_at is null and p.id <> auth.uid()
      and (public.been_to_practice(auth.uid()) or public.roster_access() in ('all', 'staff'))
    order by 2, 1;
end;
$$;
revoke all on function public.feedback_readers() from public, anon;
grant execute on function public.feedback_readers() to authenticated;

-- Called when the form opens, never when it is sent, so the count says nothing about who sent a message.
create function public.feedback_pass() returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); today date := public.pacific_today(); pass uuid; opened integer;
begin
  if not exists (select 1 from public.profiles where id = me and closed_at is null) then
    raise exception 'Sign in first.';
  end if;
  if not public.feature_enabled('member_feedback') then raise exception 'This form is turned off.'; end if;
  insert into public.feedback_openings as o (user_id, opened_on, times) values (me, today, 1)
    on conflict (user_id) do update set opened_on = today,
      times = case when o.opened_on = today then o.times + 1 else 1 end
    returning times into opened;
  if opened > 20 then
    raise exception 'You''ve opened this form 20 times today. Try again tomorrow, or include your name.';
  end if;
  insert into public.feedback_passes (given_on) values (today) returning id into pass;
  return pass;
end;
$$;
revoke all on function public.feedback_pass() from public, anon;
grant execute on function public.feedback_pass() to authenticated;

create function public.send_feedback(p_kind text, p_body text, p_named boolean, p_kept_from uuid[] default '{}',
  p_pass uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); hidden uuid[] := coalesce(p_kept_from, '{}'); today date := public.pacific_today();
begin
  if not exists (select 1 from public.profiles where id = me and closed_at is null) then
    raise exception 'Sign in first.';
  end if;
  if not public.feature_enabled('member_feedback') then raise exception 'This form is turned off.'; end if;
  if p_kind is null or p_kind not in ('question', 'comment', 'concern') then
    raise exception 'Choose question, comment or concern.';
  end if;
  if btrim(coalesce(p_body, '')) = '' then raise exception 'Write your message first.'; end if;
  if char_length(btrim(p_body)) > 4000 then raise exception 'Keep it to 4,000 characters.'; end if;
  hidden := array(select distinct x from unnest(hidden) x where x is not null);
  if exists (select 1 from unnest(hidden) x
      where not exists (select 1 from public.profiles p where p.id = x and p.role = 'admin')) then
    raise exception 'The list of board members has changed. Reload the page and choose again.';
  end if;
  if cardinality(hidden) > 0 and not exists (select 1 from public.profiles p
      where p.role = 'admin' and p.closed_at is null and p.id <> me and p.id <> all (hidden)) then
    raise exception 'Leave at least one board member who can read this.';
  end if;
  if coalesce(p_named, false) then
    perform pg_advisory_xact_lock(hashtextextended('tsunami.feedback:' || me, 0));
    if (select count(*) from public.member_feedback where author = me and sent_on = today) >= 10 then
      raise exception 'You''ve sent 10 messages today. Send more tomorrow.';
    end if;
  else
    delete from public.feedback_passes where id = p_pass and given_on >= today - 1;
    if not found then
      raise exception 'This page has been open too long. Copy your message, reload the page and send it again.';
    end if;
  end if;
  insert into public.member_feedback (kind, body, author, kept_from, sent_on)
    values (p_kind, btrim(p_body), case when p_named then me end, hidden, today);
end;
$$;
revoke all on function public.send_feedback(text, text, boolean, uuid[], uuid) from public, anon;
grant execute on function public.send_feedback(text, text, boolean, uuid[], uuid) to authenticated;

create function public.admin_feedback() returns table (id uuid, kind text, body text, sent_on date, name text,
  email text, kept_from_names text[], done_on date, done_by_name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  return query
    select f.id, f.kind, f.body, f.sent_on, case when f.author is not null then public.person_name(f.author) end,
      p.email, array(select public.person_name(x) from unnest(f.kept_from) x order by 1),
      (f.done_at at time zone 'America/Los_Angeles')::date,
      case when f.done_by is not null then public.person_name(f.done_by) end
    from public.member_feedback f left join public.profiles p on p.id = f.author
    where auth.uid() <> all (f.kept_from)
    order by (f.done_at is not null), f.sent_on desc, f.id limit 500;
end;
$$;
revoke all on function public.admin_feedback() from public, anon;
grant execute on function public.admin_feedback() to authenticated;

-- Not in the activity log: every admin reads that, and a line there could tell someone about a concern kept from them.
create function public.admin_set_feedback_done(p_id uuid, p_done boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Admins only.'; end if;
  update public.member_feedback f set done_at = case when p_done then now() end,
      done_by = case when p_done then auth.uid() end
    where f.id = p_id and auth.uid() <> all (f.kept_from);
  if not found then raise exception 'That message is gone. Reload the page.'; end if;
end;
$$;
revoke all on function public.admin_set_feedback_done(uuid, boolean) from public, anon;
grant execute on function public.admin_set_feedback_done(uuid, boolean) to authenticated;
