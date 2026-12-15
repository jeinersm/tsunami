#!/usr/bin/env bash
# Back up the Supabase database the way Supabase recommends for Free-plan projects: roles, schema and data dumped with
# `supabase db dump`, then packed into one file and encrypted with a passphrase. The repo is public, so the file is
# never kept unencrypted. Used nightly by .github/workflows/backup.yml; it also runs anywhere with Docker.
#
# Needs: SUPABASE_DB_URL     the session pooler connection string, with the database password in it
#        BACKUP_PASSPHRASE   the passphrase that locks the file (keep it in a password manager: no passphrase, no restore)
# Optional: OUT (folder for the file, default backup), SUPABASE (how to run the CLI, default supabase).
# Restore steps are in README.md, "Backups".
set -euo pipefail
: "${SUPABASE_DB_URL:?Set SUPABASE_DB_URL}"
: "${BACKUP_PASSPHRASE:?Set BACKUP_PASSPHRASE}"
OUT=${OUT:-backup}
SUPABASE=${SUPABASE:-supabase}
stamp=$(date -u +%Y-%m-%d)
name="tsunami-db-$stamp.tar.gz.gpg"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

$SUPABASE db dump --db-url "$SUPABASE_DB_URL" -f "$work/roles.sql" --role-only
$SUPABASE db dump --db-url "$SUPABASE_DB_URL" -f "$work/schema.sql"
$SUPABASE db dump --db-url "$SUPABASE_DB_URL" -f "$work/data.sql" --use-copy --data-only \
  -x "storage.buckets_vectors" -x "storage.vector_indexes"

# Rows per table, from the COPY blocks in the data dump (counts only: no names or emails reach the log).
awk '/^COPY / { t = $2; gsub(/"/, "", t); n = 0; on = 1; next }
     on && /^\\\.$/ { print t, n; on = 0; next }
     on { n++ }' "$work/data.sql" | sort > "$work/counts.txt"

# Refuse to keep a backup that is missing what matters.
missing=""
for t in auth.users public.profiles public.settings public.practices public.signups public.payments public.memberships; do
  grep -q "^$t " "$work/counts.txt" || missing="$missing $t"
done
grep -qi 'create table.*"public"\."signups"' "$work/schema.sql" || missing="$missing schema:public.signups"
if [ -n "$missing" ]; then echo "::error::The backup is missing:$missing" >&2; exit 1; fi

mkdir -p "$OUT"
tar -C "$work" -czf - roles.sql schema.sql data.sql \
  | gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3 --symmetric --cipher-algo AES256 \
        -o "$OUT/$name" 3<<<"$BACKUP_PASSPHRASE"

# Prove the file opens with the passphrase and holds all three parts.
inside=$(gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 3 --decrypt "$OUT/$name" 3<<<"$BACKUP_PASSPHRASE" \
         | tar -tzf - | sort | tr '\n' ' ')
[ "$inside" = "data.sql roles.sql schema.sql " ] || { echo "::error::The encrypted file did not open cleanly." >&2; exit 1; }

size=$(du -h "$OUT/$name" | cut -f1)
report="Backup $name ($size, encrypted)
$(grep -E '^(auth\.users|public\.(profiles|practices|signups|payments|memberships|credits)|teamup\.(customers|attendances|invoices)) ' "$work/counts.txt" | sed 's/^/  /; s/ \([0-9]*\)$/: \1 rows/')"
echo "$report"
# shellcheck disable=SC2016  # the backticks are literal: they fence the summary as a code block
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then printf '```\n%s\n```\n' "$report" >> "$GITHUB_STEP_SUMMARY"; fi
if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "name=${name%.tar.gz.gpg}" >> "$GITHUB_OUTPUT"; fi
