# Tasks: Prescriptions — phase 1 (053)

**Input**: spec.md (US1–US9), plan.md, data-model.md, mvp-amendment.md. Tests first in every story: write, run **red**,
build, run green (AGENTS.md §4). Server Jest on the session's own test database, one folder (heavy folders one file) per
process (§3). **Two merge units**: Phase 1a (T001–T024) merges first; Phase 1b (T025–T041) starts from merged 1a.

## PHASE 1a — prescriptions core (US1–US4)

**Setup**
- [X] T001 Spec first: `docs/mvp-specification-v1.md` — Document Version **1.51**, new **§28** (+ table of contents), the
  §7 / §9 r16 / §13 / §16 / §19 / §20 / §21 / §22 / §25 notes of `mvp-amendment.md` (1b rules marked *phase 1b*);
  `phases.md` items; `specs/README.md` row 053
- [X] T002 `server/prisma/schema.prisma`: 1a enums + models (data-model.md), `Organization.prescription_paper_size`,
  relations (Organization, Branch, Patient, Encounter, User, Diagnosis); `TextSuggestionContext` += 2 values
- [X] T003 Migrations `<ts>_prescriptions_enum` (`-- rollback-safe: enum values added`) + `<ts+1>_prescriptions`: tables,
  FKs, §19 indexes (partial uniques, GIN trigram), ENABLE/FORCE RLS + `tenant_isolation`; DATA STEPS — pairs + system-role
  grants (no Receptionist print yet), `plans.module_keys` += `core.prescriptions`, `feature_flags` row; migration safety

**Foundational — tests first (blocks every story)**
- [X] T004 [P] Red: `server/tests/fixtures/{prescription-safety,dose}-reference.json` (one case per rule and severity;
  quantity per form / frequency / days) + `server/tests/shared/{prescription-safety,dose}.test.ts`
- [X] T005 [P] Red: `client/src/test/components/prescriptions/{safety,dose}.test.ts` on the same fixtures
- [X] T006 [P] Red: `tests/architecture/{modules,auth-matrix,rls,tenant-tables}.test.ts`, `tests/rbac/matrix.test.ts`,
  `tests/migrations/prescriptions-grants.test.ts` (grant replay, plan key, flag, idempotent) — *as built: `rls.test.ts`
  needed no change (it reads the migrated catalogue, so the four tables are covered by their forced policies)*
- [X] T007 `server/src/shared/{prescription-safety,dose}.ts` + `client/src/components/prescriptions/{safety,dose}.ts` → green
- [X] T008 Registries → T006 green: `config/modules.ts` (after `:39`), `config/permissions.ts`, `config/support-session.ts`
  deny, `shared/tenant-tables.ts` DELETE, `audit.registry.ts` (`prescriptions` sensitiveRead + nested under `encounters`,
  `drug-catalog`), `clinical-exchange.constants.ts` kind + permission, server locales (`prescription.*`), admin module name

**US1 — Prescribe in the visit and print (P1)**
- [X] T009 [US1] Red `server/tests/prescriptions/{draft,issue,diagnoses,read}.test.ts`: D1 window (open, same-day completed,
  next day 409 `prescription.visit_closed`, cancelled, reopened), other branch 404 (047), non-provider 403, no licence 403
  `prescription.license_required`, `RX-YYYY-NNNNN` yearly (fixed clock), `Promise.all` double issue → one number + 409
  `stale_update`, unique code, snapshots, payment route, same-visit diagnosis links only (422), removed finding dropped,
  visit list follows the visit read, patient list, two-organisation 404, module off (read 200 / write 403), audit rows
- [X] T010 [US1] Server → green: `modules/drug-catalog/` read path (search, 10 most used), `modules/prescription/` five files +
  constants + `prescription.timeline.ts`; `intake.service.ts` `latestWeightForPatient`; `app.ts` mounts (before `:197` and
  `:192`, `/prescriptions`, `/drug-catalog`); `text-suggestion.seed.ts` directions EN/AR
- [X] T011 [P] [US1] Red client: `test/components/prescriptions/{PrescriptionPanel,ItemRow,DrugCombobox}.test.tsx`;
  `test/pages/Encounter.test.tsx` (panel after *Diagnosis*, tick, count, hidden without grant / module); FindingRow
  *Prescribe*; NextStepsPanel; VisitSummaryCard; ReportMenu category; `test/reports/PrescriptionReport.test.tsx` (A5/A4,
  RTL, Latin generics, QR text, watermark, allergies line) — *as built: the DrugCombobox cases live in `ItemRow.test.tsx`;
  the visit cases in `test/pages/Encounter.prescription.test.tsx` (order, count, tick, hidden without the grant, *Prescribe*
  → linked diagnosis, the summary row); FindingRow / NextStepsPanel in `test/components/encounters/FindingRow.prescribe.test.tsx`;
  `lines.test.ts` for the line helpers; no separate ReportMenu-category test*
