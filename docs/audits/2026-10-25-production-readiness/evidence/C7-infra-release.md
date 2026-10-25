# C7 — Infrastructure, backups, observability and release engineering

Audit of `D:\Programing\Projects\clinic_system` at `75bdd10` (branch `042-production-readiness-audit`), 2026-10-25.
Static, read-only review. Nothing was built, run, deployed or restored. No `.env*` file was opened. (A `grep` over
`deploy/` printed the `UPLOAD_DIR=/app/uploads` line of `deploy/.env` and `deploy/.env.e2e`. Those files exist on
disk and are git-ignored (`.gitignore:77-78`, never in history: `git log --all -- deploy/.env*` is empty). No secret
value was printed.) Documentation claims ("verified", "drill passed") are treated as unproven unless code and a
dated record exist at this commit.

Severity: P0 blocker · P1 high · P2 medium · P3 low. Class: CONFIRMED BUG · MISSING VERIFICATION · DOC MISMATCH ·
OWNER ACTION REQUIRED · ENHANCEMENT.

---

## (a) Deployment topology

One Docker Compose project on one VM (`deploy/compose.yaml`). There are optional profiles for bundled Postgres/Redis
and MinIO, and an optional log stack (`deploy/compose.observability.yaml`).

| Service | Image / build | User | Health check | Restart | Ports to host | Volumes | Evidence |
|---|---|---|---|---|---|---|---|
| `web` (Caddy: app, admin and public sites, on-demand TLS) | `ghcr.io/<owner>/clinic-web:${IMAGE_TAG:-latest}`, built from `deploy/web.Dockerfile` on `caddy:2.11.7-alpine` (exact tag, no digest) | root (the image has no `USER`) | none | unless-stopped | 80, 443, 8443 | `Caddyfile` ro, `maintenance` ro, `caddy_data`, `caddy_config` | compose.yaml:36-77; web.Dockerfile:91-103 |
| `migrate` (one-shot: db-roles → `prisma migrate deploy` → db-roles) | the api image | node | n/a | no | none | none | compose.yaml:81-95 (command :85) |
| `api` (Express + every BullMQ worker and scheduler in-process) | `ghcr.io/<owner>/clinic-api:${IMAGE_TAG:-latest}`, built from `server/Dockerfile` on `node:24-alpine` (floating) | `node` (server/Dockerfile:42) | `GET /health/ready` every 10 s | unless-stopped | none (only reachable through Caddy) | `uploads:/app/uploads`, `./secrets:/run/secrets:ro` | compose.yaml:97-120 |
| `backup` (busybox `crond`, hourly `backup.sh`) | **always built locally** (`build:` with no `image:`), `node:24-alpine` + `postgresql16-client age rclone curl bash` | root (crond) | none | unless-stopped | none | `uploads:/uploads:ro` | compose.yaml:125-133; backup/Dockerfile:129-142; crontab:3 |
| `postgres` (profile `local-services`) | `postgres:15-alpine` (floating minor) | image default | `pg_isready` | unless-stopped | **none** (good) | `postgres_data` | compose.yaml:136-151 |
| `redis` (profile `local-services`) | `redis:7-alpine` (floating) | image default | **none** | unless-stopped | **none** (good) | `redis_data` (AOF on) | compose.yaml:153-160 (`--appendonly yes --requirepass ${REDIS_PASSWORD}` :157) |
| `minio` (profile `local-s3`, staging/E2E only) | `bitnamilegacy/minio:latest` (unpinned, legacy image) | image default | none | unless-stopped | **9000, 9001 on all interfaces** | `minio_data` | compose.yaml:167-179 (default password :173) |
| `loki` / `alloy` / `grafana` (optional) | `grafana/loki:3.6.17`, `grafana/alloy:v1.20.1`, `grafana/grafana:12.4.12` | image defaults | grafana only | unless-stopped | none (`observability` network is `internal: true`) | `loki-data`, `alloy-data`, `grafana-data`; **Docker socket mounted into Alloy** | compose.observability.yaml:32-137 (socket :60) |

No service has resource limits, `read_only`, `cap_drop`, `security_opt: no-new-privileges` or `stop_grace_period`
(grep of compose files: none). Docker does not restart an *unhealthy* container by itself. `restart: unless-stopped`
only covers exits.

**Reverse proxy (`deploy/Caddyfile`)**
- Global `on_demand_tls { ask http://api:5000/internal/tls-ask?token={$TLS_ASK_TOKEN} }` (:32-34). The API side is
  `internal.router.ts:17-38`. When `TLS_ASK_TOKEN` is empty, the API accepts any caller (`:18`).
- App site `{$SITE_ADDRESS}` (:141-143) and the catch-all `https://` with `tls { on_demand }` (:149-154) share the
  `(clinic_app)` snippet. It contains: `/internal*` → 404 (:67-70); CSP/HSTS (:75-81); `/api/*` and `/health*`, minus
  `/api/v1/platform*`, proxied with **active health checks on `/health/ready`** every 5 s (:95-106); platform paths
  → 404 (:109-112); SPA fallback (:115-119); bilingual maintenance page on 502/503/504 (:124-138).
- Admin site `{$ADMIN_ADDRESS}` (:160-209): `@denied not client_ip {$PLATFORM_ALLOWED_IPS}` → 404 (:164-167). It
  proxies only `/api/v1/platform/*` and `/health/ready` (:181-189). The API checks the same list again.
- Public site `{$PUBLIC_SITE_ADDRESS}` (:217-247) is static only and has no API proxy.
- Optional `logs.caddy` (Grafana) uses `remote_ip {$PLATFORM_ALLOWED_IPS}` (logs.caddy:20).
- Architecture tests read the Caddyfile as text (`server/tests/architecture/caddy-{platform,domains,public-site,logging,theme}.test.ts`).
  None of them runs `caddy validate`/`adapt` (NOT RUN here).

**API process (`server/src/server.ts`)**: connects to Prisma and checks that the role does not bypass RLS (:67-70).
Then it provisions organisations (:73), pings Redis (:80), starts the audit worker and nine job families (:84-125).
In production it checks that every stored sealed secret opens with the master key (:100), then listens (:127).
Graceful shutdown: drain up to 10 s, then close queues, Prisma and Redis (:44-60). Docker's default stop timeout is
also 10 s, so a slow drain can be SIGKILLed. Schedulers use BullMQ `upsertJobScheduler`, which is idempotent across
replicas (e.g. `modules/communication/communication.queue.ts:33-34`, `platform-billing.queue.ts:29`). No SSE or
WebSocket state was found. The compose file runs a single api replica.

**Health**: `GET /health` returns version (app.ts:125-128, public, so the version is disclosed). `GET /health/ready`
returns database (via `basePrisma` = `clinic_app`, config/db.ts:93-100), Redis PING and storage `ready()`
(local: mkdir + W_OK; S3: `HeadBucket`), each capped at 2 s (shared/health.ts:22-44; storage.ts:113-121,
203-210). It does not check the bypass connection, queue workers or the scheduler. The heartbeat `app.heartbeat`
(shared/log/heartbeat.ts:20-34) proves process liveness only.

---

## (b) Environment-variable reconciliation

Sources: `server/src/config/env.ts` (validated set; production refusals at :366-414), `deploy/env.production.example`,
`server/.env.example`, spec Appendix B (`docs/mvp-specification-v1.md:6222-6400`). The name lists were extracted
mechanically. Working files: `scratchpad/c7/{envts,prod_example,server_example,spec}.txt`.

