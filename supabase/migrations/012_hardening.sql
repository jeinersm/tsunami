-- 012: tidy-ups from Supabase's security and performance checks (Dec 13).
--
-- Nothing here changes what anyone can see or do; tests/db_test.sql and the site checks still cover the rules.
--   * Fixed search_path on the helper functions that lacked one, so they can't be pointed at other objects.
--   * Row-level security policies call auth.uid() and is_coach() once per query instead of once per row.
--   * Coach-only write policies are split by action, so reading a table checks one policy, not two.
--   * current_agreements reads with the caller's permissions (everyone signed in may read agreements anyway).
--   * Indexes on every foreign key that had none.
-- Left as they are, on purpose: practice_roster and practice_signup_counts keep their owner's permissions, because
-- they show who is on a list (first name and last initial) and how many, without letting players read each other's
-- signups or profiles. The security-definer functions signed-in players can call are the app's actions; each checks
-- who is calling (coach-only ones check is_coach(); tests/db_test.sql has a check that every coach_ function does).

alter function teamup.clean_notes(text) set search_path = teamup, public;
alter function teamup.f(jsonb, text[]) set search_path = teamup, public;
alter function teamup.norm_email(text) set search_path = teamup, public;
alter function teamup.norm_name(text) set search_path = teamup, public;
alter function teamup.yes(text) set search_path = teamup, public;
alter function teamup.day(text) set search_path = teamup, public;
alter function teamup.ts(text) set search_path = teamup, public;
alter function teamup.money(text) set search_path = teamup, public;
alter function teamup.local_ts(text, text) set search_path = teamup, public;
alter function public.in_quiet(timestamp, time, time) set search_path = public;
alter function public.discounted(int, int) set search_path = public;

alter policy profiles_read on public.profiles using (id = (select auth.uid()) or (select public.is_coach()));
alter policy profiles_update_own on public.profiles using (id = (select auth.uid())) with check (id = (select auth.uid()));
alter policy signups_read on public.signups using (user_id = (select auth.uid()) or (select public.is_coach()));
alter policy memberships_read on public.memberships using (user_id = (select auth.uid()) or (select public.is_coach()));
alter policy payments_read on public.payments using (user_id = (select auth.uid()) or (select public.is_coach()));
alter policy invites_read on public.invites using (user_id = (select auth.uid()) or (select public.is_coach()));
alter policy acceptances_read on public.agreement_acceptances using (user_id = (select auth.uid()) or (select public.is_coach()));
alter policy credits_read on public.credits using (user_id = (select auth.uid()) or (select public.is_coach()));
alter policy plans_read on public.plans using ((active and billing <> 'coach') or (select public.is_coach()));

do $$
declare t text;
begin
  foreach t in array array['plans', 'practices', 'venues', 'tiers'] loop
    execute format('drop policy if exists %I on public.%I', t || '_write', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select public.is_coach()))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select public.is_coach())) with check ((select public.is_coach()))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select public.is_coach()))', t || '_delete', t);
  end loop;
end $$;

alter view public.current_agreements set (security_invoker = true);

create index if not exists agreement_acceptances_agreement_id_idx on public.agreement_acceptances (agreement_id);
create index if not exists agreements_published_by_idx on public.agreements (published_by);
create index if not exists credits_created_by_idx on public.credits (created_by);
create index if not exists credits_teamup_customer_idx on public.credits (teamup_customer);
create index if not exists customers_linked_by_idx on teamup.customers (linked_by);
create index if not exists discount_codes_created_by_idx on public.discount_codes (created_by);
create index if not exists discount_codes_updated_by_idx on public.discount_codes (updated_by);
create index if not exists discount_uses_plan_id_idx on public.discount_uses (plan_id);
create index if not exists discount_uses_user_id_idx on public.discount_uses (user_id);
create index if not exists email_outbox_practice_id_idx on public.email_outbox (practice_id);
create index if not exists email_outbox_user_id_idx on public.email_outbox (user_id);
create index if not exists imports_imported_by_idx on teamup.imports (imported_by);
create index if not exists invites_invited_by_idx on public.invites (invited_by);
create index if not exists invites_user_id_idx on public.invites (user_id);
create index if not exists memberships_discount_code_id_idx on public.memberships (discount_code_id);
create index if not exists memberships_granted_by_idx on public.memberships (granted_by);
create index if not exists memberships_plan_id_idx on public.memberships (plan_id);
create index if not exists memberships_teamup_customer_idx on public.memberships (teamup_customer);
create index if not exists payment_failures_plan_id_idx on public.payment_failures (plan_id);
create index if not exists payments_signup_id_idx on public.payments (signup_id);
create index if not exists practices_updated_by_idx on public.practices (updated_by);
create index if not exists profiles_discount_code_id_idx on public.profiles (discount_code_id);
create index if not exists profiles_tier_id_idx on public.profiles (tier_id);
create index if not exists settings_updated_by_idx on public.settings (updated_by);
create index if not exists signups_added_by_idx on public.signups (added_by);
create index if not exists signups_credit_id_idx on public.signups (credit_id);
create index if not exists signups_discount_code_id_idx on public.signups (discount_code_id);
