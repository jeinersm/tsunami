# Hosted Supabase recovery rehearsal

This is a **staging-only** drill, not a production recovery authorization. The existing
`Backup restore rehearsal` Actions workflow restores a backup to an isolated local database and compares row counts and
representative records using `scripts/rehearse_backup.sh` and `scripts/check_restored_records.py`. It does not rebuild
hosted Auth, integrations, or the app. Do not dispatch its production-backup path as part of this drill.

## Safety and prerequisites

- **Human:** identify the disposable Supabase project named exactly **SF Tsunami Staging** in the Supabase dashboard;
  record its 20-character project reference. Confirm its organization, URL, database connection and site are all staging.
  The smoke script independently checks the exact project name and reference through the Management API, requires an
  explicit matching confirmation, and rejects production `vpmfdpfyziyjyicebbcc` before contacting the API. A name alone
  is not proof of isolation: the operator must confirm the project has no real people or production integrations.
- Use only synthetic accounts, data and a synthetic backup created for this drill. Never download or restore a
  production backup, member data, production secrets, live Stripe keys, real push subscriptions or production
  notification endpoints. Use a separate staging website with its own `site/config.js`; the checked-in config points
  at production and must not be used. In the staging deployment's copies of `site/_headers` and `site/index.html`,
  replace only the production Supabase origin in each `connect-src` with `https://<staging-ref>.supabase.co`; preserve
  the other CSP directives and security headers, and do not change the checked-in production files for this drill.
  Verify both the deployed response header and the HTML meta policy allow the staging origin. Confirm the website's
  browser network requests and Auth redirects stay on staging.
- **Human/test credentials:** Supabase access token with staging management access, an isolated Stripe **test-mode**
  account and webhook signing secret, a controlled test email inbox/SMTP sink, a staging site, and a disposable
  authenticator. Keep credentials, backup files, fixture manifest, screenshots and unredacted logs outside the repo.
  Do not commit any of them or paste tokens/links into a report. Restrict local files to the operator (`umask 077`).
- Record the tested commit (`git rev-parse HEAD`) and UTC start time **before** provisioning. Record elapsed time for
  every phase, including waiting and manual work. Record both time to functional readiness and time through cleanup;
  distinguish these wall-clock intervals from the SQL load and isolated SQL rehearsal timings.
  Do not infer an RTO or data-loss window from an isolated database restore.

## Prepare a synthetic backup

1. **Human:** in a disposable staging source with this commit's migrations, create confirmed synthetic player, coach
   and admin accounts with `@example.invalid` addresses. Give the coach and admin verified TOTP factors and securely
   record their seeds; use only a synthetic authenticator. Create an upcoming confirmed booking for the player, an
   active practice-covering membership, an unused practice pass, and a positive account credit. Record the exact
   player, coach, admin, signup, practice, plan and credit IDs, unused pass count and balance in cents. None of the
   fixtures may refer to a real Stripe customer. Create a separate synthetic drop-in player for payments so membership
   or credit does not make the paid booking free. Keep a private inventory of every fixture ID, test Stripe object and
   temporary configuration change; use it for cleanup. Include the restored player's expected values from **before**
   backup, not values copied after restore.
2. Make an encrypted backup of that synthetic source using `scripts/backup.sh` and its documented prerequisites
   (docs/backups.md). **Human:** independently verify `SUPABASE_DB_URL` is the synthetic staging source before invoking
   this generic script; it does not enforce a project guard. Store the archive and passphrase privately. Record backup
   capture time. The fixture-only PR path in `.github/workflows/backup-restore.yml` checks the mechanics with a much
   smaller synthetic archive; it is not an app-ready dataset.
3. Optionally verify the synthetic archive in an isolated runner with
   `RESTORE_SYNTHETIC_FIXTURE=1 scripts/rehearse_backup.sh /private/synthetic.tar.gz.gpg`, after supplying
   `BACKUP_PASSPHRASE` privately in the environment.
   It needs Docker, Supabase CLI, GPG and Python. This restores only locally and compares counts and representative
   COPY records. It prints SQL errors with this flag, so use it **only** with the synthetic archive. Record its time
   separately. Do not treat it as hosted recovery time.

## Rebuild the hosted target

1. **Human:** create/identify a fresh empty SF Tsunami Staging target on Postgres 17, record its new reference and verify
   its connection independently in the dashboard. Stop if it contains existing data. Begin hosted recovery timing at
   the start of provisioning, not after SQL restore. Disable all cron jobs, outbound webhooks, push and email delivery
   before loading data; block outbound traffic where the hosting controls permit. Disable the staging Stripe endpoint
   until it is configured and checked. Never connect the target to the production site or services.
2. On a private machine, decrypt and restore **only** the synthetic archive using the three-file procedure in docs/backups.md,
   Backups. Measure SQL load start/end separately. Verify the destination is the fresh staging target immediately
   before the `psql` command; the generic restore command does not check the reference. If the hosted restore cannot
   load the archive, record failure; do not silently substitute migrations for restored data.
