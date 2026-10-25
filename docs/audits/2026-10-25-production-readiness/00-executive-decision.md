# 00 — Executive decision: production readiness audit

| | |
|---|---|
| **Audited commit** | `75bdd1080d12f9cae98779e3283e79a8128e84c9` (branch `042-production-readiness-audit` = `master` 75bdd10 "docs(queue): 041 waiting-room table done in 5f46c5b"); working tree clean apart from untracked `clinic_system.rar`, the audit prompt and this folder |
| **Date** | 2026-10-25 |
| **Product state** | Features 001–041 merged; MVP spec **v1.40** (2026-10-24) |
| **Environment** | Windows 11, Node 24.12.0, npm 11.8.0, Docker 29.1.3; disposable PostgreSQL 15.19 + Redis 7.4.11 containers (development and production data never touched) — `05` §1 |
| **Implemented scope** | Track A only: `server/` (Express 5 + Prisma 5, FORCE RLS, BullMQ), `client/` (clinic SPA), `admin/` (operator console), `landing/` (Astro public site), `packages/ui`, `e2e/`, `deploy/` (Caddy, Compose, backup, observability). **No iOS or Android app, no PWA** (`12`) |
| **Method** | 20 bounded research subagents (every Markdown file read; 7 code domains; spec traceability) + main-agent re-verification of every P0/P1 claim in code + executed checks (web suites, server suite, migrations, RLS, npm audit, backup build, restore rehearsal) |

## Decisions

| Track / platform | Decision | One-line reason |
|---|---|---|
| **Track A — controlled pilot with real patient data** | **NO-GO at this commit** → **CONDITIONAL GO** once the 13 Wave-0 steps below are done and re-tested | Backups cannot run (image unbuildable — reproduced), no restore has ever been proven after row-level security, and no legal approval for processing health data is recorded. Tenant isolation, access control and clinic billing are otherwise sound. |
| **Track A — public SaaS launch** | **NO-GO** | In addition to the pilot blockers: no real payment gateway, sandbox-only e-invoicing with placeholder seller VAT, two latent double-charge paths, no CI gate, no alerting/off-host monitoring, 3-decimal currencies unsupported, hall-TV session exposure, STOP lost on manual WhatsApp numbers. |
| **iOS — beta (TestFlight)** | **NOT PRESENT** | Mobile apps are not present in the audited commit; store release gates are future requirements. |
| **iOS — App Store** | **NOT PRESENT** | — |
| **Android — beta (Play internal/closed)** | **NOT PRESENT** | — |
| **Android — Play production** | **NOT PRESENT** | — |

The absence of mobile apps does not affect the Track A decision: no document makes a mobile app a prerequisite.

## Counts

| Findings (`08`) | P0 | P1 | P2 | P3 |
|---|---|---|---|---|
| Consolidated register | **3** | **17** | **59** | **92** |
| Documentation drift (`01`) | — | 13 | 63 | 186 |

| Checks | Passed | Failed | Not run | Not verified | Not present |
|---|---|---|---|---|---|
| Executed (`05`): 18 web checks, server typecheck + lint, 76 Jest folders (344 processes, **7,704 tests passed + 238 green on isolated re-run, 0 real failures, 10 skipped**), 7 migration/RLS/`npm audit` checks, backup image build, 10 rehearsal steps | 109 | 5 (migration annotation M02, `clinic_app` platform grants M06, backup image B01, `npm audit` high, fresh-cluster `pg_restore` exit 1) | 10 | — | — |
| Static domain checks (`evidence/C1…C7`) | 182 | 52 | — | 18 (+3 compliance questions) | — |
| Mobile release gates (`12`) | — | — | — | — | 4 (iOS beta/store, Android beta/store) |

## Top 10 blockers and decision owners

| # | ID | Blocker | Stops | Decision / action owner |
|---|---|---|---|---|
| 1 | **BKP-01** (P0) | Backup image cannot be built (root `.dockerignore` excludes `server/`); `deploy.sh` reports success anyway — **reproduced** | pilot | Engineering (owner "go", Lane 3 H7) |
| 2 | **BKP-02** (P0) | No restore proven at HEAD; RPO/RTO never measured; verification path defects (manifest from another snapshot, wrong uploads path, fresh-cluster roles) | pilot | Owner + key holder + engineering |
| 3 | **LEG-01** (P0) | No recorded legal approval: lawful basis/DPA, hosting region (D3), retention (D10), privacy notice | pilot | **Owner + counsel** |
| 4 | **OPS-01 / OPS-04** (P1) | No alerting or off-host monitoring by default; key custody (age private key, platform master key) unassigned | pilot | Owner |
| 5 | **OPS-02 / BKP-03** (P1) | Server credentials can delete all backups; patient documents copied off-site unencrypted (AUD-10) while the site claims "encrypted backups" | pilot | Owner (+ legal for AUD-10) |
| 6 | **CLN-02 / CLN-01** (P1) | Raw Universal tooth numbers shown to FDI/Palmer users on plans/visits/perio (wrong-tooth risk); imported medical notes never displayed | pilot | Engineering + clinician sign-off |
| 7 | **SEC-01** (P1) | `body-parser` high advisory in production deps, reachable unauthenticated (fix available) | pilot | Engineering |
| 8 | **DOC-01 / REL-01 / TST-01** (P1) | Runbooks with failing steps; no enforced release gate (CI off, `:latest` images); no E2E run at HEAD | pilot (conditional) | Owner + engineering |
| 9 | **TEN-01 / MSG-01** (P1) | Hall TV runs a full staff session (patient data reachable on a public device); STOP replies lost for manual WhatsApp numbers | pilot if display mode / campaigns are used | Engineering + owner |
| 10 | **FIN-01/02/03/04** (P1) | Double-charge paths (latent, no real gateway yet); sandbox e-invoicing + placeholder seller VAT in production; KWD/BHD/OMR/JOD at 2 decimals | launch | Owner + accountant + engineering |

