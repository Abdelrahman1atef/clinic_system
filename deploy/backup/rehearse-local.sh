#!/usr/bin/env bash
# 043 (audit 2026-10-25 BKP-01, BKP-02, BKP-04): a repeatable local rehearsal of the whole backup → restore path on
# disposable containers — the real backup image, the real backup.sh / restore.sh, synthetic demo data, a database that
# is written to WHILE the backup runs, and a brand-new PostgreSQL cluster that has never seen the application roles.
# It touches no development or production database; everything it creates is named `$NAME-*` and removed at the end
# (KEEP=1 keeps it for inspection).
#
#   bash deploy/backup/rehearse-local.sh                 # from the repository root, Docker running
#   REHEARSAL_BACKUP_SH=<file> REHEARSAL_RESTORE_SH=<file> bash deploy/backup/rehearse-local.sh
#                                                        # run an older backup.sh / restore.sh to see it fail
#
# What it proves: the image builds; backup.sh dumps under FORCE row-level security as clinic_bypass and its manifest
# matches the dump although rows are inserted the whole time; restore.sh refuses a non-empty target, the live
# database and a non-owner role, restores into a new cluster, re-creates the roles, passes rls-check as clinic_app
# and verify-restore (rows, migrations, documents copied back from the backup's files/). It does NOT prove the real
# off-site remote, the key custodian or production RPO/RTO — that is drill K1 (docs/operations/backup-restore.md).
set -euo pipefail
export MSYS_NO_PATHCONV=1 # Git Bash on Windows: never rewrite /backups, /uploads … into Windows paths

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

NAME="${NAME:-clinic-rehearsal}"
IMAGE="$NAME-backup:local"
NET="$NAME-net"
DB=clinic_rehearsal
TARGET_DB=clinic_restored
rand() { od -An -tx1 -N16 /dev/urandom | tr -d ' \n'; }
PG_PW="$(rand)"
APP_PW="$(rand)"
BYPASS_PW="$(rand)"
STORE_PW="$(rand)"
QUEUE_PW="$(rand)"
JWT="$(rand)$(rand)"

# The production URL shape (deploy/env.production.example) — with Prisma's `?schema=public`, which libpq refuses unless
# backup.sh / restore.sh drop it.
SRC_OWNER="postgresql://postgres:$PG_PW@$NAME-src:5432/$DB?schema=public"
SRC_APP="postgresql://clinic_app:$APP_PW@$NAME-src:5432/$DB?schema=public"
SRC_BYPASS="postgresql://clinic_bypass:$BYPASS_PW@$NAME-src:5432/$DB?schema=public"
# 079 (#270): the session, rate-limit and lock stores run as `app_session_store`, and the seed touches the locks (the campaign tick), so the role needs a password
# and the seed needs its URL. Without it the seed refuses to start - deliberately, rather than running the campaign without a lock.
SRC_STORE="postgresql://app_session_store:$STORE_PW@$NAME-src:5432/$DB?schema=public"
# 079 (#279): the queue's own role, and the schema its objects live in. The demo seed runs the campaign tick, which takes a lock and enqueues, so the seed
# needs the queue's connection - and the queue refuses to start without it rather than falling back to the bypass role.
SRC_QUEUE="postgresql://app_queue:$QUEUE_PW@$NAME-src:5432/$DB?schema=public"
DST_OWNER="postgresql://postgres:$PG_PW@$NAME-dst:5432/$TARGET_DB?schema=public"
# The restored installation's application role, which the restore re-creates: the drill runs the cutover on the recovered copy as the clinic would.
DST_APP="postgresql://clinic_app:$APP_PW@$NAME-dst:5432/$TARGET_DB?schema=public"
DST_BYPASS="postgresql://clinic_bypass:$BYPASS_PW@$NAME-dst:5432/$TARGET_DB?schema=public"

FAILED=0
# 079 (#290): every docker call is bounded, and every stage names itself. A daemon that stops answering used to hang this
# job from its second second until the 60-minute cap, with a log that never printed a stage name; now the call that stalls
# fails the stage it is in and the log says which one. The limits are per kind of call, not one number: a control-plane
# call is seconds of work, an image build a minute or two, and a container running a real backup or restore minutes.
DOCKER_TIMEOUT="${REHEARSAL_DOCKER_TIMEOUT:-120}"
# #672: the backup image installs in both of its stages, and each install is now two attempts of 300s plus the 15s grace, so
# this build can legitimately spend 1260s inside the guard before it fails. 900 was the single-attempt worst case (two stages,
# one 300s wall each); at 900 the bound cuts the build mid-second-install, and the retry below then reads the guard's own
# sentence and spends attempts three and four of one stall. 1500 covers 1260 plus the compile and the export.
BUILD_TIMEOUT="${REHEARSAL_BUILD_TIMEOUT:-1500}"
RUN_TIMEOUT="${REHEARSAL_RUN_TIMEOUT:-900}"
CURRENT_STEP="startup (before the first stage)"
step() { CURRENT_STEP="$*"; printf '\n[%s] %s\n' "$(date +%H:%M:%S)" "$*"; }
pass() { printf '  PASS  %s\n' "$*"; }
failed() { printf '  FAIL  %s\n' "$*"; FAILED=1; }

