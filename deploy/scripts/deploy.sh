#!/usr/bin/env bash
# 026 (R21, FR-031, FR-032, contracts/operations.md): deploy a release by image tag. Migrations apply first (and
# must succeed) before the new API starts serving; a failed migration stops here and leaves the previous release
# running untouched.
#
# `migrate` runs through `docker compose run --rm --no-deps` as its own explicit step, checked *before* `api` is
# ever asked to come up — `docker compose up -d api` recreates (replaces) a changed service's container as soon
# as it is named, even one still waiting on an unmet `depends_on: condition: service_completed_successfully`; by
# the time it would notice the dependency failed, the previous release's container is already gone. Running the
# migration first and gating the rest of this script on its exit code is what actually keeps that promise.
#
#   deploy/scripts/deploy.sh <tag>
#   deploy/scripts/deploy.sh <tag> --first-deploy   # ONLY the first release of an empty database: no pre-deploy backup (refused when the database
#                                                    # already has migrations); a flag of this run, never read from .env or the environment
#
# D3 P6: a deploy needs only this folder (compose files, .env) and a registry - no git checkout. All three images (api, web, backup) are
# pulled by tag from IMAGE_REGISTRY; the release revision is read from the image's own label; an empty tag and `latest` are refused.
#
# 029 (R2, R14): with ALLOW_LOCAL_IMAGES=true, exports APP_VERSION (the 12-character source revision) so any image compose builds locally carries it;
# with OBSERVABILITY=true in the env file (or the environment) every compose command also uses
# compose.observability.yaml and the log stack (Loki, Alloy, Grafana) is started after the web proxy — refused when
# LOG_RETENTION_DAYS is outside 7–90 or the Grafana administrator password file is missing or empty.
#
# Finish plan D1 (audit REL-02, C7-11, C7-13, C7-14): a failed image pull stops the deploy (it used to be ignored, and Compose then built
# the "release" from this server's checkout) unless ALLOW_LOCAL_IMAGES=true says the tag is local-only; a backup is taken before the
# migration runs; the new API must become healthy (`up --wait`), and when it does not the previous release is started again and the
# script exits non-zero.
set -euo pipefail

usage() {
  echo "Usage: $0 <tag> [--first-deploy]" >&2
  exit 1
}
# D3 live check: `--first-deploy` exists ONLY as a flag - never read from the environment or the env file, so it cannot stay set and
# silently skip the pre-deploy backup of every later deploy (D1 / C7-14). It is refused when the database already holds migrations.
TAG=""
FIRST_DEPLOY=false
for arg in "$@"; do
  case "$arg" in
    --first-deploy) FIRST_DEPLOY=true ;;
    -*) usage ;;
    *) [ -z "$TAG" ] || usage; TAG="$arg" ;;
  esac
done
[ -n "$TAG" ] || usage
# D3 P6: no moving tag - rollback.sh records the tag it must come back to.
if [ "$TAG" = "latest" ]; then
  echo "refusing the tag \"latest\": a release tag is the immutable revision CI published" >&2
  exit 1
fi

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DEPLOY_DIR"

ENV_FILE="${ENV_FILE:-.env}"
[ -f "$ENV_FILE" ] || {
  echo "missing $DEPLOY_DIR/$ENV_FILE — copy env.production.example to .env first" >&2
  exit 1
}

# C7-23: the api (and a split worker) bind-mounts ONLY this file, with create_host_path: false, so `up` would stop with an error where it is missing.
[ -f secrets/platform-master-key.json ] || {
  echo "missing $DEPLOY_DIR/secrets/platform-master-key.json — create it before deploying (docs/operations/deployment.md, the master key step)" >&2
  exit 1
}

PREV_FILE=.release-previous
CURRENT_TAG="$(grep -E '^IMAGE_TAG=' "$ENV_FILE" | head -1 | cut -d= -f2- || true)"

# The last value of NAME in the env file (quotes and a trailing comment stripped), or empty.
env_value() {
  grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- | sed -e 's/[[:space:]]#.*$//' -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//" || true
}


# 029 (R14): the optional log stack.
OBSERVABILITY="${OBSERVABILITY:-$(env_value OBSERVABILITY)}"
COMPOSE_FILES=(-f compose.yaml)
if [ "$OBSERVABILITY" = "true" ]; then
  COMPOSE_FILES+=(-f compose.observability.yaml)
  RETENTION="$(env_value LOG_RETENTION_DAYS)"
  RETENTION="${RETENTION:-30}"
  if ! [[ "$RETENTION" =~ ^[0-9]+$ ]] || [ "$RETENTION" -lt 7 ] || [ "$RETENTION" -gt 90 ]; then
    echo "LOG_RETENTION_DAYS must be a whole number from 7 to 90 (got \"$RETENTION\") — not deploying" >&2
    exit 1
  fi
  PASSWORD_FILE="$(env_value GRAFANA_ADMIN_PASSWORD_FILE)"
  PASSWORD_FILE="${PASSWORD_FILE:-./secrets/grafana_admin_password}"
  [ -s "$PASSWORD_FILE" ] || {
    echo "the Grafana administrator password file ($PASSWORD_FILE) is missing or empty — create it before turning OBSERVABILITY on" >&2
    exit 1
  }
