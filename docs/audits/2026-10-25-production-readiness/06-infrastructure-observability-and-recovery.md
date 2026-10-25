# 06 — Infrastructure, observability and recovery

**Commit:** `75bdd10` · Working paper: `evidence/C7-infra-release.md` (topology, env reconciliation, backup assessment,
alerting inventory, 39-row checks table, drills). Executed in this audit: backup image build (BKP-01), a local
dump → restore → verify rehearsal (§4), forward migration of an empty database (`05`).

> Nothing here was measured on a production or staging host. **No RPO/RTO figure in this file is a production
> measurement.** The local rehearsal (§4) proves or disproves the mechanism only.

## 1. Deployed topology (as the repository defines it)

One Docker Compose project, `deploy/compose.yaml`, on a single VM:

| Service | Image | Notes |
|---|---|---|
| `web` (Caddy 2.11.7-alpine + SPA/landing assets) | `ghcr.io/${GHCR_OWNER}/clinic-web:${IMAGE_TAG:-latest}` | TLS (automatic + on-demand for clinic addresses), CSP/HSTS, three sites + catch-all; runs as **root** |
| `migrate` (one shot) | api image | `db:roles` → `prisma migrate deploy` → `db:roles`, as the owner role |
| `api` | `ghcr.io/${GHCR_OWNER}/clinic-api:${IMAGE_TAG:-latest}` | runs as `node`; all BullMQ workers/schedulers in-process (idempotent across replicas) |
| `backup` (cron) | **built locally from the repo root — currently fails (BKP-01)** | pg_dump as `clinic_bypass`, age, rclone; gets the whole `.env` |
| `postgres` 15-alpine, `redis` 7-alpine, `minio` (`bitnamilegacy/minio:latest`) | optional profiles `local-services` / `local-s3` | Postgres/Redis ports not published; MinIO default password in compose |
| `loki`, `alloy`, `grafana` | optional `compose.observability.yaml`, off by default | Grafana on the same host; Alloy mounts `docker.sock` |

Good: Postgres/Redis not published; API non-root; `/internal/*` and the platform API blocked on public hosts; console
allow-list at Caddy and API; production refusals for the main secrets (`config/env.ts:366-414`); migrations a checked
separate step. Weak: Caddy and backup as root; floating image tags (`node:24-alpine`, `postgres:15-alpine`,
`redis:7-alpine`, `minio:latest`); no resource limits / read-only file systems; no healthcheck on Redis or backup; no
Redis TLS (OPS-10); the shared `.env` gives the API the owner DB URL and the rclone credentials (SEC-08).

## 2. Secrets and configuration

| Topic | State |
|---|---|
| Production refusals | `JWT_SECRET`, `CLIENT_URL`, `COOKIE_SECURE`, `REDIS_PASSWORD`, `CORS_ORIGINS`, `PLATFORM_JWT_SECRET`, `ADMIN_URL`, `PLATFORM_ALLOWED_IPS`, `PLATFORM_MASTER_KEY_FILE`, `DATABASE_BYPASS_URL`, `PUBLIC_CHALLENGE_SECRET`, sandbox gateway unless `ALLOW_SANDBOX_BILLING`, `PAYMENT_WEBHOOK_SECRET`, `TLS_ASK_TOKEN` with subdomains |
| **Not refused** | `*_PROVIDER=log` (MSG-04), sandbox e-invoicing and `SELLER_*` placeholders (FIN-03), empty `SMTP_HOST` (mail silently dropped), `META_APP_SECRET`/`WHATSAPP_APP_SECRET` length, DB role password strength; and **`APP_ENV=staging` skips every check** (SEC-13) |
| Delivery | env file (`deploy/.env`) shared by api, migrate, backup; master key as a file under `/run/secrets` |
| Key custody | age private key and master-key copy **unassigned** (OPS-04) |
| Env-var drift | `DATABASE_URL` missing from spec App. B (lists unused `DB_*` and `API_VERSION`); `server/.env.example` lacks the 034 variables (`TENANT_RETENTION_DAYS`, `TENANT_SUBDOMAINS`, `APP_BASE_DOMAIN`, `TLS_ASK_TOKEN`); `LOGIN_MAX_FAILURES`, `LOGIN_LOCK_MINUTES`, `PASSWORD_RESET_TTL_MINUTES`, `AUDIT_QUEUE_CONCURRENCY` read by code but undocumented; `PAYMENT_GATEWAY` default differs between App. B (`sandbox`) and code (`none` in production) — full table `evidence/T2-spec-18-end.md` and `evidence/C7` §(b) |
| Runbook order | required production variables placed in `deployment.md` §7b, after the first deploy (§6) → first start refused (DOC-01) |

