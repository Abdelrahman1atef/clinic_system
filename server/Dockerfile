# syntax=docker/dockerfile:1.7
# 026 (R21, FR-029, FR-030): the API image — Node pinned to the version in .nvmrc, no development dependencies in
# the runtime stage, an unprivileged user. Production CLIs (bootstrap, demo-clinic, storage-copy, verify-restore,
# communication-tick, campaign-tick) live under src/cli/ so they compile into dist/cli/*.js and ship in this same
# image — run with `docker compose exec api node dist/cli/<name>.js …`.
#
# Built with this directory (`server/`) as the build context (`deploy/compose.yaml`: `context: ./server`).

### ---- build ---------------------------------------------------------------------------------------------------
FROM node:24-alpine@sha256:8a32c8cf649a49915a66e81e7a609223c708d0adabf288ee3f4077d765542f85 AS build
WORKDIR /app
# Prisma's query engine needs libssl on Alpine.
RUN apk add --no-cache openssl
COPY package.json package-lock.json ./
# The schema must be present before `npm ci` (its postinstall runs `prisma generate`).
COPY prisma ./prisma
# Explicit fetch retries and a per-request timeout. On 2026-12-16 this step stalled with no output for 33 minutes inside the
# e2e job's docker build and was killed by the job's budget (run 49847577180, job 153602563577); npm's defaults wait far
# longer than any build should, and a stall that says nothing for half an hour is worse than one that fails in a minute.
#
# #341: those flags bound one request, not the install, and on 2026-12-20 this line sat for the e2e build phase's whole 900s
# budget (run 50666216279, job 156340797737: `#31 [api build 6/10] RUN npm ci`, then nothing for fifteen minutes). `timeout`
# bounds the step itself, so a registry that stops answering fails the build in five minutes and says which line did it. The
# bound is 300s against a whole observed build of 79-119s for both images.
#
# #672: the wall's length was right and its count was not. On 2026-12-24 it fired on three trees with nothing wrong with them
# (#667's build at 13:34, master's publish at 15:32 - job 159537716371, `build 6/10`, at 300.2s - and once more), so the
# install now gets two attempts of 300s each, in `scripts/npm-ci-retry.sh`. The rule, its reasons and its test live there;
# `server/scripts/npm-ci-retry.sh` is the same bytes, because this image's build context is `server/` and the script lives at
# the repository root. `server/tests/architecture/image-install-retry.test.ts` keeps the wiring: every install in every image
# goes through the script, and one image's worst case - two attempts per install - still fits the e2e build phase's budget.
COPY --chmod=755 scripts/npm-ci-retry.sh /usr/local/bin/npm-ci-retry
RUN npm-ci-retry npm ci --fetch-retries=5 --fetch-timeout=120000
COPY tsconfig.json tsconfig.test.json ./
COPY scripts ./scripts
COPY src ./src
RUN npm run build

### ---- runtime --------------------------------------------------------------------------------------------------
FROM node:24-alpine@sha256:8a32c8cf649a49915a66e81e7a609223c708d0adabf288ee3f4077d765542f85 AS runtime
ENV NODE_ENV=production
WORKDIR /app
RUN apk add --no-cache openssl
COPY package.json package-lock.json ./
# Kept in the final image: the `migrate` compose service runs `prisma migrate deploy` from this same image, and a
# fresh `npm ci --omit=dev` here regenerates the Prisma client without carrying the build stage's dev dependencies.
COPY prisma ./prisma
# #672: the same two bounded attempts as the build stage, and the cache is cleaned only after an install that finished.
COPY --chmod=755 scripts/npm-ci-retry.sh /usr/local/bin/npm-ci-retry
RUN npm-ci-retry npm ci --omit=dev --fetch-retries=5 --fetch-timeout=120000 && npm cache clean --force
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
# D3 P8: an image-level liveness probe for runtimes that read it (plain `docker run`, Swarm, Nomad); Compose and Kubernetes bring their own
# (readiness is GET /health/ready, which also checks the database, Redis and storage - a slow dependency must not restart a live process).
# A `worker` process answers on WORKER_HEALTH_PORT, or - with none set - has nothing to probe and reports healthy.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3   CMD node -e "const w=process.env.PROCESS_ROLE==='worker';const p=w?process.env.WORKER_HEALTH_PORT:(process.env.PORT||5000);if(!p||p==='0')process.exit(0);require('http').get('http://127.0.0.1:'+p+'/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"
CMD ["node", "dist/server.js"]
