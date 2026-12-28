#!/usr/bin/env bash
# Run the database, Edge Function and concurrency suites as if it were another moment, to find rules and tests that
# only hold at some times of day: Pacific midnight, the last evening of a month, the overnight quiet hours, daylight
# saving changes, and the hours when the UTC date is already tomorrow.
#
#   tests/clock/run_at.sh 2027-01-31T23:57:00-08:00
#
# Linux only (CI): libfaketime moves the clock for a fresh Postgres cluster (matching supabase/config.toml) and for every test process by the same
# offset (wall time only), so the clock still runs and a suite started at 23:57 crosses midnight while it runs. The
# cluster runs in UTC, as Supabase does.
set -euo pipefail

moment=${1:?usage: run_at.sh <ISO time with offset>}
root=$(cd "$(dirname "$0")/../.." && pwd)
work=${RUNNER_TEMP:-/tmp}/tsunami-clock
lib=$(ls /usr/lib/*/faketime/libfaketimeMT.so.1 2>/dev/null | head -1)
pg_major=${PG_MAJOR:-$(awk -F= '/^[[:space:]]*major_version[[:space:]]*=/{gsub(/[^0-9]/,"",$2); print $2; exit}' "$root/supabase/config.toml")}
pg_major=${pg_major:-17}
pgbin=$(ls -d "/usr/lib/postgresql/${pg_major}/bin" 2>/dev/null || true)
[ -n "$lib" ] || { echo "Install libfaketime (apt-get install faketime)." >&2; exit 2; }
[ -n "$pgbin" ] || { echo "Postgres ${pg_major} server binaries not found (expected /usr/lib/postgresql/${pg_major}/bin)." >&2; exit 2; }

offset=$(( $(date -d "$moment" +%s) - $(date +%s) ))
export LD_PRELOAD=$lib FAKETIME="$(printf '%+d' "$offset")" FAKETIME_DONT_FAKE_MONOTONIC=1 FAKETIME_NO_CACHE=1
export PGHOST=127.0.0.1 PGPORT=54329 PGUSER=postgres PGPASSWORD=postgres PGCONNECT_TIMEOUT=5
export TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54329/postgres
echo "Clock moved by ${FAKETIME}s. UTC now: $(date -u '+%F %T'). Pacific now: $(TZ=America/Los_Angeles date '+%F %T %Z')."

rm -rf "$work" && mkdir -p "$work"
"$pgbin/initdb" -D "$work/pg" -U postgres --auth=trust >/dev/null
"$pgbin/pg_ctl" -D "$work/pg" -l "$work/pg.log" -w \
  -o "-p 54329 -k $work -c max_connections=200 -c timezone=UTC -c fsync=off" start >/dev/null
trap '"$pgbin/pg_ctl" -D "$work/pg" stop -m fast >/dev/null 2>&1 || true' EXIT
psql -Atqc "select 'Database clock: ' || now() at time zone 'America/Los_Angeles' || ' Pacific'"

cd "$root"
status=0
run() { echo "::group::$1"; shift; if "$@"; then echo "::endgroup::"; else status=1; echo "::endgroup::"; echo "::error::$moment: failed: $*"; fi; }
run "Database" bash -c 'createdb tsunami_sql_test && psql -v ON_ERROR_STOP=1 -q tsunami_sql_test -f tests/db_test.sql'
run "Rules that read the clock" psql -v ON_ERROR_STOP=1 -q tsunami_sql_test -f tests/clock/now_checks.sql
run "Edge Functions" deno task test:functions
# Only the database's clock matters here: the test reads its own clock just to time waits, and Python's sleeps and
# connection timeouts fail under libfaketime.
run "Concurrency" env -u LD_PRELOAD python3 -u tests/rush/rush_test.py
exit $status