| Variable(s) | env.ts | prod example | server example | Spec App. B | Note |
|---|---|---|---|---|---|
| `DATABASE_URL` | required (:114) | yes (:26) | yes | **missing** (App. B lists unused `DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASSWORD`, `API_VERSION`) | DOC MISMATCH: the spec documents variables nothing reads |
| `DB_APP_PASSWORD`, `DB_BYPASS_PASSWORD` | not read (only `cli/db-roles.ts:71-74` reads them) | yes | yes | "required in production" | go-live-checklist.md:107 says "the API refuses to start without them". False: only `db-roles` refuses |
| `LOGIN_MAX_FAILURES`, `LOGIN_LOCK_MINUTES`, `PASSWORD_RESET_TTL_MINUTES`, `AUDIT_QUEUE_CONCURRENCY`, `POW_MAX_NUMBER` | read (:120-122, :144, :271) | **missing** | missing | missing | Undocumented tunables |
| `REDIS_DB`, `META_GRAPH_VERSION`, `CACHE_BYPASS`, `APP_ADDRESS`, `ADMIN_ADDRESS` | read | yes | partly | **missing** | |
| `MFA_ENFORCE_PRIVILEGED` | forced true in production (:257) | missing | — | yes | OK |
| `APP_VERSION` | read (:95-105) | deliberately absent (build arg) | — | yes | OK |
| `LOG_DRILL_TOKEN`, `LOKI_QUERY_URL`, `S3_TEST_ENDPOINT` | read | missing | missing | first two yes | Drill and test only. OK |
| `SELLER_NAME_AR/VAT/CR/ADDRESS/CITY` | read with **placeholder defaults** (:299-304) | present but empty | missing | yes (one line) | An empty value falls back to placeholder `300000000000003` (see C7-21) |
| `PAYMENT_GATEWAY`, `PAYMENT_WEBHOOK_SECRET`, `ALLOW_SANDBOX_BILLING`, `EINVOICE_*`, `TENANT_*`, `APP_BASE_DOMAIN`, `TLS_ASK_TOKEN`, `SERVICE_NAME`, `LOG_FORMAT` | read | yes | **missing** in `server/.env.example` | yes | Dev example is incomplete (dev defaults apply) |
| `BACKUP_AGE_RECIPIENT`, `BACKUP_REMOTE`, `BACKUP_HEARTBEAT_URL` | not read (backup.sh) | yes, all **empty** (:125-127) | yes | yes | Heartbeat is optional in code (backup.sh:78-80) |
| rclone remote configuration (`RCLONE_CONFIG` / `RCLONE_CONFIG_*`) | — | comment only (:128-129) | — | — | Compose mounts no rclone.conf (compose.yaml:125-133). The operator must invent it |
| `OBSERVABILITY`, `LOGS_HOST`, `LOG_RETENTION_DAYS`, `GRAFANA_*`, `LOG_DAILY_BUDGET_MB`, `LOG_MAX_*` | — | yes (`OBSERVABILITY=false`, `GRAFANA_ALERT_EMAILS=` empty) | — | yes except `OBSERVABILITY` | Default config produces no alerts (C7-02) |
| `SITE_ADDRESS`, `IMAGE_TAG`, `GHCR_OWNER`, `POSTGRES_*`, `MINIO_*`, `PUBLIC_SITE_ADDRESS`, `PUBLIC_SIGNUP_ENABLED`, `PUBLIC_SUPPORT_*` | — | yes (`IMAGE_TAG=latest` :10) | — | **missing** | Compose and build-arg only |
| `ADMIN_URL` | required non-empty in production (:386) | `http://localhost:5174` (:142) | — | `https://admin…` | The production template ships a dev value that passes the refusal (C7-27) |
| `PLATFORM_ALLOWED_IPS` | required in production (:389) | empty (:144) | — | "space-separated (feeds Caddy)" | deployment.md:187 says "space- **or comma**-separated". Commas break Caddy (C7-16) |
| `TLS_ASK_TOKEN` | required only with `TENANT_SUBDOMAINS` (:409) | "REQUIRED with clinic addresses" | — | "optional" | Custom domains alone leave it optional (C7-25) |
| `SEED_ADMIN_PASSWORD`, `DEMO_PASSWORD`, `OWNER_PASSWORD_FILE`, `DB_NESTED_QUERY_LOG` | read directly outside env.ts (scripts/CLIs, config/db.ts) | no | `SEED_ADMIN_PASSWORD` only | no | CLI only |

**Production refusals present** (env.ts:366-414; skipped entirely when `APP_ENV != production`, :367):
- `JWT_SECRET` must be at least 32 characters and not a known example.
- `CLIENT_URL` must be set.
- `COOKIE_SECURE` must be true.
- `REDIS_PASSWORD` must be set.
- `PLATFORM_JWT_SECRET` must be set, at least 32 characters (:322) and different from `JWT_SECRET` (:325).
- `ADMIN_URL` and `PLATFORM_ALLOWED_IPS` must be non-empty.
- `PLATFORM_MASTER_KEY_FILE` must be set (existence is checked at boot, server.ts:100).
- `DATABASE_BYPASS_URL` must be set.
- `PUBLIC_CHALLENGE_SECRET` must be at least 32 characters.
- The sandbox gateway is refused unless `ALLOW_SANDBOX_BILLING`.
- `PAYMENT_WEBHOOK_SECRET` must be at least 32 characters when a gateway is set.
- `TLS_ASK_TOKEN` must be at least 32 characters with subdomains.
- The application role must not bypass RLS (server.ts:70, config/db.ts:156+).

A wildcard `CORS_ORIGINS=*` is not honoured: origins are matched exactly (security.middleware.ts:10-18, :116-127).
`DEV_QUICK_LOGIN` mounts only with an explicit `NODE_ENV=development` (modules/dev/dev.constants.ts:18-19).

**Not refused in production**:
- `log`/`none` channel drivers.
- Missing SMTP: mail is dropped silently (mailer.ts:85-87).
- Placeholder `SELLER_*`.
- `localhost`/`http:` origins.
- `IMAGE_TAG=latest`.
- `DEV_QUICK_LOGIN=true` together with an operator-set `NODE_ENV=development`.

**How secrets reach containers**:
- Plain-text `deploy/.env` through `env_file:` for `migrate`, `api` and `backup` (compose.yaml:86, :99, :130). The
  backup container therefore receives every secret, including the JWT secrets and webhook secrets.
- The master key is a bind mount of the whole `deploy/secrets` folder into `api` (compose.yaml:104). That folder is
  the same one deployment.md:215 uses for `grafana_admin_password`.
- A Docker secret is used only for Grafana (compose.observability.yaml:106-107, :135-137).
- The age **public** key sits in `.env`. Custody of the private key is unassigned (go-live C2 unticked).
- The master key backup is owner-only (deployment.md:195; go-live G).

---

## (c) Backup and restore assessment (release gate)

**What exists**
- Hourly cron (`crontab:3`) runs `backup.sh`:
  - `pg_dump -Fc` as `DATABASE_BYPASS_URL` (`clinic_bypass`, BYPASSRLS; backup.sh:13-14, :32).
  - A row-count and migration manifest via `psql` (:36-53).
  - Both files `age`-encrypted to `BACKUP_AGE_RECIPIENT` (:55-56).
  - Upload with `rclone copyto` to `hourly/` (:58-59), plus `daily/` when the UTC hour is 02 (:61-65).
  - With local storage only, `rclone copy /uploads → files/` **unencrypted, never deleted** (:68-70).
  - Retention: `rclone delete --min-age 48h hourly/` and `35d daily/` (:75-76).
  - Optional heartbeat `curl` (:78-80).
- `restore.sh` takes `<dump> --key --target`. It fetches, decrypts, runs `pg_restore --clean --if-exists --no-owner`
  into the target (:59), then `verify-restore` with `DATABASE_URL` and `DATABASE_BYPASS_URL` both set to the target
  (:68), and prints the elapsed time.
- `verify-restore.ts` compares exact per-table counts (:62-71), the applied migrations (:75-79) and every
  document/image key against the restoring environment's storage (:39-57).
- A static regression test, `server/tests/architecture/backup-role.test.ts` (AUD-07), checks the role and target
  wiring by regex only.
- CI job `backup-restore` (ci.yml:285-386) does a full round trip on a fresh compose stack. It restores into **the
  same Postgres cluster** (`createdb clinic_restored`, :376-382). The database holds only one bootstrapped
  organisation and **no documents**.

**Stated targets**: spec §3 O8 (`docs/mvp-specification-v1.md:356-363`) sets data loss ≤ 1 h on a single server
(≤ 15 min with managed PITR) and recovery ≤ 4 h. FR-024 requires "one consistent snapshot". FR-025 requires the
deployment guide to require bucket versioning when documents are in a bucket. FR-028 requires a round trip on every
default-branch run (specs/026-pilot-readiness/spec.md:650-662).

**Measured**

| Item | Evidence | Status |
|---|---|---|
| RPO (DB, bundled) | Hourly schedule (crontab:3) → design RPO ≤ 1 h + run time. No measurement. When the remote fails, RPO grows until someone notices, and the heartbeat is optional | **Not measured** |
| RPO (documents) | Local: hourly mirror. S3: **no backup by code** (backup.sh:68). Relies on provider versioning that no doc requires (deployment.md §5 :124-139 never mentions versioning; backup-restore.md:19-20 only "rely on") | **Undefined for S3** |
| RTO | Only one round trip recorded: T047, 2026-10-11, **before RLS (028)**, a 2-organisation / 6-audit-row dev database in the same cluster, 5 s (specs/026-pilot-readiness/tasks.md:388-400). Drill log empty (backup-restore.md:100-102). Status report: "proves the mechanism, not the RPO/RTO numbers" (docs/status-report.md:383-385). Console restore-drill rows are self-attested DB rows (platform-lifecycle.service.ts:87-92) and can't be inspected offline | **Not measured at HEAD** |
| Post-RLS round trip | AUD-07 fix `cca4b8b` (2026-10-20) is static-tested only. The audit says "pg_dump as the bypass role was verified locally" and that the CI drill was not run (docs/audits/2026-10-19-project-audit.md:400). CI has been off since 2026-10-18 (docs/owner-actions.md:10) | **Not verified** |

**Defects found** (detail in section g):
- C7-06: the manifest is taken from a different snapshot than the dump, so verification gives false negatives.
- C7-07: the backup image is never rebuilt or published, so fixes don't ship and verification drifts.
- C7-08: inside the backup container, verify checks the wrong upload path, and no runbook step restores files.
- C7-09: restore into a fresh cluster probably aborts on missing roles before verification runs.
- C7-10: restore has no guard against a non-empty target.
- C7-03: the backups can be deleted by the server itself.
- C7-04: S3 documents have no backup.
- C7-18: AUD-10, unencrypted documents.
- C7-19: deleted-tenant data lives on in backups.
- C7-05: key custody is unassigned.

Restore is **not** proven for an empty, isolated environment at this commit. Per the rubric, an untested restore is
P1 and blocks production.

---

## (d) Observability and alerting inventory

