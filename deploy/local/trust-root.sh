#!/bin/sh
# T029-01 (079 WP-06): trust Caddy's local certificate authority on the clinic's own machine.
#
# EDGE_MODE=local serves HTTPS from a CA Caddy creates inside the web container and keeps in its /data volume
# (/data/caddy/pki/authorities/local/root.crt). Nothing public signs it, so the browser refuses it until the root is in the machine's
# trust store. This script exports that root and installs it, and running it again is a no-op - which matters because the installer runs
# it on every upgrade, and because the root is replaced if the volume is ever recreated.
#
# Linux: the root goes into the system store (/usr/local/share/ca-certificates + update-ca-certificates), which is what Chrome, Edge and
# curl read. Windows is the clinic's first platform and this script installs nothing there - `certutil` does, with the two commands
# `--windows` prints (`certutil -addstore -f Root <file>` twice, the second a no-op because the store replaces by thumbprint). What it does do
# on Windows is the second half: ask the Root store whether the root is already in it, so `start.sh` can tell "not installed yet" from
# "installed" and reach its last step. Firefox keeps its own store on every platform and needs the root imported by hand; that is written down
# rather than papered over.
#
# Exit codes: 0 trusted or already trusted, 1 the root could not be exported (Caddy has not started yet), 2 the host cannot be trusted by
# this script (wrong platform), 3 the install command failed.
set -eu

SERVICE="${CADDY_SERVICE:-web}"
CONTAINER_PATH="/data/caddy/pki/authorities/local/root.crt"
# The pilot stack is `deploy/compose.yaml` with `deploy/.env`, named explicitly: the repository root's docker-compose.yml is the
# development stack, and a bare `docker compose` here would read that one and find no web service at all.
ROOT="${CLINIC_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
COMPOSE_FILE="${CADDY_COMPOSE_FILE:-$ROOT/deploy/compose.yaml}"
ENV_FILE="${CADDY_ENV_FILE:-$ROOT/deploy/.env}"
compose() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }
NAME="clinic-local-ca"
STORE="/usr/local/share/ca-certificates/${NAME}.crt"

usage() {
  echo "usage: trust-root.sh [--windows] [--print-only]" >&2
  echo "  --windows     print the Windows commands instead of running them (certutil, as administrator)" >&2
  echo "  --print-only  export the root to ./${NAME}.crt and print where it is, install nothing" >&2
}

windows_commands() {
  cat <<'WIN'
On Windows, in an Administrator command prompt, with the exported root next to you:

  certutil -addstore -f Root clinic-local-ca.crt
  certutil -addstore -f Root clinic-local-ca.crt

The second command is not a mistake: it is the idempotency check. The Root store replaces a certificate by thumbprint, so a second run
changes nothing and prints the same success line. To prove it took, run:

  certutil -store Root | findstr /i "clinic local"

Firefox keeps its own certificate store on Windows: Settings, Privacy & Security, Certificates, View Certificates, Authorities, Import,
choose the same file, tick "Trust this CA to identify websites".
WIN
}

MODE="install"
case "${1:-}" in
  --windows) MODE="windows" ;;
  --print-only) MODE="print" ;;
  "") ;;
  -h | --help) usage; exit 0 ;;
  *) usage; exit 2 ;;
esac

if [ "$MODE" = "windows" ]; then
  windows_commands
  exit 0
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "docker is not on PATH: this script exports the root from the running web container." >&2
  echo "On Windows there is no need for docker here - use --windows for the two certutil commands." >&2
  exit 2
fi

if ! compose ps --status running --services 2>/dev/null | grep -qx "$SERVICE"; then
  echo "the ${SERVICE} service is not running: start the pilot stack first (deploy/local/start.sh), so Caddy can create its CA." >&2
  exit 1
fi

OUT="$(pwd)/${NAME}.crt"
if ! compose cp "${SERVICE}:${CONTAINER_PATH}" "$OUT" >/dev/null 2>&1; then
  echo "could not read ${CONTAINER_PATH} from ${SERVICE} - the local CA is created on first start; check: docker compose -f ${COMPOSE_FILE} --env-file ${ENV_FILE} logs ${SERVICE}" >&2
  exit 1
fi

FINGERPRINT="$(openssl x509 -in "$OUT" -noout -fingerprint -sha256 2>/dev/null | cut -d= -f2 || true)"
if [ -z "$FINGERPRINT" ]; then
  echo "exported ${OUT} but it is not a certificate - refusing to install it" >&2
  exit 1
fi

if [ "$MODE" = "print" ]; then
  echo "root exported to ${OUT} (sha256 ${FINGERPRINT}); nothing installed"
  exit 0
fi

case "$(uname -s)" in
  Linux) ;;
  MINGW* | MSYS* | CYGWIN*)
    # The clinic's first platform, and the second half of the same question the Linux branch asks of the file it installed: is this root in
    # the store? `certutil` puts it there (the installer runs the two commands), and this is the check that the next `start.sh` makes. Before
    # this branch existed the script refused on Windows every time, so `start.sh` could never reach its last step - the proof that HTTPS
    # answers - and the run sheet's instruction to "run it again and do the verification" was one the script could not follow.
    #
    # The store is asked by SHA-1 thumbprint because that is what `certutil -store Root` prints; the export is checked by SHA-256 above, so a
    # file that is not a certificate has already been refused by then.
    THUMB="$(openssl x509 -in "$OUT" -noout -fingerprint -sha1 2>/dev/null | cut -d= -f2 | tr -d ':' | tr 'A-F' 'a-f' || true)"
    if [ -n "$THUMB" ] && certutil -store Root 2>/dev/null | tr -d ' \r' | tr 'A-F' 'a-f' | grep -q "$THUMB"; then
      echo "already trusted (sha1 ${THUMB} is in the Windows Root store); nothing to do"
      exit 0
    fi
    echo "the root is exported to ${OUT} and is NOT in this machine's Root store yet. In an Administrator command prompt:" >&2
    echo "" >&2
    echo "  certutil -addstore -f Root \"${OUT}\"" >&2
    echo "  certutil -addstore -f Root \"${OUT}\"" >&2
    echo "" >&2
    echo "Then run this script again: it will find the root in the store and continue to the HTTPS check. Firefox keeps its own store - import" >&2
    echo "the same file by hand (Settings, Privacy & Security, Certificates, Authorities, Import)." >&2
    exit 2
    ;;
  *)
    echo "this script installs the root on Linux, and checks it on Windows; on $(uname -s) there is no store it knows (uname -s = $(uname -s))" >&2
    exit 2
    ;;
esac

# Idempotent by fingerprint, not by file name: a recreated volume produces a new root under the same name, and the old one must be
# replaced rather than assumed present.
if [ -f "$STORE" ] && [ "$(openssl x509 -in "$STORE" -noout -fingerprint -sha256 2>/dev/null | cut -d= -f2 || true)" = "$FINGERPRINT" ]; then
  echo "already trusted (sha256 ${FINGERPRINT}); nothing to do"
  exit 0
fi

if [ "$(id -u)" != "0" ]; then
  echo "installing into the system trust store needs root: re-run as root (sudo $0)" >&2
  exit 3
fi

install -m 0644 "$OUT" "$STORE"
if ! update-ca-certificates >/dev/null; then
  echo "update-ca-certificates failed; the root was copied to ${STORE} but is not trusted yet" >&2
  exit 3
fi
echo "trusted (sha256 ${FINGERPRINT}); ${STORE} installed. Firefox keeps its own store: import the same file by hand."
