/* D3 P5: rendered by Caddy's `templates` from the web container's environment on every request (deploy/Caddyfile, public site).
   An empty PUBLIC_APP_URL leaves the build-time address in place. The site reads this before its own scripts (landing/src/islands/base.ts). */
window.__SITE_CONFIG__ = { appUrl: {{ env "PUBLIC_APP_URL" | printf "%q" }} };
