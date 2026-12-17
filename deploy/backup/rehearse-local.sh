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
JWT="$(rand)$(rand)"

# The production URL shape (deploy/env.production.example) — with Prisma's `?schema=public`, which libpq refuses unless
# backup.sh / restore.sh drop it.
SRC_OWNER="postgresql://postgres:$PG_PW@$NAME-src:5432/$DB?schema=public"
SRC_APP="postgresql://clinic_app:$APP_PW@$NAME-src:5432/$DB?schema=public"
SRC_BYPASS="postgresql://clinic_bypass:$BYPASS_PW@$NAME-src:5432/$DB?schema=public"
DST_OWNER="postgresql://postgres:$PG_PW@$NAME-dst:5432/$TARGET_DB?schema=public"
DST_BYPASS="postgresql://clinic_bypass:$BYPASS_PW@$NAME-dst:5432/$TARGET_DB?schema=public"

FAILED=0
step() { printf '\n[%s] %s\n' "$(date +%H:%M:%S)" "$*"; }
pass() { printf '  PASS  %s\n' "$*"; }
failed() { printf '  FAIL  %s\n' "$*"; FAILED=1; }

remove_all() {
  docker rm -f "$NAME-src" "$NAME-dst" "$NAME-redis" "$NAME-writer" >/dev/null 2>&1 || true
  docker volume rm "$NAME-uploads" "$NAME-keys" "$NAME-restored" >/dev/null 2>&1 || true
  # Only the directory this script made: a target the operator pointed at a real disk is theirs to keep.
  if [ "${BACKUP_TARGET_HOST_OURS:-0}" = "1" ] && [ -n "${BACKUP_TARGET_HOST:-}" ]; then
    rm -rf "$BACKUP_TARGET_HOST" >/dev/null 2>&1 || true
  fi
  docker network rm "$NET" >/dev/null 2>&1 || true
}
cleanup() {
  if [ "${KEEP:-0}" = "1" ]; then
    echo "KEEP=1 — leaving $NAME-* containers, volumes and network"
  else
    remove_all
  fi
}
remove_all
trap cleanup EXIT

# The node CLIs inside the image read the server's environment (config/env.ts) — a development set, never production.
COMMON_ENV=(-e NODE_ENV=development -e APP_ENV=development -e "JWT_SECRET=$JWT" -e "REDIS_HOST=$NAME-redis"
  -e LOG_LEVEL=warn -e "DB_APP_PASSWORD=$APP_PW" -e "DB_BYPASS_PASSWORD=$BYPASS_PW" -e "DEMO_PASSWORD=Rehearsal-$(rand)"
  -e WHATSAPP_PROVIDER=log -e SMS_PROVIDER=log -e EMAIL_PROVIDER=log -e PRISMA_HIDE_UPDATE_MESSAGE=true
  -e DOTENV_CONFIG_QUIET=true)
in_image() { docker run --rm --network "$NET" "${COMMON_ENV[@]}" "$@"; }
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

step "1. build the backup image (BKP-01)"
START_BUILD=$(date +%s)
if docker build -q -f deploy/backup/Dockerfile -t "$IMAGE" . >/dev/null; then
  pass "backup image built in $(( $(date +%s) - START_BUILD ))s"
else
  failed "backup image did not build"
  exit 1
fi

step "2. disposable source cluster, brand-new target cluster, Redis"
docker network create "$NET" >/dev/null
docker run -d --name "$NAME-src" --network "$NET" -e "POSTGRES_PASSWORD=$PG_PW" -e "POSTGRES_DB=$DB" mirror.gcr.io/library/postgres:15-alpine@sha256:54e0dd8e8cddcdbb9156c2486eed5a43eccb7214d7c6828097d41ce049fb3984 >/dev/null
docker run -d --name "$NAME-dst" --network "$NET" -e "POSTGRES_PASSWORD=$PG_PW" -e "POSTGRES_DB=$TARGET_DB" mirror.gcr.io/library/postgres:15-alpine@sha256:54e0dd8e8cddcdbb9156c2486eed5a43eccb7214d7c6828097d41ce049fb3984 >/dev/null
docker run -d --name "$NAME-redis" --network "$NET" mirror.gcr.io/library/redis:7-alpine@sha256:8da19c7399dca900c6822a1cf30f9d2285585e2c4b457ff4095b0f4500054d3f >/dev/null
for c in src dst; do
  for _ in $(seq 1 60); do
    docker exec "$NAME-$c" pg_isready -U postgres -d postgres >/dev/null 2>&1 && break
    sleep 1
  done
