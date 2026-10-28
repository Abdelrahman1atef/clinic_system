# 08 — Findings register

**Commit:** `75bdd10` · **Date:** 2026-10-25 · **Scope:** Track A (server, clinic app, console, public site, kit,
deploy). Track B has no findings: mobile apps are not present (see `12`).

## How to read this register

- **One row per distinct defect or gap**, de-duplicated across the domain papers (`evidence/C1…C7`, `T1`, `T2`, `D-*`).
  The *Source* column names the working-paper IDs so the full evidence (impact, scenario, fix, regression test) can be
  followed there.
- **Main-agent verification**: every P0 and P1 row and the P2 rows marked ✔ were re-read in the code by the main agent
  (`evidence/verification-ledger.md`); one claim was corrected (T2 gap 5 → P3). Rows without ✔ are subagent findings
  with file:line evidence that the main agent did not re-trace — treat them as **PLAUSIBLE**.
- **Proof** tells how strong the evidence is: **EXEC** (reproduced by running something in this audit), **CODE**
  (code path traced), **ABSENT** (required evidence or control does not exist), **DOC** (documentation contradiction).
- **Stops pilot** = must be fixed (or the stated mitigation applied) before the first clinic with real patient data.
  **Stops launch** = must be fixed before public self-service SaaS.
- Documentation drift (262 items) is in `01-documentation-coverage.md`; only drift that can cause an unsafe operator
  action is promoted here (DOC-01).

## Counts