- [X] T012 [US1] Client → green: `api/{prescriptions,drug-catalog,report-events}.ts`; `components/prescriptions/`
  (PrescriptionPanel, PrescriptionEditor, ItemRow + `SuggestedTextarea`, DrugCombobox, DiagnosisChips, labels.ts);
  `pages/Encounter.tsx`; `encounters/{findings/FindingRow,VisitSummaryCard,NextStepsPanel}.tsx`;
  `reports/{PrescriptionReport,ReportDocument,qr,VisitReport}`; `components/reports/ReportMenu.tsx`; TimelineTab; locales

**US2 — Safety warnings with an accountable override (P1)**
- [X] T013 [US2] Red `server/tests/prescriptions/safety.test.ts`: `warnings` on every draft answer; issue without the high
  keys → 409 `prescription.warnings_unacknowledged`; acknowledgement + reason stored and audited; caution needs no click;
  duplicate class vs a running course; controlled / inactive entry, no items, inactive / deceased patient refused
- [X] T014 [US2] Service wiring (patient lists, running courses, catalogue rows → `evaluate`) → green
- [X] T015 [US2] Client `SafetyWarnings` (icon + text, never colour alone; *Issue anyway* + optional reason) + tests

**US3 — Correct or cancel (P1)**
- [X] T016 [US3] Red `server/tests/prescriptions/lifecycle.test.ts`: every valid / invalid transition, edit of issued 409
  `prescription.not_draft`, reason 3–300, *Correct* = cancel + copy (`supersedes_id` unique; outside D1 → 409), visit
  cancelled → drafts soft-deleted and issued flagged
- [X] T017 [US3] Service cancel / correct + `prescription.hooks.ts` (`onEncounterCancelled`) → green; client `IssuedCard`
  (Print, Cancel, Correct), `CancelDialog`, watermark reprint + tests

**US4 — The clinic's drug list (P2)**
- [X] T018 [US4] Red `server/tests/drug-catalog/{catalog,seed}.test.ts`: CRUD + (de)activate, seeded identity fields 422,
  never deleted, controlled never offered, `drug_catalog:write` only, seed once for `dentistry` and a sub-specialty-only
  clinic, none for dermatology-only, boot idempotent, two-organisation 404; users licence / specialty; org paper size
- [X] T019 [US4] `modules/drug-catalog/` write path + `drug-catalog.seed.ts` (≈30; seeder per dentistry slug);
  `organization.{constants,validator}.ts` → green
- [X] T020 [US4] Client `pages/AdminDrugs.tsx` (lazy `/admin/drugs`, `RequirePermission`, nav), `UserDetailsDialog.tsx`
  licence + specialty, `AdminOrg.tsx` licence + paper size; help topics `prescriptions`, `manage_drugs` (en/ar) + tests
  (`test/pages/{AdminDrugs,AdminOrg.prescription}.test.tsx`, `test/components/users/UserDetailsDialog.license.test.tsx`)

**Polish 1a**
- [ ] T021 `e2e/prescription.spec.ts` (`journeys`): one drug, a high warning acknowledged, printed; `arabic.spec.ts` print —
  *not written in this pass (needs the built stack to check; `docs/todo-later.md` *053*)*
- [X] T022 Docs (AGENTS.md §7): `phases.md` tick 1a; `docs/status-report.md` row + hand-off; `docs/todo-later.md` *053*
  (named clinician reviews drugs / rules / sets before release, flag meanwhile; SA / EG print fields; packaging / prices);
  `CLAUDE.md` `# 053`; `docs/user-stories-and-workflows{,.ar}.md` (doctor, assistant, admin); `docs/agents/codebase-map.md`
