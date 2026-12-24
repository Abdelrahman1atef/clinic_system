#!/bin/sh
# npm-ci-retry — the bounded `npm ci` every image build runs, with a second attempt (#672).
#
# #341 put a wall in front of the install: `timeout -k 15 300 npm ci`, because npm's own `--fetch-retries`/`--fetch-timeout`
# bound one request and not the install, and a registry that stops answering has to fail the step rather than hang it. The
# wall was right. Its count was not. On 2026-12-24 it fired on three trees with nothing wrong with them — #667's `build` at
# 13:34, master's `publish` at 15:32 (job 159537716371, `build 6/10`, at 300.2s) and once more — and each one cost somebody
# an evening. 300s is what this registry needs on a slow day, so the wall stays 300s and the install gets two of them: two
# attempts, at most ~630s with the kill grace, instead of one attempt and a red build.
#
# What it will not do is retry anything else. Only the wall's own exit codes — 124 (`timeout` expired), 137 (the SIGKILL
# after `-k`), 143 (a SIGTERM that reached the child) — get a second attempt. npm's own failure, a 404 or a bad lockfile or
# a failing postinstall, exits on the first attempt with its own code, because a retry may cover a stall and may never turn a
# real failure green. 137 is also what an OOM kill looks like, and a second attempt there costs 300s rather than a wrong
# green: the error is the safe direction.
#
# `npm ci` is what makes the retry safe. It removes node_modules before it installs, so a first attempt killed mid-install
# leaves nothing behind for the second one to trip over — the same reason this is not a retry around `npm install`.
#
# Attempt two announces itself, and a build that only went green on it says so at the end, so a reader comparing timings can
# tell a retry from a slow first pass.
#
# Usage: npm-ci-retry npm ci --fetch-retries=5 --fetch-timeout=120000
#
# NPM_CI_ATTEMPT_SECONDS and NPM_CI_KILL_GRACE_SECONDS exist for the test, which cannot wait five minutes; no image sets
# them, and server/tests/architecture/image-install-retry.test.ts fails if one starts to.
set -u

attempt_seconds="${NPM_CI_ATTEMPT_SECONDS:-300}"
kill_grace="${NPM_CI_KILL_GRACE_SECONDS:-15}"

say() { printf 'npm-ci-retry: %s\n' "$*" >&2; }

# The wall, and only the wall.
stalled() { case "$1" in 124 | 137 | 143) return 0 ;; *) return 1 ;; esac; }

attempt() { # attempt <number> <command…>
  number="$1"
  shift
  say "attempt $number of 2: $* (bounded at ${attempt_seconds}s, ${kill_grace}s grace)"
  timeout -k "$kill_grace" "$attempt_seconds" "$@"
}

attempt 1 "$@"
code=$?
if [ "$code" -eq 0 ]; then exit 0; fi
if ! stalled "$code"; then
  say "attempt 1 of 2 exited $code, which is npm's own failure and not the ${attempt_seconds}s wall: no second attempt"
  exit "$code"
fi

say "npm ci did not finish within ${attempt_seconds}s: the package registry stalled (#341); attempt 1 of 2, retrying once (#672)"
attempt 2 "$@"
code=$?
if [ "$code" -eq 0 ]; then
  say "attempt 2 of 2 succeeded: this install only finished on the second attempt, the first hit the ${attempt_seconds}s wall (#672)"
  exit 0
fi

say "npm ci did not finish within ${attempt_seconds}s on either attempt: the package registry stalled (#341) and the second attempt exited $code; failing the build (#672)"
exit "$code"
