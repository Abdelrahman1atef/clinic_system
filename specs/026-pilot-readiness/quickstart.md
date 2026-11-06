# Quickstart — validating 026 Pilot Readiness

Run after implementation. Steps 1–12 are the agent's walk (local or staging); steps 13–16 are the owner's.
Contracts: [endpoints](./contracts/endpoints.md), [UI](./contracts/ui.md), [operations](./contracts/operations.md).

## Prerequisites

- Docker with Compose v2; Node 24 (`nvm use` reads `.nvmrc`); `age` and `rclone` for the backup drill.
- Local services: `docker compose up -d` (repo root) for development; the production-like stack is
  `docker compose -f deploy/compose.yaml --profile local-services --profile local-s3 --env-file deploy/.env.staging up -d`.
- Suites green: server (3 shards or `npx jest --maxWorkers=1 --workerIdleMemoryLimit=1200MB --forceExit`), client
  (4 shards), `npx playwright test` in `e2e/`.

## 1. Sessions (US1) — 6 checks

1. Sign in; DevTools → Application: no `token` / `refresh_token` / `user` in Local/Session Storage; cookie `clinic_rt`
   is `HttpOnly`, `Secure`, `SameSite=Strict`, path `/api/v1/auth`.
2. Reload and open a second tab: both signed in, no sign-in page. Leave both open 16 minutes, click in both at once:
   neither is signed out (Network: one `refresh` with `Set-Cookie`, the other within the grace without it).
3. Replay an old refresh cookie with `curl` after 30 s (`-H "Origin: <app>" -H "X-Requested-With: clinic-web"`): 401
   `session_reused`; the browser session is now signed out too.
4. As Owner, deactivate a signed-in doctor (second browser): the doctor's next click → sign-in page. Same for *set
   password* and delete.
5. User menu → *Change password* (2 clicks): wrong current password → field error; correct → toast; another device
   signed out.
6. `curl -X POST …/auth/refresh` without `Origin`/header → 403 `cross_site_request`.

## 2. Sign-in protection and front door (US1, US2)

1. 21 wrong sign-ins (spread over several accounts so the per-account lockout does not trigger first) from one address
   within 15 minutes → the 21st shows "Too many attempts — try again in N minutes" (EN and AR); another address still
   signs in. Before that, 25 successful sign-ins from the same address all pass (successes never count).
2. Send 11 import previews within an hour as one Admin → the 11th answers 429.
3. `curl -H "Origin: https://evil.example" …/api/v1/patients` → no `Access-Control-Allow-Origin` in the answer.
4. Any API response carries the headers of the contract; the web app's HTML carries the app CSP; no CSP violation in
   the console while walking.
5. POST a 2 MB JSON body → 413 `payload_too_large` (bilingual).
6. `curl -H "X-Forwarded-For: 1.2.3.4"` straight to the API container → the audit entry's IP is not `1.2.3.4`.

## 3. Production bootstrap (US1)

1. `docker compose exec api node dist/cli/bootstrap.js --org-name … --owner-email owner@clinic.sa` with `Password1!`
   in the password file → refused (well-known); with a strong one → created; audit log shows *bootstrap*.
2. Run it again for the same organisation → refused (Owner exists).
3. With `APP_ENV=production`: `npx tsx scripts/seed.ts`, `node dist/cli/demo-clinic.js`, `npx tsx scripts/perf-data.ts`
   → each refuses, nothing written.
4. Start the API with `NODE_ENV=production` and `JWT_SECRET=change-me` → refuses to start naming the variable.

## 4. Health, logs, references (US3)

1. `GET /health/ready` → ready. `docker compose stop redis` → 503 `failing: ["redis"]`; the open app shows *Service
   restarting*; start Redis → recovers without reload. Same with MinIO stopped → `failing: ["storage"]`.
2. Trigger a server error (dev-only test route or a forced failure in staging) → toast shows `Reference XXXX-XXXX`;
   `docker compose logs api | grep <reference>` finds exactly one error line with no phone, e-mail, national id, token
   or body.
