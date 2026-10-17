# Coworker setup guide — run every app on your machine

Step by step, from a clean Windows/macOS/Linux machine to all apps running. About 20 minutes.

## What you will run

| App | Folder | URL | What it is |
|---|---|---|---|
| API | `server/` | http://localhost:5000 | Express + Prisma (health: `/health`, `/health/ready`) |
| Clinic app | `client/` | http://localhost:5173 | React + Vite, the staff-facing system (Arabic/English) |
| Operator console | `admin/` | http://localhost:5174 | React + Vite, the platform (SaaS) admin |
| Shared UI kit | `packages/ui/` | — | `@clinic/ui`, used by `client/` and `admin/`; no server of its own |
| Database | Docker | `localhost:5433` | PostgreSQL 15 |
| Redis | Docker | `localhost:6379` | Redis 7 (**required** — queues, sessions, caches) |
| End-to-end tests | `e2e/` | — | Playwright, optional (step 12) |

The public website (`landing/`) is not built yet.

## 1. Install the tools

- **Node.js 24.x** (the repo requires `>=24 <25`). Check with `node -v`.
- **Git**.
- **Docker Desktop** (running) — provides PostgreSQL and Redis.
- An editor. VS Code is fine.

## 2. Get the code

```powershell
git clone <repository-url> clinic_system
cd clinic_system
git checkout master        # or the branch you were asked to work on
```

## 3. Start PostgreSQL and Redis

```powershell
docker compose up -d
docker ps                  # clinic_postgres (5433) and clinic_redis (6379) must be "Up"
```

The compose file creates the database `clinic_system` with user `postgres`, password `mysecretpassword` (local only).

## 4. Install dependencies

The root is an npm workspace for `client`, `admin` and `packages/*`; `server/` and `e2e/` are standalone.

```powershell
npm install                # at the repo root: client + admin + packages/ui
cd server
npm install
cd ..
```

## 5. Configure the server

```powershell
cd server
copy .env.example .env
```

Open `server/.env` and set at least:

```ini
DB_PASSWORD=mysecretpassword        # matches docker-compose.yml
DB_APP_PASSWORD=clinic_app          # any local password for the app role
DB_BYPASS_PASSWORD=clinic_bypass    # any local password for the bypass role
JWT_SECRET=<any long random string>
PLATFORM_JWT_SECRET=<a different long random string>
WHATSAPP_APP_SECRET=<any string>    # only needed so the env validates; providers are "log" in development
DEV_QUICK_LOGIN=true                # one-click sign-in buttons (development only)
```

Keep `NODE_ENV=development`, `REDIS_HOST=localhost`, `REDIS_PORT=6379`, `REDIS_DB=0`. Leave `REDIS_PASSWORD` empty unless you set one on Redis.
`.env` is git-ignored — never commit it. The file already composes `DATABASE_URL`, `DATABASE_BYPASS_URL` and `DATABASE_MIGRATION_URL` from the `DB_*` values.

## 6. Create the database roles, tables and demo data

Tenant isolation uses PostgreSQL row-level security, so the API connects as a restricted role. Order matters:

```powershell
cd server
npm run db:roles           # creates the clinic_app and clinic_bypass roles (needs the owner URL, already in .env)
npm run prisma:deploy      # applies every migration (never use `prisma db push`)
npm run db:roles           # run once more: grants on the tables the migrations just created
npm run seed               # organisation, branch, permissions, system roles and users (development only)
```

Seed sign-in: `admin@clinic.com` / `password123` (Owner), plus other role users — use the quick-login buttons.

If `prisma generate` fails with `EPERM` on a DLL, stop every running `node` process of this repo and retry.

## 7. Start the API

```powershell
cd server
npm run dev                # http://localhost:5000
```

Check `http://localhost:5000/health` returns `ok`, and `/health/ready` reports the database and Redis as up.
If the log warns that the database role bypasses row-level security, your `DATABASE_URL` is not using `clinic_app` — fix `.env` (step 5) and restart.

## 8. Start the clinic app

New terminal:

```powershell
cd client
copy .env.example .env     # optional; leave VITE_API_URL=/api/v1 (the dev proxy forwards /api to :5000)
npm run dev                # http://localhost:5173
```

