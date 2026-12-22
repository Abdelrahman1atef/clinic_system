#!/bin/sh
# #341: the retry rule, exercised. A fake `docker` on PATH stands in for the build so the four outcomes can be produced on
# purpose instead of waiting for a real registry to stall: success first try, the guard firing then succeeding, a real build
# error, and the guard firing twice. The point of the fourth assertion set is the one that matters most - a real error must
# not be retried, and must not be dressed up as a stall.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/../lib/build-retry.sh"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin"
attempts="$tmp/attempts"
: >"$attempts"

cat > "$tmp/bin/docker" <<'FAKE'
#!/bin/sh
echo "attempt" >> "$FAKE_ATTEMPTS"
n=$(wc -l < "$FAKE_ATTEMPTS" | tr -d ' ')
case "$FAKE_MODE" in
  ok) echo "sha256:built"; exit 0 ;;
  stall-once) if [ "$n" -eq 1 ]; then echo "npm ci did not finish within 300s: the package registry stalled (#341)" >&2; exit 124; fi; echo "sha256:built"; exit 0 ;;
  stall-twice) echo "npm ci did not finish within 300s: the package registry stalled (#341)" >&2; exit 124 ;;
  real-error) echo "#10 ERROR: failed to solve: process \"/bin/sh -c npm run build\" did not complete: exit code: 2" >&2; exit 1 ;;
esac
FAKE
chmod +x "$tmp/bin/docker"
PATH="$tmp/bin:$PATH"; export PATH FAKE_ATTEMPTS="$attempts"

fails=0
check() { # check <label> <expected> <actual>
  if [ "$2" = "$3" ]; then printf '  ok    %s = %s\n' "$1" "$2"; else printf '  FAIL  %s: expected %s, got %s\n' "$1" "$2" "$3"; fails=$((fails + 1)); fi
}
run() { # run <mode> -> sets rc, attempts_n, notice, log
  FAKE_MODE="$1"; export FAKE_MODE
  : >"$attempts"
  notice="$tmp/notice"; : >"$notice"
  build_with_stall_retry "$tmp/log" 30 docker build -q -t fake . 2>"$notice"
  rc=$?
  attempts_n=$(wc -l < "$attempts" | tr -d ' ')
  retry_lines=$(grep -c 'RETRY' "$notice" || true)
}

run ok
check "success on the first attempt: attempts" 1 "$attempts_n"
check "success on the first attempt: exit" 0 "$rc"
check "success on the first attempt: no retry notice" 0 "$retry_lines"

run stall-once
check "the guard fires then clears: attempts" 2 "$attempts_n"
check "the guard fires then clears: exit" 2 "$rc"
check "the guard fires then clears: one retry notice" 1 "$retry_lines"
check "the guard fires then clears: notice names the guard" 1 "$(grep -c 'package registry stalled under the bounded install' "$notice" || true)"

run stall-twice
check "the guard fires twice: attempts" 2 "$attempts_n"
check "the guard fires twice: exit" 3 "$rc"
check "the guard fires twice: one retry notice, not two" 1 "$retry_lines"

run real-error
check "a real build error: attempts (must not retry)" 1 "$attempts_n"
check "a real build error: exit" 1 "$rc"
check "a real build error: no retry notice" 0 "$retry_lines"
check "a real build error: the build's own words are kept" 1 "$(grep -c 'failed to solve' "$tmp/log" || true)"

# The call site, not just the function. `rehearse-local.sh` runs under `set -e` (and is run with `bash`, which is what the job does: dash does not
# suppress errexit inside a function called from an `||` list, so testing this under `sh` would prove something the job never runs). A bare call to a function that returns 2 (a retry that worked)
# would end that script before it could read the status: the job would fail as a build failure that had in fact succeeded. The four cases above cannot
# see that, because they call the function directly. These two run a caller, one shaped the way the rehearsal is and one shaped the way it must not be.
cat > "$tmp/caller.sh" <<'CALLER'
#!/bin/sh
set -euo pipefail
. "$1"
rc=0
build_with_stall_retry "$2" 30 docker build -q -t fake . || rc=$?
echo "rc=$rc"
CALLER
cat > "$tmp/bare.sh" <<'BARE'
#!/bin/sh
set -euo pipefail
. "$1"
build_with_stall_retry "$2" 30 docker build -q -t fake .
echo "reached the case"
BARE

lib="$here/../lib/build-retry.sh"

FAKE_MODE=stall-once; export FAKE_MODE
: >"$attempts"
out=$(bash "$tmp/caller.sh" "$lib" "$tmp/log" 2>&1); status=$?
check "under set -e, a retry that succeeded: the caller's exit" 0 "$status"
check "under set -e, a retry that succeeded: the status reaches the case" 1 "$(printf '%s' "$out" | grep -c '^rc=2$' || true)"

FAKE_MODE=real-error; export FAKE_MODE
: >"$attempts"
out=$(bash "$tmp/caller.sh" "$lib" "$tmp/log" 2>&1); status=$?
check "under set -e, a real error: the caller's exit" 0 "$status"
check "under set -e, a real error: the status reaches the case" 1 "$(printf '%s' "$out" | grep -c '^rc=1$' || true)"

# The shape the reviewer caught, kept as a failing witness: without the `|| rc=$?` the script dies at the call and the case never runs. If this case
# ever stops showing that, the guard has moved and the fix above is no longer the thing protecting the rehearsal.
FAKE_MODE=stall-once; export FAKE_MODE
: >"$attempts"
out=$(bash "$tmp/bare.sh" "$lib" "$tmp/log" 2>&1); status=$?
check "a bare call under set -e still dies at the call (the defect this guards)" 2 "$status"
check "a bare call under set -e never reaches the case" 0 "$(printf '%s' "$out" | grep -c 'reached the case' || true)"

if [ "$fails" -ne 0 ]; then printf '\n%d check(s) failed\n' "$fails"; exit 1; fi
printf '\nall checks passed\n'
