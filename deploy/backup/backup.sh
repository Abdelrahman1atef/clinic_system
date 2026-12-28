#!/bin/sh
# 026 (R20, FR-024–FR-026, contracts/operations.md): one consistent `pg_dump` snapshot + a row-count/migration
# manifest, both encrypted with the owner's public `age` key (the server never holds the private key) and
# uploaded to `$BACKUP_REMOTE`. Hourly always; also to `daily/` with `--daily` (the 02:00 UTC schedule entry) and, when no daily copy
# of the UTC day exists yet, on the next run that works. Local-disk documents are mirrored to
# `$BACKUP_REMOTE/files/` (never deleted there). Retention only removes backups past the window, and only after
# this run's own upload succeeded. A successful run pings `$BACKUP_HEARTBEAT_URL`; a failed run logs an alert line
# and exits non-zero without touching retention or the heartbeat — so a missing heartbeat is itself the alert.
#
# D3 P7 (backup as a job): the same script runs three ways - hourly and at 02:00 from crond inside the image (deploy/backup/crontab), as a
# one-off `docker run <backup image> /backup.sh [--daily]` / `docker compose exec backup /backup.sh`, or as a platform's scheduled job
# (a Kubernetes CronJob: schedule `0 * * * *`, plus `0 2 * * *` with `--daily`). Its log lines go to stdout/stderr - the only place a
# job runner reads them - and the crontab entries copy them to the container's own log; nothing here depends on the clock for the daily copy.
#
#   backup.sh [--daily]
set -eu

DAILY=false
case "${1:-}" in
  "") ;;
  --daily) DAILY=true ;;
  *) echo "usage: backup.sh [--daily]" >&2; exit 2 ;;
esac

# Audit 2026-10-19 (AUD-07): the dump and the row counts run as the audited bypass role (clinic_bypass, BYPASSRLS + SELECT on
# every table). DATABASE_URL is the API's clinic_app role, which row-level security confines to one organisation: pg_dump
# refuses to dump a table it cannot bypass, and its counts would read 0 — so it is never used here.
# D3 P1: clinic_bypass bypasses the policies by membership of clinic_rls_bypass (a permissive policy per table), not by the BYPASSRLS attribute, so
# pg_dump must run with --enable-row-security (its default, row_security=off, refuses a table the role does not own or BYPASS).
: "${DATABASE_BYPASS_URL:?DATABASE_BYPASS_URL is required (the clinic_bypass role) — the API role cannot dump row-level secured tables}"
: "${BACKUP_AGE_RECIPIENT:?BACKUP_AGE_RECIPIENT is required}"
: "${BACKUP_REMOTE:?BACKUP_REMOTE is required}"
STORAGE_DRIVER="${STORAGE_DRIVER:-local}"
# Fixed by deploy/compose.yaml's read-only mount — not $UPLOAD_DIR (that is the api container's own path). The override exists so a test
# can point the same-device guard at a directory it created.
LOCAL_UPLOAD_DIR="${CLINIC_UPLOAD_DIR:-/uploads}"

# The database client, by absolute path when the caller names one. `PATH` is not something this script may depend on for the tool it cannot run without:
# the recovery service on Windows runs with a PATH this product builds, and on a clinic's machine the bundled `psql` sits in a directory the account has
# to be granted. `CLINIC_PSQL` / `CLINIC_PG_DUMP` are that path, set by the service from the installation's own `Host\pgsql\bin`; when they are unset
# this is the compose deployment, where both are on `PATH` and that is the contract.
PSQL="${CLINIC_PSQL:-psql}"
PG_DUMP="${CLINIC_PG_DUMP:-pg_dump}"
PG_RESTORE="${CLINIC_PG_RESTORE:-pg_restore}"
# Exported, because the dump half runs in its own shell (`bash "$WORK/dump.sh"`, written below and started from inside psql with `\!`): a variable this
# shell keeps to itself is an empty word there, and the dump would start with `-w` as its command.
export PSQL PG_DUMP PG_RESTORE

TS="$(date -u +%Y%m%dT%H%M%SZ)"
# T071-02: the run's start, so the screen can show how long a run took and the record does not depend on when the trap happens to fire.
START_EPOCH="$(date -u +%s)"
WORK="$(mktemp -d)"

# #222: the run itself is a background job (see the `&` where it starts), so that the signal handler can fire at any phase - and a background job
# cannot set a variable this shell will see. The facts the record needs are written down instead: one small file per fact under `$WORK`, read back by
# `record_run`. Neither helper may fail the run: a record with one fact missing is worth more than a run that stopped writing it.
# Written to a temporary name and renamed, because `>` truncates before it writes: a signal landing in that window would have the trap read the fact as
# empty, and the document count - the one fact that is rewritten on every iteration - as 0. `rename` on the same file system is atomic, so a reader
# sees the previous fact or the new one and never a half-written file. The `$$` keeps two shells from sharing a temporary name.
state_set() {
  STATE_TMP="$WORK/state.$1.tmp.$$"
  if printf '%s' "$2" > "$STATE_TMP" 2>/dev/null; then
    mv -f "$STATE_TMP" "$WORK/state.$1" 2>/dev/null || true
  fi
}
state_get() {
  cat "$WORK/state.$1" 2>/dev/null || true
}

# A value as the inside of a JSON string: control characters become spaces, then backslashes and quotes are escaped.
json_text() {
  printf '%s' "$1" | tr '\001-\037' ' ' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'
}

fail() {
  # FR-026: a structured alert line, never a heartbeat, never touching retention — and the next run is unaffected.
  # T071-02: the reason also reaches the clinic's screen through the EXIT trap's row, so the screen and the alert cannot disagree.
  FAIL_REASON="$1"
  state_set reason "$1"
  echo "{\"event\":\"backup_failed\",\"ts\":\"$TS\",\"reason\":\"$1\"}" >&2
  exit 1
}