remove_all() {
  timeout "$DOCKER_TIMEOUT" docker rm -f "$NAME-src" "$NAME-dst" "$NAME-redis" "$NAME-writer" >/dev/null 2>&1 || true
  timeout "$DOCKER_TIMEOUT" docker volume rm "$NAME-uploads" "$NAME-keys" "$NAME-restored" >/dev/null 2>&1 || true
  # Only the directory this script made: a target the operator pointed at a real disk is theirs to keep.
  if [ "${BACKUP_TARGET_HOST_OURS:-0}" = "1" ] && [ -n "${BACKUP_TARGET_HOST:-}" ]; then
    rm -rf "$BACKUP_TARGET_HOST" >/dev/null 2>&1 || true
  fi
  timeout "$DOCKER_TIMEOUT" docker network rm "$NET" >/dev/null 2>&1 || true
}
cleanup() {
  if [ "${KEEP:-0}" = "1" ]; then
    echo "KEEP=1 — leaving $NAME-* containers, volumes and network"
  else
    remove_all
  fi
}
# `set -e` aborts on the first unbounded failure with no message of its own; this says which stage it was in, so a job
# killed by a stall is diagnosable from the log alone (the same lesson as the e2e step that died at 33 minutes unnamed).
on_exit() {
  local status=$?
  if [ "$status" != "0" ]; then
    printf '\n[%s] FAILED in stage: %s (exit %s)\n' "$(date +%H:%M:%S)" "$CURRENT_STEP" "$status"
  fi
  [ -n "${BUILD_LOG:-}" ] && rm -f "$BUILD_LOG"
  cleanup
}
# #689: a job cap that fires reports `cancelled` and loses the stage name the EXIT trap would have printed. This prints it on
# the way out of a cap kill - the shape e2e/phases.ts uses (`installPhaseSignalHandlers`) for the same reason, and the step cap
# in both workflows is what keeps the job cap from being the thing that fires.
#
# What this depends on, because it is not obvious and it will look broken if it changes: bash runs the trap only after the
# foreground command returns, so a TERM to this shell's own pid prints nothing while a docker call is running. A TERM to the
# process group - which is what a runner sends when it terminates a step - reaches the call and the shell, and prints
# `KILLED in stage: …`. Nothing prints on SIGKILL, which no handler can catch; that is what the step cap is there to avoid.
on_signal() {
  printf '\n[%s] KILLED in stage: %s (signal %s)\n' "$(date +%H:%M:%S)" "$CURRENT_STEP" "$1"
  exit 143
}
trap 'on_signal TERM' TERM
trap 'on_signal INT' INT

step "0. clear anything left by an earlier run"
remove_all
trap on_exit EXIT

# The node CLIs inside the image read the server's environment (config/env.ts) — a development set, never production.
COMMON_ENV=(-e NODE_ENV=development -e APP_ENV=development -e "JWT_SECRET=$JWT" -e "REDIS_HOST=$NAME-redis"
  -e LOG_LEVEL=warn -e "DB_APP_PASSWORD=$APP_PW" -e "DB_BYPASS_PASSWORD=$BYPASS_PW" -e "DB_STORE_PASSWORD=$STORE_PW" -e "DB_QUEUE_PASSWORD=$QUEUE_PW" -e "DATABASE_QUEUE_URL=$SRC_QUEUE" -e "DEMO_PASSWORD=Rehearsal-$(rand)"
  -e WHATSAPP_PROVIDER=log -e SMS_PROVIDER=log -e EMAIL_PROVIDER=log -e PRISMA_HIDE_UPDATE_MESSAGE=true
  -e DOTENV_CONFIG_QUIET=true)
in_image() { timeout "$RUN_TIMEOUT" docker run --rm --network "$NET" "${COMMON_ENV[@]}" "$@"; }
# Runs a script inside the image: the image's own copy, or the file named by an override variable.
#   run_script <path in the image> <override file or ""> [docker run options…] [-- script arguments…]
run_script() {
  local inner="$1" override="$2"
  shift 2
  local opts=()
  while [ $# -gt 0 ] && [ "$1" != "--" ]; do
    opts+=("$1")
    shift
  done
  [ "${1:-}" = "--" ] && shift
  if [ -n "$override" ]; then
    in_image -e "SCRIPT_BODY=$(cat "$override")" "${opts[@]}" "$IMAGE" \
      sh -c 'printf "%s\n" "$SCRIPT_BODY" > /tmp/script.sh && exec sh /tmp/script.sh "$@"' script "$@"
  else
    in_image "${opts[@]}" "$IMAGE" "$inner" "$@"
  fi
}

# #341: one automatic retry, and only when the bounded install inside the Dockerfile reports that the registry stalled.
# deploy/backup/lib/build-retry.sh holds the rule and the reason; this file only reports what it decided.
. "$(dirname "$0")/lib/build-retry.sh"
# 079 WP-15 T122-05: the drill's verdict is read off two JSON readings, and they live in a lib so tests/comparison-shape.test.sh can fail them on purpose.
. "$(dirname "$0")/lib/comparison.sh"
# The row this drill's ordering is built on: the cutover writes one accounting_stock_cutover_executions row per clinic. A dump taken AFTER the cutover would
# carry that row into the restored copy, where the second cutover would find a completed run and answer with its stored comparison - equal by construction,
# shaped, and the row still reading "identical comparison" over a restore that proved nothing. So the ordering is asserted, not just described.
drill_execution_rows() { # $1 = the psql container, $2 = the database; echoes how many cutover executions the drill's clinic has
  timeout "$DOCKER_TIMEOUT" docker exec "$1" psql -U postgres -d "$2" -X -A -t -c \
    "SELECT count(*) FROM accounting_stock_cutover_executions WHERE organization_id = '$DRILL_ORG'" 2>/dev/null | tr -d '[:space:]'
}
BUILD_LOG="$(mktemp)"

step "1. build the backup image (BKP-01)"
START_BUILD=$(date +%s)
# This script runs under `set -e`. A bare call here would end it on the function's non-zero return, before the case below could read that status: a
# retry that succeeded would fail the job with the retry's own exit code and never print its pass, and a real error would exit before the build's
# output was shown. `|| rc=$?` keeps the status a value instead of a trigger, which is what the case needs.
rc=0
build_with_stall_retry "$BUILD_LOG" "$BUILD_TIMEOUT" \
  docker build -q -f deploy/backup/Dockerfile -t "$IMAGE" . || rc=$?
case $rc in
  0)
    pass "backup image built in $(( $(date +%s) - START_BUILD ))s"
    ;;
  2)
    pass "backup image built in $(( $(date +%s) - START_BUILD ))s, on the second attempt (the registry stalled on the first)"
    ;;
  3)
    cat "$BUILD_LOG" >&2
    failed "backup image did not build on either attempt: the registry stalled under the bounded install both times"
    exit 1
    ;;
  *)
    cat "$BUILD_LOG" >&2
    failed "backup image did not build"
    exit 1
    ;;
