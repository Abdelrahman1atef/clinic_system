# 18 — Package D3: deploy on any compatible host (owner request and approval 2026-11-01)

The owner asked on 2026-11-01 for the system to be deployable on any compatible provider, not tied to one host or one hosting
style, and approved this plan the same day. It extends the D3 line in `17-finish-plan-2026-10-31.md` (Phase 2).

**Builder:** clinic-system-6f. P1 is Lane 3: the planner reviews it before the merge. P2–P9 are Lane 2.
**When:** after B2–B4 and D1/D2. Order: P2 → P3 → P4/P5 → P6/P7 → P1 → P8/P9.
**Each part:**
- its own `bugfix/d3-<slug>` branch;
- the regression test written first;
- the default behaviour unchanged: today's single-VM compose keeps working with no new settings.

## Why: what ties the deployment to one shape today (read-only code audit, 2026-11-01)

| # | Tie | Where |
|---|---|---|
| 1 | The bypass role uses the `BYPASSRLS` attribute, and the migrations' data steps need a superuser or a `BYPASSRLS` owner. Managed PostgreSQL usually gives neither (Azure only on 16+). Re-running `ALTER ROLE … NOSUPERUSER` as a non-superuser may fail | `server/prisma/roles.sql`, `server/src/cli/db-roles.ts`, the 94 `tenant_isolation` policies, data steps such as `20261029170000_prescriptions_speed` |
| 2 | Redis: host, port, password and db only; no URL, TLS or ACL user | `server/src/config/redis.ts`, `server/src/shared/queue.ts` |
| 3 | Every API process starts all 10 BullMQ workers and schedulers, plus `provisionAllOrganizations` at boot; no switch | `server/src/server.ts` |
| 4 | Caddy assumes it ends TLS on 80/443 (on-demand certificates on a local volume) and has no `trusted_proxies`. Behind a load balancer or Cloudflare it loops HTTP → HTTPS, and rate limits, audit IPs and `PLATFORM_ALLOWED_IPS` see the proxy's address | `deploy/Caddyfile` |
| 5 | The web image cannot run on its own: its Caddyfile and maintenance page are host-mounted, and the landing site's `PUBLIC_*` URLs are baked in at build | `deploy/web.Dockerfile`, `deploy/compose.yaml` |
| 6 | Images: `ghcr.io/` is hard-coded; the default tag is `latest`, which is never pushed; the backup image is never published (it is built on the server from a full git checkout) | `deploy/compose.yaml`, `deploy/scripts/deploy.sh` |
| 7 | Backups: crond inside a root container; the daily copy depends on the UTC hour being 02; logs go to `/proc/1/fd` | `deploy/backup/*` |
| 8 | Production refusals assume Caddy and file mounts: `TLS_ASK_TOKEN` is always required | `server/src/config/env.ts` |
| 9 | Small gaps: no image `HEALTHCHECK`; no `stop_grace_period`, so the drain can outlast Docker's 10 s; S3 takes static keys only; one mixed `.env` | `server/Dockerfile`, `deploy/compose.yaml`, `shared/storage.ts`, `deploy/env.production.example` |

**Already portable, reused:**
- the `FileStorage` port (local disk or any S3-compatible store);
- `/health` (liveness) and `/health/ready` (database, Redis and storage);
- stdout JSON logs;
- transaction-local `set_config`, which is pooler-friendly;
- three separate database URLs;
- `upsertJobScheduler`, which is idempotent across processes;
- the five tick CLIs;
- `/internal/tls-ask`.

## The parts

**P1 — Managed PostgreSQL without a superuser or `BYPASSRLS` (Lane 3)**
- Add a NOLOGIN group role `clinic_rls_bypass`. `clinic_bypass` and the migration owner are members of it; `clinic_app` never is.
- One migration adds a second **permissive** policy beside each of the 94 existing ones. The existing ones stay untouched:
  `CREATE POLICY "rls_bypass" ON <table> AS PERMISSIVE FOR ALL TO clinic_rls_bypass USING (true) WITH CHECK (true)`.
  - Permissive policies combine with OR: members see every row, and everyone else is still held to `tenant_isolation`.
  - This works under `FORCE ROW LEVEL SECURITY` on any managed service.
  - Rollback file: drop the 94 `rls_bypass` policies.
- `roles.sql` / `db-roles.ts`:
  - create the group role and grant the memberships;
  - touch `BYPASSRLS` or `SUPERUSER` only when the current user is a superuser, since a non-superuser may not name them;
  - from now on the policy is the one bypass mechanism, so `clinic_bypass` drops the attribute where the database allows.
- `rls-check` and an architecture test: every table under forced RLS has both `tenant_isolation` and `rls_bypass`, so a new table
  can't miss either.
- `assertApplicationRoleIsSafe` (`server/src/config/db.ts`) and `rls-check` also refuse `clinic_app` being a member of
  `clinic_rls_bypass`, directly or inherited.