# T071-01 review: a failure that names what it found. "files-unencrypted" alone leaves an operator with a target full of files and no way to
# know which one stopped the run, and the remedy for a mirror written by an older version is "delete these paths" — so the paths are in the
# alert. Ten of them, plus a count, so a target with thousands of leftovers is still one readable log line.
# A failure that carries the tool's own message, for the cases where the reason code is not enough to act on (an unreadable directory is a
# different job from an unencrypted one). One line. It is kept as the tool said it, and escaped only where it is written as JSON: `record_run` cuts it,
# and a cut through an escape is a broken file.
fail_with_detail() {
  DETAIL="$(printf '%s' "${2:-}" | head -1)"
  [ -n "$DETAIL" ] || DETAIL="the tool gave no message"
  # T071-02: the same reason and detail go to the clinic's screen through the EXIT trap.
  FAIL_REASON="$1"
  FAIL_DETAIL="$DETAIL"
  state_set reason "$1"
  state_set detail "$DETAIL"
  printf '%s\n' "{\"event\":\"backup_failed\",\"ts\":\"$TS\",\"reason\":\"$1\",\"detail\":\"$(json_text "$DETAIL")\"}" >&2
  exit 1
}

# T071-02 (079 WP-05): what this run did, written where the clinic can read it. Two places, because they fail differently: a row in
# `backup_runs`, which the clinic's screen reads, and a JSON status file, which the health check reads when the database is what is broken.
# Recorded from an EXIT trap rather than from `fail()` alone: a `set -e` abort that never reaches `fail()` still ends the run, and a run that
# ended without a row would look on the screen exactly like a run that never started.
RUN_RECORDED=false
FAIL_REASON=""
record_run() {
  RC="${1:-0}"
  if [ "$RUN_RECORDED" = "true" ]; then return 0; fi
  RUN_RECORDED=true
  # #222: the run itself is a background job, so the facts only it knows - the reason, the detail and how many documents it mirrored - are read back
  # from the files it wrote. A signal kills it wherever it is, and the record still says what happened up to that point.
  [ -n "${FAIL_REASON:-}" ] || FAIL_REASON="$(state_get reason)"
  [ -n "${FAIL_DETAIL:-}" ] || FAIL_DETAIL="$(state_get detail)"
  DOCS="${DOCUMENTS:-$(state_get documents)}"
  DOCS="${DOCS:-0}"
  # T092: what the run covered and which run it was. Both are read back from the state file for the same reason the document count is: the body runs
  # in a subshell, and a variable set there is not visible to this trap. An absent scope is `unknown`, never `database_only` - zero documents is a
  # clinic with no documents as easily as it is a backup that left them out.
  SCOPE="${SCOPE:-$(state_get scope)}"
  SCOPE="${SCOPE:-unknown}"
  ATTEMPT_ID="${RECOVERY_ATTEMPT_ID:-$(state_get attempt_id)}"
  if [ "$RC" = "0" ]; then OUTCOME=success; REASON=""; else OUTCOME=failed; REASON="${FAIL_REASON:-unexpected-exit}"; fi
  NOW_EPOCH="$(date -u +%s)"
  DETAIL="$(printf '%s' "${FAIL_DETAIL:-}" | tr -d "'" | cut -c1-500)"
  # Never let the record itself fail the run: a clinic whose screen is wrong still has its backup, and this trap must not change the exit code.
  if [ -n "${DUMP_URL:-}" ] && command -v "$PSQL" >/dev/null 2>&1; then
    RECORD_SQL="INSERT INTO backup_runs (id, started_at, outcome, reason, detail, target_kind, documents, attempt_id, scope) VALUES (gen_random_uuid(), to_timestamp(${START_EPOCH:-$NOW_EPOCH}), '${OUTCOME}', NULLIF('${REASON}',''), NULLIF('${DETAIL}',''), CASE WHEN '${BACKUP_REMOTE:-}' LIKE '%:%' THEN 'remote' ELSE 'local' END, ${DOCS}, NULLIF('${ATTEMPT_ID}',''), '${SCOPE}')"
    "$PSQL" -X -q -w -v ON_ERROR_STOP=1 -c "$RECORD_SQL" "$DUMP_URL" >/dev/null \
      || echo "{\"event\":\"backup_record_failed\",\"ts\":\"$TS\"}" >&2
  fi
  # The same facts as a file, at the path the local profile already requires (`BACKUP_HEARTBEAT_FILE`, the dead-man switch the API's readiness
  # reads). This is the half that works when the database is the thing that is broken: the row needs a connection, this needs a disk.
  if [ -n "${BACKUP_HEARTBEAT_FILE:-}" ]; then
    printf '{"outcome":"%s","finished_at":"%s","reason":"%s","detail":"%s","documents":%s,"attempt_id":"%s","scope":"%s"}\n' "$OUTCOME" \
      "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$REASON" "$(json_text "$DETAIL")" "$DOCS" "$ATTEMPT_ID" "$SCOPE" > "$BACKUP_HEARTBEAT_FILE" 2>/dev/null \
      || echo "{\"event\":\"backup_status_file_failed\",\"ts\":\"$TS\"}" >&2
  fi
  return 0
}

# One EXIT trap, and it does both jobs. `trap ... EXIT` replaces whatever was there, so a second trap would silently drop the cleanup - and the
# cleanup matters: the container is long-lived, so a leaked `$WORK` is one dump-sized directory per hour until it is recreated. The record runs
# first (it is handed `$?`), the cleanup second, and the exit status is then set explicitly so neither can change it.
on_exit() {
  RC=$?
  record_run "$RC"
  rm -rf "$WORK" || true
  exit "$RC"
}
trap on_exit EXIT