Open http://localhost:5173. With `DEV_QUICK_LOGIN=true` the login page shows one-click buttons per seeded user; otherwise sign in with `admin@clinic.com` / `password123`. The language toggle switches English/Arabic (right-to-left).

## 9. Start the operator console (platform admin)

First create a platform owner (once). Put a strong password (8+ characters with upper, lower and a digit, not containing the e-mail's name) in a temporary file, then:

```powershell
cd server
$env:PLATFORM_OWNER_PASSWORD_FILE = "$env:TEMP\platform-owner.txt"
npx tsx src/cli/platform-bootstrap.ts --email you@platform.test --name "Your Name"
Remove-Item $env:PLATFORM_OWNER_PASSWORD_FILE
```

The new owner must set up an authenticator on first normal sign-in. For development there is a shortcut: the console sign-in page shows a **Dev sign-in** button (needs `DEV_QUICK_LOGIN=true`, `NODE_ENV=development`, and an **active** platform owner).
If the button is missing and your owner is still waiting for the authenticator, either finish the authenticator setup once, or ask a teammate how to activate a dev owner.

Then start the console:

```powershell
cd admin
npm run dev                # http://localhost:5174
```

## 10. Daily workflow

Three terminals: `server` → `npm run dev`, `client` → `npm run dev`, `admin` → `npm run dev` (Docker stays up). Pull often (`git pull`), then re-run `npm install` (root and `server`) and `npm run prisma:deploy` when `package-lock.json` or `server/prisma/migrations/` changed.

## 11. Run checks before you commit

```powershell
cd server;  npm run typecheck; npm run lint; npm test     # Jest — uses its own database clinic_system_test, created automatically
cd ../client; npm run typecheck; npm run lint; npm test    # Vitest
cd ../admin;  npm run typecheck; npm run lint; npm test
```

- Run **one** server Jest process at a time (they share one test database). The full server suite takes ~30 minutes; on a low-memory machine use
  `npx jest --maxWorkers=1 --workerIdleMemoryLimit=1200MB --forceExit`.
- Run client tests in shards on a low-memory machine: `npx vitest run --maxWorkers=1 --shard=1/8` … `8/8`.
- Do not run server and client suites at the same time.

## 12. Optional: end-to-end tests

Needs the Docker production-like stack (see `e2e/global-setup.ts`):

```powershell
cd e2e
npm install
npx playwright install
npx playwright test
```

## Project rules you must follow

- Read `CLAUDE.md`, `docs/rules.md` and `.specify/memory/constitution.md` before writing code.
- Every user-visible string goes through `t()` (client) or `req.t()` (server), with both `en` and `ar` keys.
- Styling uses design tokens only (no hex colours, no default Tailwind palette classes); use logical utilities (`ms-`, `pe-`) so Arabic mirrors.
- Prisma is used only inside `*.repository.ts`; every response goes through `utils/response.ts`.
- Schema changes: `npm run prisma:migrate -- --name <slug>` — never `db push`.
- Conventional Commits, small commits. The team merges feature branches into `master` with `git merge --no-ff` (no pull requests).
- Work is spec-driven: `specs/` holds each feature; `phases.md` and `docs/status-report.md` say what is done and what is next.

## Troubleshooting

| Symptom | Fix |
|---|---|
| API refuses to start: missing `JWT_SECRET` | Set it in `server/.env`. |
| `ECONNREFUSED` on 5433 or 6379 | Docker Desktop not running; `docker compose up -d`. |
| `column ... organization_id does not exist` | Migrations not applied to the database you are using: `npm run prisma:deploy`. |
| Prisma "migration was modified after it was applied" | You have an older dev database. Use a fresh one (`docker exec clinic_postgres psql -U postgres -c "CREATE DATABASE clinic_system_dev2"`, point `DB_NAME` at it) — only reset a database that holds nothing you need. |
| Login works but pages are empty / 403 | Re-run `npm run seed`; check the user's role. |
| No quick-login buttons | `DEV_QUICK_LOGIN=true` and `NODE_ENV=development` in `server/.env`, restart the API; the buttons show only in Vite dev builds. |
| Port already in use | Another dev server is still running: stop stale `node` processes. |
| Client calls fail with CORS or cookie errors | Use `http://localhost:5173` (not `127.0.0.1`) and keep `VITE_API_URL=/api/v1`. |
| Out-of-memory while testing | Run tests with the low-memory options in step 11, one suite at a time. |
