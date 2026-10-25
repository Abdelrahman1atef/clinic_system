# T2 — MVP spec §18 → end (+ §3 amendments): traceability evidence

Repository `D:\Programing\Projects\clinic_system`, git HEAD `75bdd10`, spec `docs/mvp-specification-v1.md` **v1.40** (6 396 lines).
Audit date 2026-10-25. Read-only, static. Nothing was built, run or tested. Paths below are repo-relative.

**Method and limits**
- The spec was read line by line from §18 (line 4103) to the end (6396), plus the three §3 amendments (lines 307–476).
  The module amendments inside §8/§12/§13/§14/§15 (lines 1627, 2972, 3127, 3340, 3574, 3797) are §1–§17 territory and
  are not traced here.
- "test file:line" is the line of the `it(`/`test(` whose title asserts the rule. Tests were **not executed**; a test
  existing is not proof that it passes. Where only a folder could be pointed to, the row says "(folder)".
- Helper subagents could not be started (concurrency limit), so every check was done directly. Rows marked
  *not sampled* were read in the spec but not traced in code.
- Status vocabulary: **TRACED** (code + asserting test), **CODE-ONLY** (code, no test found), **NOT IMPLEMENTED**,
  **IMPLEMENTED-DIFFERENTLY** (explained), **NOT VERIFIABLE** (static reading can't decide: needs a run, an operator
  action or an external system).

---

## 1. Section classification

| Section (spec lines) | Class | Notes |
|---|---|---|
| §3 *Deployment & Operations Amendment* O1–O14 (307–390) | CURRENT, partly CONTRADICTED IN PRACTICE | O10 ("every push and pull request runs…; `master` receives only commits whose checks passed") is contradicted by AGENTS.md:114 "CI is switched off — this is the only gate" and constitution.md:342-345 (1.4.2). |
| §3 *Theming Amendment* T1–T6 (392–414) | CURRENT | — |
| §3 *Text Suggestions Amendment* S1–S10 (416–476) | CURRENT | — |
| §18 Primary workflow diagram (4105–4167) | HISTORICAL | v1.0 journey. Leaves out intake, *Awaiting payment* (v1.35) and the waiting-room call (v1.40). |
| §18 State machines summary (4169–4197) | CURRENT but CONTRADICTORY + incomplete | The appointment row "Any (pre-complete) → Cancelled / No-show" (4175) contradicts §8's table (1491–1500) and the code. It has no tenant status, support session, lead, specialty, data request, export/deletion, biopsy or platform-admin machines. |
| §19 Schema strategy (4203–4210) | CURRENT | Row-level security only appears as row 4322. |
| §19 Indexing strategy (4212–4324) | CURRENT, one row STALE | `patients (patient_number) Unique` is per organisation in code. |
| §19 Migrations (4326–4346) | STALE | Lists `001_…014_*.sql`. The repo has 57 Prisma timestamped migrations (`server/prisma/migrations`). |
| §20 Permission matrix (4350–4533) | CURRENT, partly STALE | Every table cell matches the code. But 034's `tenant_data`, `data_requests`, `domains` rows are missing, and footnote (d) is used for two different things (4378 and 4406). |
| §21 Edge cases (4537–4818) | CURRENT (normative) | Some rows are not implemented or implemented differently (see §21 table). |
| §22 Critical path / module criteria (4822–4870) | CURRENT | — |
| §22 Pilot acceptance (4872–4885) | CURRENT, NOT IN FORCE | "Pass automatically on every change" needs CI, which is switched off. |
| §22 Reliability acceptance (4887–4897) | CURRENT, operator-run | Drills; not verifiable statically. |
| §23 Out of scope (4901–4929) | CURRENT, stale numbering | 4926-4929 name features 029/030/031/032. They actually shipped as 031/032/034/035. |
| §24 Phased plan (4933–5100) | HISTORICAL | Estimates, "Phase 0 (Current Phase)", "DDL / OpenAPI — Next Step". No OpenAPI file exists (`git ls-files` finds no openapi/swagger). 5099 says "features 027–033". |
| §25 part 1 (5104–5375) | CURRENT, one endpoint missing | `PATCH /platform/tenants/:id` is not implemented. P10 says "028 and 030" (stale numbering). |
| §25 part 2 (5377–5643) | CURRENT, registry STALE | The intro says subscriptions are "feature 030" (they are 032). The module registry table has no `derm.chart` or `org.custom_domains`. |
| §25 part 3 billing (5647–5776) | CURRENT, with placeholders (PROPOSED for real production) | Sandbox gateway (D7), sandbox ZATCA, placeholder prices (D4) and seller details (D12). |
| §25 part 4 lifecycle (5778–5883) | CURRENT, with placeholders | D9, D10 and D12; the data-request deadline still needs legal confirmation. |
| §26 part 1 G1–G13 (5888–5991) | CURRENT, stale numbering | G3/G4/G12 say "029" (it is 031). |
| §26 G14–G26 (5993–6062) | CURRENT | — |
| §26 G27–G34 (6064–6115) | CURRENT | Landing only. |
| §27 Dermatology (6119–6206) | CURRENT (beta); PROPOSED for general availability | "Provisional choice (owner review pending)". |
| Appendix A naming (6209–6220) | STALE | `patient.service.js`, `PatientProfile.jsx` (the code is `.ts`/`.tsx`); `DB_HOST` as the env example. |
| Appendix B env (6222–6388) | partly STALE | Lists `DB_*`/`API_VERSION` but never `DATABASE_URL`. `LOG_LEVEL` appears twice. See §6 below. |
| Closing "Next Steps" (6392–6396) | HISTORICAL | "Review and approve…, Begin Phase 1". |

---

## 2. Traceability

### 2.1 §3 amendments