# T071-02 (#222): a signal is the one end that does not run the EXIT trap. `docker compose stop`, a container restart and an OOM kill all end the
# process that way, and an EXIT trap does not fire for a signal - so a run stopped in the middle left no row, no status file and its `$WORK` behind,
# which on the clinic's screen looks exactly like a run that never started.
#
# The handler works because of where the trap lives, not because of what it does: a shell defers a trapped signal until the foreground command
# finishes, so a handler in the shell that runs `pg_dump`, `age` or `rclone` would run after that command - which for a slow upload is after the
# grace period, and the row is lost anyway. So the trap lives in a shell that runs nothing but `wait` (see `run_backup &` below): `wait` is
# interrupted, the handler runs at once whichever phase the body is in, and it kills the body so the record describes a run that has stopped rather
# than one that keeps uploading behind it. The body's own children are orphans from that moment; the container stop that is already under way ends
# them with the container.
#
# `trap ''` first, because a second signal arriving while the record is being written would otherwise re-enter this handler - and a guard whose
# correctness depends on one shell's trap re-entry rules is not a guard (dash and busybox ash do not have to agree, and the image is ash). With the
# signal ignored, the one trap that records and cleans always finishes; the `stop_grace_period` on the backup service is what bounds it, and it is
# sized for the record - one INSERT and one status file - not for the work, which is what the kill is for.
#
# SIGKILL cannot be caught by anything: a run killed that way is the row the next run's gap makes visible.
on_signal() {
  trap '' TERM INT
  FAIL_REASON="stopped-by-signal"
  state_set reason stopped-by-signal
  if [ -n "${RUN_PID:-}" ]; then kill -TERM "$RUN_PID" 2>/dev/null || true; fi
  exit "$1"
}
trap 'on_signal 143' TERM
trap 'on_signal 130' INT

fail_files() {
  REASON="$1"
  LIST="$2"
  # #211: how many of these are leftovers from the plaintext mirror an older version wrote. A plaintext path that also exists as
  # `<path>.age` was left by the old `rclone copy`, and the remedy is to delete it; a plaintext path with no `.age` sibling is a document
  # this build did not write and the operator has to look at. Both fail the run - the scan is unchanged - but the alert says which one it is,
  # because an operator's instinct at a failing upgrade is to disable the check rather than clear the target.
  LEGACY="${3:-0}"
  # T071-02: the same reason and the same paths reach the record. Without this the alert named `files-unencrypted` while the screen showed
  # `unexpected-exit`, which is exactly the disagreement this record exists to prevent.
  FAIL_REASON="$1"
  state_set reason "$1"
  COUNT="$(printf '%s\n' "$LIST" | awk 'NF' | wc -l | tr -d ' ')"
  NAMES="$(printf '%s\n' "$LIST" | awk 'NF' | head -10 | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | awk '{printf "%s\"%s\"", (NR > 1 ? "," : ""), $0}')"
  FAIL_DETAIL="$(printf '%s\n' "$LIST" | awk 'NF' | head -5 | tr '\n' ' ')"
  state_set detail "$FAIL_DETAIL"
  MORE=""
  [ "$COUNT" -gt 10 ] && MORE=",\"more\":$((COUNT - 10))"
  # Always stated, including zero: "none of these is a mirror leftover" is the answer that tells an operator to look rather than delete.
  LEGACY_FIELD=",\"legacy_mirror\":${LEGACY:-0}"
  REMEDY=""
  # Every plaintext file has an encrypted twin: this target is an upgraded installation, not a leak, and the one line that clears it is worth
  # more than any explanation. A mixed target gets the count and no remedy, because part of it needs a person.
  if [ "$LEGACY" = "$COUNT" ] && [ "$COUNT" -gt 0 ] 2>/dev/null; then
    REMEDY=",\"remedy\":\"rclone delete --exclude=*.age \$BACKUP_REMOTE/files/\""
  fi
  printf '%s\n' "{\"event\":\"backup_failed\",\"ts\":\"$TS\",\"reason\":\"$REASON\",\"count\":$COUNT,\"files\":[$NAMES]$MORE$LEGACY_FIELD$REMEDY}" >&2
  exit 1
}

# T071-01: before anything is dumped, the target has to be somewhere other than the data it protects. A detached disk leaves a mount
# point on the primary disk, rclone writes into it and exits 0, and the run would report success with the only copy on the disk the backup
# exists to survive. Refused here, before the database is touched, so the run fails instead of lying.
# T071-02: the connection string is derived before the target guard runs. The guard's refusal is the case a clinic most needs to see on the screen -
# a detached disk is exactly what it exists for - and the record needs a connection to write the row. `libpq_url` only parses a string; it does not
# connect.
libpq_url() {
  node -e 'const u = new URL(process.argv[1].replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (all, name) => process.env[name] ?? all)); for (const k of ["schema", "connection_limit", "pool_timeout", "pgbouncer", "statement_cache_size", "socket_timeout"]) u.searchParams.delete(k); process.stdout.write(u.href);' "$1"
}
DUMP_URL="$(libpq_url "$DATABASE_BYPASS_URL")" || fail "database-url"

# The rule for every psql line in this directory, because it is silent when broken: THE CONNECTION STRING IS THE LAST ARGUMENT. Options come before it
# and the database name comes last; on a build of psql whose getopt does not permute - the Windows one - anything after the database name is a trailing
# argument, ignored with a warning. A dropped `-c` means psql reads its SQL from stdin (closed here, so nothing runs and the exit status is 0, which is
# how the run record silently never inserted); a dropped `-o` means the output goes to stdout and the manifest file is never written.