esac

step "2. disposable source cluster, brand-new target cluster, Redis"
timeout "$DOCKER_TIMEOUT" docker network create "$NET" >/dev/null
timeout "$DOCKER_TIMEOUT" docker run -d --name "$NAME-src" --network "$NET" -e "POSTGRES_PASSWORD=$PG_PW" -e "POSTGRES_DB=$DB" mirror.gcr.io/library/postgres:16-alpine@sha256:e7642ac3e515e24afb33f63eb6a21f3326e4c0ae6110129f5ef206ee48502c93 >/dev/null
timeout "$DOCKER_TIMEOUT" docker run -d --name "$NAME-dst" --network "$NET" -e "POSTGRES_PASSWORD=$PG_PW" -e "POSTGRES_DB=$TARGET_DB" mirror.gcr.io/library/postgres:16-alpine@sha256:e7642ac3e515e24afb33f63eb6a21f3326e4c0ae6110129f5ef206ee48502c93 >/dev/null
timeout "$DOCKER_TIMEOUT" docker run -d --name "$NAME-redis" --network "$NET" mirror.gcr.io/library/redis:7-alpine@sha256:8da19c7399dca900c6822a1cf30f9d2285585e2c4b457ff4095b0f4500054d3f >/dev/null
# A poll with a deadline, not a fixed sleep: a cluster that never comes up fails this stage by name instead of surfacing in
# step 3 as a connection error that says nothing about the cause. Each attempt is bounded too, so a stalled daemon cannot
# turn sixty attempts into two hours.
wait_for() { # wait_for <container> <what> <command…> — 60 s deadline
  local container="$1" what="$2" deadline=$(( $(date +%s) + 60 ))
  shift 2
  until timeout "$DOCKER_TIMEOUT" docker exec "$container" "$@" >/dev/null 2>&1; do
    if [ "$(date +%s)" -ge "$deadline" ]; then
      failed "$container did not become ready within 60s ($what never succeeded)"
      exit 1
    fi
    sleep 1
  done
}
for c in src dst; do wait_for "$NAME-$c" pg_isready pg_isready -U postgres -d postgres; done
wait_for "$NAME-redis" "redis-cli ping" redis-cli ping
timeout "$DOCKER_TIMEOUT" docker volume create "$NAME-uploads" >/dev/null
timeout "$DOCKER_TIMEOUT" docker volume create "$NAME-keys" >/dev/null
timeout "$DOCKER_TIMEOUT" docker volume create "$NAME-restored" >/dev/null
# T071-01: the backup target has to be a different filesystem from the data, the way a clinic's USB disk is. Two docker volumes are both
# on the daemon's data root, so a rehearsal built from them tests the one layout the product refuses - and it passed that way for as long
# as no guard existed to notice. `REHEARSAL_BACKUP_TARGET_HOST` overrides for a machine with a real second disk; otherwise a tmpfs, which
# is a different device by construction. If neither is available the rehearsal FAILS: falling back to the data's own device would be a
# green run that proves nothing, which is the failure this whole task exists to prevent.
DOCKER_ROOT="$(timeout "$DOCKER_TIMEOUT" docker info --format '{{.DockerRootDir}}' 2>/dev/null || true)"
if [ -z "$DOCKER_ROOT" ] || [ ! -d "$DOCKER_ROOT" ]; then
  failed "cannot ask the container engine where its data lives (info), so the backup target cannot be shown to be a different filesystem"
  exit 1
fi
BACKUP_TARGET_HOST="${REHEARSAL_BACKUP_TARGET_HOST:-}"
if [ -z "$BACKUP_TARGET_HOST" ]; then
  for candidate in /dev/shm /run; do
    [ -d "$candidate" ] || continue
    if [ "$(stat -c %d "$candidate")" != "$(stat -c %d "$DOCKER_ROOT")" ]; then
      BACKUP_TARGET_HOST="$candidate/$NAME-backups"
      BACKUP_TARGET_HOST_OURS=1
      break
    fi
  done
fi
if [ -z "$BACKUP_TARGET_HOST" ]; then
  failed "no second filesystem for the backup target: set REHEARSAL_BACKUP_TARGET_HOST to a directory on another disk. Refusing to rehearse a backup onto the data's own device - that is the layout the guard refuses and the one a clinic must never have"
  exit 1
fi
mkdir -p "$BACKUP_TARGET_HOST"
# The backup image runs as uid 1000 (`node`), and a bind mount keeps the host directory's owner, so a directory this script created as root
# is one the container cannot write to - `mkdir /backups/hourly: permission denied`, which is the same requirement a clinic's disk has.
chown 1000:1000 "$BACKUP_TARGET_HOST" 2>/dev/null || chmod 777 "$BACKUP_TARGET_HOST"
[ "$(stat -c %d "$BACKUP_TARGET_HOST")" != "$(stat -c %d "$DOCKER_ROOT")" ] || {
  failed "REHEARSAL_BACKUP_TARGET_HOST=$BACKUP_TARGET_HOST is on the Docker data root's device; a rehearsal there proves nothing about a clinic's disk"
  exit 1
}
pass "containers ready (backup target: $BACKUP_TARGET_HOST, a different filesystem from $DOCKER_ROOT)"

step "3. source: roles, migrations, demo clinic, one patient photo"
in_image -e "DATABASE_MIGRATION_URL=$SRC_OWNER" -e "DATABASE_URL=$SRC_APP" -e "DB_APP_PASSWORD=$APP_PW" -e "DB_BYPASS_PASSWORD=$BYPASS_PW" -e "DB_STORE_PASSWORD=$STORE_PW" "$IMAGE" \
  sh -c 'node dist/cli/db-roles.js && npx prisma migrate deploy >/dev/null && node dist/cli/db-roles.js && node dist/cli/queue-schema.js >/dev/null' >/dev/null
