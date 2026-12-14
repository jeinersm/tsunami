-- 011: security hardening.
--   1. New database functions start closed: nobody but the owner can run one until a migration grants it.
--   2. A coach counts as a coach only after two-step sign-in (an authenticator app code) in this session.
--   3. Making someone a coach needs an account whose email address is confirmed; the last coach cannot be demoted.
--   4. Payment and agreement records are kept: an account that has them cannot be deleted, a practice with TeamUp
--      registrations cannot be deleted (003 already covers signups), and cancelling a practice goes through Cancel in
--      Coach tools, which refunds.
--   5. Agreement links must be https:// addresses.

-- ---------------------------------------------------------------------------
-- 1. Functions created from now on are not callable by players or signed-out visitors by default.
-- Supabase grants EXECUTE on every new function in `public` to anon and authenticated, so one forgotten revoke would
-- turn a service-only function (apply_subscription, confirm_paid, ...) into something any player can call.
-- Grant each player or coach function explicitly instead (see the grants at the end of each migration).
-- Two statements because Postgres keeps two kinds of defaults: its own grant to PUBLIC applies in every schema and can
-- only be removed without `in schema`; Supabase's grant to anon and authenticated is made for the public schema.
-- These apply to functions created by the role running migrations (postgres on Supabase), which is all of ours.
-- If you later enable a Postgres extension whose functions players must call directly, grant those by name too.
-- ---------------------------------------------------------------------------
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Coaches need two-step sign-in.
-- Every coach rule (row-level security on profiles, signups, payments, practices, settings ..., and every coach_*
-- function) goes through is_coach(), so requiring aal2 here covers all of them. The Edge Functions apply the same
-- rule (supabase/functions/_shared/claims.ts). A coach signed in with only a password sees the app as a player
-- until they enter a code from their authenticator app.
-- ---------------------------------------------------------------------------
create or replace function public.is_coach() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2'
     and exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'coach');
$$;

-- ---------------------------------------------------------------------------
-- 3. Promote or demote by email, only for a confirmed address.
-- profiles.email is copied when the account is created, before the address is confirmed, so matching on it could
-- promote whoever registered that address first. auth.users.email_confirmed_at proves the owner clicked the link.
-- ---------------------------------------------------------------------------
create or replace function public.coach_set_role(p_email text, p_role public.app_role) returns void
language plpgsql security definer set search_path = public as $$
declare target uuid; was public.app_role;
begin
  if not public.is_coach() then raise exception 'Coaches only.'; end if;
  select u.id into target from auth.users u
    where lower(u.email) = lower(trim(p_email)) and u.email_confirmed_at is not null
    order by u.created_at limit 1;
  if target is null then
    raise exception 'No confirmed account with that email yet. Ask them to sign up and click the link in the confirmation email first.';
  end if;
  select role into was from public.profiles where id = target;
  if not found then raise exception 'No account with that email yet. Ask them to sign up first.'; end if;
  if was = 'coach' and p_role <> 'coach'
     and (select count(*) from public.profiles where role = 'coach') <= 1 then
    raise exception 'This is the only coach. Make someone else a coach first.';
  end if;
  update public.profiles set role = p_role where id = target;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4a. Keep payment and agreement records when someone asks to delete an account.
-- Payments are the club's money records; agreement acceptances are the proof a player accepted the code of conduct
-- and the USA Water Polo waiver. Block the player in Coach tools instead of deleting the account.
-- ---------------------------------------------------------------------------
alter table public.payments drop constraint if exists payments_user_id_fkey,
  add constraint payments_user_id_fkey foreign key (user_id) references public.profiles (id) on delete restrict;
alter table public.agreement_acceptances drop constraint if exists agreement_acceptances_user_id_fkey,
  add constraint agreement_acceptances_user_id_fkey foreign key (user_id) references public.profiles (id) on delete restrict;

-- The constraints above already refuse; this says why in words a coach can act on.
create or replace function public.profile_delete_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.payments where user_id = old.id)
     or exists (select 1 from public.agreement_acceptances where user_id = old.id) then
    raise exception 'This account has payment or agreement records, which the club keeps. Block the player in Coach tools instead of deleting the account.';
  end if;
  return old;
end;
$$;
drop trigger if exists profiles_delete_guard on public.profiles;
create trigger profiles_delete_guard before delete on public.profiles
  for each row execute function public.profile_delete_guard();

-- ---------------------------------------------------------------------------
-- 4b. 003 already refuses to delete a practice anyone signed up for. TeamUp registrations (006) hold spots too, and
-- deleting their practice would quietly drop them from the roster, so they now count as well.
-- ---------------------------------------------------------------------------
create or replace function public.practice_no_delete() returns trigger
language plpgsql security definer set search_path = public, teamup as $$
begin
  if exists (select 1 from public.signups where practice_id = old.id)
     or exists (select 1 from teamup.attendances where practice_id = old.id and status = 'registered') then
    raise exception 'People have signed up for this, so it cannot be deleted. Cancel it instead.';
  end if;
  return old;
end;
$$;

-- 4c. Cancelling straight through the API would skip the refunds that cancel_practice_db hands to the cancel-practice
-- Edge Function. Players' and coaches' own requests run as `authenticated`; cancel_practice_db runs as its owner.
-- Not security definer on purpose: it must see who is really making the change.
create or replace function public.practice_cancel_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.cancelled and not old.cancelled and current_user in ('authenticated', 'anon') then
    raise exception 'Use Cancel in Coach tools to cancel, so paid players are refunded.';
  end if;
  return new;
end;
$$;
drop trigger if exists practices_cancel_guard on public.practices;
create trigger practices_cancel_guard before update of cancelled on public.practices
  for each row execute function public.practice_cancel_guard();

-- ---------------------------------------------------------------------------
-- 5. Agreement links open from every player's Account page, so only https:// addresses (no javascript: or data: links).
-- ---------------------------------------------------------------------------
create or replace function public.agreement_url_check() returns trigger
language plpgsql set search_path = public as $$
begin
  new.url := nullif(trim(coalesce(new.url, '')), '');
  if new.url is not null and new.url !~* '^https://[^[:space:]]+$' then
    raise exception 'Links must be a web address starting with https://';
  end if;
  return new;
end;
$$;
drop trigger if exists agreements_url_check on public.agreements;
create trigger agreements_url_check before insert or update of url on public.agreements
  for each row execute function public.agreement_url_check();
alter table public.agreements drop constraint if exists agreements_url_https,
  add constraint agreements_url_https check (url is null or url ~* '^https://[^[:space:]]+$');

-- ---------------------------------------------------------------------------
-- Grants. Trigger functions are run by their triggers, never called directly.
-- ---------------------------------------------------------------------------
revoke execute on function public.profile_delete_guard(), public.practice_no_delete(), public.practice_cancel_guard(),
  public.agreement_url_check() from public, anon, authenticated;
grant execute on function public.is_coach(), public.coach_set_role(text, public.app_role) to authenticated;
