# Quickstart — 028 Platform Commerce and Growth

Validation guide. Contracts: `contracts/*.md`; data: `data-model.md`; decisions: `research.md`.

## Prerequisites

```powershell
docker compose up -d                          # postgres:15 (5433) + redis:7
cd server
npm run db:roles                              # NEW: creates clinic_app / clinic_bypass (idempotent, needs a superuser URL)
# server/.env: DATABASE_URL → clinic_app, DATABASE_BYPASS_URL → clinic_bypass, DATABASE_MIGRATION_URL → postgres
npm run prisma:deploy && npm run seed         # plans, flags, registry, Dentistry for existing clinics
npm run dev                                   # API :5000 — logs a warning if DATABASE_URL can bypass RLS
cd ../client; npm run dev                     # :5173
cd ../admin;  npm run dev                     # :5174 (platform owner from platform-bootstrap, 027)
```

Two clinics are needed for the isolation checks: create clinic B from the console (*Clinics → New*, trial on).

## Automated checks

```powershell
cd server; npx jest --maxWorkers=1 --workerIdleMemoryLimit=1200MB --forceExit   # whole suite runs as clinic_app (RLS on)
npx jest tests/rls tests/entitlements tests/limits tests/trials tests/mfa tests/support-sessions tests/passkeys tests/leads tests/registry tests/announcements tests/platform
npm run lint; npm run typecheck
cd ../client; npm test; npm run build:check
cd ../admin;  npm test; npm run build
cd ../e2e; npx playwright test                # critical path + console.spec + 028 additions
cd ../server; npx tsx scripts/perf-timing.ts --base-url http://localhost:5000   # RLS on: every D14 budget holds
```

## Manual walk (owner)

1. **RLS** — `psql` as `clinic_app`: `SELECT count(*) FROM patients;` → 0. In a transaction
   `SELECT set_config('app.organization_id','<A>',true); SELECT count(*) FROM patients;` → A's count only.
2. **Entitlements** — Console → clinic A → *Features* → *dental.perio* off (reason, end date, code). Within a minute
   clinic A's doctor: Perio tab still lists existing exams read-only with the "not included" notice; *New exam* gone;
   `POST /patients/:id/perio-exams` → 403 `errors.module_not_entitled`. Clinic B unchanged. Turn it back on.
3. **Plans & limits** — create plan *Tiny* (users 2). Assign to clinic A (reason, code). Add a third user → refusal
   toast with the limit and the upgrade hint. Override users = 3 until next month → saves. *Plan and usage* shows it.
4. **Messages cap** — set clinic A's messages override to 1; send one manual message, the second is refused;
   reminders through A's own WhatsApp still go out (counted); Owner bell shows the 100 % notice once.
5. **Trial** — create clinic C as trial → Owner banner "14 days left". Run `npx tsx scripts/trials-tick.ts --at
   <end+1d>` → past due with the "trial ended" banner; `--at <end+8d>` → suspended (read-only). *Extend trial* → back
   to trialing. *Activate* on *Clinic* → active.
6. **Staff second factor** — sign in as clinic A's Owner → set-up step (QR, code, 10 recovery codes) → next sign-in
   asks for a code. Forgot password → reset → code asked before the session. Admin resets a receptionist's factor.
7. **Support session** — Console → clinic A → *Start session* (read-only, receptionist, ticket, reason, 30 min, code)
   → *Open* → clinic app tab with the banner; saving refused; Owner of A sees it on *Support access* and in the bell;
   Owner ends it → the tab shows "session ended". Set *Support access* to *approval required*; request a full session
   → Owner approves → edit an appointment → audit entry shows the operator; changing a role is refused.
8. **Passkeys** — *My account → Passkeys → Add* (two passkeys). *Settings → Passkey required* on. Sign out; sign in
   with a passkey. Sign in with a code → recorded as recovery, e-mail received.
9. **Registry & leads** — add *Dermatology* (planned); try *available* → refused. New lead with a phone
   `0501234567` (SA); second lead `+966 50 123 4567` → duplicate offered. Add a specialty request, schedule a demo,
   merge, convert (pre-filled create-clinic form), erase another lead (code) → contact gone, counts in *Demand* unchanged.
10. **Announcements** — critical maintenance notice for all clinics, now → +1 h → bell and banner in both clinics, in
    each user's language; dismiss a dismissible info notice.

## Recorded results

| Check | Result (fill during implementation) |
|---|---|
| Full server suite under RLS | |
| perf-timing p95 per endpoint vs D14 budgets (RLS on / off) | |
| Client bundle budget | |
| E2E | |

## Recorded results

### US1 row-level security — performance (T027, 2026-10-15)

`scripts/perf-data.ts` pilot-plus dataset (20 000 patients, 60 000 appointments, 45 000 invoices, 1 000 000 audit rows) on a
throwaway database, API built (`dist/server.js`) with `CACHE_BYPASS=true`, 50 calls per endpoint (`scripts/perf-timing.ts`).
"RLS on" = API connected as `clinic_app`; "RLS off" = same API as the superuser (policies bypassed) for comparison.

| Endpoint | RLS on p50 / p95 (ms) | RLS off p50 / p95 (ms) | Budget (ms) |
|---|---|---|---|
| patients/search | 30 / 40 | 23 / 28 | 500 |
| appointments (calendar day) | 96 / 162 | 83 / 101 | 500 |
| appointments/today | 111 / 165 | 87 / 125 | 500 |
| patients/:id/summary | 66 / 99 | 47 / 75 | 500 |
| invoices | 147 / 230 | 88 / 112 | 500 |
| audit-logs | 182 / 288 | 133 / 157 | 500 |
| reports/dashboard | 109 / 148 | 88 / 125 | 1000 |

Every read is within its D14 budget with RLS on; the overhead is the extra `set_config` round trip per query. The R1
fallback (one interactive transaction per hot read) was not needed.
