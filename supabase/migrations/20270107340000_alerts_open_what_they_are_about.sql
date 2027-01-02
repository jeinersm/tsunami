-- An alert or email about one practice, tournament or membership opens that one, not the page with all of them (issue
-- 479). The older links still work. The site opens '#tournaments/<id>' and '#account/<section>' (route in site/app.js).

-- The phone alert that goes with an email. It opens the same link as the email. Money owed stays on Practices, where
-- the way to pay is at the top.
create or replace function public.email_to_push() returns trigger
language plpgsql security definer set search_path = 'public' as $$
begin
  if new.user_id is not null then
    -- The first line that says something: past a greeting such as "Hi Alex,".
    perform public.queue_push(new.user_id, new.kind, new.subject,
      split_part(regexp_replace(new.body, '^\s*Hi [^\n]*,\s*', ''), E'\n', 1),
      case when new.kind = 'promoted' and new.practice_id is not null then '/#practice-' || new.practice_id
           when new.kind in ('promoted', 'owed', 'new_player') then '/#practices'
           else coalesce(substring(new.body from '/#(?:tournaments|account)/[a-z0-9-]+'),
             case when new.kind = 'tournament' then '/#tournaments' else '/#account' end) end);
  end if;
  return null;
end;
$$;

do $do$
declare fix record; source text;
begin
  for fix in select * from (values
    ('public.coach_crisis_cancel_practice(uuid, text, timestamptz, boolean)',
      $x$'/#practices', pr.id)$x$, $x$'/#practice-' || pr.id, pr.id)$x$),
    ('public.practice_to_push()', $x$'/#practices', new.id)$x$, $x$'/#practice-' || new.id, new.id)$x$),
    ('public.tournament_pay_line(uuid, uuid)', $x$|| '/#tournaments' ||$x$, $x$|| '/#tournaments/' || t.id ||$x$),
    ('public.tell_tournament_spot(uuid, uuid)', $x$|| '/#tournaments')$x$, $x$|| '/#tournaments/' || t.id)$x$),
    ('public.queue_club_news()', $x$'/#tournaments' as link$x$, $x$'/#tournaments/' || t.id as link$x$),
    ('public.record_payment_failed(uuid, text, text, text, uuid, integer, integer, timestamptz, text)',
      $x$'/#account (Manage billing).'$x$, $x$'/#account/membership (Manage billing).'$x$),
    ('public.queue_membership_reminders()', $x$'/#account'$x$, $x$'/#account/membership'$x$)
  ) as v(name, old_, new_)
  loop
    source := pg_get_functiondef(fix.name::regprocedure);
    if strpos(source, fix.old_) = 0 then raise exception 'The text to change in % was not found.', fix.name; end if;
    execute replace(source, fix.old_, fix.new_);
  end loop;
end;
$do$;
