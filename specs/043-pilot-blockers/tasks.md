# Tasks: Pilot Blockers (Wave 0)

**Input**: [spec.md](./spec.md), [plan.md](./plan.md), `docs/audits/2026-10-25-production-readiness/15-next-session-plan.md`
**Rule**: each fix has a test (or a rehearsal step) written first and seen failing; Lane 3 — merge only on the owner's "merge".

## Phase 1: Setup

- [X] T001 Branch `043-pilot-blockers` from `origin/master` (audit folder already on master in e342897); plan + queue entry committed (d56b4ad)
- [X] T002 Disposable Postgres 15 + Redis 7 containers for server Jest (`clinic_w0_pg` :5434, `clinic_w0_redis`), `REDIS_DB=7`

## Phase 2: US1 — backups run and a restore is proven (BKP-01, BKP-04, BKP-02)

- [X] T003 [US1] Test first: `server/tests/architecture/docker-context.test.ts` — every Dockerfile `COPY` source survives its ignore file; no `.env` in a copied folder (red: backup image lost `server/…`; web/api folders could carry `.env`)
- [X] T004 [US1] `deploy/backup/Dockerfile.dockerignore` (allow-list); root `.dockerignore` and `server/.dockerignore` keep `**/.env*` and archives out
- [X] T005 [US1] Test first + fix: `deploy/scripts/deploy.sh` builds the backup image before migrating, starts it before the API, aborts when it fails or is not running
- [X] T006 [US1] Test first: `server/tests/architecture/backup-role.test.ts` — dump and manifest in one snapshot (red)
- [X] T007 [US1] `deploy/backup/backup.sh` — exported repeatable-read snapshot, `pg_dump --snapshot`, counts in the same transaction
- [X] T008 [US1] Test first: `backup-role.test.ts` — restore guards, `--no-owner --no-privileges`, `db-roles` → `rls-check` as clinic_app → `verify-restore` as clinic_bypass with `--files` (red)
- [X] T009 [US1] `deploy/backup/restore.sh` rewritten (FR-004)
- [X] T010 [US1] `deploy/backup/rehearse-local.sh`; green run + red runs with the `master` `backup.sh` (site_events expected 59 got 51) and `restore.sh` (fails; overwrote the source) — logs in `specs/043-pilot-blockers/evidence/`
- [X] T010a [US1] Found while rehearsing: `?schema=public` URLs refused by libpq — `libpq_url` in `backup.sh` / `restore.sh`, the rehearsal uses the production URL shape (red: `master`'s `backup.sh` → `pg_dump: error: invalid URI query parameter: "schema"`)
- [X] T011 [US1] `docs/operations/backup-restore.md` — the new `restore.sh` usage, copy-back of `files/`, the rehearsal, drill K1 steps; `deployment.md` backup lines

## Phase 3: US2 — dependencies (SEC-01, SEC-11)

- [X] T012 [US2] `server/`: Express 5.3.0 (body-parser 2.4.0), multer 2.5.0, nodemailer 10.2.1 — `npm audit --omit=dev`: 0 high (22 moderate, all OpenTelemetry through `@sentry/node` 8 — SEC-11 remainder, Wave 2)
- [X] T013 [US2] Full server gate after the upgrade (Phase 7)

## Phase 4: US3 — one tooth notation everywhere (CLN-02, CLN-06)

- [X] T014 [US3] Tests first (Vitest, FDI + Palmer): TreatmentPlan items, Encounter open plan items (EncounterPlansCard), VisitSummaryCard procedures, ProcedureDialog plan options, OverviewTab open findings, Invoice lines, PerioAssessmentCard CAL line, PerioExam report readings, InvoiceLineDialog tooth input
- [X] T015 [US3] Client architecture test: no raw `tooth_number` interpolation in JSX / template strings outside the label helpers
- [X] T016 [US3] Fix each screen with `toothLabelOf(n, labelMode)` / `ToothNumberInput`
- [X] T017 [US3] Prints with teeth (perio report, chart report) state the notation; Palmer glyphs checked in the PDF font — Cairo has none of U+2510/2514/2518/250C/2066/2069 (fontkit), so prints use `printLabelMode` (Palmer → FDI) and say so

## Phase 5: US4 — medical notes are seen (CLN-01)

- [X] T018 [US4] MVP spec v1.41: §7 rule 7 — medical notes are an alert beside allergies (hub header, Overview, every pinned patient strip)
- [X] T019 [US4] Tests first: server encounter patient carries the medical notes alert; client hub header / Overview / PatientStrip / patient form
- [X] T020 [US4] Server `encounter.repository.ts` select + `encounter.service.ts` `serializePatient` alerts
- [X] T021 [US4] Client alert in `PatientHubHeader`, `OverviewTab`, `PatientStrip` (+ `stripPatient`), `PatientForm` textarea; `en`/`ar` keys

## Phase 6: US5 — runbooks and the alerting minimum (DOC-01, OPS-01)

- [X] T022 [US5] Test first: `tests/cli/identity-check` runs through the bypass client; `src/cli/identity-check.ts` uses it
- [X] T023 [US5] Runbooks DOC-OPS-01…10 (`deployment`, `identity`, `incident-response`, `release-rollback`, `go-live-checklist`, `backup-restore`, `owner-actions`)
- [X] T024 [US5] Test first: production refuses to start without `BACKUP_HEARTBEAT_URL`; `config/env.ts`, `deploy/env.production.example`, spec App. B
- [X] T025 [US5] Test first: alert rules for `backup_failed`, disk usage, readiness 503; `deploy/observability/grafana/provisioning/alerting/rules.yaml` — `obs-backup-failed`, `obs-backup-missing`, `obs-disk-low` (new `disk_free_pct` on `app.heartbeat`), `obs-not-ready` (new `health.not_ready` event); runbook anchors in `docs/operations/logging.md`

## Phase 7: Polish

- [X] T026 Full local gate (AGENTS.md §3) — server per folder, client 4 shards + build:check, admin, landing, kit; `check-migration-safety.mjs --base 75bdd10`
- [X] T027 Docs: `phases.md`, `specs/README.md`, `docs/status-report.md` (feature row + release record REL-01), `CLAUDE.md` `# 043`, `docs/todo-later.md` / `docs/owner-actions.md`, queue entry
- [X] T028 Report to the owner (AGENTS.md §4); merged on the owner's go 2026-10-26 (f59e103)
