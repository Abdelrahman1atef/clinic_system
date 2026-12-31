#!/bin/sh
# 026 (R20, FR-027, contracts/operations.md `restore.sh <dump> --key <file> --target <url>`): fetches the chosen
# backup (a local path or an rclone remote path — the matching `.manifest.json.age` is assumed alongside it
# unless `--manifest` names a different one), decrypts both with the offline private key, `pg_restore`s into the
# target database, then checks the restored copy and prints the elapsed time.
#
# 043 (audit 2026-10-25 BKP-02 — C7-08, C7-09, C7-10, C1-06): a restore that works on a brand-new server.
#   - The target must be EMPTY; `--force` replaces a database that has tables, but never the database this server
#     runs on (DATABASE_MIGRATION_URL / DATABASE_BYPASS_URL / DATABASE_URL name the live one).
#   - The target URL is the database OWNER (the role migrations run as) — never clinic_app or clinic_bypass, which
#     would own every restored table (`--no-owner` gives them to the restoring role).
#   - `--no-privileges`: the dump's GRANTs name roles a new server does not have (pg_restore stopped with 111
#     "role does not exist" errors); `db-roles` re-creates clinic_app / clinic_bypass and their grants afterwards,
#     exactly as the deploy `migrate` job does (DB_APP_PASSWORD / DB_BYPASS_PASSWORD from this container's env).
#   - `rls-check` then runs AS clinic_app (every tenant table still has a forced policy and the role cannot bypass
#     it), and `verify-restore` counts AS clinic_bypass and looks for documents in `--files` (default /uploads, this
#     container's mount — it used to look in /app/uploads and missed every file). On a new server copy the
#     documents back from `$BACKUP_REMOTE/files/` first (docs/operations/backup-restore.md).
#
#   restore.sh <dump-path-or-remote> --key <private-key-file> --target <owner-database-url>
#              --operator <name> --reason <why this restore was made>
#              [--manifest <path-or-remote>] [--files <documents-dir>] [--env-file <installation .env>] [--identity-key <file>] [--force]
#
# 079 (WP-04 T031-04): `--key` is the age private key that decrypts the dump, and `--identity-key` is the installation's identity key file - the one
# `installation-mint` wrote. They are different keys for different jobs and must not be conflated. When `--identity-key` is given it is passed to
# verify-restore, which reports whose recovery point this is and whether this machine can prove it is that installation; without it, the run still
# compares every table, migration and document, and says it could not check the identity.
#
# 079 (#772): `--env-file` is what a native installation passes instead of `set -a; . .env; set +a`. The installation's `.env` is DATA: it is read a line at
# a time, the CR of a CRLF ending is stripped, and only the keys this script needs are exported - nothing in it is executed, and a value is never asked to
# survive a shell's quoting. Sourcing it was the documented step, and on Windows it both ran whatever the file contained and broke on the CRLF the installer
# writes. The keys it reads are the five DATABASE_* URLs (the live databases a --force restore must never replace) and the four role passwords db-roles needs.
#
# T039-01 (079 WP-05, spec §19.5 steps 9 and 11): a restore produces a READ-ONLY recovered installation. After the data load this script
# arms it (`recovery-arm.js`): `installation_states` is set to `recovered` with a session epoch of now, so every session minted before the
# restore is refused and every write is refused until an authorised activation. Fencing the previous host is not available without the
# control plane, so the honest position is a read-only recovered copy rather than an installation that quietly takes writes on replacement
# hardware. `--operator` and `--reason` are required because the recovered installation has to be able to say who made it and why.
set -eu

DUMP_REF=""
KEY_FILE=""
TARGET_URL=""
MANIFEST_REF=""
FILES_DIR="/uploads"
ENV_FILE=""
IDENTITY_KEY=""
FORCE=0
OPERATOR=""
REASON=""

while [ $# -gt 0 ]; do
  case "$1" in
    --key) KEY_FILE="$2"; shift 2 ;;
    --target) TARGET_URL="$2"; shift 2 ;;
    --manifest) MANIFEST_REF="$2"; shift 2 ;;
    --files) FILES_DIR="$2"; shift 2 ;;
    --env-file) ENV_FILE="$2"; shift 2 ;;
    --identity-key) IDENTITY_KEY="$2"; shift 2 ;;
    --identity-key=*) IDENTITY_KEY="${1#*=}"; shift ;;
    --env-file=*) ENV_FILE="${1#*=}"; shift ;;
    --force) FORCE=1; shift ;;
    --operator) OPERATOR="$2"; shift 2 ;;
    --reason) REASON="$2"; shift 2 ;;
    # The `--flag=value` form as well: a caller that writes it the other way used to fall through to the dump reference and leave the flag
    # empty, which read as "no operator given" instead of "parsed wrong". Accepting both costs two lines and removes the trap.
    --operator=*) OPERATOR="${1#*=}"; shift ;;
    --reason=*) REASON="${1#*=}"; shift ;;
    *) DUMP_REF="$1"; shift ;;
  esac