# A psql answer as a value, with the carriage return Windows puts on it removed. psql writes its output in text mode there, so
# `$(psql ... -tA -c ...)` captures `t\r` and `[ "$x" = "t" ]` is false for an answer that is correct - which is how a database that was fine read as
# `rls-bypass-missing` on the first run of this script on a native installation. Linux never sees a `\r`; stripping one costs nothing.
# The answer, its stderr and psql's own status. A pipeline would return `tr`'s status instead, so a psql that failed outright looked like a psql that
# answered nothing: that is how a query that never ran was reported as `rls-bypass-missing` with "the tool gave no message", on a machine where the
# answer would have been a password prompt on stderr. `-w` as well as the caller's flags, because a value this script captures must never be a prompt.
PSQL_VALUE=""
PSQL_ERROR=""
# The connection string is the FIRST argument here and the LAST one on psql's command line, because that is where psql wants it: options come first and
# the database name comes last, and anything after the database name is a trailing argument psql ignores. Prepending `-w` to a call that already had the
# URL first therefore produced `psql -w <url> -X -A -t -v ON_ERROR_STOP=1 -c <sql>`, which dropped `-A`, `-t` and `-c` with a warning, read the SQL from
# a stdin that is now closed by design, and returned nothing - the empty answer that cost a run to read.
psql_value() {
  local url="$1" err status
  shift
  err="$(mktemp)"
  PSQL_VALUE="$("$PSQL" -w "$@" "$url" 2>"$err")"
  status=$?
  PSQL_ERROR="$(tr -d '\r' < "$err")"
  rm -f "$err"
  PSQL_VALUE="$(printf '%s' "$PSQL_VALUE" | tr -d '\r')"
  return "$status"
}

# #222: the run from here on is ONE background job, waited on in the foreground - the only shape in which a trapped signal is handled at every phase.
# The comment on `on_signal` says why; the short version is that a shell running a command holds a trapped signal until that command finishes, and
# this script has several slow ones (`pg_restore --list`, `age`, one `rclone` per document). Backgrounding each of them separately is the same fix
# applied N times and one forgotten `&` away from the same bug, so the body is backgrounded once and the shell that owns the trap owns nothing else.
# The body stays unindented on purpose: the wrapper is the change, and indenting 150 lines would bury it.
# The connection string is derived above rather than inside, because the record needs it and `libpq_url` only parses a string - it does not connect.
{
TARGET_GUARD="${TARGET_GUARD:-/target-guard.sh}"
# T071-02: the guard's own sentence, not just its exit code. `fail "backup-target"` told the clinic's screen that the target was the problem and
# nothing more, so "the backup disk is not connected" and "the target is a folder on the disk the backup is meant to survive" arrived as the same
# word - one needs someone to fetch a disk, the other needs the destination changed. The guard already says which; this carries that sentence into
# the run's `detail`, which the screen shows beside the reason, and keeps it in the log.
if ! TARGET_GUARD_OUT="$(sh "$TARGET_GUARD" "$BACKUP_REMOTE" "$LOCAL_UPLOAD_DIR" 2>&1)"; then
  printf '%s\n' "$TARGET_GUARD_OUT" >&2
  TARGET_GUARD_SAID="$(printf '%s' "$TARGET_GUARD_OUT" | sed -n 's/.*"reason":"\([^"]*\)".*/\1/p' | head -1)"
  fail_with_detail "backup-target" "${TARGET_GUARD_SAID:-$TARGET_GUARD_OUT}"
fi
# The accepted-same-device and remote notes are worth keeping in the log on a run that continues. Written as an `if` rather than `[ -n ... ] && printf`:
# under `set -e` a guard that succeeded while printing nothing would make that AND-list return 1 and end the run here - a failed backup with no reason
# recorded, which is the failure this change exists to end.
if [ -n "${TARGET_GUARD_OUT:-}" ]; then printf '%s\n' "$TARGET_GUARD_OUT" >&2; fi

# T092: what this run covers, decided once here from the same facts the mirror below acts on - so the manifest, the run row, the heartbeat and the
# service's state cannot disagree about it. It is recorded rather than derived later: a document count cannot tell a clinic with no documents from a
# backup that excluded them, and `unknown` is the honest answer when the documents directory a local installation should have is not there.
case "$STORAGE_DRIVER" in
  local)
    if [ -d "$LOCAL_UPLOAD_DIR" ]; then SCOPE=database_and_documents; else SCOPE=unknown; fi
    ;;
  *)
    # Documents live in an object store this script does not mirror, so this recovery point is the database. Said plainly, because a restore of it
    # brings back a clinic whose document links point at storage that is still somebody else's to keep.
    SCOPE=database_only
    ;;
esac
state_set scope "$SCOPE"
state_set attempt_id "${RECOVERY_ATTEMPT_ID:-}"
export RECOVERY_SCOPE="$SCOPE"
# Said here and not at the end, so a run that fails after this line has said it too: the service reads the scope from this output (#887).
echo "{\"event\":\"backup_scope\",\"ts\":\"$TS\",\"scope\":\"$SCOPE\",\"attempt_id\":\"${RECOVERY_ATTEMPT_ID:-}\"}"

# 043: libpq (pg_dump, psql) refuses Prisma's `?schema=public` ("invalid URI query parameter") — and
# deploy/env.production.example writes it into every database URL, so every backup failed on a real server. Prisma-only
# parameters are dropped and `${DB_*}` references filled from the environment, as config/expand-env.ts does for the API.
# D3 P1: with --enable-row-security a role that does NOT bypass the tenant policies dumps only the rows the policies show it - here none (no organisation
# is set) - and the manifest below, counted in the same snapshot by the same role, would agree with that empty dump: a green, useless backup.
# So before anything is dumped the role must really bypass: a superuser or BYPASSRLS, or a member of clinic_rls_bypass while every table under
# row-level security carries its rls_bypass policy. Otherwise the run fails loudly (no upload, no heartbeat).
# -w on every psql and pg_dump in this file: a service has no terminal, so a password prompt does not fail, it waits. The 45-minute timeout on
# windows-latest ended with this run's last output being the target guard's line, and `echo "backup: starting"` comes *after* the check below - so the
# check below is where it stopped, and a prompt nobody could answer is the shape that stops there without printing anything on stdout.
echo "backup: target ok; checking the role may read every table"
# The answer is a sentence, not a boolean: `ok-superuser`, `ok-bypassrls`, `ok-group`, or the clause that failed with the tables that made it fail. A
# `false` was three different problems in one word, and the run that produced it cost an hour of guessing which.
BYPASS_SQL="SELECT CASE
    WHEN r.rolsuper THEN 'ok-superuser'
    WHEN r.rolbypassrls THEN 'ok-bypassrls'
    WHEN NOT EXISTS (SELECT 1 FROM pg_roles g WHERE g.rolname = 'clinic_rls_bypass') THEN 'missing-group-role'
    WHEN NOT pg_has_role(current_user, 'clinic_rls_bypass', 'MEMBER') THEN 'missing-membership:' || current_user
    WHEN EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relrowsecurity AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname AND p.policyname = 'rls_bypass')) THEN 'missing-policy:' || (SELECT string_agg(c.relname, ',' ORDER BY c.relname) FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relrowsecurity AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname AND p.policyname = 'rls_bypass'))
    ELSE 'ok-group'
  END
  FROM pg_roles r WHERE r.rolname = current_user"
