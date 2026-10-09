#!/usr/bin/env bash
# 026 (R21, FR-031, FR-032, contracts/operations.md): deploy a release by image tag. Migrations apply first (and
# must succeed) before the new API starts serving; a failed migration stops here and leaves the previous release
# running untouched (docker compose never recreates a running container whose dependency failed to start).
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
# nothing new to pull — `up` below still uses whatever is already tagged locally.
docker compose -f compose.yaml --env-file "$ENV_FILE" pull api web 2>/dev/null || echo "pull skipped (images may be local-only)"

# `api` depends_on migrate (service_completed_successfully, FR-031) — `up -d api` runs migrate first and waits;
# a failed migration makes this `up` fail without ever touching the currently running `api` container.
if ! docker compose -f compose.yaml --env-file "$ENV_FILE" up -d api; then
  echo "migration or API start failed for tag $TAG — leaving the previous release running" >&2
  if [ -n "$CURRENT_TAG" ]; then
    set_tag "$CURRENT_TAG"
    echo "IMAGE_TAG reverted to $CURRENT_TAG"
  fi
  exit 1
fi

docker compose -f compose.yaml --env-file "$ENV_FILE" up -d web backup
echo "deploy of $TAG complete"
