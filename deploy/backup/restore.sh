#!/bin/sh
# 026 (R20, FR-027, contracts/operations.md `restore.sh <dump> --key <file> --target <url>`): fetches the chosen
# backup (a local path or an rclone remote path — the matching `.manifest.json.age` is assumed alongside it
# unless `--manifest` names a different one), decrypts both with the offline private key, `pg_restore`s into the
# target database (expected empty), then runs `verify-restore` against the restored database and prints the
# elapsed time.
set -eu

DUMP_REF=""
KEY_FILE=""
TARGET_URL=""
MANIFEST_REF=""

while [ $# -gt 0 ]; do
  case "$1" in
    --key) KEY_FILE="$2"; shift 2 ;;
    --target) TARGET_URL="$2"; shift 2 ;;
    --manifest) MANIFEST_REF="$2"; shift 2 ;;
    *) DUMP_REF="$1"; shift ;;
  esac
done

if [ -z "$DUMP_REF" ] || [ -z "$KEY_FILE" ] || [ -z "$TARGET_URL" ]; then
  echo "usage: restore.sh <dump-path-or-remote> --key <private-key-file> --target <database-url> [--manifest <path-or-remote>]" >&2
  exit 1
fi
[ -f "$KEY_FILE" ] || { echo "restore.sh: key file not found: $KEY_FILE" >&2; exit 1; }

if [ -z "$MANIFEST_REF" ]; then
  case "$DUMP_REF" in
    *.dump.age) MANIFEST_REF="${DUMP_REF%.dump.age}.manifest.json.age" ;;
    *) echo "restore.sh: cannot infer the manifest path from '$DUMP_REF' — pass --manifest explicitly" >&2; exit 1 ;;
  esac
fi

START="$(date +%s)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

fetch() {
  # $1 = reference (local path or rclone remote path), $2 = destination file
  if [ -f "$1" ]; then
    cp "$1" "$2"
  else
    rclone copyto "$1" "$2"
  fi
}

echo "restore: fetching $DUMP_REF"
fetch "$DUMP_REF" "$WORK/backup.dump.age"
fetch "$MANIFEST_REF" "$WORK/manifest.json.age"

age -d -i "$KEY_FILE" -o "$WORK/backup.dump" "$WORK/backup.dump.age"
age -d -i "$KEY_FILE" -o "$WORK/manifest.json" "$WORK/manifest.json.age"

# Audit 2026-10-19: never print the target's password (it reaches terminals and CI logs).
SAFE_TARGET=$(printf '%s' "$TARGET_URL" | sed -E 's#(://[^:/@]+):[^@]*@#\1:***@#')
echo "restore: pg_restore into $SAFE_TARGET"
pg_restore --clean --if-exists --no-owner --dbname "$TARGET_URL" "$WORK/backup.dump"

echo "restore: verifying"
VERIFY_STATUS=0
# verify-restore.js (like the rest of the server) reads its database from DATABASE_URL — point it at the
# database we just restored into, which is $TARGET_URL, not whatever this container's own env otherwise carries.
# Audit 2026-10-19 (AUD-07): verify-restore counts through the bypass client (DATABASE_BYPASS_URL first) — point both at the
# restored database, or it would count the live one. The target role must bypass row-level security (superuser or
# clinic_bypass), as the dump's own role did.
DATABASE_URL="$TARGET_URL" DATABASE_BYPASS_URL="$TARGET_URL" node /app/dist/cli/verify-restore.js "$WORK/manifest.json" || VERIFY_STATUS=$?

END="$(date +%s)"
echo "restore: done in $((END - START))s"
exit "$VERIFY_STATUS"
