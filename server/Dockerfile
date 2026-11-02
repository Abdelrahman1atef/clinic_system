# syntax=docker/dockerfile:1.7
# 026 (R21, FR-029, FR-030): the API image — Node pinned to the version in .nvmrc, no development dependencies in
# the runtime stage, an unprivileged user. Production CLIs (bootstrap, demo-clinic, storage-copy, verify-restore,
# communication-tick, campaign-tick) live under src/cli/ so they compile into dist/cli/*.js and ship in this same
# image — run with `docker compose exec api node dist/cli/<name>.js …`.
#
# Built with this directory (`server/`) as the build context (`deploy/compose.yaml`: `context: ./server`).

### ---- build ---------------------------------------------------------------------------------------------------
FROM node:24-alpine AS build
WORKDIR /app
# Prisma's query engine needs libssl on Alpine.
RUN apk add --no-cache openssl
COPY package.json package-lock.json ./
# The schema must be present before `npm ci` (its postinstall runs `prisma generate`).
COPY prisma ./prisma
RUN npm ci
COPY tsconfig.json tsconfig.test.json ./
COPY scripts ./scripts
COPY src ./src
RUN npm run build

### ---- runtime --------------------------------------------------------------------------------------------------
FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
RUN apk add --no-cache openssl
COPY package.json package-lock.json ./
# Kept in the final image: the `migrate` compose service runs `prisma migrate deploy` from this same image, and a
# fresh `npm ci --omit=dev` here regenerates the Prisma client without carrying the build stage's dev dependencies.
COPY prisma ./prisma
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
# The compose `uploads` named volume mounts here; a volume's first use inherits this directory's ownership from
# the image, so the unprivileged `node` user can still read/write it (shared/storage.ts `ready()`/`put()`).
RUN mkdir -p /app/uploads && chown -R node:node /app/uploads
# 029 (FR-003, R2): the source revision this image was built from — `version` on every log line, in GET /health and
# the error-tracking release. Passed as a build arg by deploy/scripts/deploy.sh and the CI publish job; `dev` otherwise.
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION
# D3 P6: deploy.sh reads the release from the image itself - no checkout on the host.
LABEL org.opencontainers.image.revision=$APP_VERSION org.opencontainers.image.title=clinic-api

USER node
EXPOSE 5000
CMD ["node", "dist/server.js"]
