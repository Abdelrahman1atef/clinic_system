# syntax=docker/dockerfile:1.7
# 026 (R21, FR-029, FR-030) / 027 (R2): the web image — static builds served by Caddy (automatic TLS, the SPA fallback and
# the maintenance page live in `deploy/Caddyfile`, mounted at runtime by `deploy/compose.yaml` — this image only
# carries the compiled applications). Built with the REPOSITORY ROOT as the build context, because the front-end
# workspaces (client/, packages/ui/) share one root lockfile; the root `.dockerignore` keeps server/ and e2e/ out.

### ---- build ---------------------------------------------------------------------------------------------------
FROM node:24-alpine@sha256:8a32c8cf649a49915a66e81e7a609223c708d0adabf288ee3f4077d765542f85 AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY client/package.json client/package.json
COPY admin/package.json admin/package.json
COPY landing/package.json landing/package.json
COPY packages/ui/package.json packages/ui/package.json
# #459: the root `postinstall` applies these to the PDF renderer, and finds nothing to apply - without failing - if they arrive after the install.
COPY patches patches
# Same fetch retries and timeout as `server/Dockerfile`: the same registry, the same failure mode, and the same silence when
# it stalls (run 49847577180 stalled the api build; the web build in that run finished only because it got further first).
# #341: and the same overall bound, for the same reason - the per-request timeout does not bound the install. #672: and the
# same two attempts, through `scripts/npm-ci-retry.sh` - this build's context is the repository root, so it reads the script
# where it lives (`server/Dockerfile` cannot: its context is `server/`, so it carries a copy).
COPY --chmod=755 scripts/npm-ci-retry.sh /usr/local/bin/npm-ci-retry
RUN npm-ci-retry npm ci --fetch-retries=5 --fetch-timeout=120000
# #459: the folder being there does not prove a patch was applied, and the install can succeed without applying one. So the patched file itself is
# asked for a line the patch adds, and an image without it is not built.
RUN grep -qF 'glyphRun.positions[i - 1].xAdvance += adjustment;' node_modules/@react-pdf/textkit/lib/textkit.js || { \
      echo "patches/@react-pdf+textkit+7.0.1.patch is not applied: this image would print Arabic words with a letter missing (#459)" >&2; \
      exit 1; \
    }
COPY client client
COPY admin admin
COPY landing landing
COPY packages packages
# The API is always reached through the same origin's reverse proxy in every deployed environment (D1) — named per build:
# 044, the console's API is /api/v1/platform (a stage-wide /api/v1 sent its sign-in to a clinic route, 405 on the admin
# host; server/tests/architecture/web-image.test.ts).
# 031 (R18): the public site's addresses are baked into the static build — its canonical URLs, the trial links into the
# app and the API it posts to (the app host's /api/public, CORS-allowed). The registry and plans come from a snapshot of
# PUBLIC_API_URL taken at build time (the bundled fallback when it cannot be reached — rebuild after registry changes,
# docs/operations/public-site.md).
ARG PUBLIC_SITE_URL=https://localhost:8443
ARG PUBLIC_APP_URL=https://localhost
ARG PUBLIC_API_URL=https://localhost
ARG PUBLIC_SIGNUP_ENABLED=true
ARG PUBLIC_SUPPORT_PHONE=
ARG PUBLIC_SUPPORT_WHATSAPP=
ARG PUBLIC_SUPPORT_EMAIL=
# Brand placeholders until decision D12.
ARG PUBLIC_BRAND_NAME="Clinic System"
ARG PUBLIC_BRAND_NAME_AR="نظام العيادة"
ENV PUBLIC_BRAND_NAME=$PUBLIC_BRAND_NAME PUBLIC_BRAND_NAME_AR=$PUBLIC_BRAND_NAME_AR
# D3 P5: the public site calls its own origin for /api/public (the Caddyfile proxies it) - no API address in the page, CSP connect-src 'self'.
ENV PUBLIC_API_SAME_ORIGIN=true
ENV PUBLIC_SITE_URL=$PUBLIC_SITE_URL PUBLIC_APP_URL=$PUBLIC_APP_URL PUBLIC_API_URL=$PUBLIC_API_URL PUBLIC_SIGNUP_ENABLED=$PUBLIC_SIGNUP_ENABLED \
    PUBLIC_SUPPORT_PHONE=$PUBLIC_SUPPORT_PHONE PUBLIC_SUPPORT_WHATSAPP=$PUBLIC_SUPPORT_WHATSAPP PUBLIC_SUPPORT_EMAIL=$PUBLIC_SUPPORT_EMAIL \
    VITE_PUBLIC_SITE_URL=$PUBLIC_SITE_URL
