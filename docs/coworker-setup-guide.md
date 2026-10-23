# Coworker setup guide — run every app on your machine

Step by step, from a clean Windows/macOS/Linux machine to all apps running. About 30 minutes. Last checked against the
code on 2026-10-22 (`master` with feature 034 — clinic data, deletion, data requests, addresses and domains — and the
second live walk).

## What you will run

| App | Folder | URL | What it is |
|---|---|---|---|
| API | `server/` | http://localhost:5000 | Express + Prisma (health: `/health`, `/health/ready`) |
| Clinic app | `client/` | http://localhost:5173 | React + Vite, the staff-facing system (Arabic/English) |
| Operator console | `admin/` | http://localhost:5174 | React + Vite, the platform (SaaS) admin |
| Public site | `landing/` | http://localhost:4321 | Astro: Arabic at `/`, English at `/en/`; sign-up opens the clinic app |
| Shared UI kit | `packages/ui/` | — | `@clinic/ui`, used by `client/`, `admin/` and `landing/`; no server of its own |
| Database | Docker | `localhost:5433` | PostgreSQL 15 |
| Redis | Docker | `localhost:6379` | Redis 7 (**required** — queues, sessions, caches, locks) |
| Mail catcher (optional) | Docker | http://localhost:8025 | Mailpit — reads the e-mails the API sends (step 7a) |
| End-to-end tests | `e2e/` | — | Playwright, optional (step 14) |

## 1. Install the tools

- **Node.js 24.x** (the repo requires `>=24 <25`). Check with `node -v`.
- **Git**.
- **Docker Desktop** (running) — provides PostgreSQL, Redis and, optionally, the mail catcher.
- An editor. VS Code is fine.
- An authenticator app on your phone (Google Authenticator, Microsoft Authenticator, 1Password…) if you will sign in to
  the operator console without the development button, or as a clinic Owner/Admin with the second factor on (step 5).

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

The root is an npm workspace for `client`, `admin`, `landing` and `packages/*`; `server/` and `e2e/` are standalone.

```powershell
npm install                # at the repo root: client + admin + landing + packages/ui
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
DB_APP_PASSWORD=<any local password>      # the restricted role the API runs as
DB_BYPASS_PASSWORD=<another local password>
JWT_SECRET=<any long random string>
PLATFORM_JWT_SECRET=<a different long random string, 32+ characters>
DEV_QUICK_LOGIN=true                # one-click sign-in buttons (development only)
MFA_ENFORCE_PRIVILEGED=false        # optional: lets Owners/Admins sign in without a second factor on your machine
```

- Keep `NODE_ENV=development`, `REDIS_HOST=localhost`, `REDIS_PORT=6379`, `REDIS_DB=0`. Leave `REDIS_PASSWORD` empty unless
  you set one on Redis.
- `MFA_ENFORCE_PRIVILEGED` is **on by default**: an Owner or Admin signing in with a password is asked to set up an
  authenticator. Turn it off locally unless you are testing the second factor (it is always on in production).
- `PLATFORM_MASTER_KEY_FILE` can stay empty locally (a development key is used and a warning is logged). If you set it,
  the file must be JSON — `{ "keys": { "k1": "<base64 of 32 random bytes>" } }` — and `PLATFORM_MASTER_KEY_ID` must be
  one of its keys; the API now refuses to start otherwise.
- Payments use the **sandbox** gateway by default (test cards on a page of our own, no real money); nothing to set.
- `.env` is git-ignored — never commit it. The file already composes `DATABASE_URL`, `DATABASE_BYPASS_URL` and
  `DATABASE_MIGRATION_URL` from the `DB_*` values.

## 6. Create the database roles, tables and data

Tenant isolation uses PostgreSQL row-level security, so the API connects as a restricted role. Order matters:

```powershell
cd server
npm run db:roles           # creates the clinic_app and clinic_bypass roles (needs the owner URL, already in .env)
npm run prisma:deploy      # applies every migration (never use `prisma db push`)
npm run db:roles           # run once more: grants on the tables the migrations just created
npm run seed               # organisation, branch, permissions, system roles and users (development only)
```

