# Backups

The Free plan keeps no backups, so `.github/workflows/backup.yml` makes one every night at about 3 AM Pacific. It runs
`scripts/backup.sh`: Supabase's own `supabase db dump` (roles, schema, and all data including accounts), packed into
one file and encrypted with a passphrase (AES-256), then kept for 90 days under the workflow run's **Artifacts**. The
repo is public, so the file is never stored unencrypted; without the passphrase it cannot be opened. The same run
touches the project, which keeps Supabase from pausing it in quiet weeks.

**One-time setup (James).** In GitHub, the repo's Settings, Secrets and variables, Actions, add two repository secrets:

1. `SUPABASE_DB_URL`: in Supabase, press **Connect**, choose **Session pooler**, and copy the URI. It looks like
   `postgresql://postgres.vpmfdpfyziyjyicebbcc:[YOUR-PASSWORD]@aws-0-us-west-2.pooler.supabase.com:5432/postgres`.
   Put the database password in place of `[YOUR-PASSWORD]`. If you don't know it, reset it in Database, Settings
   (nothing else in this app uses it) and use letters and numbers only, so it works in the URI.
2. `BACKUP_PASSPHRASE`: a long random passphrase (16 characters or more) from your password manager. **Keep it
   there**: a backup cannot be opened without it.

Then open Actions, **Nightly database backup**, **Run workflow**. It should finish green in a few minutes, with the
row counts of the main tables in its summary (counts only, no names).

**If a run fails,** GitHub emails you. The usual causes: the project is paused (resume it in the Supabase dashboard),
or the database password changed (update `SUPABASE_DB_URL`). GitHub also stops scheduled runs in a public repo after
60 days without commits; turn the workflow back on under Actions if it says so.

**To rehearse a restore** open Actions, **Backup restore rehearsal**, and run it on `main`. It takes the latest successful
nightly backup from `main`, decrypts it with the existing Actions secret, restores it into an isolated Postgres 17
container, and checks that the core and TeamUp row counts match and the Auth triggers and applicable Cron jobs can be
recreated. The workflow reports elapsed time and counts. The database and decrypted files are temporary. This rehearses
database recovery. A release still needs separate checks for Auth sign-in, external integrations, and Stripe reconciliation.
The [hosted staging recovery runbook](docs/hosted-recovery-rehearsal.md) covers those checks with synthetic data,
including the guarded API smoke, cleanup, and a redacted report; it does not authorize production recovery.

**To restore** (into a new Supabase project, or this one after a disaster):

1. On a Mac, install the two tools once: `brew install gnupg libpq` (then `brew link --force libpq` for `psql`).
   Download the newest `tsunami-db-YYYY-MM-DD` artifact from a green run, unzip it, then decrypt and unpack it
   (it asks for the passphrase):
   ```bash
   gpg --decrypt tsunami-db-YYYY-MM-DD.tar.gz.gpg | tar -xz
   ```
2. Create the new project (Postgres 17), turn on the `pg_cron` and `pg_net` extensions, and copy its Session pooler
   URI as above. Load the three files, as Supabase's restore guide does:
   ```bash
   psql --single-transaction --variable ON_ERROR_STOP=1 --file roles.sql --file schema.sql --command 'SET session_replication_role = replica' --file data.sql --dbname "NEW_SESSION_POOLER_URI"
   ```
3. Run `scripts/restore_extras.sql` on it (SQL editor, or `psql --file`). A dump leaves out Supabase's own schemas, so
   this puts back the two triggers on `auth.users` (a profile for each new account, and linking TeamUp history) and
   the scheduled jobs that exist in the restored schema. Verify `cron.job` includes the refund retry, push dispatcher,
   and TeamUp jobs when those features are present.
4. Add the Vault secrets `project_url` and `money_check_token`, redeploy the Edge Functions and set their secrets, and
   point `site/config.js`, Stripe's webhook and Supabase's Authentication settings at the new project (see "Remaining
   setup"). Payments are also kept by Stripe, so its dashboard can confirm anything recent.
