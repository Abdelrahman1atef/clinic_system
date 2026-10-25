# 05 — Test execution and coverage

**Commit:** `75bdd1080d12f9cae98779e3283e79a8128e84c9` (working tree: only untracked `clinic_system.rar`, this audit's
prompt and this folder; no tracked file changed). **Date:** 2026-10-25.

## 1. Environment actually used

| Item | Value |
|---|---|
| OS | Windows 11 Home 10.0.26300, 15.35 GB RAM (0.5–1.3 GB free during the run — Android Studio and other apps open) |
| Node / npm | v24.12.0 / 11.8.0 (engines `>=24 <25` in every workspace — compatible) |
| Docker | 29.1.3 (Docker Desktop started for this audit; the development containers `clinic_postgres`/`clinic_redis` were **not** started) |
| Database for tests | **disposable** container `clinic_audit_pg` (`postgres:15-alpine`, PostgreSQL 15.19, host port 5434, no volume), database `clinic_system_audit_test`; cluster-wide roles `clinic_app`/`clinic_bypass` exist only in that container — the development cluster's role passwords (which differ from each other) were never touched |
| Redis for tests | disposable container `clinic_audit_redis` (`redis:7-alpine`, 7.4.11), index 7 |
| Upload folder | a scratch directory (emptied by the global setup) |
| Tool versions | Jest 30.5.2, Vitest 3.2.7, Prisma 5.22.0, Express 5.2.1 |
| Runner | `server`: one Jest process per small folder (≤ 7 files) and **one per file** elsewhere, `node --max-old-space-size=3072 node_modules/jest/bin/jest.js --maxWorkers=1 --forceExit --json` (AGENTS.md §3; machine low on memory). Web: Vitest `--maxWorkers=1`, client in 4 shards |
| Not used | development database, production, real WhatsApp/SMS/e-mail, real payment gateway, ZATCA, GitHub CI |

A previous partial attempt by another agent (Codex, 09:11–09:13Z) left `S01…S10.log`, `commands.jsonl`,
`documentation-inventory.json` and `untracked-documentation.txt` in this folder (static checks only). This audit re-ran
every one of those checks itself; the earlier files are kept untouched as historical evidence.

## 2. Executable checks discovered

| Source | Checks |
|---|---|
| `server/package.json` | `typecheck` (src + tests), `lint` (oxlint), `test` (Jest; **never run in one process** per AGENTS.md), `build`, `prisma:*`, `db:roles`, `seed*` |
| `client/`, `admin/`, `landing/`, `packages/ui` | `typecheck`, `lint`, `test` (Vitest), `build` / `build:check` (bundle budget; admin also `check-no-dev-login`; landing `check-claims` + `check-budget`) |
| `server/scripts` | `check-migration-safety.mjs`, `perf-data.ts`, `perf-timing.ts` |
| `server/src/cli` | `rls-check`, `identity-check`, `verify-restore`, `log-drill`, ticks |
| `e2e/` | Playwright: `critical-path`, `arabic`, `console`, `support-session`, `entitlements` (+ `screens/` capture, excluded) |
| `.github/workflows/ci.yml` | lint-types, build, migrations (deploy + drift + safety), `npm audit`, server ×3 / client ×4 shards, ui, admin, e2e, backup-restore, publish — **workflow disabled on GitHub** |

## 3. Results — web workspaces (all executed)