Seed sign-in: `admin@clinic.com` / `password123` (Owner), plus other role users — use the quick-login buttons.

**Realistic data (optional, recommended for trying flows):** a fictional bilingual dental clinic with patients, visits,
plans, invoices and messages, plus one user per role:

```powershell
$env:DEMO_PASSWORD = "<a strong password: upper, lower and a digit>"
npx tsx src/cli/demo-clinic.ts --size small      # staff: owner@, admin@, doctor1@, doctor2@, assistant@, reception@, accountant@demo.clinic.test
Remove-Item Env:DEMO_PASSWORD
```

Keep this order: `npm run seed` (or one start of the API) writes the permission list first. A clinic created by
`demo-clinic` or `bootstrap` on a database where neither has run yet gets staff roles with almost no permissions — its
receptionist or doctor then sees no page (see Troubleshooting).

The demo clinic's branch has no phone number: add one in **Branch settings** (as the Owner or Admin) before sending
messages by hand — the default templates end with the branch phone (see Troubleshooting).

If `prisma generate` fails with `EPERM` on a DLL, stop every running `node` process of this repo and retry.

## 7. Start the API

```powershell
cd server
npm run dev                # http://localhost:5000
```

Check `http://localhost:5000/health` returns `ok`, and `/health/ready` reports the database and Redis as up.
If the log warns that the database role bypasses row-level security, your `DATABASE_URL` is not using `clinic_app` — fix
`.env` (step 5) and restart.

### 7a. Read the e-mails locally (optional, needed for sign-up, invitations and password resets)

Without SMTP the API sends no e-mail at all — the log only says `SMTP not configured, e-mail not sent` — so a self-service
sign-up, a staff invitation or a password reset cannot be finished. Run a local mail catcher and point the API at it:

```powershell
docker run -d --name clinic_mail -p 1025:1025 -p 8025:8025 axllent/mailpit
```

```ini
# server/.env
SMTP_HOST=localhost
SMTP_PORT=1025
EMAIL_FROM=clinic@localhost
```

Restart the API, then open http://localhost:8025 — every e-mail the API sends (sign-up link, invitation, reset link,
receipts) appears there. Nothing leaves your machine.

## 8. Start the clinic app

New terminal:

```powershell
cd client
copy .env.example .env     # optional; leave VITE_API_URL=/api/v1 (the dev proxy forwards /api to :5000)
npm run dev                # http://localhost:5173
```

Open http://localhost:5173. With `DEV_QUICK_LOGIN=true` the login page shows one-click buttons per user (development
builds only — a `vite preview` / production build never shows them); otherwise sign in with an e-mail and password. The
language switch (header, or the account menu on a phone-width screen) changes English/Arabic (right-to-left).

## 9. Start the operator console (platform admin)