- `restore.sh` runs `db-roles` **before** `pg_restore` as well as after. Roles are not in a dump, and a policy
  `TO clinic_rls_bypass` cannot be restored until the role exists.
- Tests:
  - the isolation and rls folders run as a non-superuser owner (`CREATEROLE`, `CREATEDB` only, like a managed service);
  - the migration data-step replays;
  - a refusal test when `clinic_app` is made a member;
  - the policy-pair architecture test.

**P2 — Redis anywhere (folds in OPS-10)**
- Accept `REDIS_URL` (`redis://` or `rediss://`), or the existing `REDIS_HOST` / `PORT` / `PASSWORD` / `DB`, plus
  `REDIS_USERNAME` and `REDIS_TLS_CA_FILE`.
- One connection builder serves both `config/redis.ts` and `shared/queue.ts`.
- At start-up, warn when `maxmemory-policy` is not `noeviction`. BullMQ needs it, and managed Redis often defaults to eviction.

**P3 — Process roles**
- `PROCESS_ROLE=all | api | worker`, default `all` (today's behaviour).
  - `api`: HTTP only.
  - `worker`: the 10 workers and schedulers, plus `provisionAllOrganizations`, `recoverQueued`, the heartbeat, and a small
    `/health` on `WORKER_HEALTH_PORT` for platforms that probe a port.
- Graceful shutdown per role.
- Set `stop_grace_period: 30s` in compose.
- An optional overlay `compose.split.yaml` defines an `api` service and a `worker` service.

**P4 — Edge modes**
- `EDGE_MODE=caddy | proxy`, default `caddy`.
  - `caddy`: today's behaviour.
  - `proxy`: a provider load balancer, an ingress or Cloudflare ends TLS. Caddy serves plain-HTTP sites, `trusted_proxies` comes
    from `TRUSTED_PROXY_CIDRS`, the client IP is read from `X-Forwarded-For`, and the on-demand catch-all site is off.
- The mode is chosen with `import /etc/caddy/modes/{$EDGE_MODE:caddy}.caddy`.
- The API reads the same `EDGE_MODE` and requires `TLS_ASK_TOKEN` only with `caddy`.
- The runbook covers clinic custom domains in `proxy` mode: provider-managed certificates or Cloudflare for SaaS.

**P5 — One web image for every environment**
- Bake the Caddyfile, the mode files and the maintenance page into `deploy/web.Dockerfile`. A host mount stays an optional
  override.
- The landing site reads `PUBLIC_APP_URL` and `PUBLIC_API_URL` at runtime from `/site-config.js`, rendered by Caddy `templates`
  from the environment. The build-time snapshot keeps its fallback JSON.

**P6 — Images from any registry**
- `IMAGE_REGISTRY` (default `ghcr.io/clinic`) replaces the fixed `ghcr.io/${GHCR_OWNER}`.
- No `latest` default: the deploy refuses an empty `IMAGE_TAG`.
- The backup image is named and tagged like the others.
- `deploy/scripts/build-images.sh <tag> [--push]` builds and pushes the three images with plain Docker.
- `deploy.sh` pulls by tag and needs no git checkout; `APP_VERSION` comes from the image label.

**P7 — Backups as a job**
- `backup.sh --daily` replaces the "UTC hour = 02" test; the crontab passes it at 02:00.
- Logs go to stdout when not running under crond.
- The image runs as a non-root user.
- The same image works as a long-lived crond service (compose) or as a one-off scheduled job (a Kubernetes CronJob or a
  platform's cron).

**P8 — Configuration and probes**
- `deploy/env.production.example` is split into marked sections: runtime (api/worker), compose-only and build-only.
- `server/Dockerfile` gets a `HEALTHCHECK` on `/health`; readiness stays `/health/ready`.
- S3: when `S3_ACCESS_KEY_ID` is empty in `s3` mode, use the SDK's default credential chain (instance or workload identity).
- Document `AWS_REQUEST_CHECKSUM_CALCULATION=WHEN_REQUIRED` for strict S3-compatible stores.

**P9 — One runbook, three tested recipes**
- Rewrite `docs/operations/hosting.md` §5 as three recipes:
  - (A) one VPS, everything in compose;
  - (B) a VPS plus managed PostgreSQL, Redis and S3;
  - (C) a generic container platform: `migrate` as a pre-deploy job, `api` and `worker` as services, `web` as the edge or behind
    the ingress, `backup` as a scheduled job.
- Kubernetes manifests are written only once the owner picks a provider that needs them.

**P10 — Live hardening, moved here from D2 (planner decision 2026-11-02; both need a real Docker stack to verify)**
- SEC-08 / C7-24: give the backup container a minimal environment. `verify-restore` and `restore.sh` load `config/env`, so first
  split what a restore needs from the API's production refusals. Prove it with a live backup → restore rehearsal.
- SEC-10 remainder:
  - Caddy and backup images run as non-root;
  - base images pinned by digest;
  - a docker.sock proxy for Alloy;
  - SBOM and image scan in CI.
  Each item is verified with real `docker build` / `compose up` runs in the P9 recipes.
- Also from D1: one live `deploy.sh` run, including a forced unhealthy API that triggers the automatic revert, plus the MinIO
  127.0.0.1 bind check.

## Verification

- **P1:**
  - On a disposable Postgres 15 container whose owner role is NOT a superuser (`CREATEROLE`, `CREATEDB`):
    - `migrate` (`db-roles` → `prisma migrate deploy` → `db-roles`) succeeds and the data steps write their rows;
    - `rls-check` exits 0, and the isolation and rls folders pass;
    - `backup.sh` → `restore.sh` ends with `verify-restore: OK`.
  - Repeat once on the stock superuser container to prove no regression.
- **P2:** a Redis 7 container with TLS and an ACL user. `/health/ready` is green, and the queue and session tests pass against it.
- **P3:** `compose.split.yaml`. Each scheduled job fires once, not twice; an `api`-only process starts no worker; a SIGTERM drains
  within 30 s.
- **P4:** `EDGE_MODE=proxy` behind a second Caddy acting as the balancer and sending `X-Forwarded-For`. There is no redirect
  loop, audit rows and rate limits see the real client IP, and the admin allow-list works.
- **P5–P7:** one image tag runs in two compose environments with different URLs, and the landing links follow each environment.
  The backup runs both as `docker run … /backup.sh` and under crond.
- **Every part:** its tests, lint, typecheck and `build:check`, plus the planner's code check. P1 merges only after the planner's
  review.

## Live Docker checks (2026-11-03, branch `bugfix/d3-live-checks` from master `614c13c2`)

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | Non-root backup → restore (`deploy/backup/rehearse-local.sh`) | Passed | Image runs as `uid=1000(node)`; `REHEARSAL PASSED`, exit 0. The backup ran while 77 rows were inserted; both restore guards refused; restore into a brand-new cluster ended with `rls-check` as `clinic_app` and `verify-restore: OK` (tables, migrations, storage keys). |
| 2 | MinIO bound to 127.0.0.1 | Passed | `docker port` shows `127.0.0.1:9000` and `:9001`; `netstat` lists only 127.0.0.1; loopback health 200; the LAN address gets no answer. |
| 3 | Redis TLS + ACL | Passed | The API's own `redisConnectionOptions` / `checkEvictionPolicy` against a TLS-only Redis with `default` off: `rediss://` + CA and `REDIS_TLS=true` connect (PONG, SET, `noeviction` seen); a wrong password, the disabled default user, no CA and plain `redis://` all refuse. |
| 4 | `deploy.sh` with a forced-unhealthy API | Passed after two fixes | The bad release (API never listens) ends with exit 1, `IMAGE_TAG` back to the previous tag, and the previous API healthy. A normal deploy's pre-deploy backup and migration ran (`backup: ok …`). Defects found, fixed in this branch: (a) on a fresh host with `local-services` nothing started Postgres before the pre-deploy backup (`could not translate host name "postgres"`), and the backup role does not exist until the migration creates it, so a first deploy could never pass - `deploy.sh` now starts the bundled Postgres/Redis first and the first deploy passes `--first-deploy` (a command-line flag only, refused when `public._prisma_migrations` exists, printed as a WARNING); (b) the revert did not bring the backup service back, so a failed release's backup image kept running - it is now part of the revert. |
| 5 | `EDGE_MODE=proxy` behind a second Caddy | Passed | Outer Caddy (TLS, `tls internal`) → web in proxy mode → a stand-in API. `/` answers 200 with no redirect; the API sees `X-Forwarded-For: <client>, <outer>` and `X-Forwarded-Proto: https`; the access log's `client_ip` is the real client; a spoofed `X-Forwarded-For` from the client is dropped. With `TRUSTED_PROXY_CIDRS=192.0.2.0/24` the header is replaced by the proxy's own address (not trusted). |
| 6 | Alloy through the docker-proxy | Passed | Alloy → proxy → Docker with `NETWORKS=1`, discovery works and Loki holds the lines labelled `service=api, env=staging`. With `NETWORKS=0` discovery fails (`Unable to refresh target groups … 403`) and Loki has nothing - **`NETWORKS=1` is required, no longer a guess**. The proxy answers 200 to `GET /containers` and `/networks` and 403 to `POST /containers/create`, `exec`, `/images`, `/volumes`, `/secrets`. |
| 7 | Non-root Caddy on an old root-owned `/data` | Passed | A volume made root-owned by the old image: the entrypoint takes it over once (`caddy:caddy`), Caddy runs as uid 1000, existing files keep their content and Caddy can write. |

Not covered: the real off-site remote and key custodian (drill K1), and a multi-host load balancer.
