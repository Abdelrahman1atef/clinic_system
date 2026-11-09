# Phase 6 retest: the owner's walk, and how the automated part was run

Phase 6 of the finish plan (`docs/audits/2026-10-25-production-readiness/17-finish-plan-2026-10-31.md`) is the retest of master before go-live. The
**automated part was run on 2026-11-09 / 10** (results below, and in the 16-status row *Phase 6 automated retest*). What is left is **the owner's browser walk,
12 to 15 November**: nothing in it is automated.

## 1. The owner's walk (12 to 15 November)

Local Windows browser, the development stack or the e2e stack as you prefer (the dev clock, `DEV_TIME_TRAVEL`, only on the development stack). Roles: Owner, Admin,
Doctor, Receptionist, Assistant, Accountant. Each item in English and Arabic, light and dark. Record pass / fail with a screenshot; a failure becomes a
`docs/todo-later.md` entry or a fix before go-live.

1. **Sign-in**: wrong password message, lock-out, session expiry returns to the page you were on, hand-over to another clinic's address with the confirmation card
   (*Continue* is the only way a session opens), the deleted-clinic message, the two-clinic chooser and *Switch clinic*, the second factor for Owner and Admin.
2. **Front desk**: register a patient (the duplicate warning stays), book, check in with payment, early check-in, walk-in, admit unpaid, the waiting table, call a
   patient, bulk reschedule.
3. **Doctor**: open a visit, the diagnosis panel, services (tooth, quantity), the required-entries rule, complete and reopen, prescriptions with a set, print and send.
4. **Billing and the return screens**: issue an invoice, take a payment, refund; a service on an issued invoice answers "billed locked"; request the return from the
   visit, approve it as a holder of Invoices Update, check the credit note is issued in one step and the line is released; credit and reissue; additional-cost
   request, consent, approval and expiry (`/billing/approvals`); the Back button and the return-to-previous-page links on each of these screens land on the right
   place; patient statement; payment ticket; cash count (baseline, then a count).
5. **Plans and sessions**: a plan with expected sessions, a fixed price agreement, the session label on the calendar and the list, the supplementary invoice.
6. **Documents and exports**: upload and archive, visit documents, clinical export and import preview, patient import, segment export, tenant export download.
7. **Messages and consent**: a manual message, templates, a campaign with the marketing window, opt-out.
8. **Reports dashboard in every role scope** (Doctor summary, Accountant financial), My income, My collections.
9. **Admin**: roles, users and branches (branch-limited staff), billing settings (fees, follow-up policy, no-service-before-record), e-invoicing set-up, drugs and sets,
   text suggestions, address and domains, clinic data and the deletion request.
10. **Console (admin app)**: tenants, plans, flags, support session, subscriptions and invoices, leads, announcements, health and the logging drill, restore drills.
11. **Public site**: Arabic and English home, body explorer, sign-up and verify, demo request, unsubscribe.
12. **Visual**: dark mode on every page above, right-to-left mirroring, long Arabic names, 1280 and 390 px widths.

### Printing: the documents the automated run did not read

The e2e proved the PDF pipeline under the production Content-Security-Policy (a PDF is built and downloaded, and no CSP violation is logged) for the invoice, the receipt,
the treatment plan, prescriptions in English and Arabic, and the clinical and audit exports. What a person must still read, in English and in Arabic (open it, press
*Print* / *Save PDF*, check the file starts with `%PDF-`, the letters are all there, brackets and numbers read in the right order, no console message mentioning
*Content Security Policy*): credit note (with the e-invoice QR), patient statement, payment ticket (80 mm), cash summary, collections slip, visit summary, visit documents
(medical report, review notice, doctor's report), business report, perio and skin reports, photo consent, and the platform invoice (console).
Also confirm the Caddy response headers on the clinic app host: CSP, HSTS, `Cache-Control` for `/fonts/cairo/*` (7 days) and for `/theme-init.js` (no-cache).

## 2. What the automated part ran, and its results (2026-11-09 / 10, master `21b29a22`)

| Part | Result |
|---|---|
| Static: server, client, admin, kit, landing typecheck and lint; server build; client and admin `build:check`; landing build | all green |
| Client, 4 shards | 3,798 tests, 410 files, green |
| Admin, kit, landing | 259, 237, 105 tests, green |
| Server, every folder outside money and clinical (the billing lane ran the others) | 344 steps (one process per file for big folders), at least 7,679 tests, 0 failing |
| `rls-check` against a migrated database with the production roles | 103 tables under a forced policy, 251 of 251 foreign keys guarded |
| `identity-check`, migration safety, `prisma migrate status` | clean, no new unsafe migration, up to date |
| Full e2e, every Playwright project | 22 of 22 |
| `bash deploy/backup/rehearse-local.sh` | REHEARSAL PASSED |
| OPS-09 load run (1,000,000 audit rows) | single user inside every D14 budget (p95 101 to 243 ms); 50 users: 0 failures, over budget on one shared machine, see the go-live checklist |

## 3. How to rerun it (what the run taught)

- **Master only**, in the main folder, a clean tree. One test process at a time unless more than 4 GB is free; 2 GB per file; 3 GB for the e2e and the load run. A run the
  memory reaper kills is rerun, not a failure.
- **A queue of server files needs its own database and Redis index.** Two jest processes on one database wipe each other's users (an `rbac` run showed 594 failures of
  "401 instead of 403", all from that). Use `DATABASE_URL=.../clinic_system_<name>_test` and `REDIS_DB=<free index>`.
- **A developer's `server/.env` sets `DEV_QUICK_LOGIN`.** The config refuses it outside development, so any test that loads the config as production failed on a developer's
  machine (fixed in the three tests that did; CI has no such variable).
- **The e2e refuses to run in a folder whose `deploy/` holds real secrets** (its own guard: it would overwrite `deploy/.env` and the platform master key). Run it from a clean
  export instead: `git archive master | tar -x -C <temp dir>`, junction `e2e/node_modules` to the main folder's, run `npx playwright test` there; remove the junction before
  deleting the folder. No worktree is needed.
- **`rls-check` on a test database reports test-only grants** (the test roles hold TRUNCATE). Run it, and `identity-check`, against a database made with `npm run db:roles`
  and the migrations, using `DATABASE_URL`, `DATABASE_BYPASS_URL` and `DATABASE_MIGRATION_URL` for the application, bypass and owner roles.
  `check-migration-safety.mjs` lives in `server/scripts`.
- **The load run** (`server/scripts/perf-data.ts`, `load-test.ts`, `perf-timing.ts`): `perf-data` resumes a half-written audit table; `NODE_ENV=production` forces the Owner's
  second factor on, and the timing scripts sign in with a password only, so the API is run as development with `LOG_LEVEL=warn`; the single-user timing and the 50-user load are
  separate numbers and must not share the machine with other test processes (the machine reached 100% CPU with one Node API and the load generator).
- **Time of day**: two checks depended on it and are fixed (the dev clock across a daylight-saving change; the Arabic e2e check-in after midnight). If a check fails only in
  the last hour of the day or just after midnight, look there first.