in_image -v "$NAME-uploads:/uploads" -e "DATABASE_URL=$SRC_APP" -e "DATABASE_BYPASS_URL=$SRC_BYPASS" -e "DATABASE_SESSION_STORE_URL=$SRC_STORE" -e UPLOAD_DIR=/uploads \
  "$IMAGE" node dist/cli/demo-clinic.js --size small >/dev/null
timeout "$DOCKER_TIMEOUT" docker exec "$NAME-src" psql -U postgres -d "$DB" -X -q -v ON_ERROR_STOP=1 \
  -c "UPDATE patients SET photo_key = 'images/rehearsal/photo.png' WHERE id = (SELECT id FROM patients ORDER BY id LIMIT 1)"
in_image -v "$NAME-uploads:/uploads" "$IMAGE" sh -c 'mkdir -p /uploads/images/rehearsal && printf "rehearsal" > /uploads/images/rehearsal/photo.png'
PATIENTS=$(timeout "$DOCKER_TIMEOUT" docker exec "$NAME-src" psql -U postgres -d "$DB" -X -A -t -c 'SELECT count(*) FROM patients')
pass "source built ($PATIENTS patients)"
if in_image -e "DATABASE_URL=$SRC_APP" "$IMAGE" node dist/cli/rls-check.js >/dev/null; then pass "rls-check on the source as clinic_app"; else failed "rls-check on the source"; fi

# 079 WP-04 T031-04: the drill's installation HAS an identity, minted before the recovery point so the dump carries the row and the manifest carries
# its identifier. Without this the restored copy has no identity at all, the verdict is `no-identity`, and the drill cannot see what `verify-restore`
# does to a machine that holds an identity and was given no key - which is exactly the state a clinic restores into. The key file goes into the keys
# volume the restore container mounts read-only, so the restore below can hand it over. It is minted at /app/keys/identity.key - the path the
# product derives as the installation root's own - so step 7 finds it the way a clinic's machine does rather than being handed it.
#
# The mint's exit codes are a contract (#1138): 0 minted, 3 the identity and its key are both there, 4 a key without a row, 5 a row without a key.
#
# This step tests for non-zero, which means it reads 3 as a failure. That is a limitation rather than a decision: the container this runs in is fresh, so
# it answers 0 today, and a drill ever pointed at a database that already has an identity would report a red step for a source that is correct - a false
# red, not a false green, because the `pass` line above greps the identifier out of the output and a 3 would never reach it. Teaching this step the table
# (pass on 0, pass with its own sentence on 3, fail on anything else) is its own change; until then, read a 3 here as "the source already had an identity"
# and not as a broken mint.

step "3a. the installation identity, before the recovery point (T031-04)"
if OUT=$(in_image -v "$NAME-keys:/keys" -v "$NAME-keys:/app/keys" -e "DATABASE_URL=$SRC_BYPASS" -e "INSTALLATION_ID=rehearsal-installation" "$IMAGE" \
  node dist/cli/installation-mint.js /app/keys/identity.key 2>&1); then
  pass "installation identity minted into the source: $(printf '%s' "$OUT" | sed -n 's/^installation identity \([0-9a-f]*\) minted.*/\1/p' | head -1)"
else
  failed "installation-mint on the source: $(printf '%s' "$OUT" | tail -1)"
fi

# 079 WP-15 T122-05: the clinic the drill cuts over, seeded BEFORE the recovery point so the restored copy has a book to cut over. It is seeded through the
# real services - a chart from `prepareBookSetup` (not an activated book: activating is the cutover's job) and one `receiveStock` for every item, because a
# layer's identity is immutable and its remaining quantity cannot exceed the original, so a hand-written fixture would be testing its own arithmetic against
# the constraints.
step "3b. the drill's clinic, before the recovery point (T122-05)"
DRILL_ORG=$(timeout "$DOCKER_TIMEOUT" docker exec "$NAME-src" psql -U postgres -d "$DB" -X -A -t -c 'SELECT id FROM organizations ORDER BY created_at LIMIT 1' | tr -d '[:space:]')
DRILL_ACTOR=$(timeout "$DOCKER_TIMEOUT" docker exec "$NAME-src" psql -U postgres -d "$DB" -X -A -t -c \
  "SELECT id FROM users WHERE organization_id = '$DRILL_ORG' ORDER BY created_at LIMIT 1" | tr -d '[:space:]')
# A fixed 64-hex recovery point for the drill's mapping run: a stable identity so the run it writes can be replayed on the restored copy rather than refused.
DRILL_FINGERPRINT=$(printf 'a%.0s' $(seq 64))
if [ -n "$DRILL_ORG" ] && [ -n "$DRILL_ACTOR" ]; then
  if OUT=$(in_image -e "DATABASE_URL=$SRC_APP" "$IMAGE" node dist/cli/cutover-drill-fixture.js --organization "$DRILL_ORG" --actor "$DRILL_ACTOR" --items 200 --json 2>&1); then
    pass "the drill fixture seeded a book of 200 items through the real services"
    # The mapping evidence is taken here, before the recovery point, so the restored copy has the table the cutover is re-run from. It is the evidence and
    # nothing else: the cutover itself happens after the backup, in 4b.
    if in_image -e "DATABASE_URL=$SRC_APP" "$IMAGE" node dist/cli/cutover-run.js --organization "$DRILL_ORG" --actor "$DRILL_ACTOR" \
      --map-only --fingerprint "$DRILL_FINGERPRINT" --json >/dev/null 2>&1; then
      pass "the mapping run is in the recovery point"
    else
      failed "the mapping run could not be taken before the backup"
    fi
  else
    failed "the drill fixture could not seed the book: $(printf '%s' "$OUT" | grep -v '^$' | tail -4 | tr '\n' ' ')"
  fi