# What the connection string can authenticate as, never the secret itself. `no password supplied` and `password authentication failed` are different
# jobs - one is the .env, the other is the role - and after a run that said only "the tool gave no message" this is the line that decides which.
DUMP_USERINFO="${DUMP_URL#*://}"
DUMP_USERINFO="${DUMP_USERINFO%%@*}"
DUMP_ROLE="${DUMP_USERINFO%%:*}"
case "$DUMP_USERINFO" in
  *:?*) DUMP_PASSWORD_IN_URL=yes ;;
  *) DUMP_PASSWORD_IN_URL=no ;;
esac
echo "backup: dump role $DUMP_ROLE, password in the connection string: $DUMP_PASSWORD_IN_URL"
# #206: a check that cannot examine its subject must say so and name the missing input, instead of reporting a verdict about the subject. Before
# this, every way the bypass query could fail - no psql on PATH, a psql that cannot execute, no server, bad credentials, the query itself erroring
# - came out as `rls-bypass-check`, which reads as a statement about the dump role, its grants and the policies. The operator then goes and checks
# the role, none of which is the problem, and learns the check cannot be trusted.
#
# There are exactly two answers here, and they are not both verdicts about the role. psql exits 0 only when the query ran and returned: a role
# that really does not bypass still answers with a row and exits 0, so "wrong role" can never reach the non-zero path. Anything non-zero is the
# check failing to examine anything - its own status (1 a fatal error of psql's own, 2 a connection that went bad, 3 a script error under
# ON_ERROR_STOP) and its message are named in the detail. `rls-bypass-check` had no state that belonged to it and is gone; the verdict about the
# role is `rls-bypass-missing` below, where the answer was read and was not `ok-*`.
# A refusal that names the path it looked for. "not on PATH" was the sentence a clinic's recovery service reported for a `psql` that was on PATH and in a
# directory its account could not traverse - the operator then reads the environment instead of the grant, and the backups stay absent. When the caller
# named a path, that path is what the message names.
if ! command -v "$PSQL" >/dev/null 2>&1; then
  fail_with_detail "rls-bypass-not-examined" "the database client could not be run: $PSQL${CLINIC_PSQL:+ (the path the service was given)} - it is not executable by the account this backup runs as; no dump, upload or heartbeat was started"
fi
BYPASS_RC=0
psql_value "$DUMP_URL" -X -A -t -v ON_ERROR_STOP=1 -c "$BYPASS_SQL" || BYPASS_RC=$?
if [ "$BYPASS_RC" != "0" ]; then
  fail_with_detail "rls-bypass-not-examined" "psql exited $BYPASS_RC, so the dump role's bypass was not examined (role=$DUMP_ROLE password-in-url=$DUMP_PASSWORD_IN_URL): $PSQL_ERROR"
fi
BYPASS_OK="$PSQL_VALUE"
case "$BYPASS_OK" in
  ok-*) : ;;
  # Both halves in the detail: the verdict the database gave, and what psql said on the way. An empty verdict with psql's message beside it is a
  # diagnosis; an empty verdict alone is the sentence that cost a run.
  *) fail_with_detail "rls-bypass-missing" "${BYPASS_OK:-the query returned nothing}${PSQL_ERROR:+ | psql: $PSQL_ERROR}" ;;
esac
echo "backup: the role may read every table"

echo "backup: starting $TS"

# 043 (audit 2026-10-25 BKP-04): the dump and the manifest read ONE snapshot. A psql session opens a repeatable-read
# **The queue's schema is in the dump, and this role is granted it for exactly that reason.** #279 part 2 gave the queue its own role and made the installer
# create the schema's objects as the owner, so `clinic_bypass` holds nothing on them by default and pg_dump stopped at `pgboss.version` with `42501
# permission denied` - no backup at all (CI, first run of that change). `db-roles` now grants this role `SELECT` on that schema and on what the owner creates
# there later. The alternative, `--exclude-schema=pgboss`, was rejected on purpose: an excluded schema does not look like a gap in the dump, it looks like a
# complete backup, and `pgboss` holds schedules, retries and the dead-letter set - a restore that silently started with an empty queue would drop work the
# clinic was relying on. Read-only, and it does not widen `app_queue` or give this container the owner's credentials (SEC-08).
#
# transaction and exports its snapshot; pg_dump (run from that session with `\!`, so the transaction stays open)
# imports it with --snapshot; the counts then run in the same transaction. Counting in a later session (as before)
# let a single write between the two fail verify-restore on any working clinic. `\!` never stops psql, so pg_dump
# leaves a marker file only when it succeeded.
export DUMP_URL WORK
# The dump runs from a script rather than from a `\!` line, because `\!` is executed by the C runtime's `system()`: on Windows that is `cmd.exe`, which
# has no `touch`, does not expand `$WORK`, and mangles the quoting of anything clever. A one-word command with no metacharacters is the only shape that
# means the same thing to `cmd.exe` and to `sh`. The script is written here, single-quoted, so `$WORK` and `$DUMP_URL` reach it as exported variables.
cat > "$WORK/dump.sh" <<'DUMP'
set -eu
echo "backup: pg_dump starting"
DEST="$WORK/backup.dump"
# `pg_dump.exe` is a native binary: a POSIX path from Git Bash is not a path it can open for `-f`, and MSYS's automatic conversion is not something to
# depend on for an argument this important. `cygpath` exists on Windows and not on Linux, which is exactly the test.
if command -v cygpath >/dev/null 2>&1; then DEST="$(cygpath -w "$WORK/backup.dump")"; fi
if "$PG_DUMP" -w -Fc --enable-row-security --snapshot="$BACKUP_SNAPSHOT" --dbname="$DUMP_URL" -f "$DEST" 2>"$WORK/pg_dump.err"; then
  echo ok > "$WORK/dump.ok"
  echo "backup: pg_dump finished"