fi
# D1 (REL-02): images come from the registry unless this host is deliberately running a local-only tag.
ALLOW_LOCAL_IMAGES="${ALLOW_LOCAL_IMAGES:-$(env_value ALLOW_LOCAL_IMAGES)}"
BUILD_FLAGS=()
[ "$ALLOW_LOCAL_IMAGES" = "true" ] || BUILD_FLAGS=(--no-build)
# 029 (FR-003, R2) / D3 P6: only an image built on this host needs a version stamp from the checkout; a pulled image carries its own (label).
if [ "$ALLOW_LOCAL_IMAGES" = "true" ]; then
  export APP_VERSION="${APP_VERSION:-$(git -C "$DEPLOY_DIR/.." rev-parse --short=12 HEAD 2>/dev/null || echo dev)}"
fi
IMAGE_REGISTRY="${IMAGE_REGISTRY:-$(env_value IMAGE_REGISTRY)}"
# #73: the default is the namespace `publish` pushes to (`.github/workflows/ci.yml`, `Registry owner, lowercased`) - it was
# `ghcr.io/clinic`, a namespace nothing writes to, so a deploy that did not set IMAGE_REGISTRY pulled nothing.
IMAGE_REGISTRY="${IMAGE_REGISTRY:-ghcr.io/abdelrahman1atef}"
WAIT_TIMEOUT="${WAIT_TIMEOUT:-120}"

compose() {
  docker compose "${COMPOSE_FILES[@]}" --env-file "$ENV_FILE" "$@"
}

set_tag() {
  if grep -qE '^IMAGE_TAG=' "$ENV_FILE"; then
    sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$1/" "$ENV_FILE"
  else
    printf 'IMAGE_TAG=%s\n' "$1" >>"$ENV_FILE"
  fi
}

if [ -n "$CURRENT_TAG" ] && [ "$CURRENT_TAG" != "$TAG" ]; then
  printf '%s' "$CURRENT_TAG" >"$PREV_FILE"
  echo "recorded the running release ($CURRENT_TAG) in $PREV_FILE"
fi

set_tag "$TAG"
echo "deploying tag $TAG"

abort() {
  echo "$1 for tag $TAG — leaving the previous release running" >&2
  if [ -n "$CURRENT_TAG" ]; then
    set_tag "$CURRENT_TAG"
    echo "IMAGE_TAG reverted to $CURRENT_TAG"
  fi
  exit 1
}

# D1 (REL-02): the previous release comes back when the new one does not become healthy - the old containers are replaced as soon
# as `up` names them, so "leaving the previous release running" is only true up to that point.
revert_running() {
  if [ -n "$CURRENT_TAG" ] && [ "$CURRENT_TAG" != "$TAG" ]; then
    echo "starting the previous release ($CURRENT_TAG) again" >&2
    set_tag "$CURRENT_TAG"
    # D3 live check: the backup service moved to the new tag first (above), so it comes back with the others - a failed release's backup
    # image must not keep taking the hourly dumps.
    compose up -d --no-build --wait --wait-timeout "$WAIT_TIMEOUT" backup api web >&2 || echo "WARNING: the previous release did not come back healthy either - see docker compose logs api" >&2
  fi
}

# Pulls the tag's images. A failed pull is fatal (REL-02): Compose would otherwise build the release from whatever this server's
# checkout holds, and the tag would name code nobody built or tested. A local-only tag (the pilot smoke test) says so with
# ALLOW_LOCAL_IMAGES=true in the environment or the env file.
if ! compose pull migrate api web backup; then
  if [ "$ALLOW_LOCAL_IMAGES" = "true" ]; then
    echo "pull failed - ALLOW_LOCAL_IMAGES=true, using the images already on this host"
  else
    abort "the image pull failed (set ALLOW_LOCAL_IMAGES=true only when the tag is local-only)"
  fi
fi

# D3 P6: the release revision, read from the pulled image's own label (empty for a local-only tag).
REVISION="$(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$IMAGE_REGISTRY/clinic-api:$TAG" 2>/dev/null || true)"
[ -z "$REVISION" ] || echo "release $TAG = revision $REVISION"

# 043 (audit 2026-10-25 BKP-01, BKP-05): a release without backups is a failed release. The backup image is part of the release
# (D3 P6: pulled with the others, so fixes to backup.sh / restore.sh / verify-restore reach the server with the tag) and the backup
# service must be running before the new API replaces the old one. Only a local-only tag builds it on this host.
if [ "$ALLOW_LOCAL_IMAGES" = "true" ]; then
  echo "building the backup image"
  compose build backup || abort "the backup image failed to build"
fi