## Smallest evidence-based set of steps before the first real clinic

1. Fix BKP-01 (per-Dockerfile ignore + fail the deploy when backup is down) and BKP-04 (consistent manifest) — rebuild
   and run one hourly backup on staging.
2. Fix the restore path (uploads path, target guard, roles before restore, `db:roles` + `rls-check` after) and run
   **drill K1** into an empty isolated VM with the real key holder; record RTO and RPO.
3. Owner + counsel sign L-1, L-2, L-4 (`10`): DPA with the pilot clinic, hosting/backup region, retention schedule.
4. Generate the offline age key with two custodians; back up the platform master key separately (S-1, S-2).
5. Put backups in an Object-Lock/versioned bucket with write-only credentials; use an rclone `crypt` remote for
   documents or record the AUD-10 decision (S-3, S-4).
6. External uptime monitor + backup dead-man switch + named on-call (S-6); run alert drill K2.
7. Upgrade body-parser/Express (SEC-01); re-run `npm audit --omit=dev` (0 high).
8. Fix CLN-02 (notation-aware tooth labels everywhere, notation named on prints) and CLN-01 (show medical notes);
   clinician signs C-1/C-2.
9. Correct the P1 runbook steps (DOC-01) and walk `deployment.md` end to end on staging.
10. Record the release SHA, image digests and the full local gate log for it; one green Playwright run on staging.
11. Pilot mitigations recorded in `10`: no hall *display* mode, no marketing campaigns, no platform tax invoices,
    a Saudi (SAR) clinic only, `SMTP_HOST` set.
12. Manual UAT of `05` §6 in Arabic and English for the pilot roles.
13. Clinician sign-off of the catalogue and alert rules used in the pilot (C-3, C-6), and the W-05 decision (C-7).

## What changed since previous audits

| Previous record | Status at HEAD |
|---|---|
| 2026-10-19 project audit (52 findings; 9 P1 fixed) | Every cited fix commit exists and is an ancestor of HEAD (92 commits checked); fixes re-located in code for AUD-01…06, 11, 12, 16–19, 21–23, A1-3, A11a-1…5, A3-1/2, AUD-13/15, A2-1, A13-01, A5-01 (partial), A10-01 — no regression found. **Still open:** AUD-10, A8-2, W-05, AUD-14 (partial), §J `clinic_app` grants. |
| AUD-07 (backups failed under FORCE RLS) | Dump role fixed in code (`clinic_bypass`), **but the backup image no longer builds at all** (since 027's `.dockerignore`) — the fix has never run end to end. |
| AUD-08 (E2E/backup CI repaired, not verified) | Still not run: CI disabled since 2026-10-18; last recorded E2E 2026-10-20. |
| 2026-10 security review | F1/F3 fixed; its "no user-supplied URL is fetched" statement is stale since 027 (SSRF guard exists and is sound). |
| Final walk 2026-10-23 | F-004 (cohort export) and F-005 (microbiology UI) still open; 13 small UI findings open. |
| New since 034–041 | Admin can self-grant `domains:write` (034) → mail-link domain chain; support deny list not extended (034/035); invited-membership interference (035); derm tables missed by import undo (038); payment-first skipped for non-today check-in (039 + W-05); hall-TV session (041); body-parser advisory; two subscription double-charge paths found by this audit. |

## What this audit does not claim

No legal, PDPL, ZATCA, VAT or clinical certification; no penetration test; no load test; no production or staging
measurement. Every "PASS" is either an executed result in `05` or a static reading labelled as such.

## Files

`01-documentation-coverage.md` · `02-architecture-and-threat-model.md` · `03-security-and-tenancy.md` ·
`04-clinical-and-financial-integrity.md` · `05-test-execution-and-coverage.md` ·
`06-infrastructure-observability-and-recovery.md` · `07-release-and-rollback.md` · `08-findings-register.md` ·
`09-remediation-roadmap.md` · `10-owner-signoffs.md` · `11-traceability-matrix.md` ·
`12-ios-android-mobile-readiness.md` · `13-cross-platform-api-compatibility.md` · `14-two-track-release-runbook.md` ·
`evidence/` (subagent working papers + `verification-ledger.md`) · `evidence/runs/` (command logs).