| Severity | Findings | Of which main-agent verified |
|---|---|---|
| **P0 / BLOCKER** | **3** | 3 |
| **P1 / HIGH** | **17** | 17 |
| **P2 / MEDIUM** | **59** | 15 (13 ✔ re-read + SEC-11, REL-03 produced by the main agent's own runs) |
| **P3 / LOW** | **92** | 1 (T2 optimistic-lock claim, corrected from P2) |
| Total | 171 | |

No cross-tenant data path, no unauthorised platform privilege, and no confirmed double charge **with real money** was
found (the two double-charge paths need a real gateway, which does not exist yet).

---

## P0 — BLOCKER

### BKP-01 · The backup image cannot be built at HEAD, and the deploy script hides it
- **Domain:** recovery · **Proof:** **EXEC** · **Confidence:** high · **Source:** C3-01 (found), main agent (reproduced)
- **Impact:** a production deployment made from this commit runs **with no database or document backups**. Patient
  data cannot be recovered after disk loss, corruption or ransomware.
- **Failure scenario:** `deploy/scripts/deploy.sh` → `compose up -d backup` → build fails → `deploy.sh:103-105`
  prints a warning and the release is reported successful. No backup ever runs; nothing alerts (OPS-01).
- **Evidence:** root `.dockerignore:1` excludes `server/` (added in `d1554ea`, 027, after the backup image of 026);
  `deploy/compose.yaml:125-128` builds the backup with the repository root as context; `deploy/backup/Dockerfile:17-22,
  29-30` copies `server/…`; no `Dockerfile.dockerignore` exists. **Reproduced:** `docker build --target build -f
  deploy/backup/Dockerfile .` → `ERROR … "/server/package.json": not found` (log `evidence/runs/B01-backup-image-build.log`).
- **Requirement:** MVP §3 O8 (backups, RPO ≤ 1 h / RTO ≤ 4 h), FR-024/025 (026), go-live checklist §C.
- **Existing test:** `tests/architecture/backup-role.test.ts` checks the dump role only (static); the CI
  `backup-restore` job would catch it but CI is off.
- **Minimal fix:** add `deploy/backup/Dockerfile.dockerignore` (BuildKit per-Dockerfile ignore) that keeps `server/`;
  make `deploy.sh` fail the release when the backup service is not running; publish the backup image from the same
  pipeline as api/web (C7-07).
- **Regression test:** architecture test that every `COPY` source of every Dockerfile is not excluded by the ignore
  file that applies to it; drill K1 (`06` §5).
- **Owner:** engineering (Lane 3 H7 — owner "go") · **Stops pilot:** **YES** · **Stops launch:** YES

### BKP-02 · No restore has been proven at HEAD; RPO/RTO never measured; the verification path has known defects
- **Domain:** recovery · **Proof:** ABSENT + CODE · **Confidence:** high · **Source:** C7-01, C7-06, C7-08, C7-09, C1-06,
  D-status-19
- **Impact:** even after BKP-01 is fixed nobody knows whether a backup turns back into a working, RLS-correct system,
  or how long it takes.
- **Evidence:** the only recorded round trip is 2026-10-11 (before row-level security, 2 organisations, same cluster —
  `specs/026-pilot-readiness/tasks.md:388-400`); drill log empty (`docs/operations/backup-restore.md:100-102`);
  go-live C3 unticked; CI drill never ran after the AUD-07 fix. Known defects on the path:
  - manifest row counts are taken in a separate session **after** `pg_dump` (`backup.sh:32` vs `:36`) and
    `verify-restore.ts:62-71` compares exactly → a backup of a working clinic fails verification falsely (✔);
  - verify looks for documents under `/app/uploads` inside a container that mounts them at `/uploads` (C7-08);
  - a dump restored into a fresh cluster names roles that do not exist there and `restore.sh` (`set -eu`, `:7`) stops at
    `:59` before verification (C7-09 — **reproduced in this audit**: `pg_restore` exit 1, 111 × `role "…" does not
    exist`, `06` §4.4); `pg_restore --no-owner` makes the restoring role owner of every table, and restore runs neither
    `db-roles` nor `rls-check` (C1-06); `restore.sh` has no guard against overwriting a non-empty or production
    database (C7-10).
  - **What does work (executed, synthetic data):** `pg_dump` as `clinic_bypass` under FORCE RLS (AUD-07 fix), restore of
    every row, `verify-restore` match, RLS policies intact after `db:roles` → `rls-check` PASS (`06` §4.4).
- **Requirement:** MVP §3 O8; FR-027/028; go-live C3; pilot-exit criterion 4.
- **Minimal fix:** fix BKP-01 and the four defects above; run drill K1 (restore into an empty, isolated VM with the
  real key holder, as `clinic_bypass`-dump → owner restore → `db:roles` → `rls-check` → `verify-restore` → app smoke
  test) and record elapsed time and data age.
- **Owner:** engineering + platform owner + key holder · **Stops pilot:** **YES** · **Stops launch:** YES

### LEG-01 · No recorded legal approval for processing real patient health data
- **Domain:** compliance · **Proof:** ABSENT · **Confidence:** high that the approval is missing; the legal requirement
  itself must be confirmed by counsel · **Source:** D-root open owner items, D-ops go-live table, C7-19, C4-07
- **Impact:** the pilot would process special-category health data without a decided lawful basis, controller /
  processor agreement, privacy notice, hosting region (decision D3) or retention schedule.
- **Evidence:** privacy, terms and DPA pages are drafts pending lawyer review (`docs/todo-later.md` 031 / 034 items);
  D3 hosting/region and D10 retention are placeholders (`TENANT_RETENTION_DAYS` 90-day placeholder); go-live checklist
  legal lines unticked with no Who/Date; audit logs keep clinical before/after values forever, also after tenant
  deletion (CLN-07); deleted clinics stay in backups (C7-19).
- **Requirement:** prompt §F legal sign-offs; MVP §25 L-rules note PDPL wording "lawyer review".
- **Minimal fix:** counsel confirms (or rejects) the pilot's legal basis, signs the DPA with the pilot clinic, approves
  the privacy notice, D3 region and retention schedule — recorded in `10-owner-signoffs.md`.
- **Owner:** **OWNER + LEGAL** · **Stops pilot:** **YES** (until counsel signs) · **Stops launch:** YES

---

## P1 — HIGH

| ID | Title | Proof | Evidence (file:line) | Source | Stops pilot | Stops launch | Owner |
|---|---|---|---|---|---|---|---|
| **REL-01** | No enforced release gate: GitHub CI switched off since 2026-10-18, direct pushes to `master`, images default to `:latest`, the deployed SHA cannot be shown to have passed any check; release docs assume CI publishes images | CODE + DOC | `.github/workflows/ci.yml:3-9` (triggers intact, disabled in GitHub); `AGENTS.md:114`; `deploy/compose.yaml:30,52` (`${IMAGE_TAG:-latest}`); `docs/operations/release-rollback.md:9-18` | T2 gap 1, T1 G9, C3-16, C7-13, D-ops-04 | Conditional — record the deployed SHA, run the full local gate (AGENTS.md §3) on it and attach the log | YES | Owner + engineering |
| **TST-01** | No browser E2E evidence at HEAD: last recorded Playwright run 2026-10-20 (before 034–041); critical path asserts little in steps 7, 10, 14 (skipped), 21–23; nothing covers payment-before-waiting-room, waiting-room table/call/hall, walk-in, derm, multi-clinic, MFA, sign-up | ABSENT | `e2e/critical-path.spec.ts:157-162,219-228,302-320`; `docs/todo-later.md:67,91` | T2 gap 3, T1 G14, D-stories, D-status-19, D-spec-e-14 | Conditional — one green E2E run on staging plus the manual UAT of `05` §6 | YES | Engineering + owner |
| **OPS-01** | No alerting or off-host monitoring by default: log stack off, alert e-mails empty, error tracking off, backup heartbeat optional; Grafana on the same host; no rule for backup failure, disk or certificates | CODE | `deploy/env.production.example:91,101,119,127`; `deploy/backup/backup.sh:78-80`; `deploy/observability/…/rules.yaml` | C7-02 | **YES** (minimum: external uptime monitor + backup dead-man switch + a named on-call person) | YES | Owner + operator |
| **OPS-02** | The server holds credentials that can delete every backup (retention runs `rclone delete`); no object lock / WORM; runbook says the opposite | CODE + DOC | `backup.sh:75-76`; `compose.yaml:130` (whole `.env`); `backup-restore.md:43-47` | C7-03 | **YES** (bucket with Object Lock or versioning + write-only credentials) | YES | Owner |
| **OPS-03** | Documents on the S3 driver have no backup and the guide never requires bucket versioning (FR-025) | CODE + DOC | `backup.sh:67-70` (local driver only); `deployment.md:124-139` | C7-04 | YES if S3 is chosen | YES | Owner |
| **OPS-04** | Key custody unassigned: the offline age private key (every backup) and the platform master key file (sealed channel credentials, TOTP secrets) | ABSENT | `go-live-checklist.md:35,95` unticked; `owner-actions.md:19,30` | C7-05 | **YES** | YES | Owner |
| **BKP-03** | Patient documents are copied to the backup remote **unencrypted** (AUD-10, open since 2026-10-19) while the runbook and the public site claim encrypted backups | CODE + DOC | `backup.sh:67-70` `rclone copy "$LOCAL_UPLOAD_DIR" "$BACKUP_REMOTE/files/"` ✔; landing claim (C7-18) | AUD-10, C7-18, D-ops-10 | **YES** unless the remote is an rclone `crypt` remote (owner decision recorded) | YES | Owner |
| **TEN-01** | The waiting-hall TV (041 display mode) runs an ordinary staff session with Appointments Read on a public device; the same session can read every scheduled patient's name, phone, date of birth, allergies and medications; the 7-day refresh rotates indefinitely | CODE | `client/src/App.tsx:146` ✔; `appointment.routes.ts:24` (`/calls` = same grant as `GET /appointments`) ✔; `appointment.repository.ts:7-17` | C1-01, C2-04, C4-05 | YES **if** call mode *display* is used — otherwise use table/sound mode only | YES | Engineering (display-only token, Lane 3 H2) |
| **CLN-01** | Imported "Medical Notes" (e.g. anticoagulants, pacemaker) are stored in `patients.medical_notes` but **never shown** on any screen | CODE | `patient-import.constants.ts:47`, `patient-import.queue.ts:52-56`; client only declares the type `client/src/api/patients.ts:59,114` ✔ | C4-01 | YES if the pilot imports patients | YES | Engineering + clinician |
| **CLN-02** | Tooth numbers shown in raw stored (Universal) form next to notation-aware labels: a dentist set to FDI reads "#18" on the plan, which is FDI 37 | CODE | `pages/TreatmentPlan.tsx:437` ✔; `EncounterPlansCard.tsx:71` ✔; `VisitSummaryCard.tsx:143` (raw) vs `:68` (labelled) ✔; `ProcedureDialog.tsx:154,160`; `PerioExam.tsx:61` | C4-02 | **YES** (wrong-tooth risk; small fix — `toothLabelOf`) | YES | Engineering + clinician sign-off |
| **MSG-01** | A manually connected WhatsApp number (the documented pilot path) cannot receive STOP replies or delivery reports: its webhook URL (`/webhooks/whatsapp/<endpoint_token>`) is never shown, and without the optional `app_secret` every post is refused → marketing continues after STOP | CODE | `channel.service.ts:118-132` (token not presented) ✔, `:222` (`app_secret` optional) ✔; `webhook.validator.ts:50-54` (401 without it) ✔; `go-live-checklist.md:97-98` | C6-01 | Conditional — no marketing campaigns in the pilot, or a verified STOP walk on a real phone | YES | Engineering + provider |
| **FIN-01** | Platform card payment marked `succeeded` and its invoice marked paid in **separate writes**; a failure in between leaves a paid charge on an unpaid invoice, and the next retry / renewal / *Retry charge now* charges the card again | CODE | `subscription.service.ts:335-350` then `settleInvoice` `:297-308` ✔; `subscription.repository.ts:222-223` (only `pending` attempts resumed) ✔, `:229` `succeededPaymentsOf` unused ✔; runbook `billing.md:129-130` | C5-01 | No (no real gateway; sandbox takes no money) | **YES** (before any real gateway) | Engineering (Lane 3 H4) |
| **FIN-02** | An upgrade (`POST /subscription/change`) whose charge times out is never resumed; a second click charges again under a new key; a late callback pays the proration invoice without applying the upgrade (A12-02 fixed for renewals only) | CODE | `subscription.service.ts:411-420`, `:307` | C5-02 | No | **YES** | Engineering (H4) |
| **FIN-03** | Production can issue platform "Tax invoice" PDFs through a **sandbox** e-invoicing provider that reports them *cleared/reported*, with placeholder seller data (VAT `300000000000003`); nothing refuses it; bank-transfer invoicing works with `PAYMENT_GATEWAY=none` | CODE | `config/env.ts:295` (only `sandbox`) ✔, `:299-304` placeholders ✔; `shared/einvoicing/sandbox.ts:21` ✔; production block `env.ts:366-412` refuses only the sandbox *gateway*; `env.production.example:186-188` empty | C5-03, D-spec-f-01, T2 gap 2, C7-21 | Conditional — do not issue platform invoices during the pilot | **YES** | Owner + accountant + engineering |
| **FIN-04** | KWD / BHD / OMR / JOD (3 minor digits) are stored, validated, computed and printed at 2 decimals, while sign-up assigns them to Kuwait, Bahrain, Oman and Jordan clinics | CODE | `schema.prisma` 48× `Decimal(12,2)` ✔; `shared/money.ts:4-6` (float `Math.round(n*100)/100`) ✔; `billing-math.ts:15-18` cents ✔; `shared/validation.ts:207`; `shared/operating-countries.ts` KW→KWD ✔ | C5-07, D-root-18 | No for a Saudi pilot (SAR) | **YES** for those four countries — restrict sign-up countries until fixed | Owner decision + engineering (H4) |
| **SEC-01** | Production dependency `body-parser` 2.3.0 (via Express 5.2.1) carries a **high** advisory (GHSA-27r3-jxmh-p828, DoS via trailing bytes after a compressed request body); `express.json`/`urlencoded` inflate by default and are reachable unauthenticated | EXEC (`npm audit`) | `evidence/runs/A-server-prod.json`; `server/src/app.ts:118-120`, `public.router.ts:45` | main agent | **YES** (non-major upgrade, fix available) | YES | Engineering (H7) |
| **DOC-01** | Operator runbooks contain steps that fail or mislead (10 P1 drift items): required production variables placed after the first deploy; bootstrap password file written on the host but read in the container; `identity-check` connects as `clinic_app` (false all-clear before 035, refused after); incident SQL under RLS returns nothing; "rollback never needs a restore"; "a failed deploy causes no outage"; e2e on a production checkout overwrites `deploy/.env` | DOC | `deployment.md:141-202` ✔ (§7b after §6), `:163-172`; `identity.md:21-26` + `cli/identity-check.ts:64` ✔; `incident-response.md:47-49,111-117`; `release-rollback.md:17,73-74` | D-ops-01…10, C7 doc list | **YES** (docs-only fixes before the first production deploy) | YES | Engineering + owner review |

---

## P2 — MEDIUM

✔ = re-read in code by the main agent. Full fields in the source paper.

| ID | Title | Evidence | Source | Owner |
|---|---|---|---|---|
| SEC-02 ✔ | Admin can give itself Owner-only `domains:write` / `organization:write` (not in `OWNER_ONLY_RESOURCES`); an active custom domain becomes the base of every reset/invitation link, the Owner's included | `config/permissions.ts:199` vs `:146`; `shared/app-url.ts:9-18`; `role.service.ts:15-19` | C2-01 | Eng (H2) |
| SEC-03 ✔ | Login CSRF: `/auth/reset-password` and `/auth/factor/verify|setup|confirm` set the session cookie but accept form bodies (no `requireJsonBody` / same-site) | `auth.routes.ts:45`; `mfa.routes.ts:16-18` | C2-02 | Eng (H2) |
| SEC-04 | Invited memberships of an existing person: an Admin can activate an invited row by hand (rule 32), membership counting includes invited rows → the person's real clinic loses factor/e-mail/password resets; factor-enrolment date visible | `user.service.ts:265-267`; `identity.repository.ts:48`; `user.repository.ts:19-22` | C2-03 | Eng (H2) |
| SEC-05 | No idle or absolute session timeout in the clinic realm (7-day refresh rotates forever) | `auth.repository.ts:30-38`; `client/src/api/client.ts:155-164` | C2-05 | Owner decision + eng |
| SEC-06 | Invitation tokens (72 h, set a password) and tenant-export download tokens written to the Caddy access log / Loki (only query strings masked) | `deploy/Caddyfile:47-48`; `client/src/api/public.ts:83`; `user.routes.ts:50` | C3-02, C1-12 | Eng (H6) |
| SEC-07 ✔ | `clinic_app` has full DML on every RLS-exempt platform table (`platform_admins`, passkeys, settings, `platform_audit_logs`, leads, `gateway_events`, `_prisma_migrations`, `permissions`) | `prisma/roles.sql:32-38` | C1-02, C2-18 | Eng (H3) |
| SEC-08 ✔ | API, migrate and backup containers share one `.env` holding the owner `DATABASE_MIGRATION_URL` and the rclone credentials | `deploy/compose.yaml:86,99,130` | C1-03, C3-17 | Eng (H7) |
| SEC-09 | Untracked 2.3 MB `clinic_system.rar` at the repository root is not ignored (`git add -A` would publish it); `.gitignore` / `.dockerignore` miss other `.env*` variants and archives | `git check-ignore` empty | C3-14, C3-15 | Owner |
| SEC-10 | Supply-chain hygiene: actions pinned by tag, no top-level `permissions:`, no SBOM / image scan, floating `node:24-alpine`, `bitnamilegacy/minio:latest` + default password, Caddy and backup as root, Alloy mounts `docker.sock` | `ci.yml`; `compose.yaml:137,154,168`; Dockerfiles | C3-16, C3-17 | Eng (H7) |
| SEC-11 | Other production advisories: `nodemailer` < 10.1.4 (address-parser recipient confusion, moderate), `@sentry/node` 8.x via OpenTelemetry (moderate); `multer` 2.4.0 high advisory not reachable (no `fileFilter` used) | `evidence/runs/A-server-prod.json` | main agent | Eng (H7) |
| SEC-12 | Support-session deny list not extended for 034/035 routes (tenant-exports, tenant-deletion, domains, address, data-request writes, `/auth/memberships`) | `config/support-session.ts:16-35` | C2-08 | Eng (H3) |
| SEC-13 | Production refusals key on `APP_ENV`, not `NODE_ENV`; `APP_ENV=staging` skips every check while `DEV_QUICK_LOGIN`, stack traces or `MFA_ENFORCE_PRIVILEGED=false` could be set | `config/env.ts:366-411` | C3-09, T2 env | Eng (H6) |
| TEN-02 | Branches are not an access boundary inside a clinic (`branchInScope` accepts any branch); spec §6 r4 "granted (future)" | `branch.service.ts:54-58`; `tests/tenancy/branch-scope.test.ts:79-83` | C1-04 | Owner decision — answered 2026-10-27 (limit to own branches; patient file shared; Owner / Admin / Accountant all); built in 047, MVP v1.45 §6 rule 35 |
| TEN-03 | API-level cross-tenant tests are hand-picked: no foreign-id test for document/derm-photo downloads, clinical exports, microbiology, research, appointment call/check-in/admit, payments/refunds/credit notes, allocations, data-requests, domains, notifications | `tests/isolation/*` | C1-05 | Eng |
| TEN-04 | AUD-14 remainder: app-client queries inside interactive transactions only warned about (44 transactions; money and booking fixed) | `config/db.ts:21-43` | C1-07 | Eng |
| AUDT-01 ✔ | Audit trail is opt-in by registry with no completeness test: `PUT /providers/:id/schedule` writes no entry; an entry is written after the response and can be lost when queue and direct write both fail | `audit.middleware.ts:97`; `provider.routes.ts:16`; `audit.service.ts:135-146` | T1 G1/G6, D-spec-a-15 | Eng (H6) |
| AUDT-02 | Appointment moves driven by visit start/complete/reopen are not audited as appointment entries | `encounter.service.ts:401,419` | T1 G2 | Eng |
| CLN-03 | W-05 open: check-in / no-show accepted on any day; the payment-before-waiting-room gate is skipped for a non-today appointment; the ticket comes from the future day; no-show counts never reversed | `appointment.service.ts:680-713`; `invoice.service.ts:485-486`; `AppointmentDialog.tsx:211,241` | C4-03, T1 G3, C4-16 | Owner decision + eng |
| CLN-04 ✔ | Clinical records have no version check: visit notes, findings, procedures, tooth records, plans, intake are overwritten silently by another tab; encounter status writes are unconditional | `encounter.repository.ts:157-158`; `Encounter.tsx:382-401` | C4-04, T1 G5 | Eng |
| CLN-05 | A5-01 only partly fixed: bleeding is a non-null boolean defaulting to false, so "bleeding missing" never triggers; ≤ 3 mm without gingival margins still suggests *Health* (pre-filled suggestion) | `schema.prisma:1916`; `perio-assessment.ts:171,296` | C4-06 | Eng + clinician |
| CLN-06 | Printed / exported records do not state the tooth notation; the visit report has no teeth | `Encounter.tsx:604-613` | C4-08 | Eng + clinician |
| CLN-07 | Patient data stays in the immutable audit log (clinical before/after values) after a clinic is deleted; deleted clinics stay in backups (documents forever, dumps 35 days) | `shared/tenant-tables.ts:17`; immutability trigger | C4-07, C7-19 | Legal |
| CLN-08 | Front-desk patient picker shows only name + phone and has no stale-response guard (wrong-patient risk) | `components/patients/PatientPicker` | C4-09 | Eng |
| CLN-09 | No duplicate warning by national ID at registration (import checks it); no merge | patient service | C4-10 | Eng |
| CLN-10 | Biopsy loop: a received-but-not-told result never alerts; any result clears the lesion's warning flag (conforms to DM7 — clinician question) | `derm.service.ts:546` | C4-11 | Clinician |
| CLN-11 | PDPL access requests are registered but no tool produces the full patient record | `modules/data-request` | C4-21 | Eng + legal |
| CLN-12 ✔ | Reopening a completed visit moves its appointment from Completed back to In-progress, contradicting §8 "Completed — terminal" | `appointment.service.ts:793-797` | T1 G2 | Owner decision |
| CLN-13 ✔ | An appointment can be completed without a visit (status-only actions offered to the front desk) → never listed in *Visits to invoice* | `appointment.controller.ts:90-91`; `AppointmentDialog.tsx:229-240` | T1 G4 | Eng |
| CLN-14 | No bulk reschedule when a provider calls in sick (§21 Appt-5) | — | T2 gap 4 | Owner decision |
| FIN-05 ✔ | Printed clinic invoice omits invoice and line discounts → totals do not add up on paper | `client/src/reports/InvoiceReport.tsx` | C5-04 | Eng (H4) |
| FIN-06 ✔ | Invoices Create (front desk) can change a draft line's unit price / exemption / kind or delete it: discount grant and cap checks only the `discount` field; a 0 consultation issued as paid admits the patient with no payment | `invoice.service.ts:990-996` | C5-05 | Owner decision + eng (H4) |
| FIN-07 | Every clinic starts with 15 % VAT and the citizen exemption whatever its country; subscriptions fixed to SAR + 15 % | `schema.prisma:501-502` | C5-06, C5-23, D-spec-f-04 | Owner + accountant |
| FIN-08 | A payment callback interrupted mid-handling is answered `duplicate` forever; no reconciliation of stuck events / pending payments | `billing-webhook.repository.ts:198-202` | C5-08 | Eng (H4) |
| FIN-09 | Callback results applied without checking amount or currency | billing-webhook service | C5-09 | Eng (H4) |
| FIN-10 | `PaymentGateway` port incomplete for a real gateway (currency fixed SAR, no 3-D Secure/requires-action, no lookup by our id, no pending refunds/disputes, no timeout; 5-minute lock never extended) | `shared/payments/gateway.ts` | C5-10 | Eng + owner (D7) |
| FIN-11 | Recovering an `unpaid` subscription bills the months spent suspended, one per hourly run (spec B10 question) | platform-billing run | C5-11 | Owner |
| FIN-12 | A8-2 open: work added to a reopened visit after its invoice was issued is never billed or flagged | invoice/encounter services | C5-12, AUD A8-2 | Owner decision |
| FIN-13 | A patient payment can be recorded twice (no idempotency key) | `modules/payment` | C5-13 | Eng (H4) |
| FIN-14 | Issued clinic invoices can be cancelled and carry no e-invoice data, while §12 rule 27's rationale says an issued e-invoice cannot be cancelled | invoice service | C5-14 | Accountant + legal |
| FIN-15 | Platform e-invoice chain: voiding an issued-but-unreported document leaves a hole; pre-onboarding hashes are not ZATCA hashes (chain restart at onboarding) | `shared/einvoicing/chain.ts` | C5-15 | Owner + provider |
| MSG-02 | The shared WhatsApp webhook answers 404 unless `WHATSAPP_PROVIDER=meta`, which needs a platform shared number; Embedded Signup numbers depend on that route; production example uses `none` | `webhook.routes.ts:15-16`; `env.ts:338-340` | C6-02 | Eng + owner |
| MSG-03 ✔ | Queued messages never expire: boot recovery re-enqueues every old queued row; the worker does not re-check age, send/marketing window or appointment status → stale reminders and night-time campaigns after an outage | `message.repository.ts:250-251`; `message.queue.ts:215` | C6-03 | Eng |
| MSG-04 ✔ | Production accepts `*_PROVIDER=log`: messages show *sent* (`log-<id>`) and never leave | `env.ts` production block | C6-04 | Eng (H6) |
| MSG-05 | Seeded templates carry no approved WhatsApp template name → automations go as free text, refused by Meta outside the 24-hour window, permanent failure, no SMS fallback | `meta-whatsapp.ts:28-45` | C6-05 | Provider + owner |
| MSG-06 | A clinic's own webhook address can act on every platform-default clinic when an entry names the shared number | `webhook.service.ts:270-294` | C6-06 | Eng |
| MSG-07 | Shared-number STOP goes only to the clinic that messaged the phone last; `context.id` ignored (roadmap J); legal question on one sender for many clinics | webhook service | C6-07 | Eng + legal |
| MSG-08 | STOP recognition exact-match only ("STOP.", "unsubscribe", "إيقاف العروض", Arabic button label missed) | `shared/marketing.ts` | C6-08 | Eng |
| MSG-09 | Provider prerequisites missing from the go-live checklist: approved templates, SMS sender-ID registration (incl. promotional sender), SPF/DKIM/DMARC, webhook setup per connection mode, a real-phone STOP walk | `go-live-checklist.md` | C6-18 | Owner |
| BKP-04 ✔ | Backup manifest counted after `pg_dump` in another session → exact verify fails on any active clinic (also listed under BKP-02) | `backup.sh:32,36`; `verify-restore.ts:62-71` | C7-06 | Eng (H7) |
| BKP-05 | Backup image built once locally and never rebuilt or published; fixes to `backup.sh`/`restore.sh` never reach the server; after a release that adds a table verify reports missing tables | `deploy.sh:105` | C7-07 | Eng (H7) |
| REL-02 | `deploy.sh`: no readiness wait, no real revert (abort only rewrites `IMAGE_TAG`), failed image pull ignored → Compose silently builds from the server's checkout, no backup before migrating | `deploy.sh:87,98-105` | C7-11, C7-13, C7-14 | Eng (H7) |
| REL-03 | Rollback safety: enum additions not flagged; the migration-safety check is diff-based and a no-op on `master`; `20261012100100_platform_core` has an unannotated `SET NOT NULL` (run in this audit) | `scripts/check-migration-safety.mjs`; `evidence/runs/M02-…log` | C7-12, main agent | Eng |
| OPS-05 | Caddy routes the whole API only while `/health/ready` passes → one slow S3 or Redis check takes every route (webhooks included) offline | `deploy/Caddyfile` | C7-15 | Eng (H7) |
| OPS-06 | A comma-separated `PLATFORM_ALLOWED_IPS` (allowed by `deployment.md:187`) breaks Caddy's config and takes all three sites down | `deployment.md:187` | C7-16 | Eng |
| OPS-07 | Running the e2e suite on the production checkout overwrites `deploy/.env` and the platform master key | `e2e/global-setup.ts` | C7-17 | Eng |
| OPS-08 | Staging (`APP_ENV=staging`, MinIO on all interfaces with a default password) recommended for drills that would hold real patient data | `docs/operations/*` | C7-22 | Owner |
| OPS-09 | Performance budgets measured only sequentially on a dev machine at 026; no concurrency/load test, no SLOs | `scripts/perf-timing.ts` | C7-32, T1 G11 | Owner + eng |
| OPS-10 | No Redis TLS / username support | `config/redis.ts` | C7-20 | Eng |
| DOC-02 | 63 P2 documentation drift items (CLAUDE.md "001–038, v1.34"; status-report §6 "not merged"; user stories promise STOP acknowledgement, auto receipts, card types, discount flows that do not exist; spec header "Draft"; credit-note formula; stale session model in 005; old feature numbers) | `01-documentation-coverage.md` §4 | D-* | Eng + owner |

---

## P3 — LOW (92)

Grouped by source; full fields in the working papers.

| Source | IDs | Topic |
|---|---|---|
| C1 | C1-08 composite FKs; C1-09 bypass allow-list indirect helpers; C1-10 `identity_exists` reveals another clinic's account; C1-11 storage reads don't re-check the org prefix; C1-13 no "no tenant → write refused" test; C1-14 rls-check doesn't verify policy text/ownership/grants; C1-15 `clear-patient-records.ts` truncates all tenants incl. `audit_logs` (APP_ENV guard only); C1-16 public slug look-ups unaudited; C1-17 export download by link possession | tenancy hardening |
| C2 | C2-06 check-then-increment on current-password and operator sign-in; C2-07 enumeration via 423 / `identity_exists`; C2-09 refresh spends the token before the host check, credentialed CORS for custom domains; C2-10 refresh grace survives revocation; C2-11 mandatory MFA by role slug; C2-12 support-session end → 500; C2-13 clinic tokens without aud/iss; C2-14 factor reset keeps sessions; C2-15 operator-typed temporary Owner password; C2-16 who resets a shared factor (doc); C2-17 no route-walk guard test, no derm module-off test | auth hardening |
| C3 | C3-03 unthrottled CORS-origin DB lookups; C3-04 public reads and `/health/ready` unthrottled; C3-05 route parameters pasted unencoded into API paths; C3-06 SMTP host not SSRF-guarded; C3-07 guard has no overall deadline, a few IPv6 ranges; C3-08 Graph IDs length-checked only; C3-10 8 MB parser before auth; C3-11 CSV `;` separator bypass; C3-12 JSON-LD `set:html`; C3-13 Permissions-Policy/COOP missing, HSTS includeSubDomains on custom domains; C3-19 no guard tests for A7-01/F1; C3-20 re-pointed custom domain stays a CORS origin | appsec hardening |
| C4 | C4-12 ticket moves with a re-dated appointment; C4-13 import undo misses derm tables; C4-14 procedure status changeable on a closed visit; C4-15 photo refusal overridable by verbal tick; C4-16 no-show never reversed; C4-17 alert chips truncated, no "no known allergies"; C4-18 finding author only in audit; C4-19 redaction misses `note`/`reason`/`description`; C4-20 anonymised = pseudonymised (exact dates); C4-22 F-004 cohort export no clinical data; C4-23 F-005 microbiology not editable in UI; C4-24 plan-item tooth not checked; C4-25 plan status before lock; C4-26 hall "today" by TV clock; C4-27 allergy list last-write-wins; C4-28 derm tab when module off | clinical polish |
| C5 | C5-16 check-in vs completion consultation race; C5-17 insurer payments irreversible; C5-18 *Set bank transfer* outside lock; C5-19 free payment date; C5-20 missing race tests; C5-21 zero-value documents numbered; C5-22 any three letters as currency | finance polish |
| C6 | C6-09 no Reply-To; C6-10 SMTP TLS not required; C6-11 clinic SMS gateway lacks promotional sender; C6-12 "at most once" comment untrue; C6-13 campaign runner ignores entitlement; C6-14 allowance check-then-insert; C6-15 validator > column; C6-16 no SMS/e-mail receipts; C6-17 manual free text outside marketing consent; C6-19 spec P23 wording; C6-20 same-day reschedule reminder | messaging polish |
| C7 | C7-23…C7-31, C7-33 (container hardening, secrets handling, optional TLS-ask token, silent mail drops, placeholders, minor doc errors, CI hygiene, two queues missing from the console registry, backup edge cases) | ops polish |
| T1 | G7 room overbooking across providers; G8 `mfa_required_for_all` / `audit_logs:read` grantable to custom roles; G12 `last_visit_date` can move back, waitlist expiry UTC day; G13 no OpenAPI (spec §2 promises it); §7-R21 two patient sub-lists not routed | spec gaps |
| T2 | `PATCH /platform/tenants/:id` documented, not routed; `/internal/tls-ask` unthrottled, `TLS_ASK_TOKEN` optional without subdomains; derm photo unlink needs `write` (spec: `observe`); encounter reopen allowed to any full-scope holder (spec: Admin); invalid phone *skipped* not *failed*; console allow-list refuses only /0 and /1; unsigned payment callback body parsed for logging; appointment stale check skipped when the client omits `updated_at` (corrected from P2) | spec/code differences |
| Main agent | dev-dependency advisories (vitest/tinypool critical, handlebars critical — not shipped); `seed-report-demo` runs on staging; Codex prior partial run left logs in this folder | tooling |