backup_running() {
  local services
  # `compose ps --services | grep -qx backup` is a race under `set -o pipefail` (line 28): grep exits on the first match, the
  # producer's next write gets EPIPE, and the pipeline then reports 141 although the service was found. Measured against a
  # producer that writes its services one per line: 25 of 300 runs. Capturing first and matching after has no such window -
  # and the producer's own exit status is kept, because a `compose ps` that failed must still abort the deploy: through the
  # pipeline `pipefail` carried that failure out, and a capture without `|| return 1` would swallow it.
  services="$(compose ps --status running --services 2>/dev/null)" || return 1
  grep -qx backup <<<"$services"
}
compose up -d ${BUILD_FLAGS[@]+"${BUILD_FLAGS[@]}"} backup || abort "the backup service failed to start"
sleep 5
backup_running || abort "the backup service is not running (docker compose logs backup)"

# D3 live check: with the bundled Postgres and Redis (`local-services`) nothing else starts them before the backup below, so a fresh
# host failed there with "could not translate host name postgres". A managed database has no such service in the project.
# The same pipe race as `backup_running` above: it read as "no postgres service" in about one run in twelve, which skipped the
# bundled database and put the backup back on the hostname it cannot resolve. A failed `config --services` skips the start, as it
# did through the pipeline - and an empty list rather than the partial output, because `|| true` would keep a list printed by a
# command that then failed, and start the bundled database on output the old code refused to trust.
SERVICES="$(compose config --services 2>/dev/null)" || SERVICES=""
if grep -qx postgres <<<"$SERVICES"; then
  compose up -d --wait postgres redis || abort "the bundled Postgres / Redis did not become healthy"
fi

# D1 (C7-14): a dump taken right before the migration - up to an hour of writes would be lost to the last hourly one otherwise.
# D3 live check: on the very FIRST deploy of an empty database there is nothing to back up, and the backup role (clinic_bypass) does not
# exist until the migration step below creates it - the dump could never run. `--first-deploy` (a flag of this run only) says so, and is
# refused when the database already has Prisma's migration table; every other deploy keeps the backup as a hard requirement.
if [ "$FIRST_DEPLOY" = "true" ]; then
  # Asked through the migrate image with DATABASE_MIGRATION_URL, so it works for a managed database as well as the bundled one.
  CHECK_JS="const {PrismaClient}=require('@prisma/client');const p=new PrismaClient({datasourceUrl:process.env.DATABASE_MIGRATION_URL});p.\$queryRawUnsafe(\"select to_regclass('public._prisma_migrations') is not null as present\").then((r)=>{console.log(r[0].present?'migrations:present':'migrations:absent');return p.\$disconnect()}).catch((e)=>{console.error(e.message);process.exit(2)})"
  STATE="$(compose run --rm --no-deps -T migrate node -e "$CHECK_JS" 2>/dev/null | tr -d '\r' | grep -E '^migrations:(present|absent)$' | tail -1 || true)"
  case "$STATE" in
    migrations:absent) ;;
    migrations:present) abort "--first-deploy refused: the database already holds migrations (public._prisma_migrations), so this is not a first deploy - run without the flag" ;;
    *) abort "--first-deploy could not check whether the database is empty (see docker compose logs, DATABASE_MIGRATION_URL) - not skipping the backup" ;;
  esac
  echo "WARNING: --first-deploy - NO backup before this migration (the database is empty: there is nothing to back up). Later deploys take one." >&2
else
  echo "taking a backup before the migration"
  compose exec -T backup /backup.sh || abort "the pre-deploy backup failed (on the very first deploy of an EMPTY database use: deploy.sh <tag> --first-deploy)"
fi

echo "applying migrations (tag $TAG)"
compose run --rm --no-deps migrate || abort "migration failed"

# D1 (C7-11): `--wait` returns only when the API's own health check (/health/ready) passes; a crash loop, a missing master key or a
# failed role check fails here instead of reporting "complete" while the clinic sees the maintenance page.
if ! compose up -d ${BUILD_FLAGS[@]+"${BUILD_FLAGS[@]}"} --wait --wait-timeout "$WAIT_TIMEOUT" api; then
  echo "the API of $TAG did not become healthy within ${WAIT_TIMEOUT}s (docker compose logs api)" >&2
  revert_running
  exit 1
fi
compose up -d ${BUILD_FLAGS[@]+"${BUILD_FLAGS[@]}"} --wait --wait-timeout "$WAIT_TIMEOUT" web || {
  echo "the web proxy of $TAG did not become healthy" >&2
  revert_running
  exit 1
}
# 029 (R14): the log stack is supplementary too — a failure here never rolls the release back (the logs-stopped alert
# and the runbook cover it), but it is reported.
if [ "$OBSERVABILITY" = "true" ]; then
  compose up -d loki alloy grafana || echo "warning: the log stack did not start — see docs/operations/logging.md" >&2
fi
echo "deploy of $TAG complete"