done
sleep 2
docker volume create "$NAME-uploads" >/dev/null
docker volume create "$NAME-keys" >/dev/null
docker volume create "$NAME-restored" >/dev/null
# T071-01: the backup target has to be a different filesystem from the data, the way a clinic's USB disk is. Two docker volumes are both
# on the daemon's data root, so a rehearsal built from them tests the one layout the product refuses - and it passed that way for as long
# as no guard existed to notice. `REHEARSAL_BACKUP_TARGET_HOST` overrides for a machine with a real second disk; otherwise a tmpfs, which
# is a different device by construction. If neither is available the rehearsal FAILS: falling back to the data's own device would be a
# green run that proves nothing, which is the failure this whole task exists to prevent.
DOCKER_ROOT="$(docker info --format '{{.DockerRootDir}}' 2>/dev/null || true)"
if [ -z "$DOCKER_ROOT" ] || [ ! -d "$DOCKER_ROOT" ]; then
  failed "cannot ask Docker where its data lives (docker info), so the backup target cannot be shown to be a different filesystem"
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
in_image -e "DATABASE_MIGRATION_URL=$SRC_OWNER" -e "DATABASE_URL=$SRC_APP" "$IMAGE" \
  sh -c 'node dist/cli/db-roles.js && npx prisma migrate deploy >/dev/null && node dist/cli/db-roles.js' >/dev/null
in_image -v "$NAME-uploads:/uploads" -e "DATABASE_URL=$SRC_APP" -e "DATABASE_BYPASS_URL=$SRC_BYPASS" -e UPLOAD_DIR=/uploads \
  "$IMAGE" node dist/cli/demo-clinic.js --size small >/dev/null
docker exec "$NAME-src" psql -U postgres -d "$DB" -X -q -v ON_ERROR_STOP=1 \
  -c "UPDATE patients SET photo_key = 'images/rehearsal/photo.png' WHERE id = (SELECT id FROM patients ORDER BY id LIMIT 1)"
in_image -v "$NAME-uploads:/uploads" "$IMAGE" sh -c 'mkdir -p /uploads/images/rehearsal && printf "rehearsal" > /uploads/images/rehearsal/photo.png'
PATIENTS=$(docker exec "$NAME-src" psql -U postgres -d "$DB" -X -A -t -c 'SELECT count(*) FROM patients')
pass "source built ($PATIENTS patients)"
if in_image -e "DATABASE_URL=$SRC_APP" "$IMAGE" node dist/cli/rls-check.js >/dev/null; then pass "rls-check on the source as clinic_app"; else failed "rls-check on the source"; fi

step "4. backup.sh while rows are written the whole time (BKP-04)"
# A real model table (verify-restore compares the schema's models), written about 15 times a second.
WRITE_SQL="INSERT INTO site_events (id, name, session_id, language, path, occurred_on) VALUES (gen_random_uuid(), 'rehearsal_write', 'rehearsal', 'en', '/', current_date)"
docker run -d --name "$NAME-writer" --network "$NET" -e "PGPASSWORD=$PG_PW" -e "WRITE_SQL=$WRITE_SQL" mirror.gcr.io/library/postgres:15-alpine@sha256:54e0dd8e8cddcdbb9156c2486eed5a43eccb7214d7c6828097d41ce049fb3984 \
  sh -c "while true; do psql -h $NAME-src -U postgres -d $DB -X -q -c \"\$WRITE_SQL\"; sleep 0.05; done" >/dev/null
