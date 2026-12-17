#!/bin/sh
# T029-01 (079 WP-06): start the clinic installation on its own machine with HTTPS the machine trusts.
#
# Five steps, in this order, each one failing loudly instead of continuing into a half-working installation:
#
#   1. the clinic's name resolves on this machine - the API refuses a loopback CLIENT_URL, so the hosts entry is not optional
#   2. EDGE_MODE=local, so Caddy certifies every site from its own local CA (deploy/modes/local.caddy)
#   3. the stack comes up
#   4. the local root is trusted on this host (deploy/local/trust-root.sh - idempotent, and on Windows the two certutil commands).
#      On Linux this step needs root, so run the whole script with sudo there: the trust step then succeeds rather than telling you
#      it needs root after everything else has already started.
#   5. HTTPS answers on the clinic's name, and it answers with a certificate this host trusts
#
# Usage: deploy/local/start.sh [clinic-name]
#   The name defaults to the host in CLIENT_URL from the environment or .env, so the name the app is configured with and the name
#   this script checks are the same string.
set -eu

say() { printf '%s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

# --- 1. the name ---------------------------------------------------------------------------------------------------------------
NAME="${1:-}"
if [ -z "$NAME" ]; then
  [ -f .env ] || die "no .env in $ROOT and no clinic name given: pass one (deploy/local/start.sh clinic.local) or configure CLIENT_URL first"
  # tr -d '\r': a .env saved by a Windows editor carries CRLF, and a name with a trailing ^M is refused as "already in the file".
  NAME="$(sed -n 's/^CLIENT_URL=//p' .env | head -1 | tr -d '\r' | sed -e 's#^https\?://##' -e 's#[:/].*$##')"
fi
[ -n "$NAME" ] || die "could not read the clinic name from CLIENT_URL in .env: pass it as the first argument"
case "$NAME" in
  localhost | 127.* | ::1 | "[::1]") die "$NAME is a loopback address and the API refuses it: use the clinic's own name (for example clinic.local)" ;;
esac

if ! grep -qiE "^[^#]*[[:space:]]${NAME}([[:space:]]|$)" /etc/hosts 2>/dev/null; then
  say "The clinic's name does not resolve on this machine. Add this line to the hosts file and run this again:"
  say ""
  say "    127.0.0.1 ${NAME}"
  say ""
  say "  Linux:   /etc/hosts (root)"
  say "  Windows: C:\\Windows\\System32\\drivers\\etc\\hosts (Notepad as administrator)"
  say ""
  say "The API refuses a loopback address on purpose: a cookie, a passkey and a certificate are all bound to the name, and"
  say "localhost would silently give the clinic a different origin every time the port changes."
  exit 1
fi
say "1/5  ${NAME} resolves on this machine"

# --- 2. the edge mode ----------------------------------------------------------------------------------------------------------
[ -f .env ] || die "no .env in $ROOT: the edge mode has to be recorded in the installation's own configuration, not exported for one run - a later 'docker compose up' would silently serve the public-CA mode. Start from deploy/env.production.example, set CLIENT_URL, and run this again"
if grep -q '^EDGE_MODE=' .env; then
  grep -q '^EDGE_MODE=local' .env || die ".env sets a different EDGE_MODE; this script starts the clinic's own machine (EDGE_MODE=local). Change it, or use the hosted start"
  say "2/5  EDGE_MODE=local (from .env)"
else
  printf '\n# T029-01: the clinic\x27s own machine - Caddy serves HTTPS from its local CA.\nEDGE_MODE=local\n' >>.env
  say "2/5  EDGE_MODE=local written to .env, so a later 'docker compose up' keeps it"
fi
EDGE_MODE=local
export EDGE_MODE

# --- 3. the stack --------------------------------------------------------------------------------------------------------------
docker compose up -d || die "docker compose up failed: read the output above, then: docker compose logs web"
say "3/5  stack up"

# --- 4. the trust store --------------------------------------------------------------------------------------------------------
say "4/5  trusting the local root on this host"
if ! deploy/local/trust-root.sh; then
  say ""
  say "The root is exported but not trusted. On Windows (the clinic's first platform) run, in an Administrator prompt:"
  deploy/local/trust-root.sh --windows
  die "the installation is serving HTTPS from a CA this machine does not trust yet"
fi

# --- 5. prove it ---------------------------------------------------------------------------------------------------------------
for i in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS --max-time 5 "https://${NAME}/health" >/dev/null 2>&1; then
    say "5/5  https://${NAME}/health answered with a certificate this host trusts"
    say ""
    say "The clinic is at https://${NAME}"
    exit 0
  fi
  sleep 2
done
die "https://${NAME}/health did not answer. Check: docker compose logs web (Caddy), and that the api service is healthy"
