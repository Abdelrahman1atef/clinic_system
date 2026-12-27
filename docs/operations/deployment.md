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

Provider options per market and tier, prices, the residency rules in plain words, the account-to-first-clinic steps and
the scaling roadmap: `docs/operations/hosting.md` (checked 2026-10-28). It informs D3; it does not decide it.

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

Three images make a release, named `<IMAGE_REGISTRY>/clinic-api`, `clinic-web` and `clinic-backup`, tagged with the release
revision (D3 P6). There is no `latest`: `deploy.sh` and `build-images.sh` refuse an empty tag and `latest`, because a moving tag
cannot be rolled back to.

Build and publish them from **any machine with Docker and a checkout of the release commit** — not necessarily the server:

```sh
git checkout <sha>                                      # the release commit - record it (release-rollback.md)
set -a; . deploy/.env; set +a                           # IMAGE_REGISTRY and the public site's PUBLIC_* build settings
deploy/scripts/build-images.sh <sha12> --push           # api, web, backup -> $IMAGE_REGISTRY (docker login first)
```

The `web` image bakes the public site's `PUBLIC_*` build settings in (an image built without them points at `localhost`,
DOC-OPS-05); only `PUBLIC_APP_URL` can also be changed at run time, from the web container's environment (`/site-config.js`).
When CI is switched on (`gh workflow enable CI`), its `publish` job pushes `ghcr.io/<owner>/clinic-api|clinic-web|clinic-backup:<sha>`
for every green `master` commit — without `PUBLIC_*` build arguments, so build `web` yourself whenever the public site is exposed.
Local-only testing: `ALLOW_LOCAL_IMAGES=true` lets `deploy.sh` use (and build) images that are not in a registry.

## 3. Lay down the deployment files

On the server (or wherever `docker compose` will run from) you need only the **`deploy/` folder** — the compose files, the
scripts and your `.env` — and access to the registry (D3 P6: a deploy pulls the three images by tag and needs no git
checkout; the Caddyfile and the maintenance page are inside the web image). The backup is not optional: since 043
`deploy.sh` stops the release when the backup service is not running. A host that bundles Postgres and Redis (`local-services`) has them started
before the pre-deploy backup; the very first deploy of an empty database passes `--first-deploy` once (`deploy.sh <tag> --first-deploy`: nothing to back up, no backup
role yet; a flag only - not read from the environment or `.env` - printed as a WARNING and refused when the database already holds
migrations), and a release that does not become healthy brings the previous API, web proxy and backup service back (D3 live checks, 2026-11-03).

Copy the example to the real env file (never commit it — it is already in `.gitignore`):

```sh
cp deploy/env.production.example deploy/.env
```

Fill in `deploy/.env` **completely before the first `up`** — the API refuses to start in production when any of these is
missing or weak, and `migrate` needs the role passwords (audit 2026-10-25 DOC-OPS-03: the console and role settings used
to be listed only in §4b / §7b, after the first deploy had already failed). Every variable is commented in the example
file; the ones you must not leave blank in production:

| Variable | What it is |
|---|---|
| `SITE_ADDRESS` | the public domain (Caddy gets a certificate for it automatically; use `localhost` only for a local smoke test, never in production) |
| `IMAGE_TAG` | the `<sha>` from step 2 |
| `IMAGE_REGISTRY` | where the three images are pulled from (`ghcr.io/<your-org-or-user>` or any registry, step 2). **Do not leave it blank**: `compose.yaml`, `compose.split.yaml`, `build-images.sh` and `deploy.sh` fall back to `ghcr.io/abdelrahman1atef`, which is where the CI `publish` job puts them (`.github/workflows/ci.yml`); set it only when the images live somewhere else |
| `DATABASE_URL` | the Postgres connection string (`migrate` and `api` read this directly) |
| `REDIS_HOST`/`REDIS_PORT`/`REDIS_PASSWORD` | Redis connection — `REDIS_PASSWORD` is **required**; the server refuses to start in production without it |
| `JWT_SECRET` | 32+ random characters, never `secret`/`change-me`/`password`/any other value `server/src/config/env.ts`'s `KNOWN_EXAMPLE_SECRETS` list refuses |
| `CLIENT_URL` | `https://` + `SITE_ADDRESS` — required; the server refuses to start without it |
| `COOKIE_SECURE` | must be `true` in production (the default) — the server refuses `false` |
| `CORS_ORIGINS` | extra allowed origins beyond `CLIENT_URL` (comma list), usually left empty |
| `TRUST_PROXY` | `1` — exactly one hop (Caddy) sits in front of the API |
| `DATABASE_BYPASS_URL`, `DATABASE_MIGRATION_URL` | the `clinic_bypass` and owner connections (§4b) — the API refuses to start without the bypass URL |
| `DB_APP_PASSWORD`/`DB_BYPASS_PASSWORD` | the passwords `migrate` gives `clinic_app` / `clinic_bypass` — must match the passwords inside `DATABASE_URL` / `DATABASE_BYPASS_URL` |
| `SESSION_STORE`, `LIMITER_STORE`, `CHALLENGE_STORE`, `QUEUE_DRIVER`, `CACHE_STORE` | which profile the installation runs (079). Unset is the hosted profile: Redis holds sessions, the rate-limit windows, the sign-in challenges and the queue, and the read-through cache. `postgres`/`postgres`/`postgres`/`postgres`/`none` is the local one: one service, nothing on a request path reaching Redis, and no cache at all - `remember()` queries through. `deploy/env.local.example` carries the local values, so an installation built from it needs no second service. `CHALLENGE_STORE` is the one a clinic cannot do without, but **not** for the reason it used to have: #694 removed the clinic's second factor, so a clinic sign-in stores no challenge any more. What still does is the **operator console** - its passkey ceremonies and its step-up window are challenge-backed, and the platform realm is unchanged - so with no store the console answers 500 where a clinic no longer would (#360) |
| `DB_QUEUE_PASSWORD`, `DATABASE_QUEUE_URL` | the password `migrate` gives `app_queue` and the connection the API's queue uses. `app_queue` holds `SELECT/INSERT/UPDATE/DELETE` on `pgboss.*` and nothing in `public`. **Required** in the postgres profile: the queue refuses to start without it rather than falling back to the bypass connection, and readiness reports the installation not ready. `migrate` runs `node dist/cli/queue-schema.js` last, which creates pg-boss's own objects **as the owner** (the role the default privileges are scoped to) so the runtime can start with `migrate: false` |
| `DB_STORE_PASSWORD`, `DATABASE_SESSION_STORE_URL` | the password `migrate` gives `app_session_store` and the connection the API, the worker and the CLIs use it with — sessions, rate-limit windows and the claim/lock rows. **Required**: a process without the URL fails the operation rather than running it unprotected, so a deployment that forgets it starts and then refuses every lock, claim and sign-in |
| `PLATFORM_JWT_SECRET` | 32+ random characters, different from `JWT_SECRET` (the operator console, §7b) |
| `ADMIN_ADDRESS`/`ADMIN_URL` | the console's host and `https://` address (§7b) — `ADMIN_URL` is required |
| `PLATFORM_ALLOWED_IPS` | **space-separated** addresses / CIDR ranges allowed to reach the console — a comma breaks Caddy's configuration and takes every site down (audit OPS-06) |
| `PLATFORM_MASTER_KEY_FILE` | `/run/secrets/platform-master-key.json` — **create the file before the first `up`** (§7b step 3) |
| `PUBLIC_CHALLENGE_SECRET` | 32+ random characters — signs the public site's bot check |
| `SUPPORT_PHONE`/`SUPPORT_WHATSAPP`/`SUPPORT_EMAIL` | at least one, so the in-app Help guide and the support runbook have a contact — see `docs/operations/support.md` |
| `BACKUP_AGE_RECIPIENT`/`BACKUP_REMOTE` | the backup's public key and off-site remote — see `docs/operations/backup-restore.md` |
| `ALLOW_SANDBOX_EINVOICING` | **required** while the only e-invoicing provider is the sandbox (044): `true`, and every platform invoice prints as a test document — or real `SELLER_*` details and a real provider |
| `BACKUP_HEARTBEAT_URL` | **required** (043): the external dead man's switch the hourly backup pings — the API refuses to start without it |
| `SMTP_HOST` (+ `SMTP_*`) | without it password resets and invitations are logged and never sent (owner item P-4) |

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

