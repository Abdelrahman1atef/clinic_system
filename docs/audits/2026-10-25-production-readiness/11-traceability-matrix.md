# 11 — Traceability matrix (requirement ↔ code ↔ tests ↔ operational control)

**Commit:** `75bdd10` · **Spec:** `docs/mvp-specification-v1.md` v1.40 (2026-10-24; its header still reads
"Date: 2026-09-19 · Status: Draft"). Full row-level tables: `evidence/T1-spec-1-17.md` (§1–§17, 254 rows) and
`evidence/T2-spec-18-end.md` (§18–end + §3 amendments, 232 rows + §20/§22/App. B tables).

"TRACED" = code and a test asserting the rule exist. Whether that test **passed at HEAD** is the "Run" column, taken from
this audit's executed server suite (`05`); "—" = no automated test.

## 1. Totals

| Part | Rows | TRACED | IMPLEMENTED-DIFFERENTLY | NOT IMPLEMENTED | CODE-ONLY | NOT VERIFIABLE |
|---|---|---|---|---|---|---|
| §1–§17 (T1) | 254 | 236 | 8 | 5 (2 declared future) | 2 | 3 |
| §18–end + amendments (T2) | 232 | 202 | 14 (+2 outside the tables) | 2 | 3 | 3 (+ O8 drill, 9 acceptance items) |
| §20 clinic permission matrix | 63 rows / 378 cells | **378/378 match** `config/permissions.ts:47-148` | — | — | — | — |
| §20 platform matrix | 30 rows | 29 match; "edit profile" key has no route | — | 1 | — | — |

Rows missing from §20 but present in code: `tenant_data`, `data_requests`, `domains` (`permissions.ts:141-146`).

## 2. Safety-critical requirements (selected)

