#!/usr/bin/env bash
# Fast local pre-flight check matching CI static guardrails.
# Usage:
#   scripts/preflight.sh [--full] [--conflicts]
set -uo pipefail

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

FULL=0
CONFLICTS=0
for arg in "$@"; do
  case "$arg" in
    --full) FULL=1 ;;
    --conflicts) CONFLICTS=1 ;;
    -h|--help)
      cat <<'EOF'
Usage: scripts/preflight.sh [--full] [--conflicts]

Runs fast local static checks (format, lint, typecheck, JS check, lockfile,
migrations, pinned actions, SQL line length, docs/messages.md sync, CSS palette).

Options:
  --full       Also run browser smoke/header tests and Edge Function tests
               (requires local Postgres and Playwright).
  --conflicts  Also run scripts/merge_check.sh against origin/main.
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 2
      ;;
  esac
done

START_TS=$(date +%s)
FAILED=()

run_step() {
  local label="$1"
  shift
  printf "  [....] %s" "$label"
  local out
  if out=$("$@" 2>&1); then
    printf "\r  [PASS] %s\n" "$label"
  else
    printf "\r  [FAIL] %s\n" "$label"
    if [ -n "$out" ]; then
      printf "%s\n" "$out" | sed 's/^/         /'
    fi
    FAILED+=("$label")
  fi
}

echo "Running Tsunami pre-flight checks..."
run_step "deno fmt --check" deno fmt --check
run_step "deno task lint" deno task lint
run_step "deno task check" deno task check
run_step "scripts/check_js.ts" deno run --allow-read --allow-env scripts/check_js.ts
run_step "deno.lock unchanged" git diff --exit-code -- deno.lock
run_step "tests/check_migrations.py" python3 tests/check_migrations.py
run_step "tests/check_actions_pinned.py" python3 tests/check_actions_pinned.py
run_step "tests/check_sql_lines.py" python3 tests/check_sql_lines.py
run_step "tests/check_sql_habits.py" python3 tests/check_sql_habits.py
run_step "scripts/list_messages.py --check" python3 scripts/list_messages.py --check
run_step "tests/site/palette.cjs" node tests/site/palette.cjs

if [ "$FULL" -eq 1 ]; then
  echo ""
  echo "Running full suite (--full)..."
  run_step "tests/site/smoke.cjs" node tests/site/smoke.cjs
  run_step "tests/site/header_fit.cjs" node tests/site/header_fit.cjs
  run_step "deno task test:functions" deno task test:functions
fi

if [ "$CONFLICTS" -eq 1 ]; then
  echo ""
  run_step "scripts/merge_check.sh" bash scripts/merge_check.sh
fi

ELAPSED=$(( $(date +%s) - START_TS ))
echo ""
if [ "${#FAILED[@]}" -eq 0 ]; then
  echo "All pre-flight checks passed in ${ELAPSED}s."
  exit 0
else
  echo "${#FAILED[@]} check(s) failed in ${ELAPSED}s:"
  for item in "${FAILED[@]}"; do
    echo "  - $item"
  done
  exit 1
fi
