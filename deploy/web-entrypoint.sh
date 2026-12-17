#!/bin/sh
# D3 P4: picks the edge mode and starts Caddy. EDGE_MODE=caddy (default) ends TLS in Caddy; EDGE_MODE=proxy serves plain HTTP behind a
# balancer - every site address then carries `http://`, which the Caddyfile reads from EDGE_SCHEME.
set -eu
# D3 P10: root only to take over an existing /data volume, then Caddy runs as the `caddy` user.
if [ "$(id -u)" = "0" ]; then
  chown -R caddy:caddy /data /config 2>/dev/null || true
  exec su-exec caddy "$0" "$@"
fi
case "${EDGE_MODE:-caddy}" in
  caddy) EDGE_SCHEME="" ;;
  # T029-01: the clinic's own machine - HTTPS from Caddy's local CA, so the scheme stays https like the default.
  local) EDGE_SCHEME="" ;;
  proxy) EDGE_SCHEME="http://" ;;
  *)
    echo "EDGE_MODE must be caddy, local or proxy (got \"${EDGE_MODE}\")" >&2
    exit 1
    ;;
esac
export EDGE_MODE="${EDGE_MODE:-caddy}" EDGE_SCHEME
exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