done

refuse() {
  echo "restore.sh: $1 — nothing was restored" >&2
  exit 1
}

if [ -z "$DUMP_REF" ] || [ -z "$KEY_FILE" ] || [ -z "$TARGET_URL" ]; then
  echo "usage: restore.sh <dump-path-or-remote> --key <private-key-file> --target <owner-database-url> --operator <name> --reason <why> [--manifest <path-or-remote>] [--files <documents-dir>] [--env-file <installation .env>] [--force]" >&2
  exit 1
fi
# The installation's own settings, read as data. `tr -d '\r'` rather than `${line%$'\r'}` because this runs under plain `sh` in the backup image and under
# Git Bash on the clinic's machine, and only one of those understands `$'...'`. Nothing here is evaluated: a value goes into the environment exactly as the
# file spells it, which is also what makes a password with `$` or a quote in it work.
if [ -n "$ENV_FILE" ]; then
  [ -r "$ENV_FILE" ] || refuse "--env-file is not readable: $ENV_FILE"
  while IFS= read -r line || [ -n "$line" ]; do
    line="$(printf '%s' "$line" | tr -d '\r')"
    case "$line" in '' | '#'*) continue ;; esac
    case "$line" in *=*) ;; *) continue ;; esac
    key="${line%%=*}"
    value="${line#*=}"
    case "$key" in
      DATABASE_URL | DATABASE_BYPASS_URL | DATABASE_MIGRATION_URL | DATABASE_SESSION_STORE_URL | DATABASE_QUEUE_URL | DB_APP_PASSWORD | DB_BYPASS_PASSWORD | DB_STORE_PASSWORD | DB_QUEUE_PASSWORD)
        export "$key=$value"
        ;;
    esac
  done <"$ENV_FILE"
fi
[ -n "$OPERATOR" ] || refuse "--operator is required: the recovered installation records who made it"
[ -n "$REASON" ] || refuse "--reason is required: the recovered installation records why it was made"
[ -f "$KEY_FILE" ] || refuse "key file not found: $KEY_FILE"
[ -n "${DB_APP_PASSWORD:-}" ] || refuse "DB_APP_PASSWORD is required (the restored clinic_app role gets it)"
[ -n "${DB_BYPASS_PASSWORD:-}" ] || refuse "DB_BYPASS_PASSWORD is required (the restored clinic_bypass role gets it)"
# 079 (#270): `app_session_store` is a login role the API reaches over its own connection. Without a password here it comes back LOGIN with none, the recovered
# .env still names one in DATABASE_SESSION_STORE_URL, and sessions, rate limits and locks all fail closed on the installation that was just restored.
[ -n "${DB_STORE_PASSWORD:-}" ] || refuse "DB_STORE_PASSWORD is required (the restored app_session_store role gets it)"

if [ -z "$MANIFEST_REF" ]; then
  case "$DUMP_REF" in
    *.dump.age) MANIFEST_REF="${DUMP_REF%.dump.age}.manifest.json.age" ;;
    *) refuse "cannot infer the manifest path from '$DUMP_REF' — pass --manifest explicitly" ;;
  esac
fi

# 043: libpq (psql, pg_restore) refuses Prisma's `?schema=public`, which deploy/env.production.example writes into every
# database URL; Prisma-only parameters are dropped and `${DB_*}` references filled, as config/expand-env.ts does.
libpq_url() {
  node -e 'const u = new URL(process.argv[1].replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (all, name) => process.env[name] ?? all)); for (const k of ["schema", "connection_limit", "pool_timeout", "pgbouncer", "statement_cache_size", "socket_timeout"]) u.searchParams.delete(k); process.stdout.write(u.href);' "$1"
}
TARGET_URL="$(libpq_url "$TARGET_URL")" || refuse "the target is not a database URL"

# host:port/database of a URL (empty when it does not parse) — compares the target with the live database.
db_key() {
  node -e 'try { const u = new URL(process.argv[1]); process.stdout.write(`${u.hostname}:${u.port || "5432"}/${decodeURIComponent(u.pathname.slice(1))}`); } catch {}' "$1"
}
# The target URL with another role's name and password (read from the environment variable named by $2).
role_url() {
  node -e 'const u = new URL(process.argv[1]); u.username = process.argv[2]; u.password = process.env[process.argv[3]]; process.stdout.write(u.href);' "$TARGET_URL" "$1" "$2"
}

