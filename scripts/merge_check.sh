#!/usr/bin/env bash
# Read-only merge conflict and guardrail-hotspot checker using git merge-tree.
# Never modifies the working tree or index.
# Usage:
#   scripts/merge_check.sh [--base <ref>] [--fetch] [--all-remote] [<ref> ...]
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

BASE="origin/main"
DO_FETCH=0
ALL_REMOTE=0
REFS=()

while [ "$#" -gt 0 ]; do
  case "$1" in
    --base)
      shift
      [ "$#" -gt 0 ] || { echo "--base requires a ref" >&2; exit 2; }
      BASE="$1"
      ;;
    --fetch) DO_FETCH=1 ;;
    --all-remote) ALL_REMOTE=1 ;;
    --)
      shift
      REFS+=("$@")
      break
      ;;
    -h|--help)
      cat <<'EOF'
Usage: scripts/merge_check.sh [--base <ref>] [--fetch] [--all-remote] [<ref> ...]

Read-only dry-run merge check using git merge-tree (never mutates the working tree).
Reports ahead/behind counts, conflicting files against the base branch, touched
guardrail hotspot files, and pairwise conflicts when multiple refs are checked.

Options:
  --base <ref>   Base ref to test merges against (default: origin/main).
  --fetch        Run `git fetch origin --quiet` before checking.
  --all-remote   Check all origin/* branches (excluding HEAD and main).
EOF
      exit 0
      ;;
    *) REFS+=("$1") ;;
  esac
  shift
done

if [ "$DO_FETCH" -eq 1 ]; then
  git fetch origin --quiet
fi

if ! git rev-parse --verify --quiet "$BASE" >/dev/null; then
  echo "Base ref not found: $BASE" >&2
  exit 2
fi

if [ "$ALL_REMOTE" -eq 1 ]; then
  while IFS= read -r branch; do
    case "$branch" in
      origin/HEAD|origin/main|"$BASE") continue ;;
      *) REFS+=("$branch") ;;
    esac
  done < <(git for-each-ref --format='%(refname:short)' refs/remotes/origin)
fi

if [ "${#REFS[@]}" -eq 0 ]; then
  REFS=("HEAD")
fi

HOTSPOTS=(
  "tests/site/approved-screens.txt"
  "tests/site/smoke.cjs"
  "site/styles.css"
  "site/app.js"
  "docs/messages.md"
  "supabase/schema.sql"
  "tests/db_test.sql"
)

merge_conflicts() {
  local a="$1"
  local b="$2"
  local out status
  set +e
  out=$(git merge-tree --write-tree --name-only --no-messages "$a" "$b" 2>/dev/null)
  status=$?
  set -e
  if [ "$status" -eq 0 ]; then
    return 0
  fi
  # Line 1 is the tree OID; subsequent non-empty lines are conflicting paths.
  printf "%s\n" "$out" | tail -n +2 | sed '/^$/d'
  return 1
}

HAS_CONFLICT=0
VALID_REFS=()
echo "Base: $BASE ($(git rev-parse --short "$BASE"))"
echo ""

for ref in "${REFS[@]}"; do
  if ! git rev-parse --verify --quiet "$ref" >/dev/null; then
    echo "[MISSING]  $ref (ref not found)" >&2
    HAS_CONFLICT=1
    continue
  fi
  VALID_REFS+=("$ref")

  counts=$(git rev-list --left-right --count "$BASE...$ref")
  behind=$(echo "$counts" | awk '{print $1}')
  ahead=$(echo "$counts" | awk '{print $2}')

  if files=$(merge_conflicts "$BASE" "$ref"); then
    echo "[CLEAN]    $ref (ahead $ahead, behind $behind)"
  else
    HAS_CONFLICT=1
    echo "[CONFLICT] $ref (ahead $ahead, behind $behind)"
    printf "%s\n" "$files" | sed 's/^/           conflict: /'
  fi

  changed=$(git diff --name-only "$BASE...$ref")
  touched_hotspots=()
  for h in "${HOTSPOTS[@]}"; do
    if printf "%s\n" "$changed" | grep -qxF "$h"; then
      touched_hotspots+=("$h")
    fi
  done
  if [ "${#touched_hotspots[@]}" -gt 0 ]; then
    echo "           hotspots: ${touched_hotspots[*]}"
  fi
done

if [ "${#VALID_REFS[@]}" -gt 1 ]; then
  echo ""
  echo "Pairwise branch conflicts:"
  pair_found=0
  n="${#VALID_REFS[@]}"
  for ((i = 0; i < n; i++)); do
    for ((j = i + 1; j < n; j++)); do
      a="${VALID_REFS[$i]}"
      b="${VALID_REFS[$j]}"
      if ! pfiles=$(merge_conflicts "$a" "$b"); then
        pair_found=1
        echo "  $a <-> $b:"
        printf "%s\n" "$pfiles" | sed 's/^/    - /'
      fi
    done
  done
  if [ "$pair_found" -eq 0 ]; then
    echo "  None."
  fi
fi

exit "$HAS_CONFLICT"
