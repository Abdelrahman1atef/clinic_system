#!/bin/sh
# #672: the install's two attempts, exercised.
#
# A fake `npm` on PATH stands in for the registry, so each outcome is produced on purpose instead of waiting five minutes for
# a real stall: success first try, the wall and then a success, the wall twice, and npm's own failure. The fourth one matters
# most — a real failure must not be retried, and must not be dressed up as a stall. The fifth runs the real `timeout` against a
# fake that sleeps, which is the only case that proves the wall is a wall rather than a number in a message.
#
# Run it directly (`sh scripts/tests/npm-ci-retry.test.sh`), which is what both workflows do, and from
# server/tests/architecture/image-install-retry.test.ts, so a pull request's server shard sees it too.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
script="$here/../npm-ci-retry.sh"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin"
attempts="$tmp/attempts"
: >"$attempts"

cat >"$tmp/bin/npm" <<'FAKE'
#!/bin/sh
echo "attempt" >>"$FAKE_ATTEMPTS"
n=$(wc -l <"$FAKE_ATTEMPTS" | tr -d ' ')
case "$FAKE_MODE" in
  ok) exit 0 ;;
  stall-once) if [ "$n" -eq 1 ]; then exit 124; fi; exit 0 ;;
  stall-twice) exit 124 ;;
  real-error) echo "npm error code E404: not in this registry" >&2; exit 2 ;;
  slow) sleep 5; exit 0 ;;
esac
FAKE
chmod +x "$tmp/bin/npm"
PATH="$tmp/bin:$PATH"
export PATH FAKE_ATTEMPTS="$attempts"

fails=0
check() { # check <label> <expected> <actual>
  if [ "$2" = "$3" ]; then printf '  ok    %s = %s\n' "$1" "$2"; else printf '  FAIL  %s: expected %s, got %s\n' "$1" "$2" "$3"; fails=$((fails + 1)); fi
}

out="$tmp/out"
run() { # run <mode> [attempt seconds] -> sets rc, attempts_n, the script's own lines
  FAKE_MODE="$1"
  export FAKE_MODE
  : >"$attempts"
  : >"$out"
  if [ "$#" -gt 1 ]; then
    NPM_CI_ATTEMPT_SECONDS="$2" NPM_CI_KILL_GRACE_SECONDS=1 sh "$script" npm ci --fetch-retries=5 --fetch-timeout=120000 >"$out" 2>&1
  else
    sh "$script" npm ci --fetch-retries=5 --fetch-timeout=120000 >"$out" 2>&1
  fi
  rc=$?
  attempts_n=$(wc -l <"$attempts" | tr -d ' ')
}

run ok
check "a clean first attempt: attempts" 1 "$attempts_n"
check "a clean first attempt: exit" 0 "$rc"
check "a clean first attempt: never mentions a second attempt" 0 "$(grep -c 'attempt 2 of 2' "$out" || true)"
check "a clean first attempt: never mentions the wall" 0 "$(grep -c 'package registry stalled' "$out" || true)"

run stall-once
check "the wall then a success: attempts" 2 "$attempts_n"
check "the wall then a success: exit" 0 "$rc"
check "the wall then a success: the retry announces itself" 1 "$(grep -c 'attempt 1 of 2, retrying once' "$out" || true)"
check "the wall then a success: it does not read as a clean first pass" 1 "$(grep -c 'only finished on the second attempt' "$out" || true)"
check "the wall then a success: the second attempt is announced before it runs" 1 "$(grep -c 'attempt 2 of 2: npm ci' "$out" || true)"

run stall-twice
check "the wall twice: attempts (and no third)" 2 "$attempts_n"
check "the wall twice: the build fails with the wall's own code" 124 "$rc"
check "the wall twice: it says both attempts were spent" 1 "$(grep -c 'did not finish within 300s on either attempt' "$out" || true)"
check "the wall twice: it does not claim a success" 0 "$(grep -c 'succeeded' "$out" || true)"

run real-error
check "npm's own failure: attempts (must not retry)" 1 "$attempts_n"
check "npm's own failure: exit is npm's own code" 2 "$rc"
check "npm's own failure: no retry notice" 0 "$(grep -c 'retrying once' "$out" || true)"
check "npm's own failure: it says why there is no second attempt" 1 "$(grep -c "npm's own failure and not the 300s wall" "$out" || true)"
check "npm's own failure: npm's own words are kept" 1 "$(grep -c 'npm error code E404' "$out" || true)"

# The wall itself: a fake that outlives a one-second attempt is killed by the real `timeout`, twice, and the build fails on the
# wall's code. Without this, the other four cases would pass on a script that merely printed the right sentences.
started=$(date +%s)
run slow 1
elapsed=$(( $(date +%s) - started ))
check "a real stall: attempts" 2 "$attempts_n"
check "a real stall: the build fails with the wall's code" 124 "$rc"
check "a real stall: two bounded attempts, not one long wait" yes "$([ "$elapsed" -ge 2 ] && [ "$elapsed" -le 8 ] && echo yes || echo "no (${elapsed}s)")"

# The shape that would make the second attempt a decoration: it is bounded by the same wall, not by a longer one.
run stall-twice
check "both attempts run under the same bound" 2 "$(grep -c 'bounded at 300s' "$out" || true)"

if [ "$fails" -ne 0 ]; then printf '\n%d check(s) failed\n' "$fails"; exit 1; fi
printf '\nall checks passed\n'
