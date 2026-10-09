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

USER node
EXPOSE 5000
CMD ["node", "dist/server.js"]