3. Rebuild the omitted Auth triggers and jobs with `scripts/restore_extras.sql`, but **do not commit active schedules**:
   in the dashboard SQL editor for the independently verified staging target, execute the entire file inside one
   transaction followed by `update cron.job set active = false;`. Ensure existing jobs were already
   disabled before starting. If any statement fails, roll back. In that same transaction, when
   `teamup.import_worker_config` exists, also run
   `update teamup.import_worker_config set available = false where singleton;` before committing. Verify every row in
   `cron.job` is inactive before proceeding, including `expire-holds`, `membership-reminders`, `money-check`,
   `push-alerts`, `email-send`, `old-records-retention`, `refund-retry`, `teamup-import-retention`, `teamup-import-publish`, `app-errors-retention`, `app-health`, and `booking-checkout-retention`
   when present. When the worker config exists, verify its singleton row has `available = false`. Review any
   additional schedules from the restored schema as well. The existing restore script does not recreate
   `zzz_staff_invite`: when `public.on_auth_user_staff_invite()` exists, recreate the trigger in the same transaction:
   `drop trigger if exists zzz_staff_invite on auth.users; create trigger zzz_staff_invite after insert or update of email, email_confirmed_at on auth.users for each row execute function public.on_auth_user_staff_invite();`
   Commit only after these changes. Verify all applicable Auth triggers exist and test the staff invite in step 4. If
   the function is absent in an older backup, mark staff invites not applicable rather than inventing it.
4. **Human:** configure Authentication site URL and redirect allowlist for the staging site only; enable the required
   email provider, confirmations, reset template and controlled SMTP sink. Use a separate real, controlled test inbox
   for delivery checks; `example.invalid` accounts intentionally cannot receive mail. Configure Google sign-in only if
   there is a separate staging OAuth client. Confirm no link leads to production. Verify the restored synthetic player,
   coach and admin roles, and enroll/verify MFA for the synthetic coach and admin in the restored Auth project. Do not
   promote a real user. If restored factors cannot be used, re-enroll the synthetic coach/admin and update the private
   manifest; explicitly record that as re-enrollment, not proof that factors were restored.

   Also set `public.settings.site_url` to the staging website's HTTPS base URL (without a trailing slash) and verify
   the stored value. Auth URL settings and the Edge Function `SITE_URL` do not change this database setting. Before
   allowing any email delivery, privately inspect every unsent `public.email_outbox` entry (for example,
   `select id, kind, body from public.email_outbox where sent_at is null;`) and verify every link points to staging.
   If any pending entry contains a production or other non-staging link, keep delivery disabled until it is corrected
   or removed after confirming it contains only drill data; do not include recipients or message bodies in the report.

   If the staff-invite function exists, test its trigger: create a new unconfirmed synthetic Auth account using the
   controlled test inbox, then sign in as the synthetic admin, complete MFA, and invite that account through the admin
   flow. Verify the invite is waiting and the account remains a player. Confirm the account using the staging-only
   confirmation flow and verify its `public.profiles.role` is the invited role and its
   `public.staff_invites` entry is consumed. Add this account to the private fixture inventory for cleanup. Do not
   use the already-confirmed coach fixture for this test: `coach_invite_staff` applies roles directly to confirmed
   accounts, bypassing `zzz_staff_invite`.
5. **Human:** create fresh staging Vault entries `project_url` and `money_check_token`; `project_url` must be the
   target URL and the token must match the new Edge Function `MONEY_CHECK_TOKEN`. Never copy production Vault values.
   Deploy the Edge Functions from the tested commit to the verified staging project and configure `SITE_URL`,
   `STRIPE_SECRET_KEY` (`sk_test_...`), `STRIPE_WEBHOOK_SECRET` (staging endpoint), and `MONEY_CHECK_TOKEN` using the
   dashboard or `supabase secrets set --project-ref <verified-staging-ref>` with a private env file. Supabase supplies
   its own project URL and service role key. Keep `STRIPE_ALLOW_LIVE` unset. If testing push, generate separate VAPID
   keys and use only a disposable staging subscription; otherwise disable it. Review all current function secrets
   and never copy live credentials.
6. **Human/test credentials:** in the separate Stripe test account create a webhook endpoint at
   `https://<staging-ref>.supabase.co/functions/v1/stripe-webhook`, using the full event list in docs/deployment.md, Remaining setup, step 1.
   Check it is test mode, enabled only for staging, and no live endpoint was changed. Verify its signing secret matches
   the target function secret. Keep all outbound schedules off until each destination is inspected and verified; do not
   enable unrelated jobs merely to complete the drill.

## Staging smoke

Create a private JSON file (`chmod 600`) from the recorded pre-backup inventory, with the **target** project reference,
target public anon key and synthetic credentials. Use UUIDs and integer counts/cents, not display strings:

```json
{
  "project_ref": "<20-character-staging-ref>",
  "anon_key": "<staging-public-anon-key>",
  "player": {"id": "<player-uuid>", "email": "player@example.invalid", "password": "<synthetic-password>"},
  "staff": {"id": "<coach-uuid>", "email": "coach@example.invalid", "password": "<synthetic-password>", "totp_secret": "<staging-totp-seed>"},
  "expected": {"booking_id": "<signup-uuid>", "practice_id": "<practice-uuid>", "plan_id": "<plan-uuid>", "credit_id": "<credit-uuid>", "credit_left": 2, "balance_cents": 1500}
}
```