| ID | Workspace | Command | Exit | Result | Seconds |
|---|---|---|---|---|---|
| W01 | packages/ui | `npm run typecheck` | 0 | PASS | 18 |
| W02 | packages/ui | `npm run lint` | 0 | PASS (0 warnings) | 2 |
| W03 | packages/ui | `npx vitest run` | 0 | **31 files, 219 tests passed** | 67 |
| W04 | client | `npm run typecheck` | 0 | PASS | 50 |
| W05 | client | `npm run lint` | 0 | PASS (~99 warnings, mostly `react(set-state-in-effect)`) | 2 |
| W06–W09 | client | `npx vitest run --maxWorkers=1 --shard=k/4` | 0 ×4 | **298 files; 2,888 tests passed, 1 skipped** (650+1 / 765 / 879 / 594) | 2,288 |
| W10 | client | `npm run build:check` | 0 | bundle **252.5 KB / 267 KB** | 12 |
| W11 | admin | `npm run typecheck` | 0 | PASS | 18 |
| W12 | admin | `npm run lint` | 0 | PASS (~46 warnings) | 2 |
| W13 | admin | `npx vitest run --maxWorkers=1` | 0 | **30 files, 253 tests passed** | 156 |
| W14 | admin | `npm run build:check` | 0 | bundle **195.9 KB / 200 KB**; no dev sign-in in the build | 2 |
| W15 | landing | `npm run typecheck` | 0 | PASS | 6 |
| W16 | landing | `npm run lint` | 0 | PASS (0 warnings) | 1 |
| W17 | landing | `npm test -- --maxWorkers=1` | 0 | **13 files, 91 tests passed** | 30 |
| W18 | landing | `npm run build` | 0 | 43 pages; `check-claims` clean; home JS **84.4 KB / 90 KB**; registry from the **built-in fallback** (no API running) | 26 |

The 1 skipped client test is in shard 1 (declared `skip` in the source). jsdom printed `HTMLCanvasElement.getContext`
"not implemented" notices (charts) — not failures.

## 4. Results — server

### 4.1 Static and migration checks (executed)

| ID | Command | Exit | Result |
|---|---|---|---|
| S-tc | `npm run typecheck` (src + tests) | 0 | PASS (src + tests) |
| S-lint | `npm run lint` | 0 | PASS (2 warnings) |
| M01 | `node scripts/check-migration-safety.mjs` (default base `origin/master`) | 0 | "no new migrations" — **the check is a no-op on `master`** |
| M02 | same, `--base 6fa01c3` (since the rule was introduced in 026) | 1 | **FAIL**: `20261012100100_platform_core` `SET NOT NULL` (organizations.slug) without `-- rollback-safe:`; 23 others OK |
| M03 | same, `--base <root>` (all history) | 1 | 9 unannotated: 8 from before the rule existed (expected) + `20261012100100_platform_core` (as M02) |
| M-fwd | `prisma migrate deploy` on an empty database (global setup) | 0 | **all 57 migrations applied** |
| M04 | `prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --shadow-database-url <disposable> --exit-code` | 0 | **No difference detected** (no schema drift) |
| M05 | `npx tsx src/cli/rls-check.ts` as `clinic_app` on the migrated test DB | 0 | **PASS** — 84 tables forced, 23 exempt; `clinic_app` not superuser/BYPASSRLS; `clinic_bypass` BYPASSRLS; all 107 tables owned by `postgres` |
| M06 | `has_table_privilege('clinic_app', …, 'SELECT')` on 7 sensitive platform tables | — | **6/7 true** (only `identities` revoked) → SEC-07 confirmed |
| B01 | `docker build --target build -f deploy/backup/Dockerfile .` | 1 | **FAIL**: `"/server/package.json": not found` → BKP-01 |
| A | `npm audit --json` (root, server, e2e; all / `--omit=dev`) | — | production: server **2 high** (body-parser — reachable; multer — not reachable), **23 moderate** (nodemailer, @sentry/node/OpenTelemetry chain); root and e2e production **0**. Dev only: root 2 critical (vitest/tinypool), server 1 critical (handlebars) |

### 4.2 Jest suite (executed against the disposable database)

