# Server tests

Jest + ts-jest + Supertest against a **dedicated PostgreSQL test database** (name ending in `_test`) and Redis.

## Running

Run **one folder or one file at a time**, on **your own** test database and Redis index — never the whole suite in
one process on a small machine (one Jest process holding many folders grows until hooks time out or the heap runs
out). The shared-machine rules are in `AGENTS.md` (§3 *Shared machine*).

```powershell
docker compose up -d                                   # from the repo root: postgres (5433) + redis
cd server
$env:DATABASE_URL = '<the .env.test URL, database renamed to clinic_system_<you>_test>'
$env:REDIS_DB = '<an index nobody else uses>'
$env:TEST_UPLOAD_DIR = '<a throw-away folder of your own>'   # optional; default: <os tmp>/clinic-system-test-uploads
npx jest tests/patients --maxWorkers=1 --forceExit      # one folder
npx jest tests/patients/phone.test.ts --forceExit       # one file
npx jest tests/patients/phone.test.ts -t "<test name>"  # one test by name
```

## How the database is handled

- `tests/setup/env.ts` loads `server/.env.test`, keeps a `DATABASE_URL` / `REDIS_DB` already set in the environment,
  and **refuses to run** unless the database name ends in `_test` — the development database is never touched.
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