From the tested checkout, with Python 3 and network access to Supabase:

```bash
export STAGING_REF='<verified-20-character-staging-ref>'
# Supply SUPABASE_ACCESS_TOKEN from a secret manager without placing it in shell history.
python3 scripts/hosted_recovery_smoke.py "$STAGING_REF" /private/recovery-fixture.json --confirm-staging "$STAGING_REF"
```

The script requires distinct player and staff identities, verifies the player's role, checks the exact booking, active
plan, unused pass and account balance, denies the player staff roster/profile access, denies staff before MFA, and
requires a successful MFA challenge and roster access afterwards. It retries an MFA address mismatch with a fresh
challenge up to five attempts. It prints only redacted check statuses and its own phase duration; nonzero means
failure. A sign-in or MFA failure may stop later checks: mark those **blocked**, not passed. If address mismatches
persist, rerun from a stable network. Also sign in to the **staging website** and visually confirm those same values:
API success alone is not proof the recovered app displays them.

## Human functional checks

Record pass/fail/blocked separately; do not include emails, tokens, links, event IDs, payment IDs or screenshots.

1. **Signup and password reset:** on the staging site submit each request using distinct controlled test inboxes.
   Record request acceptance, actual delivery to the intended inbox, and successful use of the corresponding link as
   three independent results for each flow. Confirm links remain on staging, confirm a new signup can sign in and a
   reset changes the password. A 200/accepted message is not delivery or successful link use.
2. **Payment and refund:** with the separate synthetic drop-in account, book an eligible synthetic practice through the
   staging site using Stripe Checkout in test mode and Stripe's test card. Confirm test mode **before** paying. Compare
   the Stripe test payment, one matching app payment ledger row and the player's confirmed booking and amount. Cancel
   before its refund cutoff; compare the Stripe test refund, exactly one corresponding negative app ledger row and the
   cancelled booking/refund state. Wait for webhook delivery and record any discrepancy as failure.
3. **Duplicate or late event:** in Stripe test dashboard, resend the actual test payment/refund event for that fixture
   to the staging endpoint. Verify successful delivery; compare Stripe payment and refund amounts, app ledger row counts
   and totals, and the same player's booking before and after the replay. No extra charge, refund, ledger entry or
   booking transition is allowed. Record all three systems' agreement, not merely webhook HTTP success. If replay is
   unavailable, mark blocked; do not substitute a fabricated event signed with a production secret.
4. **Scheduled job:** leave schedules disabled. On the independently verified target, inspect the installed
   `expire_holds()` implementation, pending holds and waitlists. Only when every affected row is a drill fixture and
   notification destinations are controlled, create one expired synthetic hold and invoke
   `select public.expire_holds();` once in the staging SQL editor. Verify that fixture expires, intended promotion or
   outbox effects are limited to fixtures, and no external notification is sent. If safety cannot be established, mark
   blocked. This exercises the scheduled worker, not proof that pg_cron itself fired. If testing actual pg_cron, enable
   only that job after those checks, verify one execution in `cron.job_run_details`, and disable it again.

## Cleanup and report

**Human:** disable the test webhook and all schedules first. Reconcile all test Stripe payments, refunds, subscriptions
and pending attempts; preserve the private fixture inventory until reconciliation is complete. Delete only the exact
inventoried synthetic accounts, bookings, practices, credits, ledger rows, Auth factors, webhook and test subscriptions
created for this drill, following foreign-key and retention guards; verify each deletion and any remaining dependencies.
Never use `tests/live/accounts.py cleanup`: it deletes *all* `tsunami-e2e-*` fixtures and `E2E-*` codes, not just this
drill. Do not remove a shared staging project or another person's data. If a guard prevents a targeted deletion, stop
and report it blocked rather than disabling protections. Remove private local fixture files and synthetic archives only
after verification. Destroy a whole disposable project only with explicit owner approval, after confirming its exact
identity and that it contains nothing else.

Copy this redacted report into the PR or approved private tracker. Include every omitted check as blocked, never as
passed. Do not include identifiers, personal data, URLs containing tokens, secrets or raw logs.

```text
Tested commit:
Synthetic backup captured (UTC):
Hosted recovery start / end (UTC):
Functional readiness time (UTC):
Phase elapsed: provisioning __; SQL load __; Auth/staff/MFA __; integrations/jobs __;
               API smoke __; website/payment/email/job checks __; cleanup __
Hosted recovery start to functional readiness:
Full hosted recovery elapsed (start through cleanup):
Isolated SQL restore/verification elapsed (separate):
Passed:
Failed:
Blocked:
Cleanup: reconciled / removed / remaining blockers
Recovery gate: OPEN — James must approve measured recovery time and acceptable data-loss window.
```

Compare backup capture time with the hypothetical incident/cutover point to describe the possible data-loss interval;
the synthetic drill cannot establish production's actual loss. James decides both acceptable recovery time and
acceptable data-loss window. A successful smoke does not close that gate.