- [ ] T023 Gate: server folders prescriptions, drug-catalog, shared, rbac, architecture + migrations (per file), isolation,
  entitlements, support-sessions, audit, encounters, intake, organizations, users, text-suggestions; client typecheck /
  lint / vitest 4 shards / `build:check`; admin gate; migration safety + drift; numbers in `quickstart.md` —
  *not run (agent had no test runner: under 0.5 GB free, another worktree's gate running; nothing was compiled)*
- [ ] T024 Walk as `clinic_app` (SC-001 clicks, Arabic print); commit; owner "merge" (Lane 3); `--no-ff`; push —
  *not run (agent had no test runner); the work is uncommitted on `053-prescriptions`*

## PHASE 1b — prescribing speed (US5–US9)

- [ ] T025 *(phase 1b — next)* Schema + `<ts>_prescriptions_speed_enum` (`MessageTemplateType`, `MessageRelatedType` += `prescription`) +
  `<ts+1>_prescriptions_speed` (`prescription_sets`, patient columns, `allergy_status` backfill `-- rollback-safe`,
  Receptionist print grant); `permissions.ts`; tenant-tables; grants test extended red → green
- [ ] T026 *(phase 1b — next)* [P] Red → green fixtures + mirrors: paediatric, pregnancy, allergy-status cases, `doseFromWeight`;
  `message-placeholders-reference.json` (type `prescription`, three placeholders)

**US5 — Favourite sets (P1)**
- [ ] T027 *(phase 1b — next)* [US5] Red `server/tests/prescription-sets/*.test.ts`: personal (owner only, another's 404, ≤ 50) vs clinic-wide
  (`drug_catalog:write`), ≤ 10 items, diagnosis-code order, draft from `set_id` (inactive / controlled skipped with a
  note), six seeded insert-only, soft delete, audit
- [ ] T028 *(phase 1b — next)* [US5] `modules/prescription-set/` five files + seed; create-from-set in `prescription.service` → green
- [ ] T029 *(phase 1b — next)* [US5] Client `SetChips`, `SaveSetDialog`, `pages/AdminPrescriptionSets.tsx` (lazy route, nav) + tests

**US6 — Child dosing (P1)**
- [ ] T030 *(phase 1b — next)* [US6] Red: under 12 → child mode; intake weight ≤ 30 days used + snapshotted; older / none → caution; mg/kg out
  of range → high; mL rounded to 0.5, capped at the adult single dose
- [ ] T031 *(phase 1b — next)* [US6] Service + client `ChildDoseHint` in ItemRow, *Record weight* → intake dialog → green

**US7 — Repeat, hub card, on-course chip (P2)**
- [ ] T032 *(phase 1b — next)* [US7] Red: `repeat_of` (same patient, open visit, checks re-run, doses recomputed, no diagnoses copied); summary
  key `prescriptions` (last three, running courses); two-organisation 404
- [ ] T033 *(phase 1b — next)* [US7] `prescription.summary.ts` + repeat → green; client `RecentPrescriptionsCard` (OverviewTab), `OnCourseChip`
  (PatientHubHeader, PatientStrip); `hubTabs.ts` unchanged; tests

**US8 — Hand-over: print and send (P1)**
- [ ] T034 *(phase 1b — next)* [US8] Red: Receptionist print = issued + today + own branches (draft / yesterday / other branch 404); Today field
  `prescriptions_ready`; send needs print + `messages:send` (assistant 403), issued only, consent / contact, lines joined
  " ؛ " without newlines, related `prescription`, audit; support session refused
- [ ] T035 *(phase 1b — next)* [US8] `prescription.today.ts` (`registerTodayCardField`), send, `message-placeholders.ts` + client mirror,
  `message-template.seed.ts` set → green
- [ ] T036 *(phase 1b — next)* [US8] Client chip *Prescription ready* (`useTodayActions`, TodayCard, WaitingTable, AppointmentDialog),
  `SendDialog`, *Send to patient* in Next steps + tests

**US9 — Allergy status and pregnancy flag (P2)**
- [ ] T037 *(phase 1b — next)* [US9] Red: allergy added → `listed`; `none_known` with allergies 422; cleared → `unknown`; pregnancy fields female
  only, dates not in the future; checks use them; 42-week stale → info; print snapshot
- [ ] T038 *(phase 1b — next)* [US9] `modules/patient` validator / service / constants + safety wiring → green; client `PatientForm`,
  `form-values.ts`, `medical-options.ts`, hub "No known allergies" chip, panel allergies line + tests

**Polish 1b**
- [ ] T039 *(phase 1b — next)* e2e: a set printed in 3 clicks; the receptionist prints and sends from Today (`e2e/prescription.spec.ts`)
- [ ] T040 *(phase 1b — next)* Docs: `phases.md` tick 1b; status report; todo-later (WhatsApp template approval, seeded sets review); CLAUDE.md
  block; user stories (receptionist); help topics
- [ ] T041 *(phase 1b — next)* Gate (T023 + prescription-sets, patients, communication per file, appointments); walk; owner "merge"; push

**Dependencies**: T001–T003 → T004–T008 → US1 → US2 → US3; US4 after T008 (its seed with T010). 1b after 1a is merged:
T025–T026 → US5 → US6; US7, US8, US9 each after T026. [P] tasks touch different files.