**Redis 6.2 or later is the floor** (#257). The bundled image is 7-alpine, and the code no longer needs 7: the rate limiter's counter and window are one Lua
script, because `EXPIRE key 60 NX` is 7.0-only syntax and on 6.2 it made the login endpoint answer 503 for every request in the bucket. Declare it here and in the
go-live checklist so the next 7.0-only command is a decision rather than an accident: a clinic running its own container or an older managed instance must be on
6.2+, and the degraded fallback below covers the case where Redis is unreachable entirely.

`local-s3` (MinIO) is for staging/E2E/CI only — see §5.

## 4b. Database roles and row-level security (feature 028)

One database, three connections, three roles — the database itself keeps clinics apart, so the API must not be able to
skip the policies:

| Variable | Role | Used by |
|---|---|---|
| `DATABASE_URL` | `clinic_app` — no superuser, no `BYPASSRLS`, owns nothing | the API: every clinic query carries the organisation |
| `DATABASE_BYPASS_URL` | `clinic_bypass` — member of the group role `clinic_rls_bypass` (D3 P1: one permissive `rls_bypass` policy per table; no `BYPASSRLS` attribute needed, so a managed PostgreSQL works) | the audited cross-organisation client (console, jobs, sign-in look-ups) |
| `DATABASE_MIGRATION_URL` | the database owner (`CREATEROLE`, `CREATEDB`; a superuser is not needed) — also a member of `clinic_rls_bypass`, so migration data steps see every clinic | `prisma migrate deploy` and the role script. **It is not in the API's environment** (audit SEC-08): `api` (and the `worker` of `compose.split.yaml`) still read `deploy/.env`, but their `environment:` empties `DATABASE_MIGRATION_URL`, `DB_APP_PASSWORD` and `DB_BYPASS_PASSWORD`, so only `migrate` holds them. `app_session_store`'s password is the exception and is in the API by design: `DATABASE_SESSION_STORE_URL` is the API's own store connection (#270) (`tests/architecture/api-env.test.ts`). Because of that `DATABASE_URL` and `DATABASE_BYPASS_URL` must carry their passwords literally, not as `${DB_APP_PASSWORD}` references; one-off commands that need the owner connection (`db-roles`, a restore) take it with `-e` on `docker compose run`. The `backup` service gets a minimal environment of its own |

- **Bundled Postgres** (`local-services`): the `migrate` service creates/refreshes both roles before every deploy
  (`node dist/cli/db-roles.js`, from `DB_APP_PASSWORD` / `DB_BYPASS_PASSWORD`), runs the migrations, then grants again.
  **The second run is load-bearing, not tidy** (079): `db-roles` revokes `EXECUTE` from `PUBLIC` on every function in
  `public` and grants it back only to the functions attached to a trigger, so a guard function a migration has just
  created is callable by the application role only after `db-roles` has run behind it. Drop the trailing run and every
  guarded write fails with `permission denied for function`.
- **Managed Postgres**: create the roles once as the owner (the provider's console, or `psql "$DATABASE_MIGRATION_URL" -v
  app_password="'…'" -v bypass_password="'…'" -f server/prisma/roles.sql`), then deploy. The script is
  idempotent — re-run it after a restore to a new instance. **This does not replace the role step of every deploy**: the
  `migrate` service always runs `node dist/cli/db-roles.js && npx prisma migrate deploy && node dist/cli/db-roles.js`
  (`deploy/compose.yaml`), with or without the `local-services` profile. So on a managed database the connection in
  `DATABASE_MIGRATION_URL` must keep the rights to `CREATE`/`ALTER ROLE` (the script sets both roles' attributes and
  passwords) and to `GRANT` on the tables, `DB_APP_PASSWORD` and `DB_BYPASS_PASSWORD` must stay set (`db-roles` refuses to run in production
  without them), and it does not need `SUPERUSER` or `BYPASSRLS` (a non-superuser owner names neither attribute —
  `roleAttributes` in `server/src/cli/db-roles.ts`). Whether a given provider's owner role is allowed those statements is
  not verified here: run the first deploy on a staging copy of the provider before the real one.
- **Verify** after the first deploy and after every restore: `docker compose … run --rm api node dist/cli/rls-check.js`
  prints the covered and the global tables and the application role's flags; it exits 1 when a clinic table has no
  forced policy, a table lacks its `rls_bypass` policy, or the application role can bypass (superuser, `BYPASSRLS` or a member of `clinic_rls_bypass`). The API refuses to start in production when `DATABASE_URL` connects as a superuser
  or a `BYPASSRLS` role, or when `DATABASE_BYPASS_URL` is missing. Both also check the other direction (#915): a `clinic_bypass`
  that has lost `clinic_rls_bypass` gets empty answers instead of errors, so nobody can sign in. Repair: run `db-roles` again.
- **Development**: `npm run db:roles` (needs `DATABASE_MIGRATION_URL`), then point `DATABASE_URL` at `clinic_app`
  (`server/.env.example`). A superuser `DATABASE_URL` still works but logs a warning and gives no isolation.

## 5. Choose document storage

Documents, photos and logos default to the local disk (`STORAGE_DRIVER=local`, the `uploads` named volume mounted
into `api`). To use an S3-compatible bucket instead (decision D9 — any provider, never a public bucket, files are
always streamed back through the authorised API endpoints, never a pre-signed link):

0. **Turn on bucket versioning before the first document is stored** (audit OPS-03). The API and `storage-copy` never delete, but an overwrite, a mistaken lifecycle rule or a stolen key can; versioning (or Object Lock) is the only way back, and it is the backup of the documents on this driver (`backup.sh` does not touch the bucket). Keep non-current versions for at least 30 days. Go-live checklist C6.
1. Set `STORAGE_DRIVER=s3` and fill `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`,
   `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE` (`true` for most self-hosted/MinIO-compatible endpoints, `false`
   for AWS S3 itself), `S3_SERVER_SIDE_ENCRYPTION` (`AES256` works without a KMS key on most managed providers; leave it empty for the bundled `local-s3` MinIO, which refuses it — the readiness check fails the deploy instead of every upload).
2. If you already have files on the local disk from an earlier local-storage deploy, copy them in once:
   ```sh
   docker compose -f deploy/compose.yaml exec api node dist/cli/storage-copy.js --dry-run   # lists what would move
   docker compose -f deploy/compose.yaml exec api node dist/cli/storage-copy.js              # copies + verifies by checksum
   docker compose -f deploy/compose.yaml exec api node dist/cli/storage-copy.js              # re-run: reports 0 copied, confirming it is safe to re-run
   ```
   `storage-copy` never deletes the local files; it only copies into the bucket and verifies each by size + sha256.

## 6. First deploy

Before this step: §3's table is complete, the master-key file of §7b step 3 exists, DNS points both hosts at the
server (§7b step 1), and the images are built (§2).

```sh
cd deploy
docker compose -f compose.yaml --env-file .env up -d                                  # managed Postgres/Redis
# or, bundling them on this VM:
docker compose -f compose.yaml --profile local-services --env-file .env up -d
```

`migrate` runs to completion (applying every pending Prisma migration) before `api` is allowed to start; `web`
(Caddy) gets its TLS certificate for `SITE_ADDRESS` automatically on first request. If the API keeps restarting,
`docker compose logs api` names the refused setting (`… is required in production`). Confirm:

```sh
curl -s https://<SITE_ADDRESS>/health/ready        # {"status":"success", ...} once ready
docker compose -f compose.yaml ps                   # api and web healthy, migrate exited 0, backup running (the backup service has no health check - its signal is the heartbeat, D2)
docker compose -f compose.yaml --env-file .env run --rm api node dist/cli/rls-check.js   # must exit 0, no PROBLEM line
```

## 7. Create the first Owner (no default credentials — decision D6)

The development seed account (`admin@clinic.com`) refuses to run when `APP_ENV=production`. Production's first
account is created by `bootstrap` instead, run once per organisation:

```sh
docker compose -f compose.yaml --env-file .env exec \
  api node dist/cli/bootstrap.js \
    --org-name "Clinic name" --org-name-ar "اسم العيادة" \
    --country SA --timezone Asia/Riyadh --currency SAR \
    --branch-name "Main" \
    --owner-email owner@clinic.example.com --owner-first-name "..." --owner-last-name "..."
# → prompts "Owner's password:" — typed characters are hidden, nothing reaches the shell history or a file
```

`OWNER_PASSWORD_FILE` is read **inside the container** — a file written on the host is invisible there (audit
2026-10-25 DOC-OPS-01). Use it only for scripted runs, with the file created inside the container (as
`e2e/global-setup.ts` does) and removed afterwards.

`bootstrap` refuses a weak or well-known password, a password containing the e-mail's own name, a missing
required argument, and running it a second time for an organisation that already has an active Owner. A
successful run prints `bootstrap complete: org=… branch=… owner=… services=… added, … already present` and writes an audit
entry (*bootstrap*). The branch's price list is seeded in the same run: the 23 default services, and for a dental clinic
the bilingual catalogue (98 entries, 15 categories) with its SAR references as editable defaults. Sign in as that Owner at
`https://<SITE_ADDRESS>/` and continue with `docs/operations/first-day-setup.md`.

### Filling a price list on an installation that already exists

A clinic installed before the price list was seeded has an empty one, and nothing in the app fills it (issue #527). Run the
same insert-only seeder once, as the installation's own user:

```sh
docker compose -f compose.yaml --env-file .env exec api node dist/cli/seed-services.js
```

On a native Windows installation:

```powershell
& "C:\Program Files\Kelancare\Host\node\node.exe" --env-file=C:\ProgramData\Kelancare\Configuration\.env `
  "C:\Program Files\Kelancare\Host\app\dist\cli\seed-services.js"
```

`--org-id` or `--org-name` limits it to one clinic, `--branch-id` to one branch. It adds only what is missing, so a second
run adds nothing, and it never changes a price, a status, or a name the clinic set. It prints what it added and what was
already there, which is how an operator tells "nothing was added because nothing was missing" from "nothing was added
because the command found nothing". An entry the clinic renamed is kept as it is and reported under the name it was found
by; the 85 entries carrying a source code (DENT-…) are recognised by that code, while the 13 without one are recognised by
name only, so a renamed one of those is added again under the catalogue's name.

## 7b. The operator console (feature 027)

The console (`admin/`, the "super admin dashboard") is a separate app served on its own host, `admin.<domain>`, by the same
`web` container. Nothing about it is reachable from the clinic app's host.

1. **DNS**: point `admin.<domain>` at the same server as the clinic app and set `ADMIN_ADDRESS=admin.<domain>` (and
   `ADMIN_URL=https://admin.<domain>`) in `deploy/.env`. Caddy gets its certificate the same way as for the app host.
2. **Allowed addresses (required)**: set `PLATFORM_ALLOWED_IPS` to a **space-separated** list of addresses / CIDR ranges
   (office, VPN) — a comma breaks Caddy's configuration and takes all three sites down. Any other address gets a plain 404 from Caddy *and* from the API — the console's existence is not revealed.
   **A wide range stops the API at start-up (audit T2-6):** a *public* range must be `/16` or longer for IPv4 and `/48` or longer for IPv6 (the error names the entry);
   a range entirely inside a private or loopback block (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `127.0.0.0/8`, `fc00::/7`, `::1/128`) may be as wide as that block. List a VPN or office by its real
   range, not a whole provider's. An IPv6 range inside `::ffff:0:0/96` (IPv4-mapped, e.g. `::ffff:203.0.113.0/120`) is refused too, because it would match IPv4 clients: write the IPv4 form (`203.0.113.0/24`).
   *Locked yourself out?* From the server shell edit `PLATFORM_ALLOWED_IPS` in `deploy/.env` and run
   `docker compose up -d web api`; no data is touched.
3. **Master key (required in production)**: create `deploy/secrets/platform-master-key.json` containing
   `{ "keys": { "k1": "<base64 of 32 random bytes>" } }` (for example `openssl rand -base64 32`), **readable by the API's user (uid 1000)**: `chown 1000:1000 deploy/secrets/platform-master-key.json && chmod 400` (a root-owned file with mode 600 is unreadable inside the container and the API refuses to start - audit C7-24), never committed, and set
   `PLATFORM_MASTER_KEY_FILE=/run/secrets/platform-master-key.json` and `PLATFORM_MASTER_KEY_ID=k1`. It seals clinic channel
   credentials and operators' authenticator secrets. The API refuses to start in production without it, or when a stored secret
   names a key the file lacks. **Back the file up separately from the database backups** — without it those secrets cannot be opened.
   *C7-24:* `compose.yaml` mounts only this one file into `api` (and the `worker` of `compose.split.yaml`), not the `deploy/secrets` folder, and with `create_host_path: false`: `docker compose up` stops with an error when the file is missing instead of creating an empty folder in its place - create it before the first `up`.
4. **Rotating the key**: add `"k2": "<new key>"` to the file, set `PLATFORM_MASTER_KEY_ID=k2`, restart, then run
   `docker compose exec api node dist/cli/rewrap-secrets.js` (re-wraps data keys only; ciphertext is untouched). Check with
   `node dist/cli/rewrap-secrets.js --check` that nothing is left under `k1` before removing it from the file.
5. **First operator**: `docker compose exec api node dist/cli/platform-bootstrap.js --email <you> --name "<name>"` — it prompts
   for the password with the typed characters hidden (never on the command line; `PLATFORM_OWNER_PASSWORD_FILE`, if used, is
   read inside the container — DOC-OPS-01). The first sign-in sets the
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

## Container limits and restarting an unhealthy API (audit C7-23)

`deploy/compose.yaml` caps memory and process count of every service it builds (`API_MEMORY_LIMIT` 1536m, `WEB_MEMORY_LIMIT` 512m, `MIGRATE_MEMORY_LIMIT` 768m,
`BACKUP_MEMORY_LIMIT` 768m - raise them in `deploy/.env` for a large clinic or a big dump), drops every Linux capability the service does not use and sets
`no-new-privileges`. The `web` proxy keeps only `CHOWN`, `DAC_OVERRIDE`, `SETUID`, `SETGID` (the one-time takeover of an older root-owned `/data` volume, then the
drop to the `caddy` user) and `NET_BIND_SERVICE` (ports 80 and 443), and runs on a read-only file system with `/tmp` in memory. If a proxy upgrade ever needs a
writable path, the e2e stack (`web` is part of it) shows it before production does.

Docker marks a container `unhealthy` but never restarts it. On a single server, add the optional watcher: `docker compose -f deploy/compose.yaml -f
deploy/compose.autoheal.yaml --env-file deploy/.env up -d` restarts the `api` (and `worker`) while its health check keeps failing. It needs the Docker socket
read-write - read the trade-off at the top of that file first; on a platform with its own orchestrator, rely on that instead.

### 4a. What happens when Redis is unreachable

The credential buckets (sign-in, refresh, forgot/reset) fail closed on the *decision*, not on the door. If the counter cannot be read, a coarse in-process bucket
per instance keeps a limit for the duration and every use is logged with `source: 'fallback'`; when it refuses, the answer is `errors.rate_limit_unavailable`, not
`errors.service_unavailable`. A cache hiccup must not be a login outage - that is what #257 was.