| Capability | State | Evidence |
|---|---|---|
| Structured JSON logs, levels, service/env/version | Present | config/env.ts:136-142; config/logger.ts; logging.md |
| Redaction | Present (key and value patterns, Luhn); tests exist, NOT RUN | shared/redact.ts; tests/observability/redaction.test.ts |
| Correlation id | Request context; Caddy strips the client-sent `X-Request-Id` (Caddyfile:100, :183); proxy line carries the API's id (:58) | middleware/request-context.middleware.ts |
| Access log | Route pattern only, no query string (API); proxy replaces the query with `?…` (Caddyfile:48) | access-log.middleware.ts:13-28 |
| Error tracking | Optional `ERROR_TRACKING_DSN`, **empty in template**; `beforeSend` redacts | error-tracking.ts:17-37; env.production.example:119 |
| Heartbeat | `app.heartbeat` every 60 s from the API process only | shared/log/heartbeat.ts:20-34 |
| Log stack | Optional, **`OBSERVABILITY=false` by default** | env.production.example:91; deploy.sh:47-64 |
| Alert rules (Grafana-managed) | `obs-error-spike`, `obs-5xx-ratio`, `obs-signin-burst`, `obs-logs-stopped` (absent heartbeat 10 min; exec error → Alerting), `obs-dependency-failing`, `obs-process-crash`, `obs-volume-budget` | grafana/provisioning/alerting/rules.yaml:18, 59, 100, 133-156, 166, 199, 232 |
| Alert routing | One e-mail contact point, provisioned **only when `GRAFANA_ALERT_EMAILS` is set**; sent through the app's own SMTP | contact-points.yaml:6-15; policies.yaml; entrypoint.sh:37-42; compose.observability.yaml:100-105 |
| Missing alerts | Backup failure (`backup_failed` is only a log line, backup.sh:26), disk space, certificate/ACME failure, Postgres/Redis down (only indirectly via 5xx), queue backlog / failed jobs, readiness 503, `mail.not_configured` | rules.yaml (7 rules only) |
| Off-host monitoring | **None in repo**. Uptime monitor and backup heartbeat are owner items (go-live D1/D2 unticked; owner-actions.md:30-32). Grafana runs on the same host, so a host outage produces no alert | go-live-checklist.md:42-43 |
| Alert delivery drill | Agent-reported staging drill on 2026-10-18 at 029 (Mailpit sink): "all seven rules have now fired and e-mailed" (specs/029-production-observability/quickstart.md:104, :118-125). **Not repeated at HEAD or on any production-like host.** `log-drill` proves logging only (synthetic `drill.error` is excluded from alerts; logging.md:266-283) | — |
| SLOs | **None defined** (grep: no SLO in docs). Only the O11 latency budgets (spec :374-379) and support response times (support.md:46-47: Critical "within 15 minutes", impossible without paging) | — |
| Queue visibility | `REGISTERED_QUEUES` omits `trials` and `subscription-billing` (shared/queue.ts:21), so these are missing from heartbeat counts and console *Retry failed* | — |
| Short-lived containers | Alloy misses `docker compose run --rm` jobs under ~15 s, so the migrate step's lines from `deploy.sh` are not in Loki | docs/todo-later.md:310-311 |
| Docker socket | Mounted `:ro` into Alloy. The comment "Read-only: list containers and read their output, nothing else" is wrong: `:ro` does not restrict Docker API calls | compose.observability.yaml:59-60 |

---

## (e) Release and rollback gate assessment (`deploy/scripts/deploy.sh`, `rollback.sh`)

