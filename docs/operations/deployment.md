# Deployment

How to put the clinic system on a real server, using the images and files Phase 5 (US3) built:
`server/Dockerfile`, `deploy/web.Dockerfile`, `deploy/Caddyfile`, `deploy/compose.yaml`, `deploy/env.production.example`
and `deploy/scripts/{deploy.sh,rollback.sh}`. See also `docs/operations/go-live-checklist.md` (the tick-list this
procedure feeds), `docs/operations/release-rollback.md` (later releases) and `specs/026-pilot-readiness/contracts/
operations.md` (the full command/file reference).

## 1. Decide where this runs (hosting decision D3)

Health data residency is a legal decision, not a technical one — `docs/saas-docs/ROADMAP_AND_IMPLEMENTATION.md`
row **D3**: an in-Kingdom region or a local provider, confirmed with legal/counsel advice on PDPL transfer rules
**before any real clinic's data is stored**. Record the answer (provider, region, who approved it, date) in
`docs/operations/go-live-checklist.md` before continuing — the checklist blocks on it.

Once the region is decided, you need:

- One virtual server (2 vCPU / 4 GB is the Phase 9 performance reference) with Docker Engine + Compose v2, reachable
  on ports 80 and 443, **or** the same shape split across managed services (see §4).
- A domain name whose DNS points at that server's address.
- `age` and `rclone` only matter for backups (`docs/operations/backup-restore.md`), not for this deploy.

Sizing reference (the 2026-09 hosting research, carried over when its long guide was retired; it assumes 2–5 staff
and 20–100 visits a day per clinic — confirm with `scripts/perf-timing.ts` before the first paying clinic):

| | 1 clinic | 5 clinics | 10 clinics | 25 clinics |
|---|---|---|---|---|
| CPU / RAM | 1 vCPU / 2 GB | 2 vCPU / 2–4 GB | 2 vCPU / 4 GB | 2–4 vCPU / 4–8 GB |
| Disk | 20 GB SSD | 40 GB SSD | 40–80 GB NVMe | 80–160 GB NVMe |
| Database / uploads | < 0.5 GB / < 1 GB | 0.5–1 GB / 1–5 GB | 1–3 GB / 5–15 GB | 3–8 GB / 15–40 GB |
| Concurrent users | 1–5 | 5–25 | 10–50 | 25–125 |
| Still one server? | yes | yes | yes (object storage advised) | possible (managed database advised) |

Other deployment topics live in their own runbooks: the public site (`public-site.md`), subscription billing, the
payment gateway and `SELLER_*` (`billing.md`), clinic addresses, custom domains and retention (`tenant-lifecycle.md`),
and the identity migration checks (`identity.md`).

## 2. Get the images

CI's `publish` job (`.github/workflows/ci.yml`) pushes `ghcr.io/<owner>/clinic-api:<sha>` and
`ghcr.io/<owner>/clinic-web:<sha>` for every commit that lands on `master` with every other job green. For the
first deploy, pick the `<sha>` of the commit you want (usually the latest on `master`) — that is the `<tag>` every
command below uses. You can also build the images yourself on the server from `server/Dockerfile` /
`deploy/web.Dockerfile` if you are not using GHCR.

## 3. Lay down the deployment files

On the server (or wherever `docker compose` will run from), you need the `deploy/` directory from this repository
(a full clone is simplest, but only `deploy/` is actually read):

```
deploy/Caddyfile
deploy/compose.yaml
deploy/maintenance/index.html
deploy/env.production.example
deploy/scripts/deploy.sh
deploy/scripts/rollback.sh
deploy/backup/Dockerfile          # only if you are running the bundled backup service — see backup-restore.md
```

Copy the example to the real env file (never commit it — it is already in `.gitignore`):

```sh
cp deploy/env.production.example deploy/.env
```

Fill in `deploy/.env`. Every variable is commented in the example file; the ones you must not leave blank in
production:

| Variable | What it is |
|---|---|
| `SITE_ADDRESS` | the public domain (Caddy gets a certificate for it automatically; use `localhost` only for a local smoke test, never in production) |
| `IMAGE_TAG` | the `<sha>` from step 2 |
| `DATABASE_URL` | the Postgres connection string (`migrate` and `api` read this directly) |
| `REDIS_HOST`/`REDIS_PORT`/`REDIS_PASSWORD` | Redis connection — `REDIS_PASSWORD` is **required**; the server refuses to start in production without it |
| `JWT_SECRET` | 32+ random characters, never `secret`/`change-me`/`password`/any other value `server/src/config/env.ts`'s `KNOWN_EXAMPLE_SECRETS` list refuses |
| `CLIENT_URL` | `https://` + `SITE_ADDRESS` — required; the server refuses to start without it |
| `COOKIE_SECURE` | must be `true` in production (the default) — the server refuses `false` |
| `CORS_ORIGINS` | extra allowed origins beyond `CLIENT_URL` (comma list), usually left empty |
| `TRUST_PROXY` | `1` — exactly one hop (Caddy) sits in front of the API |
| `SUPPORT_PHONE`/`SUPPORT_WHATSAPP`/`SUPPORT_EMAIL` | at least one, so the in-app Help guide and the support runbook have a contact — see `docs/operations/support.md` |
| `BACKUP_AGE_RECIPIENT`/`BACKUP_REMOTE`/`BACKUP_HEARTBEAT_URL` | required if you run the bundled `backup` service — see `docs/operations/backup-restore.md` |

Leave `MINIO_ROOT_USER`/`MINIO_ROOT_PASSWORD` empty and never enable the `local-s3` profile in production — it
exists only to exercise `STORAGE_DRIVER=s3` locally/in CI without a real bucket.

## 4. Choose managed or bundled Postgres/Redis

`deploy/compose.yaml` always builds/runs `web` (Caddy), `migrate` (one-shot `prisma migrate deploy`), `api` and
`backup`. Two optional Compose **profiles** add self-contained dependencies for a single-VM pilot:

- `local-services` — bundles `postgres:15-alpine` and `redis:7-alpine` (with `--appendonly yes --requirepass`) as
  containers on the same host. Simplest to start with; the whole pilot's data loss window on an unplanned outage is
  bounded by the hourly backup (≤ 1 hour, decision D10) rather than continuous replication.
- *(no profile)* — point `DATABASE_URL` and `REDIS_HOST`/`PORT`/`PASSWORD` at managed services instead (e.g. a
  managed Postgres with point-in-time recovery, ≤ 15 minutes data loss, and a managed Redis). This is what D10
  recommends when the provider offers it; record which one the clinic actually runs on in the go-live checklist.

`local-s3` (MinIO) is for staging/E2E/CI only — see §5.

## 4b. Database roles and row-level security (feature 028)

One database, three connections, three roles — the database itself keeps clinics apart, so the API must not be able to
skip the policies:

| Variable | Role | Used by |
|---|---|---|
| `DATABASE_URL` | `clinic_app` — no superuser, no `BYPASSRLS`, owns nothing | the API: every clinic query carries the organisation |
| `DATABASE_BYPASS_URL` | `clinic_bypass` — `BYPASSRLS` | the audited cross-organisation client (console, jobs, sign-in look-ups) |
| `DATABASE_MIGRATION_URL` | the database owner | `prisma migrate deploy` and the role script only |

- **Bundled Postgres** (`local-services`): the `migrate` service creates/refreshes both roles before every deploy
  (`node dist/cli/db-roles.js`, from `DB_APP_PASSWORD` / `DB_BYPASS_PASSWORD`), runs the migrations, then grants again.
