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
docker compose -f compose.yaml --env-file "$ENV_FILE" pull migrate api web 2>/dev/null || echo "pull skipped (images may be local-only)"

abort() {
  echo "$1 for tag $TAG — leaving the previous release running" >&2
  if [ -n "$CURRENT_TAG" ]; then
    set_tag "$CURRENT_TAG"
    echo "IMAGE_TAG reverted to $CURRENT_TAG"
  fi
  exit 1
}

echo "applying migrations (tag $TAG)"
docker compose -f compose.yaml --env-file "$ENV_FILE" run --rm --no-deps migrate || abort "migration failed"

docker compose -f compose.yaml --env-file "$ENV_FILE" up -d api || abort "API failed to start"
docker compose -f compose.yaml --env-file "$ENV_FILE" up -d web
# The backup job (R20) is supplementary to the release itself — if its image is not yet buildable (e.g. a fresh
# clone before deploy/backup/Dockerfile's prerequisites are met) that must never be read as a failed deploy.
docker compose -f compose.yaml --env-file "$ENV_FILE" up -d backup || echo "warning: backup service did not start — see deploy/backup/ and docs/operations/backup-restore.md" >&2
echo "deploy of $TAG complete"