First create a platform owner (once). Put a strong password (8+ characters with upper, lower and a digit, not containing
the e-mail's name) in a temporary file, then:

```powershell
cd server
$env:PLATFORM_OWNER_PASSWORD_FILE = "$env:TEMP\platform-owner.txt"
npx tsx src/cli/platform-bootstrap.ts --email you@platform.test --name "Your Name"
Remove-Item $env:PLATFORM_OWNER_PASSWORD_FILE
```

In development (`DEV_QUICK_LOGIN=true`, `NODE_ENV=development`) the command creates the owner already **active**, so the
console sign-in page shows the **Dev sign-in** button at once. Otherwise the owner signs in with the password and sets
up an authenticator (QR code or typed key), then keeps the recovery codes; risky actions (plans, refunds…) ask for a
fresh code again.

Then start the console:

```powershell
cd admin
npm run dev                # http://localhost:5174
```

## 10. Start the public site (optional)

```powershell
cd landing
npm run dev                # http://localhost:4321 (Arabic) and http://localhost:4321/en/ (English)
```

It reads the specialty registry and the public plans from the API (`PUBLIC_API_URL`, default `http://localhost:5000`;
a built-in snapshot is used when the API is down) and sends sign-ups to the clinic app (`PUBLIC_APP_URL`, default
`http://localhost:5173`). Its forms need the API's `PUBLIC_SITE_URL` to match the site's address
(`http://localhost:4321`, the default). To finish a sign-up you need step 7a.

## 11. Try the subscription flow (optional)

1. In the console, **Plans** → edit a plan → turn on **Show on the public site** → save (asks for an authenticator code).
   A fresh database has every plan hidden, so a clinic sees "No plans are available right now" until you publish one.
2. Sign in to the clinic app as the clinic's **Owner** → account menu → **Subscription** → choose the plan → the sandbox
   page → pick **Visa •••• 4242 — succeeds** (or a declining card to try the failure path).
3. The console's **Subscriptions / Invoices / Revenue** pages show the result; a refund asks for a reason and a code.
4. The hourly billing run can be started by hand: `npx tsx src/cli/billing-tick.ts [--at <ISO date>]`.

## 11a. Try the clinic's data, deletion and addresses (optional, feature 034)

As the clinic's **Owner**, under **Administration**:

1. **Clinic data** → **Export everything** → the export is prepared in the background (bell notice and e-mail) →
   **Download** (a single-use link, 5 minutes; the archive is `.tar.gz` with JSON, CSV, the stored files and a manifest).
2. **Data requests** (Owners and Admins) → **Record a request** → **View** → start, complete, refuse (with a reason) or
   extend once by 30 days.
3. **Address and domains** → change the **Address name** (once a day; the old name keeps working). Custom domains need
   the plan module and real DNS records, so they can be added but not verified on your machine.

Deleting a clinic (use a test clinic, never one you need):

1. Console → the clinic → **Cancel clinic** (reason and code).
2. Console → the clinic → **Data** tab → **Schedule deletion** — the earliest day is the cancellation plus
   `TENANT_RETENTION_DAYS` (default 90, at least 30).
3. Clinic app as that clinic's Owner → **Clinic data** → type the address name, tick *The clinic keeps its records
   elsewhere* (or download an export first) → **Confirm deletion**.
4. Run the daily lifecycle job for that day by hand:
   `cd server; npx tsx src/cli/lifecycle-tick.ts --at <the scheduled day>T02:00:00Z`. The clinic becomes *Deleted
   clinic*; its staff can no longer sign in.

Clinic addresses on your machine (optional): set `TENANT_SUBDOMAINS=true` and `APP_BASE_DOMAIN=localhost` in
`server/.env`, restart the API, then open `http://<address name>.localhost:5173` — the sign-in page shows the clinic's
name. Signing in there with a user of another clinic hands you over to that user's own address.

## 11b. Try one person in two clinics (optional, feature 035)

A person now has one sign-in (e-mail, password, second factor) and a membership in each clinic they work in.

1. Create a second clinic (console → **Clinics** → **New clinic**).
2. As that clinic's Owner → **Users** → **Invite by e-mail** an address that already works in your first clinic. The
   person opens the link (in the local mail viewer, step 7a) and joins by typing the password **they already have** (no
   new password).
3. Sign in as that person: the last clinic used opens; with none used yet, a **clinic chooser** lists both. The account
   menu → **Switch clinic** opens the other one (a new session; the old one ends on that browser).
4. A clinic cannot change that person's e-mail or password, or reset their shared second factor — the person changes
   their own sign-in e-mail in **My profile**, and the console's **Staff search** resets a shared factor.

Before and after deploying 035 on a real database: `node dist/cli/identity-check.js` (see `docs/operations/identity.md`).

## 11c. Try the dermatology module (optional, feature 038 — beta)

Dermatology is the second specialty, offered to design-partner clinics only (it is not on the sign-up page yet).

1. Console → **Clinics** → a test clinic → **Specialties** card → **Edit specialties** → tick **Dermatology** → save.
   The clinic gets the dermatology catalogue and starter services at once (sign in again to see the module).
2. Clinic app as a doctor → a patient → the **Skin** tab (also the **Skin** step inside a visit). Click the body where
   the lesion is (or choose a body site below and **Place lesion**), fill the type and size → the numbered marker appears.
3. Select the lesion → **Add observation** (the ABCDE answers flag warning signs), **Add photograph** (asks for the
   patient's photo consent first), **Compare photographs**, **Record biopsy** → the biopsy waits on **Follow-ups** until
   you record the result and that the patient was told.
4. A laser, cryotherapy or injection service in a visit's procedure dialog shows **Dermatology settings** once the
   procedure is saved. **Lesion summary** on the Skin tab prints the map, the lesions and the latest photographs.

A dental-only clinic sees none of this.

## 12. Daily workflow

Terminals: `server` → `npm run dev`, `client` → `npm run dev`, `admin` → `npm run dev`, and `landing` → `npm run dev` when
you work on the site (Docker stays up). Pull often (`git pull`), then re-run `npm install` (root and `server`) and
`npm run prisma:deploy` (then `npm run db:roles`) when `package-lock.json` or `server/prisma/migrations/` changed.

## 13. Run checks before you commit

```powershell
cd server;  npm run typecheck; npm run lint; npx jest tests/<folder> --maxWorkers=1 --forceExit   # Jest — its own database clinic_system_test, created automatically
cd ../client; npm run typecheck; npm run lint; npm test    # Vitest
cd ../admin;  npm run typecheck; npm run lint; npm test
cd ../landing; npm run typecheck; npm run lint; npm test
cd ../packages/ui; npm run typecheck; npx vitest run
```

- Run the server tests **one folder at a time** (`tests/appointments`, `tests/billing`, …; the `tests/platform` files one by
  one) — a single run over every folder stalls on a laptop. The whole server suite takes about an hour.
- Run **one** server Jest process per test database. Two people or two agents on the same machine each use their own
  database and Redis index, e.g. `$env:DATABASE_URL = "<the .env.test URL with the database clinic_system_<you>_test>"`
  and `$env:REDIS_DB = "7"` before `npx jest …` (the test setup keeps both). The database name must end in `_test`.
- On a low-memory machine, run a large server folder (`billing`, `cli`, `communication`, `reports`, `workspace`, …)
  **one test file per `npx jest <file> --maxWorkers=1 --forceExit`**: with `--maxWorkers=1` Jest keeps the whole folder
  in one process, which grows until hooks time out or the heap runs out (seen 2026-10-21 at ~4 GB). Client tests in
  shards: `npx vitest run --maxWorkers=1 --shard=1/8` … `8/8`.
- Do not run server and client suites at the same time.

## 14. Optional: end-to-end tests

Needs the Docker production-like stack (see `e2e/global-setup.ts`):

```powershell
cd e2e
npm install
npx playwright install
npx playwright test
```

## 15. Working with Codex

Codex reads `AGENTS.md` by itself when it starts in the repository. Those rules are binding; the short version:

1. **Start each task fresh** — `git fetch origin`, then a new branch `codex/<short-slug>` from `origin/master`, and start
   Codex in the repository root. One task per branch.
2. **Small tasks only.** Codex does a task when it fits in one module or screen, about 5 files at most, follows a
   pattern that already exists and does not change what the spec says — translations, labels, layout fixes, a small
   flow change on one screen, a clear bug in one module, copying an existing pattern to a sibling (`AGENTS.md` §0).
3. **Big tasks are blocked.** Database changes, new routes or screens, permissions and security, money, state
   machines, jobs, new behaviour, dependencies and configuration, or anything larger, make Codex stop without changing
   a file and answer with `⛔ BLOCKED — big task`. Send that notice to the owner. A big task starts only when the owner
   says "go", and the owner's Claude Code does it (a stronger model) — do not ask Codex to do it anyway, and do not cut
   it into pieces yourself. Claude can write small *task cards* (`Size: small (Codex)`) that Codex may then do.
4. **Hand over for review.** When Codex answers `✅ DONE — codex/<slug>`, check its report, push the branch
   (`git push -u origin codex/<slug>`) and tell the owner it is ready. Claude reviews it, re-runs the checks and merges
   it into `master`. Never merge a Codex branch yourself and never push to `master`.
5. **Fixes after review** go on the same branch as new commits (no force push). When it is merged, pull `master`
   before the next task.

## Project rules you must follow

- Read `AGENTS.md` (rules for every coding agent, including the Codex task-size gate), `CLAUDE.md`, `docs/rules.md`
  and `.specify/memory/constitution.md` before writing code.
- Every user-visible string goes through `t()` (client) or `req.t()` (server), with both `en` and `ar` keys.
- Styling uses design tokens only (no hex colours, no default Tailwind palette classes); use logical utilities (`ms-`,
  `pe-`) so Arabic mirrors.
- Prisma is used only inside `*.repository.ts`; every response goes through `utils/response.ts`.
- Schema changes: `npm run prisma:migrate -- --name <slug>` — never `db push`.
- Conventional Commits, small commits. Feature branches are merged into `master` with `git merge --no-ff` (no pull
  requests) by the owner's Claude Code sessions after review; coworkers and Codex push only their own branches.
- Work is spec-driven: `specs/` holds each feature; `phases.md` and `docs/status-report.md` say what is done and what is
  next.

## Troubleshooting

| Symptom | Fix |
|---|---|
| API refuses to start: missing `JWT_SECRET` | Set it in `server/.env`. |
| API refuses to start: `PLATFORM_MASTER_KEY_FILE is not a JSON file…` or `PLATFORM_MASTER_KEY_ID … is not in the master key file` | Fix the key file (step 5) or leave `PLATFORM_MASTER_KEY_FILE` empty locally. |
| `ECONNREFUSED` on 5433 or 6379 | Docker Desktop not running; `docker compose up -d`. |
| `column ... organization_id does not exist` | Migrations not applied to the database you are using: `npm run prisma:deploy`. |
| Prisma "migration was modified after it was applied" | You have an older dev database. Use a fresh one (`docker exec clinic_postgres psql -U postgres -c "CREATE DATABASE clinic_system_dev2"`, point `DB_NAME` at it) — only reset a database that holds nothing you need. |
| Login works but pages are empty / 403 | Re-run `npm run seed`; check the user's role. |
| Signing in as an Owner/Admin asks for an authenticator code | `MFA_ENFORCE_PRIVILEGED` is on (the default) — set it to `false` locally or set up an authenticator. |
| Dental chart says "not part of your clinic plan" although the plan includes it | The clinic has no specialty (clinics made by `bootstrap`/`demo-clinic` before 2026-10-20). Console → the clinic → **Edit specialties** → Dentistry. |
| Subscription page: "No plans are available right now" | Publish a plan in the console (step 11). |
| *Send* stays disabled in the message dialog ("Placeholders without a value: {{branch_phone}}") | The branch and the clinic have no phone: **Branch settings** → edit the branch → phone. |
| Sign-up / invitation / reset e-mail never arrives | No SMTP locally — use the mail catcher (step 7a). |
| No quick-login buttons | `DEV_QUICK_LOGIN=true` and `NODE_ENV=development` in `server/.env`, restart the API; the buttons show only in Vite dev builds (`npm run dev`), never in a built preview. |
| The quick-login list is empty (the API runs as `clinic_app`) | Fixed on `master` on 2026-10-22 (the 034 review: the list is read through the audited cross-organisation client). Pull `master` and restart the API; on an older checkout sign in with an e-mail and password (`admin@clinic.com` / `password123` for the seed clinic). |
| A receptionist, doctor or other staff member of the demo clinic sees no page | The clinic was created before the permission list was written (step 6 order). Use a fresh database and run `npm run seed` before `demo-clinic`, or give the role its permissions under **Roles**. |
| `<name>.localhost:5173` shows "Address not in use" | `TENANT_SUBDOMAINS=true` and `APP_BASE_DOMAIN=localhost` in `server/.env`, restart the API, and use the clinic's current address name (**Address and domains**). |
| The deletion did not run | It runs only after the Owner confirmed it, on or after the scheduled day: pass that day to `lifecycle-tick --at`. |
| Port already in use | Another dev server is still running: stop stale `node` processes. |
| Client calls fail with CORS or cookie errors | Use `http://localhost:5173` (not `127.0.0.1`) and keep `VITE_API_URL=/api/v1`. |
| Public site forms fail (CORS) | The API's `PUBLIC_SITE_URL` must be the site's exact address (`http://localhost:4321`). |
| Out-of-memory while testing | Run tests with the low-memory options in step 13, one folder at a time. |
