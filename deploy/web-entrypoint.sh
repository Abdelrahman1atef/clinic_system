#!/bin/sh
# D3 P4: picks the edge mode and starts Caddy. EDGE_MODE=caddy (default) ends TLS in Caddy; EDGE_MODE=proxy serves plain HTTP behind a
# balancer - every site address then carries `http://`, which the Caddyfile reads from EDGE_SCHEME.
set -eu
case "${EDGE_MODE:-caddy}" in
  caddy) EDGE_SCHEME="" ;;
  proxy) EDGE_SCHEME="http://" ;;
  *)
    echo "EDGE_MODE must be caddy or proxy (got \"${EDGE_MODE}\")" >&2
    exit 1
    ;;
esac
export EDGE_MODE="${EDGE_MODE:-caddy}" EDGE_SCHEME
exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