| Req ID | Spec line | Requirement (short) | Code file:line | Test file:line | E2E | Ops control | Status |
|---|---|---|---|---|---|---|---|
| §3-O1 | 313 | One address behind a TLS reverse proxy; image pair per commit | deploy/Caddyfile:141,160,217; deploy/compose.yaml | architecture/caddy-platform.test.ts, caddy-domains.test.ts (files) | e2e global-setup (built images) | deployment.md §1–§6 | TRACED |
| §3-O2 | 318 | `/health/ready`: 2 s per dependency, 503 `{status:'not_ready', failing}` | shared/health.ts:13,40-44 | observability/health-ready.test.ts:24,30 | — | deployment.md | TRACED |
| §3-O3 | 322 | X-Request-Id on every response; trusted-hop reuse only | middleware/request-context.middleware.ts:6,18,21 | observability/reference.test.ts:11,16 | — | logging.md §Finding a request | TRACED |
| §3-O4 | 327 | Structured, redacted logs; event catalogue; optional log stack | shared/log/events.ts:30; shared/redact.ts; deploy/compose.observability.yaml | observability/redaction.test.ts:26; masking.test.ts; events.test.ts (files) | — | logging.md (367 lines) | TRACED |
| §3-O5 | 341 | Optional error tracking; `POST /client-errors` ≤ 20/min/user | shared/error-tracking.ts; modules/client-error | observability/client-errors.test.ts:63,69 | — | — | TRACED (the 20/min limit was not checked) |
| §3-O6 | 346 | CSP / HSTS / framing; body limit 413; production refuses weak secrets | middleware/security.middleware.ts:92-96; middleware/error.middleware.ts:72; config/env.ts:366-412 | security/*.test.ts (6 files) | — | go-live-checklist.md §A | TRACED, with one gap: production also accepts placeholder `SELLER_*` values (§7 G-3) |
| §3-O7 | 354 | Cache keys carry the `org:<id>:` prefix | shared/cache.ts | architecture/security.test.ts (cache-key tenancy), tests/isolation (folder) | — | — | TRACED |
| §3-O8 | 356 | Backups hourly (kept 48 h) and daily (kept 35 d), `age` encryption, manifest, heartbeat, restore drill | deploy/backup/{backup.sh,restore.sh,crontab} | architecture/backup-role.test.ts; ci.yml:285 `backup-restore` (master/schedule only) | — | backup-restore.md:7-20, §Drill | IMPLEMENTED; rehearsal NOT VERIFIABLE (CI off) |
| §3-O9 | 364 | Migrate first; refuse destructive SQL without `-- rollback-safe`; maintenance page | server/scripts/check-migration-safety.mjs; deploy/scripts/{deploy,rollback}.sh; deploy/maintenance | architecture/migration-safety.test.ts:27-61 | — | release-rollback.md | TRACED |
| §3-O10 | 369 | CI on every push/PR: lint, types, tests, builds, migration checks, audit, images, budget, e2e EN+AR; master only after green | .github/workflows/ci.yml:3-5,16-279 | — | ci.yml:255 `e2e` | AGENTS.md:114-137 (local gate; **no e2e, no backup-restore**) | IMPLEMENTED-DIFFERENTLY (the workflow exists but CI is switched off; the local gate replaces it without e2e) |
| §3-O11 | 374 | p95 budgets on the pilot-plus dataset | server/scripts/perf-data.ts, perf-timing.ts | platform/perf.test.ts (file) | — | — | NOT VERIFIABLE (needs a timed run) |
| §3-O12 | 380 | Demo clinic refuses `APP_ENV=production` | cli/demo-clinic.ts:23,77-79,524 | cli/production-guard.test.ts:43,49,61; cli/demo-clinic.test.ts | — | — | TRACED |
| §3-O13 | 383 | Help per role; support contact in the session | config/env.ts:201-203; client/src/pages/Help.tsx | client/src/test/layout/HelpButton.test.tsx | — | support.md §The support contact | TRACED |
| §3-O14 | 387 | Offline / restarting / 429 states; reads retried, writes not | client/src/layout/ConnectionBanner.tsx; client/src/api/client.ts | client/src/test/layout/ConnectionBanner.test.tsx | — | — | TRACED (retrying only reads was not checked line by line) |
| §3-T1/T2 | 394-400 | Dark value for every token; WCAG contrast in both themes | packages/ui/styles/themes.css | packages/ui/test/themes.test.ts, tokens.test.ts | — | — | TRACED |
| §3-T3 | 401 | Light/Dark/System per person, saved; not saved in support sessions | packages/ui/src/theme.ts; client/src/layout/ThemeSync.tsx; PUT /platform/auth/me/theme | packages/ui/test/theme.test.ts, ThemeChoiceControl.test.tsx; client/src/test/layout/UserMenu.theme.test.tsx; platform/theme.test.ts | — | — | TRACED |
| §3-T4/T5 | 406-411 | Light islands; images unchanged | client islands | client/src/test/light-islands.test.tsx (cited by CLAUDE.md; not opened) | — | — | TRACED (file-level) |
| §3-T6 | 412 | Pre-paint script first in `<head>`, no inline script | packages/ui/theme/theme-init.js | packages/ui/test/theme-init.test.ts; architecture/caddy-theme.test.ts | — | — | TRACED |
| §3-S1–S5 | 437-452 | Contexts, button, dialog, folded search, insert at cursor | client/src/components/text-suggestions/* | tests/text-suggestions (4 files, 22 tests); client tests | — | — | TRACED (folder) |
| §3-S6 | 453 | A personal row is private (not found for anyone else, Owners included); at most 200 per user | modules/text-suggestion/text-suggestion.constants.ts:17; text-suggestion.service.ts:69 | text-suggestions/crud.test.ts:87 | — | — | TRACED (the 200 cap is check-then-insert, not atomic) |
| §3-S7/S10 | 457,466 | Clinic-wide rows need Write; Read for every role; essential module | config/permissions.ts:96-97; config/modules.ts:34 | rbac/matrix.test.ts (catalogue replay) | — | — | TRACED |
| §3-S8 | 460 | Starter set insert-only by `seed_key` on every creation path and at start | migration `text_suggestions`: unique (organization_id, seed_key) | text-suggestions tests (folder) | — | — | TRACED (folder) |
| §3-S9 | 464 | Audited, soft delete, exported and deleted with the clinic | shared/tenant-tables.ts:50 | architecture/tenant-tables.test.ts:32,42 | — | — | TRACED |

### 2.2 §18 State machines

| Req ID | Spec line | Machine | Code file:line | Test file:line | E2E | Status |
|---|---|---|---|---|---|---|
| §18-R1 | 4173-4177 | Appointment | modules/appointment/appointment.constants.ts:17-26 (matches the §8 table, spec 1491-1500); appointment.repository.ts:191-198 (compare-and-set) | appointments/transitions.test.ts:105; appointments/transition-race.test.ts | critical-path steps 8, 9, 16b | IMPLEMENTED-DIFFERENTLY from the §18 summary: Checked-in → Cancelled and In-progress → Cancelled/No-show are refused. Cancelled/No-show → Scheduled (re-book) exists but §18 omits it. |
| §18-R2 | 4178 | Encounter | encounter.constants.ts:18-22; encounter.service.ts:413-418 | encounters/workflow.test.ts:116 | steps 9, 16b | IMPLEMENTED-DIFFERENTLY: there is a Completed → In-progress reopen edge (full scope), and a completed visit can't be cancelled directly. |
| §18-R3 | 4179 | Perio exam | perio/perio.constants.ts:8-17 | perio/lifecycle.test.ts:114 (folder) | — | TRACED |
| §18-R4 | 4182-4184 | Treatment plan | treatment-plan.constants.ts:26-39 (manual edges) + `derivePlanStatus` | treatment-plans/state-machine.test.ts:14,22 | steps 13-14 | IMPLEMENTED-DIFFERENTLY (minor): Completed is terminal for manual moves, so "Any → Cancelled" does not hold for Completed. |
| §18-R5 | 4185-4186 | Planned procedure | treatment-plan.constants.ts:95-115 | treatment-plans/items.test.ts (file) | — | TRACED |
| §18-R6 | 4187-4189 | Invoice | invoice/invoice.constants.ts:9-16; shared/billing-math.ts `statusOf` | billing/invoice-state-machine.test.ts:38,47 | steps 18-19 | TRACED |
| §18-R7 | 4190-4191 | Message | shared/message-status.ts:11-21 | communication/webhook.test.ts:129 | — | TRACED |
| §18-R8 | 4192-4193 | Campaign / recipient | shared/campaign-status.ts:16-42 | segmentation/campaign-status.test.ts:21,28,41,48 | — | TRACED |
| §18-R9 | 4194 | Waitlist | waitlist/waitlist.constants.ts:8-13 | appointments/waitlist-booking.test.ts (file) | — | IMPLEMENTED-DIFFERENTLY: adds Contacted → Waiting and Expired → Waiting, which the spec does not have. |
| §18-R10 | 4195 | Subscription | subscription/subscription.state.ts:52-63,78-172 | subscriptions/state.test.ts:32,43,57,67,78,86 | — | TRACED |
| §18-R11 | 4196 | Platform invoice | subscription/subscription.invoices.ts | subscriptions/invoices.test.ts:68; races.test.ts:137 | — | TRACED |
| §18-R12 | 4197 | Patient import | patient-import/patient-import.service.ts:45-46 | patient-imports/state-machine.test.ts:69,75 | — | TRACED |
| §18-R13 | — | Machines missing from §18 | shared/support-session-status.ts:13-19; data-request/data-request.service.ts:23-28; shared/lead-status.ts:19; P10 tenant status; DM7 biopsy; G2 specialty; PlatformAdmin (5133) | various | — | DOC GAP (the code exists and the spec defines these elsewhere, but not in the §18 summary) |

### 2.3 §19 Database

| Req ID | Spec line | Requirement | Evidence | Status |
|---|---|---|---|---|
| §19-R1 | 4205-4210 | UUID keys, soft delete, org/branch scoping, timestamps | schema.prisma; architecture/naming.test.ts | TRACED (sampled) |
| §19-R2 | 4214-4324 | Index table (22 rows sampled, see §4) | schema.prisma `@@index`/`@@unique`; hand-written SQL in migrations | TRACED, one row different (patient_number per organisation) |
| §19-R3 | 4326-4346 | Versioned migration files `001_…014_` | server/prisma/migrations (57 folders, `0_init` … `20261023150000`) | STALE (the mechanism is current; the listing is not) |

### 2.4 §20 Permission matrix (details in §3 of this file)

| Req ID | Spec line | Requirement | Code file:line | Test file:line | Status |
|---|---|---|---|---|---|
| §20-R1 | 4354-4418 | 63 rows × 6 roles transcribed exactly | config/permissions.ts:47-148 | rbac/matrix.test.ts:788 (spot check per column) | TRACED (378/378 cells match) |
| §20-R2 | 4354 | Every guarded route enforces its cell | rbac/matrix.test.ts:13-16 (replays the catalogue against the routes: ✅ never 403, ❌ always 403) | rbac/matrix.test.ts (896 lines) | TRACED. The 034 lifecycle routes are **not** in this replay. Their own role tests: tenant-export/export.test.ts:62, tenant-deletion/deletion.test.ts:94, data-requests/data-requests.test.ts:41, domains/address-handoff.test.ts:40, domains/custom-domains.test.ts:74 |
| §20-R3 | 4512, 4518 | Subscription / Support Access are Owner only and never grantable to others | config/permissions.ts:199-200; modules/permission/permission.service.ts:52 | rbac/matrix.test.ts:446-463,791 | TRACED |
| §20-R4 | 4515-4517 | Grants narrowed by entitlements (403 `errors.module_not_entitled`) | config/modules.ts:30-86 | tests/entitlements (3 files); derm/lesions.test.ts:138 | TRACED |
| §20-R5 | 4511 | Grants narrowed by organisation status | middleware/tenant-status.middleware.ts; shared/tenant-status.ts:15 | tenant-status/enforcement.test.ts:48,56 | TRACED |
| §20-R6 | 4521 | Support-session narrowing (P49) | config/support-session.ts:17-43 | support-sessions/read-only.test.ts:323,348 | TRACED |
| §20-R7 | 4507-4511 | Platform routes outside the clinic matrix | config/platform-permissions.ts:62-76 | platform/matrix.test.ts | TRACED |
| §20-R8 | — | 034 rows (`tenant_data`, `data_requests`, `domains`) | config/permissions.ts:141-146 | (see R2) | DOC GAP: the rows are not in §20. Admin reading domains (permissions.ts:145) appears nowhere in the spec. |
| §20-R9 | 4378 vs 4406/4425/4460 | Footnote (d) means "in-progress encounters, symptoms/signs" **and** "Discount off for the Receptionist by default" | — | — | CONTRADICTORY (documentation) |

### 2.5 §21 Edge cases (rows traced; the others are listed at the end of this table)

| Req ID | Spec line | Edge case | Code file:line | Test file:line | Status |
|---|---|---|---|---|---|
| §21-Pat-1 | 4543 | Duplicate warning (phone + name), override allowed | patient module | patients/timeline-duplicates.test.ts:47 | TRACED |
| §21-Pat-4 | 4546 | Deletion is soft only | patient service (soft delete, DELETE route rbac/matrix.test.ts:162) | none found by title | CODE-ONLY (soft delete not traced line by line) |
| §21-Pat-5 | 4547 | Emergency contact mandatory for a minor | patient/patient.service.ts:131-142 | patients/timeline-duplicates.test.ts:72 | TRACED |
| §21-Appt-1 | 4553 | Double booking blocked; Admin can override | appointment.service.ts:207-209,218,271-272,637-639 | appointments/slots-booking.test.ts (override_conflicts) | IMPLEMENTED-DIFFERENTLY: the override is allowed to `isApprover` (approver roles), not only Admin |
| §21-Appt-2/3 | 4554-4555 | Holiday / outside hours blocked | appointment.service.ts:191-197 | appointments/calendar-availability.test.ts:74; appointments/reschedule.test.ts:56 | TRACED |
| §21-Appt-4 | 4556 | 3+ no-shows flag the patient | appointment.constants.ts:55; appointment.repository.ts:197 | appointments/transitions.test.ts:105 | TRACED |
| §21-Appt-5 | 4557 | **Bulk reschedule when a provider calls in sick** | none (appointment.routes.ts:42 has only single `/:id/reschedule`; no "bulk"/"sick" anywhere in server/src or client/src) | none | **NOT IMPLEMENTED** |
| §21-Appt-7 | 4559 | No bookings in the past | appointment.service.ts:191-197 (`errors.booking_in_past`) | appointments/slots-booking.test.ts; cycle/rebook.test.ts | TRACED |
| §21-Appt-8 | 4560 | Optimistic locking via `updated_at` | appointment.repository.ts:166-183 (`updateMany where updated_at = readAt` → 409 `errors.stale_update`) | appointments/move-race.test.ts; transition-race.test.ts | IMPLEMENTED-DIFFERENTLY: the version is the one **the server just read**, not one the client sends, so a stale form saved by a second user still overwrites. It only protects the read-write window inside one request. |
| §21-Appt-9/10 | 4561-4562 | Awaiting payment; payment vs let-in race | shared/checkin-payment.ts; appointment.repository.ts:191-198 | appointments/admit-unpaid.test.ts; billing/checkin-payment.test.ts | TRACED |
| §21-Enc-1/3 | 4568-4570 | Walk-in; several visits a day | encounter service | encounters/create.test.ts:145; encounters/workflow.test.ts:150 | TRACED |
| §21-Enc-2 | 4569 | Only Admin may reopen a completed visit; audited | encounter.service.ts:413-418 (`scope !== 'all'` → 403) | encounters/workflow.test.ts:116 | IMPLEMENTED-DIFFERENTLY: any full-scope `encounters:update` holder may reopen (Owner, Admin, a custom role). No reason is recorded. |
| §21-Enc-4 | 4571 | Reassign the provider on an open visit | encounter.constants.ts:32 (`provider_id` editable) | encounters/workflow.test.ts:141 | TRACED |
| §21-DC-1 | 4577 | Pick on chart without `dental_chart:read` → plain dentition | client picker | client/src/test/components/dental/ToothPickerPanel.test.tsx | TRACED |
| §21-CF-1/4 | 4587,4590 | Snapshot after edit; code unique per organisation | clinical-catalog | clinical-catalog/crud.test.ts:46,99 | TRACED |
| §21-CF-2 | 4588 | Chronic condition not added twice | encounter findings | encounters/chronic.test.ts:71 (file) | TRACED (file-level) |
| §21-CF-7 | 4593 | Assistant refused diagnosis / chronic | encounter findings | encounters/assistant-findings.test.ts:103 | TRACED |
| §21-Perio-3/4/6 | 4601-4604 | Furcation, ranges, delete completed refused | perio | perio/rules.test.ts:31; perio/teeth.test.ts:79; perio/lifecycle.test.ts:114 | TRACED |
| §21-Intake-1/2/12 | 4612-4624 | Replace on second save; diastolic < systolic; 12-month cut-off | intake | intake/appointment-intake.test.ts:97,145; follow-ups/list.test.ts:123 | TRACED |
| §21-Bill-1 | 4719 | No payment above the balance | payment/payment.service.ts:61 | billing/payments.test.ts:120 | TRACED |
| §21-Bill-2 | 4720 | Refund above the paid amount blocked | payment.service.ts:148 | billing/refunds-credits.test.ts:82 | TRACED |
| §21-Bill-3 | 4721 | Zero-total invoice allowed | billing-math / no-charge | billing/invoice-from-visit.test.ts:91 | TRACED |
| §21-Bill-4 | 4722 | Discount ≤ line total | invoice/invoice.service.ts:204 | billing/refunds-credits.test.ts:249 | TRACED |
| §21-Bill-7 | 4725 | One invoice per encounter under concurrency | migration: `invoices_encounter_live_key` partial unique | billing/review-fixes.test.ts:282 | TRACED |
| §21-Bill-8/9 | 4726-4727 | Expired card → cash; no nationality → VAT | coverage | billing/coverage-split.test.ts:86,95 | TRACED |
| §21-Bill-10 | 4728 | Insurer allocation above the balance refused | insurer-payment | billing/insurer.test.ts:170 | TRACED |
| §21-Bill-11 | 4729 | Cancel with payments refused | invoice.service.ts:1205 (`invoice.has_payments`) | billing/invoice-state-machine.test.ts; invoice-from-visit.test.ts (both contain `has_payments`) | TRACED |
| §21-Bill-14/15 | 4732-4733 | No-charge visit; nothing_to_bill | invoice.service draftOnCompletion | billing/no-charge.test.ts:165 | TRACED |
| §21-Rep-2/11/12/13/16/17 | 4741-4756 | Reschedule counting; local day; ranges; scope refusals; cache down; CSV guard | report module; shared/csv.ts | reports/appointments.test.ts:139,224; dashboard.test.ts:170; filters.test.ts:73; cache.test.ts:21; csv-export.test.ts:217 | TRACED |
| §21-Comm-1 | 4763 | Opted out of WhatsApp → next channel or skip | message/message.service.ts:649-660 | communication/worker.test.ts:238 | TRACED |
| §21-Comm-2 | 4764 | Invalid phone → message failed, error logged | message.service.ts:657-660 (`SKIP.no_recipient`) | — | IMPLEMENTED-DIFFERENTLY: recorded as *skipped* (no_recipient), not *failed* |
| §21-Comm-3 | 4765 | Rate limit → exponential backoff | message.queue (4 attempts, CLAUDE.md) | communication (folder) | TRACED (folder) |
| §21-Comm-4 | 4766 | Dedup | migration `messages_dedup_key_key` partial unique | communication/worker.test.ts:238 | TRACED |
| §21-Comm-10/12 | 4772,4774 | Send window; status never goes backwards | shared/message-status.ts:11-21 | communication/appointment-triggers.test.ts:217; webhook.test.ts:129 | TRACED |
| §21-Seg-5/10/12 | 4784,4789,4791 | One marketing message a day; audience cap; STOP replies | campaign runner, webhook | segmentation/campaign-runner.test.ts:302; campaign-create.test.ts:402; stop-replies.test.ts (file) | TRACED |
| §21-Seg-6 | 4785 | One message when two schedulers race | migrations: `campaign_recipients (campaign_id, patient_id)` unique + `(message_id)` unique | segmentation/lock.test.ts (file) | TRACED (file-level) |
| §21-Pilot-1/2 | 4799-4800 | 20 s refresh grace; reuse → `session_reused`, every session revoked | auth/auth.constants.ts:40; auth.service.ts:502 | auth/rotation-grace.test.ts | TRACED |
| §21-Pilot-3 | 4801 | Deactivation ends every session | auth.middleware revoked-before | auth/revocation.test.ts | TRACED |
| §21-Pilot-5 | 4803 | Forged X-Forwarded-For ignored | shared/request-meta.ts | security/client-ip.test.ts:22 | TRACED |
| §21-Pilot-7/8 | 4805-4806 | Redis or storage down → refuse / 503 | shared/health.ts:40-44 | observability/health-ready.test.ts; platform/health.test.ts:47 | TRACED |
| §21-Pilot-9 | 4807 | Backup storage full → fail, heartbeat missed, nothing deleted | deploy/backup/backup.sh | — | NOT VERIFIABLE |
| §21-Pilot-10 | 4808 | Destructive migration refused | check-migration-safety.mjs | architecture/migration-safety.test.ts:37,43 | TRACED |
| §21-Pilot-15/16 | 4813-4814 | Concurrent imports keep numbers unique; undo keeps changed patients | patient-import | patient-imports/apply.test.ts:28; apply-stop.test.ts:33; undo.test.ts (file) | TRACED (file-level for undo) |
| §21-Pilot-19 | 4817 | Demo / seed / perf commands refuse production | shared/deployment.ts `assertNotProduction` | cli/production-guard.test.ts:49 | TRACED |

*Not sampled* (read but not traced): Pat-2/3; Appt-6; DC-2..5; CF-3/5/6; Perio-1/2/5/7/8; Intake-3..11/13/14; Hub-1..6;
Cycle-1..6; DentalDepth-1..9; PerioDepth-1..11; Exchange-1..6; Workspace-1..11; TP-1..4; Bill-5/6/12/13/16; Rep-1/3..10/14/15/18;
Comm-5..9/11; Seg-1..4/7..9/11/13/14; Pilot-4/6/11..14/17/18/20. Their test folders (hub, cycle, dental-depth, perio-depth,
exchange, workspace, treatment-plans, billing, reports, communication, segmentation, patient-imports) all exist.

### 2.6 §25 Platform — part 1 (027) and part 2 (028)

| Req ID | Spec line | Requirement (short) | Code file:line | Test file:line | E2E | Ops | Status |
|---|---|---|---|---|---|---|---|
| §25-P1 | 5183 | Own secret, audience `platform`, cookie; access 10 min / refresh 8 h / 15 min idle; realms separate | platform-auth/platform-auth.constants.ts:8,12,14-17 | platform/auth.test.ts:199,215,238; platform/realms.test.ts:51,62,72,81 | e2e/console.spec.ts | deployment.md §7b | TRACED. Outside production the secret is derived from JWT_SECRET (constants.ts:12); production requires its own (env.ts:383) |
| §25-P2 | 5188 | TOTP ±1 step; replay refused; recovery codes | shared/totp.ts:11,78 | platform/auth.test.ts:63,119,132,144 | — | — | TRACED |
| §25-P3 | 5192 | 5 failures → 15 min lock, doubling; e-mails | platform-auth.constants.ts:22-24 | platform/auth.test.ts:144,163,189 | — | — | TRACED (the lock is also capped at 24 h, constants.ts:24 — not in the spec) |
| §25-P4 | 5195 | Allowed addresses on the proxy and the API; 404 otherwise; required in production; refuse match-all ranges | shared/ip-allowlist.ts:15,38; config/env.ts:389-391; deploy/Caddyfile:164 | platform/allowed-address.test.ts:31,37,45,65 | — | incident-response.md | TRACED (`MIN_PREFIX = 2` rejects only /0 and /1; a /2 or /8 range is accepted) |
| §25-P5 | 5200 | Step-up (5 min) for destructive and security actions | platform-auth.constants.ts:18; platform-tenant.routes.ts:36,40-42,45,49; platform-admin.routes.ts:14-16; channel.routes.ts:22 | platform/auth.test.ts:267; platform/routes.fixture.ts:93,106-110 (`stepUp: true`) | — | — | TRACED ("change tenant profile" has no route — see P-endpoints) |
| §25-P6 | 5204 | Bootstrap CLI: password from a file or prompt, never argv; refused when an owner exists | cli/platform-bootstrap.ts:88,98,113 | cli/platform-bootstrap.test.ts (file) | — | deployment.md §7b | TRACED |
| §25-P7 | 5209 | Invites (60 min); the last active owner can't be demoted or deactivated | platform-auth.constants.ts:20; platform-admin/platform-admin.service.ts:47 | platform/admins.test.ts:45,58,88 | — | — | TRACED ("factor reset by another owner" not traced line by line) |
| §25-P10 | 5215 | Status machine; reason; history; a repeat changes nothing; reactivating from cancelled is owner only | platform-tenant/platform-tenant.service.ts:264-273 | platform/lifecycle.test.ts:55,70,78 | console.spec.ts | — | TRACED |
| §25-P11 | 5220 | What each status allows (suspended read-only 403 `errors.organization_read_only`; cancelled = Owners only) | shared/tenant-status.ts; middleware/tenant-status.middleware.ts | tenant-status/enforcement.test.ts:48,56,75; tenant-status/jobs.test.ts:117 | — | — | TRACED |
| §25-P12 | 5231 | Status cached ≤ 60 s; cancel revokes non-Owner sessions | shared/tenant-status.ts:15,62 | tenant-status/enforcement.test.ts:122,135,143 | — | — | TRACED |
| §25-P13/P17 | 5233,5251 | Jobs per organisation; two-organisation suite | lifecycle/billing/communication runners | tests/isolation, tests/tenancy (folders); usage/usage.test.ts:98 | — | — | TRACED (folder) |
| §25-P14 | 5235 | Cancelled clinic's slug and Owner e-mail stay reserved | domains/hosts.test.ts:103 | — | — | — | TRACED (partial) |
| §25-P15 | 5238 | All-or-nothing provisioning; taken slug / e-mail refused first | platform-tenant.service provisionTenant | platform/provision.test.ts:50,83,88; signup/verify.test.ts:103 | — | — | TRACED |
| §25-P16 | 5246 | Organisation is a required repository argument | — | architecture/tenant-scope.test.ts:79,83,90 | — | — | TRACED |
| §25-P18 | 5255 | Console screens | admin/src pages | admin tests (not opened) | console.spec.ts | — | NOT VERIFIABLE (UI not sampled) |
| §25-P19 | 5261 | No patient data in platform answers | — | platform/no-patient-data.test.ts:91,117,132 | — | — | TRACED |
| §25-P20–P23 | 5267-5281 | Embedded Signup; manual credentials; no fallback; webhook routing | modules/channel/{channel.service.ts,channel.graph.ts,channel.driver.ts:77,81} | tests/channels (6 files, 36 tests) | — | — | TRACED (folder) |
| §25-P24 | 5282 | Envelope encryption; unknown key id refused; production needs the key file | shared/secret-box.ts:44-53,64-68,97,128 | cli/rewrap-secrets.test.ts (file) | — | — | TRACED |
| §25-P25 | 5288 | Every configurable outbound address: HTTPS, no private/loopback/link-local/metadata, no redirects, timeouts, size cap | shared/http-guard.ts:8-20,118,148-172; channels/post-json.ts:18; channel.driver.ts:81 (`guard: true` for tenant SMS) | (not located) | — | — | IMPLEMENTED-DIFFERENTLY: SMTP hosts (tenant channel and verify) go to nodemailer unchecked (shared/mailer.ts:73; channel.service.ts:293-300). Also no guard test was found. |
| §25-P26 | 5294 | Daily usage row, idempotent | modules/usage | usage/usage.test.ts:68,86,98 | — | — | TRACED |
| §25-P27 | 5296 | Health page; 5xx count per minute; owner-only step-up log drill | modules/platform-health | platform/health.test.ts:38,47,52; platform/errors-counter.test.ts:18,28,37; cli/log-drill.test.ts:20 | — | logging.md §The logging drill | TRACED |
| §25-P28 | 5302 | Support tools with reason; both audit logs | modules/platform-support | platform/support.test.ts:44,53,60 | — | support.md | TRACED |
| §25-P29 | 5305 | Every platform request audited (refusals too); immutable | migration 20261012100100_platform_core:259 (BEFORE UPDATE OR DELETE trigger) | platform/audit.test.ts:62,73,81 | — | — | TRACED |
| §25-P30 | 5307 | Audit search; export owner-only with step-up | platform-audit module | platform/audit.test.ts (file); routes.fixture.ts | — | — | TRACED (file-level) |
| §25-P31 | 5442 | Every resource belongs to one module | config/modules.ts:30-86 | architecture/modules.test.ts:30,36,40 | — | — | TRACED |
| §25-P32 | 5444 | Entitlement formula; per-clinic override beats the flag; 60 s cache | modules/entitlement | tests/entitlements (3 files, 19 tests); feature-flags/flags.test.ts:83,95 | e2e/entitlements.spec.ts | — | TRACED (folder) |
| §25-P33 | 5450 | A record module keeps reads; a tool module is refused | config/modules.ts:82 (`READ_ACTIONS = ['read']`) | derm/lesions.test.ts:138; entitlements (folder) | entitlements.spec.ts | — | TRACED |
| §25-P34 | 5457 | Plans: create, edit, retire; never delete an assigned plan | modules/plan | plans/plans.test.ts:57,66,74 | — | — | TRACED |
| §25-P35/P36 | 5464-5471 | Effective limits; atomic check (lock) | limit/limit.repository.ts:97 (`pg_advisory_xact_lock`) | limits/guard.test.ts:76 | — | — | TRACED |
| §25-P37 | 5472 | Message limit; reminders on the platform channel up to 110 % | limit/limit.service.ts:282-286 | limits/messages.test.ts:106,218 | — | — | TRACED |
| §25-P38 | 5478 | Overrides with end dates; "ending soon" list | limit/limit.routes.ts:18 | tests/limits (folder) | — | — | TRACED (folder) |
| §25-P39 | 5480 | Console factor reset of a clinic user | platform-support/platform-support.routes.ts:19 (`staff:factor_reset`, step-up) | not located by title | — | — | CODE-ONLY |
| §25-P40 | 5482 | `GET /plan` for Owner and Admin | permissions.ts:147 | rbac/matrix.test.ts:444 | — | — | TRACED |
| §25-P41–P43 | 5487-5498 | Trials: extend / activate; daily run; notices | modules/trial; cli/trials-tick.ts | trials/trials.test.ts:91,98,133,140,148,163,177,188,218,226,243,254,283 | — | — | TRACED |
| §25-P44 | 5502 | Flags and per-clinic overrides, audited | modules/feature-flag | feature-flags/flags.test.ts:73,83,95 | — | — | TRACED |
| §25-P45 | 5508 | Read-only/full sessions; never as an Owner; unanswered request expires after 30 min | shared/support-session-status.ts:28; support-session.service.ts:73,177 | support-sessions/full.test.ts:88,118,151; read-only.test.ts:123,131,149,156,177,395 | e2e/support-session.spec.ts | support.md §Support sessions | TRACED |
| §25-P46 | 5513 | `support_access` setting | modules/support-access | read-only.test.ts:161,404,454 | — | — | TRACED |
| §25-P47 | 5516 | One-use 60 s hand-off code; platform address only; no refresh or cookie | support-session.service.ts:25,204 | read-only.test.ts:231,239,251,260,268,305 | — | — | TRACED |
| §25-P48 | 5521 | Session row cached ≤ 5 s; the end conditions | support-session.service.ts:26,262 | read-only.test.ts:422,431,438,447,454,462,472,485 | — | — | TRACED |
| §25-P49 | 5525 | Read-only refuses writes; deny list | config/support-session.ts:17-43; middleware/support-session.middleware.ts:24-35 | read-only.test.ts:315,323,348 | — | — | TRACED. The list has no entry for `/domains` or `/organization/address` writes; it relies on those grants being Owner-only by default. |
| §25-P50 | 5529 | Both audit logs for every session request | — | read-only.test.ts:495,513,526,536 | — | — | TRACED |
| §25-P51 | 5532 | Banner; notices; Support access page | client SupportSessionBanner | read-only.test.ts:190; client/src/test/layout/SupportSessionBanner.test.tsx | — | — | TRACED |
| §25-P52 | 5536 | Not counted towards limits or as activity | — | read-only.test.ts:545,554 | — | — | TRACED |
| §25-P53/P54 | 5541-5548 | Passkeys; `passkey_required` | platform-auth/platform-auth.passkey.ts | passkeys/passkeys.test.ts:68,77,87 | — | — | TRACED |
| §25-P55/P56 | 5552-5556 | Announcements | modules/announcement | announcements/announcements.test.ts:77,100,108 | — | — | TRACED |
| §25-P57 | 5560 | ENABLE + FORCE row-level security on every clinic table; exempt-list test | 5 migrations with FORCE RLS; architecture/rls.test.ts:10-26 (EXEMPT, EXEMPT_WITH_ORGANIZATION = leads, platform_audit_logs) | architecture/rls.test.ts:31,42,53 | — | incident-response.md §Emergency: switching row-level security off | TRACED |
| §25-P58 | 5566 | App role NOSUPERUSER NOBYPASSRLS; separate bypass and migration roles | server/prisma/roles.sql:11,13,16,18; config/env.ts:395; cli/db-roles.ts:71-74 | architecture/bypass-usage.test.ts:48,56 | — | deployment.md §4b | TRACED |
| §25-P59 | 5571 | `set_config(…, true)` per transaction; no setting = no rows | config/db.ts:19,42-47,72; shared/tenant-tx.ts:12 | rls/contract.test.ts (file) | — | — | TRACED |
| §25-P60 | 5574 | Contract tests as the app role | — | rls/contract.test.ts (10 tests) | — | — | TRACED (file-level) |
| §25-P61 | 5578 | First-time Owner password: never e-mailed, logged or in the platform audit; must change | platform-tenant | platform/first-password.test.ts:45,58,79 | — | — | TRACED |
| §25-EP1 | 5350 | `PATCH /api/v1/platform/tenants/:id` (profile, type, country, plan label — step-up) | **absent**: platform-tenant.routes.ts:24-52 has no patch route; `tenants:update` (platform-permissions.ts:15,65) is granted but no route uses it; routes.fixture.ts has no such entry | none | — | — | **NOT IMPLEMENTED** |

Every other §25 part 1/2 endpoint was checked and exists, for example limit.routes.ts:18 (`/overrides/ending`),
channel.routes.ts:22 (`/platform-default`), platform-support.routes.ts:19 (`factor-reset`), plan.routes.ts (`/modules`,
`/unretire`), lead.routes.ts (`/funnel`, `/specialty-demand`, `/due-for-anonymisation`, `/notify-requesters`),
platform-health.routes.ts (`retry-failed`, `log-drill`), platform-auth.routes.ts (`accept-invite`, `passkey/verify`).

### 2.7 §25 part 3 — subscription billing (B1–B20)

| Req ID | Spec line | Requirement (short) | Code file:line | Test file:line | Ops | Status |
|---|---|---|---|---|---|---|
| §25-B1 | 5684 | Owner only (Subscription Read/Manage) | config/permissions.ts:137-138,199 | subscriptions/checkout.test.ts:59; rbac/matrix.test.ts:453-463 | billing.md | TRACED |
| §25-B2 | 5686 | Transitions; the clinic follows; never lifts an operator suspension | subscription/subscription.state.ts:52-63,85,104,123,150,161,170 | subscriptions/state.test.ts:32,43,57,67,78; races.test.ts:287 | — | TRACED (billing never moves a cancelled clinic except back to active, and never after an operator cancellation — state.ts:47-58; stricter than B2) |
| §25-B3 | 5692 | The period starts on the confirmed payment date; month-end clamp | shared/subscription-math.ts `addPeriod` | subscriptions/state.test.ts:32 | — | TRACED (the clamp was not traced line by line) |
| §25-B4 | 5698 | Card details only on the gateway's page; the server confirms the payment | shared/payments/sandbox.ts; billing-webhook | subscriptions/checkout.test.ts:65,77; billing-webhook/sandbox-gateway.test.ts:11,60; security/card-data.test.ts:33 | — | TRACED |
| §25-B5 | 5701 | Signature checked before the payload is read; applied once per event; stale ignored; a second payment refunded | billing-webhook/billing-webhook.service.ts:56-75 | billing-webhook/webhook.test.ts:47,59,75,87; limits.test.ts:35,44 | billing.md §Callbacks | IMPLEMENTED-DIFFERENTLY (minor): on a bad signature the body is still JSON-parsed (service.ts:24-26,58) to record the claimed event type. The recording is capped by RATE_LIMIT_WEBHOOK_REFUSED. |
| §25-B6 | 5704 | A declined upgrade answers 402 and changes nothing | subscription.service | subscriptions/checkout.test.ts:171 | — | TRACED |
| §25-B7 | 5708 | Renewal at the period end | subscription.state.ts:123 | subscriptions/run.test.ts:57 | billing.md §The billing run | TRACED |
| §25-B8 | 5710 | Past due; retries on days 1, 3, 7; a hard decline stops them | config/env.ts:308-315; subscription.state.ts:143-154 | subscriptions/run.test.ts:70,110; state.test.ts:43,67 | — | TRACED |
| §25-B9 | 5713 | 14-day grace → unpaid, clinic suspended | config/env.ts:317; subscription.state.ts:161 | subscriptions/run.test.ts:70 | — | TRACED |
| §25-B10 | 5715 | Payment restores the subscription without moving the dates | subscription.state.ts:78-91 | subscriptions/run.test.ts:99; state.test.ts:57 | — | TRACED |
| §25-B11 | 5717 | Card-expiry reminders at 30 and 7 days | subscription.service `remindExpiringCard` | subscriptions/run.test.ts:45 (30 days) | — | TRACED (the 7-day reminder has no test by title) |
| §25-B12 | 5718 | Bank transfer due in 14 days → past due | config/env.ts:319 | subscriptions/run.test.ts:136; platform-billing/console.test.ts:53 | — | TRACED |
| §25-B13 | 5723 | Proration on upgrade; downgrade scheduled | shared/subscription-math.ts | subscriptions/checkout.test.ts:103; state.test.ts:86; races.test.ts:235 | — | TRACED |
| §25-B14 | 5727 | Cancel at the period end; resume | subscription.state.ts:170 | subscriptions/checkout.test.ts:121; run.test.ts:123 | — | TRACED |
| §25-B15 | 5733 | VAT 15 % half-up; seller snapshot from `SELLER_*` | config/env.ts:299-306 | subscriptions/invoices.test.ts:25 | billing.md §Configuration | TRACED. Risk: `SELLER_*` fall back to placeholder values (VAT `300000000000003`, env.ts:301), and production does not refuse them (env.ts:366-412). |
| §25-B16 | 5736 | ZATCA Phase 2 (counter + previous hash under one lock, QR tags 1–9, pending on failure) | shared/einvoicing/{tlv,chain,sandbox,provider}.ts; subscription.repository `issueInChain` | subscriptions/invoices.test.ts:32,47,57; einvoicing/sandbox.test.ts:26-64; einvoicing/lifecycle.test.ts:42,59,73; races.test.ts:110 | billing.md §E-invoicing | TRACED for the sandbox. A real ZATCA provider is NOT IMPLEMENTED (env.ts:295 accepts only `sandbox`; a documented placeholder) |
| §25-B17 | 5741 | A shared invoice is never voided; credit note instead | subscription.invoices.ts | subscriptions/invoices.test.ts:68; races.test.ts:124,137; platform-billing/console.test.ts:92,99 | — | TRACED |
| §25-B18 | 5743 | Bilingual PDF; a standard invoice downloads only once cleared (409) | subscription.invoices; client PlatformInvoiceReport | subscriptions/checkout.test.ts:139; invoices.test.ts:57 | — | TRACED |
| §25-B19 | 5748 | Console actions need a reason; refund needs step-up | platform-billing routes | platform-billing/console.test.ts:53,79,83,92,99,110,117 | billing.md §Console | TRACED |
| §25-B20 | 5750 | Revenue movements; MRR/ARR/churn formulas | platform-billing.revenue.ts; subscription.state.ts:28-42 | platform-billing/revenue.test.ts:61,69,74 | — | TRACED |
| §25-B-EP | 5761-5775 | Endpoints | matrix + fixture probes (rbac/matrix.test.ts:453-463) | — | — | TRACED (no discrepancy found) |

### 2.8 §25 part 4 — tenant lifecycle and domains (L1–L20)

| Req ID | Spec line | Requirement (short) | Code file:line | Test file:line | Ops | Status |
|---|---|---|---|---|---|---|
| §25-L1 | 5799 | Export contents; secrets and operator-side tables excluded; every table classified | shared/tenant-tables.ts:13-33 (KEEP), 36-51 (DELETE), 54-57 (NOT_EXPORTED), 60-63 (EXCLUDED_COLUMNS) | tenant-export/export.test.ts:100; architecture/tenant-tables.test.ts:32,42,48 | tenant-lifecycle.md §Whole-clinic export | TRACED |
| §25-L2 | 5805 | Owner, or platform owner with step-up; one active; 3 per 24 h; allowed in every status | permissions.ts:141; platform-permissions.ts:55 | export.test.ts:62,67,77,87,199; platform/data-lifecycle.test.ts:34 | — | TRACED |
| §25-L3 | 5808 | Single-use 5-minute link; expires after 24 h; removed after 7 days; operators never download | tenant-export | export.test.ts:128,146 | — | TRACED |
| §25-L4 | 5812 | Built as the app role inside the clinic's context; two-organisation proof | tenant-export | export.test.ts:100 ("of the clinic only"), 231 | — | TRACED |
| §25-L5 | 5814 | Only a cancelled clinic; date ≥ cancellation + TENANT_RETENTION_DAYS | config/env.ts:275 (30–3650, default 90) | tenant-deletion/deletion.test.ts:75,79,84; platform/data-lifecycle.test.ts:62,71 | — | TRACED |
| §25-L6 | 5816 | Owner confirms with the slug + export/kept-elsewhere; may withdraw | permissions.ts:142 | deletion.test.ts:94,101,112 | — | TRACED |
| §25-L7 | 5819 | Cancel; reactivation cancels the deletion | platform-tenant.service moveStatus | deletion.test.ts:149,187,199 | — | TRACED |
| §25-L8 | 5821 | Reminders at 30, 7 and 1 days | lifecycle steps | deletion.test.ts:122,130 | — | TRACED |
| §25-L9 | 5822 | Files first, children-first batches, resumable; users anonymised (`deleted+<id>@deleted.invalid`); tombstone | tenant-deletion/tenant-deletion.repository.ts:74; shared/tenant-tables.ts:106 (`deletionOrder`) | deletion.test.ts:215,222,249 | tenant-lifecycle.md §Deleting | TRACED |
| §25-L10 | 5829 | `deleted` is terminal everywhere | shared/tenant-status.ts:62; subscription.state.ts:56; internal.router.ts (`status !== 'deleted'`) | deletion.test.ts:244; domains/address-handoff.test.ts:135; hosts.test.ts:111 | — | TRACED |
| §25-L11 | 5830 | Data requests: due in 30 days, one 30-day extension, refusal needs a reason, reminders | data-request/data-request.service.ts:20-28 | data-requests/data-requests.test.ts:41,46,62,83,95,120,132,159 | tenant-lifecycle.md §Patients' data requests | TRACED |
| §25-L12 | 5834 | Slug rules; at most once per 24 h; former names reserved and redirect | tenant-address/tenant-address.service.ts:16 | domains/address-handoff.test.ts:40,47,57 | — | TRACED |
| §25-L13 | 5837 | Tenant subdomains; neutral page for unknown or deleted | config/env.ts:277-279; shared/tenant-hosts.ts | address-handoff.test.ts:74; hosts.test.ts:36,44 | — | TRACED |
| §25-L14 | 5840 | The host never grants access (hand-over; `wrong_host`) | modules/auth/auth.handoff.ts | address-handoff.test.ts:98,106,127 | — | TRACED |
| §25-L15 | 5843 | Allowed origins include tenant hosts and custom domains | middleware/security.middleware.ts `isAllowedOrigin` | hosts.test.ts:56,77,90; address-handoff.test.ts:86 | — | TRACED |
| §25-L16 | 5845 | Mail links on the clinic's own address | shared/app-url.ts | hosts.test.ts:67 | — | TRACED |
| §25-L17 | 5847 | Custom domains: module, TXT verification, 3 failures disable | modules/tenant-domain; config/modules.ts:55 | domains/custom-domains.test.ts:66,74,79,85,100,116,148,165,171,180 | tenant-lifecycle.md §Custom domains | TRACED |
| §25-L18 | 5851 | On-demand certificates only for allowed hosts; answer by status; **issuance rate-limited** | internal.router.ts (`tokenMatches`, `mayIssueCertificate`, `/tls-ask`); deploy/Caddyfile:32-34; app.ts:140 | custom-domains.test.ts:130 | — | IMPLEMENTED-DIFFERENTLY: no rate limit on `/internal` (app.ts:140, outside the `/api/v1` limiter at app.ts:114) or in Caddy's `on_demand_tls`. `TLS_ASK_TOKEN` is optional unless TENANT_SUBDOMAINS (env.ts:409); empty means any caller on the private network passes (`tokenMatches` returns true). |
| §25-L19 | 5854 | Restore drills recorded with step-up; warning after 90 days | platform-lifecycle/platform-lifecycle.service.ts:14 | platform/data-lifecycle.test.ts:93 | backup-restore.md §Drill; tenant-lifecycle.md §Backups | TRACED (the drill itself is NOT VERIFIABLE) |
| §25-L20 | 5856 | Audit of exports, deletion steps, requests, address changes | — | export.test.ts:128; platform/data-lifecycle.test.ts:34 | tenant-lifecycle.md §Audit | TRACED (partial) |
| §25-L-EP | 5863-5883 | Endpoints | — | — | — | TRACED (all exist; spot-checked through the tests above) |

### 2.9 §26 Public site, registry and growth (G1–G34)

| Req ID | Spec line | Requirement (short) | Code / test evidence | Status |
|---|---|---|---|---|
| §26-G1/G2 | 5924-5929 | Curation; available/partial need existing module keys; status history; start-up consistency check | registry/registry.test.ts:105,114,128,140 | TRACED |
| §26-G3 | 5930 | Notify requesters (consent; stop line) | leads/leads.test.ts:494,501 | TRACED |
| §26-G4 | 5934 | Starter registry seed | registry/registry.test.ts:215 | TRACED |
| §26-G5 | 5937 | Lead consents; status chain; lost needs a reason; won is final | shared/lead-status.ts:19; lead.service.ts:404; leads/leads.test.ts:67,73,98,117,185,200 | TRACED |
| §26-G6 | 5941 | De-duplication; merge | leads/leads.test.ts:136,151,161,173,277 | TRACED |
| §26-G7 | 5946 | Organisation specialties: one primary; entitlement cache cleared | registry/registry.test.ts:167,181,191,234,247 | TRACED |
| §26-G8 | 5950 | Erasure with step-up; anonymisation after LEAD_RETENTION_MONTHS | config/env.ts:248; leads/leads.test.ts:308,349,369,376 | TRACED |
| §26-G9 | 5954 | Conversion links the lead | leads/leads.test.ts:437,453,460,471 | TRACED |
| §26-G10 | 5958 | Specialty and demo requests | leads/leads.test.ts:236,252,268 | TRACED |
| §26-G11 | 5960 | Demand view and score | leads/demand.test.ts:67,83,100,112,129,148,158,169 | TRACED |
| §26-G12 | 5965 | Funnel | leads/demand.test.ts:198,219,227,239,255; funnel-visitors.test.ts:44,54 | TRACED |
| §26-G13 | 5968 | Lead export: owner, step-up, formula guard | leads/leads.test.ts:403,420 | TRACED |
| §26-G14 | 6007 | Public reads; request_count only from 10 qualified leads; cached | lead/lead.demand.ts:99; public/public.service.ts:22; public/reads.test.ts:61,69; public/freshness.test.ts | TRACED |
| §26-G15 | 6012 | Proof-of-work challenge: signature, answer, expiry, single use | shared/pow.ts; public/router.test.ts:41,49; public/pow.test.ts; packages/ui/test/pow.test.ts | TRACED |
| §26-G16 | 6015 | 20 per hour per address; per-contact limits; 429 with the wait | middleware/public.middleware.ts:12,27-28; public/router.test.ts:53; requests.test.ts:103 | TRACED |
| §26-G17 | 6017 | Answers never echo the input | public/requests.test.ts:67 | TRACED |
| §26-G18 | 6019 | Requests through the lead rules; `already_listed` | lead/lead.service.ts:647 | TRACED (file-level) |
| §26-G19 | 6023 | Signed unsubscribe token | public/requests.test.ts:123-127 | TRACED |
| §26-G20 | 6026 | Allow-listed events; no IP stored; 13-month cleanup | public/events.test.ts:36,45 | TRACED |
| §26-G21 | 6029 | Sign-up; `sign_in_instead`; 24 h single-use link; verify provisions a trial | signup/signup.service.ts:64-75; signup/signup.test.ts:42,58,67,87; signup/verify.test.ts:37,71,81,87,96,103 | TRACED (`sign_in_instead` tells the caller an e-mail is registered — enumeration, by spec design) |
| §26-G22/G23 | 6038-6045 | Onboarding checklist; `first_appointment_at` set once | onboarding/onboarding.test.ts:33,42,47,56,66,94 | TRACED |
| §26-G24 | 6046 | Static bilingual site; claims guard | landing/scripts/{snapshot,check-claims}.mjs; landing/test/site.test.ts | TRACED (file-level) |
| §26-G25 | 6049 | CORS for /api/public without credentials | app.ts:99; public/router.test.ts:15,23,28 | TRACED |
| §26-G26 | 6051 | SIGNUP_ENABLED=false → 404 | signup.service.ts:30; signup/signup.test.ts:102 | TRACED |
| §26-G27 | 6070 | Cache cleared on registry and plan writes; Cache-Control headers | public/freshness.test.ts (file); landing/test/registry.test.ts | TRACED (file-level) |
| §26-G28/G32 | 6075,6095 | Coverage keys tied to modules; insert-only seed | registry/coverage-anchors.test.ts:34,38,47,62,83,101,114 | TRACED |
| §26-G29/G33/G34 | 6081,6102,6111 | Explorer, layered figure, motion, budgets (90 KB / 35 KB / 15 KB) | landing/scripts/check-budget.mjs; landing/test/{explorer,anatomy,scene,motion}.test.ts(x) | TRACED (file-level) |
| §26-G30 | 6088 | Extra events and funnel steps | public/events.test.ts:61 | TRACED |
| §26-G31 | 6091 | Screenshots of the fictional demo clinic only | cli/demo-showcase.test.ts; landing/test/tour.test.tsx; e2e/screens/* | TRACED (file-level) |

### 2.10 §27 Dermatology (DM1–DM11)

| Req ID | Spec line | Requirement (short) | Code file:line | Test file:line | Status |
|---|---|---|---|---|---|
| §27-DM1 | 6129 | `derm.chart` module; not entitled → reads stay, writes 403 | config/modules.ts:51; config/permissions.ts:88-90 | derm/lesions.test.ts:138 | TRACED |
| §27-DM2 | 6133 | Registry entry moves to beta only while still `requested` | migration 20261023120000_dermatology_module (data steps) | migrations/derm-grants.test.ts (grants only) | CODE-ONLY (no test found for the registry guard) |
| §27-DM3 | 6137 | Catalogue and services inserted once, only for clinics with the specialty | derm/derm.seed.ts; shared/specialty-seeders.ts | derm/settings-seed.test.ts:23,31,40 | TRACED |
| §27-DM4 | 6157 | Per-patient number (max + 1 under a row lock), never reused; delete only on the day it was created and only without records | derm/derm.service.ts:316-317 | derm/lesions.test.ts:20,36,44,51 | IMPLEMENTED-DIFFERENTLY (equivalent or stronger): a sequence counter (`derm_lesion:<patient>`) instead of max + 1 |
| §27-DM5 | 6160 | ABCDE / ≥ 6 mm warning; clinical concern apart | derm/derm.constants.ts:107 | derm/observations.test.ts:23,35,41,64 | TRACED |
| §27-DM6 | 6164 | Photos through documents; consent or verbal consent; withdrawn consent blocks new photos | derm.service.ts:364-381,403; derm.routes.ts:44 | derm/observations.test.ts:83,89,103,110,123 | TRACED |
| §27-DM7 | 6169 | Biopsy loop; overdue alert after 14 days; a result clears the warning; excisional + clear margins → excised | derm.constants.ts:95; derm.service.ts:547 | derm/biopsies.test.ts:29,41,45,69,82 | TRACED |
| §27-DM8 | 6173 | Procedure settings; courses are plans | derm.service | derm/settings-seed.test.ts:82,100 | TRACED |
| §27-DM9 | 6177 | Hub `skin`, timeline, Skin step and tab | derm/derm.summary.ts, derm.timeline.ts; client SkinWorkspace | derm/biopsies.test.ts:119; observations.test.ts:64 | TRACED |
| §27-DM10 | 6180 | Prints | client reports/{SkinSummaryReport,PhotoConsentReport} | derm/settings-seed.test.ts:68 (report events) | TRACED (server side only) |
| §27-DM11 | 6183 | Exported and deleted with the clinic; not in the FHIR export | shared/tenant-tables.ts:42 | architecture/tenant-tables.test.ts:32,42 | TRACED |
| §27-EP-photo | 6194 | `DELETE /derm-lesions/:id/photos/:photoId` needs `derm_chart:observe` | derm/derm.routes.ts:45 (`write`) | rbac/matrix.test.ts:395 (`derm_chart:write`); observations.test.ts:137 | IMPLEMENTED-DIFFERENTLY (stricter: assistants cannot unlink a photo) |
| §27.5 | 6201-6205 | Permission rows | config/permissions.ts:88-90 | derm/lesions.test.ts:104; observations.test.ts:49,118; biopsies.test.ts:111 | TRACED |

### 2.11 Appendix A

| Req ID | Spec line | Requirement | Evidence | Status |
|---|---|---|---|---|
| App-A | 6211-6220 | Naming conventions | architecture/naming.test.ts | TRACED for tables. The `.js`/`.jsx` examples are STALE. |

---

## 3. §20 matrix compared with `server/src/config/permissions.ts`

Cells: O Owner, A Admin, D Doctor, As Assistant, R Receptionist, Acc Accountant; (a) = `own`, (b) = `summary`,
(c) = `financial`, (d)/(e)/(f) = granted as `all` and narrowed in the service.

| Resource:action | Spec (lines 4356-4418) | Code (permissions.ts line) | Match |
|---|---|---|---|
| organization:read / write | O A / O | :48 / :49 | ✅ ✅ |
| subscription:read / manage | O / O | :137 / :138 (+ OWNER_ONLY :199) | ✅ ✅ |
| branches:read / write | all / O A | :50 / :51 | ✅ ✅ |
| users:read / write | O A / O A | :52 / :53 | ✅ ✅ |
| roles:read / write | O A / O A | :54 / :55 | ✅ ✅ |
| patients:read | all | :56 | ✅ |
| patients:create / update | O A R / O A R | :57 / :58 | ✅ ✅ |
| patients:delete / import | O A / O A | :59 / :61 | ✅ ✅ |
| appointments:read | O A D(a) As(a) R | :62 | ✅ |
| appointments:create | O A D R | :63 | ✅ |
| appointments:update | O A D(a) R | :64 | ✅ |
| appointments:delete | O A R | :65 | ✅ |
| encounters:read | O A D(a) As(a) | :66 | ✅ |
| encounters:create / update | O A D / O A D(a) | :67 / :68 | ✅ ✅ |
| encounters:record_findings | O A D(a) As(d) | :70 (As = all, narrowed) | ✅ |
| encounters:record_intake | O A D(a) As(e) R(f) | :73 (As, R = all, narrowed) | ✅ |
| follow_ups:read | O A D(a) R | :75 | ✅ |
| clinical_catalog:read / write | O A D As / O A | :91 / :92 | ✅ ✅ |
| text_suggestions:read / write | all / O A | :96 / :97 | ✅ ✅ |
| perio_chart:read / write | O A D As | :79 / :80 | ✅ ✅ |
| perio_chart:reopen / analyze | O A / O A D | :81 / :84 | ✅ ✅ |
| microbiology:read / write | O A D As | :85 / :86 | ✅ ✅ |
| clinical_data:export / export_anonymised | O A / O A D(a) | :128 / :129 | ✅ ✅ |
| clinical_data:export_cohort / import | O A / O A | :130 / :131 | ✅ ✅ |
| insurance_companies:read / write | all / O A Acc | :100 / :101 | ✅ ✅ |
| dental_chart:read / write | O A D As / O A D | :76 / :77 | ✅ ✅ |
| treatment_plans:read | O A D As R(b) Acc | :102 | ✅ (the v1.3 note at 4500 says R's (b) is a *full* read; the code stores `summary` — interpretation not checked in the service) |
| treatment_plans:write | O A D | :103 | ✅ |
| services:read / write | all / O A | :104 / :105 | ✅ ✅ |
| invoices:read | O A D(b) R Acc | :106 | ✅ |
| invoices:create / update | O A R Acc / O A Acc | :107 / :108 | ✅ ✅ |
| invoices:discount | O A Acc (R off by default) | :110 | ✅ |
| payments:read / create | O A R Acc | :111 / :112 | ✅ ✅ |
| payments:refund | O A Acc | :113 | ✅ |
| documents:read / upload | O A D As / O A D As R | :114 / :115 | ✅ ✅ |
| messages:read / send | O A D(b) R / O A D R | :116 / :117 | ✅ ✅ |
| message_templates:write | O A | :120 | ✅ |
| segmentation:read / write | O A | :121 / :122 | ✅ ✅ |
| reports:read | O A D(b) Acc(c) | :123 (+ SCOPE_RANK :207, financial > summary) | ✅ |
| audit_logs:read | O A | :124 | ✅ |
| support_access:read / manage (note 4518) | O | :134 / :135 | ✅ ✅ |
| plan:read (note 4518) | O A | :147 | ✅ |
| derm_chart:read / write / observe (§27.5) | O A D As / O A D / O A D As | :88 / :89 / :90 | ✅ ✅ ✅ |
| tenant_data:export / delete_confirm | **not in §20** (§25 L2/L6: Owner) | :141 / :142 (Owner; OWNER_ONLY :199) | doc gap |
| data_requests:read / write | **not in §20** (§25 L11: Owner, Admin) | :143 / :144 | doc gap |
| domains:read / write | **not in §20** (§25 L12: Owner writes) | :145 (O A) / :146 (O) | doc gap; Admin read is undocumented |

**Result:** 63 spec rows (378 cells) + 6 rows defined in notes/§27.5 (36 cells) — **all match**. 6 code rows have no
§20 row. Route enforcement is replayed by `tests/rbac/matrix.test.ts` (the catalogue against every guarded route), except
the 034 lifecycle routes, which have their own role tests (§2.4 R2).

**Platform matrix (§25 5310-5327, 5586-5606) compared with `config/platform-permissions.ts:62-76`:** all 30 rows match
(e.g. queues:retry O+S :65; tenants:suspend O+S+F :65,71; tenants:cancel O only; tenants:plan O+F :71; channels:write O
only; support:read_only O+S :67; support:full O; leads:erase/export O; billing:read all four :68,73,75; billing:write/refund
and revenue:read O+F :73; health:drill O; 034 keys :55-57 O). One mismatch: the "tenants: create, **edit profile**" row
grants `tenants:update` (O+S), but no route uses it (§2.6 EP1).

---

## 4. §19 index sample (schema.prisma / migrations)

| Table | Index (spec) | Found | Evidence |
|---|---|---|---|
| patients | (branch_id, status); (phone); GIN trigram names | ✅ | schema `model Patient`: `@@index([branch_id, status])`, `@@index([phone])`, `@@index([first_name(gin_trgm_ops), last_name(...)], type: Gin)` |
| patients | (patient_number) unique | DIFFERENT | `@@unique([organization_id, patient_number])` — per organisation (correct for multi-tenancy) |
| patients | (branch_id, registration_date); (import_id) | ✅ | `model Patient` |
| appointments | (branch_id, date, status); (provider_id, date); (patient_id); (rebooked_from); (rescheduled_from) | ✅ | `model Appointment` (+ undocumented `(branch_id, date, called_at)`, `(organization_id, appointment_number)` unique) |
| audit_logs | (entity_type, entity_id); (user_id, created_at); (impersonator_id) | ✅ | `model AuditLog`; immutable trigger migration 20260921150000_audit_logs:50 |
| invoices | (patient_id, status); (branch_id, invoice_date); (insurance_company_id, status); (treatment_plan_id); (organization_id, issued_at) | ✅ | `model Invoice` |
| invoices | (organization, year, invoice_number) unique | DIFFERENT (equivalent) | `@@unique([organization_id, invoice_number])`; the number carries the year (INV-YYYY-NNNNN) |
| invoices | (encounter_id) unique where status ≠ cancelled | ✅ | migration: `invoices_encounter_live_key … WHERE encounter_id IS NOT NULL AND status <> 'cancelled'` |
| messages | (patient_id, created_at); (branch_id, created_at); (status, created_at); (provider_message_id); (campaign_id, status) | ✅ | `model Message` |
| messages | (dedup_key) unique where set | ✅ | migration `messages_dedup_key_key … WHERE "dedup_key" IS NOT NULL` |
| saved_segments | (organization_id, lower(name)) where deleted_at is null | ✅ | migration `saved_segments_organization_id_lower_name_key` |
| organizations | (slug) unique | ✅ | migration `organizations_slug_key` + format check |
| platform_admins | lower(email) unique | ✅ | migration `platform_admins_email_lower_key` |
| platform_audit_logs | immutable | ✅ | migration 20261012100100_platform_core:259 |
| tenant_channel_settings | (organization_id, channel); (whatsapp_phone_number_id) | ✅ | migration lines 145, 151 (+ endpoint_token unique :148) |
| waitlist_entries | (appointment_id) unique | ✅ | migration `waitlist_entries_appointment_id_key` |
| visit_intakes | (appointment_id), (encounter_id) unique | ✅ | migration `visit_intakes_*_key` |
| finding_suggestion_dismissals | (encounter_id, rule_key, tooth_number) unique | ✅ | migration `finding_suggestion_dismissals_…_key` |
| text_suggestions | (organization_id, context, is_active); (user_id); (organization_id, seed_key) unique | ✅ | migration text_suggestions:32,35,38 |
| branches | (organization_id, code) unique (§5 / constitution drift item) | ✅ | `@@unique([organization_id, code])`; migration 20260922090000_branch_settings:36 |

---

## 5. §22 acceptance criteria — coverage

### 5.1 Critical path (spec 4829-4851) against `e2e/critical-path.spec.ts`

Role note (spec lines 5-9): every step not needing a provider is run **as the Owner**, not Admin or Receptionist. The
Receptionist does only steps 18-21.

| # | Criterion | E2E step (line) | What it asserts | Server-test backing | Coverage |
|---|---|---|---|---|---|
| 1 | Admin creates Org + Branch + Rooms + Hours | global-setup bootstrap (org + branch); step 1 (68-93) rooms + hours | room visible; the hours dialog closes | tests/organizations; appointments/calendar-availability.test.ts:74 | PARTIAL (no Admin; the organisation is made by CLI; holidays not covered) |
| 2 | Admin creates Doctor, Receptionist | step 2 (95-98) | e-mail visible | tests/users | PARTIAL (done as Owner) |
| 3 | Service catalogue | step 3 (100-107) | service visible | tests/billing | COVERED (as Owner) |
| 4 | Receptionist registers patient | step 4 (109-118) | URL changes | tests/patients | PARTIAL (done as Owner) |
| 5 | Receptionist books appointment | step 5 (120-141) | dialog hidden | tests/appointments | PARTIAL (done as Owner) |
| 6 | WhatsApp confirmation (or log) | step 6 (143-155), communication tick | **any** message row visible | communication/appointment-triggers.test.ts | WEAK (neither type nor status checked) |
| 7 | Reminder 24 h before | step 7 (157-162) | the **first** message row visible again — step 6 already satisfies this | communication/appointment-triggers.test.ts | NOT EFFECTIVELY ASSERTED |
| 8 | Check-in | step 8 (164-172) | "Checked in" visible | appointments/transitions.test.ts | COVERED (as Owner) |
| 9 | Doctor opens encounter | step 9 (178-184) | URL /encounters/ | encounters/create.test.ts | COVERED |
| 10 | Chief complaint, notes | step 10 (186-190) | click only — nothing checks the save | encounters | WEAK |
| 11 | Diagnosis | step 11 (192-197) | free-text finding visible | encounters findings | COVERED (as a free-text finding) |
| 12 | Dental chart | step 12 (199-207) | dialog closes | tests/dental | COVERED |
| 13 | Treatment plan | step 13-14 (209-217) | dialog closes | tests/treatment-plans | COVERED |
| 14 | Procedures **linked to the plan** | step 15 (219-228) records a **standalone** procedure (comment 220-223) | dialog closes | treatment-plans/link.test.ts | NOT COVERED by e2e (the link is skipped) |
| 15 | X-ray | step 16 (230-239) | upload result row | tests/documents | COVERED |
| 16 | Complete encounter | step 16b (241-251) | "Completed" visible | encounters/workflow.test.ts | COVERED |
| 17 | Follow-up appointment | step 17 (253-268) | dialog hidden | cycle | COVERED |
| 18 | Receptionist creates invoice | step 18 (274-285) | "Issued" visible | billing/invoice-from-visit.test.ts | COVERED (issues the automatic draft) |
| 19 | Partial payment | step 19 (287-293) | `payment-saved` | billing/payments.test.ts:120 | COVERED |
| 20 | Outstanding balance on profile | step 20 (295-300) | `data-owes="true"` | billing | COVERED |
| 21 | Payment reminder | step 21 (302-306) | clicks Send; **nothing asserted** | tests/communication | WEAK |
| 22 | Owner dashboard, **accurate metrics** | step 22 (312-315) | the dashboard renders | reports/dashboard.test.ts:170 | WEAK (no figure checked) |
| 23 | Audit log shows **all actions** | step 23 (317-320) | at least one row | tests/audit; observability/audit-coverage.test.ts | WEAK |

Arabic pass: `e2e/arabic.spec.ts:29` (right-to-left, no untranslated text or i18next missingKey on the critical-path screens).

### 5.2 Module-level criteria (4856-4870)

| Module | Criterion | Server tests | Status |
|---|---|---|---|
| Organization | org + branch + rooms + hours + holidays | tests/organizations; appointments/calendar-availability.test.ts:74 | TRACED |
| Users & Auth | login, logout, RBAC, password reset | tests/auth (11 files); rbac/matrix.test.ts | TRACED |
| Patients | CRUD, search, timeline, duplicates | tests/patients (timeline-duplicates.test.ts:47) | TRACED |
| Appointments | book, confirm, check-in, complete, cancel, no-show, calendar | tests/appointments (transitions.test.ts:105) | TRACED |
| Encounters | create, notes, diagnoses, procedures, complete | tests/encounters | TRACED |
| Dental | chart, conditions, procedures | tests/dental, dental-depth | TRACED |
| Treatment plans | phases, planned procedures, completion | tests/treatment-plans | TRACED |
| Billing | invoices, payments, balances | tests/billing | TRACED |
| Communication | send, automated reminders | tests/communication | TRACED |
| Segmentation | filter, save, export, consent-only campaign | tests/segmentation (campaign-runner.test.ts:302) | TRACED |
| Reports | dashboard, revenue, appointment, patient reports | tests/reports | TRACED |
| Documents | upload, view, download, categorise | tests/documents | TRACED |
| Audit | every write logged, admin can view | tests/audit; observability/audit-coverage.test.ts | TRACED |

### 5.3 Pilot acceptance (4876-4885)

| Area | Evidence | Status |
|---|---|---|
| Critical path on **every change** against built images + Arabic pass | e2e/critical-path.spec.ts, arabic.spec.ts; ci.yml:255-279 job `e2e` — **CI switched off** (AGENTS.md:114); the local gate (AGENTS.md:126-137) has no e2e row | IMPLEMENTED-DIFFERENTLY / NOT IN FORCE |
| Security: no Critical/High open; token unreadable by scripts; immediate revocation; limits, origins, headers, proxy | tests/security, tests/auth (revocation.test.ts), docs/audits/2026-10-security-review.md | TRACED for the controls; "no open finding" NOT VERIFIABLE |
| Isolation (cache) | tests/isolation; architecture/security.test.ts | TRACED |
| Operations (readiness, logs, backups with heartbeat, 4 h restore drill, rollback) | §3-O2/O4/O8/O9 rows | IMPLEMENTED; drill NOT VERIFIABLE |
| Performance budgets | perf scripts | NOT VERIFIABLE |
| Data import | modules/patient-import; tests/patient-imports | TRACED |
| People (Help per role) | client Help; HelpButton.test.tsx | TRACED |
| Pilot exit (5 days, real staff) | docs/operations/pilot-exit.md | NOT VERIFIABLE (owner activity) |

### 5.4 Reliability acceptance (4891-4897)

| Area | Evidence | Status |
|---|---|---|
| 60-second test | logging.md §Finding a request (157); reference propagation tests | NOT VERIFIABLE (operator timing) |
| Alert drill | deploy/observability alert rules; architecture/alert-rules.test.ts (static) | NOT VERIFIABLE |
| Store outage, zero loss | logging.md §Buffering and the loss guard (250) | NOT VERIFIABLE |
| Safety suite (no secrets / patient values in lines) | observability/{masking,redaction,patient-guard}.test.ts | TRACED (static suite) |
| Production drill from the console | platform-health `health:drill`; cli/log-drill.test.ts:20 | TRACED (code); the production run NOT VERIFIABLE |

---

## 6. Appendix B reconciliation (spec 6224-6388)

Sources: `server/src/config/env.ts` (env.ts), `server/.env.example` (dev), `deploy/env.production.example` (prod). Other
readers are named where it isn't env.ts.

| Variable (App B) | env.ts | dev example | prod example | Finding |
|---|---|---|---|---|
| NODE_ENV, PORT | :72, :113 | ✓ | ✓ | OK |
| API_VERSION | — (never read) | ✓ (:6) | — | DEAD: in the spec and dev example, unused |
| DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD | — (only `${…}` expansion inside the URLs, env.ts:8) | ✓ (:9-13, composition) | — (POSTGRES_* instead) | STALE: the server needs **DATABASE_URL** (required, env.ts:114), which App B never lists as a line (only in a comment, 6345) |
| REDIS_HOST, REDIS_PORT, REDIS_PASSWORD | :130-132 | ✓ | ✓ | OK (REDIS_PASSWORD required in production, env.ts:377) |
| JWT_SECRET, JWT_EXPIRES_IN, JWT_REFRESH_EXPIRES_IN | :115-118 | ✓ | ✓ | OK |
| UPLOAD_DIR, MAX_FILE_SIZE | :146, :148 | ✓ | ✓ | OK |
| WHATSAPP_PROVIDER/API_URL/API_TOKEN/PHONE_NUMBER_ID/APP_SECRET/VERIFY_TOKEN | :157-164 (+ requireFor :338-340) | ✓ | ✓ | OK |
| SMS_PROVIDER/API_URL/API_KEY/SENDER/MARKETING_SENDER | :166-169, :175 | ✓ | ✓ | OK |
| CAMPAIGN_RATE_PER_MINUTE | :173 | ✓ | ✓ | OK |
| EMAIL_PROVIDER, SMTP_HOST/PORT/USER/PASSWORD, EMAIL_FROM | :171, :125-129 | ✓ | ✓ | OK |
| LOG_LEVEL | :136 | ✓ | ✓ | App B lists it twice (6280, 6355) |
| APP_ENV, CLIENT_URL, CORS_ORIGINS, TRUST_PROXY, COOKIE_SECURE, MAX_JSON_BODY | :179, :124, :181, :183, :185, :187 | ✓ | ✓ | TRUST_PROXY: App B example `1`, code default `0` (fine, an example value) |
| RATE_LIMIT_SIGNIN/FORGOT/RESET/REFRESH/API/WEBHOOK/WEBHOOK_REFUSED | :189-197 | ✓ | ✓ | OK |
| ERROR_TRACKING_DSN, SUPPORT_PHONE/WHATSAPP/EMAIL | :199-203 | ✓ | ✓ | OK |
| STORAGE_DRIVER, S3_* (7) | :150, :205-211 (+ :343-345) | ✓ | ✓ | OK |
| BACKUP_AGE_RECIPIENT, BACKUP_REMOTE, BACKUP_HEARTBEAT_URL | — (deploy/backup/backup.sh) | ✓ | ✓ | OK (backup job only) |
| ADMIN_URL, PLATFORM_JWT_SECRET, PLATFORM_ALLOWED_IPS, PLATFORM_MASTER_KEY_FILE, PLATFORM_MASTER_KEY_ID, PLATFORM_OWNER_PASSWORD_FILE | :219-228 | ✓ | ✓ | PLATFORM_MASTER_KEY_ID defaults to `k1` (:226); App B shows it empty |
| META_APP_ID, META_APP_SECRET, META_EMBEDDED_SIGNUP_CONFIG_ID | :230-232 | ✓ | ✓ | OK |
| TRIAL_DAYS, TRIAL_GRACE_DAYS | :244, :246 | ✓ | ✓ | OK |
| PAYMENT_GATEWAY | :289 | ✓ | ✓ (`none`) | App B default `sandbox`; the code defaults to `none` when APP_ENV=production |
| PAYMENT_WEBHOOK_SECRET, ALLOW_SANDBOX_BILLING, EINVOICE_PROVIDER, EINVOICE_SANDBOX_KEY | :291-297 | ✓ | ✓ | EINVOICE_PROVIDER accepts only `sandbox` (:295) |
| SELLER_NAME, _NAME_AR, _VAT_NUMBER, _CR_NUMBER, _ADDRESS, _CITY | :299-304 (placeholder defaults) | commented, one line (:164) | ✓; VAT, CR and address left **empty** (:186-188) | RISK: empty means the placeholder defaults apply (VAT `300000000000003`); production does not refuse them |
| BILLING_VAT_RATE, BILLING_RETRY_DAYS, BILLING_GRACE_DAYS, BANK_TRANSFER_DUE_DAYS | :306-319 | ✓ | ✓ | OK |
| LEAD_RETENTION_MONTHS, WEBAUTHN_RP_NAME | :248, :250 | ✓ | ✓ | OK |
| DATABASE_MIGRATION_URL, DATABASE_BYPASS_URL | :242, :240 (+ :395) | ✓ | ✓ | OK |
| DB_APP_PASSWORD, DB_BYPASS_PASSWORD | — (cli/db-roles.ts:71-74) | ✓ | ✓ | OK |
| MFA_ENFORCE_PRIVILEGED | :257 (always true in production) | ✓ | — | missing from the prod example (harmless — forced on) |
| SERVICE_NAME, APP_VERSION, LOG_FORMAT | :140, :142, :138 | ✓ | ✓ | OK |
| LOG_DRILL_TOKEN, LOKI_QUERY_URL | :261, :263 | ✓ | — | drill script only |
| LOGS_HOST, LOG_RETENTION_DAYS, GRAFANA_ADMIN_PASSWORD_FILE, GRAFANA_ALERT_EMAILS, LOG_DAILY_BUDGET_MB, LOG_MAX_SIZE, LOG_MAX_FILE | — (deploy) | — | ✓ | OK (deploy only) |
| PUBLIC_SITE_URL, PUBLIC_CHALLENGE_SECRET, SIGNUP_ENABLED, TERMS_VERSION, CONSENT_TEXT_VERSION | :267-285 | ✓ | ✓ | PUBLIC_CHALLENGE_SECRET has a dev fallback outside production (:269) |
| PUBLIC_BRAND_NAME, _AR, PUBLIC_APP_URL, PUBLIC_API_URL | — (landing) | — | ✓ | OK (landing build) |
| TENANT_RETENTION_DAYS, TENANT_SUBDOMAINS, APP_BASE_DOMAIN, TLS_ASK_TOKEN | :275-281 (+ :409) | **missing** | ✓ | DRIFT: the dev example lacks every 034 variable |
| DEV_QUICK_LOGIN | :155 | ✓ | ✓ | OK |

**Read by code but missing from Appendix B:** `DATABASE_URL` (env.ts:114, required), `REDIS_DB` (:134),
`LOGIN_MAX_FAILURES` / `LOGIN_LOCK_MINUTES` / `PASSWORD_RESET_TTL_MINUTES` (:120-122, also missing from both examples),
`AUDIT_QUEUE_CONCURRENCY` (:144, also missing from both examples), `CACHE_BYPASS` (:213), `S3_TEST_ENDPOINT` (:215),
`META_GRAPH_VERSION` (:233), `APP_ADDRESS` / `ADMIN_ADDRESS` (:235-236), `POW_MAX_NUMBER` (:271), `OWNER_PASSWORD_FILE`
(cli/bootstrap.ts:177), `DEMO_PASSWORD` (cli/demo-clinic.ts:77), `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` (scripts; dev
example `SEED_ADMIN_PASSWORD=password1**`), `DB_NESTED_QUERY_LOG` (config/db.ts:35); client/admin `VITE_API_URL`,
`VITE_PUBLIC_SITE_URL`; landing `PUBLIC_SIGNUP_ENABLED`, `PUBLIC_SUPPORT_EMAIL/PHONE/WHATSAPP`; deploy `SITE_ADDRESS`,
`PUBLIC_SITE_ADDRESS`, `IMAGE_TAG`, `GHCR_OWNER`, `POSTGRES_*`, `MINIO_ROOT_*`, `OBSERVABILITY`; test-only
`TEST_DB_ROLE_PASSWORD`, `TEST_UPLOAD_DIR` (AGENTS.md §3).

**Production refusals** (`assertProductionSecretsAreSafe`, env.ts:366-412, active only when `APP_ENV=production`):
JWT_SECRET (≥ 32, not an example value), CLIENT_URL, COOKIE_SECURE, REDIS_PASSWORD (present, any length), allowed origin,
PLATFORM_JWT_SECRET (≥ 32 via :322, differs from JWT_SECRET :325), ADMIN_URL, PLATFORM_ALLOWED_IPS, PLATFORM_MASTER_KEY_FILE,
DATABASE_BYPASS_URL, PUBLIC_CHALLENGE_SECRET (≥ 32), PAYMENT_GATEWAY sandbox without ALLOW_SANDBOX_BILLING,
PAYMENT_WEBHOOK_SECRET (≥ 32 unless `none`), TLS_ASK_TOKEN (only with TENANT_SUBDOMAINS). **Not checked:** META_APP_SECRET,
WHATSAPP_APP_SECRET length, `SELLER_*` placeholders, `DB_APP_PASSWORD` strength. `APP_ENV=staging` with `NODE_ENV=production`
skips every check (documented exemption, env.ts:363-365).

---

## 7. Gaps (severity guess)

| ID | Severity | Gap | Evidence | Why it matters |
|---|---|---|---|---|
| G-1 | **P1** | §22 Pilot acceptance and §3 O10 need CI on every change. CI is switched off. The local gate has no e2e and no backup-restore rehearsal. Release images are documented as coming from the CI `publish` job. | AGENTS.md:114,126-137; constitution.md:342-345; release-rollback.md:9-18; ci.yml:255,285,390 | The 23-step journey and the backup round trip can break unnoticed. The documented release path (GHCR `<sha>` images from `publish`) does not exist while CI is off. |
| G-2 | **P1** (conditional) | Seller details fall back to placeholders (fake VAT `300000000000003`); production does not refuse them; the prod example leaves VAT/CR/address empty. E-invoicing is sandbox only. | env.ts:299-304,366-412; env.production.example:184-189; env.ts:295 | Platform tax invoices issued in production (e.g. bank-transfer subscriptions from the console) would carry false seller data. ZATCA compliance is not real. |
| G-3 | P2 | The e2e critical path asserts weakly: reminder (7), payment reminder (21), dashboard metrics (22), audit "all actions" (23), notes saved (10); procedure **linked to the plan** (14) is skipped. | e2e/critical-path.spec.ts:157-162,186-190,219-228,302-320 | §22 claims more than the automated journey proves. Server tests cover the parts, not the joined journey. |
| G-4 | P2 | §21 Appt-5 bulk reschedule (provider calls in sick) is not implemented. | appointment.routes.ts:42 only; no "bulk"/"sick" in server/src or client/src | Front desk must move each appointment by hand on a sick day. |
| G-5 | P2 | §21 Appt-8 optimistic locking compares the `updated_at` the server just read, not one the client sends. | appointment.repository.ts:166-183 | Two receptionists editing the same appointment: the later stale form silently overwrites. |
| G-6 | P3 | `PATCH /platform/tenants/:id` (edit profile / type / country / plan label) is not implemented; the `tenants:update` key is unused. | platform-tenant.routes.ts:24-52; platform-permissions.ts:15,65; routes.fixture.ts (no entry) | The spec promises the console can correct a clinic profile "without database access" (5106-5108). Operators can't, though the clinic Owner can in-app. |
| G-7 | P3 | P25 SSRF guard does not cover SMTP hosts (tenant channel, verify); no guard test located. | shared/mailer.ts:73; channel.service.ts:293-300; http-guard.ts:8-20 | Operator-entered SMTP host could probe internal addresses. Only `channels:write` (platform owner) can set it. |
| G-8 | P3 | L18 "issuance rate-limited" is missing; TLS_ASK_TOKEN is optional without TENANT_SUBDOMAINS (empty token → every ask passes the token check). | app.ts:114,140; internal.router.ts `tokenMatches`; Caddyfile:32-34; env.ts:409 | Certificate issuance can be driven by repeated asks for valid hosts. Exposure is limited to the private network. |
| G-9 | P3 | §27.4 photo unlink needs `derm_chart:write` in code, `observe` in the spec. | derm.routes.ts:45; rbac/matrix.test.ts:395 | Assistants who add photos can't unlink them. Spec and code disagree. |
| G-10 | P3 | B5: an unsigned callback body is still parsed to record its claimed type. | billing-webhook.service.ts:24-26,57-61 | Small departure from "signature before payload"; bounded by RATE_LIMIT_WEBHOOK_REFUSED. |
| G-11 | P3 | §21 Enc-2: reopen is allowed to every full-scope holder (Owner, Admin, custom roles); no reason recorded. | encounter.service.ts:413-418 | Wider than "only Admin". |
| G-12 | P3 | §21 Comm-2: an invalid phone gives *skipped* (no_recipient), not *failed*. | message.service.ts:657-660 | Reports and alerts that count failures miss these. |
| G-13 | P3 | P4 refuses only /0 and /1 ranges. | ip-allowlist.ts:15,38 | A mistyped /8 or /2 opens the console widely. |
| G-14 | P3 | The P49 deny list has no `/domains` or `/organization/address` writes; it relies on default grants. | config/support-session.ts:17-36; permissions.ts:146 (domains:write is not in OWNER_ONLY :199) | A full support session acting as a custom-role user given `domains:write` could change the clinic's address. |
| G-15 | P3 | §20 lacks the 034 rows (`tenant_data`, `data_requests`, `domains`); Admin domain read undocumented; footnote (d) has two meanings. | permissions.ts:141-146; spec 4378/4406/4425/4460 | The authoritative matrix is incomplete. |
| G-16 | P3 | The §25 module registry table lacks `derm.chart`, `org.custom_domains`, `text_suggestions`, and the extra `core.admin` resources. | config/modules.ts:34-35,51,55 vs spec 5415-5436 | The contract table is stale. |
| G-17 | P3 | The §18 summary contradicts §8 and omits 8+ state machines. | §2.2 | Doc correctness. |
| G-18 | P3 | Appendix B: `DATABASE_URL` missing as a line; `DB_*`/`API_VERSION` stale; the dev example lacks the 034 variables; `LOGIN_*`/`AUDIT_QUEUE_CONCURRENCY` undocumented everywhere. | §6 | An operator configuring from the spec gets it wrong. |
| G-19 | P3 | DM2 registry guard and P39 console factor reset: code only, no test found. | migration 20261023120000; platform-support.routes.ts:19 | Untested paths. |
| G-20 | P3 | G21 `sign_in_instead` reveals registered e-mails (by spec design). | signup.service.ts:75 | Account enumeration, mitigated by PoW and limits. |

Not gaps but **NOT VERIFIABLE statically**: O11 performance budgets, restore drill within 4 h, alert drill, log-store outage,
"no Critical/High open", pilot exit, real ZATCA/gateway behaviour.

---

## 8. Undocumented behaviours (code does more than, or other than, §18-end)

1. Appointment re-book edges Cancelled/No-show → Scheduled (appointment.constants.ts:24-25). They are in §8, not §18.
2. Waitlist Contacted → Waiting and Expired → Waiting (waitlist.constants.ts:8-13).
3. Bookings and moves take a `pg_advisory_xact_lock` per provider-day (appointment.repository.ts:177).
4. Owner-only resources: a grant found on another role is ignored at resolution (permissions.ts:193-200;
   permission.service.ts:52). This is §6 rule 26, not in §20.
5. Billing never moves a cancelled clinic except back to active, never after an operator cancellation, and never a
   deleted clinic (subscription.state.ts:47-58). That is stricter than B2's "canceled ↔ cancelled". It also gives
   billing-made non-suspension moves `cause = 'operator'` (:59).
6. The platform lock-out doubling is capped at 24 h (platform-auth.constants.ts:24). The console's own token refresh
   does not count as activity (platform/auth.test.ts:238).
7. Outside production the platform JWT secret is derived from JWT_SECRET (platform-auth.constants.ts:12). Dev
   fallbacks exist for PUBLIC_CHALLENGE_SECRET and PAYMENT_WEBHOOK_SECRET (env.ts:269,291). PAYMENT_GATEWAY defaults to
   `none` in production (env.ts:289).
8. Support sessions also end when the operator changes role (support-sessions/read-only.test.ts:472). Every
   `?format=csv` read is denied in a session (config/support-session.ts:39).
9. The tenant export includes AuditLog, SupportSession, Subscription and PlatformInvoice rows. Secret columns are
   removed only for `User` and `TenantDomain` (tenant-tables.ts:60-63); other secret-bearing tables are not exported at
   all (NOT_EXPORTED :54-57).
10. `/internal/tls-ask` also issues for former slug hosts of a live clinic (internal.router.ts `mayIssueCertificate`).
    L18 says so; the Caddyfile comment (29-31) says "current" only.
11. Derm lesion edits are "last save wins" with an `overwritten` flag via `expected_updated_at` (derm.service.ts:306-307).
    Perio teeth have the same pattern (perio.service.ts:474).
12. The `RATE_LIMIT_WEBHOOK_REFUSED` cap on recording refused payment callbacks (env.ts:197) (AUD-23, App B v1.29).
13. Extra indexes: appointments `(branch_id, date, called_at)` and `(organization_id, appointment_number)` unique;
    `tenant_channel_settings.endpoint_token` unique.

---

## 9. Contradictions

| ID | Between | Detail |
|---|---|---|
| C-1 | §18 (4175) vs §8 (1491-1500) and code | The summary says "Any (pre-complete) → Cancelled / No-show". §8 and appointment.constants.ts:21-22 refuse Checked-in → Cancelled and In-progress → Cancelled/No-show. |
| C-2 | §3 O10 + §22 Pilot (4878) vs AGENTS.md:114 and constitution.md:342-345 | "Every push runs CI… master only receives commits whose checks passed" vs "CI is switched off — this is the only gate". release-rollback.md:9-18 still describes CI-published images. go-live-checklist and deployment.md assume GHCR images (deployment.md §2). |
| C-3 | Stale feature numbers in the spec | §23 4926-4929 (029/030/031/032 → 031/032/034/035); §24 5099 (027–033 → 027–041); §25 5380 ("feature 030" → 032); P10 5218 ("028 and 030"); §26 G3 5933, G4 5936, G12 5967 ("029" → 031). Constitution 1.4.3 (constitution.md:337-340) also predicts "data lifecycle 033, identity 034, second specialty 035"; actual 034, 035, 038. The constitution drift entry says "identity memberships (032)" (:271-272). |
| C-4 | CLAUDE.md vs repo | "Features 001–038 are built and merged (MVP v1.34)", but the spec is v1.40 and git log shows 039–041 merged (5f46c5b, 75bdd10). |
| C-5 | CLAUDE.md *Known drift* + constitution.md:270 vs schema and constitution.md:259-260 | "Branch.code uniqueness enforced in the service, not the DB", but schema `@@unique([organization_id, code])` and migration 20260922090000_branch_settings:36 enforce it, and the constitution's own retired list names that item. |
| C-6 | §19 vs code | Migration file listing (stale); `patients (patient_number)` unique vs per-organisation. |
| C-7 | §20 internal | Footnote (d) used for two unrelated meanings (4378/4425 vs 4406/4460). |
| C-8 | Appendix B internal / vs code | LOG_LEVEL twice; DB_* parts vs the required DATABASE_URL; PAYMENT_GATEWAY default `sandbox` vs code `none` in production. |
| C-9 | §27.4 vs code | Photo unlink `observe` vs `write` (G-9). |
| C-10 | §21 Enc-2 vs code | "Only Admin" vs full-scope Owner/Admin/custom (G-11). |
| C-11 | §25 module registry vs config/modules.ts | Missing `derm.chart`, `org.custom_domains`; `core.admin` resources differ (G-16). |
| C-12 | §25 P-endpoint list vs routes | `PATCH /platform/tenants/:id` documented, absent (G-6). |
| C-13 | Caddyfile:29-31 comment vs internal.router.ts and L18 | The comment says "current" slug only; the code (and L18) also allow former slugs. |
| C-14 | §24 / closing "Next Steps" vs repo | "API Contract (OpenAPI) — Next Step"; no OpenAPI file exists. Historical text read as current. |

---

## 10. Status counts (rows of §2 traceability tables)

Counted mechanically from the last column of the §2 tables (232 rows):

| Status | Count |
|---|---|
| TRACED (incl. "file-level", "folder", "partial"; O8 "implemented" and §19-R2 "one row different" counted here) | 202 |
| CODE-ONLY | 3 (§21-Pat-4, §25-P39, §27-DM2) |
| NOT IMPLEMENTED | 2 (§21-Appt-5 bulk reschedule; §25-EP1 `PATCH /platform/tenants/:id`) |
| IMPLEMENTED-DIFFERENTLY | 14 (§3-O10; §18-R1, R2, R4, R9; §21-Appt-1, Appt-8, Enc-2, Comm-2; §25-P25, B5, L18; §27-DM4, §27-EP-photo). Two more appear outside §2: §19 patient_number and §22 pilot CI. |
| NOT VERIFIABLE | 3 (§3-O11, §21-Pilot-9, §25-P18), plus the O8 rehearsal and 9 acceptance items in §5 |
| DOC GAP / STALE / CONTRADICTORY (spec-only) | 4 (§18-R13, §19-R3, §20-R8, §20-R9) |

A row can bundle several closely related sub-rules (e.g. P41–P43). About 110 §21 sub-rows were read but not sampled
(listed under the §21 table). TRACED means a test asserting the rule exists; the tests were not run.