sleep 2
RECIPIENT=$(in_image -v "$NAME-keys:/keys" "$IMAGE" sh -c 'age-keygen -o /keys/key.txt 2>/dev/null; age-keygen -y /keys/key.txt')
if run_script /backup.sh "${REHEARSAL_BACKUP_SH:-}" -v "$NAME-uploads:/uploads:ro" -v "$BACKUP_TARGET_HOST:/backups" \
  -e "DATABASE_BYPASS_URL=$SRC_BYPASS" -e "BACKUP_AGE_RECIPIENT=$RECIPIENT" -e BACKUP_REMOTE=/backups; then
  pass "backup.sh finished"
else
  failed "backup.sh failed"
fi
docker rm -f "$NAME-writer" >/dev/null
WRITES=$(docker exec "$NAME-src" psql -U postgres -d "$DB" -X -A -t -c "SELECT count(*) FROM site_events WHERE name = 'rehearsal_write'")
echo "  rows inserted while the backup ran: $WRITES"
DUMP=$(in_image -v "$BACKUP_TARGET_HOST:/backups" "$IMAGE" sh -c 'ls /backups/hourly/*.dump.age | head -1')
[ -n "$DUMP" ] && pass "encrypted dump $DUMP (+ manifest) in the backup remote" || failed "no dump in the backup remote"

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
  -- "$DUMP" --key /keys/key.txt --target "$DST_OWNER" --files /restored "${RESTORE_ID[@]}" "${RESTORE_WHY[@]}" 2>&1); then
  pass "restore.sh: restored, roles re-created, rls-check and verify-restore OK in $(( $(date +%s) - START_RESTORE ))s"
else
  failed "restore.sh into the new cluster"
fi
printf '%s\n' "$OUT" | grep -vE 'NOTICE: Config file|^(Covered by|Without row-level)' | sed 's/^/    /'
expect_refusal "the bypass role as the restoring role" "connect as the database owner" \
  -- "$DUMP" --key /keys/key.txt --target "$DST_BYPASS" --force "${RESTORE_ID[@]}" "${RESTORE_WHY[@]}"

OWNERS=$(docker exec "$NAME-dst" psql -U postgres -d "$TARGET_DB" -X -A -t -c \
  "SELECT string_agg(DISTINCT tableowner, ',') FROM pg_tables WHERE schemaname = 'public'")
[ "$OWNERS" = "postgres" ] && pass "every restored table is owned by the restoring owner role" || failed "restored table owners: $OWNERS"

REHEARSAL_LOG="$(mktemp)"
step "7. the restored installation is a read-only recovered copy until it is activated (T039-01)"
# The state is written into the restored database by restore.sh, so this asks the copy itself rather than the script's output.
MODE=$(docker exec "$NAME-dst" psql -U postgres -d "$TARGET_DB" -X -A -t -c \
  "SELECT mode FROM installation_states WHERE id = 'installation'" | tr -d '[:space:]')
[ "$MODE" = "recovered" ] && pass "installation_states says recovered: writes are refused until activation" \
  || failed "installation_states after a restore: '$MODE' (expected recovered)"

# Activation is the owner's local procedure: the same CLI a clinic runs, against the restored database.
# The image's own COMMON_ENV carries the Redis this stack runs, so the session purge has somewhere to go; DATABASE_URL names the restored copy.
if in_image -e "DATABASE_URL=$DST_OWNER" "$IMAGE" \
  node /app/dist/cli/recovery-activate.js --operator rehearsal --reason "rehearsal-local.sh step 7" >"$REHEARSAL_LOG" 2>&1; then
  ACTIVATED=$(docker exec "$NAME-dst" psql -U postgres -d "$TARGET_DB" -X -A -t -c \
    "SELECT mode || '|' || coalesce(activated_by, '') FROM installation_states WHERE id = 'installation'" | tr -d '[:space:]')
  [ "$ACTIVATED" = "live|rehearsal" ] && pass "recovery-activate turned it live and recorded who did it" \
    || failed "installation_states after activation: '$ACTIVATED' (expected live|rehearsal)"
else
  failed "recovery-activate did not run: $(tail -1 "$REHEARSAL_LOG" 2>/dev/null)"
fi

echo
if [ "$FAILED" = "0" ]; then
  echo "REHEARSAL PASSED"
else
  echo "REHEARSAL FAILED"
  exit 1
fi