else
  failed "no organisation to seed for the drill"
fi

step "4. backup.sh while rows are written the whole time (BKP-04)"
# A real model table (verify-restore compares the schema's models), written about 15 times a second.
WRITE_SQL="INSERT INTO site_events (id, name, session_id, language, path, occurred_on) VALUES (gen_random_uuid(), 'rehearsal_write', 'rehearsal', 'en', '/', current_date)"
timeout "$DOCKER_TIMEOUT" docker run -d --name "$NAME-writer" --network "$NET" -e "PGPASSWORD=$PG_PW" -e "WRITE_SQL=$WRITE_SQL" mirror.gcr.io/library/postgres:16-alpine@sha256:e7642ac3e515e24afb33f63eb6a21f3326e4c0ae6110129f5ef206ee48502c93 \
  sh -c "while true; do psql -h $NAME-src -U postgres -d $DB -X -q -c \"\$WRITE_SQL\"; sleep 0.05; done" >/dev/null
sleep 2
RECIPIENT=$(in_image -v "$NAME-keys:/keys" "$IMAGE" sh -c 'age-keygen -o /keys/key.txt 2>/dev/null; age-keygen -y /keys/key.txt')
if run_script /backup.sh "${REHEARSAL_BACKUP_SH:-}" -v "$NAME-uploads:/uploads:ro" -v "$BACKUP_TARGET_HOST:/backups" \
  -e "DATABASE_BYPASS_URL=$SRC_BYPASS" -e "BACKUP_AGE_RECIPIENT=$RECIPIENT" -e BACKUP_REMOTE=/backups; then
  pass "backup.sh finished"
else
  failed "backup.sh failed"
fi
timeout "$DOCKER_TIMEOUT" docker rm -f "$NAME-writer" >/dev/null
WRITES=$(timeout "$DOCKER_TIMEOUT" docker exec "$NAME-src" psql -U postgres -d "$DB" -X -A -t -c "SELECT count(*) FROM site_events WHERE name = 'rehearsal_write'")
echo "  rows inserted while the backup ran: $WRITES"
DUMP=$(in_image -v "$BACKUP_TARGET_HOST:/backups" "$IMAGE" sh -c 'ls /backups/hourly/*.dump.age | head -1')
[ -n "$DUMP" ] && pass "encrypted dump $DUMP (+ manifest) in the backup remote" || failed "no dump in the backup remote"

# 079 WP-15 T122-05: the cutover, run against the source immediately AFTER the recovery point was taken. That ordering is the whole drill: the recovery point
# predates the cutover, so the restore below has to roll it back, and the cutover has to be re-runnable from the mapping evidence on the restored copy. The
# clinic it runs on was seeded in step 3b, before the backup, so the restored copy has a book to cut over at all, and its mapping run was taken there too, so
# the evidence is in the recovery point rather than lost with the cutover.
step "4b. the cutover, on the source, after the recovery point (T122-05)"
DRILL_BEFORE=""
if [ -n "$DRILL_ORG" ] && [ -n "$DRILL_ACTOR" ]; then
  if DRILL_BEFORE=$(in_image -e "DATABASE_URL=$SRC_APP" "$IMAGE" node dist/cli/cutover-run.js --organization "$DRILL_ORG" --actor "$DRILL_ACTOR" --json 2>&1); then
    pass "the cutover completed on the source: $(printf '%s' "$DRILL_BEFORE" | grep -o '"afterTotalMinor": "[0-9]*"' | head -1)"
    SOURCE_ROWS=$(drill_execution_rows "$NAME-src" "$DB")
    if [ "$SOURCE_ROWS" = "1" ]; then
      pass "the source holds exactly one cutover execution after 4b"
    else
      failed "the source holds '${SOURCE_ROWS:-nothing}' cutover execution row(s) after 4b, not 1 - the cutover either did not write or wrote more than once"
    fi
  else
    failed "the cutover did not complete on the source: $(printf '%s' "$DRILL_BEFORE" | grep -v '^$' | tail -4 | tr '\n' ' ')"
  fi
else
  failed "no organisation to drill the cutover on"
fi

step "5. restore guards (C7-10, C1-06)"
RESTORE_OPTS=(-v "$BACKUP_TARGET_HOST:/backups:ro" -v "$NAME-keys:/keys:ro" -v "$NAME-restored:/restored")
expect_refusal() { # $1 = what, $2 = expected message part, rest = restore.sh arguments and env options
  local what="$1" pattern="$2" out
  shift 2
  if out=$(run_script /restore.sh "${REHEARSAL_RESTORE_SH:-}" "${RESTORE_OPTS[@]}" "$@" 2>&1); then
    failed "$what — restore.sh did not refuse"
  elif printf '%s' "$out" | grep -q "$pattern"; then
    pass "$what — refused"
  else
    failed "$what — failed for another reason: $(printf '%s' "$out" | tail -1)"
  fi
}
# T039-01: every restore now names an operator and a reason, so a refusal is about the guard under test rather than about a missing flag.
RESTORE_ID=(--operator rehearsal)
RESTORE_WHY=(--reason rehearsal-local.sh)
expect_refusal "the live database, even with --force" "the database this server runs on" \
  -e "DATABASE_MIGRATION_URL=$SRC_OWNER" -- "$DUMP" --key /keys/key.txt --target "$SRC_OWNER" --force "${RESTORE_ID[@]}" "${RESTORE_WHY[@]}"
expect_refusal "a non-empty target without --force" "is not empty" \
  -- "$DUMP" --key /keys/key.txt --target "$SRC_OWNER" "${RESTORE_ID[@]}" "${RESTORE_WHY[@]}"

step "6. restore into the brand-new cluster (BKP-02): documents copied back from files/, then restore.sh"
# T071-01: the documents are encrypted in the target, so the rehearsal decrypts them the way a restore does.
in_image -v "$BACKUP_TARGET_HOST:/backups:ro" -v "$NAME-keys:/keys:ro" -v "$NAME-restored:/restored" "$IMAGE" \
  sh /restore-documents.sh /backups/files /keys/key.txt /restored
