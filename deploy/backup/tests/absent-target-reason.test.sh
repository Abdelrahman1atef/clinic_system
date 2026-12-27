#!/bin/sh
# T071-02 (079 WP-05): an absent backup target fails the run AND says which absence it was, in the record the clinic's screen reads.
#
# The failure this closes: `fail "backup-target"` recorded the code and nothing else, so "the backup disk is not connected" and "the target is a
# folder on the disk the backup is meant to survive" reached the screen as the same word. One needs someone to fetch a disk; the other needs the
# destination changed. The guard already says which - this proves the sentence travels with the reason.
#
# No database and no age key: the guard is the first thing the run does, so the run is stopped there and the record is captured from the SQL the
# script would have run. A real psql is not needed to know what the row would say, and a test that needed one would be a test nobody runs.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
guard="$here/../target-guard.sh"
backup="$here/../backup.sh"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/uploads" "$tmp/bin"

# A psql that records the statement it was given instead of running it. The record is written by the EXIT trap, so this is the only way to read it
# without a database.
cat > "$tmp/bin/psql" <<'FAKE'
#!/bin/sh
printf '%s\n' "$@" >> "$FAKE_PSQL_CAPTURE"
exit 0
FAKE
chmod +x "$tmp/bin/psql"
capture="$tmp/psql.args"
: > "$capture"

export DATABASE_BYPASS_URL='postgresql://nobody@127.0.0.1:1/none'
export BACKUP_AGE_RECIPIENT='age1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq'
export CLINIC_PSQL="$tmp/bin/psql"
export FAKE_PSQL_CAPTURE="$capture"
export TARGET_GUARD="$guard"
export CLINIC_UPLOAD_DIR="$tmp/uploads"

fails=0
check() { # check <label> <expected> <actual>
  if [ "$2" = "$3" ]; then printf '  ok    %s = %s\n' "$1" "$2"; else printf '  FAIL  %s: expected %s, got %s\n' "$1" "$2" "$3"; fails=$((fails + 1)); fi
}
check_has() { # check_has <label> <needle> <file>
  if grep -q "$2" "$3"; then printf '  ok    %s\n' "$1"; else printf '  FAIL  %s: %s not in %s\n' "$1" "$2" "$3"; fails=$((fails + 1)); fi
}

run() { # run <target> -> sets rc, out, err, status, sql
  : > "$capture"
  out="$tmp/out"; err="$tmp/err"; status="$tmp/status.json"; sql="$capture"
  rm -f "$status"
  BACKUP_REMOTE="$1" BACKUP_HEARTBEAT_FILE="$status" sh "$backup" > "$out" 2> "$err"
  rc=$?
}

# 1. The disk is not there: the run fails, the record names the target, and both the log and the row carry the guard's own sentence.
run "$tmp/detached-disk"
check "absent target exits non-zero" 1 "$rc"
check_has "the status file names the target as the failed step" '"reason":"backup-target"' "$status"
check_has "the status file carries the guard's sentence (#953)" '"detail":"[^"]*does not exist' "$status"
check_has "the log keeps the guard's event" 'backup_target_missing' "$err"
check_has "the alert line carries the guard's sentence" 'does not exist' "$err"
check_has "the run row would carry the guard's sentence as detail" 'does not exist' "$sql"

# 2. The target exists but sits on the data's own device: same reason code, a different sentence - which is the whole point of carrying it.
run "$tmp/uploads"
check "same-device target exits non-zero" 1 "$rc"
check_has "the same-device sentence reaches the row" 'same device' "$sql"
if grep -q 'does not exist' "$sql"; then printf '  FAIL  the same-device row says the target is missing\n'; fails=$((fails + 1)); else printf '  ok    the same-device row does not claim the target is missing\n'; fi

# 3. The same-device target an installation recorded at setup as accepted: the guard lets the run continue, so the reason is not the target's.
BACKUP_TARGET_SAME_DEVICE=1 BACKUP_TARGET_SAME_DEVICE_PATH="$tmp/uploads" run "$tmp/uploads"
if [ "$rc" = "0" ]; then printf '  FAIL  an accepted same-device target let the run succeed with no database\n'; fails=$((fails + 1)); else printf '  ok    an accepted same-device target lets the run continue past the guard\n'; fi
if grep -q "'backup-target'" "$sql"; then printf '  FAIL  the accepted same-device target was recorded as a target failure\n'; fails=$((fails + 1)); else printf '  ok    the accepted same-device target is not recorded as a target failure\n'; fi
check_has "the acceptance is named in the log" 'backup_target_same_device_accepted' "$err"

if [ "$fails" -ne 0 ]; then printf '%s check(s) failed\n' "$fails"; exit 1; fi
printf 'all checks passed\n'