- **Managed Postgres**: create the roles once as the owner (the provider's console, or `psql "$DATABASE_MIGRATION_URL" -v
  app_password="'…'" -v bypass_password="'…'" -f server/prisma/roles.sql`), then deploy as usual. The script is
  idempotent — re-run it after a restore to a new instance.
- **Verify** after the first deploy and after every restore: `docker compose … run --rm api node dist/cli/rls-check.js`
  prints the covered and the global tables and the application role's flags; it exits 1 when a clinic table has no
  forced policy or the role can bypass. The API refuses to start in production when `DATABASE_URL` connects as a superuser
  or a `BYPASSRLS` role, or when `DATABASE_BYPASS_URL` is missing.
- **Development**: `npm run db:roles` (needs `DATABASE_MIGRATION_URL`), then point `DATABASE_URL` at `clinic_app`
  (`server/.env.example`). A superuser `DATABASE_URL` still works but logs a warning and gives no isolation.

## 5. Choose document storage

Documents, photos and logos default to the local disk (`STORAGE_DRIVER=local`, the `uploads` named volume mounted
into `api`). To use an S3-compatible bucket instead (decision D9 — any provider, never a public bucket, files are
always streamed back through the authorised API endpoints, never a pre-signed link):

1. Set `STORAGE_DRIVER=s3` and fill `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`,
   `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE` (`true` for most self-hosted/MinIO-compatible endpoints, `false`
   for AWS S3 itself), `S3_SERVER_SIDE_ENCRYPTION` (`AES256` works without a KMS key on most providers).
2. If you already have files on the local disk from an earlier local-storage deploy, copy them in once:
   ```sh
   docker compose -f deploy/compose.yaml exec api node dist/cli/storage-copy.js --dry-run   # lists what would move
   docker compose -f deploy/compose.yaml exec api node dist/cli/storage-copy.js              # copies + verifies by checksum
   docker compose -f deploy/compose.yaml exec api node dist/cli/storage-copy.js              # re-run: reports 0 copied, confirming it is safe to re-run
   ```
   `storage-copy` never deletes the local files; it only copies into the bucket and verifies each by size + sha256.

## 6. First deploy

```sh
cd deploy
docker compose -f compose.yaml --env-file .env up -d                                  # managed Postgres/Redis
# or, bundling them on this VM:
docker compose -f compose.yaml --profile local-services --env-file .env up -d
```

`migrate` runs to completion (applying every pending Prisma migration) before `api` is allowed to start; `web`
(Caddy) gets its TLS certificate for `SITE_ADDRESS` automatically on first request. Confirm:

```sh
curl -s https://<SITE_ADDRESS>/health/ready        # {"status":"success", ...} once ready
docker compose -f compose.yaml ps                   # api/web/migrate (exited 0)/backup all healthy
```

## 7. Create the first Owner (no default credentials — decision D6)

The development seed account (`admin@clinic.com`) refuses to run when `APP_ENV=production`. Production's first
account is created by `bootstrap` instead, run once per organisation:

```sh
echo -n 'a-strong-password-nobody-could-guess' > /tmp/owner-password   # never typed into shell history
docker compose -f compose.yaml --env-file .env exec \
  -e OWNER_PASSWORD_FILE=/tmp/owner-password \
  api node dist/cli/bootstrap.js \
    --org-name "Clinic name" --org-name-ar "اسم العيادة" \
    --country SA --timezone Asia/Riyadh --currency SAR \
    --branch-name "Main" \
    --owner-email owner@clinic.example.com --owner-first-name "..." --owner-last-name "..."
rm /tmp/owner-password
```

`bootstrap` refuses a weak or well-known password, a password containing the e-mail's own name, a missing
required argument, and running it a second time for an organisation that already has an active Owner. A
successful run prints `bootstrap complete: org=… branch=… owner=…` and writes an audit entry (*bootstrap*). Sign
in as that Owner at `https://<SITE_ADDRESS>/` and continue with `docs/operations/first-day-setup.md`.

## 7b. The operator console (feature 027)

The console (`admin/`, the "super admin dashboard") is a separate app served on its own host, `admin.<domain>`, by the same
`web` container. Nothing about it is reachable from the clinic app's host.

1. **DNS**: point `admin.<domain>` at the same server as the clinic app and set `ADMIN_ADDRESS=admin.<domain>` (and
   `ADMIN_URL=https://admin.<domain>`) in `deploy/.env`. Caddy gets its certificate the same way as for the app host.
2. **Allowed addresses (required)**: set `PLATFORM_ALLOWED_IPS` to a space- or comma-separated list of addresses / CIDR ranges
   (office, VPN). Any other address gets a plain 404 from Caddy *and* from the API — the console's existence is not revealed.
   *Locked yourself out?* From the server shell edit `PLATFORM_ALLOWED_IPS` in `deploy/.env` and run
   `docker compose up -d web api`; no data is touched.
3. **Master key (required in production)**: create `deploy/secrets/platform-master-key.json` containing
   `{ "keys": { "k1": "<base64 of 32 random bytes>" } }` (for example `openssl rand -base64 32`), mode 600, never committed, and set
   `PLATFORM_MASTER_KEY_FILE=/run/secrets/platform-master-key.json` and `PLATFORM_MASTER_KEY_ID=k1`. It seals clinic channel
   credentials and operators' authenticator secrets. The API refuses to start in production without it, or when a stored secret
   names a key the file lacks. **Back the file up separately from the database backups** — without it those secrets cannot be opened.
4. **Rotating the key**: add `"k2": "<new key>"` to the file, set `PLATFORM_MASTER_KEY_ID=k2`, restart, then run
   `docker compose exec api node dist/cli/rewrap-secrets.js` (re-wraps data keys only; ciphertext is untouched). Check with
   `node dist/cli/rewrap-secrets.js --check` that nothing is left under `k1` before removing it from the file.
5. **First operator**: `docker compose exec api node dist/cli/platform-bootstrap.js --email <you> --name "<name>"` with
   `PLATFORM_OWNER_PASSWORD_FILE` pointing at a file holding the password (never on the command line). The first sign-in sets the
   authenticator up and shows ten recovery codes once. A lost authenticator and codes: `node dist/cli/platform-reset-factor.js --email <you>`.
6. Also required: `PLATFORM_JWT_SECRET` (different from `JWT_SECRET`).

## 8. Error tracking (optional)

Leave `ERROR_TRACKING_DSN` empty and nothing changes — no Sentry SDK is even imported. Set it to forward 5xx
errors and reported client crashes (scrubbed of personal data first) to a Sentry-compatible tracker; D7 recommends
a self-hosted or in-region one for the same residency reason as §1.

## 9. Observability (feature 029, optional)

A self-hosted log store, collector and alerting screen next to the application — on by default behaviour is
unchanged when this is skipped (every service still logs to its own output). Full runbook: `docs/operations/logging.md`.

1. `mkdir deploy/secrets && printf '%s' '<a strong password>' > deploy/secrets/grafana_admin_password` — the stack
   refuses to start without this file, and the default `admin/admin` never works.
2. Set `GRAFANA_ALERT_EMAILS` (comma-separated) before go-live, or alerts fire but nothing is sent — see
   `docs/operations/logging.md#alerts`.
3. `OBSERVABILITY=true` makes `deploy/scripts/deploy.sh` include `deploy/compose.observability.yaml` automatically and
   checks `LOG_RETENTION_DAYS` is 7–90.
4. `LOGS_HOST` (default `logs.localhost`) is reachable only from `PLATFORM_ALLOWED_IPS` — the same allow-list as the
   console.
5. Each administrator gets a personal Grafana account (Administration → Users); the platform owner is the only
   administrator.

## Reference

Every variable: `deploy/env.production.example`. Every command and file this feature produced: `specs/
026-pilot-readiness/contracts/operations.md`. Releasing a second version and rolling back: `docs/operations/
release-rollback.md`. Backups: `docs/operations/backup-restore.md`. What to do if something breaks mid-deploy:
`docs/operations/incident-response.md`.
