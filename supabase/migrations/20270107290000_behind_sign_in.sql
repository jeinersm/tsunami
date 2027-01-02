-- Everything in the app is behind sign-in, except the new player guide, Safety and conduct and a visiting player's own
-- letter (James, January 1, 2027). The site decides which pages open (OPEN_TO in site/app-state.js). This closes the
-- database to match: someone who hasn't signed in can report an app error, ask for help and read a letter they have the
-- link to, and nothing else.

-- The schedule on the sign-in page. Nothing else used it.
drop function public.public_schedule(integer);

-- What Tsunami has checked, and where practice signups are. Both are still there for anyone signed in.
revoke execute on function public.coach_read_marks(), public.teamup_signup_url() from anon;

-- Pool closures.
alter policy club_alerts_active on public.club_alerts to authenticated;

-- The policies let a visitor see no rows, and now the tables refuse as well, so a policy written too widely one day
-- still shows nothing to someone who hasn't signed in. New tables start the same way.
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
