# syntax=docker/dockerfile:1.7
# 026 (R21, FR-029, FR-030) / 027 (R2): the web image — static builds served by Caddy (automatic TLS, the SPA fallback and
# the maintenance page live in `deploy/Caddyfile`, mounted at runtime by `deploy/compose.yaml` — this image only
# carries the compiled applications). Built with the REPOSITORY ROOT as the build context, because the front-end
# workspaces (client/, packages/ui/) share one root lockfile; the root `.dockerignore` keeps server/ and e2e/ out.

### ---- build ---------------------------------------------------------------------------------------------------
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY client/package.json client/package.json
COPY admin/package.json admin/package.json
COPY packages/ui/package.json packages/ui/package.json
RUN npm ci
COPY client client
COPY admin admin
COPY packages packages
# The API is always reached through the same origin's reverse proxy in every deployed environment (D1).
ENV VITE_API_URL=/api/v1
RUN npm run build -w client
RUN npm run build -w admin

### ---- runtime --------------------------------------------------------------------------------------------------
FROM caddy:2-alpine AS runtime
COPY --from=build /app/client/dist /srv/app
# 027: the operator console, served on its own host by deploy/Caddyfile.
COPY --from=build /app/admin/dist /srv/admin

EXPOSE 80 443
