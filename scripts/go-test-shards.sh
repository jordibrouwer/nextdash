#!/usr/bin/env bash
# The Go tests, with internal/app split over a few processes.
#
#   scripts/go-test-shards.sh [processes] [-race]      default: 4
#
# internal/app holds almost all tests and runs them one after another, since
# many set environment variables and so cannot use t.Parallel. Here the test
# binary is built once and run several times side by side, each process with
# its own slice of the test names. The other packages run with plain go test.
# Fails when a test fails, and also when the number of tests that ran differs
# from the number of names, so a test cannot silently drop out.
set -euo pipefail

cd "$(dirname "$0")/.."
processes="${1:-4}"
race="${2:-}"
if ! [[ "$processes" =~ ^[1-9][0-9]*$ ]]; then
  echo "usage: $0 [processes] [-race]" >&2
  exit 2
fi
if [[ -n "$race" && "$race" != "-race" ]]; then
  echo "usage: $0 [processes] [-race]" >&2
  exit 2
fi
# One data directory shared by several processes would be several programs
# writing the same files; TestMain makes one per process when this is unset.
unset NEXTDASH_DATA_DIR PORT

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
failed=0

others="$(go list ./... | grep -v '/internal/app$' || true)"
if [[ -n "$others" ]]; then
  # shellcheck disable=SC2086
  go test ${race} $others || failed=1
fi

# shellcheck disable=SC2086
go test -c ${race} -o "$work/app.test" ./internal/app
# go test runs a package's tests from the package's own directory.
cd internal/app
"$work/app.test" -test.list '^(Test|Example|Fuzz)' | grep -E '^(Test|Example|Fuzz)[A-Za-z0-9_]*$' >"$work/names"
total="$(wc -l <"$work/names" | tr -d ' ')"
if [[ "$total" -eq 0 ]]; then
  echo "no tests found in internal/app" >&2
  exit 1
fi
awk -v n="$processes" -v dir="$work" '{ print > (dir "/slice-" (NR - 1) % n) }' "$work/names"

pids=()
slices=()
for slice in "$work"/slice-*; do
  pattern="^($(paste -sd '|' "$slice"))\$"
  "$work/app.test" -test.v -test.timeout 40m -test.run "$pattern" >"$slice.log" 2>&1 &
  pids+=("$!")
  slices+=("$slice")
done

for i in "${!pids[@]}"; do
  if ! wait "${pids[$i]}"; then
    failed=1
    log="${slices[$i]}.log"
    echo "=== internal/app: process $i failed ==="
    # The failures first, then the end of the output (a panic or a race report).
    grep -E -A20 '^ *--- FAIL|^WARNING: DATA RACE|^panic:' "$log" | head -400 || true
    echo "--- last lines ---"
    tail -40 "$log"
  fi
done

ran="$(cat "$work"/slice-*.log | sed -nE 's/^(=== RUN +|--- (PASS|FAIL|SKIP): )((Test|Example|Fuzz)[A-Za-z0-9_]*)( .*)?$/\3/p' | sort -u | wc -l | tr -d ' ')"
echo "internal/app: $ran of $total tests ran in $processes processes"
if [[ "$ran" -ne "$total" ]]; then
  echo "Not every test ran." >&2
  failed=1
fi
if [[ "$failed" -ne 0 ]]; then
  echo "FAIL"
  exit 1
fi
echo "ok"
