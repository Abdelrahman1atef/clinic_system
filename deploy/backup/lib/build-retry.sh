#!/bin/sh
# #341: the bounded `npm ci` inside a Dockerfile is the one image-build failure that gets a second attempt.
#
# Why only that one: the guard exists because a stalled package registry does not fail, it hangs, and the per-request
# `--fetch-timeout` does not bound the install as a whole (#384). When it fires, nothing is wrong with the code under
# test - the registry was slow - so one more attempt is a fair use of the job's minutes. A real build error is not
# that: it must fail on the first attempt, and not spend a second five-minute attempt pretending otherwise.
#
# The bound does not move. Every attempt runs under the same outer `timeout`, and the install inside the Dockerfile
# keeps its own 300 s, so a stall costs at most two bounded attempts, never an unbounded hang.
#
# The match is on the guard's own sentence, never on the exit code: 143 also arrives from a cancelled job, and 124
# from the outer bound, neither of which says anything about the registry.
registry_stalled() { # registry_stalled <build log>
  grep -q 'did not finish within 300s: the package registry stalled' "$1"
}

# build_with_stall_retry <log file> <outer bound in seconds> <command…>
#   0  the first attempt succeeded
#   1  a real build failure (or the outer bound) on the first attempt; nothing was retried
#   2  the registry stalled on the first attempt and the retry succeeded
#   3  the registry stalled on both attempts
# The attempt's own words are left in <log file>; the retry notice goes to stderr so it is visible in the job log.
build_with_stall_retry() {
  local log="$1" bound="$2"
  shift 2
  : >"$log"
  if timeout "$bound" "$@" >"$log" 2>&1; then return 0; fi
  if ! registry_stalled "$log"; then return 1; fi
  printf '  RETRY  the package registry stalled under the bounded install: retrying the image build once\n' >&2
  grep -o 'npm ci[^)]*registry stalled (#341)' "$log" | tail -1 >&2 || true
  : >"$log"
  if timeout "$bound" "$@" >"$log" 2>&1; then return 2; fi
  return 3
}
