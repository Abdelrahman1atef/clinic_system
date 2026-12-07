# Server tests

Jest + ts-jest + Supertest against a **dedicated PostgreSQL test database** (name ending in `_test`) and Redis.

## Running

Run **one folder or one file at a time**, on the dedicated worktree test database `clinic_078_accounting_wt_test`
on local port 5434 and the isolated test Redis container on local port 6381 — never the whole suite in
one process on a small machine (one Jest process holding many folders grows until hooks time out or the heap runs
out). The shared-machine rules are in `AGENTS.md` (§3 *Shared machine*).

```powershell
docker compose up -d                                   # from the repo root; the worktree test service exposes PostgreSQL on 5434
docker run --detach --name clinic_078_accounting_wt_redis --publish 127.0.0.1:6381:6379 redis:7-alpine
cd server
$pgEnv = docker inspect clinic_w0_pg --format '{{range .Config.Env}}{{println .}}{{end}}'
$pgPassLine = $pgEnv | Where-Object { $_ -like 'POSTGRES_PASSWORD=*' } | Select-Object -First 1
$pgPass = $pgPassLine.Substring('POSTGRES_PASSWORD='.Length)
$env:TEST_DATABASE_URL = 'postgresql://postgres:{0}@localhost:5434/clinic_078_accounting_wt_test?schema=public' -f [uri]::EscapeDataString($pgPass)
$env:TEST_DB_ROLE_PASSWORD = [guid]::NewGuid().ToString('N')  # ephemeral password for disposable app/bypass roles
$env:REDIS_URL = 'redis://127.0.0.1:6381/0'
$env:TEST_UPLOAD_DIR = '<a throw-away folder of your own>'   # optional; default: <os tmp>/clinic-system-test-uploads
npx jest tests/patients --maxWorkers=1 --forceExit      # one folder
npx jest tests/patients/phone.test.ts --forceExit       # one file
npx jest tests/patients/phone.test.ts -t "<test name>"  # one test by name
```

## How the database is handled

- `tests/setup/env.ts` requires an explicit `TEST_DATABASE_URL`; it never falls back to `DATABASE_URL`. It only
  accepts PostgreSQL loopback on port 5434 and a `clinic_078_accounting_*_test` database. Before migration or reset,
  the harness checks `current_database()` against the URL. Credentials are never included in guard errors.
- The worktree test process uses its own Redis instance on loopback port 6381 and database 0. Do not point it at the
  development Redis service: `resetDb()` clears the selected test database between suites.
- `tests/setup/global-setup.ts` runs once per Jest process: empties `TEST_UPLOAD_DIR`, creates the database if missing,
  creates the `clinic_app` / `clinic_bypass` roles, applies the recorded migrations (`prisma migrate deploy`) and
  truncates every table.
- Suites call `resetDb()` (`tests/setup/db.ts`), then the seed/login helpers of `tests/setup/auth.ts`.
- Message assertions use `tests/setup/i18n.ts` (`msg('errors.unauthorized', 'ar')`) — real catalogue strings, never
  hard-coded text.

## Layout

About 75 folders under `server/tests/`, in five groups: **rules** (`architecture`, `security`, `rls`, `isolation`,
`tenancy`, `rbac`, `migrations`, `locales`, `config`, `middleware`, `observability`), **clinic modules** (`patients`,
`appointments`, `encounters`, `dental`, `perio`, `billing`, `communication`, `segmentation`, `reports`, `derm`, `auth`,
`identity`, …), **platform** (`platform`, `plans`, `entitlements`, `subscriptions`, `support-sessions`, `lifecycle`,
`tenant-export`, `tenant-deletion`, `domains`, …), **public site** (`public`, `signup`, `leads`) and **harness**
(`setup`, `fixtures` — JSON reference data shared with the client mirrors).