| Folder | Jest processes | Suites passed / total (main run) | Tests passed (main run) | Failed (main run) | Skipped/todo | Seconds | Final status |
|---|---|---|---|---|---|---|---|
| `announcements` | 1 | 1 / 1 | 15 | 0 | 0 | 67 | PASS |
| `appointments` | 12 | 12 / 12 | 86 | 0 | 0 | 270 | PASS |
| `architecture` | 23 | 23 / 23 | 486 | 0 | 0 | 251 | PASS |
| `audit` | 1 | 5 / 5 | 51 | 0 | 0 | 35 | PASS |
| `auth` | 11 | 11 / 11 | 56 | 0 | 0 | 266 | PASS |
| `billing` | 26 | 26 / 26 | 354 | 0 | 0 | 687 | PASS |
| `billing-webhook` | 1 | 3 / 3 | 15 | 0 | 0 | 32 | PASS |
| `channels` | 1 | 6 / 6 | 47 | 0 | 0 | 58 | PASS |
| `cli` | 9 | 9 / 9 | 72 | 0 | 0 | 346 | PASS |
| `clinical-catalog` | 1 | 6 / 6 | 52 | 0 | 0 | 52 | PASS |
| `communication` | 21 | 21 / 21 | 339 | 0 | 0 | 460 | PASS |
| `config` | 1 | 7 / 7 | 70 | 0 | 0 | 20 | PASS |
| `cycle` | 1 | 6 / 6 | 44 | 0 | 0 | 74 | PASS |
| `data-requests` | 1 | 1 / 1 | 12 | 0 | 0 | 37 | PASS |
| `dental` | 10 | 9 / 10 | 70 | 9 | 0 | 659 | PASS on isolated re-run |
| `dental-depth` | 1 | 4 / 5 | 176 | 11 | 0 | 135 | PASS on isolated re-run |
| `derm` | 1 | 4 / 4 | 40 | 0 | 0 | 73 | PASS |
| `dev` | 1 | 5 / 5 | 37 | 0 | 0 | 45 | PASS |
| `documents` | 12 | 12 / 12 | 117 | 0 | 0 | 309 | PASS |
| `domains` | 1 | 3 / 3 | 28 | 0 | 0 | 38 | PASS |
| `einvoicing` | 1 | 2 / 2 | 9 | 0 | 0 | 42 | PASS |
| `encounters` | 10 | 10 / 10 | 81 | 0 | 0 | 355 | PASS |
| `entitlements` | 1 | 3 / 3 | 26 | 0 | 0 | 37 | PASS |
| `exchange` | 1 | 5 / 5 | 53 | 0 | 0 | 41 | PASS |
| `feature-flags` | 1 | 2 / 2 | 26 | 0 | 0 | 37 | PASS |
| `follow-ups` | 1 | 2 / 2 | 26 | 0 | 0 | 34 | PASS |
| `hub` | 1 | 5 / 5 | 56 | 0 | 0 | 54 | PASS |
| `identity` | 1 | 1 / 1 | 19 | 0 | 0 | 29 | PASS |
| `intake` | 1 | 4 / 4 | 103 | 0 | 0 | 52 | PASS |
| `invitations` | 1 | 2 / 2 | 10 | 0 | 0 | 36 | PASS |
| `isolation` | 1 | 2 / 2 | 32 | 0 | 0 | 36 | PASS |
| `leads` | 1 | 3 / 3 | 49 | 0 | 0 | 59 | PASS |
| `lifecycle` | 1 | 1 / 1 | 6 | 0 | 0 | 30 | PASS |
| `limits` | 1 | 3 / 5 | 36 | 6 | 0 | 138 | PASS on isolated re-run |
| `locales` | 1 | 1 / 1 | 5 | 0 | 0 | 40 | PASS |
| `mfa` | 1 | 2 / 2 | 17 | 0 | 0 | 79 | PASS |
| `middleware` | 1 | 2 / 2 | 9 | 0 | 0 | 25 | PASS |
| `migrations` | 15 | 15 / 15 | 64 | 0 | 0 | 354 | PASS |
| `modules` | 11 | 11 / 11 | 115 | 0 | 0 | 287 | PASS |
| `observability` | 23 | 23 / 23 | 149 | 0 | 0 | 524 | PASS |
| `onboarding` | 1 | 1 / 1 | 7 | 0 | 0 | 38 | PASS |
| `organizations` | 1 | 3 / 3 | 9 | 0 | 0 | 51 | PASS |
| `passkeys` | 1 | 1 / 1 | 13 | 0 | 0 | 50 | PASS |
| `patient-imports` | 10 | 10 / 10 | 66 | 0 | 0 | 333 | PASS |
| `patients` | 1 | 6 / 6 | 78 | 0 | 0 | 55 | PASS |
| `perio` | 1 | 14 / 14 | 179 | 0 | 0 | 131 | PASS |
| `perio-depth` | 8 | 8 / 8 | 103 | 0 | 0 | 203 | PASS |
| `plans` | 1 | 1 / 1 | 24 | 0 | 0 | 30 | PASS |
| `platform` | 19 | 19 / 19 | 755 | 0 | 0 | 1324 | PASS |
| `platform-billing` | 1 | 2 / 2 | 11 | 0 | 0 | 65 | PASS |
| `public` | 1 | 6 / 6 | 40 | 0 | 0 | 141 | PASS |
| `rbac` | 1 | 5 / 5 | 1650 | 0 | 0 | 180 | PASS |
| `registry` | 1 | 2 / 2 | 23 | 0 | 0 | 64 | PASS |
| `reports` | 18 | 18 / 18 | 271 | 0 | 0 | 690 | PASS |
| `research` | 1 | 2 / 2 | 25 | 0 | 0 | 34 | PASS |
| `rls` | 1 | 1 / 1 | 10 | 0 | 0 | 20 | PASS |
| `security` | 1 | 6 / 6 | 21 | 0 | 0 | 59 | PASS |
| `segmentation` | 20 | 19 / 20 | 298 | 0 | 3 | 700 | PASS |
| `setup` | 1 | 1 / 1 | 3 | 0 | 0 | 22 | PASS |
| `shared` | 13 | 13 / 13 | 130 | 0 | 0 | 191 | PASS |
| `signup` | 1 | 2 / 2 | 19 | 0 | 0 | 41 | PASS |
| `storage` | 1 | 2 / 3 | 15 | 0 | 7 | 16 | PASS |
| `subscriptions` | 1 | 5 / 5 | 45 | 0 | 0 | 72 | PASS |
| `support-sessions` | 1 | 3 / 3 | 77 | 0 | 0 | 92 | PASS |
| `tenancy` | 1 | 3 / 3 | 61 | 0 | 0 | 78 | PASS |
| `tenant-deletion` | 1 | 1 / 1 | 17 | 0 | 0 | 56 | PASS |
| `tenant-export` | 1 | 1 / 1 | 13 | 0 | 0 | 56 | PASS |
| `tenant-status` | 1 | 5 / 5 | 279 | 0 | 0 | 114 | PASS |
| `text-suggestions` | 1 | 4 / 4 | 22 | 0 | 0 | 72 | PASS |
| `treatment-plans` | 9 | 9 / 9 | 117 | 0 | 0 | 331 | PASS |
| `trials` | 1 | 1 / 1 | 29 | 0 | 0 | 40 | PASS |
| `usage` | 1 | 1 / 1 | 11 | 0 | 0 | 71 | PASS |
| `users` | 1 | 3 / 3 | 23 | 0 | 0 | 55 | PASS |
| `waiting-room` | 1 | 4 / 4 | 19 | 0 | 0 | 70 | PASS |
| `webhooks` | 1 | 2 / 2 | 17 | 0 | 0 | 106 | PASS |
| `workspace` | 8 | 8 / 8 | 166 | 0 | 0 | 297 | PASS |
| **Total (76 folders)** | **344** | **465 / 471** | **7704** | **26** | **10** | **12151** | **PASS** |

