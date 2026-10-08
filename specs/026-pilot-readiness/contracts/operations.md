# Operations Contract: Pilot Readiness (026)

Commands, files and pipeline jobs the operator and CI rely on. Production commands are compiled into the API image
(`server/src/cli/*.ts` → `dist/cli/*.js`) and run with `docker compose exec api node dist/cli/<name>.js …`; locally
`npx tsx src/cli/<name>.ts …`. Every command prints a one-line summary and exits non-zero on failure.

## Commands

| Command | Arguments / environment | Effect | Refuses |
|---|---|---|---|
| `bootstrap` | `--org-name`, `--org-name-ar`, `--country` (ISO-2), `--timezone`, `--currency`, `--branch-name`, `--owner-email`, `--owner-first-name`, `--owner-last-name`; password from `OWNER_PASSWORD_FILE` or a hidden prompt | organisation + main branch + provisioning (roles, permissions, catalogue, communication defaults) + first Owner; audit `create` (*bootstrap*) | an active Owner already exists for that organisation; weak password (§6 rules 7, 19); missing arguments |
| `demo-clinic` | `[--reset]`; `DEMO_PASSWORD` | the demo organisation (D18) through the services | `APP_ENV=production`; exists without `--reset` |
| `storage-copy` | `[--dry-run]`; `STORAGE_DRIVER=s3` + `S3_*`, `UPLOAD_DIR` | copies and verifies every local file into the bucket; prints copied / skipped / failed | driver not `s3`; never deletes |
| `verify-restore` | `<manifest.json>` | compares row counts per table and applied migrations with the manifest; lists documents whose files are missing in the configured storage; prints elapsed time | — (exit 1 on any mismatch) |
| `communication-tick` | `--at <ISO>` | one communication tick (moved from `scripts/`, unchanged) | — |
| `campaign-tick` | `--at <ISO>` | one campaign tick (moved from `scripts/`, unchanged) | — |
| `scripts/seed.ts` (dev) | as today | as today | `APP_ENV=production` (new) |
| `scripts/seed-report-demo.ts` (dev) | as today | as today | `APP_ENV=production` (aligned) |
| `scripts/perf-data.ts` (dev) | `[--dry-run]` | the pilot-plus dataset (D15) in organisation *Pilot Plus (026)* | production; `*_test` databases; an existing organisation not created by it |
| `scripts/perf-timing.ts` (dev) | `--base-url`, `--email`, `--password-file`, `[--runs 50]`; server with `CACHE_BYPASS=true` | p50/p95 per busiest read vs budget (D14); exit 1 when over | production |
| `scripts/check-migration-safety.mjs` | `[--base <ref>]` | fails on destructive SQL in new migrations without `-- rollback-safe: <reason>` | — |
| `client/scripts/check-bundle-size.mjs` | `[--budget-kb 330]` | gzip size of the entry + static imports from `dist/.vite/manifest.json`; fails above budget | — |

## Deployment files

| Path | Purpose |
|---|---|
| `.nvmrc` | `24` |
| `server/Dockerfile`, `server/.dockerignore` | API image (multi-stage, `node:24-alpine`, `npm ci --omit=dev`, `USER node`) |
| `client/Dockerfile`, `client/.dockerignore` | web image: Vite build → `caddy:2-alpine` with `/srv`, Caddyfile, maintenance page |
| `deploy/Caddyfile` | `{$SITE_ADDRESS}`: TLS, `/api/*` → `api:5000`, SPA fallback `try_files {path} /index.html`, CSP/HSTS headers for the app, `handle_errors 502 503 504` → maintenance page / JSON 503 for `/api/*`, `encode zstd gzip`, long cache for hashed assets |
| `deploy/maintenance/index.html` | bilingual maintenance page |
| `deploy/compose.yaml` | services `web`, `migrate`, `api`, `backup`; profiles `local-services` (`postgres`, `redis` with AOF + password), `local-s3` (`minio`, staging/E2E only); named volumes |
| `deploy/compose.e2e.yaml` | E2E overrides (HTTP on `:80`, log channels, MinIO, limits raised except where tested) |
| `deploy/env.production.example` | every variable of App. B v1.21 with a comment; no real values |
| `deploy/backup/{Dockerfile,backup.sh,restore.sh,crontab}` | R20 |
| `deploy/scripts/{deploy.sh,rollback.sh}` | release by tag; previous tag recorded in `deploy/.release-previous` |
| `.github/workflows/ci.yml` | R23 jobs below |
| `e2e/{package.json,playwright.config.ts,global-setup.ts,critical-path.spec.ts,arabic.spec.ts,fixtures/}` | R24 |

## CI jobs (`.github/workflows/ci.yml`)

| Job | Needs | Fails when |
|---|---|---|
| `lint-types` | — | any lint error; any type error (server src + tests, client) |
| `server-test` (3 shards) | — | any server test fails |
| `client-test` (4 shards) | — | any client test fails |
| `migrations` | — | migrations do not apply to an empty DB; schema ≠ migrations; unsafe migration (R22) |
| `audit` | — | high/critical advisory in runtime dependencies of either workspace |
| `build` | — | either build fails; bundle over budget; an image fails to build |
| `e2e` | `build` | any §22 step or Arabic check fails; CSP violation or uncaught error in the console |
| `backup-restore` | `build` (master + nightly) | backup, decrypt, restore or verification fails |
| `publish` | all above (master only) | — pushes `clinic-api:<sha>` / `clinic-web:<sha>` to GHCR |

## Operations documents (`docs/operations/`)

| File | Contents |
|---|---|
| `deployment.md` | prerequisites, DNS, secrets, first deploy, bootstrap, storage choice, managed vs local services |
| `go-live-checklist.md` | every item of spec US10 scenario 1 with tick, who, date |
| `first-day-setup.md` | branch, hours, rooms, users, services, templates, communication settings, patient import |
| `support.md` | how staff report a problem (reference, screen, time, steps), triage owner and response times |
| `incident-response.md` | contain (revoke sessions, rotate secrets, take offline), assess (audit log queries), restore, notify (*verify legal timelines with counsel*), post-mortem template |
| `backup-restore.md` | schedule, retention, keys (who holds the private key, where), restore drill steps, drill log |
| `release-rollback.md` | release by tag, migrations expand/contract, rollback, maintenance page |
| `pilot-exit.md` | D23 criteria with a sign-off table |