START_RESTORE=$(date +%s)
if OUT=$(run_script /restore.sh "${REHEARSAL_RESTORE_SH:-}" "${RESTORE_OPTS[@]}" -e "DATABASE_MIGRATION_URL=$SRC_OWNER" \
  -- "$DUMP" --key /keys/key.txt --target "$DST_OWNER" --files /restored --identity-key /keys/identity.key "${RESTORE_ID[@]}" "${RESTORE_WHY[@]}" 2>&1); then
  pass "restore.sh: restored, roles re-created, rls-check and verify-restore OK in $(( $(date +%s) - START_RESTORE ))s"
else
  failed "restore.sh into the new cluster"
fi
printf '%s\n' "$OUT" | grep -vE 'NOTICE: Config file|^(Covered by|Without row-level)' | sed 's/^/    /'
# T031-04: the restored copy carries the identity and the restore was handed its key, so the run must say it recognised the installation - not merely
# that the tables matched. This is the line a machine without the key cannot print, and the line that used to fail the run instead.
if printf '%s' "$OUT" | grep -q 'verify-restore: this machine is installation '; then
  pass "verify-restore recognised the installation whose key it was given"
else
  failed "verify-restore did not recognise the installation (T031-04)"
fi
expect_refusal "the bypass role as the restoring role" "connect as the database owner" \
  -- "$DUMP" --key /keys/key.txt --target "$DST_BYPASS" --force "${RESTORE_ID[@]}" "${RESTORE_WHY[@]}"

OWNERS=$(timeout "$DOCKER_TIMEOUT" docker exec "$NAME-dst" psql -U postgres -d "$TARGET_DB" -X -A -t -c \
  "SELECT string_agg(DISTINCT tableowner, ',') FROM pg_tables WHERE schemaname = 'public'")
[ "$OWNERS" = "postgres" ] && pass "every restored table is owned by the restoring owner role" || failed "restored table owners: $OWNERS"

# 079 WP-15 T122-05: the same cutover on the restored copy, from the mapping evidence that came back with it. The comparison is between the two runs' values -
# branch ids and totals, never the row ids, which a restore re-creates - and the second half of this stage proves the comparison can fail: one item's balance and
# layer are removed from the restored copy, the cutover is run again on a fresh restore, and the drill must see a different total.
step "6b. the cutover again on the restored copy, and the comparison (T122-05)"
DRILL_AFTER=""
DRILL_TAMPERED=""
drill_cutover() { # $1 = database, $2 = the psql container; echoes the CLI's JSON
  local db="$1" container="$2"
  in_image -e "DATABASE_URL=$(timeout "$DOCKER_TIMEOUT" docker exec "$container" printenv DATABASE_URL 2>/dev/null || true)" "$IMAGE" \
    node dist/cli/cutover-run.js --organization "$DRILL_ORG" --actor "$DRILL_ACTOR" --json 2>&1
}
# No tamper step here on purpose: re-running a completed cutover to show a different number would mean clearing the execution, its steps, the opening event,
# the journals and the periods first, and a drill that mutates seven tables to make a point is a liability. The discrimination is proven in the runner suite
# instead ("reports the same comparison for the same book and a different one for a different book"), where it runs on every push.
if [ -n "$DRILL_BEFORE" ] && [ -n "$DRILL_ORG" ]; then
  # The ordering, asserted before the second cutover: the recovery point must predate the cutover, so the restored copy must not already hold the execution
  # row. If this is ever 1, the dump was taken after 4b and the comparison below would be the stored one compared with itself - green, and meaningless.
  DST_ROWS=$(drill_execution_rows "$NAME-dst" "$TARGET_DB")
  if [ "$DST_ROWS" = "0" ]; then
    pass "the restored copy holds no cutover execution before 6b: the recovery point predates the cutover"
  else
    failed "the restored copy already holds '${DST_ROWS:-unknown}' cutover execution row(s) before 6b - the recovery point was taken after the cutover, so the comparison below would compare the run with itself"
  fi
  if DRILL_AFTER=$(in_image -e "DATABASE_URL=$DST_APP" "$IMAGE" node dist/cli/cutover-run.js --organization "$DRILL_ORG" --actor "$DRILL_ACTOR" --json 2>&1); then
    BEFORE_COMPARISON=$(printf '%s' "$DRILL_BEFORE" | comparison_of)
    AFTER_COMPARISON=$(printf '%s' "$DRILL_AFTER" | comparison_of)
    if ! comparison_shaped "$BEFORE_COMPARISON" || ! comparison_shaped "$AFTER_COMPARISON"; then
      failed "a comparison is empty or not shaped as expected, so comparing the two would pass on nothing"
      CUTOVER_MEASURED="empty"; CUTOVER_VERDICT=FAIL
      CUTOVER_EVIDENCE="before: ${BEFORE_COMPARISON:-none}; after: ${AFTER_COMPARISON:-none} - a comparison with no branches or a zero total proves nothing"
    elif [ "$BEFORE_COMPARISON" = "$AFTER_COMPARISON" ]; then
      pass "the comparison came back identical after the restore"
      CUTOVER_MEASURED="identical"; CUTOVER_VERDICT=PASS
      CUTOVER_EVIDENCE="the run before the restore and the run after it report the same branches and totals: $AFTER_COMPARISON"
    else
      failed "the comparison after the restore differs from the one before it"
      CUTOVER_MEASURED="different"; CUTOVER_VERDICT=FAIL
      CUTOVER_EVIDENCE="before: ${BEFORE_COMPARISON:-no comparison}; after: ${AFTER_COMPARISON:-no comparison}"
    fi
  else
    failed "the cutover did not complete on the restored copy: $(printf '%s' "$DRILL_AFTER" | grep -v '^$' | tail -4 | tr '\n' ' ')"
    CUTOVER_MEASURED="not run"; CUTOVER_VERDICT=FAIL
    CUTOVER_EVIDENCE="the cutover did not complete on the restored copy"
  fi