else
  echo "backup: pg_dump failed"
fi
DUMP
# The manifest `verify-restore` checks a restore against: one row count per base table (via a per-table dynamic
# query — exact, not the planner's reltuples estimate) and the migrations Prisma has recorded as applied.
# T036-01: this half is the database's; `manifest.mjs` adds the documents, the configuration, the version and the key
# references, and writes the one manifest the restore verifies against.
# #222: the dump does not background itself any more - the whole body is the background job, and its `wait` is the one in the foreground. A second
# background/wait pair here would be the same mechanism nested inside itself.
echo "backup: opening the snapshot"
# The SQL goes to a file rather than on stdin, for one reason: the `\!` line has to carry the dump script's path as a literal. `\!` passes the rest of the
# line to `system()` verbatim, and the shell behind that is `sh` on Linux and `cmd.exe` on Windows - one expands `$WORK`, the other does not, so a variable
# in that line is two different commands on the two platforms. `bash "<path>"` takes the script as an argument, which also means the file needs no execute
# bit: `bash -c <path>` would have executed it, and a 644 script gives `Permission denied`.
{
  cat <<'SQL'

BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY;
SELECT pg_export_snapshot() AS snapshot \gset
\setenv BACKUP_SNAPSHOT :snapshot
SQL
  printf '\\! bash "%s"\n' "$WORK/dump.sh"
  cat <<'SQL'
SELECT json_build_object(
  'tables', (
    SELECT coalesce(json_object_agg(t.table_name, t.cnt), '{}'::json)
    FROM (
      SELECT table_name,
             (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM %I', table_name), false, true, '')))[1]::text::bigint AS cnt
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations'
    ) t
  ),
  'migrations', (
    SELECT coalesce(json_agg(migration_name ORDER BY migration_name), '[]'::json)
    FROM _prisma_migrations
    WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
  ),
  -- T036-01: the work that was still owed to the outside world at the moment of the snapshot. A restore that loses this
  -- cannot tell what it still has to send, and a restore that duplicates it sends twice.
  -- The names below are the tables the migrations create, not the Prisma models: `messages`, because
  -- `20261008100000_communication` creates `messages`, while the model is `Message`. Writing the model name here made
  -- every real backup fail at this step with `relation "Message" does not exist`, and no unit test could see it -
  -- `server/tests/architecture/backup-manifest.test.ts` now reads this SQL and requires every table it names to exist.
  'pending_external_operations', json_build_object(
    'messages_queued', (SELECT count(*) FROM messages WHERE status = 'queued'),
    'accounting_source_events_pending', (SELECT count(*) FROM accounting_source_events WHERE status = 'pending')
  )
) AS manifest;
COMMIT;
SQL
} > "$WORK/snapshot.sql"
"$PSQL" -X -q -A -t -w -v ON_ERROR_STOP=1 -o "$WORK/db-manifest.json" -f "$WORK/snapshot.sql" "$DUMP_URL" || fail "manifest"

# The tool's own last line, not the word `pg_dump`: this is the second failure in a row whose interesting sentence belonged to a tool and never reached the
# record.
[ -f "$WORK/dump.ok" ] || fail_with_detail "pg_dump" "$(tail -1 "$WORK/pg_dump.err" 2>/dev/null || true)"
echo "backup: dump and manifest written"

# D2 (audit C7-31): a dump that pg_restore cannot even list is not a backup - found now, not on the day it is needed.
# One listing, written down: the integrity check reads it, and so does the schema check below. Piping `pg_restore` into `grep -q` instead would let grep exit
# early and hand `pg_restore` a SIGPIPE, which under `pipefail` fails the step that was only asking a question.
"$PG_RESTORE" -w --list "$WORK/backup.dump" > "$WORK/dump.list" || fail "dump-integrity"
# **The queue's schema has to be in there.** The integrity check only says the archive reads; it says nothing about what is missing from it, and a missing
# schema is invisible to a restore. The next person to hit a permission error on this dump will otherwise reach for `--exclude-schema`, which is how a backup
# quietly stops being one - so the check that makes that loud lives here, in every backup, not only in the rehearsal.
grep -qE '^[0-9]+; [0-9]+ [0-9]+ SCHEMA - pgboss ' "$WORK/dump.list" || fail "queue-schema-missing"

# T036-01: documents with hashes, configuration and key references beside the database counts. A manifest that cannot be
# built is not a recovery point, so the run fails here rather than uploading a database half that looks complete.
# 079 (WP-06): `/manifest.mjs` is where the file sits inside the backup image. The native installation runs this script from a versioned directory
# on the clinic's own machine, where there is no `/manifest.mjs` and `/` is not the image's root, so the path is named rather than assumed - the same
# way `TARGET_GUARD` above is. The default is the image's, so the container and the rehearsal run exactly what they ran before.
MANIFEST_JS="${MANIFEST_JS:-/manifest.mjs}"
# T092 (#600): the summary `manifest.mjs` prints is kept as a sidecar beside the archive - the attempt id, the scope and the counts, and nothing that
# needs the key. The product shows a person what a backup covered before they trade their clinic for it, and the manifest itself is encrypted to the
# offline key, so without this the screen could only say "unknown" until the key was in the machine. It carries no patient data: a count, a byte total
# and a version. A sidecar that cannot be written never fails a backup that worked - the artifact is still restorable, it just cannot describe itself.
# T031-04 (079 WP-04): the installation's identity travels with the recovery point. The id above names the queue namespace; this names the
# installation a licence and a registration are bound to, and it is read from the database because that is where the mint put it - the `.env` does
# not carry it. An installation that has not minted has no row, and an empty answer is recorded as absent rather than as an error: a clinic that
# never minted still needs its backups. A psql that fails is also not fatal here, for the same reason - the manifest says `null` and `verify-restore`
# reports that it cannot tell.
INSTALLATION_IDENTIFIER=""
if psql_value "$DUMP_URL" -X -A -t -v ON_ERROR_STOP=1 -c "SELECT identifier FROM installation_identities WHERE id = 'installation'" >/dev/null 2>&1; then
  INSTALLATION_IDENTIFIER="$PSQL_VALUE"
fi

MANIFEST_SUMMARY="$(GIT_SHA="${GIT_SHA:-}" APP_VERSION="${APP_VERSION:-}" INSTALLATION_IDENTIFIER="$INSTALLATION_IDENTIFIER" node "$MANIFEST_JS" "$WORK/db-manifest.json" "$LOCAL_UPLOAD_DIR" "$WORK/manifest.json")" || fail "manifest-extended"
printf '%s\n' "$MANIFEST_SUMMARY" > "$WORK/index.json"

if ! age -r "$BACKUP_AGE_RECIPIENT" -o "$WORK/backup.dump.age" "$WORK/backup.dump" 2>"$WORK/dump-age.err"; then
  fail_with_detail "encrypt-dump" "$(head -1 "$WORK/dump-age.err")"
fi
age -r "$BACKUP_AGE_RECIPIENT" -o "$WORK/manifest.json.age" "$WORK/manifest.json" || fail "encrypt-manifest"

rclone copyto "$WORK/backup.dump.age" "$BACKUP_REMOTE/hourly/$TS.dump.age" || fail "upload-dump-hourly"
rclone copyto "$WORK/manifest.json.age" "$BACKUP_REMOTE/hourly/$TS.manifest.json.age" || fail "upload-manifest-hourly"
rclone copyto "$WORK/index.json" "$BACKUP_REMOTE/hourly/$TS.index.json" || echo "{\"event\":\"backup_index_warning\",\"ts\":\"$TS\",\"target\":\"hourly\"}" >&2

# T071-02: retention now follows the write it is about — this run's own hourly copy, made above — instead of the last upload of the run. It
# used to sit at the end of the script, behind the documents mirror and the daily copy, so a full target or one unencryptable document stopped
# the pruning too and the disk that was already full stayed full. It runs here, after `hourly/$TS` exists, and still deletes only what is past
# the window. `daily/` does not exist until the first 02:00 UTC run — rclone's "directory not found" there is not a backup failure; a real
# retention problem is logged, never silenced.
# #960: what this disk keeps is a count and a cap, not an age. `rclone delete --min-age` was a rule about time when the thing a clinic is short of is a
# disk, and it could not say what it removed or why. The decision is the same code the native service runs (`retainOnTarget`), reached here through the
# compiled CLI that ships in this image: one implementation, two schedulers. Its own line goes into this run's log, and it reports rather than fails the
# backup - a prune that could not run is a full disk, not a lost backup.
if [ -f /app/dist/cli/recovery-prune.js ]; then
  node /app/dist/cli/recovery-prune.js --target "$BACKUP_REMOTE" --settings "${RECOVERY_SETTINGS_FILE:-}" \
    || echo "{\"event\":\"backup_retention_warning\",\"ts\":\"$TS\",\"target\":\"$BACKUP_REMOTE\"}" >&2
else
  echo "{\"event\":\"backup_retention_skipped\",\"ts\":\"$TS\",\"detail\":\"no recovery-prune.js in this image\"}" >&2
fi


# D2 (audit C7-31): the daily copy is made by `--daily` (the 02:00 entry) - and when no copy of the UTC day exists yet, by the next run that
# works, so one failure no longer leaves a day without a daily backup. D3 P7: no test of the clock hour any more.
TODAY="$(date -u +%Y%m%d)"
if [ "$DAILY" = "true" ] || ! rclone lsf "$BACKUP_REMOTE/daily/" 2>/dev/null | grep -q "^$TODAY"; then
  rclone copyto "$WORK/backup.dump.age" "$BACKUP_REMOTE/daily/$TS.dump.age" || fail "upload-dump-daily"
  rclone copyto "$WORK/manifest.json.age" "$BACKUP_REMOTE/daily/$TS.manifest.json.age" || fail "upload-manifest-daily"
  rclone copyto "$WORK/index.json" "$BACKUP_REMOTE/daily/$TS.index.json" || echo "{\"event\":\"backup_index_warning\",\"ts\":\"$TS\",\"target\":\"daily\"}" >&2
fi

# FR-025 + T071-01: documents on local disk are mirrored too (copy only — the source stays, nothing here deletes a local file), and every
# one of them is encrypted before it leaves this container. `rclone copy` of the uploads directory used to put patient scans and photos on
# the clinic's own disk in the clear, beside an encrypted dump: that is worse than either alone, because it looks protected.
#
# One file at a time, through a single scratch file: the plaintext is never staged as a tree next to the ciphertext, and the target never
# holds an unencrypted copy even for a moment. The scan below is the assertion - a target with anything but `.age` files fails the run.
if [ "$STORAGE_DRIVER" = "local" ] && [ -d "$LOCAL_UPLOAD_DIR" ]; then
  # T071-01 review: a document that is a symlink is a document whose bytes live somewhere else. Following it would put a file from outside
  # UPLOAD_DIR into the backup under a name that claims it came from a document; skipping it would leave a document out of a run that then
  # reports success, and T040-01 measures "zero missing files". Neither is silent: the run refuses and names them.
  SYMLINKS="$(find "$LOCAL_UPLOAD_DIR" -type l 2>/dev/null | LC_ALL=C sort || true)"
  [ -z "$SYMLINKS" ] || fail_files "files-symlink" "$SYMLINKS"

  # Sorted, so the same target produces the same alert in the same order: an unsorted `find` is readdir order, and which file an alert names
  # first then depends on the filesystem rather than on the data. But NOT as a pipeline: this is `#!/bin/sh` with `set -eu` and no pipefail, so
  # `find | sort` would report sort's status, and a find that cannot read a subdirectory would quietly shorten the list - fewer documents
  # encrypted, "N documents encrypted", heartbeat pinged, a green backup that omitted patient documents. The listing is written first, where a
  # failing find still fails the run, and sorted in place afterwards with a fixed collation so the order is byte-stable across hosts.
  find "$LOCAL_UPLOAD_DIR" -type f > "$WORK/documents.list" || fail_files "documents-unlistable" "$(cat "$WORK/documents.list" 2>/dev/null)"
  LC_ALL=C sort -o "$WORK/documents.list" "$WORK/documents.list"
  DOCUMENTS=0
  while IFS= read -r SRC; do
    REL="${SRC#"$LOCAL_UPLOAD_DIR"/}"
    age -r "$BACKUP_AGE_RECIPIENT" -o "$WORK/document.age" "$SRC" || fail "encrypt-document"
    # T071-01 review: the file is about to be called `.age` on a target where nothing else looks inside it, so its contents are checked here.
    # A source document already named `something.age` was mirrored by the pre-T071-01 code as `files/something.age`, which reads as
    # ciphertext to the scan below and fails only on the day of a restore — the worst possible day to find out.
    head -c 19 "$WORK/document.age" | grep -q '^age-encryption\.org' || fail_files "encrypt-document-not-age" "$REL"
    # T092: the failure carries the document and rclone's own words. `fail` said only `upload-document`, and a run that dies on a document while the dump
    # above it uploaded fine cannot be acted on from that alone: the reader cannot tell a document the account cannot read from a target it cannot write,
    # and the CI leg spent a round trip on exactly that ambiguity.
    if ! rclone copyto "$WORK/document.age" "$BACKUP_REMOTE/files/$REL.age" 2>"$WORK/rclone.err"; then
      # A silent tool is what an ACL or permission failure looks like, so the path has to stand on its own: with no message the detail would reach the
      # record as a name and a colon, which reads as a truncation and leaves the reader no closer to the cause than the reason code alone. The path is
      # the fact; `upload-document` already says what failed.
      DOCUMENT_ERROR="$(grep -vi 'notice' "$WORK/rclone.err" 2>/dev/null | head -1 || true)"
      if [ -n "$DOCUMENT_ERROR" ]; then
        fail_with_detail "upload-document" "$REL: $DOCUMENT_ERROR"
      else
        fail_with_detail "upload-document" "$REL"
      fi
    fi
    DOCUMENTS=$((DOCUMENTS + 1))
    # #222: written per document, so a run stopped halfway through the mirror records the documents it actually mirrored rather than none of them.
    state_set documents "$DOCUMENTS"
  done < "$WORK/documents.list"
  rm -f "$WORK/document.age"
  echo "backup: $DOCUMENTS documents encrypted to $BACKUP_REMOTE/files/"

  # T071-01, the check rather than the intent: nothing in the documents target may be unencrypted. A future edit that copies a directory
  # again, or a file left there by an older run, fails here instead of being discovered on the day a clinic needs the disk. The scan can only
  # read names — which is why the scratch file's own bytes are checked above, before it is uploaded.
  # The listing is checked before it is believed: a scan that cannot read the target must not pass as a clean one (#206 — the same shape
  # check-key.sh had to lose four times). An unreadable documents target fails the run.
  # The documents layout exists even when there are no documents. A fresh installation's uploads directory is empty, so the mirror loop copies nothing
  # and `files/` was never created - and the scan below then listed a directory that did not exist and failed the run. A new clinic's first backup failed,
  # and every one after it, because nothing ever created the directory. Tolerating "not found" here instead would hide a target that has genuinely gone
  # away, which is the failure this scan exists to catch.
  rclone mkdir "$BACKUP_REMOTE/files/" 2>"$WORK/rclone.err" ||
    fail_with_detail "files-uncreatable" "$(grep -vi 'notice' "$WORK/rclone.err" 2>/dev/null | head -1 || true)"
  if FILES_LISTING="$(rclone lsf -R --files-only "$BACKUP_REMOTE/files/" 2>"$WORK/rclone.err")"; then
    PLAINTEXT="$(printf '%s\n' "$FILES_LISTING" | grep -v '\.age$' | grep -v '^$' || true)"
    # #211: of those, the ones an older version's plaintext mirror left behind - each has its encrypted twin in the same target.
    LEGACY=0
    if [ -n "$PLAINTEXT" ]; then
      LEGACY="$(printf '%s\n' "$PLAINTEXT" | while IFS= read -r LEGACY_PATH; do
        printf '%s\n' "$FILES_LISTING" | grep -qxF "$LEGACY_PATH.age" && printf 'x\n'
      done | wc -l | tr -d ' ')"
    fi
  else
    fail_with_detail "files-unlistable" "$(grep -vi 'notice' "$WORK/rclone.err" 2>/dev/null | grep -i 'error\|denied\|failed\|not found' | head -1 || true)"
  fi
  [ -z "$PLAINTEXT" ] || fail_files "files-unencrypted" "$PLAINTEXT" "$LEGACY"
fi

if [ -n "${BACKUP_HEARTBEAT_URL:-}" ]; then
  curl -fsS -o /dev/null "$BACKUP_HEARTBEAT_URL" || echo "{\"event\":\"backup_heartbeat_failed\",\"ts\":\"$TS\"}" >&2
fi

echo "backup: ok $TS (hourly/$TS.dump.age)"
} &
RUN_PID=$!
# The one foreground command in this shell, and the reason the handler can fire at any phase. `set -e` turns a failed body into this shell's exit
# status, which is the status the EXIT trap records.
wait "$RUN_PID"