# #702: Google sign-in through Firebase Auth. Empty by default, and empty is a supported state — a build with no Firebase project shows no
# Google button and the password sign-in is exactly what it was. Filled in from the environment, they are baked into the client bundle.
ARG VITE_FIREBASE_API_KEY=
ARG VITE_FIREBASE_AUTH_DOMAIN=
ARG VITE_FIREBASE_PROJECT_ID=
ARG VITE_FIREBASE_APP_ID=
ARG VITE_FIREBASE_MESSAGING_SENDER_ID=
ENV VITE_FIREBASE_API_KEY=$VITE_FIREBASE_API_KEY VITE_FIREBASE_AUTH_DOMAIN=$VITE_FIREBASE_AUTH_DOMAIN \
    VITE_FIREBASE_PROJECT_ID=$VITE_FIREBASE_PROJECT_ID VITE_FIREBASE_APP_ID=$VITE_FIREBASE_APP_ID \
    VITE_FIREBASE_MESSAGING_SENDER_ID=$VITE_FIREBASE_MESSAGING_SENDER_ID
RUN VITE_API_URL=/api/v1 npm run build -w client
RUN VITE_API_URL=/api/v1/platform npm run build -w admin
RUN npm run build -w landing

### ---- runtime --------------------------------------------------------------------------------------------------
# 029 (R14 version rule): an exact Caddy release at least two weeks old (2.11.9, released 2026-11-13) — never a
# floating `2-alpine`. 2026-12-14: 2.11.7-alpine carried brotli-libs 1.2.0-r0, which Trivy fails the build on
# (CVE-2026-111497, CRITICAL, fixed in 1.2.1-r0). The 2.11.9 image is built on alpine 3.24.4 and carries brotli-libs
# 1.2.1-r0, so the base image is the fix: a runtime `apk upgrade` would leave this pin describing a base the image
# does not actually run.
FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 AS runtime
COPY --from=build /app/client/dist /srv/app
# 027: the operator console, served on its own host by deploy/Caddyfile.
COPY --from=build /app/admin/dist /srv/admin
# 031: the public site (Astro static build), served on its own host by deploy/Caddyfile.
COPY --from=build /app/landing/dist /srv/landing
# D3 P5: the proxy configuration travels WITH the image - a deploy by tag needs no checkout on the host (a mounted file stays possible as an
# override). The mode files select what differs between a Caddy that ends TLS itself and one behind a balancer (deploy/modes).
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY deploy/modes /etc/caddy/modes
COPY deploy/maintenance /srv/maintenance
# D3 P5: a template, rendered per request by Caddy from the container's environment (the public site's /site-config.js).
COPY deploy/site-config.js /srv/site-config/site-config.js
COPY deploy/web-entrypoint.sh /usr/local/bin/web-entrypoint.sh
# D3 P10 (audit SEC-10): Caddy runs as an unprivileged user. The binary carries the file capability to bind ports 80 and 443 (checked on this Caddy
# release, also under no-new-privileges); the entrypoint starts as root only long enough to hand an older, root-owned /data volume (certificates)
# to that user, then drops to it with su-exec - a platform that starts the container as a non-root user skips that step.
RUN apk add --no-cache su-exec  && addgroup -S -g 1000 caddy && adduser -S -u 1000 -G caddy -h /home/caddy caddy  && mkdir -p /home/caddy && chown -R caddy:caddy /home/caddy /data /config /etc/caddy /srv  && chmod +x /usr/local/bin/web-entrypoint.sh
# 029 (R14): optional sites are dropped in here (deploy/observability/logs.caddy); empty by default, imported by a glob.
RUN mkdir -p /etc/caddy/conf.d
# 029 (FR-003, R2): the release this image was built from — `version` on every proxy access line (deploy/Caddyfile).
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION
# D3 P6: deploy.sh reads the release from the image itself - no checkout on the host.
LABEL org.opencontainers.image.revision=$APP_VERSION org.opencontainers.image.title=clinic-web

EXPOSE 80 443
# D3 P4: picks EDGE_MODE (caddy | proxy) and starts Caddy.
ENTRYPOINT ["/usr/local/bin/web-entrypoint.sh"]
CMD []