#### Failures in the main run and their isolated re-runs

| Unit | Main-run failure | Re-run alone (`--testTimeout=60000`, one file per process) |
|---|---|---|
| `dental/conditions-bulk.test.ts` | 9 tests: "Exceeded timeout of 20000 ms for a hook" (machine at ~0.5 GB free RAM) | `dental/conditions-bulk.test.ts` PASS (9 passed) |
| `dental-depth` | 11 tests: "Exceeded timeout of 20000 ms for a hook" (machine at ~0.5 GB free RAM) | `dental-depth/condition-detail.test.ts` PASS (16 passed); `dental-depth/finding-rules.test.ts` PASS (59 passed); `dental-depth/implant-mobility-ortho.test.ts` PASS (16 passed); `dental-depth/rules.test.ts` PASS (80 passed); `dental-depth/work.test.ts` PASS (16 passed) |
| `limits` | 6 tests: "Exceeded timeout of 20000 ms for a hook" (machine at ~0.5 GB free RAM) | `limits/guard.test.ts` PASS (8 passed); `limits/messages.test.ts` PASS (11 passed); `limits/overrides.test.ts` PASS (17 passed); `limits/plan-usage.test.ts` PASS (4 passed); `limits/storage.test.ts` PASS (2 passed) |

Totals: main run **7704 passed / 26 failed / 10 skipped** in 471 suites over 344 Jest processes; the 3 failed unit(s) re-run alone: 3 green (238 tests), 0 still failing.