3. A React crash (dev gallery's crash button) → crash screen with a reference; the log has a `client-error` line.

## 5. Storage and backups (US4)

1. Upload a document on the local driver; switch to `STORAGE_DRIVER=s3`; `node dist/cli/storage-copy.js --dry-run`
   (lists), then without `--dry-run` twice (second run: 0 copied) → the document opens; the bucket has no public
   access; no file URL appears in any API answer.
2. `docker compose exec backup /backup.sh` → `hourly/<ts>.dump.age` + manifest in `BACKUP_REMOTE`; `age -d` without
   the private key fails; the heartbeat URL received a ping.
3. Restore drill: `deploy/backup/restore.sh <dump> --key <private key file> --target <empty DB URL>` → `verify-restore`
   reports all tables equal and the elapsed time (target < 4 h; expect minutes).
4. Make the backup remote unreachable → the job fails, no heartbeat, nothing deleted.

## 6. Deploy and roll back (US3)

1. On a clean VM follow `docs/operations/deployment.md` from zero to HTTPS + bootstrap (record the time; SC-008 < 2 h).
2. `deploy/scripts/deploy.sh <new sha>` → migrations applied first, then the new API; during the restart the browser
   shows the bilingual maintenance page / *Service restarting* and resumes.
3. `deploy/scripts/rollback.sh` → previous release running against the same database.

## 7. CI (US6)

Push a throwaway branch with, one at a time: a failing test, a lint error, a schema change without migration, a
`DROP COLUMN` migration without a note, a vulnerable runtime package, a broken critical-path step, an oversized import
in `main.tsx` → each run fails at the named job; a clean push is all green; a failed E2E run has its trace artifact.

> **Amended 2026-11-06 (DOC-02):** the pipeline is defined in `.github/workflows/ci.yml`, but the owner keeps hosted GitHub CI disabled and merges go straight to `master` (no pull requests), so no hosted run gates `master`. The real gate is the same checks run locally and recorded in each feature's `quickstart.md` (`.specify/memory/constitution.md` 1.4.2, lines 231, 289). Re-enabling CI is an owner decision. This section therefore describes what the pipeline would do if switched on; it has no recorded hosted run.

## 8. Patient import (US5)

1. Patients → *Import* (1 click). *Excel template* and *CSV template* buttons; headings in both languages; the progress
   uses the kit `ProgressBar`.
2. Pick `e2e/fixtures/patients-1000.xlsx` (1 000 rows incl.: 3 without date of birth, 1 future date of birth, 2 bad
   phones, 2 rows sharing phone+name, 1 matching an existing patient's national id, 1 Arabic-only name, 1 `=SUM(A1)`
   note) → preview counts: ready 994 (3 incomplete), duplicates 2, refused 4 (+ reasons); *Download refused rows* opens
   in Excel with Arabic intact and the formula cell as text.
3. Tick one duplicate → *Import 995 patients* → progress → *995 created, 1 skipped, 4 refused* (SC-010 < 15 min end to
   end).
4. Search by an old file number, by phone and by name → found; profile shows *Previous file number*; an incomplete
   patient shows *Incomplete* in the hub, the list, the picker and the appointment dialog; *Complete details* (1 click)
   opens the form at the missing fields; saving other fields works without them.
5. Consent card of an imported patient: no marketing consent.
6. Book one imported patient; *Undo* the import (2 clicks) → removed 994, kept 1 (*has appointments*); audit log shows
   the deletions with snapshots.
7. Reports → Patients: registrations exclude the import; *Imported* shows 995 on the apply day.
8. Upload a Windows-1256 CSV → "Save the file as UTF-8 CSV or Excel"; a 10 001-row file → refused before upload.

## 9. Performance (US7)

1. `npx tsx scripts/perf-data.ts` (≈ 10–20 min), start the API with `CACHE_BYPASS=true`,
   `npx tsx scripts/perf-timing.ts --base-url http://localhost:5000 …` → every p95 within budget on the reference
   hardware (record the table in `docs/status-report.md`).
2. Chrome DevTools, *Fast 4G* ≈ 10 Mbit/s, cache disabled: sign in → dashboard usable < 3 s; navigating the hub,
   calendar and visit < 1 s each.
3. `npm run build` in `client` → `check-bundle-size` under budget.

## 10. Connection states (US8)

With the booking dialog half filled: DevTools offline → *No connection* bar; online → bar gone, values kept. Stop the
API → *Service restarting*; *Save* → toast, dialog stays filled; start the API → saving works. EN and AR.

## 11. Help and demo (US9)

1. As each demo role (receptionist, doctor, assistant, accountant, admin): *Help* from three screens → the screen's
   topic first, only the role's tasks under *Your tasks*; EN and AR; support contact shown when configured.
2. `node dist/cli/demo-clinic.js` twice → second run says it exists; `--reset` rebuilds; sign in as each demo user;
   sending a message from the demo logs it only.

## 12. Security review (US2)

`docs/audits/2026-10-security-review.md` lists each OWASP Top 10 area with findings, severities and links to fixes; no
Critical/High open; the new architecture tests (unsafe SQL, unsafe HTML, open CORS, `x-forwarded-for`, cache keys,
seed guards) fail when their rule is broken (try one).

## Owner steps (13–16)

13. Decide hosting (D3) with counsel and fill the go-live checklist's first section.
14. Walk §22 as each role on staging in both languages; review the Arabic help text.
15. Run the restore drill on staging with the real private key holder.
16. Pilot week: five working days; sign `docs/operations/pilot-exit.md`.
