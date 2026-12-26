#!/bin/sh
# 079 (#772): the installation's `.env` reaches `restore.sh` as data, not as shell code.
#
# The runbook used to tell a clinic to run `set -a; . /c/ProgramData/Kelancare/Configuration/.env; set +a` before the restore. That is two defects in one
# line: it executes whatever the file contains, and on Windows the file has CRLF endings, so the last character of every value is a carriage return that
# ends up inside the passwords the restore hands to `db-roles`. `--env-file` replaces it, and these cases are the three facts that make it a fix rather
# than a rename:
#
#   1. nothing in the file is executed - a `$(...)` in a value stays a literal `$(...)`;
#   2. the keys really come from the file - a file without DB_BYPASS_PASSWORD is refused for that key, and one that has it is not;
#   3. a CRLF file is read, which it would not be if the CR were left on the key name.
#
# No database is involved. Every case that gets that far stops at "cannot connect", which is the proof that the file supplied every password and URL the
# restore asked for before it reached for one.
set -eu

RESTORE="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)/restore.sh"
[ -f "$RESTORE" ] || { echo "restore-env-file.test: no restore.sh at $RESTORE" >&2; exit 1; }

ROOT="$(mktemp -d)"
trap 'rm -rf "$ROOT"' EXIT INT TERM

# A key file that exists: every case here is about the parsing, so the run has to get past the key check to reach the question it is asking. The key is
# never used - the cases stop at the database connection.
printf 'not a key' >"$ROOT/placeholder.key"

fail=0
case_run=0

# One run, one expected outcome: the exit status, and the text that must appear in stderr. `use_env_file` is 1 to pass --env-file, 0 to leave it out.
check() {
  case_run=$((case_run + 1))
  name="$1"
  expected_code="$2"
  expected_text="$3"
  env_file="$4"
  use_env_file="$5"
  out="$ROOT/case-$case_run.err"
  extra=""
  if [ "$use_env_file" = "1" ]; then extra="--env-file $env_file"; fi
  set +e
  # shellcheck disable=SC2086
  env -u DATABASE_URL -u DATABASE_BYPASS_URL -u DATABASE_MIGRATION_URL -u DATABASE_SESSION_STORE_URL -u DATABASE_QUEUE_URL \
    -u DB_APP_PASSWORD -u DB_BYPASS_PASSWORD -u DB_STORE_PASSWORD -u DB_QUEUE_PASSWORD \
    sh "$RESTORE" "$ROOT/no-such.dump.age" --key "$ROOT/placeholder.key" --target "postgresql://owner:pw@127.0.0.1:5432/clinic_restored" \
    --operator "Dr. Test" --reason "restore-env-file case $case_run" $extra >"$ROOT/case-$case_run.out" 2>"$out"
  code=$?
  set -e
  if [ "$code" -ne "$expected_code" ]; then
    echo "FAIL  $name - expected exit $expected_code, got $code" >&2
    sed -n '1,5p' "$out" >&2
    fail=$((fail + 1))
    return
  fi
  if ! grep -qF -- "$expected_text" "$out"; then
    echo "FAIL  $name - stderr does not say '$expected_text'" >&2
    sed -n '1,5p' "$out" >&2
    fail=$((fail + 1))
    return
  fi
  echo "PASS  $name"
}

# A file with every key the restore needs, LF endings. The queue URL is the hostile line: if the file were sourced, the shell would run it.
cat >"$ROOT/plain.env" <<EOF
POSTGRES_PASSWORD=postgres-pw
DB_APP_PASSWORD=app-pw
DB_BYPASS_PASSWORD=bypass-pw
DB_STORE_PASSWORD=store-pw
DB_QUEUE_PASSWORD=queue-pw
DATABASE_URL=postgresql://clinic_app:app-pw@127.0.0.1:5432/clinic_system
DATABASE_BYPASS_URL=postgresql://clinic_bypass:bypass-pw@127.0.0.1:5432/clinic_system
DATABASE_MIGRATION_URL=postgresql://postgres:postgres-pw@127.0.0.1:5432/clinic_system
DATABASE_SESSION_STORE_URL=postgresql://app_session_store:store-pw@127.0.0.1:5432/clinic_system
DATABASE_QUEUE_URL=\$(touch $ROOT/pwned)
EOF

check "a value is not executed, and the file supplies what the restore needs" 1 "cannot connect to postgresql://owner" "$ROOT/plain.env" 1
if [ -e "$ROOT/pwned" ]; then
  echo "FAIL  the hostile line ran: $ROOT/pwned exists" >&2
  fail=$((fail + 1))
else
  echo "PASS  the hostile line did not run"
fi

# The same file with CRLF endings, which is what the installer writes. It still has to reach the connection attempt - a CR on the key would hide
# `DB_APP_PASSWORD` and the restore would refuse for it.
sed 's/$/\r/' "$ROOT/plain.env" >"$ROOT/crlf.env"
check "a CRLF file is read: the keys are found" 1 "cannot connect to postgresql://owner" "$ROOT/crlf.env" 1

# And the value itself carries no CR, which is the half that would bite a clinic: a password with a carriage return at the end is a password
# `db-roles` cannot set and a restore that fails with "password authentication failed" and no clue. `sh -x` is how the value is observed without a
# database - the trace line is the export itself, so a CR before the newline is a failed match rather than a detail nobody sees.
set +e
env -u DATABASE_URL -u DATABASE_BYPASS_URL -u DATABASE_MIGRATION_URL -u DATABASE_SESSION_STORE_URL -u DATABASE_QUEUE_URL \
  -u DB_APP_PASSWORD -u DB_BYPASS_PASSWORD -u DB_STORE_PASSWORD -u DB_QUEUE_PASSWORD \
  sh -x "$RESTORE" "$ROOT/no-such.dump.age" --key "$ROOT/placeholder.key" --target "postgresql://owner:pw@127.0.0.1:5432/clinic_restored" \
  --operator "Dr. Test" --reason "trace" --env-file "$ROOT/crlf.env" >"$ROOT/trace.out" 2>"$ROOT/trace.err"
set -e
if grep -qE 'export DB_APP_PASSWORD=app-pw$' "$ROOT/trace.err"; then
  echo "PASS  a CRLF value carries no carriage return into the environment"
else
  echo "FAIL  the value kept its CR: $(grep -m1 'DB_APP_PASSWORD' "$ROOT/trace.err" | cat -v)" >&2
  fail=$((fail + 1))
fi

# A file missing one of the role passwords is refused for that key, which is what says the values come from the file rather than from nowhere.
grep -v '^DB_BYPASS_PASSWORD=' "$ROOT/plain.env" >"$ROOT/no-bypass.env"
check "a file without a role password is refused for it" 1 "DB_BYPASS_PASSWORD is required" "$ROOT/no-bypass.env" 1

check "an unreadable --env-file is named" 1 "--env-file is not readable" "$ROOT/not-there.env" 1

# And the contract without it is unchanged: no --env-file and no exported passwords is still refused, by the same key name.
check "without --env-file the passwords are still required from the environment" 1 "DB_APP_PASSWORD is required" "$ROOT/plain.env" 0

if [ "$fail" -ne 0 ]; then
  echo "restore-env-file.test: $fail case(s) failed" >&2
  exit 1
fi
echo "restore-env-file.test: $case_run cases, the file is data and the endings are handled"