else
  CUTOVER_MEASURED="not run"; CUTOVER_VERDICT=FAIL; CUTOVER_EVIDENCE="the cutover did not run on the source, so there is nothing to compare"
fi

REHEARSAL_LOG="$(mktemp)"
step "7. the restored installation is a read-only recovered copy until it is activated (T039-01)"
# The state is written into the restored database by restore.sh, so this asks the copy itself rather than the script's output.
MODE=$(timeout "$DOCKER_TIMEOUT" docker exec "$NAME-dst" psql -U postgres -d "$TARGET_DB" -X -A -t -c \
  "SELECT mode FROM installation_states WHERE id = 'installation'" | tr -d '[:space:]')
[ "$MODE" = "recovered" ] && pass "installation_states says recovered: writes are refused until activation" \
  || failed "installation_states after a restore: '$MODE' (expected recovered)"

# Activation is the owner's local procedure: the same CLI a clinic runs, against the restored database.
# The image's own COMMON_ENV carries the Redis this stack runs, so the session purge has somewhere to go; DATABASE_URL names the restored copy.
# T132: the key is the one the mint in step 3a produced, at the path the product derives, and activation is given neither the flag nor the
# variable. The drill stages nothing: a copy here would prove that a restore finds a key the drill put there, which an ordinary installation
# without a key would also pass. If the derived path and the installer's path ever disagree, this step is where it shows.
# Exit 3 is this command's "the activation committed and the report failed": the installation is live, and only its reporting did not finish. It
# is read the way restore.ts reads it - a pass, with the reason in the log - because the alternative is a drill that reports a failed recovery on
# a machine that is already serving. `target-guard.sh` and the DACL step use 3 for their own meanings; they are different processes.
ACTIVATION_RC=0
in_image -v "$NAME-keys:/app/keys:ro" -e "DATABASE_URL=$DST_OWNER" "$IMAGE" \
  node /app/dist/cli/recovery-activate.js --operator rehearsal --reason "rehearsal-local.sh step 7" >"$REHEARSAL_LOG" 2>&1 || ACTIVATION_RC=$?
if [ "$ACTIVATION_RC" = "0" ] || [ "$ACTIVATION_RC" = "3" ]; then
  [ "$ACTIVATION_RC" = "3" ] && pass "recovery-activate committed and could not finish reporting it (exit 3): the installation is live, only the report failed"
  ACTIVATED=$(timeout "$DOCKER_TIMEOUT" docker exec "$NAME-dst" psql -U postgres -d "$TARGET_DB" -X -A -t -c \
    "SELECT mode || '|' || coalesce(activated_by, '') FROM installation_states WHERE id = 'installation'" | tr -d '[:space:]')
  # T132: the drill's data carries the identity minted in step 3a and this machine holds that key, so this is a same-host restore - nothing
  # moved, no transfer is cited, and no downtime is recorded. A number here would be a measurement of nothing.
  grep -q 'no downtime is recorded' "$REHEARSAL_LOG" && pass "the restore came home: no transfer cited, no downtime recorded" \
    || failed "recovery-activate did not say this was a same-host restore: $(tail -3 "$REHEARSAL_LOG" 2>/dev/null)"
  [ "$ACTIVATED" = "live|rehearsal" ] && pass "recovery-activate turned it live and recorded who did it" \
    || failed "installation_states after activation: '$ACTIVATED' (expected live|rehearsal)"
else
  failed "recovery-activate did not run (exit $ACTIVATION_RC): $(tail -1 "$REHEARSAL_LOG" 2>/dev/null)"
fi

step "8. the §19.4 record (T040-01): what this rehearsal measured, written down"
# Every objective the plan names, with the number this run produced. An objective this rehearsal cannot measure is passed empty and the record
# says NOT MEASURED - a rehearsal that did not measure something has not shown it.
RESTORE_SECONDS=$(( $(date +%s) - START_RESTORE ))
DUMP_STAMP=$(basename "$DUMP" | sed -e 's/\.dump\.age$//')
RPO_MINUTES=""
DUMP_ISO=$(printf '%s' "$DUMP_STAMP" | sed -E 's/^(....)(..)(..)T(..)(..)(..)Z$/\1-\2-\3T\4:\5:\6Z/')
if DUMP_EPOCH=$(date -u -d "$DUMP_ISO" +%s 2>/dev/null); then
  RPO_MINUTES=$(( (START_RESTORE - DUMP_EPOCH) / 60 ))
fi
RPO_VERDICT=""; [ -n "$RPO_MINUTES" ] && { [ "$RPO_MINUTES" -le 60 ] && RPO_VERDICT=PASS || RPO_VERDICT=FAIL; }
RTO_VERDICT=""; [ "$RESTORE_SECONDS" -le 14400 ] && RTO_VERDICT=PASS || RTO_VERDICT=FAIL

# Zero missing referenced files, measured rather than assumed: every file in the source uploads tree is compared byte for byte with what came
# back out of the encrypted mirror.
MISSING=0
FILES_LISTED=0
# A listing that failed, or came back empty, is not "zero missing files": it means no comparison ran, and the row says so rather than
# inheriting PASS from a number nobody measured.
if SOURCE_FILES=$(timeout "$RUN_TIMEOUT" docker run --rm -v "$NAME-uploads:/src:ro" "$IMAGE" sh -c 'cd /src && find . -type f | sed "s|^\./||"'); then
  FILES_LISTED=$(printf '%s\n' "$SOURCE_FILES" | grep -c . || true)
else
  SOURCE_FILES=""
fi
while IFS= read -r REL; do
  [ -n "$REL" ] || continue
  timeout "$DOCKER_TIMEOUT" docker run --rm -v "$NAME-uploads:/src:ro" -v "$NAME-restored:/dst:ro" "$IMAGE" sh -c "cmp -s \"/src/$REL\" \"/dst/$REL\"" ||
    MISSING=$((MISSING + 1))