| Req | Requirement | Code | Automated test | E2E | Operational control | Status | Run |
|---|---|---|---|---|---|---|---|
| §25 RLS P55–P59 | Every clinic table forced RLS; tenant from the signed token; no context → nothing | `prisma/migrations/20261014100200_row_level_security`, `config/db.ts:42-78` | `rls/contract.test.ts`, `architecture/rls.test.ts`, `config/db-rls.test.ts` | — | `cli/rls-check.ts` after deploy (manual) | TRACED (writes without context untested) | PASS (84) |
| §25 P58 | Bypass client allow-listed, each use recorded | `config/db-bypass.ts` | `architecture/bypass-usage.test.ts` | — | — | IMPLEMENTED-DIFFERENTLY (direct imports only) | PASS (2) |
| §20 | Role × resource × action | `config/permissions.ts`, `middleware/role.middleware.ts` | `rbac/matrix.test.ts`, `architecture/auth-matrix.test.ts` | step 23 | — | TRACED | PASS (1650) |
| §6 r26 | Owner-only grants; Admin cannot take over Owner | `user.service.ts:39-49,248,330`, `permissions.ts:199` | `users/owner-rail.test.ts` | — | — | TRACED; `domains`/`organization` write not Owner-only (SEC-02) | PASS (23) |
| §6 r14–19 | Session cookie, same-site, rotation grace, reuse, revocation | `modules/auth/*`, `middleware/security.middleware.ts` | `auth/*` | sign-in | — | TRACED; reset/factor routes not JSON-only (SEC-03) | PASS (56) |
| §25 P1–P10 | Platform realm, TOTP/passkey, step-up, allowed addresses, idle timeout | `modules/platform-auth`, `platform.router.ts`, Caddyfile | `platform/*` | console.spec | allowed-address list (owner) | TRACED | PASS (755) |
| §25 P47 | Support sessions read-only, Owner approval | `modules/support-access`, `config/support-session.ts` | `support-sessions/*` | support-session.spec | — | TRACED; deny list behind 034/035 (SEC-12) | PASS (77) |
| §7 r3 | Duplicate detection (canonical phone) | `shared/phone.ts`, patient service | `patients/*` | — | — | TRACED; no national-ID warning at registration (CLN-09) | PASS (78) |
| §7 r15–19 | Patient import, preview, apply, undo | `modules/patient-import` | `patient-imports/*` | — | — | TRACED; medical notes invisible (CLN-01), undo misses derm (P3) | PASS (66) |
| §8 table | Appointment transitions, compare-and-set | `appointment.constants.ts:17-26`, `appointment.repository.ts:191-198` | `appointments/transitions.test.ts`, `transition-race.test.ts` | steps 8, 9, 16b | — | TRACED; §18 summary row contradicts §8 | PASS (86) |
| §8 r22 (039) | Payment before the waiting room | `shared/checkin-payment.ts`, `invoice.service.ts:485-486` | `billing/checkin-payment.test.ts` | — | — | TRACED; skipped for non-today (CLN-03) | PASS (354) |
| §8 r24–27 (041) | Daily ticket, call, hall screen without patient data | `appointment.calls.ts`, trigger `appointments_ticket_fill` | `waiting-room/*` | — | — | TRACED; hall session least privilege missing (TEN-01) | PASS (19) |
| §9 r7 / §21 Enc-2 | Completed visit reopened only by Admin, audited | `encounter.service.ts:412-423` | `encounters/workflow.test.ts:116-133` | — | — | IMPLEMENTED-DIFFERENTLY (any full scope; appointment reopened — CLN-12) | PASS (81) |
| AGENTS §5 | Lifecycle writes conditional on the read status | `encounter.repository.ts:157-158` | none | — | — | NOT IMPLEMENTED (CLN-04) | — |
| §10 | Tooth numbering Universal/FDI/Palmer, deciduous | `shared/teeth.ts`, `client/src/components/dental/teeth.ts` | `dental/*`, client dental tests | — | — | TRACED for the chart; raw numbers elsewhere (CLN-02) | PASS (246 + 196 on isolated re-run) |
| §10 P19–P20 | Perio assessment is a suggestion confirmed by the clinician | `shared/perio-assessment.ts`, `perio.service.ts:828-867` | `perio-depth/assessment-*.test.ts` + fixture | — | — | TRACED; A5-01 partial (CLN-05) | PASS (282) |
| §27 DM5–DM7 | Derm flag, photo consent, biopsy loop | `modules/derm` | `derm/*` | — | — | TRACED; clinician questions (CLN-10) | PASS (40) |
| §12 r16 | Invoice numbering gap-free per year | invoice service (row lock) | `billing/*` | — | — | TRACED | PASS (354) |
| §12 r30 (037) | Discounts need the grant and respect the cap | `invoice.service.ts:984-996` | `billing/*`, `migrations/discount-permission.test.ts` | — | — | TRACED for the discount field; line price edits bypass (FIN-06) | PASS (354) |
| §12 r34 | Clinic currency locked after the first issued invoice/payment | billing-settings service | `billing/*` | — | — | TRACED; 3-decimal currencies unsupported (FIN-04) | PASS (354) |
| §25 B5 | Payment callbacks: signature first, once per event, re-read | `billing-webhook.service.ts:56-75` | `billing-webhook/*` | — | `billing.md` | TRACED | PASS (15) |
| §25 B-rules | Renewal idempotency, single charge, chained numbering | `modules/subscription`, `platform-billing.run.ts` | `subscriptions/*`, `platform-billing/*`, `einvoicing/*` | — | `billing.md` | TRACED for AUD-11/12/16/17; FIN-01/02 untested | PASS (56) |
| §25 B16 | ZATCA Phase 2 chain | `shared/einvoicing/*` | `einvoicing/*` | — | ZATCA onboarding (owner) | TRACED against the **sandbox** only (FIN-03) | PASS (9) |
| §13 r13 / §14 | Consent at sending time; STOP | `message.queue.ts:161-178`, `modules/consent`, `modules/webhook` | `communication/*`, `segmentation/*`, `webhooks/*` | — | — | TRACED; manual-number STOP lost (MSG-01) | PASS (654) |
| §17 | Every write audited; sensitive reads audited; immutable | `audit.middleware.ts`, `audit.registry.ts`, trigger | `audit/*` | step 23 | — | IMPLEMENTED-DIFFERENTLY (opt-in registry; provider schedule unaudited; async — AUDT-01) | PASS (51) |
| §25 L1–L20 | Whole-clinic export, deletion, data requests, domains | `modules/tenant-export`, `tenant-deletion`, `data-request`, `tenant-domain` | `tenant-export/*`, `tenant-deletion/*`, `data-requests/*`, `domains/*` | — | `tenant-lifecycle.md` | TRACED; L18 issuance not rate-limited (P3) | PASS (70) |
| §3 O8 | Backups + restore drill before go-live | `deploy/backup/*`, `cli/verify-restore.ts` | `architecture/backup-role.test.ts`, `cli/verify-restore.test.ts` | — | `backup-restore.md`, go-live C1–C3 | **IMPLEMENTED; image unbuildable (BKP-01); drill NOT VERIFIED (BKP-02)** | PASS (74) |
| §3 O10 | CI on every push; `master` only green | `.github/workflows/ci.yml` | — | ci `e2e` | AGENTS.md §3 local gate | IMPLEMENTED-DIFFERENTLY (CI off — REL-01) | — |
| §3 O11 | Performance budgets | `scripts/perf-*.ts` | `platform/perf.test.ts` | — | — | NOT VERIFIABLE (last measured at 026) | PASS (2) |
| §22 | MVP acceptance (23-step journey, Arabic pass) | — | — | `e2e/critical-path.spec.ts`, `arabic.spec.ts` | — | **NOT RUN at HEAD** (TST-01) | — |

