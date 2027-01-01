#!/usr/bin/env bash
# Restore the nightly artifact into a new local Supabase database on a disposable Docker runner.
set -euo pipefail
umask 077
backup_passphrase=${BACKUP_PASSPHRASE:?Set BACKUP_PASSPHRASE}
unset BACKUP_PASSPHRASE
archive=${1:?Pass the path to the encrypted backup}
repo=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
project="tsunami-restore-$(basename "$work" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9')"
container="supabase_db_$project"

cleanup() {
  if [[ -d "$work/supabase" ]]; then
    supabase stop --workdir "$work" --no-backup >/dev/null 2>&1 || true
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

fail() {
  printf 'Restore rehearsal failed during %s.\n' "$1" >&2
  if [[ "${RESTORE_SYNTHETIC_FIXTURE:-0}" == 1 && -n "${2:-}" ]]; then cat "$2" >&2; fi
  exit 1
}
restore_failure() {
  # Only report known phase labels and PostgreSQL's five-character error codes.
  local phase code
  phase=$(grep -E '^restore_phase=(roles|schema|data)$' "$work/restore.log" | tail -1 || true)
  code=$(sed -nE 's/^psql:<stdin>:[0-9]+: ERROR:[[:space:]]+([0-9A-Z]{5})[[:space:]]*$/\1/p' "$work/restore.log" | head -1)
  printf 'Restore phase %s. PostgreSQL code %s.\n' "${phase#restore_phase=}" "${code:-unavailable}" >&2
  fail "loading roles, schema and data" "$work/restore.log"
}

pg() {
  docker exec -i "$container" psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"
}

mkdir "$work/supabase" "$work/dump" "$work/gpg"
cat > "$work/supabase/config.toml" <<TOML
project_id = "$project"
[db]
major_version = 17
[db.seed]
enabled = false
TOML

if ! supabase db start --workdir "$work" >"$work/start.log" 2>&1; then
  fail "starting the empty database" "$work/start.log"
fi

# The CLI starts only Postgres. Disconnect it before opening the archive or running SQL.
networks=$(docker inspect --format '{{range $name, $_ := .NetworkSettings.Networks}}{{println $name}}{{end}}' "$container")
while IFS= read -r network; do
  [[ -z "$network" ]] || docker network disconnect "$network" "$container"
done <<<"$networks"
[[ $(docker inspect --format '{{len .NetworkSettings.Networks}}' "$container") == 0 ]] || fail "isolating the database"

SECONDS=0
if ! gpg --homedir "$work/gpg" --batch --quiet --pinentry-mode loopback --passphrase-fd 3 \
    --decrypt "$archive" 3<<<"$backup_passphrase" 2>"$work/gpg.log" >"$work/backup.tar.gz"; then
  fail "decrypting the artifact" "$work/gpg.log"
fi
unset backup_passphrase

# Accept exactly the three regular files produced by backup.sh, with no links or additional paths.
if ! python3 - "$work/backup.tar.gz" "$work/dump" >"$work/archive.log" 2>&1 <<'PY'
from pathlib import Path
import shutil
import sys
import tarfile

with tarfile.open(sys.argv[1], "r:gz") as archive:
    members = archive.getmembers()
    names = {"roles.sql", "schema.sql", "data.sql"}
    if len(members) != len(names) or {member.name for member in members} != names:
        raise ValueError("Unexpected archive members")
    for member in members:
        if not member.isfile():
            raise ValueError("Expected a regular SQL file")
        with archive.extractfile(member) as source, (Path(sys.argv[2]) / member.name).open("xb") as target:
            shutil.copyfileobj(source, target)
PY
then
  fail "validating the archive" "$work/archive.log"
fi

# Match backup.sh: never log SQL, row values, or error context from a production dump.
if ! {
  printf '%s\n' '\echo restore_phase=roles'
  cat "$work/dump/roles.sql"
  # The dump can contain role attributes that the local postgres role cannot replay.
  # Use the local bootstrap administrator for roles, then restore app ownership as postgres.
  printf '\n%s\n' '\echo restore_phase=schema' 'SET LOCAL ROLE postgres;'
  cat "$work/dump/schema.sql"
  printf '\n%s\n' '\echo restore_phase=data' 'SET session_replication_role = replica;'
  cat "$work/dump/data.sql"
} | pg -U supabase_admin --set=VERBOSITY=sqlstate --single-transaction -f - >"$work/restore.log" 2>&1; then
  restore_failure
fi
restored_seconds=$SECONDS

# These jobs must stay uncommitted so no worker can run. Test the exact recovery script.
if ! {
  cat "$repo/scripts/restore_extras.sql"
  cat <<'SQL'

do $verify$
begin
  if (select count(*) from pg_trigger
    where tgrelid = 'auth.users'::regclass and tgenabled in ('O', 'A')
      and tgname in ('on_auth_user_created', 'zz_teamup_auto_link')) <> 2 then
    raise exception 'Expected Auth triggers did not restore';
  end if;
  if to_regprocedure('public.on_auth_user_staff_invite()') is not null
    and not exists (select 1 from pg_trigger
      where tgrelid = 'auth.users'::regclass and tgenabled in ('O', 'A')
        and tgname = 'zzz_staff_invite') then
    raise exception 'Expected zzz_staff_invite trigger did not restore';
  end if;
  if exists (
    select name from (values
      ('expire-holds', 'public.expire_holds()'),
      ('practice-reminders', 'public.queue_practice_reminders()'),
      ('first-practice-messages', 'public.queue_first_practice_messages()'),
      ('club-news', 'public.queue_club_news()'),
      ('call-for-goalies', 'public.queue_goalie_calls()'),
      ('host-questions', 'public.queue_host_questions()'),
      ('membership-reminders', 'public.queue_membership_reminders()'),
      ('money-check', 'public.request_money_check()'),
      ('push-alerts', 'public.request_push_send()'),
      ('email-send', 'public.request_email_send()'),
      ('old-records-retention', 'public.prune_old_records()'),
      ('refund-retry', 'public.request_refund_send()'),
      ('tournament-payments', 'public.run_tournament_payments()'),
      ('teamup-copy', 'public.request_teamup_copy()'),
      ('teamup-import-retention', 'public.prune_teamup_imports()'),
      ('teamup-import-publish', 'public.process_teamup_import_queue()'),
      ('booking-checkout-retention', 'public.prune_booking_checkout_requests()'),
      ('app-errors-retention', 'public.prune_app_errors()'),
      ('app-health', 'public.check_app_health()')
    ) as expected(name, worker)
    where to_regprocedure(worker) is not null
      and not exists (select 1 from cron.job where jobname = expected.name and active)
  ) then raise exception 'Expected Cron jobs did not restore'; end if;
end
$verify$;
SQL
} | { printf 'BEGIN;\n'; cat; printf '\nROLLBACK;\n'; } | pg -f - >"$work/extras.log" 2>&1; then
  fail "rebuilding Auth triggers and Cron jobs" "$work/extras.log"
fi

# Compare core and TeamUp row counts with their COPY blocks rather than printing the backup rows.
awk '
  /^COPY / { table = $2; gsub(/"/, "", table); rows = 0; copying = 1; next }
  copying && /^\\\.$/ { print table, rows; copying = 0; next }
  copying { rows++ }
' "$work/dump/data.sql" >"$work/counts"
tables=(auth.users public.profiles public.settings public.practices public.signups public.payments
  public.memberships public.credits public.account_credit teamup.customers teamup.attendances teamup.invoices)
report=()
for table in "${tables[@]}"; do
  expected=$(awk -v table="$table" '$1 == table { print $2 }' "$work/counts")
  [[ "$expected" =~ ^[0-9]+$ ]] || fail "finding the COPY block for $table"
  if ! actual=$(pg -c "select count(*) from $table" 2>"$work/count.log"); then
    fail "counting rows in $table" "$work/count.log"
  fi
  [[ "$actual" == "$expected" ]] || fail "matching the row count for $table"
  report+=("$table: $actual rows")
done

if ! samples=$(python3 "$repo/scripts/check_restored_records.py" "$work/dump/data.sql" \
    "$container" "${tables[@]}" 2>"$work/samples.log"); then
  fail "comparing representative records" "$work/samples.log"
fi

summary=$(printf '\nRestore and verification finished in %ss (%ss through data load).\nAuth triggers and applicable Cron jobs verified.\n\n' "$SECONDS" "$restored_seconds")
printf '%s\n%s\n' "$summary" "$samples" "${report[@]}" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
