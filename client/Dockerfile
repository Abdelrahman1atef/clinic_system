# syntax=docker/dockerfile:1.7
# 026 (R21, FR-029, FR-030): the web image — a static build served by Caddy (automatic TLS, the SPA fallback and
# the maintenance page live in `deploy/Caddyfile`, mounted at runtime by `deploy/compose.yaml` — this image only
# carries the compiled application). Built with this directory (`client/`) as the build context.

### ---- build ---------------------------------------------------------------------------------------------------
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# The API is always reached through the same origin's reverse proxy in every deployed environment (D1).
ENV VITE_API_URL=/api/v1
RUN npm run build

### ---- runtime --------------------------------------------------------------------------------------------------
FROM caddy:2-alpine AS runtime
COPY --from=build /app/dist /srv

EXPOSE 80 443
