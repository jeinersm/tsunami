-- Gold star plan F4 (docs/gold-star-plan.md), from Supabase's performance advisor:
--   * Four foreign keys had no index starting with their columns, so deleting or updating the row they point at scans the
--     whole referencing table. Each gets one. (settings has a single row, so its index is for completeness.)
--   * account_credit had two permissive read policies for signed-in players (own rows; admins), which Postgres checks
--     one by one for every row. They become one policy with the same reach. auth.uid() and is_admin() are wrapped in
--     a select so each is worked out once per query, not once per row.
-- tests/db_test.sql (fkidx) checks every foreign key has an index and the policy still lets players read only their own
-- credit and two-step admins read everyone's.

create index if not exists coach_charge_attempts_actor_idx on public.coach_charge_attempts (actor);
create index if not exists signup_checkout_attempts_signup_idx on public.signup_checkout_attempts (signup_id);
create index if not exists rejected_pack_checkouts_purchase_idx on public.rejected_pack_checkouts (purchase_id);
create index if not exists settings_bookings_paused_by_idx on public.settings (bookings_paused_by);

drop policy if exists account_credit_own on public.account_credit;
drop policy if exists account_credit_admin on public.account_credit;
create policy account_credit_read on public.account_credit for select to authenticated
  using ((select auth.uid()) = user_id or (select public.is_admin()));
