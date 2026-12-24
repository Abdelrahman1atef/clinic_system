#!/usr/bin/env bash
# D3 P6: build the three release images (api, web, backup) with plain Docker and, with --push, push them to any registry -
# for a team without GitHub Actions or a registry other than GHCR.
#
#   deploy/scripts/build-images.sh <tag> [--push]
#
# Names: ${IMAGE_REGISTRY:-ghcr.io/abdelrahman1atef}/clinic-api|clinic-web|clinic-backup:<tag> - the same default as compose
# and deploy.sh, and the namespace CI's `publish` job pushes to (`.github/workflows/ci.yml`). The tag is the immutable release (the 12-character
# source revision is a good one); an empty tag and `latest` are refused, like deploy.sh does.
# APP_VERSION (default: the 12-character revision of this checkout) is baked in as `version` on every log line and as the image label
# org.opencontainers.image.revision. The public site's build settings (PUBLIC_SITE_URL, PUBLIC_APP_URL, PUBLIC_API_URL,
# PUBLIC_SIGNUP_ENABLED, PUBLIC_SUPPORT_*, PUBLIC_BRAND_NAME[_AR]) are passed through when they are set in the environment -
# `set -a; . deploy/.env; set +a` first to use the ones in your env file. Log in to the registry (`docker login`) before --push.
set -euo pipefail

usage() {
  echo "Usage: $0 <tag> [--push]" >&2
  exit 1
}
[ "${1:-}" ] || usage
TAG="$1"
PUSH=false
case "${2:-}" in
  "") ;;
  --push) PUSH=true ;;
  *) usage ;;
esac
if [ "$TAG" = "latest" ]; then
  echo "refusing the tag \"latest\": use an immutable release tag" >&2
  exit 1
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
REGISTRY="${IMAGE_REGISTRY:-ghcr.io/abdelrahman1atef}"
REGISTRY="${REGISTRY%/}"
APP_VERSION="${APP_VERSION:-$(git -C "$ROOT" rev-parse --short=12 HEAD 2>/dev/null || echo dev)}"

WEB_ARGS=()
# #702: the Firebase web config of the client build (empty unless Google sign-in is configured).
for name in PUBLIC_SITE_URL PUBLIC_APP_URL PUBLIC_API_URL PUBLIC_SIGNUP_ENABLED PUBLIC_SUPPORT_PHONE PUBLIC_SUPPORT_WHATSAPP PUBLIC_SUPPORT_EMAIL PUBLIC_BRAND_NAME PUBLIC_BRAND_NAME_AR \
  VITE_FIREBASE_API_KEY VITE_FIREBASE_AUTH_DOMAIN VITE_FIREBASE_PROJECT_ID VITE_FIREBASE_APP_ID VITE_FIREBASE_MESSAGING_SENDER_ID; do
  if [ -n "${!name+x}" ]; then WEB_ARGS+=(--build-arg "$name=${!name}"); fi
done

echo "building $REGISTRY/clinic-{api,web,backup}:$TAG (version $APP_VERSION)"
docker build -f "$ROOT/server/Dockerfile" --build-arg "APP_VERSION=$APP_VERSION" -t "$REGISTRY/clinic-api:$TAG" "$ROOT/server"
docker build -f "$ROOT/deploy/web.Dockerfile" --build-arg "APP_VERSION=$APP_VERSION" "${WEB_ARGS[@]}" -t "$REGISTRY/clinic-web:$TAG" "$ROOT"
docker build -f "$ROOT/deploy/backup/Dockerfile" --build-arg "APP_VERSION=$APP_VERSION" -t "$REGISTRY/clinic-backup:$TAG" "$ROOT"

if [ "$PUSH" = "true" ]; then
  for image in api web backup; do
    docker push "$REGISTRY/clinic-$image:$TAG"
  done
  echo "pushed - deploy with: deploy/scripts/deploy.sh $TAG (IMAGE_REGISTRY=$REGISTRY in deploy/.env)"
else
  echo "built (not pushed - add --push)"
fi
