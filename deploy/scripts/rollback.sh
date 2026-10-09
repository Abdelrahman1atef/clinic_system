#!/usr/bin/env bash
# 026 (R21, FR-032, contracts/operations.md): roll back by starting the previously running release's images
# (recorded by deploy.sh in deploy/.release-previous).
#
#   deploy/scripts/rollback.sh
set -euo pipefail

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PREV_FILE="$DEPLOY_DIR/.release-previous"

[ -f "$PREV_FILE" ] || {
  echo "no recorded previous release ($PREV_FILE missing) — nothing to roll back to" >&2
  exit 1
}
PREV_TAG="$(cat "$PREV_FILE")"
[ -n "$PREV_TAG" ] || {
  echo "$PREV_FILE is empty" >&2
  exit 1
}

echo "rolling back to $PREV_TAG"
exec "$(dirname "${BASH_SOURCE[0]}")/deploy.sh" "$PREV_TAG"