## 3. Health, logs, alerts

| Capability | State |
|---|---|
| `/health` (liveness), `/health/ready` (DB + Redis + storage; 503 with `failing[]`) | present; **unthrottled, uncached** (C3-04); Caddy routes the whole API only while ready (OPS-05) |
| Structured redacted logs, correlation id, route patterns | present (`config/logger.ts`, `shared/redact.ts`, request context); key list misses `note`/`reason`/`description` (P3) |
| Error tracking | optional, DSN empty by default |
| Log stack + 7 Grafana rules (error spike, 5xx ratio, sign-in burst, logs stopped, dependency failing, process crash, volume budget) | **off by default**; one e-mail contact point only when `GRAFANA_ALERT_EMAILS` is set |
| Missing alerts | backup failure, disk space, certificate/ACME, queue backlog, readiness 503, `mail.not_configured` |
| Off-host monitoring | **none** (uptime monitor and backup dead-man switch are owner items) — OPS-01 |
| Alert delivery drill | only an agent drill on staging at 029 (2026-10-18); **not repeated at HEAD** |
| SLOs | **none defined**; support promises a 15-minute Critical response that nothing can trigger |
| Queue visibility | `trials` and `subscription-billing` missing from `REGISTERED_QUEUES` (P3) |

## 4. Backups and restore (release gate)

### 4.1 What the code does

Hourly cron → `pg_dump -Fc` as `clinic_bypass` → manifest (per-table exact counts + applied migrations, **separate
session after the dump**) → age-encrypt both → `rclone copyto hourly/` (+ `daily/` at 02 UTC) → **local documents
copied unencrypted to `files/`, never deleted** → retention `rclone delete` 48 h / 35 d → optional heartbeat.
`restore.sh`: fetch, decrypt, `pg_restore --clean --if-exists --no-owner` into a target, then `verify-restore` with
`DATABASE_URL = DATABASE_BYPASS_URL = target`.

### 4.2 Findings

| ID | Severity | Finding |
|---|---|---|
| BKP-01 | **P0** | image cannot be built at HEAD; `deploy.sh` turns the failure into a warning — **executed** |
| BKP-02 | **P0** | no restore proven at HEAD; RPO/RTO unmeasured |
| BKP-03 | P1 | documents unencrypted off-site (AUD-10) |
| OPS-02 | P1 | server credentials can delete every backup; no object lock |
| OPS-03 | P1 | S3 documents not backed up; versioning not required |
| OPS-04 | P1 | key custody unassigned |
| BKP-04 | P2 | manifest from a different snapshot → false verify failure on a working clinic |
| BKP-05 | P2 | backup image never rebuilt/published; verify drifts after schema changes |
| C7-08 | P2 (in BKP-02) | verify looks for documents at `/app/uploads`; container mounts `/uploads` |
| C7-09 | P2 (in BKP-02) | fresh-cluster restore names missing roles; `set -eu` aborts before verification — **reproduced** (§4.4) |
| C7-10 | P2 (in BKP-02) | `restore.sh` will overwrite any target, including production |
| C1-06 | P2 (in BKP-02) | `--no-owner` makes the restoring role owner of every table; restore runs neither `db:roles` nor `rls-check` |
| CLN-07 / C7-19 | P2 | deleted clinics persist in backups (documents forever, dumps 35 days); backup region not part of D3 |

### 4.3 Stated vs measured

| Target | Stated (spec §3 O8) | Measured |
|---|---|---|
| RPO, database, bundled | ≤ 1 h (≤ 15 min with managed PITR) | **not measured**; design = hourly cron + run time; grows silently when the remote fails (no alert) |
| RPO, documents | hourly mirror (local); bucket versioning (S3) | local: design hourly; **S3: undefined** |
| RTO | ≤ 4 h | **not measured at HEAD**; only a 2026-10-11 pre-RLS 5-second dev round trip |
| Round trip after RLS | required (FR-028) | **not run anywhere** before this audit — see §4.4 |

### 4.4 Local rehearsal in this audit (disposable clusters, synthetic demo data)

Script: mirrors `backup.sh` (pg_dump `-Fc` as `clinic_bypass`, then the same manifest SQL in a separate session) and
`restore.sh` (`pg_restore --clean --if-exists --no-owner`, then `verify-restore` with `DATABASE_URL =
DATABASE_BYPASS_URL = target`) **without age/rclone** (no off-site remote in this audit). Source: a throwaway database
on the disposable cluster with the fictional demo clinic built through the real services
(`demo-clinic --size small`: 10 patients, 7 staff, visits, invoices, messages). Target: a **second, brand-new
PostgreSQL 15 cluster** (container `clinic_audit_pg2`) that has never seen the application roles. Logs:
`evidence/runs/rehearsal/` (part 1 failed on a Git-Bash path conversion in the audit script itself — no dump was
written; part 2 re-ran steps 3–6 with conversion off and is the result below).