# Audit 2026-10-19: never print the target's password (it reaches terminals and CI logs).
SAFE_TARGET=$(printf '%s' "$TARGET_URL" | sed -E 's#(://[^:/@]+):[^@]*@#\1:***@#')

# The answer, its stderr and psql's own status. A pipeline would return `tr`'s status, so a psql that could not connect would read as one that answered
# nothing; and the value has its carriage return removed, because psql writes text mode on Windows - `0\r` is not `0`, so a restore into an empty
# database was refused as "not empty", and `clinic_app\r` is not `clinic_app`, so the guard below let a restore as the application role through.
# The clients, by absolute path when the caller names one. This script is the other half of the backup: a restore rehearsal that cannot run `psql` or
# `pg_restore` rehearses nothing, and on Windows the installation keeps both in `Host\pgsql\bin` - a directory the account has to be granted, and not
# something `PATH` answers for. `CLINIC_PSQL` / `CLINIC_PG_RESTORE` / `CLINIC_PG_DUMP` are that path, set by the service; unset means compose, where
# they are on `PATH`.
PSQL="${CLINIC_PSQL:-psql}"
PG_RESTORE="${CLINIC_PG_RESTORE:-pg_restore}"
PG_DUMP="${CLINIC_PG_DUMP:-pg_dump}"
export PSQL PG_RESTORE PG_DUMP
PSQL_VALUE=""
PSQL_ERROR=
# The connection string is the FIRST argument here and the LAST one on psql's command line: options come first, the database name comes last, and anything
# after it is a trailing argument psql ignores.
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
psql_value "$TARGET_URL" -X -A -t -v ON_ERROR_STOP=1 -c 'SELECT current_user' || refuse "cannot connect to $SAFE_TARGET ($PSQL_ERROR)"
ROLE="$PSQL_VALUE"
case "$ROLE" in
  clinic_app | clinic_bypass) refuse "connect as the database owner (the role migrations run as), not $ROLE" ;;
esac
psql_value "$TARGET_URL" -X -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S')" || refuse "cannot count the relations in $SAFE_TARGET ($PSQL_ERROR)"
TABLES="$PSQL_VALUE"
if [ "$TABLES" != "0" ]; then
  [ "$FORCE" = "1" ] || refuse "$SAFE_TARGET is not empty ($TABLES relations) — restore into an empty database, or pass --force to replace it"
  TARGET_KEY="$(db_key "$TARGET_URL")"
  # All five, not three (#772): the queue and the session store are connections of their own, and a clinic whose queue points at the database a --force restore
  # just replaced is a clinic writing its jobs into the copy it thinks it retired.
  for LIVE in "${DATABASE_MIGRATION_URL:-}" "${DATABASE_BYPASS_URL:-}" "${DATABASE_URL:-}" "${DATABASE_SESSION_STORE_URL:-}" "${DATABASE_QUEUE_URL:-}"; do
    [ -n "$LIVE" ] && [ "$(db_key "$(libpq_url "$LIVE" 2>/dev/null || true)")" = "$TARGET_KEY" ] && refuse "$SAFE_TARGET is the database this server runs on — --force never replaces it"
  done
fi

# 079 (WP-06): `/app` is where the compiled server sits inside the backup image. The native installation restores from a versioned directory on the
# clinic's own machine, where the CLIs are under `<version>\server\dist\cli`, so the root is named rather than assumed. The default is the image's.
APP_DIR="${APP_DIR:-/app}"

START="$(date +%s)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

fetch() {
  # $1 = reference (local path or rclone remote path), $2 = destination file. A fetch that cannot read its reference refuses with the
  # reference and rclone's own message, rather than leaving `set -e` to exit with whatever the tool printed (#206: the failure has to name
  # its subject).
  if [ -f "$1" ]; then
    cp "$1" "$2" || refuse "could not read $1"
    return 0
  fi
  if rclone copyto "$1" "$2" 2>"$WORK/rclone.err"; then
    return 0
  fi
  # Three real fallbacks, in order: an error-looking line (not rclone's configuration NOTICE), then its first line, then a sentence. The
  # earlier version chained them inside one command substitution, where the first `head` always succeeds and the rest were dead code.
  MESSAGE="$(grep -vi 'notice' "$WORK/rclone.err" 2>/dev/null | grep -i 'error\|denied\|failed\|not found' | head -1)"
  [ -n "$MESSAGE" ] || MESSAGE="$(head -1 "$WORK/rclone.err" 2>/dev/null)"
  [ -n "$MESSAGE" ] || MESSAGE="rclone gave no message"
  refuse "could not fetch $1 ($MESSAGE)"
}

echo "restore: fetching $DUMP_REF"
fetch "$DUMP_REF" "$WORK/backup.dump.age"
fetch "$MANIFEST_REF" "$WORK/manifest.json.age"