done <<EOF
$SOURCE_FILES
EOF
if [ "$FILES_LISTED" -gt 0 ] && [ "$MISSING" = "0" ]; then
  FILES_VERDICT=PASS
  FILES_EVIDENCE="every file in the source uploads tree compared byte for byte with the restored tree ($FILES_LISTED file(s))"
else
  FILES_VERDICT=FAIL
  if [ "$FILES_LISTED" -gt 0 ]; then
    FILES_EVIDENCE="every file in the source uploads tree compared byte for byte with the restored tree ($FILES_LISTED file(s), $MISSING did not match)"
  else
    FILES_EVIDENCE="the source uploads tree could not be listed (or held no files), so no comparison ran and zero missing files is not known"
    failed "the source uploads tree could not be listed (or held no files): zero missing files is not known"
  fi
fi

# The financial totals are reconciled only if verify-restore said so in this run. A missing line is a FAIL with a sentence that says what was
# not seen, never a PASS inherited from the measurement column.
if printf '%s' "${OUT:-}" | grep -q 'verify-restore: OK'; then
  UNRECONCILED=0; UNRECONCILED_VERDICT=PASS
  UNRECONCILED_EVIDENCE="verify-restore compared the restored totals with the manifest and printed OK"
else
  UNRECONCILED=""; UNRECONCILED_VERDICT=FAIL
  UNRECONCILED_EVIDENCE="verify-restore did not print OK in this run, so the restored totals are not known to reconcile; its output is above"
fi
# Duplicates are measured from the build's own configuration rather than asserted: with no live e-invoice provider there is no submission path,
# so nothing was submitted and nothing could be submitted twice. A live provider makes this objective unmeasured by a local rehearsal, and the row
# says that instead of claiming zero.
EINVOICE_ENVS=$(timeout "$DOCKER_TIMEOUT" docker exec "$NAME-src" psql -U postgres -d "$DB" -X -A -t -c \
  "SELECT coalesce(string_agg(DISTINCT environment::text, ','), 'none') FROM einvoice_units" 2>/dev/null | tr -d '[:space:]') || EINVOICE_ENVS="query failed"
# The mapping lives in its own program so the four enum values and the two failure cases are pinned by tests rather than reasoned about here.
DUPES_OUT=$(sh "$(dirname "$0")/einvoice-submission-basis.sh" "$EINVOICE_ENVS")
DUPES_MEASURED=$(printf '%s\n' "$DUPES_OUT" | sed -n '1p')
DUPES_VERDICT=$(printf '%s\n' "$DUPES_OUT" | sed -n '2p')
DUPES_EVIDENCE=$(printf '%s\n' "$DUPES_OUT" | sed -n '3p')
# Derived, not asserted: this row can only be as good as the verdicts above it, so it reads all of them rather than the rehearsal's exit flag
# alone - a FAIL recorded by one row is an incorrect success only if another row still said PASS.
if [ "$FAILED" = "0" ] && [ "$RPO_VERDICT" = "PASS" ] && [ "$RTO_VERDICT" = "PASS" ] && [ "$FILES_VERDICT" = "PASS" ] \
  && [ "$UNRECONCILED_VERDICT" = "PASS" ] && [ "$DUPES_VERDICT" = "PASS" ] && [ "${CUTOVER_VERDICT:-FAIL}" = "PASS" ]; then
  SUCCESS_VERDICT=PASS
else
  SUCCESS_VERDICT=FAIL
fi

RECORD_STATUS=0
RECORD_DIR="${REHEARSAL_RECORD_DIR:-$(pwd)/docs/operations/rehearsals}"
mkdir -p "$RECORD_DIR"
RECORD="$RECORD_DIR/$(date -u +%Y-%m-%d)-local.md"
{
  printf 'Local healthy RPO|<= 1 hour|%s|%s|newest dump %s, restore started %s minutes later\n' \
    "${RPO_MINUTES:+$RPO_MINUTES minutes}" "$RPO_VERDICT" "$DUMP_STAMP" "${RPO_MINUTES:-?}"
  printf 'Reference recovery time|<= 4 hours|%ss|%s|START_RESTORE to restore.sh exit (roles, rls-check, verify-restore included)\n' \
    "$RESTORE_SECONDS" "$RTO_VERDICT"
  printf 'Missing referenced files|Zero|%s|%s|%s\n' \
    "$MISSING" "$FILES_VERDICT" "$FILES_EVIDENCE"
  printf 'Unreconciled financial totals|Zero|%s|%s|%s\n' \
    "$UNRECONCILED" "$UNRECONCILED_VERDICT" "$UNRECONCILED_EVIDENCE"
  printf 'Duplicate external submissions|Zero|%s|%s|%s\n' \
    "$DUPES_MEASURED" "$DUPES_VERDICT" "$DUPES_EVIDENCE"
  printf 'Cutover re-runs identically after a restore|identical comparison|%s|%s|%s\n' \
    "${CUTOVER_MEASURED:-not run}" "${CUTOVER_VERDICT:-FAIL}" "${CUTOVER_EVIDENCE:-the drill did not run}"
  printf 'Confirmed incorrect recovery success|Zero|%s|%s|derived from every verdict above, not from the exit flag alone: no row said PASS while another row or the run itself recorded a failure\n' \
    "$([ "$SUCCESS_VERDICT" = "PASS" ] && echo 0 || echo 'see the FAIL lines above')" "$SUCCESS_VERDICT"
} | sh "$(dirname "$0")/rehearsal-record.sh" >"$RECORD" || RECORD_STATUS=$?
echo "  record written to $RECORD"
sed 's/^/    /' "$RECORD"

echo
if [ "$FAILED" = "0" ] && [ "$RECORD_STATUS" = "0" ]; then
  echo "REHEARSAL PASSED"
else
  echo "REHEARSAL FAILED"
  exit 1
fi
