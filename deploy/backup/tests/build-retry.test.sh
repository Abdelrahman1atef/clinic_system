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

if [ "$fails" -ne 0 ]; then printf '\n%d check(s) failed\n' "$fails"; exit 1; fi
printf '\nall checks passed\n'