| Gate | Present? | Evidence |
|---|---|---|
| Migrate first, as its own checked step | **Yes** | deploy.sh:98-99 (`compose run --rm --no-deps migrate \|\| abort`) |
| db-roles before and after migrations | Yes | compose.yaml:85 |
| Immutable artefact (digest) | **No.** Tag string only; `IMAGE_TAG=latest` default (compose.yaml:30, :52; env.production.example:10) | |
| Tag must have passed CI | **No check** | deploy.sh:20-111 |
| Pull failure fatal | **No**: `compose pull … 2>/dev/null \|\| echo "pull skipped"` (:87). Compose then **builds the missing image from the local checkout** under that tag (services carry `build:`) | compose.yaml:23-30, :37-52 |
| Pre-deploy backup | **No** | — |
| Health gate / smoke test after `up -d api` | **No**: `compose up -d api \|\| abort` (:101) returns once the container starts, not when it is ready | — |
| Automatic revert on failure | **No**: `abort()` only rewrites `IMAGE_TAG` in `.env` (:89-96). It does not restart the previous release, whose container `up -d` already replaced | — |
| Rollback | `rollback.sh` re-runs `deploy.sh <.release-previous>` (rollback.sh:15-22) and re-runs the **old** migrate against the newer schema | release-rollback.md:60-76 |
| Expand/contract guard | `check-migration-safety.mjs` flags DROP/RENAME/TYPE/SET NOT NULL unless `-- rollback-safe:` (:18-27). It does **not** flag `ALTER TYPE … ADD VALUE` (10 migrations add enum values, 4 annotated "additive enum value … rollback-safe"), `RENAME VALUE` or `DROP TYPE` | prisma/migrations/*; C7-12 |
| Non-additive rollback (035) | Manual SQL `prisma/rollback/20261022100000_identity_memberships.sql` (identity.md:30-42), not wired into rollback.sh | |
| `identity-check` before/after | Manual (identity.md:21-27; go-live L) | — |
| `rls-check` after deploy | Manual (deployment.md:117-120) | — |
| Deploy config versioned with the tag | **No**: Caddyfile and compose are read from the server's checkout (compose.yaml:71), not from the image tag | — |
| Backup image updated on deploy | **No**: `compose up -d backup` (:105) never rebuilds | C7-07 |

**Contradictions**:
- incident-response.md:111-117 says a failed deploy "does not cause an outage" and "the previous api/web containers
  [are] still running". deploy.sh:101 plus abort() :89-96 show that is false for an API that fails after starting
  or during start.
- release-rollback.md:17 says "`master` only receives commits whose checks passed". That contradicts
  go-live-checklist.md:87-90 (the gate is procedural only), owner-actions.md:10 (CI disabled since 2026-10-18) and
  AGENTS.md:114.
- release-rollback.md:73-74 says "rolling back never needs a database restore — the previous release's code simply
  ignores whatever the newer release's migration added". This is not true for enum values a newer release has
  written (C7-12).
- identity.md:36 calls `rollback.sh <previous tag>`, but the script takes no argument (rollback.sh:5).
- deployment.md:164-172 writes the bootstrap password file on the **host** `/tmp` and passes the path to
  `docker compose exec`, where that path doesn't exist. CI does it correctly inside the container (ci.yml:360).

Rollback rehearsal evidence: T042 local smoke on 2026-10-11 (026). Nothing since 028/034/035/039.
**NOT VERIFIED at HEAD.**

---

## (f) CI assessment (`.github/workflows/ci.yml`)

- **Triggers**: `push`, `pull_request`, nightly `schedule` (:3-9). There is **no `workflow_dispatch`**, which
  contradicts docs/audits/2026-10-19-project-audit.md:400 and CLAUDE.md:312 ("backup-restore (workflow_dispatch)").
- **Enabled?** The owner says the workflow was disabled on GitHub on 2026-10-18 (owner-actions.md:10;
  todo-later.md:328-330). This can't be verified offline. It means AUD-07/AUD-08 fixes (2026-10-20), and every
  feature 029-041 commit, have no CI run or published images.
- **Jobs**:
  - `lint-types`, `server-test` ×3, `client-test` ×4, `ui-test`, `admin-test`.
  - `migrations`: `migrate deploy` to an empty DB, `migrate diff --exit-code` drift check, migration safety (:157-191).
  - `audit`: `npm audit --omit=dev --audit-level=high` for both lockfiles (:194-214).
  - `build`: server/client builds, bundle budget, both images without push (:218-248).
  - `e2e`: Playwright on the built compose stack (:255-279).
  - `backup-restore`: master and nightly only (:285-386).
  - `publish`: master, `needs: [lint-types, server-test, client-test, migrations, audit, build, e2e]` (:390-424).
- **Gaps**:
  - `publish` does not need `ui-test`, `admin-test` or `backup-restore` (:392).
  - Actions are pinned by major tag, not SHA (`actions/checkout@v4`, `docker/build-push-action@v6`, …).
  - No top-level `permissions:`. Only `publish` declares any (:394-396).
  - `concurrency: cancel-in-progress` on `ci-${{ github.ref }}` cancels an in-flight master `publish` when a new push
    lands (:11-13).
  - `check-migration-safety` diffs `origin/master...HEAD` (check-migration-safety.mjs:46, :68), so it is a no-op on
    master pushes.
  - No `landing` test run (only the build inside the web image).
  - No image signing/SBOM or digest recording. Tags are `:${{ github.sha }}` (:414, :422).
  - The backup image is never published.
- **Deploy linkage**: none. `deploy.sh` accepts any tag. Direct pushes to master without PRs (owner decision) mean
  branch protection can't gate. The only gate is the AGENTS.md:114-135 local gate, which has **no npm audit, no
  image build, no e2e and no backup drill**.
- **Last CI evidence in repo**: commit `db05f63` (026) — e2e green, server shard 1 red on known flakes
  (docs/status-report.md:337-342).

---

## (g) Findings

Each finding lists: ID · title · severity · class · impact · failure scenario · file:line · requirement · existing
test · confidence · minimal fix · regression test/drill · owner · blocks production.

### P1 — high

**C7-01 · Restore is not proven at HEAD (post-RLS) into an empty, isolated environment; RTO and RPO are unmeasured**
- **Severity / class**: P1 · MISSING VERIFICATION.
- **Impact**: nobody knows whether a production backup can be turned back into a working system, or how long that
  takes.
- **Scenario**: disk loss on the single VM. The operator runs restore.sh for the first time during the incident and
  hits C7-06/C7-08/C7-09 failures with no rehearsed path.
- **Evidence**:
  - The only round trip is from 2026-10-11, pre-RLS, 2 organisations (specs/026-pilot-readiness/tasks.md:388-400).
  - Drill log empty (backup-restore.md:100-102). Go-live C3 unticked (go-live-checklist.md:36).
  - CI drill not run since the fix (owner-actions.md:13; audit :400). The CI drill restores into the same cluster
    with no documents (ci.yml:376-382).
- **Requirement**: spec §3 O8 (:356-363); FR-027/FR-028; go-live C3; pilot-exit criterion 4.
- **Existing test**: tests/cli/verify-restore.test.ts (unit, NOT RUN); CI job (not run).
- **Confidence**: high.
- **Minimal fix**: run drill K1 (section k) on a separate VM with the real key holder. Record date, elapsed time and
  result in backup-restore.md and in the console. Re-enable CI so `backup-restore` runs nightly.
- **Regression**: quarterly drill (L19); CI nightly job.
- **Owner**: platform owner + key holder. **Blocks production: yes.**

**C7-02 · No alerting by default and no off-host monitoring**
- **Severity / class**: P1 · OWNER ACTION REQUIRED + ENHANCEMENT.
- **Impact**: outages, failed backups and crash loops go unnoticed. support.md:46 promises a 15-minute Critical
  response, which nothing can trigger.
- **Scenario**: the VM dies at night. Grafana (same host) dies with it. With no uptime monitor and an empty
  `BACKUP_HEARTBEAT_URL`, the first signal is the clinic calling at opening time. Separately, `backup.sh` fails
  every hour (remote credentials expired) for weeks with nothing alerting, because no rule watches `backup_failed`
  and the heartbeat is optional.
- **Evidence**:
  - Template defaults: env.production.example:91 (`OBSERVABILITY=false`), :101 (`GRAFANA_ALERT_EMAILS=` empty),
    :119 (`ERROR_TRACKING_DSN=` empty), :127 (`BACKUP_HEARTBEAT_URL=` empty).
  - backup.sh:78-80 (heartbeat optional); entrypoint.sh:37-42 (no contact point when emails empty).
  - rules.yaml has no backup, disk or cert rule.
- **Requirement**: FR-026; spec O8 ("a missed heartbeat is the alert"); go-live D1, D2, D5.
- **Existing test**: tests/architecture/alert-rules.test.ts (static, NOT RUN).
- **Confidence**: high.
- **Minimal fix**:
  - Owner: an external uptime monitor on `https://<app>/health/ready` and a dead-man's switch for `BACKUP_HEARTBEAT_URL`.
  - Code: make `BACKUP_HEARTBEAT_URL` required when `APP_ENV=production`; add Grafana rules for
    `event="backup_failed"`, disk usage and readiness 503; add a secondary contact point (SMS/WhatsApp/pager).
- **Regression**: drill K2.
- **Owner**: owner + operator. **Blocks production: yes.**

**C7-03 · Backups can be deleted by a compromised server; the runbook says they can't**
- **Severity / class**: P1 · OWNER ACTION REQUIRED + DOC MISMATCH.
- **Impact**: ransomware or a host compromise deletes the live database and every backup.
- **Scenario**: an attacker with root on the VM reads the rclone credentials from the `backup` container environment
  (env_file .env, compose.yaml:130) and runs `rclone purge $BACKUP_REMOTE`. The credentials must allow deletion,
  because retention calls `rclone delete` (backup.sh:75-76).
- **Evidence**: backup-restore.md:43-47 claims "so a compromised server cannot also delete its own backups". Neither
  code nor docs mention object lock or versioning on the backup bucket.
- **Requirement**: spec O8 / D10 "separate storage"; FR-024.
- **Existing test**: none.
- **Confidence**: high.
- **Minimal fix**: put backups in a bucket with Object Lock/WORM (compliance mode ≥ 35 days) or versioning plus
  provider lifecycle rules. Give the server write-only credentials (no delete; drop the `rclone delete` lines and
  let the provider lifecycle do retention). Correct the runbook sentence.
- **Regression**: a drill that tries `rclone delete` with the server credentials and expects refusal.
- **Owner**: owner (provider account). **Blocks production: yes.**

**C7-04 · Documents on the S3 driver have no backup, and the guide doesn't require versioning (FR-025)**
- **Severity / class**: P1 (when S3 is chosen) · OWNER ACTION + DOC MISMATCH.
- **Impact**: a deleted or overwritten document can't be recovered. This includes deletion with the API's own S3
  credentials.
- **Scenario**: the bucket has no versioning. A compromised API credential, an operator `aws s3 rm`, or the tenant
  deletion runner removes objects permanently.
- **Evidence**: backup.sh:67-70 mirrors local storage only. backup-restore.md:19-20 says "rely on the bucket's own
  versioning/replication". deployment.md:124-139 never mentions versioning. Go-live A3 only says "decided".
- **Requirement**: FR-025 ("the deployment guide MUST require bucket versioning"); spec O8.
- **Existing test**: none.
- **Confidence**: high.
- **Minimal fix**: deployment.md §5 should require versioning (plus Object Lock or replication to a second account)
  and a lifecycle rule for non-current versions. Optionally check versioning at boot (`GetBucketVersioning`) in
  production and warn or refuse.
- **Regression**: delete a test object and recover its previous version.
- **Owner**: owner. **Blocks production: yes if S3.**

**C7-05 · Key custody unassigned: the age private key (every backup) and the platform master key**
- **Severity / class**: P1 · OWNER ACTION REQUIRED.
- **Impact**: if the age private key is lost or was never created offline, every backup is unrecoverable, which
  amounts to a P0 inability to recover data. If the master key is lost, sealed channel credentials and all TOTP
  secrets are unreadable.
- **Evidence**: go-live-checklist.md:35 (C2 unticked), :95 (G); deployment.md:195; owner-actions.md:19, :30.
- **Requirement**: spec O8; D10.
- **Existing test**: n/a.
- **Confidence**: high.
- **Minimal fix**: generate the age key pair offline. Keep two custodians (sealed copies in two places). Back up
  the master key file separately (encrypted, off-host). Record holders in C2/G and test both during drill K1.
- **Owner**: owner. **Blocks production: yes.**

### P2 — medium

**C7-06 · The backup manifest isn't from the dump's snapshot, so `verify-restore` fails good backups taken while the system is in use**
- **Severity / class**: P2 · CONFIRMED BUG (logic).
- **Impact**: restore drills of daytime backups report `row count mismatches`. Operators learn to ignore failures,
  or abandon a good backup during an incident.
- **Scenario**: hourly backup at 11:00. `pg_dump` takes snapshot S1. In the following seconds, audit entries,
  site events and messages are inserted. `psql` counts at snapshot S2 > S1. After restore the counts equal S1, and
  `verify-restore` exits 1 (exact equality, verify-restore.ts:62-71, :83).
- **Evidence**: backup.sh:32 (`pg_dump`, own session) vs :36-53 (separate `psql` session; nested `query_to_xml`
  counts under READ COMMITTED).
- **Requirement**: FR-024 "one consistent snapshot"; spec O8 "with a manifest".
- **Existing test**: CI drill runs on an idle DB (cannot catch this); unit tests use fixed manifests.
- **Confidence**: high.
- **Minimal fix**: open `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT pg_export_snapshot();` in a held
  psql coprocess. Run `pg_dump --snapshot=<id>` and the count query inside that same transaction.
- **Regression**: an integration test that inserts rows between the dump and the manifest steps, then asserts
  `verify-restore: OK`.
- **Owner**: developer. **Blocks production: no** (blocks a trustworthy drill).

**C7-07 · The production backup image is never rebuilt or published; backup and restore fixes never reach a running server**
- **Severity / class**: P2 · CONFIRMED BUG (compose semantics).
- **Impact**: a server first deployed before 2026-10-20 would keep the pre-AUD-07 `backup.sh` (every dump fails
  under RLS) after any number of `deploy.sh` runs. After any release that adds a table, verify inside the stale
  image reports `missing tables` (its Prisma DMMF lacks the model; config/db.ts:108-118), so every drill fails.
- **Evidence**: compose.yaml:125-133 (`build:` only, no `image:`); deploy.sh:105 (`compose up -d backup`, no
  `--build`); ci.yml:409-424 publishes api/web only.
- **Requirement**: D11 (a release is a pair of images); FR-029.
- **Existing test**: none.
- **Confidence**: high.
- **Minimal fix**: publish `clinic-backup:<sha>` in CI, add `image:` with `${IMAGE_TAG}` and pull it in deploy.sh.
  Or at least run `compose build backup && compose up -d --force-recreate backup` on every deploy.
- **Regression**: deploy a table-adding release, then run `docker compose exec backup node dist/cli/verify-restore.js`
  against a fresh restore.
- **Owner**: developer. **Blocks production: no** (yes once the first upgrade happens).

**C7-08 · Restore inside the backup container checks the wrong document path, and no runbook step brings documents back**
- **Severity / class**: P2 · CONFIRMED BUG + DOC MISMATCH.
- **Impact**: with local storage, verify-restore lists every document as missing, and after a real disaster the
  documents stay in `$BACKUP_REMOTE/files/`.
- **Evidence**:
  - restore.sh:68 runs verify in the `backup` container, which inherits `UPLOAD_DIR=/app/uploads`
    (env.production.example:45).
  - `LocalFileStorage(env.UPLOAD_DIR)` (storage.ts:245), but the container mounts documents at `/uploads`
    (compose.yaml:132), and backup/Dockerfile creates no `/app/uploads`.
  - backup-restore.md:68-75 describes the check but gives no `rclone copy $BACKUP_REMOTE/files/ <uploads>` step.
- **Requirement**: FR-027 ("documents whose files are missing").
- **Existing test**: CI drill has no documents.
- **Confidence**: high.
- **Minimal fix**: in restore.sh, export `UPLOAD_DIR=/uploads` (or take a `--uploads` argument), and add a
  documented, optional step that fetches `files/` into the target uploads volume before verifying.
- **Regression**: run drill K1 with a few uploaded documents.
- **Owner**: developer. **Blocks production: no.**

**C7-09 · Restore into a fresh cluster probably aborts before verification**
- **Severity / class**: P2 · MISSING VERIFICATION.
- **Impact**: the real DR case (a new server or new managed instance) is unrehearsed.
- **Scenario**: the dump carries GRANTs and `ALTER DEFAULT PRIVILEGES` for `clinic_app`/`clinic_bypass`/the owner
  role (prisma/roles.sql:31-41). On a cluster without those roles, `pg_restore` reports errors and exits 1. Because
  of `set -eu` (restore.sh:7), the script stops at :59 and prints neither the verification nor the elapsed time.
- **Evidence**: the CI drill restores into the same cluster where the roles exist (ci.yml:376-382);
  backup-restore.md:59-66 says only "empty target database".
- **Requirement**: FR-027 "into a fresh database"; tenant-lifecycle.md:103-108 "separate environment".
- **Existing test**: none.
- **Confidence**: medium (based on pg_restore's documented exit behaviour; not reproduced).
- **Minimal fix**: document and script "create roles first" (`psql -f prisma/roles.sql` with the passwords), or
  restore with `--no-acl` and then run `db-roles`. Then run `rls-check`.
- **Regression**: drill K1 on a brand-new Postgres container.
- **Owner**: developer + owner. **Blocks production: no** (part of C7-01).

**C7-10 · `restore.sh` will overwrite any target, including production**
- **Severity / class**: P2 · ENHANCEMENT.
- **Impact**: one mistyped `--target` replaces live data with an hour-old copy.
- **Evidence**: restore.sh:59 (`--clean --if-exists`, no emptiness check or confirmation); the runbook only warns
  (backup-restore.md:59-60).
- **Existing test**: none.
- **Confidence**: high.
- **Minimal fix**: refuse when the target has any table in `public` unless `--force-overwrite` is given, and refuse
  when the target equals `DATABASE_URL`/`DATABASE_BYPASS_URL`.
- **Regression**: a unit-style shell test.
- **Owner**: developer. **Blocks production: no.**

**C7-11 · `deploy.sh` has no readiness gate and no real revert; the incident runbook overstates safety**
- **Severity / class**: P2 · CONFIRMED BUG + DOC MISMATCH.
- **Impact**: a release that crash-loops (bad env, missing master key, failed role check) reports
  `deploy … complete`. The previous container is gone, and the clinic sees the maintenance page until someone runs
  `rollback.sh`.
- **Evidence**:
  - deploy.sh:101 (`compose up -d api`, no `--wait`); deploy.sh:89-96 (`abort()` only rewrites `IMAGE_TAG`).
  - incident-response.md:111-117 ("does not cause an outage", "previous api/web containers still running").
  - release-rollback.md:51 offers no health step.
- **Requirement**: spec O9; D11.
- **Existing test**: none.
- **Confidence**: high.
- **Minimal fix**: `compose up -d --wait --wait-timeout 120 api`. On failure, call the rollback path (re-up the
  previous tag) and exit non-zero. Add a smoke check: `/health/ready` through Caddy plus `version` equals the tag.
  Fix the runbook text.
- **Regression**: drill K3 (deploy a deliberately broken tag).
- **Owner**: developer. **Blocks production: no** (pilot OK if every deploy is attended with a manual health check).

**C7-12 · Rolling back after an enum value is in use can break the previous release**
- **Severity / class**: P2 · MISSING VERIFICATION + DOC MISMATCH.
- **Impact**: the previous release's Prisma client can't read rows holding an enum value it doesn't know.
  For example, after 034 a tenant with `OrganizationStatus = deleted` means that, after a rollback to 033, boot-time
  `provisionAllOrganizations()` (server.ts:73) reads organisations and the old API may fail to start. Likewise
  appointments in `awaiting_payment` (039) can break the old calendar and Today reads.
- **Evidence**:
  - release-rollback.md:25 and :73-74 present "add an enum value" as rollback-safe.
  - 10 migrations use `ALTER TYPE … ADD VALUE` (e.g. 20261021090000_organization_status_deleted,
    20261023130000_appointment_status_awaiting_payment). Some are annotated "-- rollback-safe: additive enum value".
  - check-migration-safety.mjs:18-25 does not flag `ADD VALUE`.
- **Requirement**: spec O9 ("a migration must keep working with the previous release").
- **Existing test**: none.
- **Confidence**: medium (known Prisma behaviour; not reproduced here).
- **Minimal fix**: document that an enum value may be written only one release after the release that added it
  (or that rollback needs a data fix-up). Teach the safety check to require a note on `ADD VALUE`.
- **Regression**: rollback rehearsal K3 across a release that writes a new enum value.
- **Owner**: developer. **Blocks production: no.**

**C7-13 · Release provenance is weak; CI has been off since 2026-10-18**
- **Severity / class**: P2 · OWNER ACTION REQUIRED + ENHANCEMENT.
- **Impact**: the code running in production may not be the commit the tag names. Nothing proves a deployed SHA
  passed lint, tests, audit, e2e or the backup drill.
- **Scenario**: there is no GHCR image for a post-2026-10-18 SHA, so `compose pull` fails silently (deploy.sh:87).
  Compose builds `clinic-api:<sha>` from the server's current checkout. `APP_VERSION` is taken from that checkout's
  git HEAD (deploy.sh:45). The Caddyfile and compose file are also whatever the checkout holds.
- **Evidence**: owner-actions.md:10; todo-later.md:328-330; ci.yml:390-424; compose.yaml:23-30.
- **Requirement**: spec O10, D11; go-live F1/F2.
- **Existing test**: n/a.
- **Confidence**: high (the CI-disabled state is owner-reported).
- **Minimal fix**: re-enable CI. Make a failed pull fatal (`compose pull` without masking; `--no-build` /
  `pull_policy: always` for api/web in production). Verify `gh run list --commit <sha>` is green (or a signed
  attestation) before deploying. Deploy by digest. Record the digest in `.release-previous`.
- **Owner**: owner + developer. **Blocks production: yes** (at least re-enable CI and require a green run for the
  deployed SHA).

**C7-14 · No backup before migrating**
- **Severity / class**: P2 · ENHANCEMENT.
- **Impact**: a migration that damages data can only be undone by restoring the last hourly dump. Up to about
  60 minutes of clinical and billing writes are lost.
- **Evidence**: deploy.sh:98-99. Only identity.md:24 asks for a manual backup, and only for 035.
- **Requirement**: spec O8/O9.
- **Existing test**: none.
- **Confidence**: high.
- **Minimal fix**: deploy.sh runs `compose exec -T backup /backup.sh` (or a dedicated pre-deploy dump tagged with
  the release) and aborts on failure before `migrate`.
- **Owner**: developer. **Blocks production: no.**

**C7-15 · Proxy readiness gating makes any dependency blip a total outage, contrary to the runbook**
- **Severity / class**: P2 · DOC MISMATCH + ENHANCEMENT.
- **Impact**: every `/api/*` route answers 503 when Redis, the database or storage fails a 2-s check. That
  includes sign-in, clinical reads that don't need storage, and payment/WhatsApp webhooks. One S3 `HeadBucket` over
  2 s is enough.
- **Evidence**: Caddyfile:101-105 (active `health_uri /health/ready`, 5 s, one upstream); shared/health.ts:34-44.
  incident-response.md:102-107 implies only documents are affected.
- **Requirement**: FR-017 / FR-033 (intent: maintenance while the API can't be reached).
- **Existing test**: none.
- **Confidence**: high.
- **Minimal fix**: point Caddy's active check at a liveness endpoint (`/health`) and keep `/health/ready` for
  monitors. Or exclude storage from proxy gating. Correct the runbook. Optionally also check the bypass connection
  in readiness.
- **Regression**: block S3 egress for 30 s and confirm sign-in still works.
- **Owner**: developer. **Blocks production: no.**

**C7-16 · Comma-separated `PLATFORM_ALLOWED_IPS` (as deployment.md suggests) breaks Caddy's config**
- **Severity / class**: P2 · DOC MISMATCH.
- **Impact**: the `web` container fails to load its config, which takes down the app, console and public site.
- **Evidence**:
  - Caddyfile:164 `client_ip {$PLATFORM_ALLOWED_IPS}` and logs.caddy:20. Parse-time substitution splits on
    whitespace only, so `a,b` is one invalid range.
  - deployment.md:187 says "space- or comma-separated". Spec App. B says space-separated for Caddy. The API accepts
    both (env.ts:222).
- **Existing test**: none (no `caddy validate` in tests).
- **Confidence**: medium-high (not reproduced).
- **Minimal fix**: say "space-separated" everywhere. Also make env.ts refuse commas in production (or normalise them).
- **Owner**: developer. **Blocks production: no.**

**C7-17 · Running e2e on the production checkout overwrites `deploy/.env` and the platform master key**
- **Severity / class**: P2 · ENHANCEMENT (footgun).
- **Impact**: production secrets are replaced by throwaway values, and a new random master key overwrites the real
  one. If the key has no separate copy, all sealed secrets and TOTP secrets become unreadable, and the API refuses
  to start (server.ts:100).
- **Evidence**: e2e/env.ts:16 (`envE2ePath = deploy/.env`); e2e/global-setup.ts:33-37 (`writeFileSync`),
  :139-144 (master key). owner-actions.md:12 tells the owner to run e2e "on a machine with enough Docker memory",
  which could be the server.
- **Existing test**: none.
- **Confidence**: high.
- **Minimal fix**: refuse to run when `deploy/.env` exists without an e2e marker line. Write the e2e key to a
  separate folder, or only when absent.
- **Owner**: developer. **Blocks production: no.**

**C7-18 · AUD-10: documents mirrored unencrypted, and the public site claims "encrypted backups … with tested restores"**
- **Severity / class**: P2 · OWNER ACTION REQUIRED + DOC/claim mismatch.
- **Impact**: patient X-rays and photos sit in plain form at a third-party storage account. The marketing copy is
  inaccurate on two counts.
- **Evidence**: backup.sh:68-70; backup-restore.md:4-5, :22-27; landing/src/i18n/en.ts:146 and :188,
  ar.ts:144 and :186; todo-later.md:44-46; owner-actions.md:31.
- **Requirement**: spec O8 ("servers cannot decrypt a backup").
- **Existing test**: none (landing `check-claims` does not cover this).
- **Confidence**: high.
- **Minimal fix**: encrypt each file with `age -r` before upload (keyed by content hash, kept in an
  index/manifest). Until a drill passes, drop "tested restores" from the site.
- **Owner**: owner decision, then developer. **Blocks production: yes** before real documents are stored with
  local storage.

**C7-19 · Deleted-tenant data persists in backups; backup residency is not addressed**
- **Severity / class**: P2 · OWNER/LEGAL + DOC MISMATCH.
- **Impact**:
  - A clinic deleted under §25 L-rules stays in dumps for 35 days (backup.sh:75-76) and in `files/` forever
    (:69, never deleted).
  - Restoring an older backup brings deleted clinics back, and no procedure re-applies deletions.
  - The backup remote's region (PDPL transfer) isn't part of decision D3.
- **Evidence**: tenant-lifecycle.md:103-108 (no mention); backup-restore.md (no "region"); deployment.md:9-14
  (D3 covers hosting only).
- **Requirement**: §25 L5-L10; PDPL (owner legal review, owner-actions.md:44).
- **Existing test**: none.
- **Confidence**: high.
- **Minimal fix**: document the retention of deleted data in backups. Prune `files/<org>/` after deletion plus
  35 days. After a restore, re-run the executed deletions from `tenant_deletions` (or the platform audit). Put the
  backup region into D3.
- **Owner**: owner + counsel. **Blocks production: yes** (legal sign-off).

**C7-20 · No TLS or ACL user support for Redis**
- **Severity / class**: P2 · ENHANCEMENT.
- **Impact**: managed Redis that requires TLS can't be used, and traffic to a remote Redis would be plaintext.
  deployment.md §4 recommends managed Redis, and owner-actions.md:22 asks for TLS to Redis.
- **Evidence**: config/redis.ts:5-13 and shared/queue.ts:8-15 have no `tls` or `username`; env.ts has no
  `REDIS_TLS`/`REDIS_URL`.
- **Confidence**: high.
- **Minimal fix**: add `REDIS_URL` (`rediss://`) or `REDIS_TLS=true` / `REDIS_USERNAME` to both connection builders.
- **Owner**: developer. **Blocks production: pilot-only** (bundled Redis on a private network is acceptable).

**C7-21 · Platform tax invoices use placeholder seller VAT/CR numbers and sandbox e-invoicing, with no production refusal**
- **Severity / class**: P2 · OWNER ACTION REQUIRED + ENHANCEMENT.
- **Impact**: bank-transfer subscription invoices issued from the console (possible with `PAYMENT_GATEWAY=none`,
  go-live J) carry VAT number `300000000000003`.
- **Evidence**: env.ts:299-304 (defaults); subscription.invoices.ts:43; env.production.example:184-189 (empty
  values, so defaults apply); env.ts:295 (`EINVOICE_PROVIDER` only `sandbox`).
- **Requirement**: §25 part 3 B15-B16; go-live J.
- **Confidence**: high.
- **Minimal fix**: refuse placeholder `SELLER_*` values in production (or refuse to issue platform invoices).
  Record the ZATCA decision.
- **Owner**: owner + counsel. **Blocks production: yes** for platform billing; no for a free pilot.

**C7-22 · Staging and drill environments can hold production PHI with weak protections**
- **Severity / class**: P2 · OWNER ACTION + DOC MISMATCH.
- **Impact**: `APP_ENV=staging` disables every secret refusal (env.ts:367). The `local-s3` MinIO publishes
  9000/9001 on all interfaces with the default password `clinic-minio-password` (compose.yaml:172-178).
  backup-restore.md:82-84 recommends drills "against a throwaway/staging database". A restored production dump
  would then sit on a loosely secured host.
- **Evidence**: as above.
- **Confidence**: high.
- **Minimal fix**: the drill runbook should require an isolated, firewalled VM, production-strength secrets and
  destruction afterwards. Bind MinIO to 127.0.0.1 and refuse its default password.
- **Owner**: owner. **Blocks production: no.**

**C7-32 · Performance budgets measured only sequentially on a dev machine; no concurrency, no SLO**
- **Severity / class**: P2 · MISSING VERIFICATION.
- **Measured**:
  - 2026-10-18, built API as `clinic_app` (RLS on), pilot-plus dataset, 50 sequential calls per endpoint.
  - p95: search 38 ms, day 44, Today 41, summary 95, invoices 158, audit-logs 217, dashboard 66
    (specs/029-production-observability/quickstart.md:101).
  - T069 on 2026-10-11 was pre-RLS (specs/026-pilot-readiness/tasks.md:785-800).
- **Not measured**:
  - Concurrent users or tenants, and pool exhaustion (audit G hypotheses; docs/audits/2026-10-19-project-audit.md:248-255).
  - The 2 vCPU / 4 GB reference host (spec O11).
  - Anything after 030-041.
  - SLOs: none defined.
- **Existing test**: tests/platform/perf.test.ts (single route).
- **Confidence**: high.
- **Minimal fix**: run `scripts/perf-timing.ts` on the reference VM with N concurrent clients. Define SLOs
  (availability, p95) and alert on them.
- **Owner**: owner + developer. **Blocks production: pilot-only.**

### P3 — low

**C7-23 · Container hardening**
- No resource limits, `read_only`, `cap_drop` or `no-new-privileges`.
- Caddy and backup run as root (web.Dockerfile:91-103; backup/Dockerfile:142).
- Floating images: `node:24-alpine`, `postgres:15-alpine`, `redis:7-alpine`, `bitnamilegacy/minio:latest`. No
  digests.
- No `stop_grace_period`, while the drain itself takes up to 10 s (server.ts:56).
- Redis has no health check (compose.yaml:153-160).
- An unhealthy api is never restarted automatically.
- Fix: add limits, `security_opt`, `stop_grace_period: 30s`, digests and a Redis health check.

**C7-24 · Secrets hygiene**
- Plain-text `.env` via `env_file`.
- The backup container receives the entire `.env` (compose.yaml:130; also listed in audit J).
- The whole `deploy/secrets` folder is mounted into api (:104), including the Grafana admin password.
- deployment.md:192 says the master key file is "mode 600", but the API runs as `node` (uid 1000). A root-owned
  600 file is unreadable, and the API refuses to start.
- Fix: per-service Docker secrets; give the backup container only `DATABASE_BYPASS_URL` and the rclone and age
  values; chown 1000 or use mode 0440 with a group.

**C7-25 · `TLS_ASK_TOKEN` optional with custom domains only**
- env.ts:409 requires it only with subdomains. internal.router.ts:18 accepts any caller when it's empty.
- Exposure is limited to the compose network. Fix: require the token in production whenever on-demand TLS can
  trigger, i.e. always.

**C7-26 · Silent non-delivery in production**
- `WHATSAPP/SMS/EMAIL_PROVIDER=log` is accepted in production (env.ts:157-171). Messages are marked sent but only
  logged.
- With no `SMTP_HOST`, password resets, invitations and sign-up verifications are dropped with only
  `mail.not_configured` (mailer.ts:85-87), and no alert watches for it.
- Fix: refuse `log` in production; warn at boot when SMTP is missing and `SIGNUP_ENABLED`; add an alert rule.

**C7-27 · Production template placeholders not refused**
- `ADMIN_URL=http://localhost:5174` (env.production.example:142) passes env.ts:386 but breaks console origins and
  the passkey RP id.
- `IMAGE_TAG=latest` (:10).
- `example.com` URLs.
- `DEV_QUICK_LOGIN` is guarded only by `NODE_ENV`.
- Fix: refuse `http:`/`localhost`/`example.` origins and `latest` when `APP_ENV=production`.

**C7-28 · Minor doc mismatches**
- deployment.md:164-172: the bootstrap password file is created on the host but read inside the container.
- identity.md:36: `rollback.sh <previous tag>`, but the script takes no argument.
- owner-actions.md:29 and go-live-checklist.md:105: `npm run db:roles` on the server, but `tsx` is a
  devDependency, so the image needs `node dist/cli/db-roles.js` or the migrate job.
- go-live-checklist.md:107: says the API refuses to start without `DB_*_PASSWORD`. Only db-roles refuses.
- incident-response.md:47-49: `psql "$DATABASE_URL"` expands a host variable and uses `clinic_app`, which RLS
  restricts, so `audit_logs` reads empty. Use the bypass or owner URL inside the container.
- deployment.md:155: says "backup … healthy", but backup has no health check.
- backup-restore.md:45-47: mentions mounting `RCLONE_CONFIG`, but compose has no such mount.
- CLAUDE.md:312 and audit :400: call the backup job `workflow_dispatch`; ci.yml has none.
- compose.observability.yaml:59: the read-only socket claim is wrong.
- release-rollback.md:17: the CI-gated master claim is wrong.

**C7-29 · CI hygiene**
- Actions are not SHA-pinned, and there is no top-level `permissions:` (also audit J).
- `publish` doesn't need `ui-test`, `admin-test` or `backup-restore` (ci.yml:392).
- `cancel-in-progress` can kill a master publish (:11-13).
- The migration safety check is a no-op on master (check-migration-safety.mjs:46, :68).
- No landing tests.
- No backup image is published.

**C7-30 · Queue registry incomplete**
- `REGISTERED_QUEUES` lacks `trials` and `subscription-billing` (shared/queue.ts:21).
- Failed subscription-billing and trial jobs are invisible in console *Health → Queues* and the heartbeat. This was
  noted by the 2026-10-19 audit and is still open.

**C7-31 · Backup edge cases**
- `postgresql16-client` (backup/Dockerfile:130) can't dump a PostgreSQL 17+ managed server.
- The daily copy is made only if the 02:00 UTC run succeeds (backup.sh:61-65). One failure leaves that day with
  no daily.
- Redis (invitation tokens, queued jobs, sessions) is not backed up, and this isn't documented.
- The scheduled `crond` path has never been evidenced. Every recorded run used `docker run` or `exec`.
- No `pg_restore --list` integrity check before upload.

**C7-33 · Repository hygiene**
- An untracked 2.3 MB `clinic_system.rar` sits at the repo root and is not ignored (git status). It could carry
  `.env` files if committed. It was not inspected.
- Fix: delete it or add it to `.gitignore`.

---

## (h) Historical adjudication

| Item | Claim | Evidence at `75bdd10` | Verdict |
|---|---|---|---|
| **AUD-07** (backups failed since 028; restore verify read the live DB) | Fixed `cca4b8b` | backup.sh:13-14, :32, :36 use `DATABASE_BYPASS_URL`; restore.sh:68 points both URLs at the target; static test `tests/architecture/backup-role.test.ts:13-26`. Fix dated 2026-10-20; CI off since 2026-10-18, so the round trip has not run since; the audit says only the `pg_dump` part was checked locally (audit :400) | **FIXED in code / end-to-end NOT VERIFIED**. New related defects C7-06, C7-07, C7-08, C7-09 |
| **AUD-08** (e2e harness and CI drill couldn't boot since 028) | Fixed `f70bc75` | ci.yml:304-338 (roles, URLs, challenge secret, JWT without "secret"); e2e/global-setup.ts role setup. No CI or e2e run recorded since (owner-actions.md:12-13; todo-later.md:67-69; status-report.md:804) | **FIXED in config / runs NOT VERIFIED — OPEN** |
| **AUD-10** (documents mirrored unencrypted) | Owner decision | backup.sh:68-70 unchanged; backup-restore.md:22-27; todo-later.md:44-46; owner-actions.md:31; the public site still claims encrypted backups (C7-18) | **OPEN — OWNER ACTION** (P2, blocks production with local storage) |
| **A10-01** (year-9999 report period froze the API) | Fixed `44ae754` | report.validator.ts:12-13, :26-34 (years 2000-2100); shared/report-periods.ts:92 and client periods.ts:88 (loop guard); tests/reports/period-bounds.test.ts exists (NOT RUN) | **FIXED (present at HEAD); test not executed here** |
| Re-enable GitHub CI | Owner item | owner-actions.md:10; todo-later.md:328-330; ci.yml unchanged; AGENTS.md:114 "CI is switched off — this is the only gate"; the local gate lacks audit, image build, e2e and backup drill | **OPEN — OWNER ACTION** (C7-13) |
| External uptime monitor | Owner item | go-live D1 unticked (:42); nothing in repo | **OPEN — OWNER ACTION** (C7-02) |
| Backup heartbeat | Owner item | go-live D2 unticked (:43); `BACKUP_HEARTBEAT_URL` empty and optional (env.production.example:127; backup.sh:78-80) | **OPEN — OWNER ACTION** (+ code: require in production) |
| Key custody (age private key, master key) | Owner item | go-live C2 (:35), G (:95) unticked | **OPEN — OWNER ACTION** (C7-05) |
| Data residency / region (D3) | Owner + counsel | deployment.md:9-14; go-live A1 (:13) and G (:99-100) unticked; backup remote and error-tracker regions not in D3 | **OPEN — OWNER/LEGAL** (C7-19) |
| Alert delivery | 029 staging drill | specs/029…/quickstart.md:104, :118-125 (2026-10-18, Mailpit) | **Agent-reported at 029; NOT VERIFIED at HEAD or in production** |
| Restore drill (D10) | "before go-live and quarterly" | Drill log empty; T047 pre-RLS only | **OPEN — MISSING VERIFICATION** (C7-01) |

---

## (i) Go-live checklist mapping (`docs/operations/go-live-checklist.md`)

Every box is unticked at HEAD.

| Item (line) | Code/scripts support? | Gaps | Who signs |
|---|---|---|---|
| A1 hosting region with counsel (:13) | n/a | Must also cover the backup remote, error tracker and log host regions (C7-19) | Owner + counsel |
| A2 managed vs bundled + data-loss window (:14) | compose profiles (compose.yaml:136-160) | RPO never measured (C7-01); Redis TLS unsupported for managed Redis (C7-20) | Owner |
| A3 document storage (:15) | local + S3 drivers | S3 needs versioning, which no guide requires (C7-04); local storage needs the AUD-10 decision (C7-18) | Owner |
| A4 `.env` secrets (:16) | refusals env.ts:366-414 | List incomplete: `PLATFORM_*`, `DATABASE_BYPASS_URL`, `PUBLIC_CHALLENGE_SECRET`, `DB_*_PASSWORD`, `SELLER_*`; placeholders not refused (C7-21, C7-27) | Owner |
| A5 DNS + real certificate (:17) | Caddy automatic TLS | Comma IP lists break Caddy (C7-16) | Owner/operator |
| A6 support contacts (:18) | env vars | — | Owner |
| A7 error-tracking decision (:19) | optional DSN | In-region (D3) | Owner |
| B1 compose up, services healthy (:25) | compose.yaml | Backup and Redis have no health check; only attended verification | Operator |
| B2 `/health/ready` ready (:26) | app.ts:133-137 | — | Operator |
| B3 bootstrap (:27) | cli/bootstrap.ts | deployment.md:164-172 command wrong (C7-28) | Operator |
| B4 cookie flags (:28) | 026 session code | Browser check | Owner |
| C1 hourly backup + heartbeat (:34) | backup.sh, crontab | Heartbeat optional; immutability (C7-03); stale image after upgrades (C7-07); crond path unevidenced (C7-31) | Operator |
| C2 offline age key + custodian (:35) | n/a | C7-05 | Owner |
| C3 restore drill on an empty DB with the key holder (:36) | restore.sh + verify-restore | C7-06/08/09/10 will disturb it; run K1 | Owner + key holder |
| D1 external uptime monitor (:42) | — | Not in repo (C7-02) | Owner |
| D2 heartbeat wired to an alert (:43) | backup.sh:78-80 | Optional; make it required | Owner |
| D3 support reachable (:44) | Help guide | — | Owner |
| D4 runbook read by on-call (:45) | incident-response.md | Contains false deploy-safety claims (C7-11, C7-15) | Owner, on-call |
| D5 log stack + alert e-mails + each alert drilled (:46) | compose.observability.yaml, rules.yaml | Off by default; same-host only; no backup/disk/cert rules (C7-02) | Owner |
| D6 production log drill (:47) | console drill + cli/log-drill.ts | Logging only, not alert delivery | Platform owner |
| D7 retention days (:48) | deploy.sh:52-57 | — | Owner |
| E1-E7 clinic set-up (:56-62) | app features | Out of C7 scope | Clinic owner |
| F1 branch protection (:68) | GitHub settings | Can't gate direct pushes (:73-90) | Owner |
| F2 CI green on deployed commit (:69) | ci.yml | **Impossible while CI is disabled**; deploy.sh doesn't check (C7-13) | Owner |
| G console host, master key backed up, second owner, Meta, D3 (:94-101) | Caddyfile:160-209; env.ts:389-393 | Master-key ownership/mode (C7-24); e2e footgun (C7-17) | Platform owner |
| H db roles, rls-check, passwords, MFA (:105-112) | migrate job, rls-check CLI | `npm run db:roles` wording (C7-28); rls-check not automated | Operator |
| I public site + challenge secret (:118-121) | env.ts:398-400 | — | Owner |
| J gateway, ZATCA, `SELLER_*` (:127-132) | env.ts:289-304 | Placeholders silently used (C7-21) | Owner + counsel |
| K retention, subdomains, TLS token (:138-142) | env.ts:409; internal.router.ts | Token optional for custom domains (C7-25); deleted data in backups (C7-19) | Owner + counsel |
| L identity-check before/after 035 (:148-149) | cli/identity-check.ts | Manual; not in deploy.sh | Operator |
| Owner sign-off (:155) | — | Blocked by C7-01, C7-02, C7-03, C7-05, C7-13 (and C7-04 if S3; C7-18 if local storage; C7-19/C7-21 legal) | Owner |

**Production-only verification steps** (they can't be done in the repo):
- TLS certificates issued by a public CA on all three hosts, plus one custom domain.
- Console 404 from a non-allow-listed IP.
- `/internal/tls-ask` unreachable from outside.
- HSTS/CSP headers.
- Cookie flags.
- Backup arriving in the remote, the heartbeat received, and the dead-man alert firing when the backup is paused.
- Restore drill K1 timed.
- Alert delivery drill K2.
- Rollback rehearsal K3.
- rls-check exit 0.
- identity-check clean.
- Uptime monitor alerting.
- Load test on the reference VM.

**Owner, legal and provider sign-offs**:
- D3 region (counsel).
- AUD-10.
- Backup bucket immutability (provider).
- S3 versioning (provider).
- Key custodians.
- D10 retention and deletion-in-backups (counsel).
- ZATCA / `SELLER_*` (counsel, accountant).
- Meta Tech Provider.
- External penetration test (owner-actions.md:43).
- Privacy/terms/DPA (owner-actions.md:44).

---

## (j) Checks table

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | Postgres/Redis ports not published to the host | PASS (static) | compose.yaml:136-160 |
| 2 | API runs as non-root | PASS (static) | server/Dockerfile:42 |
| 3 | Web/backup run as non-root | FAIL | web.Dockerfile (no USER), backup/Dockerfile:142 |
| 4 | Images pinned to exact versions or digests | FAIL (partial: caddy/loki/alloy/grafana exact; node/postgres/redis/minio floating; no digests) | compose.yaml:137, :155, :168; Dockerfiles:10, 24, 129 |
| 5 | Health checks on every long-running service | FAIL (api, postgres, grafana only) | compose files |
| 6 | Restart policies | PASS | compose files |
| 7 | Resource limits / read-only FS | FAIL | compose files |
| 8 | Persistent volumes for data | PASS | compose.yaml:181-187 |
| 9 | Redis auth + persistence | PASS (requirepass + AOF) | compose.yaml:157 |
| 10 | Redis/Postgres TLS supported | FAIL (Redis) / NOT VERIFIED (Postgres sslmode via URL) | config/redis.ts:5-13 |
| 11 | `/internal/*` blocked publicly | PASS (static); architecture test NOT RUN | Caddyfile:67-70; caddy-domains.test.ts |
| 12 | Platform API absent from the clinic host | PASS (static) | Caddyfile:95-112 |
| 13 | Console allow-list at proxy and API | PASS (static) | Caddyfile:164-167; env.ts:389 |
| 14 | Production refusals for weak or missing secrets | PASS (static) with gaps (C7-21, C7-25, C7-26, C7-27) | env.ts:366-414 |
| 15 | Dev quick-login can't mount in production | PASS (static) | dev.constants.ts:18-19 |
| 16 | CORS wildcard not honoured | PASS (static) | security.middleware.ts:116-127 |
| 17 | DB backup encrypted to an offline key | PASS (static) | backup.sh:55-56 |
| 18 | Document backups encrypted | FAIL | backup.sh:68-70 |
| 19 | Backups immutable / undeletable from the server | FAIL | backup.sh:75-76 |
| 20 | Backup role can read RLS tables (AUD-07) | PASS (static); NOT RUN | backup.sh:13-14 |
| 21 | Manifest consistent with the dump | FAIL | backup.sh:32 vs :36 |
| 22 | Restore into an empty isolated environment at HEAD | NOT VERIFIED / NOT RUN | C7-01 |
| 23 | RPO/RTO measured | NOT VERIFIED | §(c) |
| 24 | Alerting configured by default | FAIL | env.production.example:91, :101, :127 |
| 25 | Alert delivery drill at HEAD | NOT VERIFIED (agent staging drill at 029) | 029 quickstart:104 |
| 26 | Off-host uptime monitoring | FAIL (owner item) | go-live D1 |
| 27 | Schedulers deduplicated across replicas | PASS (static) | `upsertJobScheduler` call sites |
| 28 | Graceful shutdown drains requests | PASS (static), caveat: 10 s vs Docker's 10 s | server.ts:44-60 |
| 29 | Deploy migrates first and gates on it | PASS (static) | deploy.sh:98-99 |
| 30 | Deploy health gate and auto-revert | FAIL | deploy.sh:89-102 |
| 31 | Pre-deploy backup | FAIL | deploy.sh |
| 32 | Rollback rehearsal at HEAD | NOT VERIFIED | T042 only (2026-10-11) |
| 33 | CI enabled and required for deployed SHA | FAIL (owner-reported disabled; no linkage) | owner-actions.md:10 |
| 34 | CI actions pinned / least privilege | FAIL | ci.yml |
| 35 | Migration safety check effective | PASS on branches / FAIL on master; misses enum additions | check-migration-safety.mjs |
| 36 | Performance budgets (sequential) | PASS (agent-reported 2026-10-18, dev machine) | 029 quickstart:101 |
| 37 | Performance under concurrency / reference VM | NOT RUN | — |
| 38 | Server/client/e2e tests | NOT RUN (audit constraint) | — |
| 39 | `caddy validate` of the Caddyfile | NOT RUN (no test does it) | — |

---

## (k) Drills the owner must run (safe, isolated)

Never point any of these at production databases or buckets. Use a separate VM or host with no route to
production.

**K1 — Backup → restore into an empty, isolated environment (C7-01, C7-06, C7-08, C7-09)**
1. On a **new** VM: install Docker and check out the exact deployed commit. Do not copy production `deploy/.env`.
   Create an `.env` with fresh drill secrets and `APP_ENV=production` (so refusals apply). The drill database
   holds real PHI, so treat the VM as production (firewall, encrypted disk, destroy afterwards).
2. Start only `postgres` (local-services profile) with a new `POSTGRES_PASSWORD`. Then run the role script first:
   `docker compose -f deploy/compose.yaml --profile local-services run --rm migrate node dist/cli/db-roles.js`.
   This needs `DATABASE_MIGRATION_URL`/`DB_*_PASSWORD` in the drill `.env`. Or skip it on purpose once, to observe
   C7-09.
3. Build the backup image from the same commit: `docker compose -f deploy/compose.yaml build backup`.
4. Copy the chosen `hourly/<ts>.dump.age` and its `.manifest.json.age` from the backup remote, using **read-only**
   credentials. Bring the age private key on removable media and do not copy it to disk permanently.
5. `docker compose … run --rm -v <keydir>:/key:ro -e UPLOAD_DIR=/uploads backup /restore.sh /path/<ts>.dump.age --key /key/key.txt --target postgresql://clinic:<drillpw>@postgres:5432/clinic_restore`
   (the target must be an empty database created with `createdb`).
6. With local storage: before step 5, `rclone copy <remote>:files/ <drill uploads volume>` with read-only
   credentials, so the file check is meaningful.
7. Record: `verify-restore` output, total elapsed time (that is the RTO), and the dump's age at failure time
   (that is the RPO). Then run `node dist/cli/rls-check.js` against the restored database, start the API against
   it, sign in, open one patient and one document.
8. Record the drill in `backup-restore.md` and console *Health → Restore drills*. Destroy the VM and the copied
   files.
9. Repeat with a backup taken during clinic hours. A `row count mismatches` result confirms C7-06.

**K2 — Alert delivery (C7-02)**
1. On staging with `OBSERVABILITY=true`, `GRAFANA_ALERT_EMAILS=<on-call>` and real SMTP:
   - Stop `api` for 12 minutes. Expect the `obs-logs-stopped` e-mail.
   - Run `docker compose … run --rm --no-deps api node dist/cli/log-drill.js --errors 60` (staging only). Expect
     `obs-error-spike`.
   - Run 12 failed sign-ins from one IP. Expect `obs-signin-burst`.
2. Uptime monitor: block port 443 at the firewall for 3 minutes. Expect an alert from the external monitor.
3. Backup dead-man: `docker compose stop backup` for longer than the monitor's grace period (> 1 h). Expect a
   heartbeat-missed alert. Restart it.
4. Record send and receive timestamps and the recipients for each alert.

**K3 — Release and rollback rehearsal (C7-11, C7-12, C7-14)**
1. On staging, deploy tag N-1. Run `deploy.sh <N>` for a release whose migration adds an enum value or table.
   Write a row that uses the new value.
2. Run `rollback.sh`, then check: the old API starts, `/health/ready` is 200, and the screens that read the new
   enum work. This confirms or refutes C7-12.
3. Inject a failure: deploy a tag whose image refuses to start (e.g. remove the master key mount on staging).
   Confirm whether `deploy.sh` reports success and whether the previous release keeps serving. Per the code it
   won't (C7-11).
4. Take a backup immediately before step 1 (manually, until C7-14 is fixed). Time how long a restore back to that
   point takes.
5. Record the timings and outcomes in `release-rollback.md`.
