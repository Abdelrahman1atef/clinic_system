# Quickstart: Platform Core (027) — validation guide

Proves the ten user stories end to end. Contracts: `contracts/*.md`; data: `data-model.md`.

## Prerequisites

```powershell
docker compose up -d                       # postgres:15 (5433) + redis:7
npm ci                                     # repository root — installs client/, admin/, packages/ui
cd server; npm ci; npm run prisma:migrate  # applies platform_core_enum + platform_core
```

`server/.env` (development): `PLATFORM_JWT_SECRET=<32+ chars>`, `ADMIN_URL=http://localhost:5174`,
`PLATFORM_ALLOWED_IPS=127.0.0.1,::1` (optional in development), no `PLATFORM_MASTER_KEY_FILE` (the development key is
used with a warning).

```powershell
cd server; npm run seed                                       # clinic A (Main Clinic HQ)
$env:PLATFORM_OWNER_PASSWORD_FILE="$PWD\owner.pw"             # a strong password in a file
npx tsx src/cli/platform-bootstrap.ts --email ops@example.com --name "Ops Owner"
npm run dev                                                    # :5000
cd ../client; npm run dev                                      # :5173
cd ../admin;  npm run dev                                      # :5174
```

## Scenarios

| # | Story | Steps | Expected |
|---|---|---|---|
| 1 | US2 shared kit | `npm test -w client`, `npm run build:check -w client`, `npm test -w packages/ui`, `npm ls react --all` | All green; bundle within the 026 budget; one React |
| 2 | US3 sign-in | Open `:5174`, sign in as the bootstrap owner | Forced factor set-up (QR + 10 recovery codes) → Overview |
| 3 | US3 replay | Sign out, sign in, type the same code twice within 30 s | Second use refused `code_already_used` |
| 4 | US3 realms | `curl` a platform route with a clinic access token, and a clinic route with a platform token | Both 401 |
| 5 | US8 create clinic | *Clinics → New clinic* (Clinic B, slug `clinic-b`, Owner e-mail) → code prompt | Clinic B listed; Owner receives a set-password e-mail (log mail in dev); after setting it, Owner sees roles, services, templates |
| 6 | US1 isolation | `cd server; npx jest tests/isolation tests/architecture/tenant-scope.test.ts` | Clinic B's token with clinic A's ids → 404 / empty everywhere; optional organisation parameter fails the build |
| 7 | US5 see clinics | Overview → tile *Active* → Clinic A → tabs | Counts match; Staff shows metadata only; no patient field in any answer (`npx jest tests/platform/no-patient-data.test.ts`) |
| 8 | US6 suspend | Sign in to the clinic app as clinic A's receptionist; in the console suspend clinic A (reason + code); wait ≤ 60 s; try to save a patient | Banner; save refused *read-only*; reading and export work; `npx tsx scripts/communication-tick.ts --at <now>` creates no message for A; reactivate → save works |
| 9 | US6 cancel | Cancel clinic B (owner, code) | Non-Owner of B refused at sign-in; B's Owner can read and export only |
| 10 | US7 channels | Clinic A → Channels → SMS: enter an `http://10.0.0.5` URL | Refused (`channel_url_not_allowed`); a valid HTTPS URL + *Verify* → connected; no secret in the answer |
| 11 | US7 routing | `npx jest tests/webhooks/routing.test.ts` | Receipt for A's number updates only A's message; STOP to A's number opts out only A's patient (D-1, D-2) |
| 12 | US7 Embedded Signup | (needs a Meta test app) clinic A Owner → Communication → *Connect WhatsApp* | Meta window; afterwards WhatsApp *connected* with the number; without Meta config the button is replaced by "Ask support to connect" |
| 13 | US9 support | Lock a clinic user (5 wrong passwords); console *Staff* → search e-mail → *Unlock* (reason) → *Send reset link* | User signs in after reset; both audit logs show the action with the operator |
| 14 | US10 health | Stop Redis briefly / make a send fail | Health shows the failing part / failed message under the clinic; *Retry failed* re-queues |
| 15 | US4 audit | Console *Audit log* filter by clinic A | Reads and actions of scenarios 7–13 present; `UPDATE platform_audit_logs …` in psql refused |
| 16 | US5 usage | `npx tsx scripts/usage-tick.ts --date <today>` twice | One row per clinic for the day |
| 17 | Allowed addresses | Set `PLATFORM_ALLOWED_IPS=10.9.9.9` and restart; open the console | 404; restore the list and restart |

## Automated suites

```powershell
cd server; npx jest --maxWorkers=1 --workerIdleMemoryLimit=1200MB --forceExit   # full server run
npm test -w client; npm test -w admin; npm test -w packages/ui
cd ../e2e; npx playwright test                                                     # adds console.spec.ts
```

## Click counts (record after the owner walk)

| Flow | Target | Measured |
|---|---|---|
| Open a clinic's status, staff and usage from sign-in | ≤ 2 | |
| Create a clinic | 2 + form + code | |
| Help a locked-out Owner (unlock + reset link) | ≤ 3 from staff search | |
| Suspend a clinic | 2 + reason + code | |
| Clinic Owner connects WhatsApp | 1 from Communication + Meta window | |