### 4.3 Local backup → restore → verify rehearsal

See `06` §4.4.

## 5. Not run (with reason and safe reproduction)

| Check | Status | Why | How the owner runs it safely |
|---|---|---|---|
| Playwright E2E (`e2e/`) | **NOT RUN** | builds and boots the full production-like stack (api/web images, Caddy, MinIO) — not feasible on this machine's free memory; `global-setup.ts` also rewrites `deploy/.env` (OPS-07) | on a staging VM or a machine with ≥ 8 GB free: `cd e2e; npx playwright test` (never on a production checkout) |
| `backup-restore` CI drill | **NOT RUN** | CI disabled; local rehearsal done instead (`06` §4.4) | re-enable CI, or drill K1 |
| Production restore drill (K1), alert drill (K2), release/rollback rehearsal (K3) | **NOT RUN** | need the real remote, keys, staging VM | `06` §4.5 |
| Performance budgets (`perf-data`, `perf-timing`) | **NOT RUN** | a timing run on a loaded dev laptop would not be representative | staging VM of production size |
| 035 identity-check before/after on real data | **NOT RUN** | no copy of a real pilot database (by design) | `07` §3, as owner/bypass role |
| Real-provider tests (Meta, SMS, SMTP, gateway, ZATCA) | **NOT RUN / NOT PRESENT** | no live drivers for gateway/ZATCA; no credentials; forbidden by the audit rules | `10` §2 |
| Browser UAT matrix | **NOT RUN** | no running stack; see §6 | §6 |
| Coverage percentages | **NOT MEASURED** | no coverage step is configured in any workspace's gate | add `--coverage` to the gate if wanted |

## 6. UAT required before the pilot (manual, Arabic + English, light + dark, keyboard, 390 px and 1366 px)

From `evidence/D-stories.md` §3 (26 role × journey rows) — the E2E suite covers only the 23-step happy path and does
**not** exercise payment-before-waiting-room, Check in and pay, walk-in, the 041 table / Call patient / hall screen, the
Assistant role, dermatology, multi-clinic switching, MFA, sign-up or the public site.

| Role | Journeys to walk | Automated E2E today |
|---|---|---|
| Receptionist | register + duplicate warning, book, check in (today and **not** another day — W-05), Check in and pay, walk-in, awaiting payment → admit unpaid, waiting-room table, Call patient, hall screen (no names/file numbers), invoices + payments + receipts | partial (booking, check-in) |
| Doctor | patient hub alerts (incl. imported medical notes after CLN-01), guided visit, findings, chart in **FDI and Palmer** (CLN-02), procedures, plan, perio, completion, follow-up | partial |
| Assistant | intake, findings (symptoms/signs), in-progress visits only | none |
| Accountant | invoices, credit notes, insurer receivables, cash summary, reports (money only) | none |
| Clinic Owner / Admin | users + roles (Owner-only grants), billing settings, discounts, communication settings, consent, data requests, clinic data export/deletion, address/domains, subscription page | partial (audit log) |
| Multi-clinic employee | chooser, switch clinic, separate data per clinic | none |
| Platform support / finance / owner | console sign-in from allowed address, tenant view, support session request → Owner approval → read-only, subscriptions/invoices/revenue, restore-drill record | console.spec, support-session.spec (not run at HEAD) |
| Public visitor | landing (AR at `/`, EN at `/en/`), specialty journey, demo request, sign-up + verification | none |
| Critical failures | API restart mid-form (ConnectionBanner), Redis down (503), session expiry, 429 | none |

## 7. Regressions against the 2026-10-19 audit

No regression of the fixed access-control, double-charge, booking-race or audit-completeness defects was found
statically (`03` §5, `04` §2, §5); the executed suites listed in §4.2 include their regression tests
(`users/owner-rail`, `security/route-case`, `auth/attempt-burst`, `subscriptions/*`, `appointments/move-race`,
`hub/continuity`). New gaps since then: SEC-02 (034 grants), C2-08 (034/035 deny list), A3-1 for derm tables (038),
TEN-01 (041).