| Step | Result | Meaning |
|---|---|---|
| migrate + `db:roles` + demo clinic on the source | PASS (10 s + 3 s + 19 s) | — |
| `rls-check` on the source as `clinic_app` | PASS (84 forced / 23 exempt) | — |
| `pg_dump -Fc` as `clinic_bypass` under FORCE RLS | **PASS** — 677,870 bytes | the AUD-07 fix works: the bypass role dumps every tenant's rows |
| manifest (106 tables + applied migrations) | PASS | — |
| `pg_restore --clean --if-exists --no-owner` into the fresh cluster | **exit 1 — 111 errors, all `role "…" does not exist`** (GRANTs to `clinic_app` / `clinic_bypass`); data restored, 9 s | **C7-09 confirmed by execution**: `restore.sh` runs with `set -eu` (`restore.sh:7`), so at `restore.sh:59` it would stop **before** `verify-restore` on any new cluster |
| `verify-restore` (tables, migrations, storage keys) | **PASS** — "every table, migration and storage key matches the manifest" | data integrity of the round trip holds when nothing writes between dump and manifest (BKP-04 not exercised) |
| `db:roles` on the target, then `rls-check` as `clinic_app` | **PASS** — 84 forced policies survive the dump; roles re-created | RLS state is restorable once roles are created |
| table owners after restore | all 107 owned by the restoring role (`postgres`) | with `clinic_bypass` as the restoring role (allowed by the runbook) it would own every table (C1-06) |

**What this proves:** the dump → restore → verify mechanism and RLS survival on synthetic data, after the RLS
migration. **What it does not prove:** production RPO/RTO (10 patients restore in 9 s — no relation to a real clinic),
age/rclone, document restore, a busy database (BKP-04), the real off-site remote, the key custodian. Drill K1 remains
required (BKP-02 stays P0).

### 4.5 Drills the owner must run (safe, isolated — from `evidence/C7` §(k))

- **K1 Restore drill:** separate VM with no route to production; key holder present; fetch the latest hourly dump
  and manifest; decrypt with the offline age key; restore into an empty Postgres as the owner; `db:roles`; `rls-check`
  (exit 0); `verify-restore` (after BKP-04 is fixed); copy documents back from `files/`; start the API against it,
  sign in as a synthetic test user and open a patient with documents; record elapsed time (RTO) and the age of the
  newest row (RPO) in `docs/operations/backup-restore.md` and the console restore-drill list.
- **K2 Alert delivery:** stop the API container on staging → uptime monitor pages the on-call within its window;
  break the backup remote credentials → the heartbeat goes missing and pages; force a 5xx burst → Grafana e-mail.
- **K3 Release/rollback rehearsal:** on staging, deploy candidate tag N over N-1 with live synthetic activity; inject a
  failing migration; confirm `deploy.sh` stops before the API is replaced; run `rollback.sh`; confirm the previous
  release serves and `rls-check` passes.

## 5. Resilience

| Scenario | Behaviour (static) |
|---|---|
| Redis down | `authenticate` answers 503 (revocation check fails closed); audit falls back to a direct DB write; rate limits fail open where configured; readiness 503 → Caddy stops routing **every** API route (OPS-05) |
| Postgres down | readiness 503; requests fail with a reference |
| S3 down | readiness 503 → whole API unrouted (OPS-05) |
| SMTP missing | mail silently dropped (`mail.not_configured`), no alert |
| Provider outage | messages retried 4× with backoff; **queued rows never expire** → stale reminders after recovery (MSG-03) |
| Stalled / duplicate jobs | schedulers idempotent across replicas; billing lock 5 min never extended (FIN-10) |
| Version deploy during activity | API replaced without a readiness gate or revert (REL-02) |
| Clock / DST / locale | clinic local day via `shared/time.ts`; hall "today" uses the TV clock (P3); waitlist expiry on the UTC day (P3) |

## 6. Performance

The D14 budgets (`scripts/perf-timing.ts`) were last measured sequentially on a development machine at feature 026.
There is **no load or concurrency test, no multi-tenant profile and no SLO** (OPS-09). No performance number in this
audit is a measurement. Recommended first thresholds, for the owner to adopt or change before launch: p95 < 500 ms and
p99 < 1.5 s for clinic reads at 50 concurrent staff across 10 tenants; p95 < 1 s for writes; zero 5xx under that load;
queue latency for reminders < 2 min; measured on a staging VM of the production size with `perf-data` volumes.
