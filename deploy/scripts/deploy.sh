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
#
# 029 (R2, R14): exports APP_VERSION (the 12-character source revision) so any image compose builds locally carries it;
# with OBSERVABILITY=true in the env file (or the environment) every compose command also uses
# compose.observability.yaml and the log stack (Loki, Alloy, Grafana) is started after the web proxy — refused when
# LOG_RETENTION_DAYS is outside 7–90 or the Grafana administrator password file is missing or empty.
set -euo pipefail

usage() {
  echo "Usage: $0 <tag>" >&2
  exit 1
}
[ "${1:-}" ] || usage
TAG="$1"

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DEPLOY_DIR"

ENV_FILE="${ENV_FILE:-.env}"
[ -f "$ENV_FILE" ] || {
  echo "missing $DEPLOY_DIR/$ENV_FILE — copy env.production.example to .env first" >&2
  exit 1
}

PREV_FILE=.release-previous
CURRENT_TAG="$(grep -E '^IMAGE_TAG=' "$ENV_FILE" | head -1 | cut -d= -f2- || true)"

# The last value of NAME in the env file (quotes and a trailing comment stripped), or empty.
env_value() {
  grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- | sed -e 's/[[:space:]]#.*$//' -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//" || true
}

# 029 (FR-003, R2): the release version baked into locally built images (CI-published images already carry it).
export APP_VERSION="${APP_VERSION:-$(git -C "$DEPLOY_DIR/.." rev-parse --short=12 HEAD 2>/dev/null || echo dev)}"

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

# Pulls the tag's images when a registry is configured; a local-only tag (e.g. the pilot smoke test) just means
# nothing new to pull — the steps below still use whatever is already tagged locally.
compose pull migrate api web 2>/dev/null || echo "pull skipped (images may be local-only)"

abort() {
  echo "$1 for tag $TAG — leaving the previous release running" >&2
  if [ -n "$CURRENT_TAG" ]; then
    set_tag "$CURRENT_TAG"
    echo "IMAGE_TAG reverted to $CURRENT_TAG"
  fi
  exit 1
}

# 043 (audit 2026-10-25 BKP-01, BKP-05): a release without backups is a failed release. The backup image is rebuilt
# from this checkout on every deploy (so fixes to backup.sh / restore.sh / verify-restore reach the server) BEFORE
# anything changes, and the backup service must be running before the new API replaces the old one. Until 043 a
# build failure here was only a warning — the backup image could not be built at all and no backup ever ran.
echo "building the backup image"
compose build backup || abort "the backup image failed to build"

echo "applying migrations (tag $TAG)"
compose run --rm --no-deps migrate || abort "migration failed"

backup_running() {
  compose ps --status running --services 2>/dev/null | grep -qx backup
}
compose up -d backup || abort "the backup service failed to start"
sleep 5
backup_running || abort "the backup service is not running (docker compose logs backup)"

compose up -d api || abort "API failed to start"
compose up -d web
# 029 (R14): the log stack is supplementary too — a failure here never rolls the release back (the logs-stopped alert
# and the runbook cover it), but it is reported.
if [ "$OBSERVABILITY" = "true" ]; then
  compose up -d loki alloy grafana || echo "warning: the log stack did not start — see docs/operations/logging.md" >&2
fi
echo "deploy of $TAG complete"