# T038-01: a key that does not match says so. age's own message ("no identity matched any of the recipients") is what an operator can
# act on; the bare `set -e` exit this replaced read like a damaged backup, which sends a clinic looking in the wrong place.
decrypt_or_refuse() {
  # $1 = ciphertext, $2 = plaintext, $3 = what it is, for the message
  if age -d -i "$KEY_FILE" -o "$2" "$1" 2>"$WORK/age.err"; then
    return 0
  fi
  if grep -qi 'no identity matched' "$WORK/age.err" 2>/dev/null; then
    refuse "$3 was not encrypted to this key: $KEY_FILE does not open it (age: no identity matched). The backup is intact and this is the wrong key — prove the key with check-key.sh before restoring"
  fi
  refuse "could not decrypt $3 with $KEY_FILE: $(head -1 "$WORK/age.err" 2>/dev/null)"
}
decrypt_or_refuse "$WORK/backup.dump.age" "$WORK/backup.dump" "$DUMP_REF"
decrypt_or_refuse "$WORK/manifest.json.age" "$WORK/manifest.json" "$MANIFEST_REF"

# T139: the version that took this backup, from the manifest the run has just opened. The service reads this line for the record an operator reads -
# and to decide whether the restored database has to be brought up to the installed version before it is served. A manifest written before the backup
# recorded a version says so in words rather than in an empty field, so a reader can tell "no version" from "the line was lost".
BACKUP_VERSION="$(node -e 'try{const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const a=(m&&m.application)||{};process.stdout.write(String(a.version||""))}catch(e){process.stdout.write("")}' "$WORK/manifest.json" 2>/dev/null || true)"
echo "restore: backup taken by ${BACKUP_VERSION:-an installation that recorded no version}"

# D3 P1: a dump holds no roles, and its policies are `TO clinic_rls_bypass` - the group role (and the other application roles) must exist in the
# target before pg_restore, as well as after it (below) for the grants on the restored tables. The data loads before the policies are created.
echo "restore: application roles (db-roles), before the data"
node "$APP_DIR/dist/cli/db-roles.js" --url "$TARGET_URL"

echo "restore: pg_restore into $SAFE_TARGET as $ROLE"
"$PG_RESTORE" -w --clean --if-exists --no-owner --no-privileges --dbname "$TARGET_URL" "$WORK/backup.dump"

echo "restore: application roles and grants (db-roles)"
node "$APP_DIR/dist/cli/db-roles.js" --url "$TARGET_URL"

# T039-01: the recovered installation comes up read-only, with every session minted before now refused. The state is written into the
# RESTORED database (DATABASE_URL names the target for this one process), because it has to travel with the copy it describes.
echo "restore: arming the recovered installation (read-only until activated)"
DATABASE_URL="$TARGET_URL" node "$APP_DIR/dist/cli/recovery-arm.js" --operator "$OPERATOR" --reason "$REASON" \
  || refuse "the data is restored into $SAFE_TARGET but the installation was NOT armed as recovered — do not start it until it is (the recovered copy is writable)"

APP_URL="$(role_url clinic_app DB_APP_PASSWORD)"
BYPASS_URL="$(role_url clinic_bypass DB_BYPASS_PASSWORD)"

STATUS=0
echo "restore: row-level security as clinic_app (rls-check)"
DATABASE_URL="$APP_URL" node "$APP_DIR/dist/cli/rls-check.js" || STATUS=1

echo "restore: verifying against the manifest (documents in $FILES_DIR)"
# verify-restore counts through the bypass client — both URLs point at the restored database, never the live one.
# D3 P10 (SEC-08): the backup container holds a minimal environment, not the API's - so this CLI runs with the development defaults of
# config/env (no production refusals) and a placeholder JWT_SECRET it never uses; the storage settings (STORAGE_DRIVER, S3_*) come from the
# environment of the restore run when documents are verified (docs/operations/backup-restore.md).
# T031-04: the identity key is the SECOND argument and is passed only when the caller gave one, because the identity check is about the machine and
# the exit code is about the copy. A restore that does not know where the installation's key file is must not fail its data comparison for it.
env -u NODE_ENV -u APP_ENV JWT_SECRET="${JWT_SECRET:-restore-tooling-unused-placeholder}" LOG_LEVEL=warn   DATABASE_URL="$APP_URL" DATABASE_BYPASS_URL="$BYPASS_URL" UPLOAD_DIR="$FILES_DIR" node "$APP_DIR/dist/cli/verify-restore.js" "$WORK/manifest.json" ${IDENTITY_KEY:+"$IDENTITY_KEY"} || STATUS=1

END="$(date +%s)"
echo "restore: done in $((END - START))s"
exit "$STATUS"