## 3. Gaps by type

| Type | Items |
|---|---|
| Documented, not implemented | Swagger/OpenAPI (§2); conditional encounter writes (§9-R22); appointment audit on visit-driven moves (§17-R14); bulk reschedule (§21 Appt-5); `PATCH /platform/tenants/:id` (§25 EP1); multi-branch access and audit archival (declared future) |
| Implemented differently | CI gate (§3 O10); `mfa_required_for_all` and `audit_logs:read` grantable to custom roles (§5 r12, §17 r6); patient sub-lists (§7-R21); "Start encounter" sets status only (§8-R30); check-in date rules (§8-R31); refund representation (§12, spec self-contradiction, code follows rule 18); §18 summaries vs §8/§9/§11 tables; Admin override → any approver (§21 Appt-1); optimistic lock optional client version (§21 Appt-8, P3); reopen by any full scope (§21 Enc-2); invalid phone skipped (§21 Comm-2); SMTP outside the outbound guard (§25 P25); unsigned callback body parsed for logging (§25 B5); TLS-ask not rate-limited (§25 L18); derm lesion numbering by sequence (§27 DM4, stronger); photo unlink stricter (§27) |
| Implemented, not documented | visit reopen reopens the appointment; encounter `/cancel` and `/reopen` endpoints; plan Accepted → Completed in one step; `PUT /appointments/:id` only confirmed/scheduled; `override_conflicts`; waitlist extra transitions; `Organization.patient_number_prefix`; branch-scoped patient search; deleting a deceased patient sets inactive; `APP_ENV=staging` skips production checks; `LOGIN_MAX_FAILURES`, `LOGIN_LOCK_MINUTES`, `PASSWORD_RESET_TTL_MINUTES`, `AUDIT_QUEUE_CONCURRENCY`; `tenant_data`, `data_requests`, `domains` rows of §20 |
| Not verifiable without operations | restore drill and RPO/RTO; performance budgets; alert drill; pilot exit; 60-second log test; voice-dictation vendor data flow |
| Doc ↔ source drift | 262 items in `01-documentation-coverage.md` §4 (13 P1, 63 P2, 186 P3) |
