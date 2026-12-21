# syntax=docker/dockerfile:1.7
# 026 (R20, FR-024–FR-028, contracts/operations.md): the backup/restore image. It carries three things: Postgres
# client tools (`pg_dump`/`pg_restore`/`psql`), `age` + `rclone` + `curl` for encryption/upload/heartbeat, and the
# compiled server (`dist/` + the Prisma client) so `restore.sh` can run `verify-restore` itself after a restore.
#
# The client is `postgresql16-client`. This Alpine release no longer packages a 15.x client, and `pg_dump`/
# `pg_restore` are forward-compatible, so that was the documented, supported pairing against a 15 server; since the
# harness moved to 16 the two are the same major, and the same argument keeps a 17+ server workable without a new
# image.
#
# Scheduled by `crond` (`crontab`, hourly) — `backup.sh`/`restore.sh` are also run directly with
# `docker compose exec backup <script>`.
#
# Built with the repository root as the build context (`deploy/compose.yaml` backup service: `context: ..`,
# `dockerfile: deploy/backup/Dockerfile`) — unlike the api/web images, it needs both `server/` and this folder.

### ---- build the server (same two stages as server/Dockerfile) ------------------------------------------------
FROM node:24-alpine@sha256:8a32c8cf649a49915a66e81e7a609223c708d0adabf288ee3f4077d765542f85 AS build
WORKDIR /app
RUN apk add --no-cache openssl
COPY server/package.json server/package-lock.json ./
COPY server/prisma ./prisma
# Same fetch retries and timeout as `server/Dockerfile`: same registry, same silence when it stalls.
# #341: and the same overall bound - the per-request timeout does not bound the install.
RUN timeout -k 15 300 npm ci --fetch-retries=5 --fetch-timeout=120000; code=$?; \
    if [ "$code" -eq 124 ] || [ "$code" -eq 137 ] || [ "$code" -eq 143 ]; then \
      echo "npm ci did not finish within 300s: the package registry stalled (#341)" >&2; \
    fi; \
    exit "$code"
COPY server/tsconfig.json server/tsconfig.test.json ./
COPY server/scripts ./scripts
COPY server/src ./src
RUN npm run build

### ---- runtime: postgres client + age + rclone + curl + the compiled server -----------------------------------
FROM node:24-alpine@sha256:8a32c8cf649a49915a66e81e7a609223c708d0adabf288ee3f4077d765542f85
RUN apk add --no-cache openssl postgresql16-client age rclone curl bash
WORKDIR /app
COPY server/package.json server/package-lock.json ./
COPY server/prisma ./prisma
RUN timeout -k 15 300 npm ci --omit=dev --fetch-retries=5 --fetch-timeout=120000; code=$?; \
    if [ "$code" -eq 124 ] || [ "$code" -eq 137 ] || [ "$code" -eq 143 ]; then \
      echo "npm ci --omit=dev did not finish within 300s: the package registry stalled (#341)" >&2; \
    fi; \
    [ "$code" -eq 0 ] && npm cache clean --force; \
    exit "$code"
COPY --from=build /app/dist ./dist

COPY deploy/backup/backup.sh /backup.sh
COPY deploy/backup/restore.sh /restore.sh
# T071-01: the same-device guard, run by backup.sh before anything is dumped.
COPY deploy/backup/target-guard.sh /target-guard.sh
# T071-01: the documents half of a restore, decrypting the encrypted mirror.
COPY deploy/backup/restore-documents.sh /restore-documents.sh
# T038-01: the recovery step, run before a restore - proves a key opens the newest backup in a target.
COPY deploy/backup/check-key.sh /check-key.sh
# T036-01: the recovery-point manifest's non-database half, run by backup.sh from `/` beside the scripts.
COPY deploy/backup/manifest.mjs /manifest.mjs
# D3 P7: runs as the image's non-root `node` user (uid 1000, the same as the API, so it reads the documents volume the API wrote).
# BusyBox crond reads the crontab named after the user it runs as; the directories below are where a fresh named volume takes its owner
# from (restore --files /restored, a local backup remote /backups, the private key folder a restore reads /keys).
COPY deploy/backup/crontab /etc/crontabs/node
RUN chmod +x /backup.sh /restore.sh /target-guard.sh /restore-documents.sh && mkdir -p /uploads /restored /backups /keys && chown node:node /uploads /restored /backups /keys
USER node

# D3 P6: named and labelled like the api and web images.
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION
LABEL org.opencontainers.image.revision=$APP_VERSION org.opencontainers.image.title=clinic-backup

# The same image is a long-lived crond service (compose) or a one-off job: `docker run <image> /backup.sh [--daily]`.
CMD ["crond", "-f", "-l", "2", "-c", "/etc/crontabs"]
